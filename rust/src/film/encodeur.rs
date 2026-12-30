// Un film MP4 (H.264) écrit image par image avec ce que Windows sait déjà faire, sans rien installer.
// Chaque image porte son heure : une image qui ne bouge pas ne coûte rien.
use std::path::{Path, PathBuf};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::OnceLock;
use std::thread::JoinHandle;
use windows::core::{Result, HSTRING};
use windows::Win32::Media::MediaFoundation::*;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

pub struct Encodeur {
    ecrit: IMFSinkWriter,
    flux: u32,
    attente: Option<(Vec<u8>, i64)>, // une image attend la suivante : c'est elle qui donne sa durée
}

/// à appeler une fois par fil qui filme
pub fn preparer_fil() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    static MF: OnceLock<()> = OnceLock::new();
    MF.get_or_init(|| unsafe {
        let _ = MFStartup(MF_VERSION, MFSTARTUP_LITE);
    });
}
const fn deux(a: u32, b: u32) -> u64 {
    ((a as u64) << 32) | b as u64
}

impl Encodeur {
    pub fn ouvrir(f: &Path, l: u32, h: u32) -> Result<Self> {
        // la puce vidéo de la carte graphique d'abord, sinon le processeur
        Self::essayer(f, l, h, true).or_else(|_| Self::essayer(f, l, h, false))
    }
    fn essayer(f: &Path, l: u32, h: u32, puce: bool) -> Result<Self> {
        unsafe {
            let mut a = None;
            MFCreateAttributes(&mut a, 3)?;
            let a = a.unwrap();
            a.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, puce as u32)?;
            a.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1)?;
            let ecrit = MFCreateSinkWriterFromURL(&HSTRING::from(f), None, &a)?;
            let commun = |t: &IMFMediaType| -> Result<()> {
                t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
                t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
                t.SetUINT64(&MF_MT_FRAME_SIZE, deux(l, h))?;
                t.SetUINT64(&MF_MT_FRAME_RATE, deux(30, 1))?;
                t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, deux(1, 1))?;
                t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
                t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
                t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
                t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)
            };
            let sortie = MFCreateMediaType()?;
            commun(&sortie)?;
            sortie.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
            sortie.SetUINT32(&MF_MT_AVG_BITRATE, (l * h * 3).clamp(1_200_000, 6_500_000))?;
            sortie.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            sortie.SetUINT32(&MF_MT_MAX_KEYFRAME_SPACING, 45)?; // on peut sauter partout dans le film
            let flux = ecrit.AddStream(&sortie)?;
            let entree = MFCreateMediaType()?;
            commun(&entree)?;
            entree.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_NV12)?;
            ecrit.SetInputMediaType(flux, &entree, None)?;
            ecrit.BeginWriting()?;
            Ok(Encodeur { ecrit, flux, attente: None })
        }
    }
    fn poser(&self, nv12: &[u8], t: i64, duree: i64) -> Result<()> {
        unsafe {
            let b = MFCreateMemoryBuffer(nv12.len() as u32)?;
            let mut p = std::ptr::null_mut();
            b.Lock(&mut p, None, None)?;
            std::ptr::copy_nonoverlapping(nv12.as_ptr(), p, nv12.len());
            b.Unlock()?;
            b.SetCurrentLength(nv12.len() as u32)?;
            let e = MFCreateSample()?;
            e.AddBuffer(&b)?;
            e.SetSampleTime(t * 10_000)?;
            e.SetSampleDuration(duree.max(1) * 10_000)?;
            self.ecrit.WriteSample(self.flux, &e)
        }
    }
    /// une image, à `t` millisecondes du début du film
    pub fn image(&mut self, nv12: Vec<u8>, t: i64) -> Result<()> {
        if let Some((avant, quand)) = self.attente.take() {
            self.poser(&avant, quand, t - quand)?;
        }
        self.attente = Some((nv12, t));
        Ok(())
    }
    pub fn finir(mut self, fin: i64) -> Result<()> {
        if let Some((avant, quand)) = self.attente.take() {
            self.poser(&avant, quand, (fin - quand).max(34))?;
        }
        unsafe { self.ecrit.Finalize() }
    }
}

/// L'encodeur dans son propre fil : la carte graphique met parfois une seconde à se réveiller, l'essai n'attend pas.
enum Tour {
    Image(Vec<u8>, i64),
    Fin(i64),
}
pub struct Bobine {
    envoi: SyncSender<Tour>,
    fil: JoinHandle<std::result::Result<(), String>>,
}
impl Bobine {
    /// `avant` : un faux départ sur le même fichier, à refermer d'abord
    pub fn ouvrir(f: PathBuf, l: u32, h: u32, avant: Option<Bobine>) -> Bobine {
        let (envoi, recu) = sync_channel(48);
        let fil = std::thread::spawn(move || {
            preparer_fil();
            if let Some(Bobine { envoi, fil }) = avant {
                drop(envoi);
                let _ = fil.join();
            }
            let mut e = Encodeur::ouvrir(&f, l, h).map_err(|e| e.message())?;
            for t in recu {
                match t {
                    Tour::Image(i, t) => e.image(i, t).map_err(|e| e.message())?,
                    Tour::Fin(t) => return e.finir(t).map_err(|e| e.message()),
                }
            }
            Err("abandonné".into())
        });
        Bobine { envoi, fil }
    }
    pub fn image(&self, nv12: Vec<u8>, t: i64) -> bool {
        self.envoi.send(Tour::Image(nv12, t)).is_ok()
    }
    pub fn finir(self, fin: i64) -> std::result::Result<(), String> {
        let _ = self.envoi.send(Tour::Fin(fin));
        drop(self.envoi);
        self.fil.join().unwrap_or(Err("arrêté tout seul".into()))
    }
}

/// Une image en mémoire : bleu, vert, rouge, rien.
pub struct Vue {
    pub l: usize,
    pub h: usize,
    pub px: Vec<u8>,
}
impl Vue {
    /// posée au milieu d'un cadre d'une autre taille, sans la déformer
    pub fn dans(&self, l: usize, h: usize) -> Vue {
        let k = (l as f64 / self.l as f64).min(h as f64 / self.h as f64);
        let (nl, nh) = (((self.l as f64 * k) as usize).clamp(1, l), ((self.h as f64 * k) as usize).clamp(1, h));
        let (x0, y0) = ((l - nl) / 2, (h - nh) / 2);
        let mut px = vec![20u8; l * h * 4];
        for y in 0..nh {
            let s = (y * self.h / nh) * self.l * 4;
            let d = ((y + y0) * l + x0) * 4;
            for x in 0..nl {
                let i = s + (x * self.l / nl) * 4;
                px[d + x * 4..d + x * 4 + 4].copy_from_slice(&self.px[i..i + 4]);
            }
        }
        Vue { l, h, px }
    }
    /// deux, trois fois plus petite… chaque pixel est la moyenne de ceux qu'il remplace
    pub fn reduite(&self, large: usize) -> (usize, usize, Vec<u8>) {
        let k = (self.l.max(self.h)).div_ceil(large.max(64)).max(1);
        let (l, h, n) = (self.l / k, self.h / k, (k * k) as u32);
        let mut s = vec![0u8; l * h * 3];
        for y in 0..h {
            for x in 0..l {
                let (mut b, mut v, mut r) = (0u32, 0u32, 0u32);
                for j in 0..k {
                    let i = ((y * k + j) * self.l + x * k) * 4;
                    for p in self.px[i..i + k * 4].chunks_exact(4) {
                        b += p[0] as u32;
                        v += p[1] as u32;
                        r += p[2] as u32;
                    }
                }
                let o = (y * l + x) * 3;
                s[o] = (r / n) as u8;
                s[o + 1] = (v / n) as u8;
                s[o + 2] = (b / n) as u8;
            }
        }
        (l, h, s)
    }
    /// les couleurs comme la vidéo les range (BT.709)
    pub fn nv12(&self) -> Vec<u8> {
        let (l, h) = (self.l, self.h);
        let mut s = vec![0u8; l * h * 3 / 2];
        let (lum, coul) = s.split_at_mut(l * h);
        for (ligne, d) in self.px.chunks_exact(l * 4).zip(lum.chunks_exact_mut(l)) {
            for (p, o) in ligne.chunks_exact(4).zip(d) {
                *o = ((16 * p[0] as u32 + 157 * p[1] as u32 + 47 * p[2] as u32 + 4224) >> 8) as u8;
            }
        }
        for (y, d) in coul.chunks_exact_mut(l).enumerate() {
            let (a, b) = (&self.px[y * 2 * l * 4..][..l * 4], &self.px[(y * 2 + 1) * l * 4..][..l * 4]);
            for ((p, q), o) in a.chunks_exact(8).zip(b.chunks_exact(8)).zip(d.chunks_exact_mut(2)) {
                let m = |c: usize| (p[c] as i32 + p[c + 4] as i32 + q[c] as i32 + q[c + 4] as i32 + 2) >> 2;
                let (bl, ve, ro) = (m(0), m(1), m(2));
                o[0] = (((112 * bl - 87 * ve - 26 * ro + 128) >> 8) + 128).clamp(0, 255) as u8;
                o[1] = (((112 * ro - 102 * ve - 10 * bl + 128) >> 8) + 128).clamp(0, 255) as u8;
            }
        }
        s
    }
    /// de la luminosité, un pixel sur deux : sert à voir si ça bouge
    pub fn empreinte(&self) -> Vec<u8> {
        let mut s = Vec::with_capacity(self.l * self.h / 4 + 1);
        for ligne in self.px.chunks_exact(self.l * 4).step_by(2) {
            s.extend(ligne.chunks_exact(8).map(|p| ((p[0] as u32 + 2 * p[1] as u32 + p[2] as u32) >> 2) as u8));
        }
        s
    }
}
/// La part de l'image qui a changé, en dix-millièmes.
pub fn ecart(a: &[u8], b: &[u8]) -> u32 {
    if a.len() != b.len() || a.is_empty() {
        return 10_000;
    }
    let n: u64 = a.chunks(4096).zip(b.chunks(4096)).map(|(a, b)| a.iter().zip(b).map(|(x, y)| (x.abs_diff(*y) > 12) as u32).sum::<u32>() as u64).sum();
    (n * 10_000 / a.len() as u64) as u32
}
