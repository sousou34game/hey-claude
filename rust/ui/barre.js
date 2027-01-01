// La barre : saisie, envoi, pièces jointes, conversations, réglages, petit mode / plein écran.

const saisie = $('#saisie'), envoyerBtn = $('#envoyer')
let fichiers = [], fenetreActive = null, selection = null            // occupe, texteDit… : dans chaque fenêtre (fenetres.js)
const plein = () => corps.classList.contains('plein')

// ───────────────── ce que Claude envoie ─────────────────
const ERREURS = [
  [/usage limit|limite|rate.?limit|429/i, 'Ta limite Claude est atteinte.', 'Elle se recharge toute seule. L’heure est dans « restants », en bas. Tu peux changer de compte pour ouvrir une autre conversation.', true],
  [/connecte d'abord|login|401|auth/i, 'Ton compte Claude n’est pas connecté.', 'Connecte-le une fois, puis recommence.', true],
  [/network|réseau|ENOTFOUND|fetch|timeout|internet/i, 'Je n’arrive pas à joindre Claude.', 'Vérifie ta connexion internet, puis réessaie.'],
]
const erreurClaire = t => { const e = ERREURS.find(x => x[0].test(t)); return e ? [e[1], e[2], t, !!e[3]] : ['Je me suis arrêté en route.', 'Touche « Réessayer » pour relancer ta demande.', t] }

// chaque évènement dit sa conversation : il va dans sa fenêtre, même si tu écris dans une autre
B.sur('claude', m => {
  const W = m.conv ? fenetreDe(m.conv) || (m.k === 'debut' && creerFenetre(m.conv)) : active
  if (W) avec(W, () => recevoir(m))
})
const dans = f => { const W = F; return () => avec(W, f) }                // un minuteur se souvient de sa fenêtre
const DERRIERE = /(?:running|moved|continues?)[^\n]{0,40}background|still running after \d+ ?m/i
const chercherTravail = id => { for (let i = tours.length - 1; i >= 0 && id; i--) { const w = tours[i].travaux.find(x => x.id === id); if (w) return w } return null }
// Claude passe à autre chose : ce qu'il pensait est dit
const penser = (t, oui) => { const w = t.travaux[t.travaux.length - 1]; if (!oui) F.pense = 0; if (w && w.genre === 'pensee' && !w.fin && !oui) w.fin = Date.now(); return w && w.genre === 'pensee' && !w.fin ? w : null }

function recevoir(m) {
  if (m.k === 'film') return recevoirFilm(m)
  if (m.k === 'compte-occupe') {
    const t = courant()
    if (t?.envoi?.question === m.q) {
      F.suivant = t.envoi
      tours.pop(); mettreOccupe(false); redessinerTout()
    } else if (t?.ajouts?.at(-1) === m.q) {
      t.ajouts.pop()
      if (F === active && !saisie.value) saisie.value = m.q
      else F.brouillon = m.q
    }
    avis(m.t); majEnvoyer(); return
  }
  // on vient d'arrêter : ce qui arrive encore de l'ancienne réponse ne compte plus
  if (F.finsAttendues) { if (m.k === 'fin' && m.arrete) { F.finsAttendues--; return } if (m.k !== 'debut') return; F.finsAttendues = 0 }
  let t = courant(); F.signe = Date.now()
  if (m.k === 'debut') {
    tourMobile = !!m.mobile
    if (m.suite && t) {                                                   // une commande de derrière a fini : la même réponse continue
      if (t.etat !== 'cours') { t.debut = Date.now() - t.duree * 1000; t.etat = 'cours'; t.erreur = null; t.suite = true; const s = seg(t); if (s) s.clos = true }
    } else {
      if (m.nouvelle && tours.length > (m.mobile ? 0 : 1)) { const g = m.mobile ? null : t; viderFil(); if (g) { g.el = null; tours = [g] } }
      if (m.mobile) { if (F === active) VOIX.stop(); t = nouveauTour(m.q, { mobile: true }) } else if (!t || t.etat !== 'cours') t = nouveauTour(m.q || '')
      t.debut = Date.now()
    }
    if (!m.suite) F.profilTravail = t.profil || profilModele
    delete t.envoi
    t.modele = m.modele; F.statut = ''; F.pense = 0
    ditJusqua = 0; texteDit = ''; commente = false; derniereAnnonce = 0
    mettreOccupe(true); tours.forEach(dessinerTour)
  }
  if (!t) return
  const cours = t.etat === 'cours', w = m.id ? chercherTravail(m.id) : null
  if (/^(?:texte|outil|outil-debut|geste|image)$/.test(m.k)) F.statut = ''
  switch (m.k) {
    case 'texte': {
      if (!cours) break
      penser(t)
      let s = seg(t); if (!s || s.actions.length || s.clos) s = ouvrirSeg(t)
      s.t += m.t; texteDit += m.t; parlerLaSuite(false); commente = true
      clearTimeout(minuteurParole); minuteurParole = setTimeout(dans(() => parlerLaSuite('pause')), 650); break
    }
    case 'bloc': { const s = cours && seg(t); if (s && s.t && !s.actions.length && !/\n\s*$/.test(s.t)) s.t += '\n\n'; if (texteDit && !/\n\s*$/.test(texteDit)) texteDit += '\n\n'; break }
    case 'reflechit': if (cours) F.pense = Date.now(); break
    case 'pensee': {
      t.pensee += m.t; if (!cours || !m.t.trim()) break
      let p = penser(t, true); if (!p) { p = travail(t, 'pensee' + t.travaux.length, ''); p.genre = 'pensee'; p.pret = true; p.depuis = p.debut }
      p.sortie += m.t; if (!t.travaux.some(x => x !== p && enRoute(x) && x.genre !== 'assistant')) montrer(p, t); break
    }
    // il commence à écrire sa commande ou son fichier : on le voit s'écrire
    case 'outil-debut': if (cours && !MUETS.test(m.nom)) { penser(t); montrer(travail(t, m.id, m.nom), t) } break
    case 'outil-texte': if (w && !w.pret) w.brut += m.t; break
    case 'outil': {
      if (!cours) break
      penser(t)
      const a = action(m.t)
      if (m.id && !MUETS.test(m.nom || '')) {
        const x = travail(t, m.id, m.nom); x.pret = true; x.entree = m.entree || {}; x.depuis = Date.now(); x.sous = !!m.sous; x.titre = a
        if (x.genre !== 'ecran') montrer(x, t)
      }
      if (!a || /toolsearch/i.test(a)) break
      const s = seg(t) || ouvrirSeg(t); if (s.actions[s.actions.length - 1] !== a) s.actions.push(a)
      clearTimeout(minuteurParole); parlerLaSuite('pause')
      // action non commentée par Claude : une phrase simple, pas plus d'une toutes les 7 s, jamais par-dessus la voix
      if (m.dire && F === active && !tourMobile && !commente && !VOIX.enCours() && Date.now() - derniereAnnonce > 7000) { VOIX.dire(m.dire); derniereAnnonce = Date.now() }
      commente = false; break
    }
    case 'sortie-direct': if (w && !w.fin) w.sortie = m.t; break
    case 'sortie': {
      if (!w) break
      if (w.genre === 'commande' && !m.erreur && DERRIERE.test(m.t)) { w.derriere = true; break }   // elle continue derrière, sa sortie aussi
      w.sortie = m.t; w.erreur = !!m.erreur; w.patch = m.patch; w.fin = Date.now(); w.pret = true
      if (cours && w.genre !== 'ecran' && !w.sous) montrer(w, t); break
    }
    case 'derriere': F.derriere = m.l; for (const x of m.l) { const y = chercherTravail(x.id); if (y && !y.fin) { y.derriere = true; x.t = dire(y) } } break
    case 'derriere-fini': if (w) { w.fin = Date.now(); w.derriere = false; w.erreur = !!m.rate } F.derriere = F.derriere.filter(x => x.id !== m.id); break
    // un geste de Mini, avec ses mots : « Je clique sur « Valider » »
    case 'geste': {
      if (!cours) break
      const s = seg(t) || ouvrirSeg(t), g = s.gestes ??= []; if (g[g.length - 1] !== m.t) g.push(m.t)
      if (w && (w.gestes ??= [])[w.gestes.length - 1]?.t !== m.t) w.gestes.push({ t: m.t, rang: ++ordre }); break
    }
    case 'image': {
      const c = { src: m.src, fichier: m.fichier, direct: !!m.direct, rang: ++ordre, w, etape: t.plan.length ? iciPlan(t) : -1 }
      t.captures.push(c); if (w) w.images.push(c); if (cours) montrer(c, t)
      // un long travail à l'écran : on garde les moments, pas chaque image du film
      if (t.captures.length > 60) { const v = t.captures.splice(Math.max(0, t.captures.findIndex(x => x.direct && x !== vueChoisie)), 1)[0]; if (v.w) v.w.images = v.w.images.filter(x => x !== v) }
      break
    }
    case 'fichier': if (!t.fichiers.some(f => f.chemin.toLowerCase() === m.chemin.toLowerCase())) t.fichiers.push({ chemin: m.chemin, cree: !!m.cree }); break
    case 'plan': t.plan = m.l.map((x, i) => ({ t: x, fait: !!(t.plan[i] && t.plan[i].t === x && t.plan[i].fait) })); t.segs.forEach(s => { s.p = 0 }); break
    case 'coche': if (t.plan[m.n - 1]) { t.plan[m.n - 1].fait = true; const s = seg(t); if (s) s.clos = true } break
    case 'projet': t.projet = m.nom || ''; break                            // Claude a rangé la conversation
    case 'file': if (cours && !t.ajouts.includes(m.t)) t.ajouts.push(m.t); break           // ajouté depuis le téléphone
    case 'statut': F.statut = m.t; break
    case 'relance': F.statut = 'Je m’étais bloqué, je reprends'; for (const x of t.travaux) if (!x.fin && !x.derriere) { x.fin = Date.now(); x.coupe = true } break
    case 'erreur': t.erreur = erreurClaire(m.t); break
    case 'fin': finir(t, m.arrete, m.echap); break
  }
  dessiner(); majEnvoyer()
  if (F.suivant && !F.occupe && !F.derriere.length) envoyerSuite(F)
}
// un tour ne se termine (et ne s'enregistre) qu'une fois
function finir(t, arrete, echap) {
  if (t.etat !== 'cours') return
  const s = seg(t), n = Date.now(); if (s) s.fin = n
  t.duree = (n - t.debut) / 1000; t.echap = !!echap
  t.etat = t.erreur ? 'erreur' : arrete ? 'arrete' : 'fini'
  for (const w of t.travaux) if (!w.fin && !(w.derriere && !arrete)) { w.fin = n; w.coupe = !!arrete }
  if (arrete) { F.derriere = []; F.suivant = null }
  F.statut = ''; F.pense = 0; if (vueChoisie) vueChoisie = null
  mettreOccupe(false); clearTimeout(minuteurParole)
  if (!arrete) { SONS.reponse(); parlerLaSuite(true) }
  if (F !== active) F.nouveau = !arrete; else if (!VOIX.enCours()) LOGO.etat('repos')
  if (!t.q) return
  F.garde = enregistrer(t, !!t.suite)
}
function enregistrer(t, remplace) {
  const l = etapes(t).map(x => ({ t: nomEtape(x), d: x.actions, g: x.gestes, s: Math.round((x.fin - x.debut) / 1000), p: x.p }))
  return B.memoriser({ conv: F.id, modele: t.modele, remplace, films: filmsVus(t).slice(-12).map(f => ({ f: f.fichier, m: f.moments, k: f.etape })), q: [t.q, ...t.ajouts].join('\n+ '), r: texteTour(t).replace(/\[\[[^\]]*\]\]\n?/g, ''), fin: reponse(t), attend: !!question(t), etapes: l, duree: Math.round(t.duree), plan: t.plan, joints: t.joints || [], captures: t.captures.map(c => c.fichier).slice(-30), fichiers: t.fichiers, travaux: faits(t).slice(-60).map(garder) })
}
function mettreOccupe(v) {
  occupe = v
  if (F === active) { corps.classList.toggle('occupe', v); LOGO.etat(v ? 'reflexion' : VOIX.enCours() ? 'parole' : 'repos') }
  majEnvoyer()
}

// découpe en phrases ce qui est arrivé et pas encore dit (rien après un bloc de code ouvert)
function parlerLaSuite(tout) {
  // une seule voix : celle de la conversation où tu es
  if (F !== active || tourMobile || !VOIX.estActif()) { ditJusqua = texteDit.length; return }
  let lisible = texteDit.replace(/\[\[[^\]]*$/, '')
  if ((lisible.match(/```/g) || []).length % 2) lisible = lisible.slice(0, lisible.lastIndexOf('```'))
  const reste = (tout === true ? texteDit : lisible).slice(ditJusqua), re = /[^.!?…\n]*?[.!?…]+(?=\s|$)|[^\n]+\n/g
  let m, fin = 0
  while ((m = re.exec(reste))) { if (m[0].trim().length < 2 && tout !== true) continue; fin = m.index + m[0].length }
  if (tout === true) fin = reste.length
  // la toute première phrase part seule ; ensuite des morceaux d'environ 140 caractères, moins de coupures
  if (fin > 0 && (tout || ditJusqua === 0 || reste.slice(0, fin).trim().length >= 140)) { VOIX.dire(reste.slice(0, fin)); ditJusqua += fin }
}
window.addEventListener('voix-finie', () => { majEnvoyer() })

// ───────────────── un seul bouton, qui dit ce qu'il fait ─────────────────
const majEnvoyer = () => avec(active, () => {
  // un texte sélectionné accompagne la demande, il n'en est pas une
  const plein = saisie.value.trim() || fichiers.length
  const parle = VOIX.enCours()
  const relais = autreProfilAuTravail(F)
  const info = $('#relais')
  info.hidden = !relais && !F.suivant
  info.querySelector('button').hidden = !F.suivant
  const texte = F.suivant
    ? (F.suivant.profil === profilModele ? 'À suivre' : 'En attente du compte choisi') + ' · ' + F.suivant.question
    : relais ? 'L’autre compte termine sa réponse. La suite partira sur le compte actif.' : ''
  if (info.title !== texte) {
    info.querySelector('span').textContent = texte
    info.title = texte
  }
  const stop = occupe && !plein; envoyerBtn.classList.toggle('arret', stop)
  envoyerBtn.textContent = relais && plein ? 'À suivre' : occupe ? (stop ? 'Arrêter' : 'Ajouter') : plein ? 'Envoyer' : parle ? 'Couper la voix' : 'Parler'
  const t = courant()
  saisie.placeholder = corps.dataset.vue === 'conversations' ? 'Cherche une conversation' : occupe ? 'Ajoute une précision' : t && question(t) ? 'Réponds à Claude' : t ? 'Demande autre chose' : 'Demande à Claude'
})
new MutationObserver(majEnvoyer).observe(corps, { attributes: true, attributeFilter: ['data-vue'] })
function toutArreter() {
  if (occupe) { F.finsAttendues++; B.arreter(F.id) }
  VOIX.stop()
  const t = courant(); if (t && t.etat === 'cours') finir(t, true)
  dessiner(); majEnvoyer()
}
// ce qui tourne encore derrière, sans réponse en cours
function arreterDerriere() { F.suivant = null; F.finsAttendues++; B.arreter(F.id); F.derriere = []; for (const t of tours) for (const w of t.travaux) if (!w.fin) { w.fin = Date.now(); w.derriere = false; w.coupe = true } redessinerTout() }
window.envoyerTexte = t => { saisie.value = t; envoyer() }
function envoyer() {
  if (basculeCompte) { avis('Changement de compte en cours…'); return }
  const ecrit = saisie.value.trim()
  if (corps.dataset.vue === 'conversations') { const p = $('#liste-conv .conv'); if (p) p.click(); return }
  if (F.suivant && (ecrit || fichiers.length)) { avis('Un message est déjà en attente dans ce fil.'); return }
  if (autreProfilAuTravail(F) && (ecrit || fichiers.length)) {
    F.suivant = { conv: F.id, profil: profilModele, modele: choixModele.value, question: ecrit || 'Regarde les fichiers joints.', contexte: blocContexte(), fichiers: [...fichiers] }
    saisie.value = ''; viderPieces(); fenetreActive = null
    montrerVue(null); majEnvoyer(); return
  }
  // Claude travaille et tu as écrit quelque chose : ça s'ajoute à son travail, rien n'est coupé
  const regarde = fichiers.length ? 'Regarde ' + (fichiers.length > 1 ? 'ces fichiers.' : 'ce fichier.') : ''
  if (occupe && (ecrit || regarde)) {
    const c = courant(), q = ecrit || regarde; c.ajouts.push(q); c.joints = [...(c.joints || []), ...fichiers]; SONS.envoyer(); noterDemande(q); saisie.value = ''
    B.demander({ conv: F.id, profil: profilModele, question: q, contexte: blocContexte(), fichiers: [...fichiers] }); viderPieces(); fenetreActive = null
    dessiner(); return
  }
  if (occupe) return toutArreter()
  const t = ecrit || regarde
  if (!t) { if (VOIX.enCours()) return toutArreter(); window.dispatchEvent(new Event('parler')); return }
  VOIX.stop(); montrerVue(null)
  const envoi = { conv: F.id, profil: profilModele, modele: choixModele.value, question: t, contexte: blocContexte(), fichiers: [...fichiers] }
  F.profilTravail = profilModele
  nouveauTour(t, { profil: profilModele, envoi, joints: envoi.fichiers }); mettreOccupe(true); SONS.envoyer(); noterDemande(t)
  saisie.value = ''
  B.demander(envoi); viderPieces(); fenetreActive = null
  redessinerTout(); majEnvoyer()
}
function autreProfilAuTravail(w) {
  return (w.occupe || w.derriere.length > 0) && w.profilTravail && w.profilTravail !== profilModele
}
async function envoyerSuite(w) {
  const d = w.suivant
  if (!d) return
  try { await w.garde } catch { avis('Impossible de sauvegarder le fil. Le message reste en attente.'); return }
  if (!fenetres.includes(w) || w.suivant !== d || w.occupe || w.derriere.length || basculeCompte || profilModele !== d.profil) return
  w.suivant = null
  avec(w, () => {
    w.profilTravail = d.profil
    nouveauTour(d.question, { profil: d.profil, envoi: d, joints: d.fichiers }); mettreOccupe(true); noterDemande(d.question)
    B.demander(d)
  })
  redessinerTout(); majEnvoyer()
}
$('#relais button').onclick = () => { active.suivant = null; majEnvoyer(); saisie.focus() }
$('#barre').addEventListener('submit', e => { e.preventDefault(); envoyer() })
$('#micro').onclick = () => window.dispatchEvent(new Event('parler'))

// ───────── demandes précédentes : ↑ / ↓ ─────────
let demandes = [], rappel = -1, brouillon = ''
function noterDemande(t) { B.demande(t); demandes = [t, ...demandes.filter(x => x !== t)]; rappel = -1 }
B.historique().then(h => { if (h && !versionProfil) demandes = h.demandes || [] })
saisie.addEventListener('input', () => { rappel = -1; majEnvoyer(); if (corps.dataset.vue === 'conversations') listeConversations() })
saisie.addEventListener('keydown', e => {
  if (e.key === 'Backspace' && !saisie.value && fichiers.length) { [...document.querySelectorAll('#pieces .piece:not(.part) button')].at(-1)?.click(); return }
  if (corps.dataset.vue === 'conversations') { if (e.key === 'ArrowDown') { const p = $('#liste-conv .conv'); if (p) { e.preventDefault(); p.focus() } } return }
  if (e.key === 'ArrowUp' && (rappel >= 0 || !saisie.value)) {
    e.preventDefault(); if (rappel < 0) brouillon = saisie.value
    if (rappel < demandes.length - 1) saisie.value = demandes[++rappel]
    majEnvoyer()
  } else if (e.key === 'ArrowDown' && rappel >= 0) { e.preventDefault(); rappel--; saisie.value = rappel >= 0 ? demandes[rappel] : brouillon; majEnvoyer() }
})

// ───────── contexte : la fenêtre que tu regardais et ce que tu y avais sélectionné ─────────
const NOMS_APPLIS = { chrome: 'Chrome', msedge: 'Edge', firefox: 'Firefox', code: 'VS Code', winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint', outlook: 'Outlook', notepad: 'Bloc-notes', explorer: 'Explorateur', discord: 'Discord', acrobat: 'Acrobat', acrord32: 'Acrobat', olk: 'Outlook', whatsapp: 'WhatsApp', telegram: 'Telegram', notion: 'Notion', obsidian: 'Obsidian', slack: 'Slack', spotify: 'Spotify' }
const nomAppli = p => NOMS_APPLIS[String(p || '').toLowerCase()] || p || 'la fenêtre'
function piece(texte, titre, retirer) {
  const e = el('<div class="piece"><span></span><button type="button" aria-label="Retirer">×</button></div>')
  e.title = titre; e.firstChild.textContent = texte
  e.lastChild.onclick = () => { e.remove(); retirer(); majEnvoyer(); saisie.focus() }
  $('#pieces').append(e); majEnvoyer(); return e
}
function ajouterFichier(chemin) {
  if (!chemin || fichiers.includes(chemin)) return null
  fichiers.push(chemin)
  const e = carteJointe(chemin, () => { fichiers = fichiers.filter(f => f !== chemin) })
  $('#pieces').append(e); rangerPieces(); majEnvoyer(); return e
}
function viderPieces() { fichiers = []; selection = null; $('#pieces').textContent = ''; rangerPieces(); majEnvoyer() }
B.sur('contexte', c => {
  fenetreActive = c.titre || c.programme ? { titre: c.titre, programme: c.programme } : null
  $('#pieces .selection')?.remove(); selection = null
  if (c.texte) { selection = c; piece('Texte sélectionné dans ' + nomAppli(c.programme), c.texte.slice(0, 600), () => { selection = null }).classList.add('selection') }
  if (c.fichiers && c.fichiers.length) recevoirFichiers(c.fichiers)
})
function blocContexte() {
  const l = []
  if (fenetreActive) l.push(`Fenêtre au premier plan quand l'utilisateur a ouvert la barre : « ${fenetreActive.titre} » (${fenetreActive.programme}).`)
  if (selection) l.push(`Texte qu'il avait sélectionné dans ${nomAppli(selection.programme)} (« ça », « ce texte », « ce mail »… désignent sans doute ceci) :\n<<<\n${selection.texte}\n>>>`)
  return l.length ? `[Contexte automatique de Hey Claude, à utiliser seulement si la demande s'y rapporte]\n${l.join('\n')}` : ''
}

// ───────────────── conversations ─────────────────
let histo = { conversations: [] }
function jourDe(t) {
  const d = new Date(t), auj = new Date(); auj.setHours(0, 0, 0, 0)
  const j = Math.ceil((auj - d) / 864e5)
  return d >= auj ? 'Aujourd’hui' : j <= 1 ? 'Hier' : j <= 6 ? 'Cette semaine' : 'Plus ancien'
}
const heure = t => { const d = new Date(t), j = jourDe(t), h = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); return j === 'Aujourd’hui' || j === 'Hier' ? h : j === 'Cette semaine' ? d.toLocaleDateString('fr-FR', { weekday: 'long' }) : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) }
// ───────────────── projets : Claude y range les conversations tout seul, ici on ne fait que regarder ─────────────────
let projetVu = null                                                        // identifiant du projet affiché ; null : toutes les conversations
let enProjets = false                                                      // ouvert par le bouton « Projets » : les projets d'abord
const projetDe = id => (histo.projets || []).find(p => p.id === id)
function rendreProjets() {
  const compte = id => histo.conversations.filter(c => c.projet === id)
  const l = (histo.projets || []).filter(p => compte(p.id).length).sort((a, b) => Math.max(...compte(b.id).map(c => c.maj)) - Math.max(...compte(a.id).map(c => c.maj)))
  if (!l.some(p => p.id === projetVu)) projetVu = null
  const puce = (nom, id) => {
    const b = el('<button type="button" class="puce"></button>'); b.textContent = nom
    b.classList.toggle('fort', projetVu === id); b.setAttribute('aria-pressed', String(projetVu === id))
    b.onclick = () => { projetVu = projetVu === id ? null : id; listeConversations() }
    return b
  }
  $('#projets').hidden = !l.length
  $('#projets').replaceChildren(puce(enProjets ? 'Tous les projets' : 'Toutes', null), ...l.map(p => puce(p.nom, p.id)))
  // ce que Claude garde en tête, le plus récent d'abord
  const notes = (projetDe(projetVu)?.notes || '').split('\n').filter(Boolean).reverse()
  $('#retenu').hidden = !notes.length
  $('#retenu ul').replaceChildren(...notes.map(n => { const li = document.createElement('li'); li.textContent = n; return li }))
  $('#retenu ul').scrollTop = 0
}
function listeConversations() {
  const f = saisie.value.trim().toLowerCase(), boite = $('#liste-conv'); boite.textContent = ''
  rendreProjets()
  $('#titre-conv').textContent = enProjets ? 'Projets' : 'Conversations'
  if (enProjets && !projetVu && !f) { listeProjets(boite); return }
  const l = histo.conversations.filter(c => (!projetVu || c.projet === projetVu) && (!f || [c.titre, c.texte, c.fin, projetDe(c.projet)?.nom].join(' ').toLowerCase().includes(f)))
  $('#conv-aide').textContent = corps.classList.contains('voix') ? 'Dis « ouvre la 2 »' : l.length > 6 && !f ? 'Écris dans la barre pour chercher' : ''
  if (!l.length) { boite.append(el(`<p class="rien">${f ? 'Aucune conversation avec ces mots.' : 'Tes conversations apparaîtront ici dès ta première demande.'}</p>`)); return }
  let jour = ''
  l.forEach((c, i) => {
    const j = jourDe(c.maj); if (j !== jour) { jour = j; boite.append(el(`<p class="jour">${j}</p>`)) }
    boite.append(ligneConversation(c, i))
  })
}
// un projet par ligne : son nom et la dernière chose que Claude en a retenue
function listeProjets(boite) {
  $('#projets').hidden = true; $('#conv-aide').textContent = corps.classList.contains('voix') ? 'Dis « ouvre la 2 »' : ''
  const l = (histo.projets || []).map(p => ({ p, c: histo.conversations.filter(c => c.projet === p.id) }))
    .filter(x => x.c.length || x.p.notes).map(x => ({ ...x, maj: Math.max(0, ...x.c.map(c => c.maj)) })).sort((a, b) => b.maj - a.maj)
  if (!l.length) { boite.append(el('<p class="rien">Aucun projet pour l’instant. Claude en crée un tout seul quand tu parles d’un travail qui dure.</p>')); return }
  l.forEach(({ p, c, maj }, i) => {
    const b = el(`<button type="button" class="conv"><span class="no">${i + 1}</span><b class="mots"></b><time></time><small></small></button>`)
    const n = c.length, combien = `${n} conversation${n > 1 ? 's' : ''}`, note = (p.notes || '').split('\n').filter(Boolean).pop()
    b.querySelector('b').textContent = p.nom; b.querySelector('time').textContent = maj ? heure(maj) : ''
    b.querySelector('small').textContent = note ? `${combien} · ${note}` : combien
    b.onclick = () => { projetVu = p.id; listeConversations(); saisie.focus() }
    boite.append(b)
  })
}
function ligneConversation(c, i) {
    const b = el(`<button type="button" class="conv"><span class="no">${i + 1}</span><b class="mots"></b><time></time><small></small>${c.fenetre && fenetreDe(c.fenetre) ? '<span class="reponds ouverte">ouverte</span>' : c.attend ? '<span class="reponds">attend ta réponse</span>' : ''}</button>`)
    b.querySelector('b').textContent = c.titre; b.querySelector('time').textContent = heure(c.maj)
    b.querySelector('small').textContent = c.fin || `${c.n} demande${c.n > 1 ? 's' : ''}`
    const p = projetDe(c.projet); if (p && p.id !== projetVu) { const s = el('<span class="du-projet"></span>'); s.textContent = p.nom; b.querySelector('small').prepend(s) }
    b.onclick = e => ouvrirConversation(c.cle, e.ctrlKey)
    b.onauxclick = e => { if (e.button === 1) ouvrirConversation(c.cle, true) }
    return b
}
// accueil du plein écran : les trois dernières conversations, celles qui t'attendent d'abord
async function accueil() {
  if (active.tours.length || !plein()) return
  const generation = versionProfil, historique = await B.historique()
  if (generation !== versionProfil) return
  histo = historique || histo
  const l = [...histo.conversations].slice(0, 12).sort((a, b) => (!!b.attend - !!a.attend) || b.maj - a.maj).slice(0, 3)
  $('#reprendre').replaceChildren(...l.map((c, i) => { const b = ligneConversation(c, i); if (jourDe(c.maj) !== 'Aujourd’hui') b.querySelector('time').textContent = jourDe(c.maj) === 'Hier' ? 'hier' : heure(c.maj); return b }))
}
$('#liste-conv').addEventListener('keydown', e => {
  const l = [...document.querySelectorAll('.conv')], i = l.indexOf(document.activeElement)
  if (e.key === 'ArrowDown' && i < l.length - 1) { e.preventDefault(); l[i + 1].focus() }
  if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? l[i - 1] : saisie).focus() }
})
// rouvre une conversation : la prochaine demande la continue. Celle d'ici travaille : elle s'ouvre à côté.
async function ouvrirConversation(cle, cote) {
  const la = histo.conversations.find(c => c.cle === cle), deja = la && la.fenetre && fenetreDe(la.fenetre)
  if (deja && deja.tours.length) { saisie.value = ''; montrerVue(null); activer(deja); return }
  if (cote ? tours.length : occupe || F.derriere.length) { saisie.value = ''; montrerVue(null); if (!ouvrirACote()) return }
  VOIX.stop()
  const generation = versionProfil, W = active, c = await B.conversation(W.id, cle); if (!c || generation !== versionProfil) return
  avec(W, () => {
    viderFil()
    for (const e of c.echanges) {
      const [q, ...ajouts] = String(e.q).split('\n+ ')
      const segs = (e.etapes || []).map(s => ({ t: s.t, actions: s.d || [], gestes: s.g || [], debut: 0, fin: (s.s || 0) * 1000, p: s.p ?? -1 }))
      // avant la version 2.1, tout le texte était mélangé : la réponse est le dernier morceau
      segs.push({ t: e.fin || (segs.length ? String(e.r).split(/\n\n/).slice(segs.length).join('\n\n') || e.r : e.r) || '', actions: [], debut: 0, fin: 0, p: -1 })
      const captures = (e.captures || []).map(x => ({ ...x, rang: ++ordre })), travaux = (e.travaux || []).map(g => reprendre(g, captures))
      for (const w of travaux) for (const x of w.images) { x.w = w; x.rang = ++ordre }
      const t = nouveauTour(q, { ajouts, segs, joints: e.joints || [], modele: e.modele, plan: e.plan || [], fichiers: e.fichiers || [], captures, travaux, duree: e.duree || 0, etat: 'fini' })
      for (const m of e.films || []) { const f = unFilm(t, m); terminer(f, m); f.moments = m.moments || []; f.etape = m.etape ?? -1; t.films.push(f) }
    }
  })
  saisie.value = ''; montrerVue(null); redessinerTout(); majEnvoyer(); saisie.focus()
}
// ici si Claude est libre ; à côté s'il travaille, il continue
async function nouvelleConversation(ici) {
  if (ici !== true && (occupe || F.derriere.length)) { ouvrirACote(); return }
  if (occupe) toutArreter()
  VOIX.stop(); const W = active; viderFil(); W.nouveau = false; montrerVue(null); saisie.value = ''; majEnvoyer(); accueil(); saisie.focus()
  await W.garde; B.nouvelle(W.id)
}

// ───────────────── une seule vue à la fois ─────────────────
async function montrerVue(v) {
  if (v === corps.dataset.vue) v = null
  if (corps.dataset.vue === 'conversations' && v !== 'conversations') saisie.value = ''
  corps.dataset.vue = v || ''; corps.classList.toggle('vue-ouverte', !!v)
  $('#conversations').hidden = v !== 'conversations'; $('#reglages').hidden = v !== 'reglages'; $('#comptes').hidden = v !== 'comptes'
  for (const b of document.querySelectorAll('.raccourci-compte')) { b.classList.toggle('fort', v === 'comptes'); b.setAttribute('aria-expanded', String(v === 'comptes')) }
  if (v === 'comptes') { $('#comptes').scrollTop = 0; lireComptes() }
  marquerVue(v)
  if (v === 'reglages') { lireComptes(); peindreReglages(await B.config()) }
  if (v === 'conversations') {
    const generation = versionProfil, h = await B.historique()
    if (generation !== versionProfil || corps.dataset.vue !== v) return
    histo = h || histo; demandes = histo.demandes || demandes; listeConversations()
  }
  if (fenetres.length > 1) dessinerSuivi()                                // côte à côte : la vue prend la place, puis la rend
  if (!v) requestAnimationFrame(() => suivreBas(true))
  if (v === 'comptes') $('#titre-comptes').focus(); else saisie.focus()
}

// « Conversations » et « Projets » ouvrent la même vue ; recliquer le même bouton la ferme
function voirConversations(projets) {
  const ouverte = corps.dataset.vue === 'conversations'
  if (ouverte && enProjets === projets && !(projets && projetVu)) return montrerVue(null)
  enProjets = projets; projetVu = null
  if (!ouverte) return montrerVue('conversations')
  marquerVue('conversations'); listeConversations(); saisie.focus()
}
function marquerVue(v) {
  for (const b of document.querySelectorAll('[data-action=conversations], [data-action=projets], [data-action=reglages]')) b.classList.toggle('fort', b.dataset.action === (v === 'conversations' && enProjets ? 'projets' : v))
}

// ───────────────── petit mode / plein écran ─────────────────
let raccourci = 'Ctrl + Espace'
function poserMode(p, d = {}) {
  corps.classList.toggle('plein', p); corps.classList.toggle('petit', !p)
  corps.classList.toggle('discret', !!d.discret); $('#discret').hidden = !d.discret
  corps.classList.remove('cede'); $('#discret small').textContent = corps.classList.contains('voix') ? 'Dis « stop » pour arrêter' : raccourci + ' pour revenir'; if (d.discret && corps.dataset.vue) montrerVue(null)
  if (d.fond) document.documentElement.style.setProperty('--bureau', `url("${d.fond}")`)
  document.documentElement.style.setProperty('--taches', (d.taches || 0) + 'px')
  soleil.place = null; redessinerTout(); accueil()
}
// la fenêtre change de taille : la page s'efface, puis revient dès que la nouvelle taille est là
let finChange = 0
function changement() { clearTimeout(finChange); requestAnimationFrame(() => requestAnimationFrame(() => corps.classList.remove('change'))) }
addEventListener('resize', () => { if (corps.classList.contains('change')) changement() })
B.sur('mode', d => {
  const autre = !!d.plein !== plein() || !!d.discret !== corps.classList.contains('discret')
  if (autre && corps.classList.contains('ouvert')) { corps.classList.add('change'); clearTimeout(finChange); finChange = setTimeout(changement, 320) }
  poserMode(!!d.plein, d)
})
function changerTaille(p = !plein()) { localStorage.mode = p ? 'plein' : 'petit'; B.mode(p) }

let restants = '', restantsLong = ''
const ACTIONS = {
  conversations: () => voirConversations(false), projets: () => voirConversations(true), reglages: () => montrerVue('reglages'), 'fermer-vue': () => montrerVue(null),
  nouvelle: () => nouvelleConversation(), cote: ouvrirACote, ensemble: coteACote, direct: revenirDirect, coulisses: () => { coulisses = !coulisses; localStorage.coulisses = coulisses ? '1' : '0'; dessinerSuivi() }, taille: () => changerTaille(),
  comptes: () => {
    const carte = $('#connexion')
    if (!carte.classList.contains('cachee')) {
      if (['deconnecte','bienvenue','ajout-rate'].includes(carte.dataset.etat)) $('#cx-comptes').click()
      else if (!$('#cx-annuler').hidden) $('#cx-annuler').focus()
      return
    }
    montrerVue('comptes')
  },
  'ajouter-compte': async () => {
    if (basculeCompte) return
    montrerVue(null)
    try { await B.compteAjouter() } catch { avis('Impossible d’ouvrir la connexion Claude. Réessaie.') }
  },
  limites: () => { B.usage(); document.querySelectorAll('.limite').forEach(b => { const long = b.dataset.long = b.dataset.long ? '' : '1'; b.textContent = long ? restantsLong : restants }) },
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-action]'); if (b) ACTIONS[b.dataset.action]() })
const quand = t => { const h = new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); return new Date(t).toDateString() === new Date().toDateString() ? h : new Date(t).toLocaleDateString('fr-FR', { weekday: 'long' }) + ' ' + h }
B.sur('usage', u => {
  if (!u || !u.cinq) return
  const r = x => Math.max(0, Math.round(100 - x.pct))
  restants = `${r(u.cinq)} % restants`
  restantsLong = `${r(u.cinq)} % restants${u.cinq.reset ? `, recharge à ${quand(u.cinq.reset)}` : ''}${u.semaine ? `. Semaine : ${r(u.semaine)} %` : ''}`
  document.querySelectorAll('.limite').forEach(b => { b.hidden = false; b.textContent = b.dataset.long ? restantsLong : restants })
})

// ───────────────── réglages ─────────────────
const regler = (cle, v) => B.regler(cle, v)
function listeVoix(liste, choisie) {
  const boite = $('#liste-voix'); boite.textContent = ''
  for (const v of liste) {
    const b = el('<button type="button" class="une-voix" role="radio"><b></b><small></small></button>')
    b.firstChild.textContent = v.nom; b.lastChild.textContent = v.desc
    const la = x => { b.classList.toggle('choisie', x); b.setAttribute('aria-checked', x) }; la(v.id === choisie)
    b.onclick = () => { boite.querySelectorAll('.choisie').forEach(x => { x.classList.remove('choisie'); x.setAttribute('aria-checked', false) }); la(true); B.choisirVoix(v.id); VOIX.essai(v.id) }
    boite.append(b)
  }
}
const lier = (id, v, f) => { const e = $(id); e.checked = v; e.onchange = () => f(e.checked) }
// Les profils sont isolés dans Claude Code. Une bascule ne rejoue jamais une demande.
// La barre est commune aux onglets, le choix reste propre à chaque profil local.
const choixModele = $('#modele')
let profilModele = null
function chargerModele(id) {
  if (id === profilModele) return
  profilModele = id
  choixModele.value = 'auto'
  if (id) {
    try {
      const lu = localStorage.getItem('modele.' + id)
      if ([...choixModele.options].some(o => o.value === lu)) choixModele.value = lu
    } catch { /* La sélection reste utilisable sans stockage. */ }
  }
  choixModele.disabled = basculeCompte
}
choixModele.addEventListener('change', () => {
  if (profilModele) {
    try { localStorage.setItem('modele.' + profilModele, choixModele.value) }
    catch { avis('Le choix du modèle vaut pour cette ouverture uniquement.') }
  }
  if (occupe) avis('Le nouveau choix s’appliquera après la réponse en cours.')
})
choixModele.addEventListener('keydown', e => {
  if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') e.stopPropagation()
})

let historiqueCommun = false
let comptes = [], basculeCompte = false, lectureComptes = 0, versionProfil = 0
function etatComptes(t) {
  const etat = $('#etat-comptes')
  etat.textContent = t; etat.hidden = !t
}
function occuperComptes(v) {
  basculeCompte = v
  choixModele.disabled = v
  $('#reunir').disabled = v
  $('#comptes').setAttribute('aria-busy', String(v))
  for (const b of document.querySelectorAll('#liste-comptes button, [data-action=ajouter-compte]')) b.disabled = v
}
async function lireComptes() {
  const n = ++lectureComptes
  if (!basculeCompte) etatComptes(comptes.length ? '' : 'Lecture des comptes…')
  try {
    const l = await B.comptes()
    if (n === lectureComptes) { peindreComptes(l); if (!basculeCompte) etatComptes('') }
  } catch {
    if (n !== lectureComptes) return
    if (profilModele === null) chargerModele('')
    etatComptes('Comptes indisponibles. Ferme ce panneau et réessaie.')
  }
}
async function changerCompte(id) {
  if (basculeCompte) return
  if (!historiqueCommun && fenetres.some(w => w.occupe || w.derriere.length)) { etatComptes('Réunis tes conversations ou attends la fin du travail en cours.'); return }
  if (!historiqueCommun && (fichiers.length || selection || saisie.value.trim() || fenetres.some(w => w !== active && w.brouillon.trim()))) {
    etatComptes('Garde ou efface ton brouillon et retire les pièces jointes avant de changer de compte.'); return
  }
  occuperComptes(true); saisie.readOnly = true; etatComptes('Vérification de la connexion…')
  try {
    await Promise.all(fenetres.map(w => w.garde))
    const email = await B.compteChanger(id)
    avis('Compte utilisé dans Hey Claude · ' + email)
  } catch (e) { etatComptes(String(e)); avis(String(e)) }
  finally {
    saisie.readOnly = false; occuperComptes(false)
    for (const w of fenetres) if (w.suivant) envoyerSuite(w)
  }
}
$('#reunir').onclick = async () => {
  if (basculeCompte || historiqueCommun) return
  occuperComptes(true)
  try {
    await Promise.all(fenetres.map(w => w.garde))
    peindreComptes(await B.reunirConversations())
    histo = await B.historique()
    demandes = histo.demandes || []
    const n = histo.conversations.length
    etatComptes(n + (n === 1 ? ' conversation' : ' conversations') + ' dans ton historique commun.')
  } catch (e) { etatComptes(String(e)) }
  finally { occuperComptes(false) }
}
function peindreComptes(l) {
  comptes = Array.isArray(l) ? l : []
  const a = comptes.find(c => c.actif)
  chargerModele(a?.id || '')
  historiqueCommun = !!a?.commun
  $('#partage').hidden = historiqueCommun || comptes.length < 2
  $('#aide-historique').textContent = historiqueCommun
    ? 'Historique commun sur ce PC. Tu peux changer de compte pendant une réponse. Le compte précédent termine son travail, le nouveau reçoit les derniers échanges au prochain envoi.'
    : 'Chaque profil a son historique. Changer de compte ici laisse VS Code et le terminal intacts.'
  $('#compte-actif').textContent = a?.email || 'Compte principal'
  for (const b of document.querySelectorAll('.raccourci-compte')) b.title = 'Changer de compte Claude' + (a ? ' · ' + a.email : '')
  const boite = $('#liste-comptes'); boite.replaceChildren()
  for (const c of comptes) {
    const d = el('<div class="un-compte"><span aria-hidden="true" class="initiale"></span><div class="identite"><b></b><small></small></div></div>')
    d.firstChild.textContent = (c.email || 'C').slice(0,1).toUpperCase()
    d.querySelector('b').textContent = c.email
    d.querySelector('small').textContent = [c.principal ? 'Compte principal' : 'Hey Claude', c.offre, c.organisation && !c.organisation.includes('@') ? c.organisation : ''].filter(Boolean).join(' · ')
    if (c.actif) d.append(el('<span class="actuel">✓ Actif</span>'))
    else {
      if (!c.principal) {
        const r = el('<button type="button" class="lien retirer">Déconnecter</button>')
        r.title = 'Déconnecter ' + c.email + ' de Hey Claude'
        r.onclick = async () => {
          if (!r.dataset.sur) { r.dataset.sur = 1; r.textContent = 'Confirmer'; r.classList.add('fort'); return }
          occuperComptes(true)
          try { peindreComptes(await B.compteRetirer(c.id)); etatComptes('Compte déconnecté.') }
          catch (e) { etatComptes(String(e)) }
          finally { occuperComptes(false) }
        }
        d.append(r)
      }
      const b = el('<button type="button" class="contour utiliser">Utiliser</button>')
      b.setAttribute('aria-label', 'Utiliser ' + c.email); b.onclick = () => changerCompte(c.id); d.append(b)
    }
    boite.append(d)
  }
  occuperComptes(basculeCompte)
}
B.sur('comptes', l => { ++lectureComptes; peindreComptes(l); etatComptes('') })
B.sur('profil-change', async l => {
  ++lectureComptes; const generation = ++versionProfil
  peindreComptes(l); etatComptes(''); restants = restantsLong = ''
  document.querySelectorAll('.limite').forEach(b => { b.hidden = true; b.textContent = ''; b.dataset.long = '' })
  if (historiqueCommun) {
    montrerVue(null); majEnvoyer(); saisie.focus()
    const h = await B.historique()
    if (generation === versionProfil && h) { histo = h; demandes = h.demandes || []; accueil() }
    if (!basculeCompte) for (const w of fenetres) if (w.suivant) envoyerSuite(w)
    return
  }
  VOIX.stop()
  for (const w of fenetres) avec(w, () => {
    clearTimeout(w.minuteurParole); clearTimeout(w.minuteurVue); w.nouveau = false; w.brouillon = ''; w.garde = undefined; w.finsAttendues = 0; viderFil()
  })
  fenetreActive = null; viderPieces(); saisie.value = ''; brouillon = ''; rappel = -1; demandes = []
  histo = { conversations: [] }; $('#reprendre').replaceChildren(); $('#liste-conv').replaceChildren()
  montrerVue(null); redessinerTout(); majEnvoyer(); saisie.focus()
  const h = await B.historique()
  if (generation === versionProfil) { histo = h || histo; demandes = histo.demandes || []; accueil() }
})
lireComptes()

function peindreReglages(c) {
  listeVoix(c.liste, c.voix)
  lier('#r-voix', c.voixActive !== false, v => { VOIX.actif(v); B.voixActive(v); $('#liste-voix').hidden = !v }); $('#liste-voix').hidden = c.voixActive === false
  lier('#r-appel', !!c.appel, v => regler('appel', v)); $('#reglage-appel').hidden = c.appelPossible === false
  lier('#r-icone', !!c.icone, v => { regler('icone', v); $('#reglage-opacite').hidden = !v }); $('#reglage-opacite').hidden = !c.icone
  lier('#r-taches', c.taches !== false, v => regler('taches', v))
  lier('#r-filmer', c.filmer !== false, v => regler('filmer', v))
  lier('#r-bureau', c.bureauApart === true, v => regler('bureauApart', v))
  const o = $('#r-opacite'); o.value = c.iconeOpacite || 10; $('#reglage-opacite output').textContent = o.value + ' %'
  o.oninput = () => { $('#reglage-opacite output').textContent = o.value + ' %'; regler('iconeOpacite', Number(o.value)) }
}
B.config().then(c => {
  peindreReglages(c); VOIX.actif(c.voixActive !== false)
  raccourci = String(c.raccourci || '').replace('Control', 'Ctrl').replace('Shift', 'Maj').replace('Space', 'Espace').split('+').join(' + ') || raccourci
  if (localStorage.mode === 'plein') B.mode(true, true)
})
B.sur('cede', oui => corps.classList.toggle('cede', !!oui))   // Mini travaille devant la barre discrète : elle s'efface
B.sur('clarte', sombre => corps.classList.toggle('sombre', !!sombre))   // ce qu'il y a derrière la barre discrète
B.sur('panneau-voix', () => { if (corps.dataset.vue !== 'reglages') montrerVue('reglages') })

// ───────────────── ouverture, fermeture, clavier ─────────────────
document.addEventListener('keydown', e => {
  if (e.key === 'F11') { e.preventDefault(); changerTaille() }
  if (e.ctrlKey && !e.altKey) {
    const n = Number(e.key), k = e.key.toLowerCase()
    const f = k === 'n' ? () => nouvelleConversation() : k === 't' || k === '\\' ? ouvrirACote : k === 'w' && fenetres.length > 1 ? () => fermerFenetre(active) : k === 'tab' && fenetres.length > 1 ? () => suivante(e.shiftKey ? -1 : 1) : n && fenetres[n - 1] ? () => activer(fenetres[n - 1]) : null
    if (f) { e.preventDefault(); f(); return }
  }
  if (e.key !== 'Escape') return
  if (!$('#connexion').classList.contains('cachee') && !$('#cx-annuler').hidden) { $('#cx-annuler').click(); return }
  // Échap annule ce qui est devant : la vue ouverte, puis la réponse en cours, puis le micro, puis la barre
  if (corps.dataset.vue) montrerVue(null)
  else if (occupe) toutArreter()
  else if (corps.classList.contains('voix')) window.dispatchEvent(new Event('taire'))
  else B.cacher()
})
document.documentElement.style.setProperty('--haut-max', Math.min(660, screen.availHeight - 210) + 'px')
// petit mode : la fenêtre épouse son contenu (ancrée en bas), rien d'invisible ne bloque les clics autour
new ResizeObserver(() => { if (!plein()) B.taille(Math.ceil($('#scene').getBoundingClientRect().height)) }).observe($('#scene'))
B.sur('ouvrir', () => {
  corps.classList.add('ouvert'); LOGO.ouvrir(); SONS.ouvrir(); B.usage(); soleil.place = null
  active.nouveau = false; redessinerTout(); accueil(); setTimeout(() => { saisie.focus(); suivreBas(true) }, 60)
})
B.sur('fermer', () => { corps.classList.remove('ouvert'); LOGO.ferme(); SONS.fermer(); montrerVue(null) })
majEnvoyer(); dessinerSuivi()
// accueil : la barre se pose dans le trou prévu sous le titre, puis glisse en bas à la première demande
function calerAccueil() {
  const z = parseFloat(getComputedStyle($('#scene')).zoom) || 1, haut = e => (e.getBoundingClientRect().top - $('#scene').getBoundingClientRect().top) / z
  const h = $('#bas').offsetHeight; if (h) $('#accueil .trou').style.height = h + 'px'
  const b = $('#bas'), la = corps.classList.contains('accueil') && plein() && !corps.dataset.vue
  if (la) { const y = haut($('#accueil .trou')); if (b._y !== y) { b._y = y; b.style.top = y + 'px' } } else if (b._y !== undefined) {
    const d = b._y; b._y = undefined; b.style.top = ''
    const y = haut(b)
    b.animate([{ translate: `0 ${d - y}px` }, { translate: '0 0' }], { duration: 620, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
}
new MutationObserver(calerAccueil).observe(corps, { attributes: true, attributeFilter: ['class', 'data-vue'] })
const taillesAccueil = new ResizeObserver(calerAccueil); taillesAccueil.observe($('#accueil')); taillesAccueil.observe($('#bas'))
addEventListener('resize', calerAccueil)
