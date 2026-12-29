// La barre : saisie, envoi, pièces jointes, conversations, réglages, petit mode / plein écran.

const saisie = $('#saisie'), envoyerBtn = $('#envoyer')
let occupe = false, fichiers = [], fenetreActive = null, selection = null, tourMobile = false
let ditJusqua = 0, texteDit = '', commente = false, derniereAnnonce = 0, minuteurParole = 0
const plein = () => corps.classList.contains('plein')

// ───────────────── ce que Claude envoie ─────────────────
const ERREURS = [
  [/usage limit|limite|rate.?limit|429/i, 'Ta limite Claude est atteinte.', 'Elle se recharge toute seule. L’heure est dans « restants », en bas.'],
  [/connecte d'abord|login|401|auth/i, 'Ton compte Claude n’est pas connecté.', 'Connecte-le une fois, puis recommence.'],
  [/network|réseau|ENOTFOUND|fetch|timeout|internet/i, 'Je n’arrive pas à joindre Claude.', 'Vérifie ta connexion internet, puis réessaie.'],
]
const erreurClaire = t => { const e = ERREURS.find(x => x[0].test(t)); return e ? [e[1], e[2], t] : ['Je me suis arrêté en route.', 'Touche « Réessayer » pour relancer ta demande.', t] }

B.sur('claude', m => {
  let t = courant()
  if (m.k === 'debut') {
    tourMobile = !!m.mobile
    if (m.nouvelle && tours.length > (m.mobile ? 0 : 1)) { const g = m.mobile ? null : t; viderFil(); if (g) { g.el = null; tours = [g] } }
    if (m.mobile) { VOIX.stop(); t = nouveauTour(m.q, { mobile: true }) } else if (!t || t.etat !== 'cours') t = nouveauTour(m.q || '')
    t.debut = Date.now(); t.modele = m.modele
    ditJusqua = 0; texteDit = ''; commente = false; derniereAnnonce = 0
    mettreOccupe(true); tours.forEach(dessinerTour)
  }
  if (!t) return
  const cours = t.etat === 'cours'
  switch (m.k) {
    case 'texte': {
      if (!cours) break
      let s = seg(t); if (!s || s.actions.length || s.clos) s = ouvrirSeg(t)
      s.t += m.t; texteDit += m.t; parlerLaSuite(false); commente = true
      clearTimeout(minuteurParole); minuteurParole = setTimeout(() => parlerLaSuite('pause'), 650); break
    }
    case 'bloc': { const s = cours && seg(t); if (s && s.t && !s.actions.length && !/\n\s*$/.test(s.t)) s.t += '\n\n'; if (texteDit && !/\n\s*$/.test(texteDit)) texteDit += '\n\n'; break }
    case 'pensee': t.pensee += m.t; break
    case 'outil': {
      if (!cours) break
      const a = action(m.t); if (!a || /toolsearch/i.test(a)) break
      const s = seg(t) || ouvrirSeg(t); if (s.actions[s.actions.length - 1] !== a) s.actions.push(a)
      clearTimeout(minuteurParole); parlerLaSuite('pause')
      // action non commentée par Claude : une phrase simple, pas plus d'une toutes les 7 s, jamais par-dessus la voix
      if (m.dire && !tourMobile && !commente && !VOIX.enCours() && Date.now() - derniereAnnonce > 7000) { VOIX.dire(m.dire); derniereAnnonce = Date.now() }
      commente = false; break
    }
    // un geste de Mini, avec ses mots : « Je clique sur « Valider » »
    case 'geste': { if (!cours) break; const s = seg(t) || ouvrirSeg(t), g = s.gestes ??= []; if (g[g.length - 1] !== m.t) g.push(m.t); break }
    case 'image': t.captures.push({ src: m.src, fichier: m.fichier }); break
    case 'fichier': if (!t.fichiers.some(f => f.chemin.toLowerCase() === m.chemin.toLowerCase())) t.fichiers.push({ chemin: m.chemin, cree: !!m.cree }); break
    case 'plan': t.plan = m.l.map((x, i) => ({ t: x, fait: !!(t.plan[i] && t.plan[i].t === x && t.plan[i].fait) })); t.segs.forEach(s => { s.p = 0 }); break
    case 'coche': if (t.plan[m.n - 1]) { t.plan[m.n - 1].fait = true; const s = seg(t); if (s) s.clos = true } break
    case 'erreur': t.erreur = erreurClaire(m.t); break
    case 'fin': finir(t, m.arrete); break
  }
  dessiner(); majEnvoyer()
})
// un tour ne se termine (et ne s'enregistre) qu'une fois
function finir(t, arrete) {
  if (t.etat !== 'cours') return
  const s = seg(t); if (s) s.fin = Date.now()
  t.duree = (Date.now() - t.debut) / 1000
  t.etat = t.erreur ? 'erreur' : arrete ? 'arrete' : 'fini'
  // une seule demande annoncée, tout est fini : pas de case oubliée
  mettreOccupe(false); clearTimeout(minuteurParole)
  if (!arrete) { SONS.reponse(); parlerLaSuite(true) }
  if (!VOIX.enCours()) LOGO.etat('repos')
  if (!t.q) return
  const l = etapes(t).map(x => ({ t: nomEtape(x), d: x.actions, g: x.gestes, s: Math.round((x.fin - x.debut) / 1000), p: x.p }))
  B.memoriser({ q: [t.q, ...t.ajouts].join('\n+ '), r: texteTour(t).replace(/\[\[[^\]]*\]\]\n?/g, ''), fin: reponse(t), attend: !!question(t), etapes: l, duree: Math.round(t.duree), plan: t.plan, captures: t.captures.map(c => c.fichier), fichiers: t.fichiers })
  window.dispatchEvent(new CustomEvent('tour-fini', { detail: t }))
}
function mettreOccupe(v) { occupe = v; corps.classList.toggle('occupe', v); LOGO.etat(v ? 'reflexion' : VOIX.enCours() ? 'parole' : 'repos'); majEnvoyer() }

// découpe en phrases ce qui est arrivé et pas encore dit (rien après un bloc de code ouvert)
function parlerLaSuite(tout) {
  if (tourMobile || !VOIX.estActif()) { ditJusqua = texteDit.length; return }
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
function majEnvoyer() {
  // un texte sélectionné accompagne la demande, il n'en est pas une
  const plein = saisie.value.trim() || fichiers.length
  const parle = VOIX.enCours()
  envoyerBtn.textContent = occupe ? (saisie.value.trim() ? 'Ajouter' : 'Arrêter') : plein ? 'Envoyer' : parle ? 'Couper la voix' : 'Parler'
  const t = courant()
  saisie.placeholder = corps.dataset.vue === 'conversations' ? 'Cherche une conversation' : occupe ? 'Ajoute une précision' : t && question(t) ? 'Réponds à Claude' : t ? 'Demande autre chose' : 'Demande à Claude'
}
new MutationObserver(majEnvoyer).observe(corps, { attributes: true, attributeFilter: ['data-vue'] })
function toutArreter() {
  if (occupe) B.arreter()
  VOIX.stop()
  const t = courant(); if (t && t.etat === 'cours') finir(t, true)
  dessiner(); majEnvoyer()
}
window.envoyerTexte = t => { saisie.value = t; envoyer() }
function envoyer() {
  const ecrit = saisie.value.trim()
  if (corps.dataset.vue === 'conversations') { const p = $('#liste-conv .conv'); if (p) p.click(); return }
  // Claude travaille et tu as écrit quelque chose : ça s'ajoute à son travail, rien n'est coupé
  if (occupe && ecrit) {
    courant().ajouts.push(ecrit); SONS.envoyer(); noterDemande(ecrit); saisie.value = ''
    B.demander({ question: ecrit, contexte: blocContexte(), fichiers: [...fichiers] }); viderPieces(); fenetreActive = null
    dessiner(); return
  }
  if (occupe) return toutArreter()
  const t = ecrit || (fichiers.length ? 'Regarde ' + (fichiers.length > 1 ? 'ces fichiers.' : 'ce fichier.') : '')
  if (!t) { if (VOIX.enCours()) return toutArreter(); window.dispatchEvent(new Event('parler')); return }
  VOIX.stop(); montrerVue(null)
  nouveauTour(t); mettreOccupe(true); SONS.envoyer(); noterDemande(t)
  saisie.value = ''
  B.demander({ question: t, contexte: blocContexte(), fichiers: [...fichiers] }); viderPieces(); fenetreActive = null
  redessinerTout(); majEnvoyer()
}
$('#barre').addEventListener('submit', e => { e.preventDefault(); envoyer() })
$('#micro').onclick = () => window.dispatchEvent(new Event('parler'))

// ───────── demandes précédentes : ↑ / ↓ ─────────
let demandes = [], rappel = -1, brouillon = ''
function noterDemande(t) { B.demande(t); demandes = [t, ...demandes.filter(x => x !== t)]; rappel = -1 }
B.historique().then(h => { if (h) demandes = h.demandes || [] })
saisie.addEventListener('input', () => { rappel = -1; majEnvoyer(); if (corps.dataset.vue === 'conversations') listeConversations() })
saisie.addEventListener('keydown', e => {
  if (e.key === 'Backspace' && !saisie.value && fichiers.length) { $('#pieces .piece:last-child button').click(); return }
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
  if (!chemin || fichiers.includes(chemin)) return
  fichiers.push(chemin); piece(chemin.split(/[\\/]/).pop(), chemin, () => { fichiers = fichiers.filter(f => f !== chemin) })
}
function viderPieces() { fichiers = []; selection = null; $('#pieces').textContent = ''; majEnvoyer() }
B.sur('contexte', c => {
  fenetreActive = c.titre || c.programme ? { titre: c.titre, programme: c.programme } : null
  $('#pieces .selection')?.remove(); selection = null
  if (c.texte) { selection = c; piece('Texte sélectionné dans ' + nomAppli(c.programme), c.texte.slice(0, 600), () => { selection = null }).classList.add('selection') }
  for (const f of c.fichiers || []) ajouterFichier(f)
})
function blocContexte() {
  const l = []
  if (fenetreActive) l.push(`Fenêtre au premier plan quand l'utilisateur a ouvert la barre : « ${fenetreActive.titre} » (${fenetreActive.programme}).`)
  if (selection) l.push(`Texte qu'il avait sélectionné dans ${nomAppli(selection.programme)} (« ça », « ce texte », « ce mail »… désignent sans doute ceci) :\n<<<\n${selection.texte}\n>>>`)
  return l.length ? `[Contexte automatique de Hey Claude, à utiliser seulement si la demande s'y rapporte]\n${l.join('\n')}` : ''
}
// Ctrl+V d'une image : elle devient une pièce jointe (les fichiers glissés passent par pont.js)
saisie.addEventListener('paste', async e => {
  const images = [...(e.clipboardData?.items || [])].filter(i => i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean)
  if (!images.length) return
  e.preventDefault()
  for (const f of images) ajouterFichier(await B.collerImage(new Uint8Array(await f.arrayBuffer())))
})

// ───────────────── conversations ─────────────────
let histo = { conversations: [] }
function jourDe(t) {
  const d = new Date(t), auj = new Date(); auj.setHours(0, 0, 0, 0)
  const j = Math.ceil((auj - d) / 864e5)
  return d >= auj ? 'Aujourd’hui' : j <= 1 ? 'Hier' : j <= 6 ? 'Cette semaine' : 'Plus ancien'
}
const heure = t => { const d = new Date(t), j = jourDe(t), h = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); return j === 'Aujourd’hui' || j === 'Hier' ? h : j === 'Cette semaine' ? d.toLocaleDateString('fr-FR', { weekday: 'long' }) : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) }
function listeConversations() {
  const f = saisie.value.trim().toLowerCase(), boite = $('#liste-conv'); boite.textContent = ''
  const l = histo.conversations.filter(c => !f || (c.titre + ' ' + (c.texte || '') + ' ' + (c.fin || '')).toLowerCase().includes(f)).slice(0, 80)
  $('#conv-aide').textContent = corps.classList.contains('voix') ? 'Dis « ouvre la 2 »' : l.length > 6 && !f ? 'Écris dans la barre pour chercher' : ''
  if (!l.length) { boite.append(el(`<p class="rien">${f ? 'Aucune conversation avec ces mots.' : 'Tes conversations apparaîtront ici dès ta première demande.'}</p>`)); return }
  let jour = ''
  l.forEach((c, i) => {
    const j = jourDe(c.maj); if (j !== jour) { jour = j; boite.append(el(`<p class="jour">${j}</p>`)) }
    boite.append(ligneConversation(c, i))
  })
}
function ligneConversation(c, i) {
    const b = el(`<button type="button" class="conv"><span class="no">${i + 1}</span><b class="mots"></b><time></time><small></small>${c.attend ? '<span class="reponds">attend ta réponse</span>' : ''}</button>`)
    b.querySelector('b').textContent = c.titre; b.querySelector('time').textContent = heure(c.maj)
    b.querySelector('small').textContent = c.fin || `${c.n} demande${c.n > 1 ? 's' : ''}`
    b.onclick = () => ouvrirConversation(c.cle)
    return b
}
// accueil du plein écran : les trois dernières conversations, celles qui t'attendent d'abord
async function accueil() {
  if (tours.length || !plein()) return
  histo = await B.historique() || histo
  const l = [...histo.conversations].slice(0, 12).sort((a, b) => (!!b.attend - !!a.attend) || b.maj - a.maj).slice(0, 3)
  $('#reprendre').replaceChildren(...l.map((c, i) => { const b = ligneConversation(c, i); if (jourDe(c.maj) !== 'Aujourd’hui') b.querySelector('time').textContent = jourDe(c.maj) === 'Hier' ? 'hier' : heure(c.maj); return b }))
}
$('#liste-conv').addEventListener('keydown', e => {
  const l = [...document.querySelectorAll('.conv')], i = l.indexOf(document.activeElement)
  if (e.key === 'ArrowDown' && i < l.length - 1) { e.preventDefault(); l[i + 1].focus() }
  if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? l[i - 1] : saisie).focus() }
})
// rouvre une conversation : la prochaine demande la continue
async function ouvrirConversation(cle) {
  if (occupe) toutArreter()
  VOIX.stop()
  const c = await B.conversation(cle); if (!c) return
  viderFil(); saisie.value = ''; montrerVue(null)
  for (const e of c.echanges) {
    const [q, ...ajouts] = String(e.q).split('\n+ ')
    const segs = (e.etapes || []).map(s => ({ t: s.t, actions: s.d || [], gestes: s.g || [], debut: 0, fin: (s.s || 0) * 1000, p: s.p ?? -1 }))
    // avant la version 2.1, tout le texte était mélangé : la réponse est le dernier morceau
    segs.push({ t: e.fin || (segs.length ? String(e.r).split(/\n\n/).slice(segs.length).join('\n\n') || e.r : e.r) || '', actions: [], debut: 0, fin: 0, p: -1 })
    nouveauTour(q, { ajouts, segs, plan: e.plan || [], fichiers: e.fichiers || [], captures: e.captures || [], duree: e.duree || 0, etat: 'fini' })
  }
  redessinerTout(); majEnvoyer(); saisie.focus()
}
function nouvelleConversation() {
  B.nouvelle(); VOIX.stop(); mettreOccupe(false); viderFil(); montrerVue(null); saisie.value = ''; majEnvoyer(); accueil(); saisie.focus()
}

// ───────────────── une seule vue à la fois ─────────────────
async function montrerVue(v) {
  if (v === corps.dataset.vue) v = null
  if (corps.dataset.vue === 'conversations' && v !== 'conversations') saisie.value = ''
  corps.dataset.vue = v || ''; corps.classList.toggle('vue-ouverte', !!v)
  $('#conversations').hidden = v !== 'conversations'; $('#reglages').hidden = v !== 'reglages'
  for (const b of document.querySelectorAll('[data-action=conversations], [data-action=reglages]')) b.classList.toggle('fort', b.dataset.action === v)
  if (v === 'reglages') peindreReglages(await B.config())
  if (v === 'conversations') { histo = await B.historique() || histo; demandes = histo.demandes || demandes; listeConversations() }
  if (!v) requestAnimationFrame(() => suivreBas(true))
  saisie.focus()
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
  conversations: () => montrerVue('conversations'), reglages: () => montrerVue('reglages'), 'fermer-vue': () => montrerVue(null),
  nouvelle: nouvelleConversation, taille: () => changerTaille(),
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
function peindreReglages(c) {
  listeVoix(c.liste, c.voix)
  lier('#r-voix', c.voixActive !== false, v => { VOIX.actif(v); B.voixActive(v); $('#liste-voix').hidden = !v }); $('#liste-voix').hidden = c.voixActive === false
  lier('#r-appel', !!c.appel, v => regler('appel', v)); $('#reglage-appel').hidden = c.appelPossible === false
  lier('#r-icone', !!c.icone, v => { regler('icone', v); $('#reglage-opacite').hidden = !v }); $('#reglage-opacite').hidden = !c.icone
  lier('#r-taches', c.taches !== false, v => regler('taches', v))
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
  if (e.key !== 'Escape') return
  if (corps.dataset.vue) montrerVue(null)
  else if (corps.classList.contains('voix')) window.dispatchEvent(new Event('taire'))
  else B.cacher()
})
document.documentElement.style.setProperty('--haut-max', Math.min(660, screen.availHeight - 210) + 'px')
// petit mode : la fenêtre épouse son contenu (ancrée en bas), rien d'invisible ne bloque les clics autour
new ResizeObserver(() => { if (!plein()) B.taille(Math.ceil($('#scene').getBoundingClientRect().height)) }).observe($('#scene'))
B.sur('ouvrir', () => {
  corps.classList.add('ouvert'); LOGO.ouvrir(); SONS.ouvrir(); B.usage(); soleil.place = null
  dessinerSuivi(); accueil(); setTimeout(() => { saisie.focus(); suivreBas(true) }, 60)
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
