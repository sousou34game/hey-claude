// « Hey Claude » : un petit programme Windows écoute ces deux mots (reconnaissance vocale locale, rien ne sort du PC)
// et ouvre la barre à la voix. Éteint par défaut. Il se tait pendant que la barre écoute elle-même.
use crate::outils::*;
use std::io::{BufRead, BufReader};
use std::process::Stdio;
use std::sync::atomic::Ordering::SeqCst;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

static PID: LazyLock<Mutex<Option<u32>>> = LazyLock::new(|| Mutex::new(None));

/// la reconnaissance vocale française de Windows est installée
pub fn possible() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\Microsoft\\Speech\\Recognizers\\Tokens\\MS-1036-80-DESK").is_ok()
}
pub fn regler() {
    std::thread::spawn(|| {
        let voulu = conf_bool("appel", false) && !crate::fenetres::ECOUTE.load(SeqCst) && possible();
        let mut p = PID.lock().unwrap();
        match (*p, voulu) {
            (Some(pid), false) => {
                *p = None;
                tuer_arbre(pid);
            }
            (None, true) => match lancer_ecoute() {
                Ok(pid) => *p = Some(pid),
                Err(e) => noter(format!("appel : {}", e)),
            },
            _ => {}
        }
    });
}
pub fn arreter() {
    if let Some(p) = PID.lock().unwrap().take() {
        tuer_arbre(p);
    }
}
fn lancer_ecoute() -> Result<u32, String> {
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
    let exe = compiler_cs(&ressource("appel.cs"), "outils", "appel", &[&format!("{}\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF\\System.Speech.dll", windir)], true)?;
    let mut e = commande(exe).arg(std::process::id().to_string()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| e.to_string())?;
    let (pid, sortie) = (e.id(), e.stdout.take().unwrap());
    std::thread::spawn(move || {
        for l in BufReader::new(sortie).lines().map_while(Result::ok) {
            noter(format!("appel : {}", l));
            if let Some(son) = l.strip_prefix("APPEL") {
                crate::appeler(son.trim().to_string());
            }
        }
        let _ = e.wait();
        // arrêté sans qu'on l'ait demandé (micro changé, veille…) : il repart
        let mut p = PID.lock().unwrap();
        if *p == Some(pid) {
            *p = None;
            drop(p);
            std::thread::sleep(Duration::from_secs(10));
            regler();
        }
    });
    Ok(pid)
}
