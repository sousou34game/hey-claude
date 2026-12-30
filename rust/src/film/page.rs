// Regarder un navigateur d'essai, même invisible : il envoie ses images, ses touches et ses clics pendant que l'essai se joue.
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::TcpStream;
use std::path::Path;
use std::time::{Duration, Instant};
use tungstenite::{Message, WebSocket};

pub enum Evt {
    Page { cible: String, titre: String, url: String },
    Image { cible: String, jpeg: Vec<u8> },
    Titre { cible: String, titre: String },
    Geste { cible: String, v: Value },
    Fermee { cible: String },
}
/// Où il écoute : dit par lui-même dans son dossier (« port », puis « adresse »).
pub fn adresse(ligne: &str) -> Option<(u16, String)> {
    let re = regex::Regex::new(r#"--user-data-dir=(?:"([^"]+)"|(\S+))|"--user-data-dir=([^"]+)""#).ok()?;
    let c = re.captures(ligne)?;
    let d = c.get(3).or(c.get(1)).or(c.get(2))?.as_str();
    let t = std::fs::read_to_string(Path::new(d).join("DevToolsActivePort")).ok()?;
    let mut l = t.lines();
    Some((l.next()?.trim().parse().ok()?, l.next()?.trim().to_string()))
}

const MAINS: &str = r#"(() => { if (globalThis.__hc) return; globalThis.__hc = 1
const d = x => { try { heyClaude(JSON.stringify(x)) } catch {} }
const ecrit = e => e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')
addEventListener('keydown', e => { if (!e.repeat && !(ecrit(e) && e.key.length < 2)) d({ k: e.key === ' ' ? 'Espace' : e.key, b: 1 }) }, true)
addEventListener('keyup', e => d({ k: e.key === ' ' ? 'Espace' : e.key, b: 0 }), true)
addEventListener('pointerdown', e => d({ x: e.clientX / innerWidth, y: e.clientY / innerHeight }), true)
const nom = () => { if (top === window && document.title) d({ titre: document.title }) }
addEventListener('DOMContentLoaded', nom); addEventListener('load', nom); nom() })()"#;

struct Lien {
    ws: WebSocket<TcpStream>,
    n: u64,
}
impl Lien {
    fn dire(&mut self, seance: Option<&str>, quoi: &str, avec: Value) -> bool {
        self.n += 1;
        let mut m = json!({ "id": self.n, "method": quoi, "params": avec });
        if let Some(s) = seance {
            m["sessionId"] = json!(s);
        }
        self.ws.send(Message::text(m.to_string())).is_ok()
    }
}
/// Rend la main quand le navigateur se ferme, ou quand `encore` dit non.
pub fn regarder(port: u16, chemin: &str, encore: impl Fn() -> bool, mut recevoir: impl FnMut(Evt)) -> Option<()> {
    let tcp = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(2)).ok()?;
    tcp.set_nodelay(true).ok()?;
    let (ws, _) = tungstenite::client(format!("ws://127.0.0.1:{}{}", port, chemin), tcp).ok()?;
    ws.get_ref().set_read_timeout(Some(Duration::from_millis(12))).ok()?;
    let mut lien = Lien { ws, n: 0 };
    lien.dire(None, "Target.setDiscoverTargets", json!({ "discover": true }));
    let mut seances: HashMap<String, String> = HashMap::new(); // séance → page
    let mut merci: Vec<(Instant, String, Value)> = vec![];
    while encore() {
        // l'image suivante ne part qu'une fois celle-ci reçue : 30 par seconde au plus, l'essai n'est pas ralenti
        let t = Instant::now();
        for (_, s, n) in merci.extract_if(.., |m| m.0 <= t).collect::<Vec<_>>() {
            lien.dire(Some(&s), "Page.screencastFrameAck", json!({ "sessionId": n }));
        }
        let m = match lien.ws.read() {
            Ok(Message::Text(m)) => m,
            Ok(Message::Close(_)) => break,
            Ok(_) => continue,
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => continue,
            Err(_) => break,
        };
        let Ok(mut m) = serde_json::from_str::<Value>(&m) else { continue };
        let s = m["sessionId"].as_str().unwrap_or("").to_string();
        let i = m["params"]["targetInfo"].clone();
        let info = |i: &Value| Evt::Page { cible: i["targetId"].as_str().unwrap_or("").into(), titre: i["title"].as_str().unwrap_or("").into(), url: i["url"].as_str().unwrap_or("").into() };
        match m["method"].as_str().unwrap_or("") {
            "Target.targetCreated" if i["type"] == "page" => {
                recevoir(info(&i));
                lien.dire(None, "Target.attachToTarget", json!({ "targetId": i["targetId"], "flatten": true }));
            }
            "Target.targetInfoChanged" if i["type"] == "page" => recevoir(info(&i)),
            "Target.targetDestroyed" => recevoir(Evt::Fermee { cible: m["params"]["targetId"].as_str().unwrap_or("").into() }),
            "Target.attachedToTarget" if i["type"] == "page" => {
                let s = m["params"]["sessionId"].as_str().unwrap_or("").to_string();
                seances.insert(s.clone(), i["targetId"].as_str().unwrap_or("").into());
                lien.dire(Some(&s), "Page.enable", json!({}));
                lien.dire(Some(&s), "Runtime.enable", json!({}));
                lien.dire(Some(&s), "Runtime.addBinding", json!({ "name": "heyClaude", "executionContextName": "hey-claude" }));
                lien.dire(Some(&s), "Page.addScriptToEvaluateOnNewDocument", json!({ "source": MAINS, "worldName": "hey-claude", "runImmediately": true }));
                lien.dire(Some(&s), "Page.startScreencast", json!({ "format": "jpeg", "quality": 84, "maxWidth": 1920, "maxHeight": 1920, "everyNthFrame": 1 }));
            }
            "Page.screencastFrame" => {
                merci.push((Instant::now() + Duration::from_millis(26), s.clone(), m["params"]["sessionId"].clone()));
                let (Some(c), Some(d)) = (seances.get(&s), m["params"]["data"].as_str()) else { continue };
                if let Ok(jpeg) = base64::engine::general_purpose::STANDARD.decode(d) {
                    recevoir(Evt::Image { cible: c.clone(), jpeg });
                }
            }
            "Runtime.bindingCalled" => {
                if let (Some(c), Some(v)) = (seances.get(&s), m["params"]["payload"].take().as_str().and_then(|p| serde_json::from_str(p).ok())) {
                    let v: Value = v;
                    recevoir(match v["titre"].as_str() {
                        Some(t) => Evt::Titre { cible: c.clone(), titre: t.into() },
                        None => Evt::Geste { cible: c.clone(), v },
                    });
                }
            }
            _ => {}
        }
    }
    Some(())
}
