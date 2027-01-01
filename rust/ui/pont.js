// Pont entre la page (identique à la version Electron) et le cœur Rust (Tauri).
(() => {
  const T = window.__TAURI__
  const inv = (c, a) => T.core.invoke(c, a)
  const ecoutes = []
  window.barre = {
    taille: h => inv('taille', { h }),
    demander: t => inv('demander', { t }),
    arreter: conv => inv('arreter', { conv }),
    nouvelle: conv => inv('nouvelle', { conv }),
    activer: conv => inv('activer', { conv }),
    fermer: conv => inv('fermer', { conv }),
    cacher: () => inv('cacher_barre'),
    parle: v => inv('parle', { v: !!v }),
    persoParle: () => inv('perso_parle'),
    dictee: () => inv('dictee'),
    icone: url => inv('icone', { url }),
    voix: t => inv('voix', { t }),
    config: () => inv('config'),
    essaiVoix: id => inv('voix_essai', { id }),
    choisirVoix: id => inv('voix_choisir', { id }),
    voixActive: v => inv('voix_active', { v: !!v }),
    memoriser: e => inv('memoriser', { e }),
    demande: q => inv('demande', { q }),
    historique: () => inv('historique'),
    conversation: (conv, cle) => inv('conversation', { conv, cle }),
    ouvrirCapture: f => inv('ouvrir_capture', { f }),
    collerImage: o => inv('coller_image', o),
    annulerVoix: () => {},
    glisse: v => inv('glisse', { v: !!v }),
    log: t => inv('log', { t: String(t) }),
    ouvrirLien: u => inv('ouvrir_lien', { u }),
    usage: () => inv('usage'),
    comptes: () => inv('comptes_liste'),
    reunirConversations: () => inv('reunir_conversations'),
    compteChanger: id => inv('compte_changer', { id }),
    compteRetirer: id => inv('compte_retirer', { id }),
    compteAjouter: () => inv('compte_ajouter'),
    mode: (plein, garder) => inv('mode', { plein: !!plein, garder: !!garder }),
    regler: (cle, v) => inv('regler', { cle, v }),
    transcrire: o => inv('transcrire', o),
    ecoute: v => inv('ecoute', { v: !!v }),
    montrerFichier: f => inv('montrer_fichier', { f }),
    sur: (canal, f) => { ecoutes.push(T.event.listen(canal, e => f(e.payload))) },
  }
  window.addEventListener('error', e => window.barre.log('erreur ' + e.message))

  document.addEventListener('DOMContentLoaded', () => {
    const $ = s => document.querySelector(s)
    const corps = document.body

    // ───── fichiers glissés dans la barre (Tauri donne les vrais chemins) ─────
    T.webview.getCurrentWebview().onDragDropEvent(e => {
      const p = e.payload
      if (p.type === 'enter') { corps.classList.add('survol'); window.barre.glisse(true) }
      else if (p.type === 'leave') { corps.classList.remove('survol'); window.barre.glisse(false) }
      else if (p.type === 'drop') {
        corps.classList.remove('survol'); window.barre.glisse(false)
        for (const f of p.paths || []) try { ajouterFichier(f) } catch { /* page pas prête */ }
        $('#saisie').focus()
      }
    })

    // ───── position du logo : le petit personnage en sort à l'ouverture ─────
    window.barre.sur('ouvrir', () => setTimeout(() => {
      const r = $('#orbe').getBoundingClientRect()
      if (r.width && corps.classList.contains('petit') && !corps.classList.contains('voix')) inv('pos_logo', { x: r.left + r.width / 2, y: r.top })
    }, 650))

    // ───── connexion au compte Claude (premier lancement, sans VS Code) ─────
    const carte = $('#connexion'), titre = $('#cx-titre'), texte = $('#cx-texte'), bouton = $('#cx-bouton')
    const lien = $('#cx-lien'), formCode = $('#cx-code'), champ = $('#cx-champ'), etape = $('#cx-etape'), annuler = $('#cx-annuler')
    const choisir = $('#cx-comptes')
    choisir.onclick = () => { montrerCarte(false); if (corps.dataset.vue !== 'comptes') montrerVue('comptes') }
    annuler.onclick = () => {
      if (carte.dataset.etat === 'attente') { annuler.disabled = true; inv('connexion_annuler') }
      else choisir.click()
    }
    let action = null, minuteur = 0
    function montrerCarte(v) {
      carte.classList.toggle('cachee', !v)
      requestAnimationFrame(() => carte.classList.toggle('visible', v))
    }
    function etat(s) {
      clearTimeout(minuteur)
      if (s.etat === 'attente' && corps.dataset.vue) montrerVue(null)
      choisir.hidden = true; annuler.disabled = false; lien.onclick = null; action = null
      if (s.etat !== 'attente') champ.value = ''
      lien.hidden = true; formCode.hidden = true; bouton.hidden = false; bouton.disabled = false; etape.hidden = true; annuler.hidden = true
      carte.dataset.etat = s.etat
      switch (s.etat) {
        case 'ok': montrerCarte(false); return
        case 'verification':
          // on n'affiche rien si la vérification est rapide
          minuteur = setTimeout(() => etat({ etat: 'verification-lente' }), 1500); return
        case 'verification-lente':
          titre.textContent = 'Je prépare Claude…'; texte.textContent = 'Un instant.'
          bouton.hidden = true; etape.hidden = false; break
        case 'installation':
          titre.textContent = 'J’installe Claude Code'
          texte.textContent = s.t || 'Une minute ou deux, une seule fois. Tu n’as rien à faire.'
          bouton.hidden = true; etape.hidden = false; break
        case 'deconnecte':
          choisir.hidden = false
          titre.textContent = 'Connecte ton compte Claude'
          texte.textContent = s.t || 'Une seule fois : la page de connexion Claude s’ouvre dans ton navigateur, tu te connectes, et c’est prêt.'
          bouton.textContent = 'Se connecter avec Claude'; action = () => inv('se_connecter'); break
        case 'attente':
          titre.textContent = 'Termine la connexion dans ton navigateur'
          texte.textContent = 'Connecte-toi sur la page Claude qui vient de s’ouvrir, puis clique sur « Autoriser ». Je m’occupe du reste.'
          if (s.ajout) { titre.textContent = 'Connecte l’autre compte'; texte.textContent = 'Vérifie l’adresse du compte dans ton navigateur, puis clique sur « Autoriser ». Tu choisiras ensuite le compte à utiliser dans Hey Claude.'; annuler.hidden = false }
          bouton.hidden = true; etape.hidden = false; formCode.hidden = false
          if (s.lien) { lien.hidden = false; lien.onclick = ev => { ev.preventDefault(); window.barre.ouvrirLien(s.lien) } }
          break
        case 'bienvenue':
          titre.textContent = 'C’est prêt !'
          texte.textContent = 'Ton compte Claude est connecté. Demande-moi ce que tu veux.'
          if (s.meme) { titre.textContent = 'C’est le compte que tu utilises déjà'; texte.textContent = `Ton navigateur est resté sur ${s.email}. Change de compte sur claude.ai, puis recommence.`; bouton.hidden = false; bouton.textContent = 'Recommencer'; action = () => inv('compte_ajouter'); annuler.hidden = false; montrerCarte(true); return }
          if (s.ajout) {
            titre.textContent = 'Compte connecté'; texte.textContent = s.email + ' est disponible. Ton compte actuel reste actif jusqu’à ton choix.'
            bouton.textContent = 'Choisir un compte'; action = () => choisir.click(); montrerCarte(true); return
          }
          bouton.hidden = true
          minuteur = setTimeout(() => montrerCarte(false), 4000); break
        case 'ajout-rate':
          titre.textContent = 'Le compte n’est pas ajouté'; texte.textContent = `${s.t} Tu restes sur ton compte actuel.`
          bouton.textContent = 'Réessayer'; action = () => inv('compte_ajouter'); annuler.hidden = false; break
        case 'erreur':
          titre.textContent = 'Un souci'
          texte.textContent = s.t || 'Quelque chose n’a pas marché.'
          bouton.textContent = 'Réessayer'; action = () => inv('reessayer'); break
      }
      montrerCarte(true)
    }
    bouton.addEventListener('click', () => { if (action) { bouton.disabled = true; action() } })
    formCode.addEventListener('submit', ev => {
      ev.preventDefault()
      const c = champ.value.trim(); if (!c) return
      inv('code_connexion', { code: c }); champ.value = ''
      texte.textContent = 'Code envoyé, je vérifie…'
    })
    window.barre.sur('connexion', s => { if (s.etat === 'ok' && carte.dataset.etat === 'bienvenue') return; etat(s) })
    inv('etat_connexion').then(s => { if (!carte.dataset.etat) etat(s) })
  })
})()
