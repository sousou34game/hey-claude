// Les fichiers donnés à Claude : ceux copiés dans l'Explorateur (Ctrl+V) et leur petite image, la même que Windows montre.
// Rien n'est copié ni lu en entier : seul l'emplacement part avec la demande.
use base64::Engine;
use serde_json::{json, Value};
use std::os::windows::ffi::OsStrExt;
use windows::core::PCWSTR;
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard};
use windows::Win32::UI::Shell::{DragQueryFileW, IShellItemImageFactory, SHCreateItemFromParsingName, HDROP, SIIGBF, SIIGBF_ICONONLY, SIIGBF_THUMBNAILONLY};

const LISTE_DE_FICHIERS: u32 = 15; // CF_HDROP
const COTE: i32 = 144;

/// Les emplacements des fichiers copiés dans l'Explorateur (vide s'il n'y en a pas).
pub fn copies() -> Vec<String> {
    let mut l = vec![];
    unsafe {
        if IsClipboardFormatAvailable(LISTE_DE_FICHIERS).is_err() {
            return l;
        }
        // une autre appli tient parfois le presse-papiers un court instant
        if !(0..8).any(|i| {
            if i > 0 {
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            OpenClipboard(None).is_ok()
        }) {
            return l;
        }
        if let Ok(h) = GetClipboardData(LISTE_DE_FICHIERS) {
            let d = HDROP(h.0);
            for i in 0..DragQueryFileW(d, u32::MAX, None).min(60) {
                let mut nom = vec![0u16; DragQueryFileW(d, i, None) as usize + 1];
                let n = DragQueryFileW(d, i, Some(&mut nom)) as usize;
                l.push(String::from_utf16_lossy(&nom[..n]));
            }
        }
        let _ = CloseClipboard();
    }
    l
}

/// Ce qu'on montre d'un fichier : dossier ou non, poids, image (vraie miniature, ou icône de Windows).
pub fn apercu(chemin: &str) -> Value {
    let m = std::fs::metadata(chemin).ok();
    let dossier = m.as_ref().is_some_and(|m| m.is_dir());
    let vue = unsafe {
        let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let v = match if dossier { None } else { image(chemin, SIIGBF_THUMBNAILONLY) } {
            Some(i) => Some((i, true)),
            None => image(chemin, SIIGBF_ICONONLY).map(|i| (i, false)),
        };
        if com {
            CoUninitialize();
        }
        v
    };
    let (src, photo) = vue.map_or((None, false), |(i, p)| (Some(i), p));
    json!({ "existe": m.is_some(), "dossier": dossier, "poids": m.map_or(0, |m| m.len()), "image": src, "photo": photo })
}

unsafe fn image(chemin: &str, genre: SIIGBF) -> Option<String> {
    let nom: Vec<u16> = std::ffi::OsStr::new(chemin).encode_wide().chain([0]).collect();
    let f: IShellItemImageFactory = SHCreateItemFromParsingName(PCWSTR(nom.as_ptr()), None).ok()?;
    let bmp = f.GetImage(SIZE { cx: COTE, cy: COTE }, genre).ok()?;
    let r = png(bmp);
    let _ = DeleteObject(bmp.into());
    r
}

unsafe fn png(bmp: HBITMAP) -> Option<String> {
    let mut b = BITMAP::default();
    if GetObjectW(bmp.into(), size_of::<BITMAP>() as i32, Some(&mut b as *mut _ as _)) == 0 || b.bmWidth <= 0 || b.bmHeight <= 0 {
        return None;
    }
    let (l, h) = (b.bmWidth, b.bmHeight);
    let mut px = vec![0u8; (l * h * 4) as usize];
    let mut bi = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: l, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
    let ecran = GetDC(None);
    let lu = GetDIBits(ecran, bmp, 0, h as u32, Some(px.as_mut_ptr() as _), &mut bi, DIB_RGB_COLORS);
    ReleaseDC(None, ecran);
    if lu != h {
        return None;
    }
    // bleu, vert, rouge déjà multipliés par la transparence → rouge, vert, bleu francs ; sans transparence du tout : opaque
    let opaque = px.chunks_exact(4).all(|p| p[3] == 0);
    for p in px.chunks_exact_mut(4) {
        p.swap(0, 2);
        if opaque {
            p[3] = 255;
        } else if p[3] > 0 && p[3] < 255 {
            for c in 0..3 {
                p[c] = (p[c] as u32 * 255 / p[3] as u32).min(255) as u8;
            }
        }
    }
    let mut o = std::io::Cursor::new(vec![]);
    image::RgbaImage::from_raw(l as u32, h as u32, px)?.write_to(&mut o, image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(o.into_inner())))
}
