// Les essais de Claude en vidéo. Pendant qu'il teste : le direct. Après : le film, avec ses touches, ses clics et ses mots.
// Un film = une fenêtre, une page ou l'écran, filmé par Rust (src/film). La page ne fait que montrer.

const CINEMA = 'http://film.localhost/'
const TOUCHES = { ' ': 'Espace', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Enter: 'Entrée', Escape: 'Échap', Backspace: 'Effacer', Delete: 'Suppr', Shift: 'Maj', Control: 'Ctrl', CapsLock: 'Verr. Maj', PageUp: 'Page ↑', PageDown: 'Page ↓' }
const LIRE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 4.8v14.4a.9.9 0 0 0 1.4.75l10.6-7.2a.9.9 0 0 0 0-1.5L8.9 4.05a.9.9 0 0 0-1.4.75Z"/></svg>'
const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.4v14H7zM13.6 5H17v14h-3.4z"/></svg>'
const minutes = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
const calmement = matchMedia('(prefers-reduced-motion: reduce)')

const unFilm = (t, m) => ({ genre: 'film', id: m.id, rang: ++ordre, t, titre: m.titre || '', quoi: m.genre, l: m.l || 16, h: m.h || 9, debut: m.debut || 0, fin: 0, pret: true, vif: true, images: [], gestes: [], moments: [], tenues: new Set(), vues: new Set() })
function terminer(f, m) {
  Object.assign(f, { titre: m.titre || f.titre, l: m.l, h: m.h, duree: m.duree, reel: m.reel, carte: m.carte || [], gestes: m.gestes || [], fichier: m.fichier, url: CINEMA + nomFichier(m.fichier), vif: false })
  f.affiche = f.url.replace(/\.mp4$/, '.jpg'); f.fin = f.debut + f.reel
}
const filmsVus = t => t.films.filter(f => f.fin)
// l'essai en cours passe à l'écran, sauf quand Claude est en train d'écrire autre chose
function enDirect(t) {
  const f = t.films.filter(f => !f.fin && f.vif).pop(), w = t.travaux.filter(w => !w.fin && !w.derriere).pop()
  return f && !(t.etat === 'cours' && w && /^(?:ecrit|modif|web|page)$/.test(w.genre)) ? f : null
}

function recevoirFilm(m) {
  let t = tours.find(t => t.films.some(f => f.id === m.id)), f = t && t.films.find(f => f.id === m.id)
  if (m.etat === 'debut') {
    if (!f) { t = courant(); if (!t) return; f = unFilm(t, m); f.etape = t.plan.length ? iciPlan(t) : -1; t.films.push(f) }
    Object.assign(f, { l: m.l, h: m.h, debut: m.debut, titre: m.titre })
  }
  if (!f) return
  if (m.etat === 'geste') { const { k, b } = m.g; if (k) f.tenues[b ? 'add' : 'delete'](k); for (const v of f.vues) if (k || v.la()) v.geste(m.g); return }
  if (m.etat === 'bouge' || m.etat === 'calme') f.vif = m.etat === 'bouge'
  if (m.etat === 'annule') { t.films = t.films.filter(x => x !== f); if (F.vu === f) F.vu = null; if (vueChoisie === f) vueChoisie = null }
  if (m.etat === 'fin') {
    terminer(f, m); f.moments = momentsDe(t, f); f.neuf = true
    // il finit parfois juste après la réponse : la conversation gardée le reçoit aussi
    if (t.etat !== 'cours' && t.q) F.garde = Promise.resolve(F.garde).then(dans(() => enregistrer(t, true)))
  }
  for (const v of f.vues) v.maj()
  dessiner()
}
// ce que Claude disait pendant l'essai, placé sur le film (qui a perdu ses temps morts)
function placeDe(f, quand) {
  for (const [vrai, la, dure] of f.carte) if (quand <= vrai + dure) return la + Math.max(0, quand - vrai)
  return f.duree
}
function momentsDe(t, f) {
  const l = []
  for (const s of t.segs) {
    const x = nomEtape(s), p = Math.round(placeDe(f, s.debut))
    if (!x || s.debut > f.fin || (s.fin && s.fin < f.debut)) continue
    if (l.length && p - l[l.length - 1][0] < 700) l.pop()                // deux phrases au même endroit : la dernière
    l.push([p, enBref(x, 150)])
  }
  return l.slice(0, 40)
}

// un téléphone garde sa forme ; une fenêtre un peu carrée a un cadre plus large qu'elle
const formeDe = f => { const r = f.l / f.h; return r < 1 ? Math.max(.42, r) : Math.max(1.5, Math.min(2.4, r)) }

// ───────── le lecteur : une image, une réglette, une phrase ─────────
function lecteur(f) {
  const e = el(`<div class="film"><div class="cadre"><div class="image"><canvas></canvas><video muted playsinline preload="none"></video><div class="clics"></div></div>
    <div class="touches" aria-hidden="true"></div><button type="button" class="lire" aria-label="Voir l’essai">${LIRE}</button></div><p class="en-direct"><b><i></i>En direct</b><span></span><button type="button" class="venir" hidden>Voir la fenêtre</button></p>
    <div class="reglette"><button type="button" class="joue" aria-label="Lecture ou pause">${LIRE}</button><div class="rail" role="slider" tabindex="0" aria-label="Moment de l’essai" aria-valuemin="0"><i></i></div><time></time><button type="button" class="lien vite" title="Vitesse">× 1</button><button type="button" class="lien ouvre" title="Ouvrir la vidéo">Ouvrir</button></div>
    <p class="legende"></p><div class="paroles"></div></div>`)
  const $$ = s => e.querySelector(s), video = $$('video'), toile = $$('canvas'), rail = $$('.rail'), touches = $$('.touches'), clics = $$('.clics')
  const tenues = new Map(); let ig = 0, boucle = 0, large = false, tire = false, essuye = 0
  const v = {
    e, la: () => e.isConnected && e.offsetWidth > 0,
    geste(g) {
      const r = video.playbackRate || 1
      if (g.x !== undefined) { const i = el('<i></i>'); i.style.left = g.x * 100 + '%'; i.style.top = g.y * 100 + '%'; clics.append(i); setTimeout(() => i.remove(), 750); return }
      const nom = TOUCHES[g.k] || (g.k.length === 1 ? g.k.toUpperCase() : g.k)
      let t = tenues.get(nom)
      if (g.b) {
        if (!t) { t = el('<kbd></kbd>'); t.textContent = nom; tenues.set(nom, t); touches.append(t) }
        clearTimeout(t._fin); t.classList.add('bas')
      } else if (t) { t.classList.remove('bas'); clearTimeout(t._fin); t._fin = setTimeout(() => { t.remove(); tenues.delete(nom) }, 420 / r) }
    },
    effacer() { for (const t of tenues.values()) { clearTimeout(t._fin); t.remove() } tenues.clear(); clics.textContent = '' },
    jouer() { if (video.ended || f.duree - video.currentTime * 1000 < 60) v.aller(0); video.play().catch(() => {}) },
    basculer() { if (!f.fin) return; video.paused ? v.jouer() : video.pause() },
    aller(ms) { ms = Math.max(0, Math.min(f.duree, ms)); video.currentTime = ms / 1000; v.effacer(); ig = f.gestes.findIndex(g => g.t > ms); if (ig < 0) ig = f.gestes.length; v.suivre(ms) },
    // la réglette et la phrase suivent l'image
    suivre(ms = video.currentTime * 1000) {
      const p = Math.min(1, ms / f.duree) || 0
      rail.style.setProperty('--p', p); rail.setAttribute('aria-valuenow', Math.round(ms / 1000)); rail.setAttribute('aria-valuetext', minutes(ms))
      $$('time').textContent = `${minutes(ms)} / ${minutes(f.duree)}`
      const m = f.moments.filter(m => m[0] <= ms + 30).pop(), parle = f.moments.length > 1 && m && (e.classList.contains('lance') || ms > 0)
      poser($$('.legende'), parle ? typo(echapper(m[1])) : `<b>${typo(echapper(f.titre))}</b> ${f.moments.length === 1 ? typo(echapper(f.moments[0][1])) : f.reel - f.duree > 4000 ? `${duree(f.duree / 1000)} de vidéo pour ${duree(f.reel / 1000)} d’essai, sans les temps morts` : ''}`)
      const la = f.moments.indexOf(m); $$('.paroles').querySelectorAll('button').forEach((b, i) => b.classList.toggle('la', i === la))
    },
    maj() {
      const direct = !f.fin, r = f.l / f.h
      e.classList.toggle('direct', direct); e.style.setProperty('--image', r); e.classList.toggle('haut', r < 1); e.style.setProperty('--cadre', formeDe(f))
      $$('.en-direct span').textContent = f.titre; const va = $$('.venir'); va.hidden = !/^(?:fenetre|jeu|appli)/.test(f.quoi || ''); va.onclick = ev => { ev.stopPropagation(); B.venir(f.id) }
      if (direct) { if (!large) { large = true; regarder(); for (const k of f.tenues) v.geste({ k, b: 1 }) } return }
      if (!video.src) {
        video.poster = f.affiche; video.src = f.url; v.effacer()
        rail.querySelectorAll('button').forEach(b => b.remove())
        if (f.moments.length > 1) for (const [p, x] of f.moments) if (p > 0) { const b = el('<button type="button" tabindex="-1"></button>'); b.style.left = p / f.duree * 100 + '%'; b.title = x; b.onclick = ev => { ev.stopPropagation(); v.aller(p); v.jouer() }; rail.append(b) }
        // un film de téléphone laisse de la place à côté : tout ce que Claude a dit, et on y va d'un clic
        const n = f.moments.length > 1 ? f.moments : []; e.classList.toggle('bavard', n.length > 0)
        $$('.paroles').replaceChildren(...n.map(([p, x]) => { const b = el(`<button type="button"><time>${minutes(p)}</time><span>${typo(echapper(x))}</span></button>`); b.onclick = () => { v.aller(p); v.jouer() }; return b }))
        rail.setAttribute('aria-valuemax', Math.round(f.duree / 1000)); v.suivre(0)
      }
      // il se joue une fois tout seul, quand la réponse est là et qu'on le voit
      if (f.neuf && f.t.etat !== 'cours' && !calmement.matches) requestAnimationFrame(() => { if (f.neuf && v.la() && corps.classList.contains('ouvert')) { f.neuf = false; v.jouer() } })
    },
  }
  // le direct : l'image suivante est demandée dès que la précédente est posée, et seulement si on la regarde
  async function regarder() {
    const c = toile.getContext('2d', { alpha: false }); let n = 0
    while (!f.fin && f.vues.has(v)) {
      if (!v.la() || !corps.classList.contains('ouvert')) { if (!e.isConnected && ++essuye > 20) break; await new Promise(r => setTimeout(r, 250)); continue }
      essuye = 0
      try {
        const r = await fetch(`${CINEMA}direct/${f.id}?n=${n}&l=${Math.round(e.offsetWidth * devicePixelRatio * (parseFloat(getComputedStyle($('#scene')).zoom) || 1))}`)
        if (r.status === 410) { await new Promise(r => setTimeout(r, 400)); continue }
        if (r.status !== 200) continue
        n = Number(r.headers.get('X-N')) || n + 1
        const i = await createImageBitmap(await r.blob())
        if (toile.width !== i.width || toile.height !== i.height) { toile.width = i.width; toile.height = i.height }
        c.drawImage(i, 0, 0); i.close(); e.classList.add('vu')
      } catch { await new Promise(r => setTimeout(r, 500)) }
    }
    large = false
  }
  const tourner = () => {
    const ms = video.currentTime * 1000
    while (ig < f.gestes.length && f.gestes[ig].t <= ms) v.geste(f.gestes[ig++])
    if (!tire) v.suivre(ms)
    boucle = video.paused || !e.isConnected ? 0 : requestAnimationFrame(tourner)
  }
  video.onplay = () => { e.classList.add('lance', 'joue-la'); poser($$('.joue'), PAUSE); if (!boucle) boucle = requestAnimationFrame(tourner) }
  video.onpause = () => { e.classList.remove('joue-la'); poser($$('.joue'), LIRE) }
  video.onended = () => { e.classList.remove('lance'); v.effacer(); v.suivre() }
  $$('.cadre').onclick = () => v.basculer(); $$('.joue').onclick = () => v.basculer()
  $$('.vite').onclick = ev => { const n = { 1: 2, 2: 4, 4: 1 }[video.playbackRate] || 1; video.playbackRate = video.defaultPlaybackRate = n; ev.currentTarget.textContent = '× ' + n }
  $$('.ouvre').onclick = () => { video.pause(); B.ouvrirCapture(f.fichier) }
  // la réglette : cliquer ou glisser
  const ou = ev => { const r = rail.getBoundingClientRect(); v.aller((ev.clientX - r.left) / r.width * f.duree) }
  rail.onpointerdown = ev => { if (ev.target.closest('button')) return; tire = true; rail.setPointerCapture(ev.pointerId); e.classList.add('lance'); ou(ev) }
  rail.onpointermove = ev => { if (tire) ou(ev) }
  rail.onpointerup = rail.onpointercancel = () => { tire = false }
  rail.onkeydown = ev => { const p = { ArrowRight: 2000, ArrowLeft: -2000 }[ev.key]; if (p) { ev.preventDefault(); v.aller(video.currentTime * 1000 + p) } else if (ev.key === ' ') { ev.preventDefault(); v.basculer() } }
  e._lecteur = v
  for (const x of f.vues) if (!x.e.isConnected) f.vues.delete(x)
  f.vues.add(v); v.maj()
  return e
}
// pose le film dans une boîte, une seule fois : un nouveau dessin de la page ne le relance pas
function poserFilm(boite, f) {
  if (boite._film === f) { if (f) boite.firstChild._lecteur.maj(); return }
  if (boite._film) { const v = boite.firstChild._lecteur; boite._film.vues.delete(v); v.e.querySelector('video').pause() }
  boite._film = f; boite.replaceChildren(...(f ? [lecteur(f)] : []))
}
// plusieurs films : le dernier en grand, les autres en vignettes dessous
function vignettes(l, la, choisir) {
  return l.map(f => {
    const b = el(`<button type="button" aria-label="Voir l’essai : ${echapper(f.titre)}"><img alt=""><time>${minutes(f.duree)}</time></button>`)
    b.firstChild.src = f.affiche; b.title = f.titre; b.classList.toggle('la', f === la); b.onclick = () => choisir(f); return b
  })
}
