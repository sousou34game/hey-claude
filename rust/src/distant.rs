// Hey Claude mobile : le PC se branche au relais (connexion sortante) comme « agent », reçoit les ordres du
// téléphone et renvoie tout ce que Claude dit (texte, outils, images, voix, fichiers, écran, dictée).
use crate::outils::*;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

pub const RELAIS: &str = "https://hey-claude-relais-production.up.railway.app";
const KS: [&str; 12] = ["debut", "texte", "outil", "bloc", "erreur", "fin", "statut", "image", "pensee", "fichier", "file", "pris"];

#[derive(Default)]
struct Distant {
    actif: bool,
    code: String,
    role: String,
    base: String,
    connecte: bool,
    voix: bool,
    tour_mobile: bool,
    whisper: bool,
    file: Vec<Value>,
    envoi: bool,
    a_dire: String,
    deja_dit: usize,
    n_voix: u64,
    voix_file: VecDeque<(u64, String)>,
    voix_en_cours: bool,
    pause: u64,
    direct_jusqua: u64,
    direct_en_cours: bool,
}

static D: LazyLock<Mutex<Distant>> = LazyLock::new(|| Mutex::new(Distant::default()));

fn client(limite: Option<Duration>) -> reqwest::blocking::Client {
    let mut b = reqwest::blocking::Client::builder();
    b = match limite {
        Some(l) => b.timeout(l),
        None => b.timeout(None::<Duration>),
    };
    b.build().unwrap_or_else(|_| reqwest::blocking::Client::new())
}

fn auth() -> String {
    format!("Bearer {}", D.lock().unwrap().code)
}
fn base() -> String {
    D.lock().unwrap().base.clone()
}

pub fn lien() -> String {
    let d = D.lock().unwrap();
    if d.code.is_empty() { String::new() } else { format!("https://sousou34game.github.io/hey-claude-mobile/#c={}", d.code) }
}

pub fn demarrer() {
    let code = conf_str("codeDistant");
    if code.is_empty() {
        noter("distant : pas de codeDistant dans config.json, mobile désactivé");
        return;
    }
    let role = {
        let r = conf_str("roleDistant");
        if !r.is_empty() {
            r
        } else {
            let h = std::env::var("COMPUTERNAME").unwrap_or_default();
            if h.to_uppercase().starts_with("SHADOW-") { "shadow".into() } else { "origine".into() }
        }
    };
    {
        let mut d = D.lock().unwrap();
        d.actif = true;
        d.code = code;
        d.role = role.clone();
        let r = conf_str("relaisUrl");
        d.base = if r.is_empty() { RELAIS.into() } else { r };
    }
    noter(format!("distant : rôle {}", role));
    if role == "shadow" {
        anti_veille();
    }
    std::thread::spawn(|| {
        verifier_whisper();
        std::thread::sleep(Duration::from_secs(3));
        brancher();
    });
}

// ───── dictée : Whisper (ou faster-whisper) est-il là ? s'il manque et que Python est là, on l'installe ─────
const TEST_WHISPER: &str = "import importlib.util as u, sys; sys.exit(0 if u.find_spec('whisper') or u.find_spec('faster_whisper') else 1)";
fn verifier_whisper() {
    let Some(py) = PYTHON.clone() else {
        noter("dictée : Python absent, dictée du téléphone indisponible");
        return;
    };
    let essai = || lancer(&py, &["-c", TEST_WHISPER], Duration::from_secs(60)).ok;
    if essai() {
        D.lock().unwrap().whisper = true;
        return;
    }
    let py2 = py.clone();
    std::thread::spawn(move || {
        noter("dictée : installation de faster-whisper");
        let r = lancer(&py2, &["-m", "pip", "install", "--user", "--quiet", "faster-whisper"], Duration::from_secs(900));
        if !r.ok || !lancer(&py2, &["-c", TEST_WHISPER], Duration::from_secs(60)).ok {
            noter("dictée : faster-whisper pas installé");
            return;
        }
        let script = ressource("dictee.py").to_string_lossy().to_string();
        let m = lancer(&py2, &[&script, "--prechauffer"], Duration::from_secs(900));
        noter(format!("dictée : modèle {}", if m.ok { "prêt" } else { "pas prêt" }));
        D.lock().unwrap().whisper = true; // annoncé au téléphone au prochain branchement
    });
}

// ───── connexion sortante au relais (flux SSE), rebranchée tout de suite quand Railway la coupe ─────
fn brancher() {
    loop {
        let debut = maintenant_ms();
        let mut attente = 5000u64;
        let (b, role, cap) = {
            let d = D.lock().unwrap();
            let cap = ["voix", "pieces", "ia", if d.whisper { "whisper" } else { "" }].iter().filter(|s| !s.is_empty()).cloned().collect::<Vec<_>>().join(",");
            (d.base.clone(), d.role.clone(), cap)
        };
        let url = format!("{}/agent?role={}&v={}&cap={}", b, role, urlencoding::encode(env!("CARGO_PKG_VERSION")), cap);
        match client(None).get(&url).header("authorization", auth()).send() {
            Ok(r) if r.status().is_success() => {
                D.lock().unwrap().connecte = true;
                noter(format!("distant : branché au relais {}", b));
                let mut lecteur = BufReader::new(r);
                let mut ligne = String::new();
                loop {
                    ligne.clear();
                    match lecteur.read_line(&mut ligne) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {
                            if let Some(data) = ligne.trim_end().strip_prefix("data: ") {
                                match serde_json::from_str::<Value>(data) {
                                    Ok(m) => {
                                        std::thread::spawn(move || ordre(m));
                                    }
                                    Err(e) => noter(format!("distant : ordre {}", e)),
                                }
                            }
                        }
                    }
                }
            }
            Ok(r) => {
                noter(format!("distant : relais {}", r.status()));
                attente = 15000;
            }
            Err(e) => {
                noter(format!("distant : {}", e));
                attente = 15000;
            }
        }
        // Railway ferme les flux toutes les 15 min : on se rebranche aussitôt
        if maintenant_ms() - debut > 60000 {
            attente = 300;
        }
        D.lock().unwrap().connecte = false;
        std::thread::sleep(Duration::from_millis(attente));
    }
}

const PHRASE_SHADOW: &str = "Démarre mon PC Shadow, c'est une demande venue de mon téléphone : je ne suis pas devant l'écran, fais tout toi-même sans me poser de question.
1. Sur ce PC, ouvre l'application Shadow (Shadow PC) si elle n'est pas déjà ouverte, et lance la connexion à mon Shadow (bouton Démarrer, Lancer, Allumer ou Connecter).
2. IMPORTANT : mon Shadow a un bug, il propose ou lance tout le temps une mise à jour, et cette mise à jour échoue toujours. Dès que tu vois une mise à jour (ou son échec), passe-la : choisis l'option pour démarrer SANS mettre à jour (« Ignorer », « Passer », « Plus tard », « Démarrer sans mettre à jour », « Continuer »…). Si elle est déjà en cours et bloque, annule-la puis relance la connexion sans mise à jour.
3. Attends que le bureau Windows de Shadow s'affiche (ça peut prendre deux ou trois minutes) ; regarde l'écran régulièrement et raconte où tu en es en une phrase courte.
4. Quand le bureau de Shadow est affiché, c'est fini : dis simplement « Shadow est lancé ». Ne ferme rien, ne touche à rien d'autre.";

fn ordre(m: Value) {
    let cmd = m["cmd"].as_str().unwrap_or("");
    match cmd {
        "demander" => demander_mobile(&m),
        "arreter" => crate::moteur::arreter_conv(None),
        "nouvelle" => crate::moteur::nouvelle(None),
        "veille" => noter("distant : Shadow a pris le relais, veille"),
        "reveil" => noter("distant : Shadow parti, réveil"),
        "demarrer-shadow" => {
            noter("distant : démarrage de Shadow demandé");
            D.lock().unwrap().tour_mobile = true;
            crate::moteur::demander(json!({ "question": PHRASE_SHADOW, "mobile": true }));
        }
        "ecran" => envoyer_ecran(3840, 92, false),
        "direct" => {
            let on = m["on"].as_bool().unwrap_or(false);
            D.lock().unwrap().direct_jusqua = if on { maintenant_ms() + 180_000 } else { 0 };
            if on {
                boucle_direct();
            }
        }
        "voix" => {
            let mut d = D.lock().unwrap();
            d.voix = m["on"].as_bool().unwrap_or(false);
            if !d.voix {
                d.voix_file.clear();
            }
        }
        "historique" => {
            let _ = poster(&[json!({ "k": "histo", "liste": crate::moteur::historique_court() })]);
        }
        "conversation" => envoyer_conversation(m["cle"].as_str().unwrap_or("")),
        "telecharger" => telecharger(m["chemin"].as_str().unwrap_or("")),
        "dictee" => dicter(m["id"].as_str().map(String::from).unwrap_or_else(|| m["id"].to_string())),
        "usage" => {
            let mut u = crate::moteur::usage_complet(&crate::moteur::ETAT.lock().unwrap());
            u["k"] = json!("usage");
            let _ = poster(&[u]);
        }
        // applis du téléphone (Small Talk…) : Claude sans outil, copie des progrès (ia.rs)
        "ia" => crate::ia::repondre(m),
        "ia-pret" => crate::ia::preparer(),
        "ia-stop" => crate::ia::annuler(m["id"].as_str().unwrap_or("")),
        "garder" => crate::ia::garder(&m),
        "rendre" => crate::ia::rendre(&m),
        "maj" => {
            noter("mise à jour demandée depuis le téléphone");
            crate::maj::verifier_puis_installer();
        }
        _ => {}
    }
}

// ───── une demande du téléphone, avec ses pièces jointes (photos, fichiers) ─────
fn demander_mobile(m: &Value) {
    D.lock().unwrap().voix = m["voix"].as_bool().unwrap_or(false);
    let recus = DONNEES.join("mobile");
    let mut fichiers: Vec<String> = vec![];
    for p in m["pieces"].as_array().cloned().unwrap_or_default() {
        let id = p["id"].as_str().map(String::from).unwrap_or_else(|| p["id"].to_string());
        let r = client(Some(Duration::from_secs(120))).get(format!("{}/piece?id={}", base(), urlencoding::encode(&id))).header("authorization", auth()).send();
        match r {
            Ok(r) if r.status().is_success() => {
                let _ = std::fs::create_dir_all(&recus);
                let nom: String = p["nom"].as_str().unwrap_or("fichier").chars().map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
                let f = recus.join(format!("{} {}", chrono::Local::now().format("%Y-%m-%d %Hh%Mm%Ss"), nom));
                if let Ok(b) = r.bytes() {
                    if std::fs::write(&f, &b).is_ok() {
                        fichiers.push(f.to_string_lossy().to_string());
                    }
                }
            }
            Ok(r) => noter(format!("distant : pièce {}", r.status())),
            Err(e) => noter(format!("distant : pièce {}", e)),
        }
    }
    let mut t = m["t"].as_str().unwrap_or("").trim().to_string();
    if t.is_empty() && !fichiers.is_empty() {
        t = if fichiers.len() > 1 { "Regarde ces fichiers.".into() } else { "Regarde ce fichier.".into() };
    }
    if t.is_empty() {
        return;
    }
    noter(format!("mobile : {}{}", t.chars().take(80).collect::<String>(), if fichiers.is_empty() { String::new() } else { format!(" (+{} pièce(s))", fichiers.len()) }));
    D.lock().unwrap().tour_mobile = true;
    crate::moteur::demander(json!({ "question": t, "fichiers": fichiers, "mobile": true }));
}

fn envoyer_conversation(cle: &str) {
    let mut c = crate::moteur::reprendre_conversation(None, cle, 2);
    if c.is_null() {
        let _ = poster(&[json!({ "k": "conv", "erreur": "Conversation introuvable." })]);
        return;
    }
    c["k"] = json!("conv");
    c["cle"] = json!(cle);
    if let Err(e) = poster(&[c]) {
        noter(format!("distant : conversation {}", e));
    }
}

// ───── fichier du PC → téléphone ─────
fn telecharger(chemin: &str) {
    let r = (|| -> Result<(), String> {
        let f = resoudre(chemin);
        let st = std::fs::metadata(&f).map_err(|e| e.to_string())?;
        if st.is_dir() {
            return Err("c’est un dossier".into());
        }
        if st.len() > 140_000_000 {
            return Err("fichier trop gros pour le téléphone (plus de 140 Mo)".into());
        }
        let nom = f.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let corps = std::fs::read(&f).map_err(|e| e.to_string())?;
        let r = client(Some(Duration::from_secs(600)))
            .post(format!("{}/piece", base()))
            .header("authorization", auth())
            .header("content-type", type_mime(&f))
            .header("x-nom", urlencoding::encode(&nom).to_string())
            .body(corps)
            .send()
            .map_err(|e| e.to_string())?;
        let j: Value = r.json().map_err(|e| e.to_string())?;
        if !j["ok"].as_bool().unwrap_or(false) {
            return Err(j["erreur"].as_str().unwrap_or("envoi refusé").into());
        }
        poster(&[json!({ "k": "fichier-pret", "id": j["id"], "nom": nom, "chemin": chemin })])
    })();
    if let Err(e) = r {
        let _ = poster(&[json!({ "k": "fichier-pret", "erreur": e, "chemin": chemin })]);
    }
}

// ───── dictée : audio du téléphone → Whisper sur ce PC → texte ─────
struct Dictee {
    enfant: Option<Child>,
    entree: Option<ChildStdin>,
    n: u64,
    attente: HashMap<u64, std::sync::mpsc::Sender<Value>>,
}
static DERNIERE_DICTEE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// le modèle est chargé et a déjà répondu
static PRETE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static VOIX_LE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub fn voix_servie() {
    VOIX_LE.store(maintenant_ms(), std::sync::atomic::Ordering::SeqCst);
}
/// Quelqu'un parle à la barre sur ce PC : le modèle reste chargé en mémoire (dictee.py libère la carte graphique après 60 s).
/// Pour une dictée du téléphone, ou si le PC manque de mémoire, il s'en va au bout d'une minute.
fn garder_dictee() -> bool {
    use std::sync::atomic::Ordering::SeqCst;
    crate::fenetres::ECOUTE.load(SeqCst) || ((conf_bool("appel", false) || maintenant_ms().saturating_sub(VOIX_LE.load(SeqCst)) < 30 * 60_000) && memoire_libre() > 2 << 30)
}
static DICTEE: LazyLock<Mutex<Dictee>> = LazyLock::new(|| Mutex::new(Dictee { enfant: None, entree: None, n: 0, attente: HashMap::new() }));

fn serveur_dictee(d: &mut Dictee) -> bool {
    if d.entree.is_some() {
        return true;
    }
    let Some(py) = PYTHON.clone() else { return false };
    let mut c = commande(&py);
    c.arg(ressource("dictee.py")).args(["--garde", "86400"]).env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let Ok(mut enfant) = c.spawn() else { return false };
    d.entree = enfant.stdin.take();
    let sortie = enfant.stdout.take().unwrap();
    let pid = enfant.id();
    d.enfant = Some(enfant);
    DERNIERE_DICTEE.store(maintenant_ms(), std::sync::atomic::Ordering::SeqCst);
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(10));
        let mut d = DICTEE.lock().unwrap();
        if d.enfant.as_ref().map(|e| e.id()) != Some(pid) {
            break;
        }
        if !garder_dictee() && d.attente.is_empty() && maintenant_ms().saturating_sub(DERNIERE_DICTEE.load(std::sync::atomic::Ordering::SeqCst)) > 60_000 {
            if let Some(mut e) = d.enfant.take() {
                let _ = e.kill();
            }
            d.entree = None;
            PRETE.store(false, std::sync::atomic::Ordering::SeqCst);
            break;
        }
    });
    std::thread::spawn(move || {
        for l in BufReader::new(sortie).lines().map_while(Result::ok) {
            if let Ok(r) = serde_json::from_str::<Value>(&l) {
                if let Some(id) = r["id"].as_u64() {
                    if r["erreur"].is_null() {
                        PRETE.store(true, std::sync::atomic::Ordering::SeqCst);
                    }
                    if let Some(tx) = DICTEE.lock().unwrap().attente.remove(&id) {
                        let _ = tx.send(r);
                    }
                }
            }
        }
        let mut d = DICTEE.lock().unwrap();
        // un autre a déjà pris sa place : ne rien lui retirer
        if d.enfant.as_ref().is_some_and(|e| e.id() != pid) {
            return;
        }
        PRETE.store(false, std::sync::atomic::Ordering::SeqCst);
        d.entree = None;
        d.enfant = None;
        for (_, tx) in d.attente.drain() {
            let _ = tx.send(json!({ "erreur": "la dictée s’est arrêtée" }));
        }
    });
    true
}

/// Un fichier son → { texte } ou { erreur }. Supprime le fichier.
pub fn reconnaitre(f: &std::path::Path) -> Result<Value, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    {
        let mut d = DICTEE.lock().unwrap();
        if !serveur_dictee(&mut d) {
            return Err("Python introuvable pour la dictée".into());
        }
        d.n += 1;
        let n = d.n;
        d.attente.insert(n, tx);
        let ligne = format!("{}\n", json!({ "id": n, "fichier": f.to_string_lossy() }));
        if let Some(e) = d.entree.as_mut() {
            let _ = e.write_all(ligne.as_bytes());
            let _ = e.flush();
        }
    }
    let r = rx.recv_timeout(Duration::from_secs(120)).unwrap_or(json!({ "erreur": "la dictée a pris trop de temps" }));
    DERNIERE_DICTEE.store(maintenant_ms(), std::sync::atomic::Ordering::SeqCst);
    let _ = std::fs::remove_file(f);
    Ok(r)
}

/// Le micro de la barre (wav 16 kHz mono).
pub fn transcrire(wav: &[u8]) -> Value {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    if !D.lock().unwrap().whisper {
        return json!({ "erreur": "J’installe la reconnaissance vocale, une seule fois. Quelques minutes et c’est prêt." });
    }
    let f = std::env::temp_dir().join(format!("hey-claude-voix-{}-{}.wav", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::SeqCst)));
    if let Err(e) = std::fs::write(&f, wav) {
        return json!({ "erreur": e.to_string() });
    }
    reconnaitre(&f).unwrap_or_else(|e| json!({ "erreur": e }))
}
/// Le modèle se charge dès que la barre écoute. Ne rend la main que lorsqu'il est prêt (tout de suite s'il l'est déjà).
pub fn prechauffer_dictee() {
    static UN_SEUL: Mutex<()> = Mutex::new(());
    let _seul = UN_SEUL.lock().unwrap_or_else(|e| e.into_inner());
    if PRETE.load(std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    static VERIFIE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !D.lock().unwrap().whisper {
        if VERIFIE.swap(true, std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        verifier_whisper();
        if !D.lock().unwrap().whisper {
            return;
        }
    }
    // un court silence à comprendre : la réponse arrive quand tout est chargé
    let (n, mut b) = (3200u32, Vec::from(*b"RIFF"));
    b.extend((36 + n * 2).to_le_bytes());
    b.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    b.extend(16000u32.to_le_bytes());
    b.extend(32000u32.to_le_bytes());
    b.extend(b"\x02\0\x10\0data");
    b.extend((n * 2).to_le_bytes());
    b.resize(b.len() + n as usize * 2, 0);
    let t0 = maintenant_ms();
    transcrire(&b);
    noter(format!("voix : prête en {} s", (maintenant_ms() - t0) / 1000));
}

fn dicter(id: String) {
    let res = (|| -> Result<Value, String> {
        if !D.lock().unwrap().whisper {
            return Err("Whisper n’est pas installé sur ce PC".into());
        }
        let r = client(Some(Duration::from_secs(60))).get(format!("{}/piece?id={}", base(), urlencoding::encode(&id))).header("authorization", auth()).send().map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err("audio introuvable".into());
        }
        let ct = r.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let ext = if ct.contains("mp4") || ct.contains("m4a") || ct.contains("aac") { ".m4a" } else if ct.contains("ogg") { ".ogg" } else { ".webm" };
        let f = std::env::temp_dir().join(format!("hey-claude-dictee-{}{}", maintenant_ms(), ext));
        std::fs::write(&f, r.bytes().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        reconnaitre(&f)
    })();
    let r = res.unwrap_or_else(|e| json!({ "erreur": e }));
    noter(format!("dictée : {}", r["texte"].as_str().or(r["erreur"].as_str()).unwrap_or("").chars().take(80).collect::<String>()));
    let _ = poster(&[json!({ "k": "dictee", "id": id, "t": r["texte"].as_str().unwrap_or(""), "erreur": r["erreur"].as_str().unwrap_or("") })]);
}
pub fn arreter_dictee() {
    if let Some(mut e) = DICTEE.lock().unwrap().enfant.take() {
        let _ = e.kill();
    }
}

// ───── écran : capture instantanée et direct ~1 image/s ─────
fn capturer(largeur: u32, qualite: u8) -> Result<String, String> {
    let ecrans = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let m = ecrans.iter().find(|m| m.is_primary().unwrap_or(false)).or(ecrans.first()).ok_or("aucun écran")?;
    let img = m.capture_image().map_err(|e| e.to_string())?;
    let img = image::DynamicImage::ImageRgba8(image::RgbaImage::from_raw(img.width(), img.height(), img.into_raw()).ok_or("capture vide")?);
    let l = largeur.min(img.width());
    let img = if l < img.width() { img.resize(l, 100_000, image::imageops::FilterType::Lanczos3) } else { img };
    Ok(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpeg(&img, qualite))))
}
fn envoyer_ecran(largeur: u32, qualite: u8, direct: bool) {
    match capturer(largeur, qualite) {
        Ok(src) => {
            let _ = poster(&[json!({ "k": "ecran", "src": src, "direct": direct, "t": maintenant_ms() })]);
        }
        Err(e) => noter(format!("distant : écran {}", e)),
    }
}
fn boucle_direct() {
    {
        let mut d = D.lock().unwrap();
        if d.direct_en_cours {
            return;
        }
        d.direct_en_cours = true;
    }
    loop {
        let (fin, connecte) = {
            let d = D.lock().unwrap();
            (d.direct_jusqua, d.connecte)
        };
        if maintenant_ms() >= fin || !connecte {
            break;
        }
        let t = maintenant_ms();
        envoyer_ecran(3840, 80, true);
        std::thread::sleep(Duration::from_millis(900u64.saturating_sub(maintenant_ms() - t).max(150)));
    }
    D.lock().unwrap().direct_en_cours = false;
}

// ───── Shadow : le script anti-veille doit tourner (sinon Shadow s'éteint) ─────
fn anti_veille() {
    let script = {
        let s = conf_str("antiVeille");
        if s.is_empty() { accueil().join("anti-veille").join("anti_veille.py") } else { PathBuf::from(s) }
    };
    if !script.exists() {
        return;
    }
    std::thread::spawn(move || {
        let r = lancer("powershell", &["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ? { $_.CommandLine -match 'anti_veille' } | measure | % Count"], Duration::from_secs(30));
        if r.out.trim().parse::<u32>().unwrap_or(0) > 0 {
            noter("distant : anti-veille déjà lancé");
            return;
        }
        let py = accueil().join("AppData").join("Local").join("Programs").join("Python").join("Python312").join("pythonw.exe");
        let prog = if py.exists() { py.to_string_lossy().to_string() } else { "pythonw".into() };
        let mut c = commande(&prog);
        use std::os::windows::process::CommandExt;
        c.creation_flags(DETACHE | SANS_FENETRE);
        c.arg(&script).current_dir(script.parent().unwrap()).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        match c.spawn() {
            Ok(_) => noter("distant : anti-veille lancé"),
            Err(e) => noter(format!("distant : anti-veille {}", e)),
        }
    });
}

// ───── voix : la réponse lue au téléphone avec la même voix que sur le PC ─────
fn lisible(t: &str) -> String {
    use regex::Regex;
    static RES: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
        vec![
            (Regex::new(r"(?s)```.*?(```|$)").unwrap(), " "),
            (Regex::new(r"(?m)^.*📁.*$").unwrap(), ""),
            (Regex::new(r"!?\[([^\]]*)\]\([^)]*\)").unwrap(), "$1"),
            (Regex::new(r"https?://\S+").unwrap(), "le lien"),
            (Regex::new(r"[*_#`>|]").unwrap(), ""),
            (Regex::new(r"[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]").unwrap(), ""),
            (Regex::new(r"\s+").unwrap(), " "),
        ]
    });
    let mut s = t.to_string();
    for (re, r) in RES.iter() {
        s = re.replace_all(&s, *r).to_string();
    }
    s.trim().to_string()
}
/// fin de la dernière phrase complète (ponctuation suivie d'un blanc, ou fin de ligne)
fn fin_phrases(t: &str) -> usize {
    let c: Vec<(usize, char)> = t.char_indices().collect();
    let mut fin = 0;
    for (i, &(p, ch)) in c.iter().enumerate() {
        if ch == '\n' {
            fin = p + 1;
        } else if ".!?…".contains(ch) {
            let suivant = c.get(i + 1).map(|x| x.1);
            if suivant.map(|s| s.is_whitespace()).unwrap_or(true) {
                fin = p + ch.len_utf8();
            }
        }
    }
    fin
}
fn parler_suite(d: &mut Distant, tout: bool) {
    if !d.voix || !d.tour_mobile {
        return;
    }
    let reste = d.a_dire[d.deja_dit..].to_string();
    if reste.matches("```").count() % 2 == 1 && !tout {
        return;
    }
    let fin = if tout { reste.len() } else { fin_phrases(&reste) };
    if fin == 0 {
        return;
    }
    let morceau = &reste[..fin];
    if !tout && d.deja_dit > 0 && morceau.trim().chars().count() < 140 {
        return;
    }
    d.deja_dit += fin;
    let phrase = lisible(morceau);
    if phrase.chars().count() > 1 {
        d.n_voix += 1;
        let n = d.n_voix;
        d.voix_file.push_back((n, phrase));
        if !d.voix_en_cours {
            d.voix_en_cours = true;
            std::thread::spawn(voix_suivante);
        }
    }
}
fn voix_suivante() {
    loop {
        let Some((n, phrase)) = D.lock().unwrap().voix_file.pop_front() else { break };
        let voix = conf_str("voix");
        let debit = conf_str("debitVoix");
        if let Ok(mp3) = crate::voix::synthese(&phrase, &voix, if debit.is_empty() { "+0%" } else { &debit }) {
            if D.lock().unwrap().voix {
                let src = format!("data:audio/mpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(mp3));
                let _ = poster(&[json!({ "k": "voix", "n": n, "t": phrase, "src": src })]);
            }
        }
    }
    D.lock().unwrap().voix_en_cours = false;
}

/// Évènements de Claude → relais, groupés pour ne pas envoyer une requête par mot.
pub fn diffuser(m: &Value) {
    let mut d = D.lock().unwrap();
    if !d.actif || !d.connecte {
        return;
    }
    let k = m["k"].as_str().unwrap_or("");
    if k == "usage" {
        let m = m.clone();
        std::thread::spawn(move || {
            let _ = poster(&[m]);
        });
        return;
    }
    // le téléphone n'affiche qu'une conversation : celle qu'il suit
    if !KS.contains(&k) || m["direct"] == true || m["conv"].as_u64().is_some_and(|c| c != crate::moteur::TEL.load(std::sync::atomic::Ordering::SeqCst)) {
        return;
    }
    let mut x = m.clone();
    if let Some(o) = x.as_object_mut() {
        for c in ["dire", "fichier", "conv", "entree", "id", "nom"] {
            o.remove(c);
        }
        if o.remove("telephone").is_some_and(|t| t == true) {
            o.insert("nouvelle".into(), json!(true));
        }
    }
    d.file.push(x);
    match k {
        "debut" => {
            d.a_dire.clear();
            d.deja_dit = 0;
            d.voix_file.clear();
        }
        "texte" => {
            let t = m["t"].as_str().unwrap_or("").to_string();
            d.a_dire.push_str(&t);
            d.pause += 1;
            let p = d.pause;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(650));
                let mut d = D.lock().unwrap();
                if d.pause == p {
                    parler_suite(&mut d, true);
                }
            });
            parler_suite(&mut d, false);
        }
        "bloc" => {
            if !d.a_dire.is_empty() && !d.a_dire.trim_end_matches([' ', '\t']).ends_with('\n') {
                d.a_dire.push_str("\n\n");
            }
        }
        "outil" => {
            d.pause += 1;
            parler_suite(&mut d, true);
        }
        "fin" | "erreur" => {
            d.pause += 1;
            if !m["arrete"].as_bool().unwrap_or(false) {
                parler_suite(&mut d, true);
            }
            d.tour_mobile = false;
        }
        _ => {}
    }
    if !d.envoi {
        d.envoi = true;
        let delai = if k == "texte" || k == "pensee" { 120 } else { 0 };
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(delai));
            vider();
        });
    }
}
fn poster(lot: &[Value]) -> Result<(), String> {
    let (b, role) = {
        let d = D.lock().unwrap();
        (d.base.clone(), d.role.clone())
    };
    client(Some(Duration::from_secs(60)))
        .post(format!("{}/evt?role={}", b, role))
        .header("authorization", auth())
        .header("content-type", "application/json")
        .body(Value::Array(lot.to_vec()).to_string())
        .send()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
/// envoi des réponses de ia.rs : une seule connexion gardée ouverte (une phrase = plusieurs petits envois)
pub fn poster_ia(m: &Value) -> Result<(), String> {
    static C: LazyLock<reqwest::blocking::Client> = LazyLock::new(|| client(Some(Duration::from_secs(60))));
    let role = D.lock().unwrap().role.clone();
    let corps = Value::Array(vec![m.clone()]).to_string();
    let envoyer = || C.post(format!("{}/evt?role={}", base(), role)).header("authorization", auth()).header("content-type", "application/json").body(corps.clone()).send();
    let r = envoyer().or_else(|_| envoyer()).map_err(|e| e.to_string())?;
    if r.status().is_success() { Ok(()) } else { Err(r.status().to_string()) }
}
fn vider() {
    loop {
        let lot = std::mem::take(&mut D.lock().unwrap().file);
        if !lot.is_empty() {
            if let Err(e) = poster(&lot) {
                noter(format!("distant : envoi {}", e));
            }
        }
        let mut d = D.lock().unwrap();
        if d.file.is_empty() {
            d.envoi = false;
            return;
        }
    }
}

#[cfg(test)]
mod tests_agent {
    use super::*;
    /// vrai branchement à un relais local, sans fenêtre : RELAIS_URL et RELAIS_CODE, s'arrête après AGENT_S secondes
    #[test]
    #[ignore = "demande un relais local et Claude Code connecté"]
    fn agent_local() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        *crate::installation::CLAUDE.lock().unwrap() = crate::installation::chercher_claude();
        crate::installation::CONNECTE.store(true, std::sync::atomic::Ordering::SeqCst);
        {
            let mut d = D.lock().unwrap();
            d.actif = true;
            d.base = std::env::var("RELAIS_URL").unwrap();
            d.code = std::env::var("RELAIS_CODE").unwrap();
            d.role = std::env::var("AGENT_ROLE").unwrap_or("shadow".into());
        }
        std::thread::spawn(brancher);
        std::thread::sleep(Duration::from_secs(std::env::var("AGENT_S").ok().and_then(|s| s.parse().ok()).unwrap_or(60)));
    }
}
