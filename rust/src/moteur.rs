// Claude Code en mode headless : UN processus gardé ouvert et prêt (stream-json en entrée et en sortie),
// la réponse part à la page (et au téléphone) au fil de l'eau.
use crate::outils::*;
use crate::{emettre, envoyer, VISIBLE};
use base64::Engine;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

const CONSIGNE_VOIX: &str = include_str!("consigne.txt");

#[derive(Clone, Default)]
pub struct ConvEtat {
    modele: Option<String>,
    econome: bool,
}

pub struct Moteur {
    id: u64,
    pid: u32,
    stdin: ChildStdin,
    session: Option<String>,
    modele: String,
    en_cours: bool,
    envoyes: u32,
    consommes: u32,
    conv: ConvEtat,
    attente: u64,
    mort: bool,
    erreurs: Arc<Mutex<String>>,
    debut: u64,
}

pub struct Etat {
    pub occupe: bool,
    pub session_id: Option<String>,
    pub session_derniere: u64,
    pub session_conv: Option<String>,
    moteur: Option<Moteur>,
    conv_etat: HashMap<String, ConvEtat>,
    n_moteur: u64,
    fin_recue: bool,
    derniere_reponse: String,
    pub usage: Value,
    pub contexte_tokens: u64,
    pub histo: Value,
    pub quitter: bool,
    derniere_sous: u64,
    n_capture: u64,
    echecs_rapides: u32,
    balises: Balises,
}

/// Repères que Claude glisse dans son texte : « [[plan: ouvrir Word | écrire la lettre]] » annonce ce qu'il va faire,
/// « [[fait: 1]] » coche. Ils deviennent des événements ; le texte affiché et lu ne les contient jamais.
#[derive(Default)]
pub struct Balises {
    attente: String,
    debut_ligne: bool, // on vient de retirer un repère : le saut de ligne qui le suit part avec lui
}
impl Balises {
    fn lire(repere: &str) -> Option<Value> {
        let (nom, reste) = repere.split_once(':')?;
        match nom.trim().to_lowercase().as_str() {
            "plan" => {
                let l: Vec<&str> = reste.split('|').map(str::trim).filter(|x| !x.is_empty()).take(8).collect();
                (!l.is_empty()).then(|| json!({ "k": "plan", "l": l }))
            }
            "fait" => reste.trim().parse::<u32>().ok().map(|n| json!({ "k": "coche", "n": n })),
            _ => None,
        }
    }
    fn passer(&mut self, t: &str) -> Vec<Value> {
        self.attente.push_str(t);
        let mut l = vec![];
        let texte = |s: &mut Self, t: &str, l: &mut Vec<Value>| {
            let t = if s.debut_ligne { t.trim_start_matches(['\n', '\r', ' ']) } else { t };
            if !t.is_empty() {
                s.debut_ligne = false;
                l.push(json!({ "k": "texte", "t": t }));
            }
        };
        loop {
            let a = std::mem::take(&mut self.attente);
            let Some(i) = a.find("[[") else {
                // un « [ » tout seul à la fin est peut-être le début d'un repère
                let coupe = if a.ends_with('[') { a.len() - 1 } else { a.len() };
                texte(self, &a[..coupe], &mut l);
                self.attente = a[coupe..].to_string();
                return l;
            };
            texte(self, &a[..i], &mut l);
            let suite = &a[i..];
            if let Some(j) = suite.find("]]") {
                match Self::lire(&suite[2..j]) {
                    Some(v) => {
                        l.push(v);
                        self.debut_ligne = true;
                    }
                    None => texte(self, &suite[..j + 2], &mut l),
                }
                self.attente = suite[j + 2..].to_string();
            } else if suite.len() > 900 || suite.contains('\n') {
                texte(self, suite, &mut l);
                return l;
            } else {
                self.attente = suite.to_string();
                return l;
            }
        }
    }
    fn vider(&mut self) -> Option<Value> {
        self.debut_ligne = false;
        let t = std::mem::take(&mut self.attente);
        (!t.is_empty()).then(|| json!({ "k": "texte", "t": t }))
    }
}

pub static ETAT: LazyLock<Mutex<Etat>> = LazyLock::new(|| {
    let mut histo = json!({ "conversations": [], "demandes": [] });
    if let Ok(t) = std::fs::read_to_string(DONNEES.join("historique.json")) {
        if let Ok(Value::Object(h)) = serde_json::from_str::<Value>(&t) {
            for (k, v) in h {
                histo[k] = v;
            }
        }
    }
    Mutex::new(Etat {
        occupe: false,
        session_id: None,
        session_derniere: 0,
        session_conv: None,
        moteur: None,
        conv_etat: HashMap::new(),
        n_moteur: 0,
        fin_recue: false,
        derniere_reponse: String::new(),
        usage: json!({ "cinq": null, "semaine": null, "maj": 0 }),
        contexte_tokens: 0,
        histo,
        quitter: false,
        derniere_sous: 0,
        n_capture: 0,
        echecs_rapides: 0,
        balises: Balises::default(),
    })
});

fn captures_dossier() -> PathBuf {
    DONNEES.join("captures")
}

// ───────── réglages du moteur ─────────
// seuls les plugins utiles à la barre (pilote) sont chargés, sans serveurs MCP : démarrage rapide
fn reglages_moteur() -> String {
    let mut plugins = serde_json::Map::new();
    if let Ok(t) = std::fs::read_to_string(accueil().join(".claude").join("settings.json")) {
        if let Ok(st) = serde_json::from_str::<Value>(&t) {
            if let Some(o) = st["enabledPlugins"].as_object() {
                for k in o.keys() {
                    plugins.insert(k.clone(), json!(k.starts_with("pilote@")));
                }
            }
        }
    }
    for k in ["econome@mes-plugins", "econome@claude-barre", "sculpteur@mes-plugins"] {
        plugins.insert(k.into(), json!(false));
    }
    json!({ "enabledPlugins": plugins, "modelSettings": { "claude-sonnet-5-6": { "effortLevel": "medium" }, "claude-opus-5-6": { "effortLevel": "high" } } }).to_string()
}

// trois niveaux, choisis instantanément (sans appel à un modèle) :
//  Opus : code, création ou réparation d'une appli / d'un site / d'un jeu, 3D ;
//  Haiku : question courte sans action ; Sonnet : le reste. Une conversation passée sur Opus y reste.
fn mots(liste: &str) -> Regex {
    Regex::new(&format!(r"(?iu)(?:^|[^\p{{L}}\d_])(?:{})(?:$|[^\p{{L}}\d_])", liste)).unwrap()
}
static RE_CODE: LazyLock<Regex> = LazyLock::new(|| mots(r"code|coder|codes|script|scripts|programmer|bug|bugs|d[ée]bogu\p{L}*|compil\p{L}*|html|css|javascript|typescript|python|node|electron|rust|tauri|blender|3d|plugin|api|refactor\p{L}*|git|commit|repo|d[ée]p[ôo]t"));
static RE_CREER: LazyLock<Regex> = LazyLock::new(|| mots(r"cr[ée]e[rsz]?|fais|faire|fait|d[ée]velopp\p{L}*|construi\p{L}*|refai\p{L}*|am[ée]lior\p{L}*|corrig\p{L}*|modifi\p{L}*|ajout\p{L}*|r[ée]par\p{L}*|g[ée]n[èée]r\p{L}*|programm\p{L}*|code"));
static RE_OBJET: LazyLock<Regex> = LazyLock::new(|| mots(r"site|sites|appli|applis|application|app|jeu|jeux|page|interface|logiciel|extension|plugin|script|programme|outil|bot|projet|fonctionnalit[ée]s?|bouton|menu|niveau|mod[èe]le|animation|animations|vid[ée]o|vid[ée]os|montage|clip|clips|tiktok|reels?|shorts?|film|films|image|images|photo|photos|logo|affiche|visuel|visuels|design|maquette|pr[ée]sentation|diapo\p{L}*|musique|chanson|son|rendu|document|rapport|carte|dessin|illustration|th[èe]me|style"));
static RE_ACTION: LazyLock<Regex> = LazyLock::new(|| mots(r"ouvr\p{L}*|lanc\p{L}*|ferm\p{L}*|cliqu\p{L}*|mets?|mettre|r[èée]gl\p{L}*|activ\p{L}*|d[ée]sactiv\p{L}*|install\p{L}*|t[ée]l[ée]charg\p{L}*|envoi\p{L}*|envoy\p{L}*|[ée]cri[st]|[ée]crire|tap\p{L}*|cherch\p{L}*|trouv\p{L}*|regard\p{L}*|v[ée]rifi\p{L}*|montr\p{L}*|jou(?:e|es|er|ez)|supprim\p{L}*|d[ée]plac\p{L}*|copi\p{L}*|rang\p{L}*|nettoi\p{L}*|configur\p{L}*|chang\p{L}*|baiss\p{L}*|monte|coupe|red[ée]marr\p{L}*|[ée]tein\p{L}*|rappell?\p{L}*|not(?:e|es|er)|ajout\p{L}*|cr[ée]\p{L}*|fai[st]|faire|lis|lire|r[ée]sum\p{L}*|traduis|[ée]cran|fichier|dossier|mail|message|internet|web|m[ée]t[ée]o|temps|actu\p{L}*|prix|aujourd'hui|demain|cette|ça"));

fn choisir_modele(q: &str, avant: Option<&str>, joints: bool) -> &'static str {
    if avant == Some("opus") {
        return "opus";
    }
    let n = q.chars().count();
    if n > 300 || RE_CODE.is_match(q) || (RE_CREER.is_match(q) && (RE_OBJET.is_match(q) || n > 120)) {
        return "opus";
    }
    if n < 180 && !joints && !RE_ACTION.is_match(q) {
        return "haiku";
    }
    "sonnet"
}

// règles econome (cartes, atelier, leçons) jointes une fois par conversation à la première demande de code
fn regles_econome() -> String {
    let base = accueil().join(".claude").join("econome");
    let b = base.to_string_lossy().replace('\\', "/");
    let lire = |f: &str| std::fs::read_to_string(base.join(f)).map(|t| t.trim().to_string()).unwrap_or_default();
    let mut index = lire("outils/INDEX.md");
    if index.chars().count() > 6000 {
        index = index.chars().take(6000).collect::<String>() + "\n[…index tronqué : lire INDEX.md]";
    }
    let re = Regex::new(r"^- \[global\] \(×?\d*,?\s*[\d-]*\)\s*(.+)$").unwrap();
    let lecons: Vec<String> = lire("lecons.md").lines().filter_map(|l| re.captures(l).map(|c| format!("- {}", c[1].trim()))).collect();
    if !base.join("cartes").exists() && index.is_empty() && lecons.is_empty() {
        return String::new();
    }
    let mut s = format!("<econome>\nRègles de travail pour cette tâche de code (plugin econome) :\n- Cartes de code : {b}/cartes/<nom-du-dossier-projet>.md liste fichiers, sections, fonctions et ids HTML avec numéros de ligne exacts. Avant d'explorer un projet, lis sa carte, puis ne lis que les lignes utiles (offset/limit).\n- Repère avec Grep ; ne relis jamais un fichier déjà lu s'il n'a pas changé.\n- La qualité passe avant les tokens : pour tout ce qui se voit (appli, site, jeu, vidéo, image, 3D), regarde le vrai résultat en image et peaufine jusqu'à ce que ce soit vraiment beau ; vérifie aussi les erreurs en texte.\n- Regroupe les étapes mécaniques dans un seul script ou une seule commande.\n- Atelier : {b}/outils contient des scripts réutilisables (index ci-dessous) ; réutilise-les plutôt que de les réécrire, lance-les avec leur chemin complet.\n");
    if !index.is_empty() {
        s += &format!("<atelier_index>\n{}\n</atelier_index>\n", index);
    }
    if !lecons.is_empty() {
        s += &format!("Leçons apprises avec l'utilisateur (applique-les) :\n{}\n", lecons.join("\n"));
    }
    s + "</econome>"
}

// ───────── limites d'utilisation (session de 5 h, semaine) ─────────
fn maj_usage(e: &mut Etat, rl: &Value) {
    let w = &rl["unifiedWindows"];
    let lire = |x: &Value, def: &Value| {
        if let Some(u) = x["utilization"].as_f64() {
            json!({ "pct": (u * 100.0).round(), "reset": x["resetsAt"].as_f64().unwrap_or(0.0) * 1000.0 })
        } else {
            def.clone()
        }
    };
    e.usage = json!({ "cinq": lire(&w["five_hour"], &e.usage["cinq"]), "semaine": lire(&w["seven_day"], &e.usage["semaine"]), "maj": maintenant_ms() });
    envoyer_usage(e);
}
pub fn usage_complet(e: &Etat) -> Value {
    let mut u = e.usage.clone();
    u["contexte"] = json!(e.contexte_tokens);
    u
}
fn envoyer_usage(e: &Etat) {
    emettre("usage", usage_complet(e));
    let mut m = usage_complet(e);
    m["k"] = json!("usage");
    crate::distant::diffuser(&m);
}
/// Limites lues sur le compte Claude (quand le flux n'en a pas donné depuis 3 min).
pub fn lire_usage_compte() {
    {
        let e = ETAT.lock().unwrap();
        if maintenant_ms().saturating_sub(e.usage["maj"].as_u64().unwrap_or(0)) < 180_000 {
            envoyer_usage(&e);
            return;
        }
    }
    std::thread::spawn(|| {
        let Ok(t) = std::fs::read_to_string(accueil().join(".claude").join(".credentials.json")) else { return };
        let Ok(c) = serde_json::from_str::<Value>(&t) else { return };
        let Some(jeton) = c["claudeAiOauth"]["accessToken"].as_str() else { return };
        let Ok(client) = reqwest::blocking::Client::builder().timeout(Duration::from_secs(8)).build() else { return };
        let Ok(r) = client.get("https://api.anthropic.com/api/oauth/usage").bearer_auth(jeton).header("anthropic-beta", "oauth-2025-04-20").send() else { return };
        if !r.status().is_success() {
            return;
        }
        let Ok(j) = r.json::<Value>() else { return };
        let lire = |x: &Value| {
            x["utilization"].as_f64().map(|u| {
                let reset = chrono::DateTime::parse_from_rfc3339(x["resets_at"].as_str().unwrap_or("")).map(|d| d.timestamp_millis()).unwrap_or(0);
                json!({ "pct": u.round(), "reset": reset })
            })
        };
        let mut e = ETAT.lock().unwrap();
        let cinq = lire(&j["five_hour"]).unwrap_or(e.usage["cinq"].clone());
        let semaine = lire(&j["seven_day"]).unwrap_or(e.usage["semaine"].clone());
        e.usage = json!({ "cinq": cinq, "semaine": semaine, "maj": maintenant_ms() });
        envoyer_usage(&e);
    });
}

// ───────── processus Claude Code ─────────
fn lancer_moteur(e: &mut Etat, reprise: Option<String>) -> bool {
    if e.quitter || !crate::installation::CONNECTE.load(Ordering::SeqCst) {
        return false;
    }
    let Some(claude) = crate::installation::claude() else { return false };
    let mut args: Vec<String> = [
        "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--replay-user-messages",
        "--permission-mode", "bypassPermissions", "--append-system-prompt", CONSIGNE_VOIX, "--strict-mcp-config", "--mcp-config", r#"{"mcpServers":{}}"#,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    args.push("--settings".into());
    args.push(reglages_moteur());
    args.push("--model".into());
    args.push("sonnet".into());
    if let Some(r) = &reprise {
        args.push("--resume".into());
        args.push(r.clone());
    }
    let mut cmd = commande(&claude);
    cmd.args(&args).current_dir(dossier_travail()).env("CLAUDE_BARRE", "1").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut enfant = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            noter(format!("moteur : {}", err));
            return false;
        }
    };
    e.n_moteur += 1;
    let id = e.n_moteur;
    let erreurs = Arc::new(Mutex::new(String::new()));
    let stdin = enfant.stdin.take().unwrap();
    let stdout = enfant.stdout.take().unwrap();
    let mut stderr = enfant.stderr.take().unwrap();
    let conv = reprise.as_ref().and_then(|r| e.conv_etat.get(r).cloned()).unwrap_or_default();
    e.moteur = Some(Moteur {
        id,
        pid: enfant.id(),
        stdin,
        session: reprise,
        modele: "sonnet".into(),
        en_cours: false,
        envoyes: 0,
        consommes: 0,
        conv,
        attente: 0,
        mort: false,
        erreurs: erreurs.clone(),
        debut: maintenant_ms(),
    });
    let err2 = erreurs.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 2048];
        while let Ok(n) = stderr.read(&mut buf) {
            if n == 0 {
                break;
            }
            let mut s = err2.lock().unwrap();
            s.push_str(&String::from_utf8_lossy(&buf[..n]));
            if s.len() > 4000 {
                let coupe = s.len() - 2000;
                let coupe = (coupe..s.len()).find(|&i| s.is_char_boundary(i)).unwrap_or(0);
                *s = s[coupe..].to_string();
            }
        }
    });
    std::thread::spawn(move || {
        for ligne in BufReader::new(stdout).lines() {
            let Ok(ligne) = ligne else { break };
            let Ok(j) = serde_json::from_str::<Value>(&ligne) else { continue };
            ligne_moteur(id, j);
        }
        let code = enfant.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
        fin_moteur(id, code);
    });
    true
}

fn ecrire(m: &mut Moteur, v: Value) {
    let _ = m.stdin.write_all(format!("{}\n", v).as_bytes());
    let _ = m.stdin.flush();
}

fn ligne_moteur(id: u64, j: Value) {
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let courant = e.moteur.as_ref().map(|m| m.id == id).unwrap_or(false);
    if let Some(sid) = j["session_id"].as_str() {
        if courant {
            let m = e.moteur.as_mut().unwrap();
            m.session = Some(sid.to_string());
            e.conv_etat.insert(sid.to_string(), m.conv.clone());
        }
    }
    if j["type"] == "rate_limit_event" {
        maj_usage(e, &j["rate_limit_info"]);
        return;
    }
    if !courant || !e.moteur.as_ref().unwrap().en_cours {
        return;
    }
    let m = e.moteur.as_mut().unwrap();
    m.attente += 1;
    let sans_parent = j["parent_tool_use_id"].is_null();
    // nos messages reviennent en écho quand Claude les prend (au début du tour, ou en cours de tour s'ils ont été ajoutés)
    if j["type"] == "user" && sans_parent {
        let c = &j["message"]["content"];
        let echo = c.is_string() || c.as_array().map(|a| !a.iter().any(|b| b["type"] == "tool_result")).unwrap_or(false);
        if echo {
            m.consommes += 1;
            if m.consommes > 1 {
                envoyer(json!({ "k": "pris" }));
            }
            return;
        }
    }
    if j["type"] == "assistant" && sans_parent {
        let u = &j["message"]["usage"];
        if u.is_object() {
            e.contexte_tokens = u["input_tokens"].as_u64().unwrap_or(0) + u["cache_creation_input_tokens"].as_u64().unwrap_or(0) + u["cache_read_input_tokens"].as_u64().unwrap_or(0);
        }
    }
    traiter(e, &j);
    if j["type"] == "result" {
        let m = e.moteur.as_mut().unwrap();
        // un message ajouté pendant le travail et pas encore pris : Claude enchaîne un tour de plus
        if m.consommes < m.envoyes {
            envoyer(json!({ "k": "bloc" }));
            let attente = m.attente;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(8));
                let mut e = ETAT.lock().unwrap();
                if e.moteur.as_ref().map(|m| m.id == id && m.attente == attente).unwrap_or(false) {
                    fin_tour(&mut e, 0);
                }
            });
        } else {
            fin_tour(e, 0);
        }
    }
}

fn fin_moteur(id: u64, code: i32) {
    let mut e = ETAT.lock().unwrap();
    let Some(m) = e.moteur.as_ref() else { return };
    if m.id != id {
        return;
    }
    let vecu = maintenant_ms().saturating_sub(m.debut);
    let derniere = m.erreurs.lock().unwrap().trim().lines().last().unwrap_or("").to_string();
    if m.en_cours {
        if !e.fin_recue {
            envoyer(json!({ "k": "erreur", "t": if derniere.is_empty() { format!("Claude s'est arrêté (code {})", code) } else { derniere.clone() } }));
        }
        fin_tour(&mut e, code);
    }
    e.moteur.as_mut().unwrap().mort = true;
    e.moteur = None;
    noter(format!("moteur arrêté (code {}) {}", code, derniere.chars().take(200).collect::<String>()));
    // un moteur qui meurt tout de suite plusieurs fois : on arrête de le relancer en boucle
    e.echecs_rapides = if vecu < 8000 { e.echecs_rapides + 1 } else { 0 };
    if e.quitter || e.echecs_rapides >= 4 {
        if e.echecs_rapides >= 4 {
            noter("moteur : trop d'échecs de suite, relance à la prochaine demande");
        }
        return;
    }
    drop(e);
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(1500));
        let mut e = ETAT.lock().unwrap();
        if e.moteur.is_none() && !e.quitter {
            let s = e.session_id.clone();
            lancer_moteur(&mut e, s);
        }
    });
}

fn tuer_moteur(e: &mut Etat) {
    if let Some(mut m) = e.moteur.take() {
        m.en_cours = false;
        tuer_arbre(m.pid);
    }
}

/// conversation changée (nouvelle, historique) : le moteur chaud suit tout de suite
pub fn prechauffer(e: &mut Etat) {
    if e.occupe || e.quitter {
        return;
    }
    let ok = e.moteur.as_ref().map(|m| m.session == e.session_id).unwrap_or(false);
    if !ok {
        tuer_moteur(e);
        let s = e.session_id.clone();
        lancer_moteur(e, s);
    }
}

/// dernière fois que Claude Code a servi (demande, fin de réponse, ouverture de la barre)
static ACTIVITE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static VEILLE_LANCEE: AtomicBool = AtomicBool::new(false);
const VEILLE_APRES_MS: u64 = 5 * 60 * 1000;

pub fn demarrer_moteur() {
    ACTIVITE.store(maintenant_ms(), Ordering::SeqCst);
    {
        let mut e = ETAT.lock().unwrap();
        if e.moteur.is_none() {
            lancer_moteur(&mut e, None);
        }
    }
    // Claude Code (~300 Mo) est mis en veille quand il ne sert pas ; il se réveille à l'ouverture de la barre
    if !VEILLE_LANCEE.swap(true, Ordering::SeqCst) {
        std::thread::spawn(|| loop {
            std::thread::sleep(Duration::from_secs(30));
            let mut e = ETAT.lock().unwrap();
            if e.quitter {
                break;
            }
            let inactif = maintenant_ms().saturating_sub(ACTIVITE.load(Ordering::SeqCst)) > VEILLE_APRES_MS;
            if e.moteur.is_some() && !e.occupe && !VISIBLE.load(Ordering::SeqCst) && inactif {
                tuer_moteur(&mut e);
                noter("moteur en veille (inactif)");
            }
        });
    }
}

/// la barre s'ouvre : Claude Code se relance pendant que tu écris (prêt quand tu valides)
pub fn reveiller() {
    ACTIVITE.store(maintenant_ms(), Ordering::SeqCst);
    if !crate::installation::CONNECTE.load(Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        let mut e = ETAT.lock().unwrap();
        if e.moteur.is_none() && !e.quitter && !e.occupe {
            // conversation expirée : on repart sur une neuve, comme le fera la demande
            let expire = (conf_num("nouvelleConversationApresMin", 30.0) * 60000.0) as u64;
            if maintenant_ms().saturating_sub(e.session_derniere) > expire {
                e.session_id = None;
                e.session_conv = None;
            }
            let s = e.session_id.clone();
            lancer_moteur(&mut e, s);
            noter("moteur réveillé");
        }
    });
}

/// Une demande : texte simple (mobile) ou { question, contexte, fichiers, mobile }.
pub fn demander(entree: Value) {
    if !crate::installation::CONNECTE.load(Ordering::SeqCst) {
        envoyer(json!({ "k": "erreur", "t": "Connecte d'abord ton compte Claude (bouton Se connecter)." }));
        crate::installation::rappeler();
        return;
    }
    let d = if let Some(s) = entree.as_str() { json!({ "question": s }) } else { entree };
    let question = d["question"].as_str().unwrap_or("").trim().to_string();
    let fichiers: Vec<String> = d["fichiers"].as_array().map(|a| a.iter().filter_map(|f| f.as_str().map(String::from)).collect()).unwrap_or_default();
    let mut texte = question.clone();
    if !fichiers.is_empty() {
        texte = format!("Fichiers joints (chemins) :\n{}\n\n{}", fichiers.iter().map(|f| format!("- {}", f)).collect::<Vec<_>>().join("\n"), texte);
    }
    if let Some(c) = d["contexte"].as_str() {
        if !c.is_empty() {
            texte = format!("{}\n\n{}", c, texte);
        }
    }
    if texte.trim().is_empty() {
        return;
    }
    ACTIVITE.store(maintenant_ms(), Ordering::SeqCst);
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    e.echecs_rapides = 0;
    // Claude travaille déjà : le message s'ajoute à la file au lieu de tout couper
    if e.occupe {
        if let Some(m) = e.moteur.as_mut() {
            if m.en_cours && !m.mort {
                m.envoyes += 1;
                noter(format!("ajout en cours de travail : {}", question.chars().take(80).collect::<String>()));
                ecrire(m, json!({ "type": "user", "message": { "role": "user", "content": texte } }));
                envoyer(json!({ "k": "file", "t": question }));
                return;
            }
        }
        arreter(e);
    }
    let maintenant = maintenant_ms();
    let expire = (conf_num("nouvelleConversationApresMin", 30.0) * 60000.0) as u64;
    if maintenant.saturating_sub(e.session_derniere) > expire {
        e.session_id = None;
        e.session_conv = None;
    }
    e.session_derniere = maintenant;
    let ok = e.moteur.as_ref().map(|m| m.session == e.session_id && !m.mort).unwrap_or(false);
    if !ok {
        tuer_moteur(e);
        let s = e.session_id.clone();
        lancer_moteur(e, s);
    }
    let Some(m) = e.moteur.as_mut() else {
        envoyer(json!({ "k": "erreur", "t": "Claude Code n'a pas pu démarrer." }));
        return;
    };
    let modele = choisir_modele(&question, m.conv.modele.as_deref(), !fichiers.is_empty());
    m.conv.modele = Some(modele.into());
    if modele == "opus" && !m.conv.econome {
        let r = regles_econome();
        if !r.is_empty() {
            texte = format!("{}\n\n{}", r, texte);
        }
        m.conv.econome = true;
    }
    if let Some(s) = m.session.clone() {
        e.conv_etat.insert(s, m.conv.clone());
    }
    if m.modele != modele {
        m.modele = modele.into();
        ecrire(m, json!({ "type": "control_request", "request_id": format!("m{}", maintenant), "request": { "subtype": "set_model", "model": modele } }));
    }
    noter(format!("demande ({}) : {}", modele, question.chars().take(80).collect::<String>()));
    m.en_cours = true;
    m.envoyes = 1;
    m.consommes = 0;
    ecrire(m, json!({ "type": "user", "message": { "role": "user", "content": texte } }));
    e.occupe = true;
    e.fin_recue = false;
    e.balises = Balises::default();
    let nouvelle = e.session_id.is_none();
    if d["mobile"].as_bool().unwrap_or(false) {
        envoyer(json!({ "k": "debut", "nouvelle": nouvelle, "modele": modele, "mobile": true, "q": question }));
    } else {
        envoyer(json!({ "k": "debut", "nouvelle": nouvelle, "modele": modele }));
    }
}

fn fin_tour(e: &mut Etat, code: i32) {
    let Some(m) = e.moteur.as_mut() else { return };
    if !m.en_cours {
        return;
    }
    m.attente += 1;
    m.en_cours = false;
    e.occupe = false;
    e.balises.vider().into_iter().for_each(envoyer);
    ACTIVITE.store(maintenant_ms(), Ordering::SeqCst);
    noter(format!("claude fini code={} session={:?}", code, e.session_id));
    envoyer(json!({ "k": "fin" }));
    e.fin_recue = false;
    // la barre a été fermée pendant le travail : petite notification
    if !VISIBLE.load(Ordering::SeqCst) {
        let corps = Regex::new(r"(?s)```.*?```").unwrap().replace_all(&e.derniere_reponse, " ");
        let corps = Regex::new(r"\[\[[^\]]*\]\]").unwrap().replace_all(&corps, "");
        let corps = Regex::new(r"[*#`_>]").unwrap().replace_all(&corps, "");
        let corps = Regex::new(r"\s+").unwrap().replace_all(&corps, " ").trim().to_string();
        let corps = if corps.chars().count() > 180 { corps.chars().take(177).collect::<String>() + "…" } else if corps.is_empty() { "Réponse prête.".into() } else { corps };
        crate::notifier("Hey Claude a fini", &corps);
    }
    e.derniere_reponse.clear();
}

fn traiter(e: &mut Etat, j: &Value) {
    if let Some(s) = j["session_id"].as_str() {
        e.session_id = Some(s.to_string());
    }
    let sous = !j["parent_tool_use_id"].is_null();
    let t = j["type"].as_str().unwrap_or("");
    if t == "stream_event" {
        let ev = &j["event"];
        if ev["type"] == "content_block_delta" {
            if ev["delta"]["type"] == "text_delta" {
                if sous {
                    envoyer(json!({ "k": "pensee", "t": ev["delta"]["text"] }));
                } else {
                    e.balises.passer(ev["delta"]["text"].as_str().unwrap_or("")).into_iter().for_each(envoyer);
                }
            } else if ev["delta"]["type"] == "thinking_delta" {
                envoyer(json!({ "k": "pensee", "t": ev["delta"]["thinking"] }));
            }
        } else if ev["type"] == "content_block_start" {
            if !sous {
                e.balises.vider().into_iter().for_each(envoyer);
                if ev["content_block"]["type"] == "text" {
                    envoyer(json!({ "k": "bloc" }));
                }
            }
            // il va se servir de l'écran : la barre s'efface dès maintenant, avant sa première capture
            let nom = ev["content_block"]["name"].as_str().unwrap_or("");
            if nom.starts_with("mcp__pilote__") {
                crate::fenetres::pilotage();
            }
        }
        return;
    }
    if t == "assistant" {
        for b in j["message"]["content"].as_array().cloned().unwrap_or_default() {
            let nom = b["name"].as_str().unwrap_or("");
            let entree = if b["input"].is_object() { b["input"].clone() } else { json!({}) };
            if b["type"] == "tool_use" {
                if nom.starts_with("mcp__pilote__") || entree["subagent_type"].as_str().unwrap_or("").starts_with("pilote") {
                    crate::fenetres::pilotage();
                }
                if nom == "mcp__pilote__faire" {
                    crate::mini::suivre(b["id"].as_str().unwrap_or(""));
                }
                if matches!(nom, "Write" | "Edit" | "MultiEdit" | "NotebookEdit") {
                    if let Some(f) = entree["file_path"].as_str() {
                        let c = resoudre(f);
                        envoyer(json!({ "k": "fichier", "chemin": c.to_string_lossy(), "cree": nom == "Write" && !c.exists() }));
                    }
                }
                envoyer(json!({ "k": "outil", "t": format!("{}{}", if sous { "↳ " } else { "" }, libelle(nom, &entree)), "dire": phrase_orale(nom, &entree) }));
            }
            // un sous-agent n'envoie pas toujours de flux partiel : son texte complet va au raisonnement
            if sous && b["type"] == "text" {
                if let Some(tx) = b["text"].as_str() {
                    if !tx.is_empty() {
                        envoyer(json!({ "k": "pensee", "t": format!("\n{}\n", tx) }));
                    }
                }
            }
        }
        return;
    }
    if t == "user" {
        images(e, j, sous);
        return;
    }
    if t == "system" && j["subtype"] == "ui_status" {
        if let Some(tx) = j["text"].as_str() {
            envoyer(json!({ "k": "statut", "t": tx }));
            return;
        }
    }
    if t == "result" {
        if let Some(r) = j["result"].as_str() {
            e.derniere_reponse = r.to_string();
        }
    }
    if t == "result" || !j["total_cost_usd"].is_null() {
        e.fin_recue = true;
        if j["is_error"].as_bool().unwrap_or(false) {
            envoyer(json!({ "k": "erreur", "t": j["result"].as_str().unwrap_or("erreur") }));
        }
    }
}

// ───────── captures : chaque image que Claude regarde s'affiche dans la barre ─────────
fn images(e: &mut Etat, j: &Value, sous: bool) {
    for b in j["message"]["content"].as_array().cloned().unwrap_or_default() {
        if b["type"] != "tool_result" {
            continue;
        }
        if let Some(id) = b["tool_use_id"].as_str().filter(|i| !i.is_empty()) {
            crate::mini::finir(id);
        }
        for c in b["content"].as_array().cloned().unwrap_or_default() {
            if c["type"] == "image" {
                if let Some(d) = c["source"]["data"].as_str() {
                    capture(e, d, sous);
                }
            }
        }
    }
}
fn capture(e: &mut Etat, b64: &str, sous: bool) {
    // un agent (pilote) prend beaucoup de captures : une toutes les 8 s suffit pour suivre
    if sous && maintenant_ms().saturating_sub(e.derniere_sous) < 8000 {
        return;
    }
    if sous {
        e.derniere_sous = maintenant_ms();
    }
    let Ok(octets) = base64::engine::general_purpose::STANDARD.decode(b64) else { return };
    let Ok(img) = image::load_from_memory(&octets) else { return };
    let _ = std::fs::create_dir_all(captures_dossier());
    e.n_capture += 1;
    let f = captures_dossier().join(format!("{}-{}.jpg", maintenant_ms(), e.n_capture));
    if std::fs::write(&f, jpeg(&img, 90)).is_err() {
        return;
    }
    envoyer(json!({ "k": "image", "src": vignette(&img), "fichier": f.to_string_lossy() }));
}
pub fn nettoyer_captures() {
    if let Ok(l) = std::fs::read_dir(captures_dossier()) {
        for f in l.flatten() {
            if let Ok(t) = f.metadata().and_then(|m| m.modified()) {
                if t.elapsed().map(|d| d.as_secs() > 60 * 86400).unwrap_or(false) {
                    let _ = std::fs::remove_file(f.path());
                }
            }
        }
    }
}
pub fn est_capture(f: &str) -> bool {
    PathBuf::from(f).starts_with(captures_dossier())
}

// ───────── libellés : ce que la barre affiche et ce que la voix dit d'une action ─────────
fn libelle(nom: &str, i: &Value) -> String {
    let s = |k: &str| i[k].as_str().unwrap_or("").to_string();
    let base = |p: String| p.rsplit(['\\', '/']).next().unwrap_or("").to_string();
    if let Some(o) = nom.strip_prefix("mcp__pilote__") {
        if o == "faire" {
            return "🖱 Mini s’en occupe".into(); // ses gestes s'affichent dessous, en direct
        }
        if !s("note").is_empty() {
            return format!("🖱 {}", s("note"));
        }
        let t = match o {
            "souris" => "clique",
            "clavier" => "tape au clavier",
            "ecran" => "regarde l’écran",
            "elements" => "lit les boutons",
            "enchainer" => "enchaîne des actions",
            "lire" => "lit l’écran",
            x => x,
        };
        return format!("🖱 {}", t);
    }
    match nom {
        "Bash" | "PowerShell" => format!("⌘ {}", if s("description").is_empty() { s("command").chars().take(70).collect() } else { s("description") }),
        "Read" => format!("📄 lit {}", base(s("file_path"))),
        "Edit" | "Write" => format!("✏️ modifie {}", base(s("file_path"))),
        "Grep" => format!("🔎 cherche « {} »", s("pattern")),
        "Glob" => "🔎 cherche des fichiers".into(),
        "Agent" | "Task" => format!("🤖 agent : {}", s("description")),
        "WebSearch" => format!("🌐 cherche : {}", s("query")),
        "WebFetch" => "🌐 lit une page web".into(),
        "Skill" => format!("🧩 compétence {}", s("skill")),
        "ToolSearch" => "🧰 charge des outils".into(),
        _ => {
            let d = s("description");
            if d.is_empty() {
                format!("⚙ {}", Regex::new(r"^mcp__[^_]+__").unwrap().replace(nom, ""))
            } else {
                format!("⚙ {}", d)
            }
        }
    }
}
fn phrase_orale(nom: &str, i: &Value) -> &'static str {
    if nom.starts_with("mcp__pilote__") {
        return ""; // Mini (le personnage) annonce déjà ses gestes à voix haute
    }
    match nom {
        "Read" => "Je lis un fichier.",
        "Edit" | "Write" => "Je modifie un fichier.",
        "Grep" | "Glob" => "Je cherche dans tes fichiers.",
        "Bash" | "PowerShell" => "Je lance une petite commande.",
        "WebSearch" => "Je cherche sur internet.",
        "WebFetch" => "Je lis une page internet.",
        "Agent" | "Task" => {
            if i["subagent_type"].as_str().unwrap_or("").starts_with("pilote") {
                "Mini, à toi de jouer !"
            } else {
                "Je confie une partie du travail à un assistant."
            }
        }
        _ => "",
    }
}

/// arrêter la réponse en cours : le moteur est remplacé par un neuf sur la même conversation (rien n'est perdu)
pub fn arreter(e: &mut Etat) {
    if !e.occupe {
        return;
    }
    e.occupe = false;
    crate::fenetres::repos();
    tuer_moteur(e);
    let s = e.session_id.clone();
    lancer_moteur(e, s);
}
pub fn arreter_tout() {
    let mut e = ETAT.lock().unwrap();
    arreter(&mut e);
    envoyer(json!({ "k": "fin", "arrete": true }));
}
pub fn nouvelle() {
    let mut e = ETAT.lock().unwrap();
    arreter(&mut e);
    e.session_id = None;
    e.session_conv = None;
    prechauffer(&mut e);
}
pub fn quitter() {
    let mut e = ETAT.lock().unwrap();
    e.quitter = true;
    tuer_moteur(&mut e);
}

/// conversation expirée pendant que la barre dort : on prépare déjà un moteur neuf
pub fn veille_conversation() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(60));
        let mut e = ETAT.lock().unwrap();
        let expire = (conf_num("nouvelleConversationApresMin", 30.0) * 60000.0) as u64;
        if !e.occupe && e.session_id.is_some() && maintenant_ms().saturating_sub(e.session_derniere) > expire {
            e.session_id = None;
            e.session_conv = None;
            tuer_moteur(&mut e);
            lancer_moteur(&mut e, None);
        }
    });
}

// ───────── historique : conversations + demandes ─────────
static MINUTEUR_HISTO: LazyLock<Mutex<u64>> = LazyLock::new(|| Mutex::new(0));
fn sauver_histo() {
    let n = {
        let mut m = MINUTEUR_HISTO.lock().unwrap();
        *m += 1;
        *m
    };
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        if *MINUTEUR_HISTO.lock().unwrap() != n {
            return;
        }
        let t = ETAT.lock().unwrap().histo.to_string();
        let _ = std::fs::write(DONNEES.join("historique.json"), t);
    });
}
pub fn memoriser(x: Value) {
    let Some(q) = x["q"].as_str().filter(|q| !q.is_empty()) else { return };
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let Some(sid) = e.session_id.clone() else { return };
    let convs = e.histo["conversations"].as_array_mut().unwrap();
    let pos = e.session_conv.as_ref().and_then(|c| convs.iter().position(|x| x["cle"].as_str() == Some(c)));
    let mut c = match pos {
        Some(i) => convs.remove(i),
        None => {
            e.session_conv = Some(sid.clone());
            json!({ "cle": sid, "titre": q.chars().take(90).collect::<String>(), "cree": maintenant_ms(), "echanges": [] })
        }
    };
    c["reprise"] = json!(sid);
    c["maj"] = json!(maintenant_ms());
    let fichiers: Vec<Value> = x["fichiers"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|f| f["chemin"].is_string())
        .take(40)
        .map(|f| json!({ "chemin": f["chemin"], "cree": f["cree"].as_bool().unwrap_or(false) }))
        .collect();
    let captures: Vec<Value> = x["captures"].as_array().cloned().unwrap_or_default().into_iter().filter(|f| f.is_string()).take(30).collect();
    let r: String = x["r"].as_str().unwrap_or("").chars().take(20000).collect();
    let ech = c["echanges"].as_array_mut().unwrap();
    let mut n = json!({ "q": q, "r": r, "fichiers": fichiers, "captures": captures, "t": maintenant_ms() });
    // ce qui permet de revoir le travail tel qu'il s'est passé : étapes, plan, réponse finale, question en suspens
    for k in ["etapes", "plan"] {
        if let Some(l) = x[k].as_array().filter(|l| !l.is_empty()) {
            n[k] = json!(l.iter().take(60).collect::<Vec<_>>());
        }
    }
    for k in ["fin", "attend", "duree"] {
        if !x[k].is_null() {
            n[k] = x[k].clone();
        }
    }
    ech.push(n);
    if ech.len() > 60 {
        let n = ech.len() - 60;
        ech.drain(0..n);
    }
    convs.insert(0, c);
    convs.truncate(150);
    drop(g);
    sauver_histo();
}
pub fn demande(q: String) {
    let mut e = ETAT.lock().unwrap();
    let d = e.histo["demandes"].as_array_mut().unwrap();
    d.retain(|x| x.as_str() != Some(&q));
    d.insert(0, json!(q));
    d.truncate(200);
    drop(e);
    sauver_histo();
}
pub fn historique() -> Value {
    let e = ETAT.lock().unwrap();
    let convs: Vec<Value> = e.histo["conversations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            let ech = c["echanges"].as_array().cloned().unwrap_or_default();
            let texte: String = ech.iter().filter_map(|x| x["q"].as_str()).collect::<Vec<_>>().join(" ").chars().take(2000).collect();
            let der = ech.last().cloned().unwrap_or(Value::Null);
            let fin: String = der["fin"].as_str().unwrap_or("").replace("**", "").split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect();
            let titre = c["titre"].as_str().unwrap_or("").split("\n+ ").next().unwrap_or("");
            json!({ "cle": c["cle"], "titre": titre, "maj": c["maj"], "n": ech.len(), "texte": texte, "fin": fin, "attend": der["attend"].as_bool().unwrap_or(false) })
        })
        .collect();
    json!({ "conversations": convs, "demandes": e.histo["demandes"], "active": e.session_conv })
}
pub fn historique_court() -> Value {
    let e = ETAT.lock().unwrap();
    let convs: Vec<Value> = e.histo["conversations"]
        .as_array()
        .unwrap()
        .iter()
        .take(80)
        .map(|c| json!({ "cle": c["cle"], "titre": c["titre"], "maj": c["maj"], "n": c["echanges"].as_array().map(|a| a.len()).unwrap_or(0), "active": e.session_conv.as_deref() == c["cle"].as_str() }))
        .collect();
    json!(convs)
}
pub fn reprendre_conversation(cle: &str, max_captures: usize) -> Value {
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let Some(c) = e.histo["conversations"].as_array().unwrap().iter().find(|x| x["cle"].as_str() == Some(cle)).cloned() else { return Value::Null };
    arreter(e);
    e.session_conv = Some(cle.to_string());
    e.session_id = Some(c["reprise"].as_str().or(c["cle"].as_str()).unwrap_or(cle).to_string());
    e.session_derniere = maintenant_ms();
    prechauffer(e);
    drop(g);
    let echanges: Vec<Value> = c["echanges"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|x| {
            let caps: Vec<String> = x["captures"].as_array().cloned().unwrap_or_default().iter().filter_map(|f| f.as_str().map(String::from)).filter(|f| PathBuf::from(f).exists()).collect();
            let debut = caps.len().saturating_sub(max_captures);
            let vignettes: Vec<Value> = caps[debut..].iter().filter_map(|f| image::open(f).ok().map(|img| json!({ "src": vignette(&img), "fichier": f }))).collect();
            json!({ "q": x["q"], "r": x["r"], "fin": x["fin"], "etapes": x["etapes"], "plan": x["plan"], "duree": x["duree"], "fichiers": if x["fichiers"].is_array() { x["fichiers"].clone() } else { json!([]) }, "captures": vignettes })
        })
        .collect();
    json!({ "titre": c["titre"], "echanges": echanges })
}
pub fn etat_libre() -> (bool, u64) {
    let e = ETAT.lock().unwrap();
    (e.occupe, e.session_derniere)
}

#[cfg(test)]
mod tests_balises {
    use super::Balises;
    fn jouer(morceaux: &[&str]) -> String {
        let mut b = Balises::default();
        let mut l: Vec<_> = morceaux.iter().flat_map(|m| b.passer(m)).collect();
        l.extend(b.vider());
        l.iter().map(|v| match v["k"].as_str().unwrap() { "texte" => v["t"].as_str().unwrap().to_string(), k => format!("<{}{}>", k, v["l"].as_array().map(|l| l.len() as u64).or(v["n"].as_u64()).unwrap_or(0)) }).collect()
    }
    #[test]
    fn reperes() {
        assert_eq!(jouer(&["[", "[plan: ouvrir Word | éc", "rire]", "]\n\nJe commence."]), "<plan2>Je commence.");
        assert_eq!(jouer(&["Voilà.\n[[fait: 1]]\nEnsuite [1] et [[note]] fin"]), "Voilà.\n<coche1>Ensuite [1] et [[note]] fin");
        assert_eq!(jouer(&["un tableau [", "0] puis ["]), "un tableau [0] puis [");
        assert_eq!(jouer(&["[[fait: 1]][[fait: 2]] Terminé"]), "<coche1><coche2>Terminé");
    }
}
#[cfg(test)]
mod tests_modele {
    use super::choisir_modele;
    #[test]
    fn creations_sur_opus() {
        assert_eq!(choisir_modele("tu va me faire une vidéo tiktok avec ces 2 vidéos brutes", None, false), "opus");
        assert_eq!(choisir_modele("crée moi un logo pour mon site", None, false), "opus");
        assert_eq!(choisir_modele("fais un montage de mes photos", None, false), "opus");
        assert_eq!(choisir_modele("ouvre le bloc-notes", None, false), "sonnet");
        assert_eq!(choisir_modele("quelle heure est-il", None, false), "haiku");
    }
}
