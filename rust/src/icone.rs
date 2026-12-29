// L'icône à l'écran : le petit soleil de Claude, posé où l'on veut, presque invisible (10 % par défaut).
// Souris dessus : il s'éclaire. Clic : la barre s'ouvre. Clic droit : les réglages. Il se déplace en le glissant.
// Fenêtre Windows dessinée à la main, sans page web : quelques Ko, aucun calcul au repos.
use crate::outils::*;
use serde_json::json;
use std::cell::RefCell;
use std::sync::atomic::{AtomicIsize, AtomicU8, Ordering::SeqCst};
use windows::core::w;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Controls::WM_MOUSELEAVE;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
use windows::Win32::UI::WindowsAndMessaging::*;

pub const REPOS: u8 = 0;
pub const TRAVAIL: u8 = 1;
pub const FINI: u8 = 2;
static ETAT: AtomicU8 = AtomicU8::new(REPOS);
static FENETRE: AtomicIsize = AtomicIsize::new(0);
const REGLER: u32 = WM_APP + 1;
const COTE: f64 = 72.0; // fenêtre ; le soleil en occupe un peu plus de la moitié

struct Icone {
    opacite: f64, // affichée, entre 0 et 1
    disque: f64,  // fond blanc : souris dessus, ou réponse qui attend
    rotation: f64,
    survol: bool,
    prise: Option<(POINT, POINT)>, // souris et fenêtre au moment du clic
    bouge: bool,
    anime: bool,
    cachee: bool,
    dernier: u64,
}
thread_local!(static I: RefCell<Icone> = const { RefCell::new(Icone { opacite: 0.0, disque: 0.0, rotation: 0.0, survol: false, prise: None, bouge: false, anime: false, cachee: true, dernier: 0 }) });

fn prevenir() {
    let h = FENETRE.load(SeqCst);
    if h > 0 {
        unsafe {
            let _ = PostMessageW(Some(HWND(h as _)), REGLER, WPARAM(0), LPARAM(0));
        }
    }
}
pub fn etat(v: u8) {
    if ETAT.swap(v, SeqCst) != v {
        prevenir();
    }
}
/// À appeler quand un réglage change ou quand la barre s'ouvre ou se ferme.
pub fn regler() {
    if crate::VISIBLE.load(SeqCst) && ETAT.load(SeqCst) == FINI {
        ETAT.store(REPOS, SeqCst);
    }
    if conf_bool("icone", false) && FENETRE.compare_exchange(0, -1, SeqCst, SeqCst).is_ok() {
        std::thread::spawn(|| {
            if let Err(e) = unsafe { boucle() } {
                noter(format!("icône : {}", e));
            }
            FENETRE.store(0, SeqCst);
        });
    } else {
        prevenir();
    }
}

unsafe fn boucle() -> windows::core::Result<()> {
    let inst = GetModuleHandleW(None)?;
    let classe = WNDCLASSW { lpfnWndProc: Some(proc), hInstance: inst.into(), hCursor: LoadCursorW(None, IDC_HAND)?, lpszClassName: w!("HeyClaudeIcone"), ..Default::default() };
    RegisterClassW(&classe);
    // le titre commence par « Claude pilote » : le pilote n'attend pas que ce soleil arrête de bouger
    let h = CreateWindowExW(WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, w!("HeyClaudeIcone"), w!("Claude pilote, icône"), WS_POPUP, 0, 0, 10, 10, None, None, Some(inst.into()), None)?;
    FENETRE.store(h.0 as isize, SeqCst);
    placer(h, None);
    SetTimer(Some(h), 2, 2000, None);
    let _ = PostMessageW(Some(h), REGLER, WPARAM(0), LPARAM(0));
    let mut m = MSG::default();
    while GetMessageW(&mut m, None, 0, 0).as_bool() {
        let _ = TranslateMessage(&m);
        DispatchMessageW(&m);
    }
    Ok(())
}

fn cote(h: HWND) -> i32 {
    (COTE * unsafe { GetDpiForWindow(h) } as f64 / 96.0).round() as i32
}
/// Toujours entière dans la zone libre de l'écran le plus proche, et collée au bord quand elle en est tout près.
unsafe fn placer(h: HWND, voulu: Option<POINT>) {
    let c = cote(h);
    let p = voulu.or_else(|| {
        let v = CONFIG.lock().unwrap().get("iconePos").cloned()?;
        Some(POINT { x: v[0].as_i64()? as i32, y: v[1].as_i64()? as i32 })
    });
    let q = p.unwrap_or(POINT { x: 0, y: 0 });
    let ecran = if p.is_some() { MonitorFromPoint(POINT { x: q.x + c / 2, y: q.y + c / 2 }, MONITOR_DEFAULTTONEAREST) } else { MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) };
    let mut i = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    if !GetMonitorInfoW(ecran, &mut i).as_bool() {
        return;
    }
    let (z, aimant) = (i.rcWork, c / 3);
    let caler = |v: i32, a: i32, b: i32| if v < a + aimant { a } else if v > b - aimant { b } else { v };
    // jamais déplacée : à droite, un peu plus haut que le coin où s'empilent les notifications
    let (x, y) = if p.is_none() { (z.right - c, z.bottom - c * 5 / 2) } else { (caler(q.x, z.left, z.right - c), caler(q.y, z.top, z.bottom - c)) };
    let _ = SetWindowPos(h, Some(HWND_TOPMOST), x, y, c, c, SWP_NOACTIVATE);
    if voulu.is_some() {
        conf_poser("iconePos", json!([x, y]));
    }
}

fn cible() -> (f64, f64) {
    let repos = (conf_num("iconeOpacite", 10.0) / 100.0).clamp(0.05, 1.0);
    let survol = I.with_borrow(|i| i.survol || i.prise.is_some());
    match ETAT.load(SeqCst) {
        _ if survol => (1.0, 1.0),
        TRAVAIL => (repos.max(0.85), 0.0),
        FINI => (1.0, 1.0),
        _ => (repos, 0.0),
    }
}

unsafe fn regler_fenetre(h: HWND) {
    // un jeu ou une vidéo en plein écran, ou notre propre plein écran : elle n'a rien à faire là
    let occupe = SHQueryUserNotificationState().map(|s| s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE).unwrap_or(false);
    let voir = conf_bool("icone", false) && !occupe && !crate::fenetres::plein_visible();
    let cachee = I.with_borrow(|i| i.cachee);
    if !voir {
        if !cachee {
            let _ = ShowWindow(h, SW_HIDE);
            let _ = KillTimer(Some(h), 1);
            I.with_borrow_mut(|i| {
                i.cachee = true;
                i.anime = false;
                i.opacite = 0.0;
            });
        }
        return;
    }
    if cachee {
        I.with_borrow_mut(|i| i.cachee = false);
        dessiner(h);
        let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
    }
    animer(h);
}
unsafe fn animer(h: HWND) {
    I.with_borrow_mut(|i| {
        if !i.anime && !i.cachee {
            i.anime = true;
            i.dernier = maintenant_ms();
            SetTimer(Some(h), 1, 15, None);
        }
    });
}
unsafe fn pas(h: HWND) {
    let (o, d) = cible();
    let tourne = ETAT.load(SeqCst) == TRAVAIL;
    let fini = I.with_borrow_mut(|i| {
        let t = maintenant_ms();
        let dt = (t.saturating_sub(i.dernier) as f64 / 1000.0).min(0.06);
        i.dernier = t;
        let k = 1.0 - (-dt * 14.0).exp();
        i.opacite += (o - i.opacite) * k;
        i.disque += (d - i.disque) * k;
        if (o - i.opacite).abs() < 0.004 && (d - i.disque).abs() < 0.004 {
            i.opacite = o;
            i.disque = d;
        }
        if tourne {
            i.rotation += dt * 1.6;
        }
        let fini = !tourne && i.opacite == o && i.disque == d;
        if fini {
            i.anime = false;
        }
        fini
    });
    dessiner(h);
    if fini {
        let _ = KillTimer(Some(h), 1);
    }
}

// ───────── dessin ─────────
/// Le logo de la barre (sons.js) : douze rayons arrondis et un cœur.
const LONGUEURS: [f64; 12] = [1.0, 0.74, 0.9, 0.68, 0.97, 0.8, 0.7, 0.94, 0.76, 0.88, 0.7, 0.86];
fn dans_soleil(x: f64, y: f64, rayons: &[(f64, f64, f64); 12]) -> bool {
    if x * x + y * y <= 0.17 * 0.17 {
        return true;
    }
    rayons.iter().any(|&(c, s, bout)| {
        let (u, v) = (x * c + y * s, (y * c - x * s).abs());
        if (0.1..=bout).contains(&u) {
            v <= 0.085 - 0.035 * (u - 0.1) / (bout - 0.1)
        } else {
            u > bout && (u - bout).powi(2) + v * v <= 0.05 * 0.05
        }
    })
}
unsafe fn dessiner(h: HWND) {
    let n = cote(h);
    let (opacite, disque, rotation) = I.with_borrow(|i| (i.opacite, i.disque, i.rotation));
    let (c, r_soleil) = (n as f64 / 2.0, n as f64 * 0.27);
    let r_disque = n as f64 * 0.36 * (0.86 + 0.14 * disque);
    let mut rayons = [(0.0, 0.0, 0.0); 12];
    for (i, r) in rayons.iter_mut().enumerate() {
        let a = i as f64 / 12.0 * std::f64::consts::TAU + (i as f64 * 1.7).sin() * 0.06 + rotation;
        *r = (a.cos(), a.sin(), 0.86 * LONGUEURS[i]);
    }
    let ecran = GetDC(None);
    let mem = CreateCompatibleDC(Some(ecran));
    let bi = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: n, biHeight: -n, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
    let mut bits = std::ptr::null_mut();
    if let Ok(bmp) = CreateDIBSection(Some(mem), &bi, DIB_RGB_COLORS, &mut bits, None, 0) {
        let avant = SelectObject(mem, bmp.into());
        let px = std::slice::from_raw_parts_mut(bits as *mut [u8; 4], (n * n) as usize);
        for y in 0..n {
            for x in 0..n {
                let (dx, dy) = (x as f64 + 0.5 - c, y as f64 + 0.5 - c);
                let d = (dx * dx + dy * dy).sqrt();
                let mut soleil = 0.0;
                if d < r_soleil + 1.0 {
                    let mut k = 0;
                    for j in 0..16 {
                        let (sx, sy) = ((j % 4) as f64 / 4.0 - 0.375, (j / 4) as f64 / 4.0 - 0.375);
                        k += dans_soleil((dx + sx) / r_soleil, (dy + sy) / r_soleil, &rayons) as u32;
                    }
                    soleil = k as f64 / 16.0;
                }
                let blanc = (r_disque - d + 0.5).clamp(0.0, 1.0) * disque;
                let flou = n as f64 * 0.13;
                let ombre = (1.0 - ((d - r_disque + flou * 0.35).max(0.0) / flou)).clamp(0.0, 1.0).powi(2) * 0.2 * disque;
                // ombre, puis disque, puis soleil ; un voile imperceptible garde le rond cliquable entre les rayons
                let voile = if d < r_disque { 0.012 } else { 0.0 };
                let mut a = ombre.max(voile);
                let mut rvb = [0.08 * a, 0.10 * a, 0.18 * a];
                for (couleur, k) in [([1.0, 1.0, 1.0], blanc), ([0.886, 0.408, 0.235], soleil)] {
                    for q in 0..3 {
                        rvb[q] = rvb[q] * (1.0 - k) + couleur[q] * k;
                    }
                    a = a * (1.0 - k) + k;
                }
                let o = |v: f64| (v * 255.0).round().clamp(0.0, 255.0) as u8;
                px[(y * n + x) as usize] = [o(rvb[2]), o(rvb[1]), o(rvb[0]), o(a)];
            }
        }
        let (taille, origine) = (SIZE { cx: n, cy: n }, POINT::default());
        let melange = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: (opacite * 255.0).round() as u8, AlphaFormat: AC_SRC_ALPHA as u8 };
        let _ = UpdateLayeredWindow(h, Some(ecran), None, Some(&taille), Some(mem), Some(&origine), COLORREF(0), Some(&melange), ULW_ALPHA);
        SelectObject(mem, avant);
        let _ = DeleteObject(bmp.into());
    }
    let _ = DeleteDC(mem);
    ReleaseDC(None, ecran);
}

// ───────── souris ─────────
extern "system" fn proc(h: HWND, m: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        let souris = || {
            let mut p = POINT::default();
            let _ = GetCursorPos(&mut p);
            p
        };
        match m {
            REGLER => {
                regler_fenetre(h);
                return LRESULT(0);
            }
            WM_TIMER => {
                if wp.0 == 1 { pas(h) } else { regler_fenetre(h) }
                return LRESULT(0);
            }
            WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
            WM_MOUSEMOVE => {
                let deja = I.with_borrow_mut(|i| std::mem::replace(&mut i.survol, true));
                if !deja {
                    let mut t = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: h, dwHoverTime: 0 };
                    let _ = TrackMouseEvent(&mut t);
                    animer(h);
                }
                let (p, prise) = (souris(), I.with_borrow(|i| i.prise));
                if let Some((s0, f0)) = prise {
                    let (dx, dy) = (p.x - s0.x, p.y - s0.y);
                    let bouge = I.with_borrow_mut(|i| {
                        i.bouge |= dx * dx + dy * dy > 36;
                        i.bouge
                    });
                    if bouge {
                        let _ = SetWindowPos(h, None, f0.x + dx, f0.y + dy, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                    }
                }
                return LRESULT(0);
            }
            WM_MOUSELEAVE => {
                I.with_borrow_mut(|i| i.survol = false);
                animer(h);
                return LRESULT(0);
            }
            WM_LBUTTONDOWN => {
                let mut r = RECT::default();
                let _ = GetWindowRect(h, &mut r);
                let p = souris();
                I.with_borrow_mut(|i| {
                    i.prise = Some((p, POINT { x: r.left, y: r.top }));
                    i.bouge = false;
                });
                SetCapture(h);
                return LRESULT(0);
            }
            WM_LBUTTONUP => {
                let (prise, bouge) = I.with_borrow_mut(|i| (i.prise.take(), i.bouge));
                let _ = ReleaseCapture();
                if prise.is_some() {
                    if bouge {
                        let mut r = RECT::default();
                        let _ = GetWindowRect(h, &mut r);
                        placer(h, Some(POINT { x: r.left, y: r.top }));
                    } else {
                        let _ = crate::app().run_on_main_thread(crate::basculer);
                    }
                }
                animer(h);
                return LRESULT(0);
            }
            WM_CAPTURECHANGED => {
                I.with_borrow_mut(|i| i.prise = None);
            }
            WM_RBUTTONUP => {
                let _ = crate::app().run_on_main_thread(crate::ouvrir_reglages);
                return LRESULT(0);
            }
            WM_DISPLAYCHANGE | WM_DPICHANGED => {
                placer(h, None);
                dessiner(h);
                return LRESULT(0);
            }
            WM_DESTROY => PostQuitMessage(0),
            _ => {}
        }
        DefWindowProcW(h, m, wp, lp)
    }
}
