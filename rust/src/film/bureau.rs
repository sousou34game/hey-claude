// Le bureau de Claude : tout ce qu'il ouvre pour ses essais va sur un second bureau Windows, et y tourne pendant que
// l'utilisateur garde le sien. Rien n'y est caché : Windows+Tab le montre, et une fenêtre revient quand on la demande.
// Windows ne documente pas ces appels : si un jour ils changent, rien n'est déplacé et tout marche comme avant.
use crate::outils::*;
use std::collections::HashSet;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering::SeqCst};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use windows::core::{IUnknown, Interface, BOOL, GUID, HRESULT, HSTRING};
use windows::Win32::Foundation::*;
use windows::Win32::System::Com::*;
use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::Shell::{IVirtualDesktopManager, VirtualDesktopManager};
use windows::Win32::UI::WindowsAndMessaging::*;

const COQUILLE: GUID = GUID::from_u128(0xc2f03a33_21f5_47fa_b4bb_156362a2f239);
const SERVICES: GUID = GUID::from_u128(0x6d5140c1_7436_11ce_8034_00aa006009fa);
const GERANT: GUID = GUID::from_u128(0xc5e0cdca_7b6e_41b2_9fc4_d93975cc467b);
const I_GERANT: GUID = GUID::from_u128(0x53f5ca0b_158f_4124_900c_057158060b27);
const I_VUES: GUID = GUID::from_u128(0x1841c6d7_4f9d_42c0_af41_8747538f10e5);

/// la n-ième fonction d'un objet de Windows
macro_rules! appel {
    ($o:expr, $n:expr, ($($t:ty),*), $($a:expr),*) => {{
        let o = $o.as_raw();
        let f: unsafe extern "system" fn(*mut c_void, $($t),*) -> HRESULT = std::mem::transmute(*(*(o as *const *const *const c_void)).add($n));
        f(o, $($a),*)
    }};
}
type Sortie = *mut *mut c_void;
fn recu(r: HRESULT, p: *mut c_void) -> Option<IUnknown> {
    (r.is_ok() && !p.is_null()).then(|| unsafe { IUnknown::from_raw(p) })
}

struct Bureaux {
    gerant: IUnknown,
    vues: IUnknown,
}
impl Bureaux {
    fn ouvrir() -> Option<Bureaux> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let s: IUnknown = CoCreateInstance(&COQUILLE, None, CLSCTX_LOCAL_SERVER).ok()?;
            let mut p = std::ptr::null_mut();
            let s = recu(s.query(&SERVICES, &mut p), p)?;
            let demander = |quoi: &GUID, i: &GUID| {
                let mut p = std::ptr::null_mut();
                recu(appel!(s, 3, (*const GUID, *const GUID, Sortie), quoi, i, &mut p), p)
            };
            Some(Bureaux { gerant: demander(&GERANT, &I_GERANT)?, vues: demander(&I_VUES, &I_VUES)? })
        }
    }
    fn courant(&self) -> Option<IUnknown> {
        let mut p = std::ptr::null_mut();
        unsafe { recu(appel!(self.gerant, 6, (Sortie), &mut p), p) }
    }
    fn trouver(&self, g: &GUID) -> Option<IUnknown> {
        let mut p = std::ptr::null_mut();
        unsafe { recu(appel!(self.gerant, 14, (*const GUID, Sortie), g, &mut p), p) }
    }
    fn creer(&self) -> Option<IUnknown> {
        let mut p = std::ptr::null_mut();
        unsafe {
            let b = recu(appel!(self.gerant, 11, (Sortie), &mut p), p)?;
            let nom = HSTRING::from("Claude");
            let _ = appel!(self.gerant, 16, (*mut c_void, *mut c_void), b.as_raw(), std::mem::transmute_copy(&nom));
            Some(b)
        }
    }
    fn deplacer(&self, h: isize, ou: &IUnknown) -> bool {
        let mut p = std::ptr::null_mut();
        unsafe {
            let Some(v) = recu(appel!(self.vues, 6, (HWND, Sortie), HWND(h as _), &mut p), p) else { return false };
            appel!(self.gerant, 4, (*mut c_void, *mut c_void), v.as_raw(), ou.as_raw()).is_ok()
        }
    }
    fn enlever(&self, b: &IUnknown, repli: &IUnknown) -> bool {
        unsafe { appel!(self.gerant, 13, (*mut c_void, *mut c_void), b.as_raw(), repli.as_raw()).is_ok() }
    }
    fn aller(&self, b: &IUnknown) -> bool {
        unsafe { appel!(self.gerant, 9, (*mut c_void), b.as_raw()).is_ok() }
    }
}
fn nom(b: &IUnknown) -> Option<GUID> {
    let mut g = GUID::zeroed();
    unsafe { appel!(b, 4, (*mut GUID), &mut g).is_ok().then_some(g) }
}

// ───────── le nôtre ─────────
static NOTRE: LazyLock<Mutex<Option<GUID>>> = LazyLock::new(|| Mutex::new(std::fs::read_to_string(DONNEES.join("bureau.txt")).ok().and_then(|t| u128::from_str_radix(t.trim(), 16).ok()).map(GUID::from_u128)));
fn retenir(n: &mut Option<GUID>, g: Option<GUID>) {
    *n = g;
    let f = DONNEES.join("bureau.txt");
    let _ = match g {
        Some(g) => std::fs::write(f, format!("{:032x}", g.to_u128())),
        None => std::fs::remove_file(f),
    };
}
/// le bureau où se trouve une fenêtre
fn bureau_de(h: isize) -> Option<GUID> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let m: IVirtualDesktopManager = CoCreateInstance(&VirtualDesktopManager, None, CLSCTX_INPROC_SERVER).ok()?;
        m.GetWindowDesktopId(HWND(h as _)).ok().filter(|g| *g != GUID::zeroed())
    }
}
pub fn chez_nous(h: isize) -> bool {
    let n = *NOTRE.lock().unwrap();
    n.is_some() && bureau_de(h) == n
}
pub fn permis() -> bool {
    conf_bool("bureauApart", false)
}
/// la fenêtre part sur le bureau de Claude, ouvert s'il le faut ; l'utilisateur ne change pas de bureau
pub fn ranger(h: isize) -> bool {
    let Some(w) = Bureaux::ouvrir() else { return false };
    let mut n = NOTRE.lock().unwrap();
    let la = n.and_then(|g| w.trouver(&g));
    let b = match la {
        Some(b) => b,
        None => {
            let Some(b) = w.creer() else { return false };
            retenir(&mut n, nom(&b));
            b
        }
    };
    w.deplacer(h, &b)
}
/// la fenêtre vient sur le bureau où est l'utilisateur
pub fn ramener(h: isize) -> bool {
    let Some(w) = Bureaux::ouvrir() else { return false };
    let Some(c) = w.courant() else { return false };
    w.deplacer(h, &c) && unsafe {
        let _ = SetForegroundWindow(HWND(h as _));
        true
    }
}
/// plus rien dessus : il disparaît
pub fn fermer_si_vide() {
    let mut n = NOTRE.lock().unwrap();
    let Some(g) = *n else { return };
    unsafe extern "system" fn une(h: HWND, l: LPARAM) -> BOOL {
        unsafe {
            let (g, oui) = &mut *(l.0 as *mut (GUID, bool));
            if IsWindowVisible(h).as_bool() && bureau_de(h.0 as isize) == Some(*g) {
                *oui = true;
            }
            (!*oui).into()
        }
    }
    let mut vu = (g, false);
    unsafe {
        let _ = EnumWindows(Some(une), LPARAM(&mut vu as *mut _ as isize));
    }
    if vu.1 {
        return;
    }
    let Some(w) = Bureaux::ouvrir() else { return };
    let (Some(b), Some(c)) = (w.trouver(&g), w.courant()) else {
        return retenir(&mut n, None);
    };
    // l'utilisateur est allé y voir : on attend qu'il soit revenu
    if nom(&c) != Some(g) && w.enlever(&b, &c) {
        retenir(&mut n, None);
    }
}

// ───────── dès qu'une fenêtre de Claude apparaît ─────────
/// la fenêtre que l'utilisateur avait devant lui
static DEVANT: AtomicIsize = AtomicIsize::new(0);
/// la toute dernière fenêtre passée devant, même la barre des tâches
static DERNIERE: AtomicIsize = AtomicIsize::new(0);
/// l'utilisateur est allé de lui-même sur le bureau de Claude
static VISITE: AtomicBool = AtomicBool::new(false);
static EN_ROUTE: LazyLock<Mutex<HashSet<isize>>> = LazyLock::new(Default::default);

/// une vraie fenêtre, pas un menu ni une bulle
fn vraie(h: HWND) -> bool {
    unsafe {
        let (style, plus) = (GetWindowLongPtrW(h, GWL_STYLE) as u32, GetWindowLongPtrW(h, GWL_EXSTYLE) as u32);
        style & WS_CHILD.0 == 0 && plus & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) == 0 && GetWindow(h, GW_OWNER).is_err() && GetAncestor(h, GA_ROOT) == h
    }
}
/// une pièce de Windows lui-même : barre des tâches, vue des bureaux, Alt+Tab
fn de_windows(h: isize) -> bool {
    let mut c = [0u16; 64];
    let n = unsafe { GetClassNameW(HWND(h as _), &mut c) } as usize;
    matches!(String::from_utf16_lossy(&c[..n]).as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "XamlExplorerHostIslandWindow" | "MultitaskingViewFrame" | "TaskListThumbnailWnd" | "ForegroundStaging" | "Windows.UI.Core.CoreWindow")
}
/// il a choisi d'y aller : touche Windows enfoncée, ou passage par la barre des tâches ou la vue des bureaux
fn voulu() -> bool {
    unsafe { [VK_LWIN, VK_RWIN].iter().any(|k| GetAsyncKeyState(k.0 as i32) < 0) || de_windows(DERNIERE.load(SeqCst)) }
}
/// le clavier, et l'écran s'il a suivi, retournent à la fenêtre de l'utilisateur
fn rendre_la_main(h: isize) {
    let avant = DEVANT.load(SeqCst);
    if avant == 0 || avant == h || VISITE.load(SeqCst) {
        return;
    }
    let notre = *NOTRE.lock().unwrap();
    if let (Some(w), Some(sien)) = (notre.and_then(|_| Bureaux::ouvrir()), bureau_de(avant)) {
        if Some(sien) != notre && w.courant().and_then(|c| nom(&c)) == notre {
            if let Some(b) = w.trouver(&sien) {
                w.aller(&b);
            }
        }
    }
    unsafe {
        if GetForegroundWindow().0 as isize != h {
            return;
        }
        // Windows ne laisse passer une fenêtre devant que si l'on vient de toucher au clavier : une touche qui n'existe pas
        let touche = INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(0xE8), dwFlags: KEYEVENTF_KEYUP, ..Default::default() } } };
        SendInput(&[touche], std::mem::size_of::<INPUT>() as i32);
        let _ = SetForegroundWindow(HWND(avant as _));
    }
}
unsafe extern "system" fn vu(_: HWINEVENTHOOK, quoi: u32, h: HWND, objet: i32, _: i32, _: u32, _: u32) {
    if objet != 0 || h.0.is_null() || (quoi == EVENT_OBJECT_SHOW && !vraie(h)) {
        return;
    }
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(h, Some(&mut pid)) };
    let Some(ici) = super::de_claude(pid) else {
        if quoi == EVENT_SYSTEM_FOREGROUND {
            DERNIERE.store(h.0 as isize, SeqCst);
            if !de_windows(h.0 as isize) {
                DEVANT.store(h.0 as isize, SeqCst);
                VISITE.store(false, SeqCst);
            }
        }
        return;
    };
    let h = h.0 as isize;
    if quoi == EVENT_SYSTEM_FOREGROUND {
        if voulu() && chez_nous(h) {
            VISITE.store(true, SeqCst);
        }
        DERNIERE.store(h, SeqCst);
    }
    if !ici && vraie(HWND(h as _)) && permis() && EN_ROUTE.lock().unwrap().insert(h) {
        std::thread::spawn(move || {
            emmener(h);
            // elle peut encore se mettre en avant en finissant de s'ouvrir
            let t = Instant::now();
            while t.elapsed() < Duration::from_millis(1500) && !VISITE.load(SeqCst) {
                if unsafe { GetForegroundWindow().0 as isize == h } {
                    rendre_la_main(h);
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            EN_ROUTE.lock().unwrap().remove(&h);
        });
    }
}
/// Windows met un instant à connaître une fenêtre neuve : on insiste un peu. Le clavier d'abord, la fenêtre ensuite :
/// déplacer celle qui est devant emmènerait l'écran de l'utilisateur avec elle
pub fn emmener(h: isize) -> bool {
    let t = Instant::now();
    while t.elapsed() < Duration::from_millis(2500) && unsafe { IsWindow(Some(HWND(h as _))).as_bool() } {
        if chez_nous(h) {
            return true;
        }
        if unsafe { GetForegroundWindow().0 as isize == h } && !VISITE.load(SeqCst) {
            rendre_la_main(h);
            let u = Instant::now();
            while u.elapsed() < Duration::from_millis(60) && unsafe { GetForegroundWindow().0 as isize == h } {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        if ranger(h) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(12));
    }
    false
}
/// un seul guetteur pour toute l'appli, prévenu par Windows
pub fn guetter() {
    std::thread::spawn(|| unsafe {
        DEVANT.store(GetForegroundWindow().0 as isize, SeqCst);
        for e in [EVENT_OBJECT_SHOW, EVENT_SYSTEM_FOREGROUND] {
            let _ = SetWinEventHook(e, e, None, Some(vu), 0, 0, WINEVENT_OUTOFCONTEXT);
        }
        let mut m = MSG::default();
        while GetMessageW(&mut m, None, 0, 0).as_bool() {
            DispatchMessageW(&m);
        }
    });
}

#[cfg(test)]
pub fn actuel() -> Option<GUID> {
    Bureaux::ouvrir().and_then(|w| w.courant()).and_then(|b| nom(&b))
}
/// l'essai ne laisse jamais l'utilisateur ailleurs que chez lui
#[cfg(test)]
pub fn revenir(la: Option<GUID>) {
    if actuel() != la {
        if let (Some(w), Some(g)) = (Bureaux::ouvrir(), la) {
            w.trouver(&g).map(|b| w.aller(&b));
        }
    }
}
#[cfg(test)]
pub fn ouvert() -> bool {
    NOTRE.lock().unwrap().is_some()
}
#[cfg(test)]
pub fn devant() -> (isize, String) {
    let h = unsafe { GetForegroundWindow().0 as isize };
    (h, super::capture::titre(h))
}
