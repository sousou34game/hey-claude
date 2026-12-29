// Hey Claude : app invisible. Raccourci global → logo + barre en bas au centre de l'écran,
// la demande part à Claude Code (headless, avec tes plugins), la réponse s'affiche et est lue à voix haute.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod distant;
mod ia;
mod installation;
mod maj;
mod moteur;
mod outils;
mod voix;

use base64::Engine;
use outils::*;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{LazyLock, Mutex, OnceLock};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const LARGEUR: f64 = 880.0;

static APP: OnceLock<AppHandle> = OnceLock::new();
pub static VISIBLE: AtomicBool = AtomicBool::new(false);

struct Fen {
    glisse: bool,
    a_eu_focus: bool,
    parle: bool,
    hauteur: f64,
    zone: Option<(i32, i32, u32, u32, f64)>, // zone de travail de l'écran (pixels réels) + échelle
    pos_logo: Option<(f64, f64)>,
    coucou_attente: bool,
    perso_exe: Option<PathBuf>,
    perso_voix: PathBuf,
    contexte_exe: Option<PathBuf>,
    raccourci: String,
}
static FEN: LazyLock<Mutex<Fen>> = LazyLock::new(|| {
    Mutex::new(Fen {
        glisse: false,
        a_eu_focus: false,
        parle: false,
        hauteur: 150.0,
        zone: None,
        pos_logo: None,
        coucou_attente: false,
        perso_exe: None,
        perso_voix: PathBuf::new(),
        contexte_exe: None,
        raccourci: String::new(),
    })
});

// ───────── messages vers la page (et le téléphone) : un seul fil, dans l'ordre ─────────
enum Evt {
    Page(String, Value),
    Claude(Value),
    Notif(String, String),
}
static EVT: OnceLock<Mutex<Sender<Evt>>> = OnceLock::new();
fn evt(e: Evt) {
    if let Some(tx) = EVT.get() {
        let _ = tx.lock().unwrap().send(e);
    }
}
pub fn emettre(canal: &str, v: Value) {
    evt(Evt::Page(canal.into(), v));
}
pub fn envoyer(m: Value) {
    evt(Evt::Claude(m));
}
pub fn notifier(titre: &str, corps: &str) {
    evt(Evt::Notif(titre.into(), corps.into()));
}
fn demarrer_messager(app: AppHandle) {
    let (tx, rx) = channel::<Evt>();
    let _ = EVT.set(Mutex::new(tx));
    std::thread::spawn(move || {
        for e in rx {
            match e {
                Evt::Page(c, v) => {
                    let _ = app.emit(&c, v);
                }
                Evt::Claude(m) => {
                    let _ = app.emit("claude", &m);
                    distant::diffuser(&m);
                }
                Evt::Notif(t, c) => {
                    let _ = app.notification().builder().title(t).body(c).show();
                }
            }
        }
    });
}

fn app() -> &'static AppHandle {
    APP.get().expect("app")
}
fn fenetre() -> Option<WebviewWindow> {
    APP.get().and_then(|a| a.get_webview_window("main"))
}

// ───────── fenêtre ─────────
fn placer(w: &WebviewWindow) {
    let curseur = app().cursor_position().unwrap_or(PhysicalPosition::new(0.0, 0.0));
    let ecrans = w.available_monitors().unwrap_or_default();
    let ecran = ecrans
        .iter()
        .find(|m| {
            let (p, s) = (m.position(), m.size());
            curseur.x >= p.x as f64 && curseur.y >= p.y as f64 && curseur.x < (p.x + s.width as i32) as f64 && curseur.y < (p.y + s.height as i32) as f64
        })
        .cloned()
        .or_else(|| w.primary_monitor().ok().flatten());
    let Some(m) = ecran else { return };
    let z = m.work_area();
    let echelle = m.scale_factor();
    let hauteur = {
        let mut f = FEN.lock().unwrap();
        f.zone = Some((z.position.x, z.position.y, z.size.width, z.size.height, echelle));
        f.hauteur
    };
    let (l, h) = ((LARGEUR * echelle).round() as i32, (hauteur * echelle).round() as i32);
    let _ = w.set_position(PhysicalPosition::new(z.position.x + (z.size.width as i32 - l) / 2, z.position.y + z.size.height as i32 - h));
    let _ = w.set_size(PhysicalSize::new(l as u32, h as u32));
}

fn afficher_sans_focus(w: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
    if let Ok(h) = w.hwnd() {
        unsafe {
            let _ = ShowWindow(HWND(h.0 as _), SW_SHOWNOACTIVATE);
        }
    } else {
        let _ = w.show();
    }
}

fn prendre_focus(w: &WebviewWindow) {
    let _ = w.show();
    let _ = w.set_focus();
    // Windows refuse parfois le premier coup : on insiste un peu tant que la barre est ouverte
    let w2 = w.clone();
    std::thread::spawn(move || {
        for ms in [60u64, 140, 300] {
            std::thread::sleep(Duration::from_millis(ms));
            if VISIBLE.load(Ordering::SeqCst) && !FEN.lock().unwrap().glisse && !w2.is_focused().unwrap_or(true) {
                let _ = w2.set_focus();
            }
        }
    });
}

/// Barre cachée : WebView2 rend sa mémoire (mode « basse ») ; barre ouverte : mode normal.
fn memoire_page(w: &WebviewWindow, basse: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use windows_core::Interface;
    let _ = w.with_webview(move |p| unsafe {
        if let Ok(v) = p.controller().CoreWebView2() {
            if let Ok(v19) = v.cast::<ICoreWebView2_19>() {
                let _ = v19.SetMemoryUsageTargetLevel(if basse { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
            }
        }
    });
}

pub fn montrer() {
    let Some(w) = fenetre() else { return };
    memoire_page(&w, false);
    moteur::reveiller();
    placer(&w);
    VISIBLE.store(true, Ordering::SeqCst);
    FEN.lock().unwrap().a_eu_focus = false;
    let _ = w.show();
    prendre_focus(&w);
    emettre("ouvrir", Value::Null);
    coucou();
}
/// appelé depuis un autre fil (installation) : la fenêtre se manipule sur le fil principal
pub fn montrer_depuis_fil() {
    let _ = app().run_on_main_thread(montrer);
}

fn cacher() {
    if !VISIBLE.swap(false, Ordering::SeqCst) {
        return;
    }
    emettre("fermer", Value::Null);
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(320));
        if !VISIBLE.load(Ordering::SeqCst) {
            if let Some(w) = fenetre() {
                let _ = w.hide();
                memoire_page(&w, true);
            }
        }
    });
}

fn basculer() {
    if VISIBLE.load(Ordering::SeqCst) { cacher() } else { ouvrir_avec_contexte() }
}

// ───────── contexte : la fenêtre que tu regardais + ce que tu y avais sélectionné ─────────
// La barre apparaît tout de suite sans prendre le focus ; l'outil lit la fenêtre au premier plan et sa
// sélection (Ctrl+C puis presse-papiers remis), puis la barre prend le focus. ~0,3 s.
fn ouvrir_avec_contexte() {
    let exe = FEN.lock().unwrap().contexte_exe.clone();
    let Some(exe) = exe else { return montrer() };
    let Some(w) = fenetre() else { return };
    memoire_page(&w, false);
    moteur::reveiller();
    placer(&w);
    VISIBLE.store(true, Ordering::SeqCst);
    FEN.lock().unwrap().a_eu_focus = false;
    afficher_sans_focus(&w);
    emettre("ouvrir", Value::Null);
    std::thread::spawn(move || {
        let args: Vec<&str> = if conf_bool("lireSelection", true) { vec!["--selection"] } else { vec![] };
        let r = lancer(&exe, &args, Duration::from_millis(1500));
        if let Ok(c) = serde_json::from_str::<Value>(r.out.trim()) {
            let texte: String = c["texte"].as_str().unwrap_or("").trim().chars().take(30000).collect();
            let fichiers: Vec<Value> = c["fichiers"].as_array().cloned().unwrap_or_default().into_iter().take(20).collect();
            emettre("contexte", json!({ "titre": c["titre"].as_str().unwrap_or(""), "programme": c["programme"].as_str().unwrap_or(""), "texte": texte, "fichiers": fichiers }));
        }
        if !VISIBLE.load(Ordering::SeqCst) {
            return;
        }
        let _ = app().run_on_main_thread(|| {
            if let Some(w) = fenetre() {
                prendre_focus(&w);
            }
            coucou();
        });
    });
}

/// clic ailleurs = la barre s'en va. Si la souris bouge juste après (on attrape un fichier pour le glisser
/// dans la barre), elle reste ouverte tant que la souris bouge et se rapproche.
fn surveiller_focus() {
    std::thread::spawn(|| {
        let (mut perdu, mut p0, mut p_der, mut dernier_mouv, mut bouge) = (0u64, (0.0, 0.0), (0.0, 0.0), 0u64, false);
        loop {
            std::thread::sleep(Duration::from_millis(80));
            let glisse = FEN.lock().unwrap().glisse;
            if !VISIBLE.load(Ordering::SeqCst) || glisse {
                perdu = 0;
                continue;
            }
            let Some(w) = fenetre() else { continue };
            if w.is_focused().unwrap_or(false) {
                FEN.lock().unwrap().a_eu_focus = true;
                perdu = 0;
                continue;
            }
            if !FEN.lock().unwrap().a_eu_focus {
                continue;
            }
            let c = app().cursor_position().unwrap_or(PhysicalPosition::new(0.0, 0.0));
            let p = (c.x, c.y);
            let t = maintenant_ms();
            if perdu == 0 {
                perdu = t;
                p0 = p;
                p_der = p;
                dernier_mouv = t;
                bouge = false;
                continue;
            }
            let echelle = w.scale_factor().unwrap_or(1.0);
            if ((p.0 - p0.0).powi(2) + (p.1 - p0.1).powi(2)).sqrt() > 8.0 * echelle {
                bouge = true;
            }
            if p != p_der {
                dernier_mouv = t;
                p_der = p;
            }
            let (pos, taille) = (w.outer_position().unwrap_or_default(), w.outer_size().unwrap_or_default());
            let dist = |q: (f64, f64)| {
                let dx = (pos.x as f64 - q.0).max(0.0).max(q.0 - pos.x as f64 - taille.width as f64);
                let dy = (pos.y as f64 - q.1).max(0.0).max(q.1 - pos.y as f64 - taille.height as f64);
                (dx * dx + dy * dy).sqrt()
            };
            if (!bouge && t - perdu > 220) || (bouge && (t - dernier_mouv > 2500 || dist(p) > dist(p0) + 60.0 * echelle)) {
                perdu = 0;
                let _ = app().run_on_main_thread(cacher);
            }
        }
    });
}

// ───────── à l'ouverture : le petit personnage (Mini, overlay du plugin pilote) sort du logo ─────────
fn preparer_perso() {
    let hooks = ressource("plugins").join("pilote").join("hooks");
    let cs = hooks.join("overlay.cs");
    if !cs.exists() {
        return;
    }
    match compiler_cs(&cs, "intro", "overlay", &["System.Drawing.dll", "System.Windows.Forms.dll"], true) {
        Ok(exe) => {
            let mut f = FEN.lock().unwrap();
            f.perso_exe = Some(exe);
            f.perso_voix = hooks.join("voix");
        }
        Err(e) => noter(format!("personnage : {}", e)),
    }
}
fn coucou() {
    if !conf_bool("coucou", true) {
        return;
    }
    let pos = {
        let mut f = FEN.lock().unwrap();
        if f.perso_exe.is_none() {
            return;
        }
        if f.pos_logo.is_none() {
            f.coucou_attente = true; // la page envoie la position du logo une fois la barre déployée
            return;
        }
        f.pos_logo
    };
    if let Some(p) = pos {
        lancer_coucou(p);
    }
}
fn lancer_coucou((x, y): (f64, f64)) {
    if !VISIBLE.load(Ordering::SeqCst) {
        return;
    }
    let Some(w) = fenetre() else { return };
    let (exe, voixd) = {
        let f = FEN.lock().unwrap();
        (f.perso_exe.clone(), f.perso_voix.clone())
    };
    let Some(exe) = exe else { return };
    let pos = w.outer_position().unwrap_or_default();
    let e = w.scale_factor().unwrap_or(1.0);
    let (px, py) = ((pos.x as f64 + x * e).round() as i64, (pos.y as f64 + y * e).round() as i64);
    let mut c = std::process::Command::new(exe);
    use std::os::windows::process::CommandExt;
    c.creation_flags(DETACHE);
    c.args(["--coucou".to_string(), voixd.to_string_lossy().to_string(), px.to_string(), py.to_string()]);
    let _ = c.spawn();
}

fn preparer_contexte() {
    let cs = ressource("contexte.cs");
    if !cs.exists() {
        return;
    }
    match compiler_cs(&cs, "outils", "contexte", &["System.Windows.Forms.dll", "System.Web.Extensions.dll"], false) {
        Ok(exe) => FEN.lock().unwrap().contexte_exe = Some(exe),
        Err(e) => noter(format!("contexte : {}", e)),
    }
}

// ───────── dictée : Win+H (saisie vocale Windows) ─────────
fn dictee_windows() {
    std::thread::spawn(|| {
        use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, KEYBD_EVENT_FLAGS};
        std::thread::sleep(Duration::from_millis(60));
        unsafe {
            keybd_event(0x5B, 0, KEYBD_EVENT_FLAGS(0), 0);
            keybd_event(0x48, 0, KEYBD_EVENT_FLAGS(0), 0);
            keybd_event(0x48, 0, KEYEVENTF_KEYUP, 0);
            keybd_event(0x5B, 0, KEYEVENTF_KEYUP, 0);
        }
    });
}

// ───────── démarrage automatique avec Windows (version installée) ─────────
fn demarrage_auto() {
    if cfg!(debug_assertions) {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    let cle = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    if let Ok((run, _)) = cle.create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run") {
        let _ = run.set_value("claude.barre", &format!("\"{}\"", exe.display()));
    }
}

// ───────── voix ─────────
struct VoixDef {
    id: &'static str,
    nom: &'static str,
    desc: &'static str,
}
const VOIX: [VoixDef; 4] = [
    VoixDef { id: "fr-FR-VivienneMultilingualNeural", nom: "Vivienne", desc: "Femme · naturelle, chaleureuse" },
    VoixDef { id: "fr-FR-RemyMultilingualNeural", nom: "Rémy", desc: "Homme · naturel, posé" },
    VoixDef { id: "fr-FR-DeniseNeural", nom: "Denise", desc: "Femme · claire, classique" },
    VoixDef { id: "fr-FR-HenriNeural", nom: "Henri", desc: "Homme · grave, classique" },
];
async fn parler(texte: String, voix: Option<String>) -> Option<String> {
    let voix = voix.unwrap_or_else(|| conf_str("voix"));
    let debit = conf_str("debitVoix");
    tauri::async_runtime::spawn_blocking(move || {
        noter(format!("dire : {}", texte.chars().take(140).collect::<String>()));
        match voix::synthese(&texte, &voix, if debit.is_empty() { "+0%" } else { &debit }) {
            Ok(mp3) => Some(base64::engine::general_purpose::STANDARD.encode(mp3)),
            Err(e) => {
                noter(format!("voix : ERREUR {}", e));
                None
            }
        }
    })
    .await
    .ok()
    .flatten()
}

// ───────── commandes de la page ─────────
#[tauri::command]
async fn taille(h: f64) {
    let (zone, hauteur) = {
        let mut f = FEN.lock().unwrap();
        f.hauteur = h.clamp(120.0, 950.0);
        (f.zone, f.hauteur)
    };
    let (Some(w), Some((_zx, zy, _zw, zh, e))) = (fenetre(), zone) else { return };
    let hp = (hauteur * e).round() as i32;
    let taille = w.outer_size().unwrap_or_default();
    if taille.height as i32 != hp {
        let pos = w.outer_position().unwrap_or_default();
        let _ = w.set_size(PhysicalSize::new(taille.width, hp as u32));
        let _ = w.set_position(PhysicalPosition::new(pos.x, zy + zh as i32 - hp));
    }
}
#[tauri::command]
async fn demander(t: Value) {
    tauri::async_runtime::spawn_blocking(move || moteur::demander(t));
}
#[tauri::command]
async fn arreter() {
    moteur::arreter_tout();
}
#[tauri::command]
async fn nouvelle() {
    moteur::nouvelle();
}
#[tauri::command]
async fn cacher_barre() {
    let _ = app().run_on_main_thread(cacher);
}
#[tauri::command]
async fn parle(v: bool) {
    FEN.lock().unwrap().parle = v;
    let _ = std::fs::write(std::env::temp_dir().join("claude-duo-claude.txt"), format!("{} {}", if v { 1 } else { 0 }, maintenant_ms()));
    noter(format!("parole {}", v));
    // la voix a fini et la barre n'a plus le focus : elle s'efface au bout de 6 s
    if !v && VISIBLE.load(Ordering::SeqCst) {
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_secs(6));
            let focus = fenetre().map(|w| w.is_focused().unwrap_or(false)).unwrap_or(true);
            if !FEN.lock().unwrap().parle && !moteur::etat_libre().0 && !focus {
                let _ = app().run_on_main_thread(cacher);
            }
        });
    }
}
#[tauri::command]
async fn perso_parle() -> f64 {
    std::fs::read_to_string(std::env::temp_dir().join("claude-duo-perso.txt"))
        .ok()
        .and_then(|t| t.trim().parse::<f64>().ok())
        .map(|f| (f - maintenant_ms() as f64).max(0.0))
        .unwrap_or(0.0)
}
#[tauri::command]
async fn dictee() {
    dictee_windows();
}
#[tauri::command]
async fn icone(url: String) {
    let Some(b64) = url.split(',').nth(1) else { return };
    let Ok(octets) = base64::engine::general_purpose::STANDARD.decode(b64) else { return };
    let Ok(img) = image::load_from_memory(&octets) else { return };
    let rgba = img.to_rgba8();
    let (l, h) = rgba.dimensions();
    if let Some(tray) = app().tray_by_id("principal") {
        let _ = tray.set_icon(Some(tauri::image::Image::new_owned(rgba.into_raw(), l, h)));
    }
}
#[tauri::command]
async fn voix(t: String) -> Option<String> {
    parler(t, None).await
}
#[tauri::command]
async fn config() -> Value {
    let liste: Vec<Value> = VOIX.iter().map(|v| json!({ "id": v.id, "nom": v.nom, "desc": v.desc })).collect();
    json!({ "raccourci": FEN.lock().unwrap().raccourci, "voixActive": conf_bool("voixActive", true), "voix": conf_str("voix"), "liste": liste, "qwenPret": false })
}
#[tauri::command]
async fn voix_essai(id: String) -> Option<String> {
    let nom = VOIX.iter().find(|v| v.id == id).map(|v| v.nom).unwrap_or("Claude");
    parler(format!("Salut, moi c'est {}. Dis-moi ce que je peux faire pour toi.", nom), Some(id)).await
}
#[tauri::command]
async fn voix_choisir(id: String) {
    conf_poser("voix", json!(id));
}
#[tauri::command]
async fn voix_active(v: bool) {
    conf_poser("voixActive", json!(v));
}
#[tauri::command]
async fn memoriser(e: Value) {
    moteur::memoriser(e);
}
#[tauri::command]
async fn demande(q: String) {
    moteur::demande(q);
}
#[tauri::command]
async fn historique() -> Value {
    moteur::historique()
}
#[tauri::command]
async fn conversation(cle: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || moteur::reprendre_conversation(&cle, 30)).await.unwrap_or(Value::Null)
}
#[tauri::command]
async fn ouvrir_capture(f: String) {
    if moteur::est_capture(&f) {
        let _ = app().opener().open_path(f, None::<&str>);
    }
}
#[tauri::command]
async fn coller_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(octets) = request.body() else { return Err("image attendue".into()) };
    let dossier = DONNEES.join("collages");
    let _ = std::fs::create_dir_all(&dossier);
    let f = dossier.join(format!("capture {}.png", chrono::Local::now().format("%d-%m %Hh%Mm%Ss")));
    std::fs::write(&f, octets).map_err(|e| e.to_string())?;
    Ok(f.to_string_lossy().to_string())
}
#[tauri::command]
async fn glisse(v: bool) {
    FEN.lock().unwrap().glisse = v;
    if !v && VISIBLE.load(Ordering::SeqCst) {
        if let Some(w) = fenetre() {
            let _ = w.set_focus();
        }
    }
}
#[tauri::command]
async fn log(t: String) {
    noter(format!("page {}", t));
}
#[tauri::command]
async fn ouvrir_lien(u: String) {
    let l = u.to_lowercase();
    if l.starts_with("http://") || l.starts_with("https://") {
        let _ = app().opener().open_url(u, None::<&str>);
    }
}
#[tauri::command]
async fn usage() {
    moteur::lire_usage_compte();
}
#[tauri::command]
async fn montrer_fichier(f: String) {
    if f.trim().is_empty() {
        return;
    }
    let c = resoudre(&f);
    if c.is_dir() {
        let _ = app().opener().open_path(c.to_string_lossy(), None::<&str>);
    } else if c.exists() {
        let _ = app().opener().reveal_item_in_dir(&c);
    } else if let Some(p) = c.parent().filter(|p| p.exists()) {
        let _ = app().opener().open_path(p.to_string_lossy(), None::<&str>);
    }
}
#[tauri::command]
async fn pos_logo(x: f64, y: f64) {
    let attente = {
        let mut f = FEN.lock().unwrap();
        f.pos_logo = Some((x, y));
        std::mem::replace(&mut f.coucou_attente, false)
    };
    if attente {
        lancer_coucou((x, y));
    }
}
#[tauri::command]
async fn etat_connexion() -> Value {
    installation::etat_connexion()
}
#[tauri::command]
async fn se_connecter() {
    installation::se_connecter();
}
#[tauri::command]
async fn code_connexion(code: String) {
    installation::code_connexion(&code);
}
#[tauri::command]
async fn reessayer() {
    std::thread::spawn(installation::preparer);
}

// ───────── icône près de l'horloge ─────────
pub fn construire_menu() {
    let Some(a) = APP.get() else { return };
    let a2 = a.clone();
    let _ = a.run_on_main_thread(move || {
        let r = (|| -> tauri::Result<Menu<tauri::Wry>> {
            let racc = FEN.lock().unwrap().raccourci.replace("Control", "Ctrl").replace("Space", "Espace");
            let m = Menu::new(&a2)?;
            if let Some((v, _)) = maj::PRETE.lock().unwrap().clone() {
                m.append(&MenuItem::with_id(&a2, "maj", format!("✨ Installer la nouvelle version ({})", v), true, None::<&str>)?)?;
                m.append(&PredefinedMenuItem::separator(&a2)?)?;
            }
            m.append(&MenuItem::with_id(&a2, "ouvrir", format!("Ouvrir ({})", racc), true, None::<&str>)?)?;
            m.append(&MenuItem::with_id(&a2, "voix", "Choisir la voix…", true, None::<&str>)?)?;
            m.append(&MenuItem::with_id(&a2, "nouvelle", "Nouvelle conversation", true, None::<&str>)?)?;
            m.append(&CheckMenuItem::with_id(&a2, "coucou", "Petit Claude à l'ouverture", true, conf_bool("coucou", true), None::<&str>)?)?;
            m.append(&PredefinedMenuItem::separator(&a2)?)?;
            if !distant::lien().is_empty() {
                m.append(&MenuItem::with_id(&a2, "lien", "Copier le lien du téléphone", true, None::<&str>)?)?;
            }
            m.append(&MenuItem::with_id(&a2, "quitter", "Quitter", true, None::<&str>)?)?;
            Ok(m)
        })();
        if let (Ok(m), Some(t)) = (r, a2.tray_by_id("principal")) {
            let _ = t.set_menu(Some(m));
            let racc = FEN.lock().unwrap().raccourci.replace("Control", "Ctrl").replace("Space", "Espace");
            let _ = t.set_tooltip(Some(format!("Hey Claude · {}", racc)));
        }
    });
}

pub fn quitter_app() {
    moteur::quitter();
    distant::arreter_dictee();
    if let Some(a) = APP.get() {
        a.exit(0);
    }
}

fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_app, _args, _cwd| {
            montrer();
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            taille, demander, arreter, nouvelle, cacher_barre, parle, perso_parle, dictee, icone, voix, config, voix_essai, voix_choisir,
            voix_active, memoriser, demande, historique, conversation, ouvrir_capture, coller_image, glisse, log, ouvrir_lien, usage,
            montrer_fichier, pos_logo, etat_connexion, se_connecter, code_connexion, reessayer
        ])
        .setup(|a| {
            let h = a.handle().clone();
            let _ = APP.set(h.clone());
            if let Ok(r) = h.path().resource_dir() {
                *RESSOURCES.lock().unwrap() = r;
            }
            noter(format!("démarrage Hey Claude {} (Rust)", env!("CARGO_PKG_VERSION")));
            demarrer_messager(h.clone());

            // raccourci global (Ctrl+Espace, sinon celui de secours)
            for r in [conf_str("raccourci"), conf_str("raccourciSecours")] {
                if r.is_empty() {
                    continue;
                }
                let ok = h.global_shortcut().on_shortcut(r.as_str(), |_a, _s, ev| {
                    if ev.state() == ShortcutState::Pressed {
                        basculer();
                    }
                });
                match ok {
                    Ok(()) => {
                        FEN.lock().unwrap().raccourci = r.clone();
                        break;
                    }
                    Err(e) => noter(format!("raccourci {} : {}", r, e)),
                }
            }

            let icone = h.default_window_icon().cloned();
            let mut tb = TrayIconBuilder::with_id("principal")
                .tooltip("Hey Claude")
                .show_menu_on_left_click(false)
                .on_menu_event(|a, ev| match ev.id().as_ref() {
                    "maj" => {
                        std::thread::spawn(maj::installer);
                    }
                    "ouvrir" => montrer(),
                    "voix" => {
                        montrer();
                        std::thread::spawn(|| {
                            std::thread::sleep(Duration::from_millis(350));
                            emettre("panneau-voix", Value::Null);
                        });
                    }
                    "nouvelle" => {
                        std::thread::spawn(moteur::nouvelle);
                    }
                    "coucou" => {
                        conf_poser("coucou", json!(!conf_bool("coucou", true)));
                    }
                    "lien" => {
                        let _ = a.clipboard().write_text(distant::lien());
                    }
                    "quitter" => quitter_app(),
                    _ => {}
                })
                .on_tray_icon_event(|_t, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        montrer();
                    }
                });
            if let Some(i) = icone {
                tb = tb.icon(i);
            }
            tb.build(a)?;

            if let Some(w) = h.get_webview_window("main") {
                let _ = w.set_always_on_top(true);
                w.on_window_event(|ev| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                        api.prevent_close();
                        cacher();
                    }
                });
            }

            distant::demarrer();
            construire_menu();
            if let Some(w) = fenetre() {
                memoire_page(&w, true);
            }
            std::thread::spawn(installation::preparer);
            std::thread::spawn(preparer_perso);
            std::thread::spawn(preparer_contexte);
            std::thread::spawn(moteur::nettoyer_captures);
            moteur::veille_conversation();
            surveiller_focus();
            maj::demarrer();
            demarrage_auto();
            // auto-test (développement) : un script joué dans la page
            if let Ok(f) = std::env::var("HEY_CLAUDE_TEST_JS") {
                if let (Ok(js), Some(w)) = (std::fs::read_to_string(f), h.get_webview_window("main")) {
                    std::thread::spawn(move || {
                        std::thread::sleep(Duration::from_secs(4));
                        let _ = w.eval(&js);
                    });
                }
            }
            if std::env::args().any(|a| a == "--ouvrir") {
                std::thread::spawn(|| {
                    std::thread::sleep(Duration::from_millis(1200));
                    montrer_depuis_fil();
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Hey Claude n'a pas pu démarrer")
        .run(|_a, ev| {
            if let tauri::RunEvent::ExitRequested { api, code, .. } = ev {
                // la fenêtre cachée ne doit jamais fermer l'app ; seul « Quitter » (code donné) la ferme
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}
