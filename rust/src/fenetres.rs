// Les trois façons d'être à l'écran :
//  petit   : la barre en bas au centre, la fenêtre épouse son contenu ;
//  plein   : tout l'écran, bureau flouté derrière, barre des tâches Windows à 20 % ;
//  discret : Claude travaille dans tes fenêtres, la barre reste là à 20 %, traversée par les clics.
use crate::outils::*;
use crate::{app, emettre, fenetre, FEN, LARGEUR, VISIBLE};
use base64::Engine;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU64, Ordering::SeqCst};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::{PhysicalPosition, WebviewWindow};
use windows::core::{w, BOOL, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HANDLE, HWND, LPARAM, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::*;

const VINGT: u8 = 51; // 20 % de 255
const TITRE: &str = "Hey Claude";
/// Le pilote ne regarde pas les fenêtres dont le titre commence ainsi : la barre discrète ne le ralentit pas.
const TITRE_DISCRET: &str = "Claude pilote, barre discrète";

#[derive(Default, Clone, Copy)]
struct Mode {
    voulu: bool,   // plein écran choisi par l'utilisateur
    plein: bool,   // ce qui est affiché
    discret: bool, // barre à 20 %, traversée par les clics
}
static M: LazyLock<Mutex<Mode>> = LazyLock::new(|| Mutex::new(Mode::default()));
/// Les conversations dont Claude répond, et parmi elles celles qui se servent du PC (souris, clavier, écran).
#[derive(Default)]
struct Travail {
    occupes: Vec<u64>,
    pilotes: Vec<u64>,
}
static T: LazyLock<Mutex<Travail>> = LazyLock::new(|| Mutex::new(Travail::default()));
/// quelqu'un travaille
pub fn au_travail() -> bool {
    !T.lock().unwrap().occupes.is_empty()
}
pub fn occupee(conv: u64) -> bool {
    T.lock().unwrap().occupes.contains(&conv)
}
fn pilote() -> bool {
    !T.lock().unwrap().pilotes.is_empty()
}
fn retirer(conv: u64) {
    let mut t = T.lock().unwrap();
    t.occupes.retain(|c| *c != conv);
    t.pilotes.retain(|c| *c != conv);
}
/// la page écoute au micro : elle ne s'en va pas toute seule
pub static ECOUTE: AtomicBool = AtomicBool::new(false);
static DEPART: AtomicU64 = AtomicU64::new(0);
/// la fenêtre que l'utilisateur regardait avant d'ouvrir la barre
static AVANT: AtomicIsize = AtomicIsize::new(0);

#[derive(Clone, Copy)]
struct Ecran {
    x: i32,
    y: i32,
    l: i32,
    h: i32,
    travail: (i32, i32, i32, i32), // x, y, largeur, hauteur sans la barre des tâches
    echelle: f64,
}
static ECRAN: LazyLock<Mutex<Option<Ecran>>> = LazyLock::new(|| Mutex::new(None));

fn hwnd(w: &WebviewWindow) -> Option<HWND> {
    w.hwnd().ok().map(|h| HWND(h.0 as _))
}

// ───────── géométrie ─────────
fn choisir_ecran(w: &WebviewWindow) {
    let c = app().cursor_position().unwrap_or(PhysicalPosition::new(0.0, 0.0));
    let ecrans = w.available_monitors().unwrap_or_default();
    let m = ecrans
        .iter()
        .find(|m| {
            let (p, s) = (m.position(), m.size());
            c.x >= p.x as f64 && c.y >= p.y as f64 && c.x < (p.x + s.width as i32) as f64 && c.y < (p.y + s.height as i32) as f64
        })
        .cloned()
        .or_else(|| w.primary_monitor().ok().flatten());
    let Some(m) = m else { return };
    let z = m.work_area();
    *ECRAN.lock().unwrap() = Some(Ecran {
        x: m.position().x,
        y: m.position().y,
        l: m.size().width as i32,
        h: m.size().height as i32,
        travail: (z.position.x, z.position.y, z.size.width as i32, z.size.height as i32),
        echelle: m.scale_factor(),
    });
}
/// Position et taille posées d'un seul coup : pas de saut entre les deux.
fn geometrie(w: &WebviewWindow) {
    let Some(e) = *ECRAN.lock().unwrap() else { return };
    let (x, y, l, h) = if M.lock().unwrap().plein {
        (e.x, e.y, e.l, e.h)
    } else {
        let (tx, ty, tl, th) = e.travail;
        let (l, h) = ((LARGEUR * e.echelle).round() as i32, (FEN.lock().unwrap().hauteur * e.echelle).round() as i32);
        (tx + (tl - l) / 2, ty + th - h, l, h)
    };
    let Some(f) = hwnd(w) else { return };
    unsafe {
        let mut r = RECT::default();
        if GetWindowRect(f, &mut r).is_ok() && (r.left, r.top, r.right - r.left, r.bottom - r.top) == (x, y, l, h) {
            return;
        }
        let _ = SetWindowPos(f, None, x, y, l, h, SWP_NOZORDER | SWP_NOACTIVATE);
    }
}
pub fn hauteur(h: f64) {
    FEN.lock().unwrap().hauteur = h.clamp(60.0, 950.0);
    if !M.lock().unwrap().plein {
        if let Some(w) = fenetre() {
            geometrie(&w);
        }
    }
}

/// Une zone de l'écran, réduite à l × h pixels (bleu, vert, rouge, rien).
fn pixels((x, y, zl, zh): (i32, i32, i32, i32), l: i32, h: i32) -> Option<Vec<u8>> {
    let mut px = vec![0u8; (l * h * 4) as usize];
    let ok = unsafe {
        let ecran = GetDC(None);
        let mem = CreateCompatibleDC(Some(ecran));
        let bmp = CreateCompatibleBitmap(ecran, l, h);
        let avant = SelectObject(mem, bmp.into());
        SetStretchBltMode(mem, HALFTONE);
        let copie = StretchBlt(mem, 0, 0, l, h, Some(ecran), x, y, zl, zh, SRCCOPY).as_bool();
        SelectObject(mem, avant);
        let mut bi = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: l, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
        let lu = GetDIBits(mem, bmp, 0, h as u32, Some(px.as_mut_ptr() as _), &mut bi, DIB_RGB_COLORS);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem);
        ReleaseDC(None, ecran);
        copie && lu == h
    };
    ok.then_some(px)
}
/// L'écran, réduit à quelques centaines de pixels : la page n'en montre qu'un flou.
fn fond(e: &Ecran) -> Option<String> {
    let (l, h) = (480, (480 * e.h / e.l.max(1)).max(1));
    let px = pixels((e.x, e.y, e.l, e.h), l, h)?;
    let rgb: Vec<u8> = px.chunks_exact(4).flat_map(|p| [p[2], p[1], p[0]]).collect();
    let img = image::DynamicImage::ImageRgb8(image::RgbImage::from_raw(l as u32, h as u32, rgb)?);
    Some(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpeg(&img, 82))))
}

/// Ce qu'il y a derrière la barre discrète : ses mots s'écrivent en blanc sur du sombre, en noir sur du clair.
fn clarte() -> Option<i32> {
    let e = (*ECRAN.lock().unwrap())?;
    let (tx, ty, tl, th) = e.travail;
    let px = |v: f64| (v * e.echelle).round() as i32;
    let p = pixels((tx + tl / 2 - px(260.0), ty + th - px(90.0), px(520.0), px(64.0)), 52, 8)?;
    Some(p.chunks_exact(4).map(|p| (p[0] as i32 * 11 + p[1] as i32 * 59 + p[2] as i32 * 30) / 100).sum::<i32>() / (p.len() as i32 / 4))
}
/// Mini travaille là où se trouve la barre discrète (bas de l'écran) : la barre s'efface, une seule bulle à lire.
fn mini_dessus() -> bool {
    let Some(b) = fenetre().and_then(|w| hwnd(&w)) else { return false };
    unsafe {
        let Ok(m) = FindWindowW(PCWSTR::null(), w!("Claude pilote personnage")) else { return false };
        let (mut r, mut s) = (RECT::default(), RECT::default());
        IsWindowVisible(m).as_bool()
            && GetWindowRect(m, &mut r).is_ok()
            && GetWindowRect(b, &mut s).is_ok()
            && r.left < s.right
            && r.right > s.left
            && r.top < s.bottom
            && r.bottom > s.top
    }
}
fn suivre_clarte(voir: bool) {
    let mut sombre = false;
    let mut regler = move || {
        // la barre éclaircit un peu ce qu'elle recouvre : deux seuils, pour ne pas hésiter
        let Some(c) = clarte() else { return };
        sombre = if c < 112 { true } else if c > 150 { false } else { sombre };
        emettre("clarte", json!(sombre));
    };
    if voir {
        regler();
    }
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(260));
        let mut cede = false;
        for n in 0u32.. {
            if !VISIBLE.load(SeqCst) || !M.lock().unwrap().discret {
                return;
            }
            if n % 12 == 0 {
                regler();
            }
            let c = mini_dessus();
            if c != cede || n == 0 {
                cede = c;
                emettre("cede", json!(c));
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    });
}

fn annoncer(fond: Option<String>) {
    let m = *M.lock().unwrap();
    let taches = (*ECRAN.lock().unwrap()).map(|e| ((e.y + e.h - e.travail.1 - e.travail.3).max(0) as f64 / e.echelle).round()).unwrap_or(0.0);
    emettre("mode", json!({ "plein": m.plein, "discret": m.discret, "pilote": pilote(), "fond": fond, "taches": taches }));
}

// ───────── barre des tâches de Windows à 20 % ─────────
fn barres_des_taches() -> Vec<HWND> {
    let mut l = vec![];
    unsafe {
        for classe in [w!("Shell_TrayWnd"), w!("Shell_SecondaryTrayWnd")] {
            let mut h = HWND::default();
            while let Ok(s) = FindWindowExW(None, Some(h), classe, PCWSTR::null()) {
                if s.is_invalid() {
                    break;
                }
                l.push(s);
                h = s;
            }
        }
    }
    l
}
static TACHES_BASSES: AtomicBool = AtomicBool::new(false);
fn temoin() -> std::path::PathBuf {
    DONNEES.join("barre-des-taches-discrete")
}
fn taches(basses: bool) {
    if TACHES_BASSES.swap(basses, SeqCst) == basses {
        return;
    }
    // si l'app est tuée pendant le plein écran, le prochain démarrage remet la barre des tâches
    if basses {
        let _ = std::fs::write(temoin(), "");
    } else {
        let _ = std::fs::remove_file(temoin());
    }
    let ecran = *ECRAN.lock().unwrap();
    unsafe {
        for h in barres_des_taches() {
            let ex = GetWindowLongW(h, GWL_EXSTYLE);
            if basses {
                let mut r = RECT::default();
                let _ = GetWindowRect(h, &mut r);
                let dedans = ecran.map(|e| r.left < e.x + e.l && r.right > e.x && r.top < e.y + e.h && r.bottom > e.y).unwrap_or(false);
                if !dedans {
                    continue;
                }
                SetWindowLongW(h, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as i32);
                let _ = SetLayeredWindowAttributes(h, COLORREF(0), VINGT, LWA_ALPHA);
                let _ = SetWindowPos(h, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            } else if ex & WS_EX_LAYERED.0 as i32 != 0 {
                let _ = SetLayeredWindowAttributes(h, COLORREF(0), 255, LWA_ALPHA);
                SetWindowLongW(h, GWL_EXSTYLE, ex & !(WS_EX_LAYERED.0 as i32));
            }
        }
    }
}
fn regler_taches() {
    let m = *M.lock().unwrap();
    taches(m.plein && VISIBLE.load(SeqCst) && conf_bool("taches", true));
}
/// la barre des tâches passe au-dessus de notre fenêtre plein écran, même quand celle-ci reprend le focus
pub fn taches_devant() {
    if TACHES_BASSES.load(SeqCst) {
        for h in barres_des_taches() {
            unsafe {
                let _ = SetWindowPos(h, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
    }
}

// ───────── ouverture, fermeture ─────────
pub fn demarrer(w: &WebviewWindow) {
    if temoin().exists() {
        TACHES_BASSES.store(true, SeqCst);
        taches(false);
    }
    if let Some(h) = hwnd(w) {
        // sans cela, Windows croit à un jeu en plein écran et fait passer la barre des tâches derrière
        unsafe {
            let _ = SetPropW(h, w!("NonRudeHWND"), Some(HANDLE(1 as _)));
        }
    }
    crate::icone::regler();
}
pub fn quitter() {
    taches(false);
}
/// la fenêtre est encore cachée : on la met à sa place, dans le mode voulu
pub fn preparer(w: &WebviewWindow) {
    DEPART.fetch_add(1, SeqCst);
    unsafe {
        AVANT.store(GetForegroundWindow().0 as isize, SeqCst);
    }
    choisir_ecran(w);
    let change = {
        let mut m = M.lock().unwrap();
        // pendant qu'il se sert du PC, le plein écran lui cacherait tout : on ouvre en petit
        let plein = m.voulu && !pilote();
        let change = plein != m.plein;
        m.plein = plein;
        m.discret = false;
        change
    };
    if change {
        FEN.lock().unwrap().pos_logo = None;
    }
    traverser(w, false);
    let plein = M.lock().unwrap().plein;
    let image = if plein { (*ECRAN.lock().unwrap()).and_then(|e| fond(&e)) } else { None };
    annoncer(image);
    geometrie(w);
}
pub fn ouverte() {
    regler_taches();
    crate::icone::regler();
}
pub fn fermee() {
    DEPART.fetch_add(1, SeqCst);
    M.lock().unwrap().discret = false;
    regler_taches();
    crate::icone::regler();
}

fn traverser(w: &WebviewWindow, v: bool) {
    let _ = w.set_ignore_cursor_events(v);
    let _ = w.set_title(if v { TITRE_DISCRET } else { TITRE });
}

// ───────── changer de mode, barre ouverte ─────────
/// La page se vide, la fenêtre change de taille, la page réapparaît : jamais d'image étirée.
fn passer(plein: bool, discret: bool, focus: bool) {
    let Some(w) = fenetre() else { return };
    DEPART.fetch_add(1, SeqCst);
    let (avant, image) = {
        let mut m = M.lock().unwrap();
        let avant = *m;
        m.plein = plein;
        m.discret = discret;
        (avant, plein && !avant.plein)
    };
    if avant.plein != plein {
        FEN.lock().unwrap().pos_logo = None;
    }
    let image = if image { (*ECRAN.lock().unwrap()).and_then(|e| fond(&e)) } else { None };
    if avant.plein && !plein {
        regler_taches();
    }
    annoncer(image);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(60));
        if discret != avant.discret {
            traverser(&w, discret);
        }
        geometrie(&w);
        regler_taches();
        if focus {
            let _ = app().run_on_main_thread(|| {
                if let Some(w) = fenetre() {
                    crate::prendre_focus(&w);
                }
            });
        }
        crate::icone::regler();
    });
}

/// bouton « Plein écran » / « Réduire » ; garder : la page démarre et rappelle le dernier choix
pub fn mode(plein: bool, garder: bool) {
    M.lock().unwrap().voulu = plein;
    if garder || !VISIBLE.load(SeqCst) {
        return;
    }
    if M.lock().unwrap().plein != plein {
        passer(plein, false, true);
    }
}

/// La barre laisse la place sans disparaître : 20 %, les clics passent au travers.
pub fn discret() {
    if !VISIBLE.load(SeqCst) || M.lock().unwrap().discret {
        return;
    }
    let Some(w) = fenetre() else { return };
    let focus = w.is_focused().unwrap_or(false);
    let plein = M.lock().unwrap().plein;
    M.lock().unwrap().discret = true;
    suivre_clarte(!plein); // en plein écran, la barre se cache d'abord elle-même le bureau
    M.lock().unwrap().discret = false;
    passer(false, true, false);
    // la fenêtre que tu regardais redevient la fenêtre active : c'est dans celle-là qu'il doit travailler
    if focus {
        let h = HWND(AVANT.load(SeqCst) as _);
        unsafe {
            if !h.is_invalid() && IsWindow(Some(h)).as_bool() && !IsIconic(h).as_bool() {
                let _ = SetForegroundWindow(h);
            }
        }
    }
}

/// Ctrl+Espace ou clic sur l'icône. true : la barre était là et s'est occupée du geste.
pub fn revenir() -> bool {
    let Some(w) = fenetre() else { return false };
    if !VISIBLE.load(SeqCst) {
        return false;
    }
    let m = *M.lock().unwrap();
    if !m.discret && w.is_focused().unwrap_or(false) {
        return false;
    }
    FEN.lock().unwrap().a_eu_focus = false;
    let plein = m.voulu && !pilote();
    if m.discret || m.plein != plein {
        passer(plein, false, true);
    } else {
        crate::prendre_focus(&w);
    }
    true
}

// ───────── ce que fait Claude ─────────
/// Claude va se servir de la souris, du clavier ou regarder l'écran.
pub fn pilotage(conv: u64) {
    {
        let mut t = T.lock().unwrap();
        if !t.pilotes.contains(&conv) {
            t.pilotes.push(conv);
        }
    }
    guetter_echap();
    // à part : le verrou du moteur est pris, et la fenêtre a besoin du fil principal
    std::thread::spawn(|| {
        if pilote() {
            discret();
        }
    });
}
/// Échap pendant que Claude se sert du PC : l'affichage de Mini (overlay.cs) écrit l'heure dans stop.txt.
fn guetter_echap() {
    static LANCE: AtomicBool = AtomicBool::new(false);
    if LANCE.swap(true, SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        let f = accueil().join(".claude").join("pilote").join("stop.txt");
        let quand = || std::fs::metadata(&f).and_then(|m| m.modified()).ok();
        let mut vu = quand();
        loop {
            let l = T.lock().unwrap().pilotes.clone();
            std::thread::sleep(Duration::from_millis(if l.is_empty() { 300 } else { 60 }));
            let q = quand();
            if q != vu {
                vu = q;
                if !l.is_empty() {
                    crate::moteur::echap(l);
                }
            }
        }
    });
}
/// travail coupé sans annonce (nouvelle conversation, autre conversation ouverte, fenêtre fermée)
pub fn repos(conv: u64) {
    retirer(conv);
    crate::mini::finir(conv, "");
    if !au_travail() {
        crate::icone::etat(crate::icone::REPOS);
    }
}
/// Appelé sous le verrou du moteur (moteur::ETAT) : ne jamais le reprendre ici.
pub fn sur_claude(m: &Value) {
    let conv = m["conv"].as_u64().unwrap_or(1);
    match m["k"].as_str().unwrap_or("") {
        "debut" => {
            // Claude qui reprend de lui-même ne retient pas la barre à l'écran ; une demande, si
            if m["suite"] != true {
                DEPART.fetch_add(1, SeqCst);
            }
            retirer(conv);
            T.lock().unwrap().occupes.push(conv);
            crate::icone::etat(crate::icone::TRAVAIL);
        }
        "fin" => {
            retirer(conv);
            crate::mini::finir(conv, "");
            let (discret, vue, encore) = (M.lock().unwrap().discret, VISIBLE.load(SeqCst), au_travail());
            crate::icone::etat(if encore { crate::icone::TRAVAIL } else if vue { crate::icone::REPOS } else { crate::icone::FINI });
            // la réponse s'affiche en petit, sans prendre le focus : ce qu'il vient d'ouvrir reste visible derrière
            if vue && discret && !pilote() && (!encore || conv == crate::moteur::ACTIVE.load(SeqCst)) {
                FEN.lock().unwrap().a_eu_focus = false;
                passer(false, false, false);
                partir_bientot(14_000);
            }
        }
        _ => {}
    }
}

/// Réponse affichée sans focus : elle s'efface d'elle-même, sauf si la souris est dessus, s'il parle ou s'il écoute.
pub fn partir_bientot(ms: u64) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        let n = DEPART.fetch_add(1, SeqCst) + 1;
        let mut t0 = maintenant_ms();
        loop {
            std::thread::sleep(Duration::from_millis(400));
            if DEPART.load(SeqCst) != n || !VISIBLE.load(SeqCst) {
                return;
            }
            let Some(w) = fenetre() else { return };
            if w.is_focused().unwrap_or(true) {
                return;
            }
            if ECOUTE.load(SeqCst) || FEN.lock().unwrap().parle || souris_dessus(&w) {
                t0 = maintenant_ms();
            }
            if maintenant_ms().saturating_sub(t0) > ms {
                // une autre conversation travaille encore : la barre reste là, discrète
                if au_travail() {
                    discret();
                } else {
                    let _ = app().run_on_main_thread(crate::cacher);
                }
                return;
            }
        }
    });
}
fn souris_dessus(w: &WebviewWindow) -> bool {
    let (Some(h), Ok(c)) = (hwnd(w), app().cursor_position()) else { return false };
    let mut r = RECT::default();
    unsafe { GetWindowRect(h, &mut r).is_ok() && c.x >= r.left as f64 && c.x < r.right as f64 && c.y >= r.top as f64 && c.y < r.bottom as f64 }
}

/// Réglages de la page.
pub fn regler(cle: &str, v: Value) {
    match cle {
        "taches" => {
            conf_poser(cle, v);
            regler_taches();
        }
        "filmer" | "bureauApart" => conf_poser(cle, v),
        "icone" | "iconeOpacite" => {
            conf_poser(cle, v);
            crate::icone::regler();
        }
        "appel" => {
            conf_poser(cle, v);
            crate::appel::regler();
        }
        _ => {}
    }
}
pub fn plein_visible() -> bool {
    VISIBLE.load(SeqCst) && M.lock().unwrap().plein
}
#[allow(dead_code)]
type _Inutiles = (BOOL, LPARAM, WPARAM);
