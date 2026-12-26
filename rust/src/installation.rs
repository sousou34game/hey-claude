// Premier lancement, sans VS Code : Claude Code est trouvé ou installé tout seul (installeur officiel),
// puis on se connecte avec son compte Claude dans le navigateur (Chrome) : une seule fois.
use crate::outils::*;
use regex::Regex;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

/// Claude Code trouvé (ou installé), et compte connecté.
static CLAUDE: LazyLock<Mutex<Option<PathBuf>>> = LazyLock::new(|| Mutex::new(None));
pub static CONNECTE: AtomicBool = AtomicBool::new(false);
/// état affiché sur la page tant que tout n'est pas prêt
static ETAT_CONNEXION: LazyLock<Mutex<Value>> = LazyLock::new(|| Mutex::new(json!({ "etat": "verification" })));
static ENTREE_LOGIN: LazyLock<Mutex<Option<ChildStdin>>> = LazyLock::new(|| Mutex::new(None));
static CONNEXION_EN_COURS: AtomicBool = AtomicBool::new(false);

pub fn claude() -> Option<PathBuf> {
    CLAUDE.lock().unwrap().clone()
}

fn version(nom: &str) -> Vec<u64> {
    Regex::new(r"(\d+(?:\.\d+)+)").unwrap().captures(nom).map(|c| c[1].split('.').map(|x| x.parse().unwrap_or(0)).collect()).unwrap_or_default()
}

/// Où est Claude Code ? réglage → installeur officiel (~/.local/bin) → PATH → extension VS Code (si elle existe).
pub fn chercher_claude() -> Option<PathBuf> {
    let c = conf_str("cheminClaude");
    if !c.is_empty() && Path::new(&c).exists() {
        return Some(PathBuf::from(c));
    }
    let natif = accueil().join(".local").join("bin").join("claude.exe");
    if natif.exists() {
        return Some(natif);
    }
    if let Some(path) = std::env::var_os("PATH") {
        for d in std::env::split_paths(&path) {
            let f = d.join("claude.exe");
            if f.exists() {
                return Some(f);
            }
        }
    }
    let ext = accueil().join(".vscode").join("extensions");
    if let Ok(l) = std::fs::read_dir(&ext) {
        let mut v: Vec<String> = l
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("anthropic.claude-code-") && n.ends_with("-win32-x64"))
            .collect();
        v.sort_by(|a, b| version(a).cmp(&version(b)));
        for n in v.iter().rev() {
            let exe = ext.join(n).join("resources").join("native-binary").join("claude.exe");
            if exe.exists() {
                return Some(exe);
            }
        }
    }
    None
}

fn poser_etat(v: Value) {
    *ETAT_CONNEXION.lock().unwrap() = v.clone();
    crate::emettre("connexion", v);
}
pub fn etat_connexion() -> Value {
    ETAT_CONNEXION.lock().unwrap().clone()
}

fn connecte(claude: &Path) -> bool {
    let r = lancer(claude, &["auth", "status", "--json"], Duration::from_secs(30));
    serde_json::from_str::<Value>(r.out.trim()).ok().and_then(|j| j["loggedIn"].as_bool()).unwrap_or(false)
}

fn git_bash_present() -> bool {
    let pf = std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into());
    if Path::new(&pf).join("Git").join("bin").join("bash.exe").exists() {
        return true;
    }
    if let Some(l) = std::env::var_os("LOCALAPPDATA") {
        if PathBuf::from(l).join("Programs").join("Git").join("bin").join("bash.exe").exists() {
            return true;
        }
    }
    lancer("where", &["git"], Duration::from_secs(10)).ok
}

/// Tout le premier lancement, dans l'ordre. Appelé au démarrage (dans un fil à part).
pub fn preparer() {
    poser_etat(json!({ "etat": "verification" }));
    let mut c = chercher_claude();
    if c.is_none() {
        noter("installation : Claude Code absent, installeur officiel");
        poser_etat(json!({ "etat": "installation", "t": "J'installe Claude Code… (une minute ou deux, une seule fois)" }));
        let r = lancer(
            "powershell",
            &["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://claude.ai/install.ps1 | iex"],
            Duration::from_secs(900),
        );
        noter(format!("installation Claude Code : {} {}", if r.ok { "ok" } else { "échec" }, r.err.chars().take(300).collect::<String>()));
        c = chercher_claude();
        if c.is_none() {
            poser_etat(json!({ "etat": "erreur", "t": "Je n'ai pas réussi à installer Claude Code. Vérifie ta connexion internet puis clique sur Réessayer." }));
            return;
        }
    }
    let c = c.unwrap();
    noter(format!("Claude Code : {}", c.display()));
    *CLAUDE.lock().unwrap() = Some(c.clone());
    // Claude Code travaille mieux avec Git (Git Bash) : installé tout seul s'il manque
    if !git_bash_present() {
        std::thread::spawn(|| {
            noter("installation : Git pour Windows");
            let r = lancer("winget", &["install", "--id", "Git.Git", "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements"], Duration::from_secs(900));
            noter(format!("Git : {}", if r.ok { "installé" } else { "pas installé" }));
        });
    }
    if connecte(&c) {
        pret(&c);
    } else {
        noter("connexion : compte Claude pas encore connecté");
        poser_etat(json!({ "etat": "deconnecte" }));
        crate::montrer_depuis_fil();
    }
}

fn pret(c: &Path) {
    CONNECTE.store(true, Ordering::SeqCst);
    poser_etat(json!({ "etat": "ok" }));
    crate::moteur::demarrer_moteur();
    let c = c.to_path_buf();
    std::thread::spawn(move || plugins(&c));
}

/// Bouton « Se connecter » : `claude auth login` ouvre la page de connexion Claude dans le navigateur par défaut.
pub fn se_connecter() {
    if CONNEXION_EN_COURS.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(c) = claude() else {
        CONNEXION_EN_COURS.store(false, Ordering::SeqCst);
        std::thread::spawn(preparer);
        return;
    };
    std::thread::spawn(move || {
        poser_etat(json!({ "etat": "attente" }));
        let mut cmd = commande(&c);
        cmd.args(["auth", "login", "--claudeai"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut enfant = match cmd.spawn() {
            Ok(e) => e,
            Err(e) => {
                CONNEXION_EN_COURS.store(false, Ordering::SeqCst);
                poser_etat(json!({ "etat": "erreur", "t": format!("Claude Code n'a pas pu démarrer ({})", e) }));
                return;
            }
        };
        *ENTREE_LOGIN.lock().unwrap() = enfant.stdin.take();
        // le lien de connexion (si le navigateur ne s'est pas ouvert, la page propose de le rouvrir)
        let lire = |mut r: Box<dyn Read + Send>| {
            std::thread::spawn(move || {
                let mut tout = String::new();
                let mut buf = [0u8; 4096];
                let re = Regex::new(r"https://\S+").unwrap();
                while let Ok(n) = r.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    tout.push_str(&String::from_utf8_lossy(&buf[..n]));
                    if let Some(m) = re.find(&tout) {
                        let lien = m.as_str().to_string();
                        if lien.len() > 40 {
                            poser_etat(json!({ "etat": "attente", "lien": lien }));
                        }
                    }
                }
                noter(format!("connexion : {}", tout.replace('\n', " ").chars().take(300).collect::<String>()));
            });
        };
        if let Some(o) = enfant.stdout.take() {
            lire(Box::new(o));
        }
        if let Some(e) = enfant.stderr.take() {
            lire(Box::new(e));
        }
        let code = enfant.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
        *ENTREE_LOGIN.lock().unwrap() = None;
        CONNEXION_EN_COURS.store(false, Ordering::SeqCst);
        noter(format!("connexion terminée (code {})", code));
        if connecte(&c) {
            poser_etat(json!({ "etat": "bienvenue" }));
            crate::montrer_depuis_fil();
            pret(&c);
        } else {
            poser_etat(json!({ "etat": "deconnecte", "t": "La connexion n'a pas abouti. Réessaie." }));
        }
    });
}

/// Si le navigateur affiche un code à recopier, la page l'envoie ici.
pub fn code_connexion(code: &str) {
    if let Some(e) = ENTREE_LOGIN.lock().unwrap().as_mut() {
        let _ = e.write_all(format!("{}\n", code.trim()).as_bytes());
        let _ = e.flush();
    }
}

fn copier_dossier(de: &Path, vers: &Path) {
    let _ = std::fs::create_dir_all(vers);
    if let Ok(l) = std::fs::read_dir(de) {
        for e in l.flatten() {
            let p = e.path();
            let cible = vers.join(e.file_name());
            if p.is_dir() {
                copier_dossier(&p, &cible);
            } else {
                let _ = std::fs::copy(&p, &cible);
            }
        }
    }
}

/// Plugins econome et pilote (livrés avec l'app), installés s'ils manquent, mis à jour à chaque nouvelle version.
fn plugins(claude: &Path) {
    let source = ressource("plugins");
    if !source.exists() {
        return;
    }
    let version = env!("CARGO_PKG_VERSION");
    let cible = DONNEES.join("plugins");
    let installes = conf_bool("pluginsInstalles", false);
    let l = Duration::from_secs(180);
    if installes {
        if conf_str("pluginsVersion") == version {
            return;
        }
        // plugins venus d'un autre catalogue (ex. installés à la main) : on n'y touche pas
        let liste = lancer(claude, &["plugin", "list", "--json"], Duration::from_secs(60));
        // liste impossible (Claude Code occupé…) : on ne note rien, nouvel essai au prochain démarrage
        if !liste.ok {
            noter(format!("plugins : liste impossible ({})", liste.err.chars().take(200).collect::<String>()));
            return;
        }
        if !liste.out.contains("@claude-barre") {
            conf_poser("pluginsVersion", json!(version));
            return;
        }
        // copie neuve : les fichiers retirés d'une version à l'autre ne restent pas
        for n in ["econome", "pilote"] {
            let _ = std::fs::remove_dir_all(cible.join(n));
        }
        copier_dossier(&source, &cible);
        let m = lancer(claude, &["plugin", "marketplace", "update", "claude-barre"], l);
        noter(format!("marketplace mise à jour : {}", if m.ok { "ok".into() } else { m.err.chars().take(200).collect::<String>() }));
        let mut tout_ok = m.ok;
        for n in ["econome", "pilote"] {
            // un plugin que l'utilisateur a retiré ne compte pas comme un échec
            if !liste.out.contains(&format!("{}@claude-barre", n)) {
                continue;
            }
            let r = lancer(claude, &["plugin", "update", &format!("{}@claude-barre", n)], l);
            noter(format!("plugin {} : {}", n, if r.ok { "mis à jour".into() } else { format!("échec {}", r.err.chars().take(200).collect::<String>()) }));
            tout_ok &= r.ok;
        }
        // un échec (réseau coupé, Claude Code occupé…) : nouvel essai au prochain démarrage de Hey Claude
        if tout_ok {
            conf_poser("pluginsVersion", json!(version));
        }
        return;
    }
    let liste = lancer(claude, &["plugin", "list", "--json"], Duration::from_secs(60));
    if !liste.ok {
        noter(format!("plugins : liste impossible ({})", liste.err.chars().take(200).collect::<String>()));
        return;
    }
    let deja: Vec<String> = serde_json::from_str::<Value>(&liste.out)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|p| p["id"].as_str().map(|s| s.split('@').next().unwrap_or("").to_string()))
        .collect();
    let manquants: Vec<&str> = ["econome", "pilote"].into_iter().filter(|n| !deja.iter().any(|d| d == n)).collect();
    if !manquants.is_empty() {
        copier_dossier(&source, &cible);
        let cible_s = cible.to_string_lossy().to_string();
        let m = lancer(claude, &["plugin", "marketplace", "add", &cible_s], l);
        noter(format!("marketplace : {}", if m.ok { "ok".into() } else { m.err.chars().take(300).collect::<String>() }));
        for n in manquants {
            let r = lancer(claude, &["plugin", "install", &format!("{}@claude-barre", n)], l);
            noter(format!("plugin {} : {}", n, if r.ok { "installé".into() } else { r.err.chars().take(300).collect::<String>() }));
        }
    }
    conf_poser("pluginsInstalles", json!(true));
    conf_poser("pluginsVersion", json!(version));
}

/// une demande arrive alors que le compte n'est pas connecté : la carte de connexion se remontre
pub fn rappeler() {
    crate::emettre("connexion", etat_connexion());
}
