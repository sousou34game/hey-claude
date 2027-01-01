// Claude Code en mode headless : un processus par fenêtre de conversation, gardé ouvert et prêt (stream-json en
// entrée et en sortie). Chacun travaille de son côté ; tout ce qu'il fait part à la page au fil de l'eau.
use crate::outils::*;
use crate::{emettre, envoyer, VISIBLE};
use base64::Engine;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::io::AsRawHandle;
use std::path::PathBuf;
use std::process::{ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

const CONSIGNE_VOIX: &str = include_str!("consigne.txt");

#[derive(Clone, Default)]
pub struct ConvEtat {
    modele: Option<String>,
}

pub struct Moteur {
    id: u64,
    profil: String,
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
    reprise: Option<String>, // la session avec laquelle il a été lancé
    tours: u32,
    dernier: u64,         // dernier signe de vie
    compacte: bool,       // il range sa mémoire : c'est long et silencieux
    outils: Vec<Outil>,   // lancés, pas encore revenus
    taches: Vec<Tache>,   // commandes qui tournent, devant ou derrière
    a_dire: Vec<String>,  // messages envoyés que Claude n'a pas encore pris
    annonce: Vec<String>, // commandes de derrière dont la page est au courant
    coupe: bool,          // on vient de lui faire lâcher une attente : la fin de ce tour n'est pas une erreur
}
struct Outil {
    id: String,
    nom: String,
    depuis: u64,
    sous: bool,
    laisse: bool, // on lui a déjà demandé de continuer derrière
}
struct Tache {
    id: String,
    outil: String,
    titre: String,
    depuis: u64,
    fond: bool,
    taille: u64,
    demandee: bool,
}

/// Une fenêtre de conversation : son Claude, sa session, sa réponse en cours.
#[derive(Default)]
struct Conv {
    id: u64,
    occupe: bool,
    session_id: Option<String>,
    profil_session: Option<String>,
    rappel_du_fil: bool,
    session_derniere: u64,
    session_conv: Option<String>,
    projet: Option<String>, // le projet que Claude a choisi pour cette conversation
    projet_vu: u64,         // ce qui s'est dit ailleurs dans le projet est connu jusque-là
    moteur: Option<Moteur>,
    fin_recue: bool,
    derniere_reponse: String,
    contexte_tokens: u64,
    derniere_sous: u64,
    echecs_rapides: u32,
    relances: u32, // relancé tout seul pendant cette demande
    balises: Balises,
    activite: u64, // dernière fois que son Claude a servi
    ecrit: String, // l'outil dont Claude est en train d'écrire la commande
    modele_avant: Option<String>, // celui de la conversation oubliée, pour « continue »
}
pub struct Etat {
    convs: Vec<Conv>,
    active: u64, // la fenêtre où l'on écrit
    conv_etat: HashMap<String, ConvEtat>,
    n_moteur: u64,
    pub usage: Value,
    pub histo: Value,
    pub quitter: bool,
    n_capture: u64,
}
impl Etat {
    /// la fenêtre `id`, créée si la page (ou le téléphone) vient de l'ouvrir
    fn c(&mut self, id: u64) -> &mut Conv {
        let i = self.convs.iter().position(|c| c.id == id).unwrap_or_else(|| {
            self.convs.push(Conv { id, ..Default::default() });
            self.convs.len() - 1
        });
        &mut self.convs[i]
    }
    fn existe(&self, id: u64) -> bool {
        self.convs.iter().any(|c| c.id == id)
    }
    fn conv_du_moteur(&self, id: u64) -> Option<u64> {
        self.convs.iter().find(|c| c.moteur.as_ref().is_some_and(|m| m.id == id)).map(|c| c.id)
    }
    /// celle du téléphone : la dernière qu'il a suivie, sinon celle où l'on écrit
    fn du_telephone(&self) -> u64 {
        let t = TEL.load(Ordering::SeqCst);
        if self.existe(t) { t } else { self.active }
    }
}
/// la fenêtre que suit le téléphone (lue par distant.rs, sans prendre ETAT)
pub static TEL: AtomicU64 = AtomicU64::new(1);
/// la fenêtre où l'on écrit (lue par fenetres.rs, sans prendre ETAT)
pub static ACTIVE: AtomicU64 = AtomicU64::new(1);

/// un évènement d'une fenêtre, pour la page et le téléphone
pub fn dire(conv: u64, mut m: Value) {
    m["conv"] = json!(conv);
    envoyer(m);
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
            "filme" => Some(json!({ "k": "filme", "t": reste.trim() })),
            "ouvre" => Some(json!({ "k": "ouvre", "t": reste.trim() })),
            "projet" => Some(json!({ "k": "projet", "t": reste.trim() })),
            "retiens" => Some(json!({ "k": "retiens", "t": reste.trim() })),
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
/// ce que les repères deviennent : pour la page, sauf « filme », qui est pour la caméra
fn rendre(conv: u64, l: impl IntoIterator<Item = Value>) {
    for v in l {
        if v["k"] == "filme" {
            crate::film::vouloir(conv, v["t"].as_str().unwrap_or(""));
        } else if v["k"] == "ouvre" {
            crate::film::ouvrir(conv, v["t"].as_str().unwrap_or(""));
        } else {
            dire(conv, v);
        }
    }
}

/// « projet » et « retiens » changent l'historique : la page reçoit seulement le nom du projet rejoint
fn suivre_projet(e: &mut Etat, conv: u64, l: Vec<Value>) -> Vec<Value> {
    l.into_iter()
        .filter_map(|v| {
            let t = v["t"].as_str().unwrap_or("");
            match v["k"].as_str()? {
                "projet" => {
                    let id = if crate::projets::norme(t) == "aucun" { None } else { Some(crate::projets::rejoindre(&mut e.histo, t, maintenant_ms())?) };
                    let c = e.c(conv);
                    if c.projet == id {
                        return None;
                    }
                    c.projet = id.clone();
                    // à la première demande, la conversation n'est pas encore dans l'historique : memoriser() la rangera
                    if let Some(cle) = c.session_conv.clone() {
                        crate::projets::ranger(&mut e.histo, &cle, id.as_deref());
                    }
                    sauver_histo();
                    let nom = id.and_then(|id| crate::projets::nom(&e.histo, &id).map(String::from));
                    noter(format!("projet (fenêtre {}) : {}", conv, nom.as_deref().unwrap_or("aucun")));
                    Some(json!({ "k": "projet", "nom": nom }))
                }
                "retiens" => {
                    let id = e.c(conv).projet.clone()?;
                    if crate::projets::retenir(&mut e.histo, &id, t) {
                        sauver_histo();
                    }
                    None
                }
                _ => Some(v),
            }
        })
        .collect()
}
/// les fiches des projets, à côté de l'historique qu'elles résument
fn fiches_dossier(h: &Value) -> PathBuf {
    let p = if h["commun"] == true { crate::partage::chemin() } else { crate::comptes::historique() };
    p.with_file_name("projets")
}

fn lire_histo() -> Value {
    crate::partage::charger().unwrap_or_else(|_| {
        noter("Historique illisible. Fichiers préservés.");
        json!({"conversations":[],"demandes":[],"lectureSeule":true})
    })
}

pub fn historique_commun() -> bool {
    ETAT.lock().unwrap().histo["commun"] == true
}

pub fn reunir_historiques() -> Result<(), String> {
    let mut e = ETAT.lock().unwrap();
    if e.histo["commun"] == true { return Ok(()); }
    if e.histo["lectureSeule"] == true || crate::partage::chemin().exists() {
        return Err("Historique indisponible. Les fichiers d’origine sont conservés.".into());
    }
    e.histo = crate::partage::reunir(&e.histo)
        .map_err(|_| "Impossible de réunir les historiques. Les fichiers d’origine sont conservés.".to_string())?;
    Ok(())
}

pub static ETAT: LazyLock<Mutex<Etat>> = LazyLock::new(|| {
    let histo = lire_histo();
    Mutex::new(Etat {
        convs: vec![Conv { id: 1, ..Default::default() }],
        active: 1,
        conv_etat: HashMap::new(),
        n_moteur: 0,
        usage: json!({ "cinq": null, "semaine": null, "maj": 0 }),
        histo,
        quitter: false,
        n_capture: 0,
    })
});

fn captures_dossier() -> PathBuf {
    DONNEES.join("captures")
}
/// les commandes et fichiers d'une demande, à part de l'historique (un petit fichier chacune)
fn travaux_dossier() -> PathBuf {
    DONNEES.join("travaux")
}

// ───────── réglages du moteur ─────────
// --plugin-dir est propre à ce processus. Aucun changement dans les
// réglages globaux de Claude Code. /eco off persiste dans le profil choisi.
fn econome_embarque() -> Option<PathBuf> {
    let dir = ressource("plugins/econome");
    (dir.is_absolute() && [".claude-plugin/plugin.json", "hooks/register.ts", "hooks/cible.ts", "scripts/cibler.cjs", "scripts/vendor/babel.cjs"]
        .iter().all(|p| dir.join(p).is_file())).then_some(dir)
}

fn pilote_embarque() -> Option<PathBuf> {
    let dir = ressource("plugins/pilote");
    (dir.is_absolute() && [".claude-plugin/plugin.json", "hooks/register.ts", "hooks/pilote.cs", "hooks/cerveau.cs",
        "hooks/ecran.cs", "hooks/tour.cs", "hooks/stabilite.cs", "hooks/overlay.cs"]
        .iter().all(|p| dir.join(p).is_file())).then_some(dir)
}

// seuls les plugins utiles à la barre (pilote, econome) sont chargés, sans serveurs MCP : démarrage rapide
// Quand toutes les copies installées de Pilote sont désactivées, démarrer
// aussi la copie intégrée à l'arrêt, sauf choix explicite via /pilote on.
fn pilote_desactive(o: &serde_json::Map<String, Value>) -> bool {
    let mut choix = o.iter().filter(|(k, _)| k.starts_with("pilote@")).filter_map(|(_, v)| v.as_bool()).peekable();
    choix.peek().is_some() && choix.all(|actif| !actif)
}

fn reglages_moteur(profil: &str) -> (String, bool) {
    let mut arret = false;
    let pilote_local = pilote_embarque().is_some();
    let mut plugins = serde_json::Map::new();
    if let Ok(t) = std::fs::read_to_string(crate::comptes::dossier(profil).join("settings.json")) {
        if let Ok(st) = serde_json::from_str::<Value>(&t) {
            if let Some(o) = st["enabledPlugins"].as_object() {
                arret = pilote_desactive(o);
                for k in o.keys() {
                    plugins.insert(k.clone(), json!(!pilote_local && k.starts_with("pilote@") && o[k] == true));
                }
            }
        }
    }
    if pilote_local {
        for k in ["pilote@mes-plugins", "pilote@claude-barre"] {
            plugins.insert(k.into(), json!(false));
        }
    }
    for k in ["econome@mes-plugins", "econome@claude-barre", "sculpteur@mes-plugins"] {
        plugins.insert(k.into(), json!(false));
    }
    (json!({ "enabledPlugins": plugins, "showThinkingSummaries": true, "skillListingMaxDescChars": 160, "language": "french", "modelSettings": { "claude-sonnet-5-6": { "effortLevel": "medium" }, "claude-opus-5-6": { "effortLevel": "high" } } }).to_string(), arret)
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

static RE_ACCORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?iu)^\s*(?:(?:ok|oui|go|vas[- ]?y|allez|encore|pareil|fais[- ]le|réessaie)[\s,!.]*)+$").unwrap());

fn choisir_modele(q: &str, avant: Option<&str>, joints: bool) -> &'static str {
    // Une relance courte garde le contexte du travail. Une nouvelle question est réévaluée.
    if avant == Some("opus") && (demande_suite(q) || RE_ACCORD.is_match(q)) {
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

// Les changements manuels ne doivent pas influencer le prochain choix automatique.
fn modele_pour_demande(preference: Option<&str>, q: &str, avant: Option<&str>, joints: bool) -> (&'static str, Option<String>) {
    match preference {
        Some("haiku") => ("haiku", None),
        Some("sonnet") => ("sonnet", None),
        Some("opus") => ("opus", None),
        _ => {
            let modele = choisir_modele(q, avant, joints);
            (modele, Some(modele.into()))
        }
    }
}

/// « continue », « on en était où » : le fil d'avant reprend, même quand la conversation est neuve
static RE_SUITE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?iu)^\s*(?:(?:ok|bon|vas[- ]?y|et|alors|allez)\s+)*(?:contin\p{L}*|reprend\p{L}*|la suite|on (?:en )?[ée]tait|on en est o[uù]|o[uù] (?:on )?en (?:est|[ée]tait|es)|tu en es o[uù]|[çc]a en est o[uù]|on reprend\p{L}*|finis|termine)(?:$|[^\p{L}])").unwrap());
fn demande_suite(q: &str) -> bool {
    q.chars().count() <= 160 && RE_SUITE.is_match(q)
}

/// L'écho est-il le nôtre ? Un plugin peut glisser ses propres messages : ils ne comptent pas comme pris.
fn echo_de(contenu: &Value, attendu: &str) -> bool {
    let plat = |t: &str| t.split_whitespace().collect::<Vec<_>>().join(" ");
    let recu = match contenu {
        Value::String(t) => plat(t),
        Value::Array(l) => plat(&l.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join(" ")),
        _ => return false,
    };
    recu.contains(&plat(attendu).chars().take(300).collect::<String>())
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
    let t = e.du_telephone();
    u["contexte"] = json!(e.convs.iter().find(|c| c.id == t).map(|c| c.contexte_tokens).unwrap_or(0));
    u
}
fn envoyer_usage(e: &Etat) {
    emettre("usage", usage_complet(e));
    let mut m = usage_complet(e);
    m["k"] = json!("usage");
    crate::distant::diffuser(&m);
}
#[cfg(test)]
pub fn simuler_travail(occupe: bool) {
    ETAT.lock().unwrap().convs[0].occupe = occupe;
}
#[cfg(test)]
pub fn simuler_session(profil: &str, session: &str) {
    let mut e = ETAT.lock().unwrap();
    let c = e.c(1);
    c.profil_session = Some(profil.to_owned());
    c.session_id = Some(session.to_owned());
    c.session_derniere = maintenant_ms();
}

fn travaille(c: &Conv) -> bool {
    c.occupe || c.moteur.as_ref().is_some_and(|m| m.en_cours || !m.taches.is_empty())
}

pub fn profil_occupe(id: &str) -> bool {
    ETAT.lock().unwrap().convs.iter().any(|c| travaille(c) && c.moteur.as_ref().is_some_and(|m| m.profil == id))
}

// Les moteurs en cours restent liés au profil qui les a lancés. Les nouveaux
// envois utiliseront le compte choisi, sans changer les variables des autres.
pub fn changer_profil(choisir: impl FnOnce() -> Result<(),String>) -> Result<(),String> {
    let mut e = ETAT.lock().unwrap();
    let commun = e.histo["commun"] == true;
    if !commun && e.convs.iter().any(travaille) {
        return Err("Réunis tes conversations ou attends la fin du travail en cours.".into());
    }
    ecrire_histo(&e.histo).map_err(|_| "Historique non sauvegardé. Le compte reste inchangé.".to_string())?;
    choisir()?;
    for c in &mut e.convs {
        if commun && travaille(c) { continue; }
        tuer_moteur(c);
        if !commun {
            *c = Conv { id:c.id, ..Default::default() };
        } else if c.session_conv.is_some() {
            c.session_derniere = maintenant_ms();
        }
    }
    if !commun {
        e.conv_etat.clear();
        e.histo = lire_histo();
    }
    e.usage = json!({ "cinq": null, "semaine": null, "maj": 0 });
    Ok(())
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
        // Les comptes supplémentaires reçoivent leurs limites via le flux du CLI.
        // L'actualisation historique hors conversation reste réservée au profil principal.
        if crate::comptes::actif() != crate::comptes::PRINCIPAL { return; }
        let Ok(t) = std::fs::read_to_string(crate::comptes::base_principale().join(".credentials.json")) else { return };
        let Ok(c) = serde_json::from_str::<Value>(&t) else { return };
        let Some(jeton) = c["claudeAiOauth"]["accessToken"].as_str() else { return };
        let Ok(client) = reqwest::blocking::Client::builder().timeout(Duration::from_secs(8)).build() else { return };
        let Ok(r) = client.get("https://api.anthropic.com/api/oauth/usage").bearer_auth(&jeton).header("anthropic-beta", "oauth-2025-04-20").send() else { return };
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
        if crate::comptes::actif() != crate::comptes::PRINCIPAL { return; }
        let cinq = lire(&j["five_hour"]).unwrap_or(e.usage["cinq"].clone());
        let semaine = lire(&j["seven_day"]).unwrap_or(e.usage["semaine"].clone());
        e.usage = json!({ "cinq": cinq, "semaine": semaine, "maj": maintenant_ms() });
        envoyer_usage(&e);
    });
}

// ───────── processus Claude Code ─────────
fn session_locale(c: &Conv, profil: &str) -> Option<String> {
    c.session_id.clone().filter(|_| c.profil_session.as_deref() == Some(profil))
}

fn lancer_moteur(e: &mut Etat, c: u64, reprise: Option<String>) -> bool {
    lancer_pour_profil(e, c, reprise, crate::comptes::actif())
}
fn lancer_pour_profil(e: &mut Etat, c: u64, reprise: Option<String>, profil: String) -> bool {
    // Une session --resume appartient à un seul dossier Claude Code.
    let reprise = reprise.filter(|_| e.c(c).profil_session.as_deref() == Some(profil.as_str()));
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
    let (reglages, arret_pilote) = reglages_moteur(&profil);
    args.push(reglages);
    args.push("--model".into());
    args.push("sonnet".into());
    // inutiles dans la barre, mais relus à chaque étape avec leur mode d'emploi
    args.push("--disallowedTools".into());
    args.push("ScheduleWakeup,ReportFindings,ListAgents".into());
    if let Some(r) = &reprise {
        args.push("--resume".into());
        args.push(r.clone());
    }
    let mut cmd = commande(&claude);
    crate::comptes::appliquer_profil(&mut cmd, &profil);
    // lancée depuis une session Claude Code (VS Code…), la barre hériterait de son identité : outils en trop, 10 000 tokens de plus
    for (k, _) in std::env::vars_os() {
        let n = k.to_string_lossy().to_uppercase();
        if n == "CLAUDECODE" || n == "CLAUDE_PID" || n == "CLAUDE_EFFORT" || n.starts_with("CLAUDE_AGENT_SDK") || ["ENTRYPOINT", "SESSION", "CHILD", "HOST_", "MESSAGING", "EXECPATH", "SSE_PORT", "STARTER", "STARTUP", "EMIT_", "QUESTION_", "ENABLE_"].iter().any(|x| n.starts_with(&format!("CLAUDE_CODE_{}", x))) {
            cmd.env_remove(&k);
        }
    }
    if let Some(dir) = econome_embarque() {
        args.push("--plugin-dir".into());
        args.push(dir.to_string_lossy().into_owned());
        cmd.env("ECONOME_EMBARQUE", "1")
            .env("HEY_MODELE_BARRE", "1")
            .env_remove("ECONOME_TEST")
            .env("ECONOME_BASE", crate::comptes::dossier(&profil).join("econome"));
        noter(concat!("Économe intégré ", env!("CARGO_PKG_VERSION")));
    } else {
        noter("Économe intégré indisponible, démarrage sans enrichissement");
    }
    if let Some(dir) = pilote_embarque() {
        cmd.env("HEY_PILOTE_ARRET", if arret_pilote { "1" } else { "0" });
        args.push("--plugin-dir".into());
        args.push(dir.to_string_lossy().into_owned());
        noter(concat!("Pilote intégré ", env!("CARGO_PKG_VERSION")));
    }
    cmd.args(&args).current_dir(dossier_travail()).env("CLAUDE_BARRE", "1").env("HEY_CLAUDE_FENETRE", c.to_string()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    crate::film::preter(&mut cmd);
    let mut enfant = match cmd.spawn() {
        Ok(c) => c,
        Err(err) => {
            noter(format!("moteur : {}", err));
            return false;
        }
    };
    crate::film::naissance(c, enfant.as_raw_handle());
    e.n_moteur += 1;
    let id = e.n_moteur;
    let erreurs = Arc::new(Mutex::new(String::new()));
    let stdin = enfant.stdin.take().unwrap();
    let stdout = enfant.stdout.take().unwrap();
    let mut stderr = enfant.stderr.take().unwrap();
    let conv = reprise.as_ref().and_then(|r| e.conv_etat.get(r).cloned()).unwrap_or_default();
    e.c(c).activite = maintenant_ms();
    e.c(c).moteur = Some(Moteur {
        id,
        profil,
        pid: enfant.id(),
        stdin,
        session: reprise.clone(),
        modele: "sonnet".into(),
        en_cours: false,
        envoyes: 0,
        consommes: 0,
        conv,
        attente: 0,
        mort: false,
        erreurs: erreurs.clone(),
        debut: maintenant_ms(),
        reprise,
        tours: 0,
        dernier: maintenant_ms(),
        compacte: false,
        outils: vec![],
        taches: vec![],
        a_dire: vec![],
        annonce: vec![],
        coupe: false,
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
/// un ordre à Claude Code lui-même (changer de modèle, laisser une commande tourner derrière…)
fn ordonner(m: &mut Moteur, cle: &str, ordre: Value) {
    ecrire(m, json!({ "type": "control_request", "request_id": cle, "request": ordre }));
}
fn dire_a_claude(m: &mut Moteur, texte: String) {
    ecrire(m, json!({ "type": "user", "message": { "role": "user", "content": texte } }));
    m.a_dire.push(texte);
}
fn regler_modele(m: &mut Moteur, modele: &str) {
    if m.modele != modele {
        m.modele = modele.into();
        ordonner(m, &format!("m{}", maintenant_ms()), json!({ "subtype": "set_model", "model": modele }));
    }
}
/// Les outils longs qui bloquent la réponse passent derrière : Claude reprend la main tout de suite, et sera prévenu à la fin.
fn passer_derriere(m: &mut Moteur, quels: impl Fn(&Outil) -> bool) {
    let ids: Vec<String> = m.outils.iter_mut().filter(|o| !o.sous && !o.laisse && quels(o)).map(|o| { o.laisse = true; o.id.clone() }).collect();
    for id in ids {
        ordonner(m, &format!("f{}", id), json!({ "subtype": "background_tasks", "tool_use_id": id }));
    }
}

/// Un message vient d'arriver : ce qui faisait attendre Claude est lâché, il répond tout de suite. Une commande continue derrière.
fn liberer(m: &mut Moteur) {
    // il attendait seulement la fin d'une commande déjà derrière : on coupe l'attente, pas la commande
    if !m.outils.is_empty() && m.outils.iter().all(|o| !o.sous && o.nom == "TaskOutput") {
        m.coupe = true;
        ordonner(m, &format!("i{}", maintenant_ms()), json!({ "subtype": "interrupt" }));
        return;
    }
    passer_derriere(m, |o| est_commande(&o.nom) || matches!(o.nom.as_str(), "Agent" | "Task"));
}

/// ce qui se passe autour de la réponse : commandes qui tournent, mémoire rangée, serveurs chargés
fn coulisses(conv: u64, m: &mut Moteur, j: &Value) {
    let s = |k: &str| j[k].as_str().unwrap_or("").to_string();
    match j["subtype"].as_str().unwrap_or("") {
        "init" => {
            let n = j["plugins"].as_array().into_iter().flatten().filter(|p| p["name"] == "econome").count();
            noter(format!("Économe · copies signalées par Claude Code = {n}"));
        }
        "task_started" if j["task_type"] == "local_bash" => {
            m.taches.push(Tache { id: s("task_id"), outil: s("tool_use_id"), titre: s("description"), depuis: maintenant_ms(), fond: j["is_backgrounded"] == true, taille: 0, demandee: false });
        }
        "task_updated" => {
            let id = s("task_id");
            if j["patch"]["is_backgrounded"] == true {
                m.taches.iter_mut().filter(|t| t.id == id).for_each(|t| t.fond = true);
            }
            if j["patch"]["status"].is_string() {
                let fini = j["patch"]["status"] != "running";
                if fini {
                    if let Some(t) = m.taches.iter().find(|t| t.id == id && t.fond) {
                        dire(conv, json!({ "k": "derriere-fini", "id": t.outil, "rate": j["patch"]["status"] != "completed" }));
                    }
                    m.taches.retain(|t| t.id != id);
                }
            }
        }
        "background_tasks_changed" => {
            let l = j["tasks"].as_array().cloned().unwrap_or_default();
            m.taches.retain(|t| !t.fond || l.iter().any(|x| x["task_id"] == t.id.as_str()));
        }
        "status" => {
            let c = j["status"] == "compacting";
            if c && !m.compacte && m.en_cours {
                dire(conv, json!({ "k": "statut", "t": "Je range ma mémoire pour continuer, ça peut prendre une minute" }));
            }
            m.compacte = c;
        }
        "api_retry" => dire(conv, json!({ "k": "statut", "t": format!("Les serveurs de Claude sont chargés, nouvel essai ({})", j["attempt"].as_u64().unwrap_or(1)) })),
        _ => {}
    }
    dire_derriere(conv, m);
}
/// la page sait à tout moment quelles commandes tournent encore derrière
fn dire_derriere(conv: u64, m: &mut Moteur) {
    let ids: Vec<String> = m.taches.iter().filter(|t| t.fond).map(|t| t.id.clone()).collect();
    if ids == m.annonce {
        return;
    }
    m.annonce = ids;
    let l: Vec<Value> = m.taches.iter().filter(|t| t.fond).map(|t| json!({ "id": t.outil, "t": t.titre, "depuis": t.depuis })).collect();
    dire(conv, json!({ "k": "derriere", "l": l }));
}

const COMMANDE_LONGUE_MS: u64 = 45_000;
fn est_commande(nom: &str) -> bool {
    matches!(nom, "Bash" | "PowerShell")
}
/// combien de temps un outil peut rester muet avant qu'on le croie figé (les commandes ont déjà leur propre limite)
fn patience(nom: &str) -> u64 {
    match nom {
        "Read" | "Write" | "Edit" | "MultiEdit" | "NotebookEdit" | "Grep" | "Glob" | "ToolSearch" | "Skill" | "WebSearch" | "WebFetch" | "TodoWrite" => 150,
        n if n.starts_with("mcp__pilote__") => 200, // sans un geste : voir battement
        _ => 660,
    }
}
fn fige(m: &Moteur, conv: u64, t: u64) -> bool {
    let s = m.outils.iter().map(|o| patience(&o.nom)).max().unwrap_or(if m.compacte { 270 } else { 150 });
    if !m.en_cours || t.saturating_sub(m.dernier) <= s * 1000 {
        return false;
    }
    // Mini peut travailler plusieurs minutes d'affilée : tant qu'elle bouge, rien n'est figé
    let pilote = m.outils.iter().any(|o| o.nom.starts_with("mcp__pilote__"));
    !(pilote && t.saturating_sub(crate::mini::battement(conv)) <= s * 1000)
}
/// Rien ne reste figé : la sortie des commandes en direct, une commande longue qui passe derrière, un Claude muet relancé.
fn garder_en_vie() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_millis(700));
        let mut g = ETAT.lock().unwrap();
        let e = &mut *g;
        if e.quitter {
            break;
        }
        let (visible, t) = (VISIBLE.load(Ordering::SeqCst), maintenant_ms());
        let mut figes = vec![];
        for c in e.convs.iter_mut() {
            crate::film::actif(c.id, c.occupe, c.moteur.as_ref().is_some_and(|m| !m.taches.is_empty()));
            let Some(m) = c.moteur.as_mut() else { continue };
            if visible {
                let ids: Vec<String> = m.taches.iter_mut().filter(|x| !x.demandee).map(|x| { x.demandee = true; x.id.clone() }).collect();
                for id in ids {
                    ordonner(m, &format!("s{}", id), json!({ "subtype": "get_task_output", "task_id": id }));
                }
            }
            if m.en_cours {
                passer_derriere(m, |o| est_commande(&o.nom) && t.saturating_sub(o.depuis) > COMMANDE_LONGUE_MS);
                if fige(m, c.id, t) {
                    figes.push(c.id);
                }
            }
        }
        for conv in figes {
            relancer(e, conv, "muet");
        }
    });
}

/// Claude s'est figé ou arrêté en plein travail : un moteur neuf reprend la même conversation, là où elle en était.
fn relancer(e: &mut Etat, conv: u64, cause: &str) {
    let c = e.c(conv);
    let Some(mut m) = c.moteur.take() else { return };
    m.en_cours = false;
    noter(format!("moteur relancé en plein travail ({}, fenêtre {}, outils {:?})", cause, conv, m.outils.iter().map(|o| o.nom.as_str()).collect::<Vec<_>>()));
    if cause == "muet" {
        tuer_arbre(m.pid);
    }
    c.relances += 1;
    let trop = c.relances > 2;
    let jamais_pris = m.consommes == 0;
    // la session n'existe pour de bon qu'une fois le premier message pris
    let s = if cause == "session perdue" { None } else if jamais_pris && m.tours == 0 { m.reprise.clone() } else { c.session_id.clone() };
    c.session_id = s.clone();
    crate::mini::finir(conv, "");
    let lance = lancer_pour_profil(e, conv, s, m.profil.clone());
    let c = e.c(conv);
    if trop || !lance {
        dire(conv, json!({ "k": "erreur", "t": "Claude ne répond plus, même relancé deux fois. Ta conversation est gardée : redemande-lui dans un moment." }));
        c.occupe = false;
        dire(conv, json!({ "k": "fin", "arrete": true }));
        return;
    }
    let restes = m.a_dire.join("\n\n");
    let n = c.moteur.as_mut().unwrap();
    n.conv = m.conv.clone();
    regler_modele(n, &m.modele);
    let texte = if jamais_pris {
        restes
    } else {
        let quoi = m.outils.iter().map(|o| o.nom.as_str()).collect::<Vec<_>>().join(", ");
        let quoi = if quoi.is_empty() { String::new() } else { format!(" pendant : {}", quoi) };
        format!("(Message automatique de Hey Claude, pas de l'utilisateur : ta réponse s'est figée{}, et tu viens d'être relancé. Reprends là où tu en étais, sans refaire ce qui est déjà fait, et sans relancer de la même façon ce qui a figé.){}{}", quoi, if restes.is_empty() { "" } else { "\n\nL'utilisateur a ajouté entre-temps :\n" }, restes)
    };
    n.en_cours = true;
    n.envoyes = 1;
    n.consommes = 0;
    dire_a_claude(n, texte);
    c.occupe = true;
    c.fin_recue = false;
    c.balises = Balises::default();
    c.ecrit.clear();
    dire(conv, json!({ "k": "relance" }));
}

fn ligne_moteur(id: u64, j: Value) {
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let Some(conv) = e.conv_du_moteur(id) else { return };
    if j["type"] == "rate_limit_event" {
        if e.c(conv).moteur.as_ref().is_some_and(|m| m.profil == crate::comptes::actif()) {
            maj_usage(e, &j["rate_limit_info"]);
        }
        return;
    }
    let i = e.convs.iter().position(|c| c.id == conv).unwrap();
    let c = &mut e.convs[i];
    let m = c.moteur.as_mut().unwrap();
    if j["type"] == "control_response" {
        // la sortie d'une commande, pendant qu'elle tourne
        let r = &j["response"];
        if let Some(t) = r["request_id"].as_str().and_then(|k| k.strip_prefix('s')).and_then(|k| m.taches.iter_mut().find(|t| t.id == k)) {
            t.demandee = false;
            let taille = r["response"]["total_bytes"].as_u64().unwrap_or(0);
            if taille != t.taille {
                t.taille = taille;
                dire(conv, json!({ "k": "sortie-direct", "id": t.outil, "t": couper(r["response"]["output"].as_str().unwrap_or(""), 0, 5_000) }));
            }
        }
        return;
    }
    m.dernier = maintenant_ms();
    if let Some(sid) = j["session_id"].as_str() {
        m.session = Some(sid.to_string());
        e.conv_etat.insert(sid.to_string(), m.conv.clone());
    }
    if j["type"] == "system" {
        coulisses(conv, m, &j);
    }
    let sans_parent = j["parent_tool_use_id"].is_null();
    if !m.en_cours {
        // une commande laissée derrière vient de finir : Claude reprend la parole de lui-même
        if !(sans_parent && (j["type"] == "assistant" || (j["type"] == "stream_event" && j["event"]["type"] == "message_start"))) {
            return;
        }
        m.en_cours = true;
        m.envoyes = 1;
        m.consommes = 1;
        c.occupe = true;
        c.fin_recue = false;
        c.relances = 0;
        c.balises = Balises::default();
        c.ecrit.clear();
        noter(format!("Claude reprend de lui-même (fenêtre {})", conv));
        dire(conv, json!({ "k": "debut", "suite": true, "modele": m.modele }));
    }
    m.attente += 1;
    // nos messages reviennent en écho quand Claude les prend (au début du tour, ou en cours de tour s'ils ont été ajoutés)
    if j["type"] == "user" && sans_parent {
        let t = &j["message"]["content"];
        let echo = t.is_string() || t.as_array().map(|a| !a.iter().any(|b| b["type"] == "tool_result")).unwrap_or(false);
        if echo {
            // plusieurs messages ajoutés peuvent revenir en un seul écho
            let avant = m.a_dire.len();
            while m.a_dire.first().is_some_and(|x| echo_de(t, x)) {
                m.a_dire.remove(0);
                m.consommes += 1;
            }
            if m.a_dire.len() == avant {
                return;
            }
            if m.consommes > 1 {
                dire(conv, json!({ "k": "pris" }));
            }
            return;
        }
    }
    if j["type"] == "assistant" && sans_parent {
        let u = &j["message"]["usage"];
        if u.is_object() {
            m.compacte = false;
            c.contexte_tokens = u["input_tokens"].as_u64().unwrap_or(0) + u["cache_creation_input_tokens"].as_u64().unwrap_or(0) + u["cache_read_input_tokens"].as_u64().unwrap_or(0);
        }
    }
    // les outils en cours : lancés ici, retirés quand leur résultat revient
    for b in j["message"]["content"].as_array().into_iter().flatten() {
        if b["type"] == "tool_use" {
            m.outils.push(Outil { id: b["id"].as_str().unwrap_or("").into(), nom: b["name"].as_str().unwrap_or("").into(), depuis: maintenant_ms(), sous: !sans_parent, laisse: b["input"]["run_in_background"] == true });
        } else if b["type"] == "tool_result" {
            m.outils.retain(|o| b["tool_use_id"] != o.id.as_str());
            m.taches.retain(|t| t.fond || b["tool_use_id"] != t.outil.as_str());
        }
    }
    // Une commande locale rend directement un résultat à zéro tour, sans
    // écho ni fragments de texte. Ne pas la remettre dans la file d'attente.
    if j["type"] == "result" && j["num_turns"] == 0 && m.a_dire.first().is_some_and(|q| commande_locale(q)) {
        m.a_dire.remove(0);
        m.consommes += 1;
        if j["is_error"] != true {
            if let Some(t) = j["result"].as_str() {
                dire(conv, json!({ "k": "texte", "t": t.strip_prefix("econome: ").or_else(|| t.strip_prefix("pilote: ")).unwrap_or(t) }));
            }
        }
    }
    traiter(e, conv, &j);
    if j["type"] == "result" {
        let m = e.c(conv).moteur.as_mut().unwrap();
        // un message ajouté pendant le travail et pas encore pris : Claude enchaîne un tour de plus
        if m.consommes < m.envoyes {
            dire(conv, json!({ "k": "bloc" }));
            let attente = m.attente;
            // rien de pris encore : c'est la fin d'un rangement de mémoire, la vraie réponse arrive
            let patience = if m.consommes == 0 { 60 } else { 8 };
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(patience));
                let mut e = ETAT.lock().unwrap();
                if e.existe(conv) && e.c(conv).moteur.as_ref().map(|m| m.id == id && m.attente == attente).unwrap_or(false) {
                    fin_tour(e.c(conv), 0);
                }
            });
        } else {
            fin_tour(e.c(conv), 0);
        }
    }
}

fn fin_moteur(id: u64, code: i32) {
    let mut e = ETAT.lock().unwrap();
    let Some(conv) = e.conv_du_moteur(id) else { return };
    let c = e.c(conv);
    let m = c.moteur.as_ref().unwrap();
    let vecu = maintenant_ms().saturating_sub(m.debut);
    let derniere = m.erreurs.lock().unwrap().trim().lines().last().unwrap_or("").to_string();
    // une session effacée du disque bloquerait toutes les demandes suivantes : on repart d'une neuve
    let perdue = derniere.contains("No conversation found");
    // mort-né (compte déconnecté, installation cassée) : on montre l'erreur. S'il avait pris la demande, il repart.
    if m.en_cours && !c.fin_recue && c.relances < 2 && (perdue || vecu > 8000 || m.consommes > 0) {
        relancer(&mut e, conv, if perdue { "session perdue" } else { "arrêté" });
        return;
    }
    if perdue {
        c.session_id = None;
    }
    if m.en_cours {
        if !c.fin_recue {
            dire(conv, json!({ "k": "erreur", "t": if derniere.is_empty() { format!("Claude s'est arrêté (code {})", code) } else { derniere.clone() } }));
        }
        fin_tour(c, code);
    }
    c.moteur = None;
    noter(format!("moteur arrêté (code {}) {}", code, derniere.chars().take(200).collect::<String>()));
    // un moteur qui meurt tout de suite plusieurs fois : on arrête de le relancer en boucle
    c.echecs_rapides = if vecu < 8000 { c.echecs_rapides + 1 } else { 0 };
    let trop = c.echecs_rapides >= 4;
    if trop {
        noter("moteur : trop d'échecs de suite, relance à la prochaine demande");
    }
    if e.quitter || trop {
        return;
    }
    drop(e);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let mut e = ETAT.lock().unwrap();
        // les autres fenêtres dorment : leur Claude se relance quand on y revient
        if e.active == conv && e.c(conv).moteur.is_none() && !e.quitter {
            let s = e.c(conv).session_id.clone();
            lancer_moteur(&mut e, conv, s);
        }
    });
}

fn tuer_moteur(c: &mut Conv) {
    if let Some(mut m) = c.moteur.take() {
        m.en_cours = false;
        tuer_arbre(m.pid);
    }
}

/// conversation changée (nouvelle, historique) : le moteur chaud suit tout de suite
fn prechauffer(e: &mut Etat, conv: u64) {
    if e.quitter || e.c(conv).occupe {
        return;
    }
    let c = e.c(conv);
    let profil = crate::comptes::actif();
    let locale = session_locale(c, &profil);
    if !c.moteur.as_ref().is_some_and(|m| m.profil == profil && m.session == locale && !m.mort) {
        tuer_moteur(c);
        let s = c.session_id.clone();
        lancer_moteur(e, conv, s);
    }
}

static VEILLE_LANCEE: AtomicBool = AtomicBool::new(false);
const VEILLE_APRES_MS: u64 = 5 * 60 * 1000;

pub fn demarrer_moteur() {
    {
        let mut e = ETAT.lock().unwrap();
        let a = e.active;
        if e.c(a).moteur.is_none() && !e.c(a).occupe {
            prechauffer(&mut e, a);
        }
    }
    // Claude Code (~300 Mo) est mis en veille quand il ne sert pas ; il se réveille à l'ouverture de la barre, ou
    // quand on revient dans sa fenêtre
    if !VEILLE_LANCEE.swap(true, Ordering::SeqCst) {
        garder_en_vie();
        std::thread::spawn(|| loop {
            std::thread::sleep(Duration::from_secs(30));
            let mut e = ETAT.lock().unwrap();
            if e.quitter {
                break;
            }
            let (active, visible, t) = (e.active, VISIBLE.load(Ordering::SeqCst), maintenant_ms());
            for c in e.convs.iter_mut() {
                // une commande tourne encore derrière : l'endormir la tuerait
                let limite = if c.moteur.as_ref().is_some_and(|m| m.taches.is_empty()) { VEILLE_APRES_MS } else { 3 * 3600 * 1000 };
                if c.moteur.is_some() && !travaille(c) && !(visible && c.id == active) && t.saturating_sub(c.activite) > limite {
                    tuer_moteur(c);
                    noter(format!("moteur en veille (inactif, fenêtre {})", c.id));
                }
            }
        });
    }
}

/// Une conversation seule s'arrête au bout de 30 min ; quand plusieurs fenêtres sont ouvertes, chacune garde la sienne.
fn oublier_si_vieille(e: &mut Etat, conv: u64) -> bool {
    let expire = (conf_num("nouvelleConversationApresMin", 30.0) * 60000.0) as u64;
    let seule = e.convs.len() < 2;
    let c = e.c(conv);
    let derriere = c.moteur.as_ref().is_some_and(|m| !m.taches.is_empty());
    if !seule || c.occupe || derriere || c.session_id.is_none() || maintenant_ms().saturating_sub(c.session_derniere) <= expire {
        return false;
    }
    let avant = c.session_id.take();
    c.session_conv = None;
    c.projet = None;
    c.profil_session = None;
    c.rappel_du_fil = false;
    let modele = avant.and_then(|s| e.conv_etat.get(&s).and_then(|x| x.modele.clone()));
    e.c(conv).modele_avant = modele;
    true
}

/// la barre s'ouvre : Claude Code se relance pendant que tu écris (prêt quand tu valides)
pub fn reveiller() {
    std::thread::spawn(|| {
        let a = ETAT.lock().unwrap().active;
        activer(a);
    });
}
/// la fenêtre où l'on écrit change
pub fn activer(conv: u64) {
    let mut e = ETAT.lock().unwrap();
    e.active = conv;
    ACTIVE.store(conv, Ordering::SeqCst);
    e.c(conv).activite = maintenant_ms();
    if !crate::installation::CONNECTE.load(Ordering::SeqCst) || e.quitter {
        return;
    }
    if e.c(conv).moteur.is_none() && !e.c(conv).occupe {
        oublier_si_vieille(&mut e, conv);
        let s = e.c(conv).session_id.clone();
        if lancer_moteur(&mut e, conv, s) {
            noter(format!("moteur réveillé (fenêtre {})", conv));
        }
    }
}
/// fenêtre fermée : son Claude s'arrête, la conversation reste dans la liste
pub fn fermer(conv: u64) {
    let mut e = ETAT.lock().unwrap();
    crate::fenetres::repos(conv);
    tuer_moteur(e.c(conv));
    crate::film::oublier(conv);
    e.convs.retain(|c| c.id != conv);
    if e.active == conv {
        e.active = e.convs.last().map(|c| c.id).unwrap_or(1);
        ACTIVE.store(e.active, Ordering::SeqCst);
    }
}

// Une commande locale ne doit pas recevoir le titre de la fenêtre active
// devant le slash, sinon Claude la traite comme une question facturable.
fn commande_locale(q: &str) -> bool {
    matches!(q.split_whitespace().next(), Some("/eco" | "/pilote")) && !q.contains(['\r', '\n'])
}

/// Une demande : texte simple (mobile) ou { question, contexte, fichiers, mobile, conv, modele }.
pub fn demander(entree: Value) {
    let conv = {
        let e = ETAT.lock().unwrap();
        entree["conv"].as_u64().unwrap_or(if entree["mobile"] == true { e.du_telephone() } else { e.active })
    };
    if !crate::installation::CONNECTE.load(Ordering::SeqCst) {
        dire(conv, json!({ "k": "erreur", "t": "Connecte d'abord ton compte Claude (bouton Se connecter)." }));
        crate::installation::rappeler();
        return;
    }
    let d = if let Some(s) = entree.as_str() { json!({ "question": s }) } else { entree };
    let question = d["question"].as_str().unwrap_or("").trim().to_string();
    let fichiers: Vec<String> = d["fichiers"].as_array().map(|a| a.iter().filter_map(|f| f.as_str().map(String::from)).collect()).unwrap_or_default();
    let locale = fichiers.is_empty() && commande_locale(&question);
    let mut texte = question.clone();
    if !fichiers.is_empty() {
        texte = format!("Fichiers joints (chemins) :\n{}\n\n{}", fichiers.iter().map(|f| format!("- {}", f)).collect::<Vec<_>>().join("\n"), texte);
    }
    if let Some(c) = d["contexte"].as_str() {
        if !locale && !c.is_empty() {
            texte = format!("{}\n\n{}", c, texte);
        }
    }
    if texte.trim().is_empty() {
        return;
    }
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let c = e.c(conv);
    let profil = crate::comptes::actif();
    if d["profil"].as_str().is_some_and(|id| !id.is_empty() && id != profil)
        || (travaille(c) && c.moteur.as_ref().is_some_and(|m| m.profil != profil)) {
        dire(conv, json!({"k":"compte-occupe","t":"Le compte a changé ou termine son travail. Message non envoyé.","q":question}));
        return;
    }
    c.activite = maintenant_ms();
    c.echecs_rapides = 0;
    c.relances = 0;
    // Claude travaille déjà : le message s'ajoute à la file au lieu de tout couper
    if c.occupe {
        if let Some(m) = c.moteur.as_mut() {
            if m.en_cours && !m.mort {
                m.envoyes += 1;
                noter(format!("ajout en cours de travail : {}", question.chars().take(80).collect::<String>()));
                dire_a_claude(m, texte);
                // il attend la fin d'une commande : elle continue derrière, et il te répond tout de suite
                liberer(m);
                dire(conv, json!({ "k": "file", "t": question }));
                return;
            }
        }
        arreter(e, conv);
    }
    let maintenant = maintenant_ms();
    oublier_si_vieille(e, conv);
    e.c(conv).session_derniere = maintenant;
    prechauffer(e, conv);
    let c = e.c(conv);
    if c.session_conv.is_some() && c.profil_session.as_deref() != Some(&profil) {
        c.rappel_du_fil = true;
    }
    let premiere = c.session_id.is_none() && c.session_conv.is_none();
    let (id_projet, vu, cle_conv) = (c.projet.clone(), c.projet_vu, c.session_conv.clone().unwrap_or_default());
    c.projet_vu = maintenant;
    let rappel = if !locale && c.rappel_du_fil {
        let cle = c.session_conv.clone().unwrap_or_default();
        crate::partage::rappel(&e.histo, &cle)
    } else { None };
    // « /compact »… part tel quel : une ligne devant en ferait une question
    let ctx_projet = if locale || question.starts_with('/') {
        None
    } else if premiere {
        let d = fiches_dossier(&e.histo);
        if let Err(err) = crate::projets::ecrire_fiches(&e.histo, &d, maintenant) {
            noter(format!("fiches des projets : {}", err));
        }
        crate::projets::accueil(&e.histo, &d, maintenant)
    } else {
        id_projet.and_then(|id| crate::projets::nouveautes(&e.histo, &id, &cle_conv, vu))
    };
    let i = e.convs.iter().position(|c| c.id == conv).unwrap();
    let c = &mut e.convs[i];
    let Some(m) = c.moteur.as_mut() else {
        dire(conv, json!({ "k": "erreur", "t": "Claude Code n'a pas pu démarrer." }));
        return;
    };
    if !locale {
        let avant = c.modele_avant.take().filter(|_| demande_suite(&question));
        let (choisi, memoire) = modele_pour_demande(
            d["modele"].as_str(), &question, m.conv.modele.as_deref().or(avant.as_deref()), !fichiers.is_empty(),
        );
        m.conv.modele = memoire;
        regler_modele(m, choisi);
        if let Some(rappel) = rappel { texte.insert_str(0, &rappel); }
        if let Some(ctx) = ctx_projet { texte = crate::projets::devant(&texte, &ctx); }
        c.rappel_du_fil = false;
    }
    let modele = m.modele.clone();
    if let Some(s) = m.session.clone() {
        e.conv_etat.insert(s, m.conv.clone());
    }
    noter(format!("demande ({}) : {}", modele, question.chars().take(80).collect::<String>()));
    let range = m.compacte;
    m.en_cours = true;
    m.envoyes = 1;
    m.consommes = 0;
    m.dernier = maintenant;
    m.outils.clear();
    m.a_dire.clear();
    dire_a_claude(m, texte);
    crate::film::demande(conv);
    c.occupe = true;
    c.fin_recue = false;
    c.balises = Balises::default();
    c.ecrit.clear();
    let nouvelle = c.session_id.is_none() && c.session_conv.is_none();
    let mobile = d["mobile"].as_bool().unwrap_or(false);
    // le téléphone n'affiche qu'une conversation : il passe à celle-ci, sauf si la sienne est encore au travail
    let tel = TEL.load(Ordering::SeqCst);
    let mut suit = false;
    if tel != conv && (mobile || !e.convs.iter().any(|c| c.id == tel && c.occupe)) {
        TEL.store(conv, Ordering::SeqCst);
        suit = true;
    }
    let mut m = json!({ "k": "debut", "nouvelle": nouvelle, "modele": (!locale).then_some(modele), "telephone": suit });
    if mobile {
        m["mobile"] = json!(true);
        m["q"] = json!(question);
    }
    dire(conv, m);
    if range {
        dire(conv, json!({ "k": "statut", "t": "Je finis de ranger ma mémoire et je te réponds" }));
    }
}

fn fin_tour(e: &mut Conv, code: i32) {
    let conv = e.id;
    let Some(m) = e.moteur.as_mut() else { return };
    if !m.en_cours {
        return;
    }
    m.attente += 1;
    m.en_cours = false;
    m.tours += 1;
    m.outils.clear();
    m.compacte = false;
    m.taches.retain(|t| t.fond);
    e.occupe = false;
    crate::film::actif(conv, false, !m.taches.is_empty());
    rendre(conv, e.balises.vider());
    e.activite = maintenant_ms();
    noter(format!("claude fini code={} session={:?}", code, e.session_id));
    dire(conv, json!({ "k": "fin" }));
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

fn traiter(e: &mut Etat, conv: u64, j: &Value) {
    if let Some(s) = j["session_id"].as_str().filter(|s| !s.is_empty()) {
        let c = e.c(conv);
        c.session_id = Some(s.to_string());
        c.profil_session = c.moteur.as_ref().map(|m| m.profil.clone());
    }
    let sous = !j["parent_tool_use_id"].is_null();
    let t = j["type"].as_str().unwrap_or("");
    if t == "stream_event" {
        let ev = &j["event"];
        if ev["type"] == "content_block_delta" {
            if ev["delta"]["type"] == "text_delta" {
                if sous {
                    dire(conv, json!({ "k": "pensee", "t": ev["delta"]["text"] }));
                } else {
                    let l = e.c(conv).balises.passer(ev["delta"]["text"].as_str().unwrap_or(""));
                    let l = suivre_projet(e, conv, l);
                    rendre(conv, l);
                }
            } else if ev["delta"]["type"] == "thinking_delta" {
                if ev["delta"]["thinking"].as_str().is_some_and(|t| !t.is_empty()) {
                    dire(conv, json!({ "k": "pensee", "t": ev["delta"]["thinking"] }));
                }
            } else if ev["delta"]["type"] == "input_json_delta" && !sous && !e.c(conv).ecrit.is_empty() {
                // la commande ou le code, pendant qu'il s'écrit
                let id = e.c(conv).ecrit.clone();
                dire(conv, json!({ "k": "outil-texte", "id": id, "t": ev["delta"]["partial_json"] }));
            }
        } else if ev["type"] == "content_block_start" {
            if !sous {
                let c = e.c(conv);
                rendre(conv, c.balises.vider());
                c.ecrit.clear();
                match ev["content_block"]["type"].as_str().unwrap_or("") {
                    "text" => dire(conv, json!({ "k": "bloc" })),
                    "thinking" => dire(conv, json!({ "k": "reflechit" })),
                    "tool_use" => {
                        let nom = ev["content_block"]["name"].as_str().unwrap_or("");
                        if !nom.starts_with("mcp__pilote__") {
                            c.ecrit = ev["content_block"]["id"].as_str().unwrap_or("").to_string();
                            dire(conv, json!({ "k": "outil-debut", "id": c.ecrit, "nom": nom }));
                        }
                    }
                    _ => {}
                }
            }
            // il va se servir de l'écran : la barre s'efface dès maintenant, avant sa première capture
            let nom = ev["content_block"]["name"].as_str().unwrap_or("");
            if nom.starts_with("mcp__pilote__") {
                crate::fenetres::pilotage(conv);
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
                    crate::fenetres::pilotage(conv);
                }
                if nom.starts_with("mcp__pilote__") && !sous {
                    crate::mini::suivre(conv, b["id"].as_str().unwrap_or(""), matches!(nom, "mcp__pilote__faire" | "mcp__pilote__enchainer"));
                }
                if matches!(nom, "Write" | "Edit" | "MultiEdit" | "NotebookEdit") {
                    if let Some(f) = entree["file_path"].as_str() {
                        let c = resoudre(f);
                        dire(conv, json!({ "k": "fichier", "chemin": c.to_string_lossy(), "cree": nom == "Write" && !c.exists() }));
                    }
                }
                dire(conv, json!({ "k": "outil", "t": format!("{}{}", if sous { "↳ " } else { "" }, libelle(nom, &entree)), "dire": phrase_orale(nom, &entree), "id": b["id"], "nom": nom, "entree": tailler(&entree), "sous": sous }));
            }
            // un sous-agent n'envoie pas toujours de flux partiel : son texte complet va au raisonnement
            if sous && b["type"] == "text" {
                if let Some(tx) = b["text"].as_str() {
                    if !tx.is_empty() {
                        dire(conv, json!({ "k": "pensee", "t": format!("\n{}\n", tx) }));
                    }
                }
            }
        }
        return;
    }
    if t == "user" {
        resultats(e, conv, j, sous);
        return;
    }
    if t == "system" && j["subtype"] == "ui_status" {
        if let Some(tx) = j["text"].as_str() {
            dire(conv, json!({ "k": "statut", "t": tx }));
            return;
        }
    }
    if t == "result" {
        if let Some(r) = j["result"].as_str() {
            e.c(conv).derniere_reponse = r.to_string();
        }
    }
    if t == "result" || !j["total_cost_usd"].is_null() {
        let c = e.c(conv);
        c.fin_recue = true;
        let coupe = c.moteur.as_mut().is_some_and(|m| std::mem::take(&mut m.coupe));
        if j["is_error"].as_bool().unwrap_or(false) && !coupe {
            dire(conv, json!({ "k": "erreur", "t": j["result"].as_str().unwrap_or("erreur") }));
        }
    }
}

// ───────── ce que rendent les outils : la sortie des commandes, et chaque image que Claude regarde ─────────
/// un texte très long garde son début et sa fin
fn couper(t: &str, debut: usize, fin: usize) -> String {
    let n = t.chars().count();
    if n <= debut + fin {
        return t.to_string();
    }
    format!("{}\n…\n{}", t.chars().take(debut).collect::<String>(), t.chars().skip(n - fin).collect::<String>())
}
/// ce que Claude demande à un outil, sans les textes démesurés
fn tailler(v: &Value) -> Value {
    match v {
        Value::String(t) => json!(couper(t, 30_000, 2_000)),
        Value::Array(l) => l.iter().take(40).map(tailler).collect(),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), tailler(v))).collect()),
        v => v.clone(),
    }
}
fn sortie(b: &Value, j: &Value) -> Value {
    let t = match &b["content"] {
        Value::String(t) => t.clone(),
        Value::Array(l) => l.iter().filter_map(|x| x["text"].as_str()).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    };
    let mut m = json!({ "k": "sortie", "id": b["tool_use_id"], "t": couper(&t, 6_000, 6_000), "erreur": b["is_error"].as_bool().unwrap_or(false) });
    // les lignes changées dans un fichier, avec leurs voisines
    if let Some(p) = j["tool_use_result"]["structuredPatch"].as_array().filter(|p| !p.is_empty()) {
        m["patch"] = p.iter().take(12).map(|h| json!({ "n": h["newStart"], "l": h["lines"].as_array().map(|l| l.iter().take(160).cloned().collect::<Vec<_>>()) })).collect();
    }
    m
}
fn resultats(e: &mut Etat, conv: u64, j: &Value, sous: bool) {
    for b in j["message"]["content"].as_array().cloned().unwrap_or_default() {
        if b["type"] != "tool_result" {
            continue;
        }
        if let Some(id) = b["tool_use_id"].as_str().filter(|i| !i.is_empty()) {
            crate::mini::finir(conv, id);
            dire(conv, sortie(&b, j));
        }
        for c in b["content"].as_array().cloned().unwrap_or_default() {
            if c["type"] == "image" {
                if let Some(d) = c["source"]["data"].as_str() {
                    capture(e, conv, d, sous, &b["tool_use_id"]);
                }
            }
        }
    }
}
fn capture(e: &mut Etat, conv: u64, b64: &str, sous: bool, outil: &Value) {
    // un agent (pilote) prend beaucoup de captures : une toutes les 8 s suffit pour suivre
    if sous && maintenant_ms().saturating_sub(e.c(conv).derniere_sous) < 8000 {
        return;
    }
    if sous {
        e.c(conv).derniere_sous = maintenant_ms();
    }
    let Ok(octets) = base64::engine::general_purpose::STANDARD.decode(b64) else { return };
    let Ok(img) = image::load_from_memory(&octets) else { return };
    let _ = std::fs::create_dir_all(captures_dossier());
    e.n_capture += 1;
    let f = captures_dossier().join(format!("{}-{}.jpg", maintenant_ms(), e.n_capture));
    if std::fs::write(&f, jpeg(&img, 90)).is_err() {
        return;
    }
    dire(conv, json!({ "k": "image", "src": vignette(&img), "fichier": f.to_string_lossy(), "id": outil }));
}
pub fn nettoyer_captures() {
    for d in [captures_dossier(), travaux_dossier()] {
        for f in std::fs::read_dir(d).into_iter().flatten().flatten() {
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
    // plus de « je lis un fichier » ni « je lance une commande » à voix haute : le travail reste visible à l'écran
    match nom {
        "Agent" | "Task" if i["subagent_type"].as_str().unwrap_or("").starts_with("pilote") => "Mini, à toi de jouer !",
        _ => "",
    }
}

/// Échap pendant que Claude se sert du PC : tout ce qui touche à la souris s'arrête, le reste continue
pub fn echap(convs: Vec<u64>) {
    let mut e = ETAT.lock().unwrap();
    for conv in convs {
        if e.existe(conv) && e.c(conv).occupe {
            noter(format!("Échap : fenêtre {} arrêtée", conv));
            arreter(&mut e, conv);
            dire(conv, json!({ "k": "fin", "arrete": true, "echap": true }));
        }
    }
}
/// arrêter la réponse en cours : le moteur est remplacé par un neuf sur la même conversation (rien n'est perdu)
fn arreter(e: &mut Etat, conv: u64) {
    if !e.c(conv).occupe {
        return;
    }
    let c = e.c(conv);
    c.occupe = false;
    crate::fenetres::repos(conv);
    tuer_moteur(c);
    let s = c.session_id.clone();
    lancer_moteur(e, conv, s);
}
/// None : la conversation du téléphone
pub fn arreter_conv(conv: Option<u64>) {
    let mut e = ETAT.lock().unwrap();
    let conv = conv.unwrap_or(e.du_telephone());
    let c = e.c(conv);
    if !c.occupe && c.moteur.as_ref().is_some_and(|m| !m.taches.is_empty()) {
        // il ne répond plus, mais une commande tourne encore derrière : c'est elle qu'on arrête
        tuer_moteur(c);
        let s = c.session_id.clone();
        lancer_moteur(&mut e, conv, s);
        dire(conv, json!({ "k": "derriere", "l": [] }));
    }
    arreter(&mut e, conv);
    dire(conv, json!({ "k": "fin", "arrete": true }));
}
pub fn nouvelle(conv: Option<u64>) {
    let mut e = ETAT.lock().unwrap();
    let conv = conv.unwrap_or(e.du_telephone());
    arreter(&mut e, conv);
    let c = e.c(conv);
    c.session_id = None;
    c.session_conv = None;
    c.projet = None;
    c.profil_session = None;
    c.rappel_du_fil = false;
    prechauffer(&mut e, conv);
}
pub fn quitter() {
    let mut e = ETAT.lock().unwrap();
    e.quitter = true;
    let _ = ecrire_histo(&e.histo);
    e.convs.iter_mut().for_each(tuer_moteur);
}

/// conversation expirée pendant que la barre dort : on prépare déjà un moteur neuf
pub fn veille_conversation() {
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_secs(60));
        let mut e = ETAT.lock().unwrap();
        let a = e.active;
        if oublier_si_vieille(&mut e, a) {
            tuer_moteur(e.c(a));
            lancer_moteur(&mut e, a, None);
        }
    });
}

// ───────── historique : conversations + demandes ─────────
static MINUTEUR_HISTO: LazyLock<Mutex<u64>> = LazyLock::new(|| Mutex::new(0));
fn ecrire_histo(h: &Value) -> std::io::Result<()> {
    if h["lectureSeule"] == true {
        return Err(std::io::Error::other("Historique protégé"));
    }
    let p = if h["commun"] == true { crate::partage::chemin() } else { crate::comptes::historique() };
    crate::partage::ecrire(&p, h)
}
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
        let e = ETAT.lock().unwrap();
        let _ = ecrire_histo(&e.histo);
    });
}
pub fn memoriser(x: Value) {
    let Some(q) = x["q"].as_str().filter(|q| !q.is_empty()) else { return };
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let conv = x["conv"].as_u64().unwrap_or(e.active);
    let Some(sid) = e.c(conv).session_id.clone() else { return };
    let cle = e.c(conv).session_conv.get_or_insert(sid.clone()).clone();
    let profil = e.c(conv).profil_session.clone().unwrap_or_else(crate::comptes::actif);
    let rappel = e.c(conv).rappel_du_fil;
    let commun = e.histo["commun"] == true;
    let projet = e.c(conv).projet.clone().filter(|id| crate::projets::existe(&e.histo, id));
    let convs = e.histo["conversations"].as_array_mut().unwrap();
    let pos = convs.iter().position(|x| x["cle"].as_str() == Some(&cle));
    let mut c = match pos {
        Some(i) => convs.remove(i),
        None => json!({ "cle": cle, "titre": q.chars().take(90).collect::<String>(), "cree": maintenant_ms(), "echanges": [], "projet": null }),
    };
    if projet.is_some() {
        c["projet"] = json!(projet);
    }
    let quand = maintenant_ms();
    if let Some(l) = x["travaux"].as_array().filter(|l| !l.is_empty()) {
        let _ = std::fs::create_dir_all(travaux_dossier());
        let _ = std::fs::write(travaux_dossier().join(format!("{}.json", quand)), json!(l).to_string());
    }
    c["reprise"] = json!(sid);
    if commun {
        c["profil"] = json!(profil);
        c["rappel"] = json!(rappel);
    }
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
    let mut n = json!({ "q": q, "r": r, "fichiers": fichiers, "captures": captures, "t": quand });
    // les films des essais : leur fiche est à côté d'eux
    let films: Vec<&Value> = x["films"].as_array().into_iter().flatten().filter(|f| f["f"].as_str().is_some_and(crate::film::est_film)).take(12).collect();
    if !films.is_empty() {
        n["films"] = json!(films);
    }
    // ce qui permet de revoir le travail tel qu'il s'est passé : étapes, plan, réponse finale, question en suspens
    for k in ["etapes", "plan", "joints"] {
        if let Some(l) = x[k].as_array().filter(|l| !l.is_empty()) {
            n[k] = json!(l.iter().take(60).collect::<Vec<_>>());
        }
    }
    for k in ["fin", "attend", "duree", "modele"] {
        if !x[k].is_null() {
            n[k] = x[k].clone();
        }
    }
    // Claude a repris de lui-même (une commande de derrière a fini) : c'est la suite du même échange
    if x["remplace"] == true && ech.last().is_some_and(|d| d["q"] == q) {
        ech.pop();
    }
    ech.push(n);
    if ech.len() > 60 {
        let n = ech.len() - 60;
        ech.drain(0..n);
    }
    convs.insert(0, c);
    if !commun { convs.truncate(150); }
    drop(g);
    sauver_histo();
}
pub fn demande(q: String) {
    let mut e = ETAT.lock().unwrap();
    let commun = e.histo["commun"] == true;
    let d = e.histo["demandes"].as_array_mut().unwrap();
    d.retain(|x| x.as_str() != Some(&q));
    d.insert(0, json!(q));
    if !commun { d.truncate(200); }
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
            let fenetre = e.convs.iter().find(|f| f.session_conv.is_some() && f.session_conv.as_deref() == c["cle"].as_str()).map(|f| f.id);
            json!({ "cle": c["cle"], "titre": titre, "maj": c["maj"], "n": ech.len(), "texte": texte, "fin": fin, "attend": der["attend"].as_bool().unwrap_or(false), "fenetre": fenetre, "projet": c["projet"] })
        })
        .collect();
    json!({ "conversations": convs, "demandes": e.histo["demandes"], "projets": crate::projets::tous(&e.histo) })
}
pub fn historique_court() -> Value {
    let e = ETAT.lock().unwrap();
    let t = e.du_telephone();
    let la = e.convs.iter().find(|c| c.id == t).and_then(|c| c.session_conv.clone());
    let convs: Vec<Value> = e.histo["conversations"]
        .as_array()
        .unwrap()
        .iter()
        .take(80)
        .map(|c| json!({ "cle": c["cle"], "titre": c["titre"], "maj": c["maj"], "n": c["echanges"].as_array().map(|a| a.len()).unwrap_or(0), "active": la.as_deref() == c["cle"].as_str() }))
        .collect();
    json!(convs)
}
/// Les conversations d'avant les projets : Claude les range une fois pour toutes, en arrière-plan.
pub fn trier_anciennes() {
    static LANCE: AtomicBool = AtomicBool::new(false);
    if LANCE.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(20));
        let question = {
            let e = ETAT.lock().unwrap();
            if e.histo["trie"] == true || e.histo["lectureSeule"] == true { None } else { crate::projets::question_tri(&e.histo) }
        };
        let Some((q, cles)) = question else { return };
        let rep = match crate::ia::une_reponse("sonnet", "medium", &q) {
            Ok(r) => r,
            Err(err) => return noter(format!("projets : anciennes conversations pas rangées ({})", err)),
        };
        let mut g = ETAT.lock().unwrap();
        let e = &mut *g;
        // le compte a changé entre-temps : ce n'est plus le même historique
        if !e.histo["conversations"].as_array().unwrap().iter().any(|c| c["cle"].as_str().is_some_and(|k| cles.iter().any(|x| x == k))) {
            return;
        }
        let p = if e.histo["commun"] == true { crate::partage::chemin() } else { crate::comptes::historique() };
        if let Err(err) = crate::partage::ecrire(&p.with_extension("avant-projets.json"), &e.histo) {
            return noter(format!("projets : pas de copie de l'historique, rien n'est rangé ({})", err));
        }
        let Some(n) = crate::projets::appliquer_tri(&mut e.histo, &cles, &rep, maintenant_ms()) else {
            return noter("projets : réponse illisible, anciennes conversations pas rangées");
        };
        e.histo["trie"] = json!(true);
        // celles qui sont ouvertes en ce moment suivent
        for f in e.convs.iter_mut().filter(|f| f.projet.is_none()) {
            let Some(cle) = f.session_conv.clone() else { continue };
            f.projet = e.histo["conversations"].as_array().unwrap().iter().find(|c| c["cle"].as_str() == Some(&cle)).and_then(|c| c["projet"].as_str().map(String::from));
        }
        noter(format!("projets : {} conversations rangées sur {}", n, cles.len()));
        drop(g);
        sauver_histo();
    });
}

/// conv None : dans la fenêtre du téléphone
pub fn reprendre_conversation(conv: Option<u64>, cle: &str, max_captures: usize) -> Value {
    let mut g = ETAT.lock().unwrap();
    let e = &mut *g;
    let Some(c) = e.histo["conversations"].as_array().unwrap().iter().find(|x| x["cle"].as_str() == Some(cle)).cloned() else { return Value::Null };
    let telephone = conv.is_none();
    let conv = conv.unwrap_or(e.du_telephone());
    arreter(e, conv);
    let f = e.c(conv);
    f.session_conv = Some(cle.to_string());
    f.profil_session = Some(c["profil"].as_str().map(String::from).unwrap_or_else(crate::comptes::actif));
    f.rappel_du_fil = c["rappel"] == true;
    f.projet = c["projet"].as_str().map(String::from);
    f.projet_vu = c["maj"].as_u64().unwrap_or(0);
    f.session_id = Some(c["reprise"].as_str().or(c["cle"].as_str()).unwrap_or(cle).to_string());
    f.session_derniere = maintenant_ms();
    prechauffer(e, conv);
    drop(g);
    let echanges = c["echanges"].as_array().cloned().unwrap_or_default();
    let n = echanges.len();
    let echanges: Vec<Value> = echanges
        .iter()
        .enumerate()
        .map(|(i, x)| {
            let caps: Vec<String> = x["captures"].as_array().cloned().unwrap_or_default().iter().filter_map(|f| f.as_str().map(String::from)).filter(|f| PathBuf::from(f).exists()).collect();
            let debut = caps.len().saturating_sub(max_captures);
            let vignettes: Vec<Value> = caps[debut..].iter().filter_map(|f| image::open(f).ok().map(|img| json!({ "src": vignette(&img), "fichier": f }))).collect();
            let mut m = json!({ "q": x["q"], "modele": x["modele"], "r": x["r"], "fin": x["fin"], "etapes": x["etapes"], "plan": x["plan"], "joints": x["joints"], "duree": x["duree"], "fichiers": if x["fichiers"].is_array() { x["fichiers"].clone() } else { json!([]) }, "captures": vignettes });
            m["films"] = x["films"].as_array().into_iter().flatten().filter_map(|f| {
                let mut v = crate::film::relire(f["f"].as_str()?)?;
                v["moments"] = f["m"].clone();
                v["etape"] = f["k"].clone();
                Some(v)
            }).collect();
            if !telephone && i + 12 >= n {
                let t = std::fs::read_to_string(travaux_dossier().join(format!("{}.json", x["t"].as_u64().unwrap_or(0)))).unwrap_or_default();
                m["travaux"] = serde_json::from_str(&t).unwrap_or(json!([]));
            }
            m
        })
        .collect();
    json!({ "titre": c["titre"], "echanges": echanges })
}
pub fn etat_libre() -> (bool, u64) {
    let e = ETAT.lock().unwrap();
    (e.convs.iter().any(|c| c.occupe || c.moteur.as_ref().is_some_and(|m| !m.taches.is_empty())), e.convs.iter().map(|c| c.session_derniere).max().unwrap_or(0))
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
        assert_eq!(jouer(&["[[projet: Site Pol", "ish]]\n[[retiens: fond blanc]]\nOk."]), "<projet0><retiens0>Ok.");
        assert_eq!(jouer(&["Je lance le jeu.\n[[filme: Counter", "-Strike 2]]\nLes bots arrivent."]), "Je lance le jeu.\n<filme0>Les bots arrivent.");
        assert_eq!(jouer(&["Je t'ouvre la page.\n[[ouvre: i", "ci]]\nVoilà."]), "Je t'ouvre la page.\n<ouvre0>Voilà.");
    }
}
#[cfg(test)]
mod tests_modele {
    use super::{choisir_modele, modele_pour_demande};

    #[test]
    fn reprise_native_reservee_au_bon_profil() {
        let c = super::Conv { session_id: Some("session-a".into()), profil_session: Some("a".into()), ..Default::default() };
        assert_eq!(super::session_locale(&c, "a").as_deref(), Some("session-a"));
        assert!(super::session_locale(&c, "b").is_none());
    }

    #[test]
    fn choix_manuel_prioritaire() {
        for nom in ["haiku", "sonnet", "opus"] {
            let (choisi, memoire) = modele_pour_demande(Some(nom), "continue le code Rust", Some("opus"), true);
            assert_eq!(choisi, nom);
            assert_eq!(memoire, None);
        }
        let (choisi, memoire) = modele_pour_demande(Some("opus"), "bonjour", None, false);
        assert_eq!(choisi, "opus");
        assert_eq!(modele_pour_demande(Some("auto"), "bonjour", memoire.as_deref(), false).0, "haiku");
    }

    #[test]
    fn auto_reevalue_les_nouvelles_questions() {
        for pref in [None, Some("auto"), Some("inconnu")] {
            let (_, avant) = modele_pour_demande(pref, "corrige ce code", None, false);
            assert_eq!(avant.as_deref(), Some("opus"));
            assert_eq!(modele_pour_demande(pref, "continue", avant.as_deref(), false).0, "opus");
            assert_eq!(modele_pour_demande(pref, "ok go", avant.as_deref(), false).0, "opus");
            assert_eq!(modele_pour_demande(pref, "bonjour", avant.as_deref(), false).0, "haiku");
            assert_eq!(modele_pour_demande(pref, "bonjour", avant.as_deref(), true).0, "sonnet");
        }
    }

    #[test]
    fn creations_sur_opus() {
        assert_eq!(choisir_modele("tu va me faire une vidéo tiktok avec ces 2 vidéos brutes", None, false), "opus");
        assert_eq!(choisir_modele("crée moi un logo pour mon site", None, false), "opus");
        assert_eq!(choisir_modele("fais un montage de mes photos", None, false), "opus");
        assert_eq!(choisir_modele("ouvre le bloc-notes", None, false), "sonnet");
        assert_eq!(choisir_modele("quelle heure est-il", None, false), "haiku");
    }
}
#[cfg(test)]
mod tests_econome {
    use super::{demande_suite, echo_de};
    use serde_json::json;
    #[test]
    fn un_seul_econome_par_moteur() {
        let config: serde_json::Value = serde_json::from_str(&super::reglages_moteur(crate::comptes::PRINCIPAL).0).unwrap();
        let plugins = config["enabledPlugins"].as_object().unwrap();
        assert_eq!(plugins["econome@mes-plugins"], false);
        assert_eq!(plugins["econome@claude-barre"], false);
        assert!(!plugins.iter().any(|(k, v)| k.starts_with("econome@") && *v == true));
    }
    #[test]
    fn choix_pilote() {
        let arret = |v: serde_json::Value| super::pilote_desactive(v.as_object().unwrap());
        assert!(!arret(json!({})));
        assert!(!arret(json!({"econome@claude-barre":false})));
        assert!(arret(json!({"pilote@claude-barre":false})));
        assert!(!arret(json!({"pilote@mes-plugins":false,"pilote@claude-barre":true})));
    }
    #[test]
    fn commandes_locales() {
        for q in ["/eco", "/eco on", "/eco off", "/eco score 14", "/pilote", "/pilote off", "/pilote cadre on"] {
            assert!(super::commande_locale(q));
        }
        for q in ["/economie", "explique /eco", "/eco\nmessage", "/piloter", "/pilote\r\nquestion"] {
            assert!(!super::commande_locale(q));
        }
    }
    #[test]
    fn suite_et_echo() {
        for q in ["continue", "ok continue", "reprends là où tu en étais", "on en était où ?", "la suite"] {
            assert!(demande_suite(q), "{}", q);
        }
        for q in ["combien font 12 fois 7", "ouvre YouTube", "finistère c'est où", "mets la suite de la vidéo"] {
            assert!(!demande_suite(q), "{}", q);
        }
        assert!(echo_de(&json!("salut\n\nça va"), "salut ça va"));
        assert!(echo_de(&json!([{ "type": "text", "text": "règles" }, { "type": "text", "text": "ma demande" }]), "ma demande"));
        assert!(!echo_de(&json!("Contrôle du plugin econome"), "ma demande"));
    }
}

