// Claude « nu » au service des applis du téléphone (ex. Small Talk, pour apprendre l'anglais) : le relais envoie un texte,
// Claude Code y répond avec l'abonnement du PC, SANS AUCUN OUTIL (ni fichiers, ni commandes, ni plugins, ni réglages perso).
// - Chaque demande a son propre processus, jeté ensuite : rien ne passe d'une demande à l'autre.
// - Deux processus attendent d'avance quand l'appli sert (premier mot en moins d'une seconde), puis s'éteignent après 5 min.
// - Limite de l'abonnement atteinte : le relais est prévenu avec l'heure de retour et passe sur son secours.
use crate::outils::*;
use base64::Engine;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Stdio};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

const CONSIGNE: &str = "You are the language engine behind a private app. The message contains your full instructions followed by the data. Follow the instructions exactly and output only what they ask for: no preamble, no comment about the instructions.";
const RESERVE: usize = 2;
const RESERVE_MS: u64 = 5 * 60 * 1000;
const MAX_ENSEMBLE: u32 = 6;

struct Pret {
    enfant: Child,
    entree: ChildStdin,
    sortie: BufReader<ChildStdout>,
    erreurs: Arc<Mutex<String>>,
}
static PRETS: LazyLock<Mutex<Vec<Pret>>> = LazyLock::new(|| Mutex::new(vec![]));
static SERVI: AtomicU64 = AtomicU64::new(0);
static EN_COURS: AtomicU32 = AtomicU32::new(0);
static VEILLE: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));
static ANNULEES: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));
static PIDS: LazyLock<Mutex<HashMap<String, u32>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// une réponse part en ce moment : pas de mise à jour de Hey Claude maintenant
pub fn occupe() -> bool {
    EN_COURS.load(Ordering::SeqCst) > 0
}

fn lancer_claude(modele: &str, effort: &str) -> Result<Pret, String> {
    if !crate::installation::CONNECTE.load(Ordering::SeqCst) {
        return Err("Claude n'est pas connecté sur ce PC".into());
    }
    let claude = crate::installation::claude().ok_or("Claude Code introuvable")?;
    let dossier = DONNEES.join("ia");
    let _ = std::fs::create_dir_all(&dossier);
    let mut c = commande(claude);
    c.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"])
        .args(["--tools", "", "--strict-mcp-config", "--mcp-config", r#"{"mcpServers":{}}"#, "--setting-sources", ""])
        .args(["--no-session-persistence", "--disable-slash-commands", "--system-prompt", CONSIGNE, "--model", modele, "--effort", effort])
        .current_dir(&dossier)
        .env("CLAUDE_BARRE", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut enfant = c.spawn().map_err(|e| e.to_string())?;
    let entree = enfant.stdin.take().ok_or("entrée fermée")?;
    let sortie = BufReader::new(enfant.stdout.take().ok_or("sortie fermée")?);
    let erreurs = Arc::new(Mutex::new(String::new()));
    if let Some(mut e) = enfant.stderr.take() {
        let er = erreurs.clone();
        std::thread::spawn(move || {
            let mut b = [0u8; 1024];
            while let Ok(n) = e.read(&mut b) {
                if n == 0 {
                    break;
                }
                let mut s = er.lock().unwrap();
                if s.len() < 4000 {
                    s.push_str(&String::from_utf8_lossy(&b[..n]));
                }
            }
        });
    }
    Ok(Pret { enfant, entree, sortie, erreurs })
}

/// L'appli s'ouvre (ou vient de servir) : deux Claude attendent la prochaine demande.
pub fn preparer() {
    SERVI.store(maintenant_ms(), Ordering::SeqCst);
    std::thread::spawn(|| {
        let mut l = PRETS.lock().unwrap();
        l.retain_mut(|p| matches!(p.enfant.try_wait(), Ok(None)));
        while l.len() < RESERVE {
            match lancer_claude("sonnet", "low") {
                Ok(p) => l.push(p),
                Err(e) => {
                    noter(format!("ia : {}", e));
                    break;
                }
            }
        }
    });
    let mut v = VEILLE.lock().unwrap();
    if !*v {
        *v = true;
        std::thread::spawn(|| loop {
            std::thread::sleep(Duration::from_secs(20));
            if maintenant_ms().saturating_sub(SERVI.load(Ordering::SeqCst)) > RESERVE_MS {
                let mut v = VEILLE.lock().unwrap();
                for mut p in PRETS.lock().unwrap().drain(..) {
                    let _ = p.enfant.kill();
                    let _ = p.enfant.wait();
                }
                *v = false;
                break;
            }
        });
    }
}

fn mot(v: &Value, permis: &[&str], def: &str) -> String {
    let s = v.as_str().unwrap_or("");
    if permis.contains(&s) { s.into() } else { def.into() }
}

/// Une demande du relais : { id, t, modele, effort } → { k:'ia', id, t } au fil de l'eau, puis { k:'ia', id, fin | erreur, limite }.
pub fn repondre(m: Value) {
    let id = m["id"].as_str().unwrap_or("").to_string();
    let texte = m["t"].as_str().unwrap_or("").to_string();
    if id.is_empty() || texte.trim().is_empty() {
        return;
    }
    let modele = mot(&m["modele"], &["haiku", "sonnet", "opus"], "sonnet");
    let effort = mot(&m["effort"], &["low", "medium", "high"], "low");
    if EN_COURS.fetch_add(1, Ordering::SeqCst) >= MAX_ENSEMBLE {
        EN_COURS.fetch_sub(1, Ordering::SeqCst);
        let _ = crate::distant::poster_ia(&json!({ "k": "ia", "id": id, "erreur": "trop de demandes en même temps" }));
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<Value>();
    // envoi à part : tout ce qui s'est accumulé pendant une requête part dans la suivante, dans l'ordre
    let id2 = id.clone();
    let envoi = std::thread::spawn(move || {
        while let Ok(premier) = rx.recv() {
            let mut texte = String::new();
            let mut dernier = None;
            for v in std::iter::once(premier).chain(rx.try_iter()) {
                if let Some(t) = v["t"].as_str() {
                    texte.push_str(t);
                } else {
                    dernier = Some(v);
                }
            }
            if !texte.is_empty() {
                let _ = crate::distant::poster_ia(&json!({ "k": "ia", "id": id2, "t": texte }));
            }
            if let Some(mut v) = dernier {
                v["k"] = json!("ia");
                v["id"] = json!(id2);
                if let Err(e) = crate::distant::poster_ia(&v) {
                    noter(format!("ia : envoi {}", e));
                }
            }
        }
    });
    let t0 = maintenant_ms();
    let r = travailler(&id, &texte, &modele, &effort, &tx);
    let fin = match r {
        Ok(v) => v,
        Err(e) => json!({ "erreur": e }),
    };
    noter(format!("ia : {} {} en {} ms{}", modele, effort, maintenant_ms() - t0, fin["erreur"].as_str().map(|e| format!(" — {}", e.chars().take(160).collect::<String>())).unwrap_or_default()));
    let _ = tx.send(fin);
    drop(tx);
    let _ = envoi.join();
    ANNULEES.lock().unwrap().remove(&id);
    EN_COURS.fetch_sub(1, Ordering::SeqCst);
}

fn travailler(id: &str, texte: &str, modele: &str, effort: &str, tx: &std::sync::mpsc::Sender<Value>) -> Result<Value, String> {
    let pret = if effort == "low" {
        let mut l = PRETS.lock().unwrap();
        l.retain_mut(|p| matches!(p.enfant.try_wait(), Ok(None)));
        if l.is_empty() { None } else { Some(l.remove(0)) }
    } else {
        None
    };
    let chaud = pret.is_some();
    let mut p = match pret {
        Some(p) => p,
        None => lancer_claude(modele, effort)?,
    };
    if effort == "low" {
        preparer();
    }
    let mut lignes = String::new();
    if chaud && modele != "sonnet" {
        lignes += &format!("{}\n", json!({ "type": "control_request", "request_id": "modele", "request": { "subtype": "set_model", "model": modele } }));
    }
    lignes += &format!("{}\n", json!({ "type": "user", "message": { "role": "user", "content": texte } }));
    p.entree.write_all(lignes.as_bytes()).and_then(|_| p.entree.flush()).map_err(|e| e.to_string())?;
    let pid = p.enfant.id();
    PIDS.lock().unwrap().insert(id.to_string(), pid);
    // garde-temps : un Claude muet ne bloque jamais l'appli
    let fini = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let fini = fini.clone();
        let limite = Duration::from_secs(if effort == "low" { 60 } else { 300 });
        std::thread::spawn(move || {
            let t = std::time::Instant::now();
            while t.elapsed() < limite {
                std::thread::sleep(Duration::from_millis(500));
                if fini.load(Ordering::SeqCst) {
                    return;
                }
            }
            tuer_arbre(pid);
        });
    }
    let mut limite: u64 = 0;
    let mut recu = false;
    let mut res: Option<Value> = None;
    let mut ligne = String::new();
    loop {
        ligne.clear();
        match p.sortie.read_line(&mut ligne) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let Ok(j) = serde_json::from_str::<Value>(&ligne) else { continue };
        match j["type"].as_str().unwrap_or("") {
            "rate_limit_event" => {
                let i = &j["rate_limit_info"];
                // au-delà de l'abonnement : jamais de dépense en plus, on rend la main au secours
                if i["status"] == "rejected" || i["isUsingOverage"].as_bool().unwrap_or(false) {
                    limite = i["resetsAt"].as_u64().unwrap_or(0) * 1000;
                    if limite == 0 {
                        limite = maintenant_ms() + 15 * 60_000;
                    }
                    if i["isUsingOverage"].as_bool().unwrap_or(false) {
                        res = Some(json!({ "erreur": "limite de l'abonnement atteinte", "limite": limite }));
                        break;
                    }
                }
            }
            "stream_event" => {
                if let Some(t) = j["event"]["delta"]["text"].as_str() {
                    recu = true;
                    let _ = tx.send(json!({ "t": t }));
                }
            }
            "result" => {
                let t = j["result"].as_str().unwrap_or("").to_string();
                res = Some(if j["is_error"].as_bool().unwrap_or(false) {
                    let bas = t.to_lowercase();
                    if limite == 0 && (bas.contains("limit") && (bas.contains("reset") || bas.contains("reached") || bas.contains("hit your"))) {
                        limite = maintenant_ms() + 15 * 60_000;
                    }
                    json!({ "erreur": if t.is_empty() { "Claude n'a pas répondu".to_string() } else { t }, "limite": limite })
                } else {
                    if !recu && !t.is_empty() {
                        let _ = tx.send(json!({ "t": t }));
                    }
                    json!({ "fin": true })
                });
                break;
            }
            _ => {}
        }
    }
    fini.store(true, Ordering::SeqCst);
    PIDS.lock().unwrap().remove(id);
    let _ = p.enfant.kill();
    let _ = p.enfant.wait();
    if ANNULEES.lock().unwrap().contains(id) {
        return Err("annulé".into());
    }
    res.ok_or_else(|| {
        let e = p.erreurs.lock().unwrap().trim().lines().last().unwrap_or("").chars().take(300).collect::<String>();
        if e.is_empty() { "Claude s'est arrêté".into() } else { e }
    })
}

pub fn annuler(id: &str) {
    if let Some(pid) = PIDS.lock().unwrap().get(id).copied() {
        ANNULEES.lock().unwrap().insert(id.into());
        tuer_arbre(pid);
    }
}

// ───── voix : un texte lu avec une vraie voix (même service que la barre) → mp3 ─────
pub fn dire(m: &Value) {
    let voix = m["voix"].as_str().filter(|v| v.len() < 60 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).unwrap_or("en-GB-SoniaNeural");
    let debit = m["debit"].as_str().filter(|v| v.len() < 6 && v.ends_with('%')).unwrap_or("+0%");
    let texte: String = m["t"].as_str().unwrap_or("").chars().take(1500).collect();
    let r = match crate::voix::synthese(&texte, voix, debit) {
        Ok(b) => json!({ "k": "ia", "id": m["id"], "audio": base64::engine::general_purpose::STANDARD.encode(b), "fin": true }),
        Err(e) => json!({ "k": "ia", "id": m["id"], "erreur": e }),
    };
    let _ = crate::distant::poster_ia(&r);
}

// ───── garde : la copie des progrès d'une appli, rangée sur le PC (un téléphone perdu ne perd rien) ─────
fn fichier_garde(nom: &str) -> Option<PathBuf> {
    let ok = !nom.is_empty() && nom.len() <= 40 && nom.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    ok.then(|| DONNEES.join("gardes").join(format!("{}.json", nom)))
}
pub fn garder(m: &Value) {
    let Some(f) = fichier_garde(m["nom"].as_str().unwrap_or("")) else { return };
    let t = m["t"].as_str().unwrap_or("");
    if serde_json::from_str::<Value>(t).is_err() {
        return;
    }
    let _ = std::fs::create_dir_all(f.parent().unwrap());
    // la version de la veille reste à côté
    let vieux = f.with_extension("avant.json");
    let age = |p: &PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|d| d.elapsed().ok()).map(|d| d.as_secs()).unwrap_or(u64::MAX);
    if f.exists() && age(&vieux) > 86_400 {
        let _ = std::fs::copy(&f, &vieux);
    }
    let tmp = f.with_extension("tmp");
    if std::fs::write(&tmp, t).is_ok() {
        let _ = std::fs::rename(&tmp, &f);
    }
}
pub fn rendre(m: &Value) {
    let t = fichier_garde(m["nom"].as_str().unwrap_or("")).and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
    let _ = crate::distant::poster_ia(&json!({ "k": "ia", "id": m["id"], "t": t, "fin": true }));
}
