// Pendant que Mini se sert du PC, la page suit en direct : l'image qu'elle regarde et le geste qu'elle fait.
// Le pilote réécrit à chaque tour ~/.claude/pilote/faire-<port>.jpg, et son geste du moment dans overlay.txt (ligne BULLE).
use crate::envoyer;
use crate::outils::*;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime};

/// l'outil suivi en ce moment (vide : personne)
static SUIVI: LazyLock<Mutex<String>> = LazyLock::new(|| Mutex::new(String::new()));
static N: AtomicU64 = AtomicU64::new(0);

pub fn suivre(id: &str) {
    {
        let mut s = SUIVI.lock().unwrap();
        if id.is_empty() || *s == id {
            return;
        }
        *s = id.to_string();
    }
    let n = N.fetch_add(1, SeqCst) + 1;
    std::thread::spawn(move || regarder(n));
}
/// `id` vide : quoi qu'elle fasse, c'est fini
pub fn finir(id: &str) {
    let mut s = SUIVI.lock().unwrap();
    if s.is_empty() || (!id.is_empty() && *s != id) {
        return;
    }
    s.clear();
    N.fetch_add(1, SeqCst);
}

fn regarder(n: u64) {
    let dossier = accueil().join(".claude").join("pilote");
    let (depart, debut) = (SystemTime::now(), maintenant_ms());
    let (mut vue, mut geste, mut telephone) = (depart, String::new(), 0u64);
    loop {
        let fini = N.load(SeqCst) != n;
        if let Some((quand, f)) = derniere_vue(&dossier) {
            if quand > vue {
                if let Some(o) = entiere(&f) {
                    vue = quand;
                    // le téléphone n'en reçoit qu'une toutes les 8 s : il est souvent en 4G
                    let direct = maintenant_ms().saturating_sub(telephone) < 8000;
                    if !direct {
                        telephone = maintenant_ms();
                    }
                    montrer(&o, direct);
                }
            }
        }
        if let Some(g) = dernier_geste(&dossier, debut) {
            if g != geste {
                envoyer(json!({ "k": "geste", "t": g }));
                geste = g;
            }
        }
        if fini {
            return;
        }
        std::thread::sleep(Duration::from_millis(130));
    }
}
fn derniere_vue(d: &Path) -> Option<(SystemTime, PathBuf)> {
    std::fs::read_dir(d)
        .ok()?
        .flatten()
        .filter(|f| f.file_name().to_str().is_some_and(|x| x.starts_with("faire-") && x.ends_with(".jpg")))
        .filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path())))
        .max_by_key(|x| x.0)
}
/// une image encore en cours d'écriture attend le passage suivant
fn entiere(f: &Path) -> Option<Vec<u8>> {
    let o = std::fs::read(f).ok()?;
    (o.starts_with(&[0xFF, 0xD8]) && o.ends_with(&[0xFF, 0xD9])).then_some(o)
}
fn montrer(o: &[u8], direct: bool) {
    let Ok(img) = image::load_from_memory(o) else { return };
    let d = DONNEES.join("captures");
    let _ = std::fs::create_dir_all(&d);
    let f = d.join(format!("{}-mini.jpg", maintenant_ms()));
    if std::fs::write(&f, o).is_ok() {
        envoyer(json!({ "k": "image", "src": vignette(&img), "fichier": f.to_string_lossy(), "direct": direct }));
    }
}
fn dernier_geste(d: &Path, debut: u64) -> Option<String> {
    lire_geste(&std::fs::read_to_string(d.join("overlay.txt")).ok()?, debut)
}
fn lire_geste(t: &str, debut: u64) -> Option<String> {
    if !t.trim_end().ends_with("FIN") {
        return None;
    }
    let (quand, dit) = t.lines().rev().find_map(|l| l.strip_prefix("BULLE "))?.split_once(' ')?;
    let dit = dit.trim();
    (quand.parse::<u64>().ok()? >= debut.saturating_sub(1500) && !dit.is_empty()).then(|| dit.to_string())
}

#[cfg(test)]
mod essais {
    use super::*;
    #[test]
    fn geste_du_moment() {
        assert_eq!(lire_geste("CADRE 1\nBULLE 5000 Je clique sur « 7 »\nFIN\n", 5000).as_deref(), Some("Je clique sur « 7 »"));
        assert_eq!(lire_geste("BULLE 5000 Je clique\n", 5000), None); // écriture en cours
        assert_eq!(lire_geste("BULLE 100 Vieux\nFIN", 5000), None);
        assert_eq!(lire_geste("BULLE 0 \nFIN", 0), None);
    }
}
