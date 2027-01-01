// Filmer une fenêtre (même derrière une autre) ou l'écran entier, et savoir quelles fenêtres viennent de Claude.
use super::encodeur::Vue;
use std::ffi::c_void;
use std::path::PathBuf;
use windows::core::{Interface, Result, BOOL, PWSTR};
use windows::Graphics::Capture::*;
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Direct3D::{D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWM_CLOAKED_SHELL, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::{ClientToScreen, MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY};
use windows::Win32::System::JobObjects::*;
use windows::Win32::System::Threading::*;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
use windows::Win32::UI::WindowsAndMessaging::*;

// ───────── ce que Claude a lancé : tout ce qui descend de lui reste marqué, même quand le lanceur a disparu ─────────
pub struct Marque(isize);
unsafe impl Send for Marque {}
impl Marque {
    pub fn poser(processus: *mut c_void) -> Option<Marque> {
        unsafe {
            let j = CreateJobObjectW(None, None).ok()?;
            if AssignProcessToJobObject(j, HANDLE(processus)).is_err() {
                let _ = CloseHandle(j);
                return None;
            }
            Some(Marque(j.0 as isize))
        }
    }
    pub fn processus(&self) -> Vec<u32> {
        #[repr(C)]
        struct Liste {
            total: u32,
            n: u32,
            ids: [usize; 2048],
        }
        let mut l = Box::new(Liste { total: 0, n: 0, ids: [0; 2048] });
        unsafe {
            let _ = QueryInformationJobObject(Some(HANDLE(self.0 as _)), JobObjectBasicProcessIdList, &mut *l as *mut _ as _, size_of::<Liste>() as u32, None);
        }
        l.ids[..(l.n as usize).min(2048)].iter().map(|x| *x as u32).collect()
    }
}
impl Drop for Marque {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(HANDLE(self.0 as _));
        }
    }
}

#[link(name = "ntdll")]
extern "system" {
    fn NtQueryInformationProcess(p: HANDLE, quoi: u32, ou: *mut c_void, taille: u32, lu: *mut u32) -> i32;
}
/// le programme (sans .exe, en minuscules) et la ligne qui l'a lancé
pub fn programme(pid: u32) -> Option<(String, String)> {
    unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut nom = [0u16; 1024];
        let mut n = nom.len() as u32;
        let chemin = QueryFullProcessImageNameW(p, PROCESS_NAME_WIN32, PWSTR(nom.as_mut_ptr()), &mut n).map(|_| String::from_utf16_lossy(&nom[..n as usize]));
        let mut b = vec![0u64; 9000];
        let mut lu = 0;
        let ligne = if NtQueryInformationProcess(p, 60, b.as_mut_ptr() as _, (b.len() * 8) as u32, &mut lu) >= 0 {
            let u = &*(b.as_ptr() as *const UNICODE_STRING);
            String::from_utf16_lossy(std::slice::from_raw_parts(u.Buffer.0, u.Length as usize / 2))
        } else {
            String::new()
        };
        let _ = CloseHandle(p);
        let nom = PathBuf::from(chemin.ok()?).file_stem()?.to_string_lossy().to_lowercase();
        Some((nom, ligne))
    }
}

// ───────── les fenêtres ouvertes ─────────
#[derive(Clone, Debug)]
pub struct Ouverte {
    pub h: isize,
    pub pid: u32,
    pub titre: String,
    pub aire: i64,
}
unsafe extern "system" fn une(h: HWND, l: LPARAM) -> BOOL {
    unsafe {
        let v = &mut *(l.0 as *mut Vec<Ouverte>);
        let mut pid = 0;
        GetWindowThreadProcessId(h, Some(&mut pid));
        if pid == std::process::id() {
            return true.into(); // les nôtres : lire leur titre ferait attendre la page
        }
        let style = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
        let mut cache = 0u32;
        let _ = DwmGetWindowAttribute(h, DWMWA_CLOAKED, &mut cache as *mut _ as _, 4);
        let mut r = RECT::default();
        if !IsWindowVisible(h).as_bool() || style & WS_EX_TOOLWINDOW.0 != 0 || (cache != 0 && !(cache == DWM_CLOAKED_SHELL && super::bureau::chez_nous(h.0 as isize))) || GetWindowRect(h, &mut r).is_err() {
            return true.into();
        }
        let (la, ha) = ((r.right - r.left) as i64, (r.bottom - r.top) as i64);
        let mut classe = [0u16; 128];
        let n = GetClassNameW(h, &mut classe) as usize;
        let classe = String::from_utf16_lossy(&classe[..n]);
        // les consoles : leur texte est déjà montré, en mieux
        if (!IsIconic(h).as_bool() && (la < 280 || ha < 200)) || matches!(classe.as_str(), "ConsoleWindowClass" | "CASCADIA_HOSTING_WINDOW_CLASS" | "PseudoConsoleWindow" | "Progman" | "WorkerW" | "Shell_TrayWnd") {
            return true.into();
        }
        let mut t = [0u16; 400];
        let n = GetWindowTextW(h, &mut t) as usize;
        v.push(Ouverte { h: h.0 as isize, pid, titre: String::from_utf16_lossy(&t[..n]).trim().to_string(), aire: la * ha });
        true.into()
    }
}
pub fn fenetres() -> Vec<Ouverte> {
    let mut v: Vec<Ouverte> = vec![];
    unsafe {
        let _ = EnumWindows(Some(une), LPARAM(&mut v as *mut _ as isize));
    }
    v
}
/// l'utilisateur s'en sert en ce moment : elle est devant, et le clavier ou la souris viennent de bouger
pub fn en_main(h: isize) -> bool {
    unsafe {
        let mut i = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        GetForegroundWindow().0 as isize == h && GetLastInputInfo(&mut i).as_bool() && GetTickCount().wrapping_sub(i.dwTime) < 1500
    }
}
pub fn titre(h: isize) -> String {
    let mut t = [0u16; 400];
    let n = unsafe { GetWindowTextW(HWND(h as _), &mut t) } as usize;
    String::from_utf16_lossy(&t[..n]).trim().to_string()
}

// ───────── l'image d'une fenêtre, directement de la carte graphique ─────────
const COTE_MAX: u32 = 1920;
pub struct Prise {
    h: Option<HWND>, // None : l'écran entier
    dev: ID3D11Device,
    ctx: ID3D11DeviceContext,
    autre: IDirect3DDevice,
    bassin: Direct3D11CaptureFramePool,
    seance: GraphicsCaptureSession,
    taille: SizeInt32,
    etages: Option<(ID3D11Texture2D, ID3D11ShaderResourceView, ID3D11Texture2D, u32, u32, u32)>, // réduite par la carte, puis lue : largeur, hauteur, étage
}
unsafe impl Send for Prise {}

impl Prise {
    /// `h` None : l'écran principal
    pub fn ouvrir(h: Option<isize>, souris: bool) -> Result<Prise> {
        unsafe {
            let h = h.map(|h| HWND(h as _));
            let (mut dev, mut ctx) = (None, None);
            let mut creer = |quoi| D3D11CreateDevice(None, quoi, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT, None, D3D11_SDK_VERSION, Some(&mut dev), None, Some(&mut ctx));
            if creer(D3D_DRIVER_TYPE_HARDWARE).is_err() {
                creer(D3D_DRIVER_TYPE_WARP)?;
            }
            let (dev, ctx): (ID3D11Device, ID3D11DeviceContext) = (dev.unwrap(), ctx.unwrap());
            let autre: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dev.cast::<IDXGIDevice>()?)?.cast()?;
            let usine = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
            let quoi: GraphicsCaptureItem = match h {
                Some(h) => usine.CreateForWindow(h)?,
                None => usine.CreateForMonitor(MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY))?,
            };
            let taille = quoi.Size()?;
            let bassin = Direct3D11CaptureFramePool::CreateFreeThreaded(&autre, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, taille)?;
            let seance = bassin.CreateCaptureSession(&quoi)?;
            // sans le cadre jaune que Windows dessine autour de ce qui est filmé
            if let Ok(d) = GraphicsCaptureAccess::RequestAccessAsync(GraphicsCaptureAccessKind::Borderless) {
                let _ = d.get();
            }
            let _ = seance.SetIsBorderRequired(false);
            let _ = seance.SetIsCursorCaptureEnabled(souris);
            seance.StartCapture()?;
            Ok(Prise { h, dev, ctx, autre, bassin, seance, taille, etages: None })
        }
    }
    pub fn finie(&self) -> bool {
        self.h.is_some_and(|h| unsafe { !IsWindow(Some(h)).as_bool() || !IsWindowVisible(h).as_bool() })
    }
    /// l'intérieur de la fenêtre, sans sa barre de titre
    fn dedans(&self, l: u32, h: u32) -> (u32, u32, u32, u32) {
        let tout = (0, 0, l, h);
        let Some(f) = self.h else { return tout };
        unsafe {
            let (mut c, mut b, mut o) = (RECT::default(), RECT::default(), POINT::default());
            if GetClientRect(f, &mut c).is_err() || !ClientToScreen(f, &mut o).as_bool() || DwmGetWindowAttribute(f, DWMWA_EXTENDED_FRAME_BOUNDS, &mut b as *mut _ as _, size_of::<RECT>() as u32).is_err() {
                return tout;
            }
            let (x, y) = ((o.x - b.left).max(0) as u32, (o.y - b.top).max(0) as u32);
            let (cl, ch) = ((c.right.max(0) as u32).min(l.saturating_sub(x)), (c.bottom.max(0) as u32).min(h.saturating_sub(y)));
            if cl < 64 || ch < 64 { tout } else { (x, y, cl, ch) }
        }
    }
    /// la dernière image arrivée, s'il y en a une nouvelle
    pub fn image(&mut self) -> Option<Vue> {
        let mut derniere = None;
        while let Ok(f) = self.bassin.TryGetNextFrame() {
            derniere = Some(f);
        }
        let f = derniere?;
        let t = f.ContentSize().ok()?;
        if t != self.taille && t.Width > 0 && t.Height > 0 {
            self.taille = t;
            let _ = self.bassin.Recreate(&self.autre, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, t);
            return None; // l'image suivante aura la bonne taille
        }
        self.lire(&f).ok()
    }
    fn lire(&mut self, f: &Direct3D11CaptureFrame) -> Result<Vue> {
        unsafe {
            let src: ID3D11Texture2D = f.Surface()?.cast::<IDirect3DDxgiInterfaceAccess>()?.GetInterface()?;
            let mut d = D3D11_TEXTURE2D_DESC::default();
            src.GetDesc(&mut d);
            let (x, y, l, h) = self.dedans(d.Width.min(self.taille.Width as u32), d.Height.min(self.taille.Height as u32));
            // une taille que la vidéo accepte, même réduite de moitié
            let mut etage = 0;
            while (l.max(h) >> etage) > COTE_MAX {
                etage += 1;
            }
            let pas = 2 << etage;
            let (l, h) = (l / pas * pas, h / pas * pas);
            if self.etages.as_ref().is_none_or(|e| (e.3, e.4, e.5) != (l, h, etage)) {
                let mut t = D3D11_TEXTURE2D_DESC { Width: l, Height: h, MipLevels: etage + 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM, SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_DEFAULT, BindFlags: (D3D11_BIND_SHADER_RESOURCE.0 | D3D11_BIND_RENDER_TARGET.0) as u32, CPUAccessFlags: 0, MiscFlags: D3D11_RESOURCE_MISC_GENERATE_MIPS.0 as u32 };
                let (mut a, mut vue, mut b) = (None, None, None);
                self.dev.CreateTexture2D(&t, None, Some(&mut a))?;
                let a = a.unwrap();
                self.dev.CreateShaderResourceView(&a, None, Some(&mut vue))?;
                t = D3D11_TEXTURE2D_DESC { Width: l >> etage, Height: h >> etage, MipLevels: 1, Usage: D3D11_USAGE_STAGING, BindFlags: 0, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, MiscFlags: 0, ..t };
                self.dev.CreateTexture2D(&t, None, Some(&mut b))?;
                self.etages = Some((a, vue.unwrap(), b.unwrap(), l, h, etage));
            }
            let (a, vue, b, ..) = self.etages.as_ref().unwrap();
            self.ctx.CopySubresourceRegion(a, 0, 0, 0, 0, &src, 0, Some(&D3D11_BOX { left: x, top: y, front: 0, right: x + l, bottom: y + h, back: 1 }));
            if etage > 0 {
                self.ctx.GenerateMips(vue);
            }
            self.ctx.CopySubresourceRegion(b, 0, 0, 0, 0, a, etage, None);
            let mut m = D3D11_MAPPED_SUBRESOURCE::default();
            self.ctx.Map(b, 0, D3D11_MAP_READ, 0, Some(&mut m))?;
            let (l, h) = ((l >> etage) as usize, (h >> etage) as usize);
            let mut px = Vec::with_capacity(l * h * 4);
            for y in 0..h {
                px.extend_from_slice(std::slice::from_raw_parts((m.pData as *const u8).add(y * m.RowPitch as usize), l * 4));
            }
            self.ctx.Unmap(b, 0);
            Ok(Vue { l, h, px })
        }
    }
}
impl Drop for Prise {
    fn drop(&mut self) {
        let _ = self.seance.Close();
        let _ = self.bassin.Close();
    }
}
