// Mises à jour : nouvelle release GitHub → téléchargée en silence, installée toute seule quand Hey Claude ne sert pas.
use crate::outils::*;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

const DEPOT: &str = "sousou34game/hey-claude";
pub static PRETE: LazyLock<Mutex<Option<(String, PathBuf)>>> = LazyLock::new(|| Mutex::new(None));

fn plus_recente(a: &str, b: &str) -> bool {
    let p = |s: &str| s.split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (x, y) = (p(a), p(b));
    for i in 0..3 {
        let (u, v) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0));
        if u != v {
            return u > v;
        }
    }
    false
}

/// Dernière version publiée : (version, nom de l'installeur, adresse, taille). None : rien à installer pour l'instant.
/// L'API de GitHub refuse après 60 demandes par heure et par adresse (PC derrière une connexion partagée) :
/// dans ce cas on lit la page publique des versions, qui n'a pas cette limite.
fn derniere(c: &reqwest::blocking::Client, api: &str) -> Result<Option<(String, String, String, u64)>, String> {
    let refus = match c.get(api).header("Accept", "application/vnd.github+json").send() {
        Ok(r) if r.status().is_success() => {
            let j: Value = r.json().map_err(|e| e.to_string())?;
            let v = j["tag_name"].as_str().unwrap_or("").trim_start_matches('v').to_string();
            let assets = j["assets"].as_array().cloned().unwrap_or_default();
            let a = assets.iter().find(|a| a["name"].as_str().map(|n| n.to_lowercase().ends_with(".exe")).unwrap_or(false));
            return Ok(a.map(|a| {
                (v, a["name"].as_str().unwrap_or("hey-claude-setup.exe").to_string(), a["browser_download_url"].as_str().unwrap_or("").to_string(), a["size"].as_u64().unwrap_or(0))
            }));
        }
        Ok(r) => r.status().to_string(),
        Err(e) => e.to_string(),
    };
    let r = c.get(format!("https://github.com/{}/releases/latest", DEPOT)).send().map_err(|e| format!("API {} ; page {}", refus, e))?;
    let tag = r.url().path().rsplit('/').next().unwrap_or("").to_string();
    let v = tag.trim_start_matches('v').to_string();
    if !r.status().is_success() || !v.starts_with(|x: char| x.is_ascii_digit()) {
        return Err(format!("API {} ; page {}", refus, r.status()));
    }
    let nom = format!("Hey.Claude_{}_x64-setup.exe", v);
    let url = format!("https://github.com/{}/releases/download/{}/{}", DEPOT, tag, nom);
    let h = c.head(&url).send().map_err(|e| e.to_string())?;
    let taille = h.headers().get("content-length").and_then(|x| x.to_str().ok()).and_then(|x| x.parse::<u64>().ok()).unwrap_or(0);
    if !h.status().is_success() || taille == 0 {
        return Err(format!("API {} ; installeur {}", refus, h.status()));
    }
    Ok(Some((v, nom, url, taille)))
}

pub fn verifier() {
    if cfg!(debug_assertions) || std::env::var_os("HEY_CLAUDE_DONNEES").is_some() || PRETE.lock().unwrap().is_some() {
        return;
    }
    let r = (|| -> Result<(), String> {
        let c = reqwest::blocking::Client::builder().timeout(Duration::from_secs(600)).user_agent("hey-claude").build().map_err(|e| e.to_string())?;
        let Some((v, nom, url, taille)) = derniere(&c, &format!("https://api.github.com/repos/{}/releases/latest", DEPOT))? else { return Ok(()) };
        if !plus_recente(&v, env!("CARGO_PKG_VERSION")) {
            return Ok(());
        }
        let dest = std::env::temp_dir().join(&nom);
        if std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0) != taille {
            let octets = c.get(&url).send().map_err(|e| e.to_string())?.bytes().map_err(|e| e.to_string())?;
            if octets.len() as u64 != taille {
                return Err("téléchargement incomplet".into());
            }
            let part = dest.with_extension("part");
            std::fs::write(&part, &octets).map_err(|e| e.to_string())?;
            std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
        }
        noter(format!("mise à jour prête : {}", v));
        *PRETE.lock().unwrap() = Some((v.clone(), dest));
        crate::construire_menu();
        crate::notifier(&format!("Hey Claude {} est prête", v), "Elle s'installera toute seule dès que Hey Claude sera libre (ou via l'icône près de l'horloge).");
        Ok(())
    })();
    if let Err(e) = r {
        noter(format!("mise à jour : {}", e));
    }
}

/// installée toute seule dès que Hey Claude ne sert pas (personne n'a à cliquer, surtout sur Shadow)
pub fn si_libre() {
    if PRETE.lock().unwrap().is_none() || crate::VISIBLE.load(Ordering::SeqCst) {
        return;
    }
    let (occupe, derniere) = crate::moteur::etat_libre();
    if occupe || crate::ia::occupe() || maintenant_ms().saturating_sub(derniere) < 90_000 {
        return;
    }
    noter("mise à jour automatique (Hey Claude libre)");
    installer();
}

pub fn installer() {
    let Some((v, exe)) = PRETE.lock().unwrap().clone() else { return };
    noter(format!("installation de la mise à jour {}", v));
    // installeur silencieux : il relance Hey Claude une fois installé (voir hooks.nsh)
    let mut c = std::process::Command::new(&exe);
    use std::os::windows::process::CommandExt;
    c.creation_flags(DETACHE);
    c.arg("/S");
    if c.spawn().is_ok() {
        std::thread::sleep(Duration::from_millis(300));
        crate::quitter_app();
    }
}

pub fn verifier_puis_installer() {
    std::thread::spawn(|| {
        verifier();
        si_libre();
    });
}

pub fn demarrer() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(30));
        let mut n = 0u32;
        loop {
            if n % 30 == 0 {
                verifier();
            }
            si_libre();
            n += 1;
            std::thread::sleep(Duration::from_secs(60));
        }
    });
}

#[cfg(test)]
mod tests_maj {
    use super::*;
    /// API qui refuse (ici une adresse inexistante) : la page publique donne la même version, le même fichier, la même taille.
    #[test]
    #[ignore = "demande internet"]
    fn secours_identique() {
        let c = reqwest::blocking::Client::builder().timeout(Duration::from_secs(60)).user_agent("hey-claude").build().unwrap();
        let api = derniere(&c, &format!("https://api.github.com/repos/{}/releases/latest", DEPOT)).unwrap().unwrap();
        let page = derniere(&c, "https://api.github.com/repos/sousou34game/inexistant/releases/latest").unwrap().unwrap();
        println!("{:?}", page);
        assert_eq!(api, page);
    }
}
