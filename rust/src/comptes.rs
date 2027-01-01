// Un dossier Claude Code par compte. Hey Claude ne copie pas les identifiants
// et n'écrit jamais dans le profil que le terminal ou VS Code utilisent.
use crate::outils::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

pub const PRINCIPAL: &str = "principal";
static CHANGEMENT: Mutex<()> = Mutex::new(());
static ACTIF: LazyLock<Mutex<String>> = LazyLock::new(|| {
    let v = std::fs::read_to_string(racine().join("actif.txt")).unwrap_or_default();
    Mutex::new(if valide(&v) && etiquette(&v).is_file() {
        v
    } else {
        PRINCIPAL.into()
    })
});

fn racine() -> PathBuf {
    DONNEES.join("profils-claude")
}
fn valide(id: &str) -> bool {
    id.len() == 25 && id.starts_with('p') && id[1..].bytes().all(|c| c.is_ascii_hexdigit())
}
fn etiquette(id: &str) -> PathBuf {
    if id == PRINCIPAL {
        racine().join("principal.json")
    } else {
        racine().join(id).join("hey-compte.json")
    }
}
pub fn dossier(id: &str) -> PathBuf {
    if id == PRINCIPAL {
        std::env::var_os("CLAUDE_CONFIG_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| accueil().join(".claude"))
    } else {
        racine().join(id)
    }
}
pub fn actif() -> String {
    ACTIF.lock().unwrap().clone()
}
pub fn base_principale() -> PathBuf {
    dossier(PRINCIPAL)
}
pub fn base() -> PathBuf {
    dossier(&actif())
}
pub fn historique() -> PathBuf {
    historique_de(&actif())
}
pub fn historique_de(id: &str) -> PathBuf {
    if id == PRINCIPAL {
        DONNEES.join("historique.json")
    } else {
        dossier(id).join("hey-historique.json")
    }
}
fn isoler(cmd: &mut Command, chemin: &Path) {
    cmd.env("CLAUDE_CONFIG_DIR", chemin);
    // Un jeton fourni par la session du parent primerait sur la connexion choisie.
    for k in [
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "CLAUDE_CODE_OAUTH_TOKEN",
        "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    ] {
        cmd.env_remove(k);
    }
}
pub fn appliquer(cmd: &mut Command) {
    appliquer_profil(cmd, &actif());
}
pub fn appliquer_profil(cmd: &mut Command, id: &str) {
    if id != PRINCIPAL {
        isoler(cmd, &dossier(id));
    }
}
pub fn preparer_ajout(cmd: &mut Command) -> Result<String, String> {
    let id = format!("p{:016x}{:08x}", maintenant_ms(), std::process::id());
    std::fs::create_dir_all(racine())
        .and_then(|_| std::fs::create_dir(dossier(&id)))
        .map_err(|_| "Impossible de préparer le profil local.".to_string())?;
    isoler(cmd, &dossier(&id));
    Ok(id)
}

// Répertoire neuf créé pour cette tentative, sans étiquette si annulée ou en double.
pub fn fin_ajout(id: &str) {
    if !valide(id) || etiquette(id).exists() {
        return;
    }
    let dir = dossier(id);
    if dir.parent() == Some(racine().as_path())
        && dir
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir() && !m.is_symlink())
    {
        let _ = std::fs::remove_dir_all(dir);
    }
}

// Seuls les champs publics utiles à l'affichage quittent la réponse du CLI.
fn public(v: &Value) -> Option<Value> {
    if v["loggedIn"] != true {
        return None;
    }
    let texte = |k: &str| v[k].as_str().unwrap_or("").trim().to_string();
    Some(
        json!({"email":texte("email"), "org":texte("orgId"), "organisation":texte("orgName"), "offre":texte("subscriptionType")}),
    )
}
fn statut(id: &str) -> Option<Value> {
    let mut cmd = commande(crate::installation::claude()?);
    if id != PRINCIPAL {
        isoler(&mut cmd, &dossier(id));
    }
    cmd.args(["auth", "status", "--json"]);
    let r = lancer_commande(cmd, Duration::from_secs(12));
    if !r.ok {
        return None;
    }
    public(&serde_json::from_str(&r.out).ok()?)
}
fn lire(id: &str) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(etiquette(id)).ok()?).ok()
}
fn enregistrer(id: &str, v: &Value) -> Result<(), String> {
    std::fs::create_dir_all(racine())
        .and_then(|_| std::fs::write(etiquette(id), v.to_string()))
        .map_err(|_| "Impossible d’enregistrer le nom du compte sur ce PC.".to_string())
}
fn reconnu(id: &str, v: &Value) -> bool {
    id == PRINCIPAL || lire(id).is_some_and(|ancien| meme(&ancien, v))
}
pub fn verifier_actif() -> bool {
    let _v = CHANGEMENT.lock().unwrap();
    let id = actif();
    let Some(v) = statut(&id) else { return false };
    if !reconnu(&id, &v) {
        return false;
    }
    let _ = enregistrer(&id, &v);
    crate::emettre("comptes", lister());
    true
}
fn adresse(id: &str, v: &Value) -> String {
    v["email"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(if id == PRINCIPAL {
            "Compte principal"
        } else {
            "Compte Claude"
        })
        .to_string()
}
fn meme(a: &Value, b: &Value) -> bool {
    let email = a["email"].as_str().unwrap_or("");
    !email.is_empty()
        && email.eq_ignore_ascii_case(b["email"].as_str().unwrap_or(""))
        && a["org"] == b["org"]
}
pub fn ids() -> Vec<String> {
    let mut l = vec![PRINCIPAL.to_owned()];
    let mut suivants: Vec<_> = std::fs::read_dir(racine())
        .into_iter()
        .flatten()
        .flatten()
        .filter(|f| f.file_type().is_ok_and(|t| t.is_dir() && !t.is_symlink()))
        .filter_map(|f| f.file_name().into_string().ok())
        .filter(|id| valide(id) && etiquette(id).is_file())
        .collect();
    suivants.sort();
    l.extend(suivants);
    l
}
pub fn reunir() -> Result<Value, String> {
    let _v = CHANGEMENT.lock().unwrap();
    crate::moteur::reunir_historiques()?;
    Ok(lister())
}
pub fn lister() -> Value {
    let commun = crate::moteur::historique_commun();
    let courant = actif();
    let l: Vec<_> = ids()
        .iter()
        .map(|id| {
            let v = lire(id).unwrap_or_default();
            json!({"id":id, "commun":commun, "actif":id==&courant, "principal":id==PRINCIPAL,
               "email":adresse(id,&v), "offre":v["offre"].as_str().unwrap_or(""),
               "organisation":v["organisation"].as_str().unwrap_or("")})
        })
        .collect();
    json!(l)
}

// Enregistrer ne bascule pas la session. Le choix reste un geste explicite.
pub fn accueillir(id: &str) -> Result<(String, bool), String> {
    let _v = CHANGEMENT.lock().unwrap();
    if !valide(id) {
        return Err("Profil invalide.".into());
    }
    let v = statut(id).ok_or("Claude n’a pas confirmé la connexion.")?;
    if v["email"].as_str().unwrap_or("").is_empty() {
        return Err(
            "Claude n’a pas indiqué l’adresse de ce compte. Réessaie dans le navigateur.".into(),
        );
    }
    let courant = actif();
    if let Some(info) = statut(&courant).filter(|x| reconnu(&courant, x)) {
        enregistrer(&courant, &info)?;
    }
    for autre in ids() {
        if lire(&autre).is_some_and(|c| meme(&v, &c)) {
            if autre == courant {
                return Ok((adresse(&autre, &v), true));
            }
            // Si le profil existe et fonctionne déjà, conserver son historique.
            if statut(&autre).is_some_and(|c| meme(&v, &c)) {
                return Ok((adresse(&autre, &v), false));
            }
        }
    }
    enregistrer(id, &v)?;
    Ok((adresse(id, &v), false))
}
pub fn changer(id: &str) -> Result<String, String> {
    let _v = CHANGEMENT.lock().unwrap();
    if !ids().iter().any(|s| s == id) {
        return Err("Compte inconnu.".into());
    }
    if crate::installation::connexion_en_cours() {
        return Err("Termine ou annule la connexion en cours.".into());
    }
    let v = statut(id)
        .ok_or("Connexion non confirmée. Reconnecte ce compte dans le navigateur.".to_string())?;
    if !reconnu(id, &v) {
        return Err(
            "L’adresse connectée ne correspond plus à ce profil. Ajoute-la comme autre compte."
                .into(),
        );
    }
    enregistrer(id, &v)?;
    if id != actif() {
        choisir_local(id)?;
        crate::installation::profil_pret();
        crate::emettre("profil-change", lister());
        crate::moteur::lire_usage_compte();
    }
    Ok(adresse(id, &v))
}
fn choisir_local(id: &str) -> Result<(), String> {
    crate::moteur::changer_profil(|| {
        let tmp = racine().join("actif.tmp");
        std::fs::write(&tmp, id)
            .and_then(|_| std::fs::rename(tmp, racine().join("actif.txt")))
            .map_err(|_| "Impossible de mémoriser le choix du compte.".to_string())?;
        *ACTIF.lock().unwrap() = id.to_string();
        Ok(())
    })
}
pub fn retirer(id: &str) -> Result<Value, String> {
    let _v = CHANGEMENT.lock().unwrap();
    if crate::installation::connexion_en_cours() {
        return Err("Termine ou annule la connexion en cours.".into());
    }
    if !valide(id) || id == actif() || !ids().iter().any(|s| s == id) {
        return Err("Choisis un autre compte avant de le déconnecter.".into());
    }
    if crate::moteur::profil_occupe(id) {
        return Err(
            "Ce compte termine encore une réponse ou une tâche. Attends avant de le déconnecter."
                .into(),
        );
    }
    let mut cmd = commande(crate::installation::claude().ok_or("Claude Code indisponible.")?);
    isoler(&mut cmd, &dossier(id));
    cmd.args(["auth", "logout"]);
    if !lancer_commande(cmd, Duration::from_secs(15)).ok {
        return Err("Claude n’a pas confirmé la déconnexion.".into());
    }
    std::fs::remove_file(etiquette(id))
        .map_err(|_| "Impossible de retirer le nom du compte.".to_string())?;
    Ok(lister())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bascule_isolee() {
        // Un processus séparé évite de changer le profil et l'environnement des autres tests.
        if std::env::var_os("HEY_TEST_BASCULE").is_none() {
            let dir = std::env::temp_dir().join(format!(
                "hey-test-{}-{}",
                std::process::id(),
                maintenant_ms()
            ));
            std::fs::create_dir(&dir).unwrap();
            let status = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "comptes::tests::bascule_isolee"])
                .env("HEY_TEST_BASCULE", "1")
                .env("HEY_CLAUDE_DONNEES", &dir)
                .env("CLAUDE_CONFIG_DIR", dir.join("principal"))
                .status()
                .unwrap();
            std::fs::remove_dir_all(&dir).unwrap();
            assert!(status.success());
            return;
        }
        assert!(DONNEES.starts_with(std::env::temp_dir()));
        let mut cmd = commande("claude");
        let p = preparer_ajout(&mut cmd).unwrap();
        let secondaire = dossier(&p);
        let v = json!({"email":"b@example.invalid","org":"2"});
        enregistrer(&p, &v).unwrap();
        fin_ajout(&p);
        assert!(reconnu(&p, &v));
        assert!(!reconnu(
            &p,
            &json!({"email":"a@example.invalid","org":"2"})
        ));
        assert_eq!(lister().as_array().unwrap().len(), 2);
        assert_eq!(actif(), PRINCIPAL);
        let initial = historique();
        let etat = &crate::moteur::ETAT;
        etat.lock().unwrap().histo["demandes"] = json!(["A"]);
        crate::moteur::simuler_travail(true);
        assert!(choisir_local(&p).is_err());
        assert_eq!(actif(), PRINCIPAL);
        crate::moteur::simuler_travail(false);
        choisir_local(&p).unwrap();
        assert_eq!(base(), secondaire);
        assert_ne!(historique(), initial);
        assert_eq!(crate::moteur::historique()["demandes"], json!([]));
        assert_eq!(
            std::fs::read_to_string(racine().join("actif.txt")).unwrap(),
            p
        );
        etat.lock().unwrap().histo["demandes"] = json!(["B"]);
        choisir_local(PRINCIPAL).unwrap();
        assert_eq!(historique(), initial);
        assert_eq!(crate::moteur::historique()["demandes"], json!(["A"]));
        choisir_local(&p).unwrap();
        assert_eq!(crate::moteur::historique()["demandes"], json!(["B"]));
        assert!(retirer(&p).is_err());
        assert!(retirer(PRINCIPAL).is_err());
        std::thread::sleep(Duration::from_millis(20));
        let temporaire = preparer_ajout(&mut cmd).unwrap();
        fin_ajout(&temporaire);
        assert!(!dossier(&temporaire).exists());
        assert!(historique().is_file());
        let a = std::fs::read(&initial).unwrap();
        let b = std::fs::read(historique()).unwrap();
        let liste = reunir().unwrap();
        assert_eq!(liste[0]["commun"], true);
        assert_eq!(crate::moteur::historique()["demandes"], json!(["B", "A"]));
        crate::moteur::simuler_session(&p, "session-b");
        crate::moteur::simuler_travail(true);
        choisir_local(PRINCIPAL).unwrap();
        assert_eq!(actif(), PRINCIPAL);
        assert!(crate::moteur::etat_libre().0);
        crate::moteur::simuler_travail(false);
        assert_eq!(
            crate::partage::charger().unwrap()["demandes"],
            json!(["B", "A"])
        );
        // La réponse arrive après la bascule. On garde le bon auteur, puis
        // le nouveau compte continue avec sa propre session dans le même fil.
        crate::moteur::memoriser(json!({"q":"objectif","r":"résultat B"}));
        let h = etat.lock().unwrap().histo.clone();
        let fil = &h["conversations"][0];
        assert_eq!(fil["profil"], p);
        assert!(crate::partage::rappel(&h, "session-b")
            .unwrap()
            .contains("résultat B"));
        crate::moteur::simuler_session(PRINCIPAL, "session-a");
        crate::moteur::memoriser(json!({"q":"continue","r":"résultat A"}));
        choisir_local(&p).unwrap();
        let h = crate::partage::charger().unwrap();
        let l = h["conversations"].as_array().unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0]["cle"], "session-b");
        assert_eq!(l[0]["reprise"], "session-a");
        assert_eq!(l[0]["profil"], PRINCIPAL);
        assert_eq!(l[0]["echanges"].as_array().unwrap().len(), 2);
        let repris = crate::moteur::reprendre_conversation(Some(1), "session-b", 0);
        assert_eq!(repris["echanges"][1]["r"], "résultat A");
        assert_eq!(std::fs::read(initial).unwrap(), a);
        assert_eq!(std::fs::read(historique_de(&p)).unwrap(), b);
    }
    #[test]
    fn only_generated_ids() {
        for s in [
            "",
            "..",
            "p../test",
            "principal",
            "C:\\tmp",
            "pfffffffffffffffffffffffz",
        ] {
            assert!(!valide(s));
        }
        assert!(valide("p0000123456789abc0000abcd"));
    }
    #[test]
    fn identity_label_only() {
        assert!(public(&json!({"loggedIn":false})).is_none());
        let a = public(
            &json!({"loggedIn":true, "email":"a@example.invalid", "orgId":"1", "extra":"private"}),
        )
        .unwrap();
        assert!(!a.to_string().contains("private"));
        assert!(meme(&a, &json!({"email":"A@example.invalid","org":"1"})));
        assert!(!meme(&a, &json!({"email":"a@example.invalid","org":"2"})));
    }
    #[test]
    fn profile_scoped_to_child() {
        let mut cmd = commande("claude");
        let p = Path::new("C:\\example\\profil-test");
        isoler(&mut cmd, p);
        assert!(cmd
            .get_envs()
            .any(|(k, v)| k == "CLAUDE_CONFIG_DIR" && v == Some(p.as_os_str())));
        assert!(cmd
            .get_envs()
            .any(|(k, v)| k == "ANTHROPIC_API_KEY" && v.is_none()));
    }
}
