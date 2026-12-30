// Plusieurs conversations à la fois : chacune sa fenêtre, une seule saisie, qui va là où tu écris.
// F : la fenêtre dont on s'occupe à l'instant (un évènement peut venir d'une autre) ; active : celle où tu écris.

const MAX_FENETRES = 4
const SOLEIL = `<svg class="petit-soleil" viewBox="-50 -50 100 100" aria-hidden="true">${[1, .74, .9, .68, .97, .8, .7, .94, .76, .88, .7, .86].map((l, i) => `<path d="M0-6V${(-46 * l).toFixed(1)}" transform="rotate(${i * 30})"/>`).join('')}<circle r="10"/></svg>`
let fenetres = [], F = null, active = null, nFenetre = 100
let cotes = localStorage.cotes !== '0'                                    // plein écran : toutes côte à côte, ou une seule en grand

// l'état d'une conversation vit dans sa fenêtre ; le reste du code le lit comme avant (tours, occupe…)
for (const k of ['tours', 'occupe', 'choisi', 'vueChoisie', 'tourMobile', 'ditJusqua', 'texteDit', 'commente', 'derniereAnnonce', 'minuteurParole']) Object.defineProperty(window, k, { get: () => F[k], set: v => { F[k] = v } })
Object.defineProperty(window, 'filEl', { get: () => F.fil })
function avec(W, faire) {
  const avant = F, etait = F === active; F = W
  try { return faire() } finally { F = etait ? active : avant }
}
const fenetreDe = id => fenetres.find(W => W.id === id)

function creerFenetre(id) {
  const W = { id, tours: [], occupe: false, choisi: null, vueChoisie: null, vu: null, vuDe: null, vuA: 0, tourMobile: false, ditJusqua: 0, texteDit: '', commente: false, derniereAnnonce: 0, minuteurParole: 0, brouillon: '', derriere: [], statut: '', signe: Date.now(), pense: 0, finsAttendues: 0, nouveau: false }
  W.el = el(`<section class="fenetre"><header class="tete"><i class="etat"></i><b class="mots"></b><span></span><button type="button" class="lien" data-fenetre="grand">Agrandir</button><button type="button" class="lien" data-fenetre="fermer">Fermer</button></header>
    <main class="fil" aria-live="polite" tabindex="-1"></main><button type="button" class="pose mots">Écrire ici</button></section>`)
  W.fil = W.el.querySelector('.fil'); W.pose = W.el.querySelector('.pose')
  W.el.addEventListener('pointerdown', () => { if (W !== active) activer(W) }, true)
  W.el.addEventListener('click', e => {
    const b = e.target.closest('[data-fenetre]')
    if (b) return b.dataset.fenetre === 'fermer' ? fermerFenetre(W) : agrandir(W)
    if (enCotes() && !e.target.closest('button, a, summary, img') && getSelection().isCollapsed) saisie.focus()
  })
  W.fil.addEventListener('scroll', () => { W.fil.classList.toggle('defile', W.fil.scrollTop > 8); if (W === active) voirDirect() })
  fenetres.push(W); $('#fenetres').append(W.el)
  return W
}

// ───────── ouvrir, passer de l'une à l'autre, fermer ─────────
function activer(W) {
  if (!W || W === active) return
  if (corps.dataset.vue) montrerVue(null)
  VOIX.stop(); active.brouillon = saisie.value
  active = F = W; W.nouveau = false
  saisie.value = W.brouillon; B.activer(W.id)
  corps.classList.toggle('occupe', W.occupe); LOGO.etat(W.occupe ? 'reflexion' : 'repos')
  if (!enCotes()) tours.forEach(dessinerTour)
  dessinerSuivi(); majEnvoyer(); accueil(); suivreBas(true); saisie.focus()
}
// une conversation de plus, à côté de celle qui travaille
function ouvrirACote() {
  const vide = fenetres.find(W => !W.tours.length)
  if (vide) { activer(vide); saisie.focus(); return vide }
  if (fenetres.length >= MAX_FENETRES) { avis('Quatre conversations sont déjà ouvertes. Ferme-en une d’abord.'); return null }
  const W = creerFenetre(++nFenetre)
  activer(W)
  if (enCotes()) W.el.animate([{ opacity: 0, translate: '40px 0' }, { opacity: 1, translate: '0 0' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' })
  return W
}
function fermerFenetre(W) {
  // elle travaille : un premier geste demande, le second arrête
  if ((W.occupe || W.derriere.length) && !W.sur) { W.sur = setTimeout(() => { W.sur = 0; dessinerFenetres() }, 4000); dessinerFenetres(); return }
  clearTimeout(W.sur); W.sur = 0
  if (fenetres.length === 1) { nouvelleConversation(true); return }
  const i = fenetres.indexOf(W)
  avec(W, () => { if (occupe) finir(courant(), true) })
  if (W === active) activer(fenetres[i + 1] || fenetres[i - 1])
  Promise.resolve(W.garde).finally(() => B.fermer(W.id)); clearTimeout(W.minuteurParole); clearTimeout(W.minuteurVue)
  fenetres.splice(fenetres.indexOf(W), 1); W.el.remove()
  avec(active, () => tours.forEach(dessinerTour)); dessinerSuivi(); saisie.focus()
}
function agrandir(W) { activer(W); cotes = false; localStorage.cotes = '0'; redessinerTout(); saisie.focus() }
function coteACote() { cotes = true; localStorage.cotes = '1'; redessinerTout(); saisie.focus() }
const suivante = pas => activer(fenetres[(fenetres.indexOf(active) + pas + fenetres.length) % fenetres.length])

// chaque feuille garde au moins 400 px : en dessous, une seule à la fois et des onglets
function enCotes() {
  if (!cotes || fenetres.length < 2 || !plein() || corps.dataset.vue || corps.classList.contains('discret')) return false
  const z = innerWidth >= 3000 ? 1.7 : innerWidth >= 2200 ? 1.25 : 1
  return Math.min(1960, innerWidth * .94 / z) / fenetres.length >= 400
}

// ───────── les en-têtes et les onglets : qui travaille, qui t'attend ─────────
const titreFenetre = W => W.tours.length ? W.tours[0].q || 'Conversation' : 'Nouvelle conversation'
function etatFenetre(W) {
  const t = W.tours[W.tours.length - 1]
  if (W.sur) return ['', '', 'Arrêter et fermer']
  if (W.occupe) return [SOLEIL, t ? chrono(t.debut, 3) : '', 'Fermer']
  if (W.derriere.length) return [SOLEIL, 'tourne encore', 'Fermer']
  if (t && avec(W, () => question(t))) return ['<i class="point"></i>', '<em>attend ta réponse</em>', 'Fermer']
  return W.nouveau ? ['<i class="point"></i>', '<em>a fini</em>', 'Fermer'] : ['', '', 'Fermer']
}
function dessinerFenetres() {
  const c = enCotes(), avant = corps.classList.contains('cotes'), n = fenetres.length
  corps.classList.toggle('cotes', c); corps.classList.toggle('plusieurs', n > 1)
  for (const W of fenetres) {
    const [soleil, mot, fermer] = etatFenetre(W), [i, b, s, , f] = W.el.firstElementChild.children
    W.el.classList.toggle('active', W === active)
    poser(i, soleil); poser(b, typo(echapper(titreFenetre(W)))); poser(s, mot); f.textContent = fermer; f.classList.toggle('fort', !!W.sur)
    W.pose.textContent = W.occupe ? 'Ajouter une précision' : mot.includes('attend') ? 'Répondre' : 'Écrire ici'
  }
  poser($('#onglets'), n < 2 || c ? '' : fenetres.map(W => { const [soleil, mot] = etatFenetre(W); return `<div class="onglet${W === active ? ' la' : ''}"><button type="button" data-onglet="${W.id}">${soleil}<b class="mots">${typo(echapper(enBref(titreFenetre(W), 60)))}</b></button><button type="button" class="x" data-ferme="${W.id}" aria-label="Fermer cette conversation">${W.sur ? 'Arrêter ?' : '×'}</button></div>` }).join(''))
  $('#onglets').hidden = n < 2 || c
  for (const b of document.querySelectorAll('[data-action=cote]')) b.hidden = n >= MAX_FENETRES || (n === 1 && !active.tours.length)
  $('[data-action=ensemble]').hidden = n < 2 || c || cotes
  if (c !== avant) { for (const W of fenetres) avec(W, () => { tours.forEach(dessinerTour); suivreBas(true) }); soleil.place = null }
  calerBas()
}
$('#onglets').addEventListener('click', e => {
  const o = e.target.closest('[data-onglet]'), x = e.target.closest('[data-ferme]')
  if (o) activer(fenetreDe(Number(o.dataset.onglet))); else if (x) fermerFenetre(fenetreDe(Number(x.dataset.ferme)))
})
// côte à côte, la saisie se pose au bas de la feuille où tu écris, et y glisse quand tu en changes
function calerBas() {
  const b = $('#bas'), z = parseFloat(getComputedStyle($('#scene')).zoom) || 1
  if (!corps.classList.contains('cotes')) { if (b._cote) { b._cote = false; b.style.left = b.style.width = '' } return }
  // calculé, pas mesuré : une feuille qui arrive glisse encore
  const s = $('#scene').getBoundingClientRect(), r = $('#fenetres').getBoundingClientRect(), n = fenetres.length, large = (r.width / z - 16 * (n - 1)) / n
  if (!b._cote) { b.style.transition = 'none'; requestAnimationFrame(() => { b.style.transition = '' }) }
  b._cote = true; b.style.left = (r.left - s.left) / z + fenetres.indexOf(active) * (large + 16) + 16 + 'px'; b.style.width = large - 32 + 'px'
}
new ResizeObserver(() => { document.documentElement.style.setProperty('--hb', $('#bas').offsetHeight + 'px'); calerBas() }).observe($('#bas'))
new ResizeObserver(() => { if (fenetres.length > 1 && enCotes() !== corps.classList.contains('cotes')) dessinerFenetres(); calerBas() }).observe($('#scene'))

let finAvis = 0
function avis(t) { const a = $('#avis'); a.textContent = t; a.hidden = false; clearTimeout(finAvis); finAvis = setTimeout(() => { a.hidden = true }, 3600) }

// ───────── le temps qui passe : rien n'a jamais l'air figé ─────────
function battre() {
  const n = Date.now()
  for (const W of fenetres) {
    const t = W.tours[W.tours.length - 1]
    if (W.occupe && t && !W.statut && !W.pense && n - W.signe > 4000 && !t.travaux.some(w => enRoute(w) && !w.derriere)) { W.pense = W.signe; avec(W, dessiner) }
  }
  for (const e of document.querySelectorAll('[data-depuis]')) { const s = (n - Number(e.dataset.depuis)) / 1000; const x = s >= Number(e.dataset.mini || 0) ? duree(s) : ''; if (e.textContent !== x) e.textContent = x }
}
setInterval(() => { if (corps.classList.contains('ouvert')) battre() }, 500)

active = F = creerFenetre(1)
