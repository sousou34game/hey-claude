// Pendant que Mini se sert du PC, la page suit en direct : l'image qu'elle regarde et le geste qu'elle fait.
// Le pilote de chaque conversation écrit ses propres fichiers dans ~/.claude/pilote : faire-c<fenêtre>.jpg (ce qu'elle
// voit) et geste-c<fenêtre>.txt (« <heure> <ce qu'elle fait> », réécrit à chaque geste : c'est aussi son signe de vie).
use crate::moteur::dire;
use crate::outils::*;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime};

/// les outils suivis en ce moment : (conversation, outil)
static SUIVIS: LazyLock<Mutex<Vec<(u64, String)>>> = LazyLock::new(|| Mutex::new(vec![]));

fn dossier() -> PathBuf {
    accueil().join(".claude").join("pilote")
}
fn date(f: &Path) -> Option<SystemTime> {
    std::fs::metadata(f).ok()?.modified().ok()
}
/// le dernier signe de vie de Mini dans cette conversation
pub fn battement(conv: u64) -> u64 {
    date(&dossier().join(format!("geste-c{}.txt", conv))).and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// `tout` : ses gestes un par un ; sinon seulement ce que la page ne sait pas déjà (elle attend la souris)
pub fn suivre(conv: u64, id: &str, tout: bool) {
    let quoi = (conv, id.to_string());
    {
        let mut s = SUIVIS.lock().unwrap();
        if id.is_empty() || s.contains(&quoi) {
            return;
        }
        s.push(quoi.clone());
    }
    std::thread::spawn(move || regarder(quoi, tout));
}
/// `id` vide : quoi qu'elle fasse dans cette conversation, c'est fini
pub fn finir(conv: u64, id: &str) {
    SUIVIS.lock().unwrap().retain(|s| s.0 != conv || (!id.is_empty() && s.1 != id));
}

fn regarder(quoi: (u64, String), tout: bool) {
    let (conv, id) = (quoi.0, quoi.1.clone());
    let (image, gestes) = (dossier().join(format!("faire-c{}.jpg", conv)), dossier().join(format!("geste-c{}.txt", conv)));
    let debut = maintenant_ms();
    let (mut vue, mut geste, mut telephone) = (SystemTime::now(), String::new(), 0u64);
    loop {
        let fini = !SUIVIS.lock().unwrap().contains(&quoi);
        if let Some(quand) = date(&image).filter(|q| *q > vue) {
            if let Some(o) = entiere(&image) {
                vue = quand;
                // le téléphone n'en reçoit qu'une toutes les 8 s : il est souvent en 4G
                let direct = maintenant_ms().saturating_sub(telephone) < 8000;
                if !direct {
                    telephone = maintenant_ms();
                }
                montrer(conv, &id, &o, direct);
            }
        }
        if let Some(g) = std::fs::read_to_string(&gestes).ok().and_then(|t| lire_geste(&t, debut)) {
            if g != geste && (tout || g.contains("attends la souris")) {
                dire(conv, json!({ "k": "geste", "t": g, "id": id }));
            }
            geste = g;
        }
        if fini {
            return;
        }
        std::thread::sleep(Duration::from_millis(110));
    }
}
/// une image encore en cours d'écriture attend le passage suivant
fn entiere(f: &Path) -> Option<Vec<u8>> {
    let o = std::fs::read(f).ok()?;
    (o.starts_with(&[0xFF, 0xD8]) && o.ends_with(&[0xFF, 0xD9])).then_some(o)
}
fn montrer(conv: u64, id: &str, o: &[u8], direct: bool) {
    let Ok(img) = image::load_from_memory(o) else { return };
    let d = DONNEES.join("captures");
    let _ = std::fs::create_dir_all(&d);
    let f = d.join(format!("{}-mini{}.jpg", maintenant_ms(), conv));
    if std::fs::write(&f, o).is_ok() {
        dire(conv, json!({ "k": "image", "src": vignette(&img), "fichier": f.to_string_lossy(), "direct": direct, "id": id }));
    }
}
fn lire_geste(t: &str, debut: u64) -> Option<String> {
    let (quand, dit) = t.strip_suffix('\n')?.split_once(' ')?;
    let dit = dit.trim();
    (quand.parse::<u64>().ok()? >= debut.saturating_sub(1500) && !dit.is_empty()).then(|| dit.to_string())
}

#[cfg(test)]
mod essais {
    use super::*;
    #[test]
    fn geste_du_moment() {
        assert_eq!(lire_geste("5000 Je clique sur « 7 »\n", 5000).as_deref(), Some("Je clique sur « 7 »"));
        assert_eq!(lire_geste("5000 Je clique", 5000), None); // écriture en cours
        assert_eq!(lire_geste("100 Vieux\n", 5000), None);
        assert_eq!(lire_geste("0 \n", 0), None);
    }
}
