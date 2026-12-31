// Petits outils partagés : dossiers, journal, réglages, lancement de programmes sans fenêtre.
use serde_json::{json, Map, Value};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const SANS_FENETRE: u32 = 0x0800_0000;
pub const DETACHE: u32 = 0x0000_0008;

pub fn maintenant_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn accueil() -> PathBuf {
    std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\"))
}

/// Données (config, historique, journal, captures) : %APPDATA%\claude-barre, comme l'ancienne version.
pub static DONNEES: LazyLock<PathBuf> = LazyLock::new(|| {
    let d = std::env::var_os("HEY_CLAUDE_DONNEES").map(PathBuf::from).unwrap_or_else(|| {
        std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(accueil).join("claude-barre")
    });
    let _ = std::fs::create_dir_all(&d);
    d
});

/// Fichiers livrés avec l'app (contexte.cs, dictee.py, plugins) : posé au démarrage.
pub static RESSOURCES: LazyLock<Mutex<PathBuf>> = LazyLock::new(|| Mutex::new(PathBuf::new()));
pub fn ressource(nom: &str) -> PathBuf {
    // Tauri donne parfois un chemin « \?\C:\... » que le compilateur C# et Python refusent
    let base = RESSOURCES.lock().unwrap().to_string_lossy().trim_start_matches(r"\\?\").to_string();
    PathBuf::from(base).join(nom)
}

static JOURNAL: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
pub fn noter(t: impl AsRef<str>) {
    let _g = JOURNAL.lock();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(DONNEES.join("barre.log")) {
        let _ = writeln!(f, "{} {}", chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S"), t.as_ref());
    }
}

// ───────── réglages (config.json) : toutes les clés sont gardées, même celles qu'on ne connaît pas ─────────
pub static CONFIG: LazyLock<Mutex<Map<String, Value>>> = LazyLock::new(|| Mutex::new(lire_config()));

fn lire_config() -> Map<String, Value> {
    let def = json!({
        "raccourci": "Control+Space",
        "raccourciSecours": "Control+Shift+Space",
        "voix": "fr-FR-VivienneMultilingualNeural",
        "debitVoix": "+0%",
        "voixActive": true,
        "dossierTravail": accueil().to_string_lossy(),
        "nouvelleConversationApresMin": 30,
    });
    let mut m = def.as_object().unwrap().clone();
    let f = DONNEES.join("config.json");
    match std::fs::read_to_string(&f).ok().and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok()) {
        Some(Value::Object(lu)) => {
            for (k, v) in lu {
                m.insert(k, v);
            }
        }
        _ => {
            let _ = std::fs::write(&f, serde_json::to_string_pretty(&m).unwrap_or_default());
        }
    }
    m
}
pub fn sauver_config() {
    let c = CONFIG.lock().unwrap().clone();
    let _ = std::fs::write(DONNEES.join("config.json"), serde_json::to_string_pretty(&c).unwrap_or_default());
}
pub fn conf_str(k: &str) -> String {
    CONFIG.lock().unwrap().get(k).and_then(|v| v.as_str()).unwrap_or("").to_string()
}
pub fn conf_bool(k: &str, def: bool) -> bool {
    CONFIG.lock().unwrap().get(k).and_then(|v| v.as_bool()).unwrap_or(def)
}
pub fn conf_num(k: &str, def: f64) -> f64 {
    CONFIG.lock().unwrap().get(k).and_then(|v| v.as_f64()).unwrap_or(def)
}
pub fn conf_poser(k: &str, v: Value) {
    CONFIG.lock().unwrap().insert(k.to_string(), v);
    sauver_config();
}
pub fn dossier_travail() -> PathBuf {
    let d = conf_str("dossierTravail");
    if d.is_empty() { accueil() } else { PathBuf::from(d) }
}

/// Chemin donné par Claude ou la page → chemin absolu (relatif au dossier de travail).
pub fn resoudre(f: &str) -> PathBuf {
    let f = f.trim().trim_matches(|c| c == '"' || c == '\'');
    let p = Path::new(f);
    if p.is_absolute() { p.to_path_buf() } else { dossier_travail().join(p) }
}

pub fn commande(prog: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut c = Command::new(prog);
    c.creation_flags(SANS_FENETRE);
    c
}

pub struct Sortie {
    pub ok: bool,
    pub out: String,
    pub err: String,
}
/// Lance un programme, attend sa fin (avec une limite de temps) et rend sa sortie.
pub fn lancer(prog: impl AsRef<std::ffi::OsStr>, args: &[&str], limite: Duration) -> Sortie {
    let mut c = commande(prog);
    c.args(args);
    lancer_commande(c, limite)
}
pub fn lancer_commande(mut c: Command, limite: Duration) -> Sortie {
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let enfant = match c.spawn() {
        Ok(e) => e,
        Err(e) => return Sortie { ok: false, out: String::new(), err: e.to_string() },
    };
    let pid = enfant.id();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(enfant.wait_with_output());
    });
    match rx.recv_timeout(limite) {
        Ok(Ok(o)) => Sortie {
            ok: o.status.success(),
            out: String::from_utf8_lossy(&o.stdout).to_string(),
            err: String::from_utf8_lossy(&o.stderr).to_string(),
        },
        Ok(Err(e)) => Sortie { ok: false, out: String::new(), err: e.to_string() },
        Err(_) => {
            tuer_arbre(pid);
            Sortie { ok: false, out: String::new(), err: "trop long".into() }
        }
    }
}

pub fn tuer_arbre(pid: u32) {
    let _ = commande("taskkill").args(["/pid", &pid.to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

/// Compile un petit outil C# (livré en source) avec le compilateur présent dans Windows. Le nom porte la taille
/// et la date du source : une nouvelle version du source donne un nouvel exe.
pub fn compiler_cs(cs: &Path, dossier: &str, prefixe: &str, refs: &[&str], x64: bool) -> Result<PathBuf, String> {
    let st = std::fs::metadata(cs).map_err(|e| e.to_string())?;
    let mtime = st.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
    let dos = DONNEES.join(dossier);
    let exe = dos.join(format!("{}-{}-{}.exe", prefixe, st.len(), mtime));
    if exe.exists() {
        return Ok(exe);
    }
    let _ = std::fs::create_dir_all(&dos);
    if let Ok(l) = std::fs::read_dir(&dos) {
        for f in l.flatten() {
            let n = f.file_name().to_string_lossy().to_string();
            if n.starts_with(&format!("{}-", prefixe)) && n.ends_with(".exe") {
                let _ = std::fs::remove_file(f.path());
            }
        }
    }
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".into());
    let csc = PathBuf::from(windir).join("Microsoft.NET").join("Framework64").join("v4.0.30319").join("csc.exe");
    let out = format!("-out:{}", exe.display());
    let mut args: Vec<String> = vec!["-nologo".into(), "-optimize".into(), "-target:winexe".into(), "-codepage:65001".into(), out];
    if x64 {
        args.push("-platform:x64".into());
    }
    for r in refs {
        args.push(format!("-r:{}", r));
    }
    args.push(cs.to_string_lossy().to_string());
    let a: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let r = lancer(&csc, &a, Duration::from_secs(120));
    if !r.ok || !exe.exists() {
        return Err(format!("{}{}", r.out, r.err).chars().take(400).collect());
    }
    Ok(exe)
}

/// Python présent sur le PC (pour la dictée Whisper du téléphone, facultative).
pub static PYTHON: LazyLock<Option<String>> = LazyLock::new(|| {
    for py in ["python", "py"] {
        let r = lancer(py, &["-c", "import sys; print(sys.version)"], Duration::from_secs(20));
        if r.ok && r.out.trim().starts_with('3') {
            return Some(py.to_string());
        }
    }
    None
});

pub fn type_mime(f: &Path) -> &'static str {
    match f.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref() {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("webm") => "video/webm",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("m4a") => "audio/mp4",
        Some("pdf") => "application/pdf",
        Some("txt") | Some("md") => "text/plain; charset=utf-8",
        Some("json") => "application/json",
        Some("csv") => "text/csv; charset=utf-8",
        Some("html") => "text/html; charset=utf-8",
        Some("zip") => "application/zip",
        Some("glb") => "model/gltf-binary",
        Some("docx") => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        Some("xlsx") => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        Some("pptx") => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/// Mémoire vive encore libre, en octets.
pub fn memoire_libre() -> u64 {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    if unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok() { m.ullAvailPhys } else { u64::MAX }
}

/// Image (n'importe quel format) → vignette JPEG en data URL, 900 px de large au plus.
pub fn vignette(img: &image::DynamicImage) -> String {
    use base64::Engine;
    let img = if img.width() > 900 { img.resize(900, 100_000, image::imageops::FilterType::Triangle) } else { img.clone() };
    let mut b = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut b, 80);
    let _ = enc.encode_image(&img.to_rgb8());
    format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(b))
}
pub fn jpeg(img: &image::DynamicImage, qualite: u8) -> Vec<u8> {
    let mut b = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut b, qualite);
    let _ = enc.encode_image(&img.to_rgb8());
    b
}
