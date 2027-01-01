// Les essais en vidéo : quand Claude teste un jeu, un site, un mod ou une appli, on voit ce qui se passe, en direct
// puis en film dans sa réponse. Ce qu'il lance se filme tout seul ; le reste, il le nomme : « [[filme: titre]] ».
// Les moments où rien ne bouge sont coupés. Tout reste sur ce PC (films/ dans les données).
mod bureau;
mod capture;
mod encodeur;
mod page;

use crate::moteur::dire;
use crate::outils::*;
use capture::{fenetres, programme, Marque, Ouverte, Prise};
use encodeur::{ecart, preparer_fil, Bobine, Vue};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, Condvar, LazyLock, Mutex};
use std::time::{Duration, Instant};

const A_LA_FOIS: usize = 3;
const TENUE_MS: u64 = 1200; // une image immobile reste ce temps-là, puis le film saute à la suite
const CALME_MS: u64 = 6000; // immobile depuis : l'écran du direct montre autre chose
const LONGUEUR_MAX_MS: u64 = 5 * 60_000;
/// une fenêtre laissée ouverte n'est pas filmée toute la journée
const SUITES_MAX: u32 = 3;
const POIDS_MAX: u64 = 1_500 << 20;

pub fn dossier() -> PathBuf {
    DONNEES.join("films")
}
fn permis() -> bool {
    conf_bool("filmer", true)
}

// ───────── ce que chaque conversation a le droit de filmer ─────────
#[derive(Default)]
struct Suivi {
    conv: u64,
    marque: Option<Marque>,
    actif: bool,
    libre: bool,                                  // sa réponse est finie : l'utilisateur peut prendre la main sur ce qui est ouvert
    neuf: bool,                                   // une demande commence : ce qui est déjà ouvert appartient à l'utilisateur
    vieilles: HashSet<isize>,
    connus: HashMap<u32, Option<(String, String)>>, // programmes déjà regardés
    apercues: HashSet<isize>,                     // vues au passage d'avant : une fenêtre qui ne fait que passer ne compte pas
    voulu: Option<String>,
    avant: HashSet<isize>, // tout ce qui était ouvert quand la demande a commencé : rien de cela ne change de bureau
    ici: bool,             // « ouvre-moi… » : ce qui s'ouvre reste devant l'utilisateur
    amenes: HashSet<u32>,  // les programmes ouverts pour lui, ou qu'il a fait venir
}
static SUIVIS: LazyLock<Mutex<Vec<Suivi>>> = LazyLock::new(|| Mutex::new(vec![]));
fn suivi<R>(conv: u64, f: impl FnOnce(&mut Suivi) -> R) -> R {
    let mut l = SUIVIS.lock().unwrap();
    let i = l.iter().position(|s| s.conv == conv).unwrap_or_else(|| {
        l.push(Suivi { conv, ..Default::default() });
        l.len() - 1
    });
    f(&mut l[i])
}

#[derive(Clone, PartialEq)]
enum Quoi {
    Fenetre(isize),
    Navigateur(u32),
    Ecran,
}
struct Tournage {
    conv: u64,
    quoi: Quoi,
    coupez: Arc<AtomicBool>,
    film: Arc<AtomicU64>, // celui qui se tourne en ce moment
}
static TOURNAGES: LazyLock<Mutex<Vec<Tournage>>> = LazyLock::new(|| Mutex::new(vec![]));

/// au démarrage de l'appli
pub fn preparer() {
    let _ = std::fs::create_dir_all(dossier());
    let _ = std::fs::write(DONNEES.join("regarder.cjs"), include_str!("regarder.cjs"));
    std::thread::spawn(nettoyer);
    bureau::guetter();
    let mut tour = 0u32;
    std::thread::spawn(move || loop {
        let l: Vec<u64> = SUIVIS.lock().unwrap().iter().filter(|s| s.actif).map(|s| s.conv).collect();
        if permis() {
            l.iter().for_each(|c| guetter(*c));
        }
        tour += 1;
        if tour % 16 == 0 {
            bureau::fermer_si_vide();
        }
        std::thread::sleep(Duration::from_millis(if l.is_empty() { 700 } else { 250 }));
    });
}
/// avant de lancer Claude : ses navigateurs d'essai accepteront d'être regardés, et il sait où sont ses films
pub fn preter(c: &mut std::process::Command) {
    c.env("HEY_CLAUDE_FILMS", dossier());
    let re = regex::Regex::new(r#"\s*--require "[^"]*regarder\.cjs""#).unwrap();
    let avant = re.replace_all(&std::env::var("NODE_OPTIONS").unwrap_or_default(), "").trim().to_string();
    let f = DONNEES.join("regarder.cjs");
    if permis() && f.exists() {
        c.env("NODE_OPTIONS", format!("{} --require \"{}\"", avant, f.to_string_lossy().replace('\\', "/")).trim());
    } else if !avant.is_empty() {
        c.env("NODE_OPTIONS", avant);
    } else {
        c.env_remove("NODE_OPTIONS");
    }
}
/// un Claude vient de démarrer : tout ce qu'il lancera portera sa marque
pub fn naissance(conv: u64, processus: *mut std::ffi::c_void) {
    let m = Marque::poser(processus);
    if m.is_none() {
        noter("films : le Claude lancé n'a pas pu être suivi");
    }
    suivi(conv, |s| {
        s.marque = m;
        s.connus.clear();
        s.vieilles.clear();
        s.amenes.clear();
    });
}
pub fn demande(conv: u64) {
    suivi(conv, |s| {
        s.actif = true;
        s.libre = false;
        s.neuf = true;
        s.voulu = None;
        s.ici = false;
    });
    // tout de suite : une appli s'ouvre parfois en une demi-seconde
    std::thread::spawn(move || guetter(conv));
}
/// il répond, ou une commande tourne encore derrière ; sinon on coupe
pub fn actif(conv: u64, repond: bool, derriere: bool) {
    let oui = repond || derriere;
    let change = suivi(conv, |s| {
        let c = s.actif != oui;
        s.actif = oui;
        s.libre = !repond;
        if !oui {
            s.voulu = None;
        }
        c
    });
    if change && !oui {
        couper(conv, |_| true);
    }
}
pub fn oublier(conv: u64) {
    actif(conv, false, false);
    SUIVIS.lock().unwrap().retain(|s| s.conv != conv);
}
fn couper(conv: u64, quoi: impl Fn(&Quoi) -> bool) {
    TOURNAGES.lock().unwrap().iter().filter(|t| t.conv == conv && quoi(&t.quoi)).for_each(|t| t.coupez.store(true, SeqCst));
}
/// « [[filme: Counter-Strike]] », « [[filme: écran]] », « [[filme: fin]] »
pub fn vouloir(conv: u64, quoi: &str) {
    let q = quoi.trim().trim_matches(['«', '»', '"', ' ']).to_lowercase();
    if q.is_empty() || matches!(q.as_str(), "fin" | "stop" | "arrête" | "coupe") {
        suivi(conv, |s| s.voulu = None);
        couper(conv, |_| true);
    } else {
        suivi(conv, |s| s.voulu = Some(q));
    }
}
/// Un programme lancé par Claude ? Oui(vrai) : il est pour l'utilisateur, il reste devant lui.
fn de_claude(pid: u32) -> Option<bool> {
    let mut l = SUIVIS.lock().unwrap();
    let s = l.iter_mut().find(|s| s.marque.as_ref().is_some_and(|m| m.processus().contains(&pid)))?;
    let (n, ligne) = programme(pid)?;
    // le navigateur où l'utilisateur a ses affaires n'est jamais déplacé
    if a_nous(&n) || (navigateur(&n) && !d_essai(&ligne)) {
        return None;
    }
    if s.ici {
        s.amenes.insert(pid);
    }
    Some(s.amenes.contains(&pid))
}
/// « [[ouvre: ici]] » : ce qui suit est pour l'utilisateur ; « [[ouvre: à part]] » : de nouveau des essais ;
/// « [[ouvre: titre]] » : cette fenêtre-là vient sur son bureau
pub fn ouvrir(conv: u64, quoi: &str) {
    let q = quoi.trim().trim_matches(['«', '»', '"', ' ']).to_lowercase();
    match q.as_str() {
        "ici" | "" => suivi(conv, |s| s.ici = true),
        "à part" | "a part" | "là-bas" => suivi(conv, |s| s.ici = false),
        q => {
            if let Some(f) = nommee(&fenetres(), q) {
                amener(conv, f);
            }
        }
    }
}
fn amener(conv: u64, f: &Ouverte) {
    suivi(conv, |s| s.amenes.insert(f.pid));
    bureau::ramener(f.h);
}
/// depuis le direct : « voir en vrai »
pub fn venir(film: u64) {
    let Some((conv, h)) = TOURNAGES.lock().unwrap().iter().find_map(|t| match t.quoi {
        Quoi::Fenetre(h) if t.film.load(SeqCst) == film => Some((t.conv, h)),
        _ => None,
    }) else {
        return;
    };
    if let Some(f) = fenetres().iter().find(|f| f.h == h) {
        amener(conv, f);
    }
}
fn est_ecran(q: &str) -> bool {
    matches!(q, "écran" | "ecran" | "l'écran" | "l’écran" | "tout l'écran" | "tout l’écran")
}

// ───────── trouver quoi filmer ─────────
const NAVIGATEURS: [&str; 11] = ["chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc", "chromium", "chrome-headless-shell", "headless_shell", "msedgewebview2"];
fn navigateur(nom: &str) -> bool {
    NAVIGATEURS.contains(&nom)
}
/// un navigateur ouvert pour un essai, pas celui où l'utilisateur a ses affaires
fn d_essai(ligne: &str) -> bool {
    ["--remote-debugging-", "--headless", "--enable-automation", "--user-data-dir=", "--app=", "-profile "].iter().any(|x| ligne.contains(x))
}
fn a_nous(nom: &str) -> bool {
    nom.starts_with("hey-claude") || nom.starts_with("overlay-") || nom.starts_with("pilote-") || nom.starts_with("guetter")
}

fn guetter(conv: u64) {
    let toutes = fenetres();
    let mut a_lancer: Vec<(Quoi, String, Option<String>)> = vec![];
    let mut a_ranger = None;
    suivi(conv, |s| {
        let pids: HashSet<u32> = s.marque.as_ref().map(|m| m.processus()).unwrap_or_default().into_iter().collect();
        s.connus.retain(|p, _| pids.contains(p));
        for p in &pids {
            if !s.connus.contains_key(p) {
                let i = programme(*p);
                // un navigateur d'essai : ses pages se filment de l'intérieur, visibles ou non
                if let Some((n, l)) = i.as_ref().filter(|(n, l)| navigateur(n) && l.contains("--remote-debugging-port=") && !l.contains("--type=")) {
                    a_lancer.push((Quoi::Navigateur(*p), n.clone(), Some(l.clone())));
                }
                s.connus.insert(*p, i);
            }
        }
        if s.neuf {
            s.neuf = false;
            s.avant = toutes.iter().map(|f| f.h).collect();
            s.vieilles = toutes.iter().filter(|f| pids.contains(&f.pid)).map(|f| f.h).collect();
        }
        if let Some(q) = &s.voulu {
            if est_ecran(q) {
                a_lancer.push((Quoi::Ecran, "L’écran".into(), None));
            } else if let Some(f) = nommee(&toutes, q) {
                // lancé par Steam ou un autre : il ne descend pas de Claude, mais c'est bien son essai
                if !s.ici && !s.avant.contains(&f.h) && !s.amenes.contains(&f.pid) && bureau::permis() && !programme(f.pid).is_some_and(|(n, l)| n == "explorer" || (navigateur(&n) && !d_essai(&l))) {
                    a_ranger = Some(f.h);
                }
                a_lancer.push((Quoi::Fenetre(f.h), f.titre.clone(), None));
            }
        }
        let siennes: Vec<&Ouverte> = toutes
            .iter()
            .filter(|f| !s.vieilles.contains(&f.h) && f.aire > 0 && pids.contains(&f.pid))
            .filter(|f| s.connus.get(&f.pid).and_then(|i| i.as_ref()).is_some_and(|(n, l)| !a_nous(n) && if navigateur(n) { d_essai(l) && !l.contains("--remote-debugging-port=") } else { true }))
            .collect();
        for f in &siennes {
            // une seule fenêtre par programme : la plus grande, et seulement si elle est restée
            if s.apercues.contains(&f.h) && !siennes.iter().any(|g| g.pid == f.pid && g.aire > f.aire) {
                a_lancer.push((Quoi::Fenetre(f.h), f.titre.clone(), None));
            }
        }
        s.apercues = siennes.iter().map(|f| f.h).collect();
    });
    if let Some(h) = a_ranger.filter(|h| !bureau::chez_nous(*h)) {
        bureau::emmener(h);
    }
    for (quoi, titre, ligne) in a_lancer {
        tourner(conv, quoi, titre, ligne);
    }
}
/// la fenêtre que Claude a nommée : son titre, ou le nom du programme
fn nommee<'a>(toutes: &'a [Ouverte], q: &str) -> Option<&'a Ouverte> {
    let sans = |t: &str| t.to_lowercase().replace(['-', '_', ' '], "");
    let q2 = sans(q.trim_end_matches(".exe"));
    let note = |f: &&Ouverte| {
        let nom = programme(f.pid).map(|p| p.0).unwrap_or_default();
        if a_nous(&nom) {
            return 0;
        }
        let (t, n) = (sans(&f.titre), sans(&nom));
        // un onglet de navigateur ou l'explorateur parlent souvent du jeu : le jeu lui-même passe devant
        let vrai = if navigateur(&nom) || nom == "explorer" || nom == "code" { 0 } else { 4 };
        if t == q2 || n == q2 { 3 + vrai } else if t.contains(&q2) || n.contains(&q2) { 1 + vrai } else { 0 }
    };
    toutes.iter().filter(|f| note(f) > 0).max_by_key(|f| (note(f), f.aire))
}

fn tourner(conv: u64, quoi: Quoi, titre: String, ligne: Option<String>) {
    let la = Arc::new(AtomicU64::new(0));
    let coupez = Arc::new(AtomicBool::new(false));
    {
        let mut l = TOURNAGES.lock().unwrap();
        if l.iter().any(|t| t.quoi == quoi) || l.iter().filter(|t| t.conv == conv).count() >= A_LA_FOIS {
            return;
        }
        l.push(Tournage { conv, quoi: quoi.clone(), coupez: coupez.clone(), film: la.clone() });
    }
    std::thread::spawn(move || {
        preparer_fil();
        let q = quoi.clone();
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| match q {
            Quoi::Navigateur(_) => filmer_pages(conv, &ligne.unwrap_or_default(), &coupez),
            Quoi::Fenetre(h) => filmer_prise(conv, Some(h), titre, &coupez, &la),
            Quoi::Ecran => filmer_prise(conv, None, titre, &coupez, &la),
        }));
        if r.is_err() {
            noter("films : un tournage s'est arrêté tout seul");
        }
        // une fenêtre qui refuse d'être filmée n'est pas redemandée quatre fois par seconde
        if let (Quoi::Fenetre(h), Ok(false)) = (&quoi, &r) {
            suivi(conv, |s| {
                s.vieilles.insert(*h);
                s.voulu = None;
            });
        }
        TOURNAGES.lock().unwrap().retain(|t| t.quoi != quoi);
    });
}

fn filmer_prise(conv: u64, h: Option<isize>, titre: String, coupez: &AtomicBool, la: &AtomicU64) -> bool {
    let mut p = match Prise::ouvrir(h, h.is_none()) {
        Ok(p) => p,
        Err(e) => {
            noter(format!("films : « {} » ne se laisse pas filmer ({})", titre, e.message()));
            return false;
        }
    };
    let mut film = Film::nouveau(conv, titre, if h.is_some() { "fenetre" } else { "ecran" });
    while !coupez.load(SeqCst) && !p.finie() {
        let t = Instant::now();
        la.store(film.id, SeqCst);
        // l'essai est rendu et l'utilisateur s'en sert à son tour : ce n'est plus un essai
        let a_lui = h.is_none_or(capture::en_main) && film.images % 15 == 0 && suivi(conv, |s| s.libre);
        if a_lui || film.rang >= SUITES_MAX {
            suivi(conv, |s| s.vieilles.extend(h));
            break;
        }
        if let Some(v) = p.image() {
            film.image(v, None, maintenant_ms());
        }
        film.souffle(maintenant_ms());
        // un jeu change souvent de titre une fois lancé
        if let Some(t) = h.filter(|_| film.images % 60 == 1).map(capture::titre).filter(|t| !t.is_empty()) {
            film.titre = t;
        }
        std::thread::sleep(Duration::from_millis(32).saturating_sub(t.elapsed()));
    }
    film.finir();
    true
}

fn filmer_pages(conv: u64, ligne: &str, coupez: &AtomicBool) -> bool {
    // il écrit son adresse dans son dossier une fois prêt
    let Some((port, chemin)) = (0..100).find_map(|_| {
        page::adresse(ligne).or_else(|| {
            std::thread::sleep(Duration::from_millis(60));
            None
        })
    }) else {
        return false;
    };
    let mut films: HashMap<String, Film> = HashMap::new();
    let mut noms: HashMap<String, (String, String)> = HashMap::new();
    page::regarder(port, &chemin, || !coupez.load(SeqCst), |e| match e {
        page::Evt::Page { cible, titre, url } => {
            if let Some(f) = films.get_mut(&cible) {
                f.titre = nom_page(&titre, &url);
            }
            noms.insert(cible, (titre, url));
        }
        page::Evt::Image { cible, jpeg } => {
            let Some((titre, url)) = noms.get(&cible).filter(|n| !n.1.is_empty() && !n.1.starts_with("about:") && !n.1.starts_with("chrome")) else { return };
            if !films.contains_key(&cible) && films.len() >= A_LA_FOIS {
                return;
            }
            let Ok(i) = image::load_from_memory(&jpeg) else { return };
            let (l, h) = (i.width() as usize & !1, i.height() as usize & !1);
            if l < 64 || h < 64 {
                return;
            }
            let i = i.to_rgb8();
            let mut px = Vec::with_capacity(l * h * 4);
            for r in i.as_raw().chunks_exact(i.width() as usize * 3).take(h) {
                px.extend(r.chunks_exact(3).take(l).flat_map(|p| [p[2], p[1], p[0], 255]));
            }
            let f = films.entry(cible).or_insert_with(|| Film::nouveau(conv, nom_page(titre, url), "page"));
            f.image(Vue { l, h, px }, Some(jpeg), maintenant_ms());
            films.values_mut().for_each(|f| f.souffle(maintenant_ms()));
        }
        page::Evt::Titre { cible, titre } => {
            if let Some(f) = films.get_mut(&cible) {
                f.titre = titre.clone();
            }
            if let Some(n) = noms.get_mut(&cible) {
                n.0 = titre;
            }
        }
        page::Evt::Geste { cible, v } => {
            if let Some(f) = films.get_mut(&cible) {
                f.geste(v, maintenant_ms());
            }
        }
        page::Evt::Fermee { cible } => {
            if let Some(f) = films.remove(&cible) {
                f.finir();
            }
        }
    });
    films.into_values().for_each(Film::finir);
    true
}
fn nom_page(titre: &str, url: &str) -> String {
    let court = url.trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("file:///").split(['?', '#']).next().unwrap_or("").trim_end_matches('/');
    if !titre.is_empty() && !url.ends_with(titre) && !url.contains(&format!("://{}", titre)) {
        return titre.to_string();
    }
    let f = court.rsplit('/').next().unwrap_or(court);
    urlencoding::decode(f).map(|x| x.to_string()).unwrap_or(f.to_string())
}

// ───────── un film qui se tourne ─────────
static NUMERO: AtomicU64 = AtomicU64::new(0);
struct Film {
    id: u64,
    conv: u64,
    titre: String,
    genre: &'static str,
    base: PathBuf,
    enc: Option<Bobine>,
    rate: bool,
    l: usize,
    h: usize,
    ne: u64,
    marque: Vec<u8>,
    mouvement: u64,
    carte: Vec<[u64; 3]>, // morceaux gardés : heure vraie, place dans le film, durée
    ecrite: u64,
    images: u32,
    moments: Vec<(u64, usize, usize, Vec<u8>)>, // une petite image de temps en temps
    pas: u64,
    affiche: Option<(f64, Vec<u8>)>,
    gestes: Vec<Value>,
    vivant: bool,
    direct: Arc<Direct>,
    rang: u32, // les films qui se suivent sur la même fenêtre
}
impl Film {
    fn nouveau(conv: u64, titre: String, genre: &'static str) -> Film {
        let id = maintenant_ms() * 10 + NUMERO.fetch_add(1, SeqCst) % 10;
        let direct = Arc::new(Direct::default());
        DIRECTS.lock().unwrap().insert(id, direct.clone());
        Film { id, conv, titre, genre, base: dossier().join(format!("{}", id)), enc: None, rate: false, l: 0, h: 0, ne: 0, marque: vec![], mouvement: 0, carte: vec![], ecrite: 0, images: 0, moments: vec![], pas: 400, affiche: None, gestes: vec![], vivant: true, direct, rang: 0 }
    }
    fn mp4(&self) -> PathBuf {
        self.base.with_extension("mp4")
    }
    fn commencer(&mut self, l: usize, h: usize, t: u64) {
        let avant = self.enc.take();
        (self.l, self.h) = (l, h);
        self.enc = Some(Bobine::ouvrir(self.mp4(), l as u32, h as u32, avant));
        if self.ne == 0 {
            self.ne = t;
        }
        (self.mouvement, self.ecrite, self.images, self.pas, self.affiche) = (t, 0, 0, 400, None);
        self.marque.clear();
        self.carte.clear();
        self.moments.clear();
        self.gestes.clear();
        dire(self.conv, json!({ "k": "film", "etat": "debut", "id": self.id, "titre": self.titre, "genre": self.genre, "l": l, "h": h, "debut": t }));
    }
    fn image(&mut self, v: Vue, jpeg: Option<Vec<u8>>, t: u64) {
        if v.l < 32 || v.h < 32 || self.rang >= SUITES_MAX {
            return;
        }
        let mut v = v;
        if self.l == 0 {
            self.commencer(v.l, v.h, t);
        } else if (v.l, v.h) != (self.l, self.h) {
            // les premières secondes, une appli se place encore ; après, l'image se pose au milieu du cadre
            if self.ecrite < 3000 { self.commencer(v.l, v.h, t) } else { v = v.dans(self.l, self.h) }
        }
        let e = v.empreinte();
        if self.marque.is_empty() || ecart(&self.marque, &e) >= 3 {
            match self.carte.last_mut() {
                None => self.carte.push([t, 0, 0]),
                Some(m) if t > self.mouvement + TENUE_MS => {
                    m[2] = self.mouvement + TENUE_MS - m[0];
                    let suite = m[1] + m[2];
                    self.carte.push([t, suite, 0]);
                }
                _ => {}
            }
            self.mouvement = t;
        }
        self.marque = e;
        if t <= self.mouvement + TENUE_MS {
            let m = self.carte.last().unwrap();
            let ici = m[1] + (t - m[0]);
            if self.images == 0 || ici >= self.ecrite + 28 {
                if self.enc.as_ref().is_some_and(|e| !self.rate && !e.image(v.nv12(), ici as i64)) {
                    self.rate = true;
                }
                self.ecrite = ici;
                self.images += 1;
                self.garder_moment(&v, ici);
            }
        }
        self.direct.poser(v, jpeg);
    }
    fn garder_moment(&mut self, v: &Vue, ici: u64) {
        if self.moments.last().is_some_and(|m| ici < m.0 + self.pas) {
            return;
        }
        let (l, h, px) = v.reduite(560);
        // l'affiche : l'image la plus riche, pas un écran de chargement
        let n = (px.len() / 3).max(1) as f64;
        let (mut s, mut s2, mut c) = (0f64, 0f64, 0f64);
        for p in px.chunks_exact(3) {
            let y = (p[0] as f64 + 2.0 * p[1] as f64 + p[2] as f64) / 4.0;
            s += y;
            s2 += y * y;
            c += (p[0].max(p[1]).max(p[2]) - p[0].min(p[1]).min(p[2])) as f64;
        }
        let note = (s2 / n - (s / n) * (s / n)).max(0.0).sqrt() + 0.35 * c / n + (ici as f64 / 4000.0).min(6.0);
        if self.affiche.as_ref().is_none_or(|a| note > a.0) {
            let (l, h, px) = v.reduite(1920);
            self.affiche = Some((note, jpeg_rgb(&px, l, h, 86)));
        }
        self.moments.push((ici, l, h, px));
        if self.moments.len() > 40 {
            let mut i = 0;
            self.moments.retain(|_| {
                i += 1;
                i % 2 == 1
            });
            self.pas *= 2;
        }
    }
    fn place(&self, t: u64) -> u64 {
        self.carte.last().map(|m| m[1] + t.saturating_sub(m[0]).min((self.mouvement + TENUE_MS).saturating_sub(m[0]))).unwrap_or(0)
    }
    /// une touche, un clic : montrés par-dessus l'image, en direct et dans le film
    fn geste(&mut self, mut v: Value, t: u64) {
        if self.gestes.len() >= 1500 || self.carte.is_empty() {
            return;
        }
        dire(self.conv, json!({ "k": "film", "etat": "geste", "id": self.id, "g": v }));
        v["t"] = json!(self.place(t));
        self.gestes.push(v);
    }
    /// à chaque passage, même sans nouvelle image
    fn souffle(&mut self, t: u64) {
        if self.l == 0 {
            return;
        }
        let v = t.saturating_sub(self.mouvement) < CALME_MS;
        if v != self.vivant {
            self.vivant = v;
            dire(self.conv, json!({ "k": "film", "etat": if v { "bouge" } else { "calme" }, "id": self.id }));
        }
        // un essai sans fin : un film s'arrête là, le suivant continue
        if self.ecrite > LONGUEUR_MAX_MS {
            let mut suite = Film::nouveau(self.conv, self.titre.clone(), self.genre);
            suite.rang = self.rang + 1;
            std::mem::replace(self, suite).finir();
        }
    }
    fn finir(mut self) {
        DIRECTS.lock().unwrap().remove(&self.id);
        self.direct.fermer();
        if self.l == 0 {
            return;
        }
        let fin = self.place(maintenant_ms()).max(self.ecrite);
        let ecrit = self.enc.take().map(|e| e.finir(fin as i64).map_err(|e| noter(format!("films : la vidéo ne s'écrit pas ({})", e)))).is_some_and(|r| r.is_ok());
        self.rate |= !ecrit;
        self.planche();
        if !ecrit || self.images < 8 || fin < 1500 {
            let _ = std::fs::remove_file(self.mp4());
            dire(self.conv, json!({ "k": "film", "etat": "annule", "id": self.id, "rate": self.rate }));
            return;
        }
        let affiche = self.base.with_extension("jpg");
        if let Some((_, j)) = &self.affiche {
            let _ = std::fs::write(&affiche, j);
            // le téléphone reçoit l'image la plus parlante
            if let Ok(i) = image::load_from_memory(j) {
                crate::distant::diffuser(&json!({ "k": "image", "conv": self.conv, "src": vignette(&i) }));
            }
        }
        let reel = maintenant_ms().saturating_sub(self.ne);
        if let Some(m) = self.carte.last_mut() {
            m[2] = fin.saturating_sub(m[1]);
        }
        noter(format!("film gardé : « {} », {} s pour {} s d'essai", self.titre, fin / 1000, reel / 1000));
        let m = json!({ "k": "film", "etat": "fin", "id": self.id, "titre": self.titre, "genre": self.genre, "fichier": self.mp4().to_string_lossy(), "l": self.l, "h": self.h, "duree": fin, "reel": reel, "debut": self.ne, "carte": self.carte, "gestes": self.gestes });
        // à côté du film : de quoi le revoir plus tard avec ses gestes et ses repères
        let _ = std::fs::write(self.base.with_extension("json"), m.to_string());
        dire(self.conv, m);
    }
    /// neuf images de l'essai, dans l'ordre : c'est ce que Claude regarde pour juger ce qui s'est passé
    fn planche(&self) {
        let (cote, combien) = if self.l >= self.h { (3, 9) } else { (5, 10) };
        let n = self.moments.len();
        let k = n.min(combien);
        if k < 2 {
            return;
        }
        let (_, l, h, _) = self.moments[0];
        let (cote, rangs) = (cote.min(k), k.div_ceil(cote.min(k)));
        let (tl, th) = (cote * (l + 6) - 6, rangs * (h + 6) - 6);
        let mut s = vec![255u8; tl * th * 3];
        for i in 0..k {
            let (_, ml, mh, px) = &self.moments[i * (n - 1) / (k - 1)];
            let (x0, y0) = ((i % cote) * (l + 6), (i / cote) * (h + 6));
            for y in 0..h.min(*mh) {
                let m = l.min(*ml) * 3;
                let d = ((y + y0) * tl + x0) * 3;
                s[d..d + m].copy_from_slice(&px[y * ml * 3..][..m]);
            }
        }
        let _ = std::fs::write(dossier().join(format!("planche-c{}.jpg", self.conv)), jpeg_rgb(&s, tl, th, 82));
    }
}
fn jpeg_rgb(px: &[u8], l: usize, h: usize, q: u8) -> Vec<u8> {
    let mut b = Vec::with_capacity(l * h / 6);
    let _ = jpeg_encoder::Encoder::new(&mut b, q).encode(px, l as u16, h as u16, jpeg_encoder::ColorType::Rgb);
    b
}

// ───────── le direct : la page demande l'image suivante, elle part dès qu'elle existe ─────────
#[derive(Default)]
struct Derniere {
    n: u64,
    vue: Option<Arc<Vue>>,
    jpeg: Option<Arc<Vec<u8>>>,
    fini: bool,
}
#[derive(Default)]
struct Direct {
    d: Mutex<Derniere>,
    signe: Condvar,
}
static DIRECTS: LazyLock<Mutex<HashMap<u64, Arc<Direct>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
impl Direct {
    fn poser(&self, v: Vue, jpeg: Option<Vec<u8>>) {
        let mut d = self.d.lock().unwrap();
        d.n += 1;
        d.jpeg = jpeg.map(Arc::new);
        d.vue = if d.jpeg.is_none() { Some(Arc::new(v)) } else { None };
        self.signe.notify_all();
    }
    fn fermer(&self) {
        self.d.lock().unwrap().fini = true;
        self.signe.notify_all();
    }
}

pub struct Reponse {
    pub code: u16,
    pub tetes: Vec<(&'static str, String)>,
    pub corps: Vec<u8>,
}
fn rien(code: u16) -> Reponse {
    Reponse { code, tetes: vec![], corps: vec![] }
}
/// http://film.localhost/… : « direct/<film>?n=<dernière vue>&l=<largeur> », ou un film gardé
pub fn servir(chemin: &str, question: &str, plage: Option<&str>) -> Reponse {
    let chemin = urlencoding::decode(chemin.trim_start_matches('/')).map(|c| c.to_string()).unwrap_or_default();
    let q = |k: &str| question.split('&').find_map(|x| x.strip_prefix(k)?.strip_prefix('=')?.parse::<u64>().ok()).unwrap_or(0);
    if let Some(id) = chemin.strip_prefix("direct/") {
        let Some(d) = id.parse().ok().and_then(|i: u64| DIRECTS.lock().unwrap().get(&i).cloned()) else { return rien(410) };
        let vu = q("n");
        let (g, _) = d.signe.wait_timeout_while(d.d.lock().unwrap(), Duration::from_millis(1500), |x| !x.fini && x.n <= vu).unwrap();
        let (n, vue, jpeg, fini) = (g.n, g.vue.clone(), g.jpeg.clone(), g.fini);
        drop(g);
        if fini || n <= vu {
            return rien(if fini { 410 } else { 204 });
        }
        let corps = match (jpeg, vue) {
            (Some(j), _) => j.to_vec(),
            (_, Some(v)) => {
                let (l, h, px) = v.reduite((q("l") as usize).clamp(480, 1920));
                jpeg_rgb(&px, l, h, 80)
            }
            _ => return rien(204),
        };
        return Reponse { code: 200, tetes: vec![("Content-Type", "image/jpeg".into()), ("X-N", n.to_string()), ("Cache-Control", "no-store".into())], corps };
    }
    if chemin.contains(['/', '\\', ':']) || chemin.contains("..") {
        return rien(404);
    }
    let f = dossier().join(&chemin);
    let Ok(mut o) = std::fs::File::open(&f) else { return rien(404) };
    let taille = o.metadata().map(|m| m.len()).unwrap_or(0);
    let mut tetes = vec![("Content-Type", type_mime(&f).to_string()), ("Accept-Ranges", "bytes".to_string())];
    use std::io::{Read, Seek, SeekFrom};
    let mut corps = vec![];
    let Some((a, b)) = plage.and_then(|p| p.strip_prefix("bytes=")).and_then(|p| p.split_once('-')) else {
        let _ = o.read_to_end(&mut corps);
        return Reponse { code: 200, tetes, corps };
    };
    let de = a.parse::<u64>().unwrap_or(0);
    let a = b.parse::<u64>().unwrap_or(u64::MAX).min(taille.saturating_sub(1)).min(de + (3 << 20));
    if de >= taille || a < de {
        return Reponse { code: 416, tetes: vec![("Content-Range", format!("bytes */{}", taille))], corps };
    }
    let _ = o.seek(SeekFrom::Start(de));
    let _ = o.take(a - de + 1).read_to_end(&mut corps);
    tetes.push(("Content-Range", format!("bytes {}-{}/{}", de, a, taille)));
    Reponse { code: 206, tetes, corps }
}
pub fn est_film(f: &str) -> bool {
    PathBuf::from(f).parent().is_some_and(|d| d == dossier()) && f.ends_with(".mp4")
}
/// un film gardé dans l'historique, s'il est encore là
pub fn relire(f: &str) -> Option<Value> {
    let f = Some(PathBuf::from(f)).filter(|p| est_film(f) && p.exists())?;
    serde_json::from_str(&std::fs::read_to_string(f.with_extension("json")).ok()?).ok()
}
/// deux mois, et pas plus de 1,5 Go : les plus vieux partent d'abord
fn nettoyer() {
    let mut l: Vec<(std::time::SystemTime, u64, PathBuf)> = std::fs::read_dir(dossier()).into_iter().flatten().flatten().filter_map(|f| f.metadata().ok().and_then(|m| Some((m.modified().ok()?, m.len(), f.path())))).collect();
    l.sort_by(|a, b| b.0.cmp(&a.0));
    let mut total = 0;
    for (quand, poids, f) in l {
        total += poids;
        if total > POIDS_MAX || quand.elapsed().is_ok_and(|d| d.as_secs() > 60 * 86400) {
            let _ = std::fs::remove_file(f);
        }
    }
}
#[allow(dead_code)] // pour le banc d'essai
pub fn en_direct() -> Vec<u64> {
    DIRECTS.lock().unwrap().keys().copied().collect()
}

#[cfg(test)]
mod essais {
    use super::*;
    /// HEY_ESSAI : la ligne à lancer (par défaut, une petite fenêtre animée)
    #[test]
    #[ignore = "ouvre une vraie fenêtre, sur un autre bureau"]
    fn un_essai_part_sur_l_autre_bureau_et_se_filme() {
        preparer_fil();
        let conv = 987;
        let avant = bureau::actuel();
        let devant = bureau::devant();
        bureau::guetter();
        std::thread::sleep(Duration::from_millis(300));
        let ligne = std::env::var("HEY_ESSAI").unwrap();
        let mut c = std::process::Command::new("cmd");
        use std::os::windows::process::CommandExt;
        c.raw_arg(format!("/c {}", ligne)).creation_flags(0x0800_0000);
        let mut enfant = c.spawn().unwrap();
        use std::os::windows::io::AsRawHandle;
        naissance(conv, enfant.as_raw_handle());
        let t = Instant::now();
        let (mut vue, mut change, mut vole) = (None, 0, 0);
        while t.elapsed() < Duration::from_secs(20) && vue.is_none() {
            let pids = suivi(conv, |s| s.marque.as_ref().unwrap().processus());
            vue = fenetres().into_iter().find(|f| pids.contains(&f.pid) && bureau::chez_nous(f.h));
            change += (bureau::actuel() != avant) as u32;
            std::thread::sleep(Duration::from_millis(10));
        }
        let f = vue.expect("aucune fenêtre n'est partie");
        println!("partie : « {} » {} ms, devant avant {:?}, maintenant {:?}", f.titre, t.elapsed().as_millis(), devant, bureau::devant());
        std::thread::sleep(Duration::from_millis(1500));
        let mut p = Prise::ouvrir(Some(f.h), false).unwrap();
        let (mut images, mut bouge, mut avant_image, mut derniere) = (0, 0, vec![], None);
        let t = Instant::now();
        while t.elapsed() < Duration::from_secs(5) {
            if let Some(v) = p.image() {
                images += 1;
                let e = v.empreinte();
                bouge += (e.len() == avant_image.len() && ecart(&e, &avant_image) > 0) as u32;
                avant_image = e;
                derniere = Some(v);
            }
            change += (bureau::actuel() != avant) as u32;
            vole += (bureau::devant().0 == f.h) as u32;
            std::thread::sleep(Duration::from_millis(16));
        }
        println!("en 5 s : {} images, {} différentes ; bureau changé {} fois, clavier pris {} fois", images, bouge, change, vole);
        if let Some(v) = derniere {
            let (l, h, px) = v.reduite(900);
            std::fs::write(std::env::var("HEY_IMAGE").unwrap(), jpeg_rgb(&px, l, h, 85)).unwrap();
        }
        drop(p);
        if std::env::var("HEY_RAMENER").is_ok() {
            println!("ramenée : {} ; encore là-bas : {}", bureau::ramener(f.h), bureau::chez_nous(f.h));
            std::thread::sleep(Duration::from_millis(400));
        }
        for p in suivi(conv, |s| s.marque.as_ref().unwrap().processus()) {
            let _ = crate::outils::commande("taskkill").args(["/F", "/PID", &p.to_string()]).output();
        }
        let _ = enfant.wait();
        std::thread::sleep(Duration::from_millis(800));
        bureau::fermer_si_vide();
        bureau::revenir(avant);
        println!("bureau refermé : {} ; même bureau qu'au début : {}", !bureau::ouvert(), bureau::actuel() == avant);
        assert!(change == 0 && vole == 0 && bouge > 20 && !bureau::ouvert());
    }
}
