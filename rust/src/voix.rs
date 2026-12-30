// Voix : le logiciel n'en contient aucune. Le relais (Railway, voix.mjs) lit le texte et renvoie le son.
use std::sync::LazyLock;
use std::time::Duration;

static CLIENT: LazyLock<reqwest::blocking::Client> = LazyLock::new(|| {
    reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .pool_idle_timeout(Duration::from_secs(300)) // la phrase suivante repart sur la même connexion
        .build()
        .unwrap_or_default()
});

fn morceaux(t: &str, max: usize) -> Vec<String> {
    let mut r = vec![];
    let mut cur = String::new();
    for mot in t.split_inclusive(char::is_whitespace) {
        if cur.len() + mot.len() > max && !cur.is_empty() {
            r.push(std::mem::take(&mut cur));
        }
        cur.push_str(mot);
    }
    if !cur.trim().is_empty() {
        r.push(cur);
    }
    r
}

fn demander(texte: &str, voix: &str, debit: &str) -> Result<Vec<u8>, String> {
    let r = CLIENT
        .post(format!("{}/voix", crate::distant::RELAIS))
        .json(&serde_json::json!({ "t": texte, "voix": voix, "debit": debit }))
        .send()
        .map_err(|e| e.without_url().to_string())?;
    if !r.status().is_success() {
        return Err(format!("refus du service de voix ({})", r.status()));
    }
    let b = r.bytes().map_err(|e| e.without_url().to_string())?;
    if b.is_empty() {
        return Err("aucun son reçu".into());
    }
    Ok(b.to_vec())
}

/// Texte → MP3. Une nouvelle tentative si le premier essai échoue (coupure, relais qui redémarre).
pub fn synthese(texte: &str, voix: &str, debit: &str) -> Result<Vec<u8>, String> {
    let mut tout = Vec::new();
    for m in morceaux(texte, 3000) {
        let r = demander(&m, voix, debit).or_else(|_| {
            std::thread::sleep(Duration::from_millis(400));
            demander(&m, voix, debit)
        })?;
        tout.extend(r);
    }
    if tout.is_empty() {
        return Err("texte vide".into());
    }
    Ok(tout)
}

#[cfg(test)]
mod reseau {
    #[test]
    #[ignore]
    fn synthese_reelle() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        for essai in ["Salut, moi c'est Vivienne. Dis-moi ce que je peux faire pour toi.", "Voilà, c'est écrit dans le Bloc-notes.", "Et maintenant, on fait quoi ?"] {
            let t = std::time::Instant::now();
            let mp3 = super::synthese(essai, "fr-FR-VivienneMultilingualNeural", "+0%").unwrap();
            println!("mp3 {} octets en {:?}", mp3.len(), t.elapsed());
            std::fs::write(std::env::var("SORTIE_MP3").unwrap_or("essai.mp3".into()), mp3).unwrap();
        }
    }
}
