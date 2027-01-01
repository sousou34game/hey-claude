// Les fichiers que tu donnes : glissés (une poche s'ouvre dans la barre) ou collés (ils se posent comme des autocollants).
// La page ne garde que leur emplacement ; leur petite image vient de Windows.

const nomDe = c => c.split(/[\\/]/).filter(Boolean).pop() || c
const extDe = c => (nomDe(c).match(/.\.([a-z0-9]{1,5})$/i) || [, ''])[1].toLowerCase()
const LIEUX = { downloads: 'dans Téléchargements', desktop: 'sur le Bureau', pictures: 'dans Images', videos: 'dans Vidéos', music: 'dans Musique' }
const lieuDe = c => { const p = nomDe(c.slice(0, c.length - nomDe(c).length)); return LIEUX[p.toLowerCase()] || (p ? 'dans ' + p : '') }
const poidsDe = n => { const [d, u] = n < 1e6 ? [1e3, 'Ko'] : n < 1e9 ? [1e6, 'Mo'] : [1e9, 'Go'], v = n / d; return (v < 10 && u !== 'Ko' ? v.toFixed(1).replace('.', ',').replace(',0', '') : Math.max(1, Math.round(v))) + ' ' + u }
const ENCRES = { pdf: 'rouge', ppt: 'rouge', pptx: 'rouge', xls: 'vert', xlsx: 'vert', csv: 'vert', doc: 'bleu', docx: 'bleu', odt: 'bleu', zip: 'ocre', rar: 'ocre', '7z': 'ocre', mp3: 'rose', wav: 'rose', m4a: 'rose', flac: 'rose' }
const AVEC_ICONE = /^(?:exe|lnk|url|msi|appref|)$/                     // là, l'icône de Windows dit mieux ce que c'est
const calme = matchMedia('(prefers-reduced-motion: reduce)')
const bouge = (e, images, options) => e && !calme.matches ? e.animate(images, options) : null

// ───────── la tuile : une vraie miniature, une icône, ou une feuille avec son genre ─────────
const APERCUS = new Map()
const apercu = c => { if (!APERCUS.has(c)) { if (APERCUS.size > 120) APERCUS.delete(APERCUS.keys().next().value); APERCUS.set(c, B.apercu(c).catch(() => null)) } return APERCUS.get(c) }
const tuile = c => `<i class="tuile ${ENCRES[extDe(c)] || ''}" data-tuile="${echapper(c)}"><b>${echapper(extDe(c).slice(0, 4))}</b></i>`
function garnir(boite) {
  for (const t of boite.querySelectorAll('[data-tuile]:not(.su)')) {
    t.classList.add('su'); const c = t.dataset.tuile
    apercu(c).then(a => {
      if (!a || !a.image || !(a.photo || a.dossier || AVEC_ICONE.test(extDe(c)))) return
      const i = new Image(); i.alt = ''; i.src = a.image
      i.decode().then(() => { t.replaceChildren(i); t.classList.add(a.photo ? 'photo' : 'icone') }).catch(() => {})
    })
  }
}

// ───────── la carte, au-dessus de ta demande ─────────
function carteJointe(c, retirer) {
  const e = el(`<div class="piece jointe">${tuile(c)}<p><b></b><small></small></p><button type="button" aria-label="Retirer">×</button></div>`)
  e.title = c; e.dataset.chemin = c; e.querySelector('p b').textContent = nomDe(c); e.querySelector('small').textContent = lieuDe(c)
  garnir(e)
  apercu(c).then(a => { if (a) e.querySelector('small').textContent = a.existe ? ((a.dossier ? 'Dossier' : poidsDe(a.poids)) + ' ' + lieuDe(c)).trim() : 'Introuvable' })
  e.lastChild.onclick = () => {
    if (e.classList.contains('part')) return
    e.classList.add('part'); retirer(); majEnvoyer(); saisie.focus()
    const fin = () => { e.remove(); rangerPieces() }, m = bouge(e, [{}, { opacity: 0, transform: 'scale(.8) rotate(4deg)' }], { duration: 150, easing: 'ease-in', fill: 'forwards' })
    if (m) m.onfinish = fin; else fin()
  }
  return e
}
// beaucoup de fichiers : on ne garde que les images, les noms restent au survol
const rangerPieces = () => $('#pieces').classList.toggle('beaucoup', document.querySelectorAll('#pieces .jointe:not(.part)').length > 6)

const avale = () => bouge($('#logo'), [{ transform: 'scale(1)' }, { transform: 'scale(1.24) rotate(14deg)', offset: .35 }, { transform: 'scale(.95)', offset: .7 }, { transform: 'scale(1)' }], { duration: 520, easing: 'ease-out' })
const reflet = (e, delai) => { if (calme.matches) return; e.style.setProperty('--delai', delai + 'ms'); e.classList.add('brille'); setTimeout(() => e.classList.remove('brille'), delai + 900) }

/** Ajoute des fichiers et les fait arriver : « collés » d'en haut, ou depuis la poche quand on les a lâchés. */
function recevoirFichiers(chemins, departs) {
  const seuls = [...new Set(chemins.filter(Boolean))], vide = !$('#pieces').childElementCount
  const cartes = seuls.map(ajouterFichier).filter(Boolean)
  if (!cartes.length) {                                                  // déjà là : la carte le rappelle
    for (const e of document.querySelectorAll('#pieces .jointe')) if (seuls.includes(e.dataset.chemin)) bouge(e, [0, -5, 5, -3, 3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 320 })
    return
  }
  SONS.coller(cartes.length); avale(); saisie.focus()
  if (corps.classList.contains('voix')) avis(cartes.length > 1 ? `J’ai pris les ${cartes.length} fichiers. Dis-moi quoi en faire.` : 'J’ai pris ton fichier. Dis-moi quoi en faire.')
  const pas = Math.min(70, 420 / cartes.length)
  if (departs && departs.length) {
    // tout est mesuré depuis le bas de la barre : c'est lui qui ne bouge pas quand elle change de hauteur
    const bas = $('#socle').getBoundingClientRect().bottom
    cartes.forEach((e, i) => {
      const t = e.querySelector('.tuile'), r = t.getBoundingClientRect(), d = departs[Math.min(i, departs.length - 1)], delay = i * pas
      if (!r.width) return
      const x = d.x - (r.left + r.width / 2), y = d.y - (r.top + r.height / 2 - bas), k = d.l / t.offsetWidth
      bouge(t, [{ transform: `translate(${x}px, ${y}px) rotate(${d.a}deg) scale(${k})` }, { transform: `translate(${x * .2}px, ${y * .2 - 12}px) rotate(6deg) scale(${1 + (k - 1) * .4})`, offset: .55 }, { transform: 'rotate(-7deg) scale(.93)', offset: .8 }, { transform: 'rotate(-4deg)' }], { duration: 560, delay, easing: 'cubic-bezier(.3, .7, .3, 1)', fill: 'backwards' })
      bouge(e, [{ backgroundColor: 'transparent' }, { backgroundColor: 'transparent', offset: .5 }, {}], { duration: 560, delay, fill: 'backwards' })
      for (const q of [e.querySelector('p'), e.lastChild]) bouge(q, [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: delay + 330, easing: 'ease-out', fill: 'backwards' })
      reflet(e, delay + 400)
    })
  } else {
    if (vide) bouge($('#pieces'), [{ height: 0, paddingTop: 0 }, { height: $('#pieces').offsetHeight + 'px' }], { duration: 240, easing: 'cubic-bezier(.2, .8, .2, 1)' })
    cartes.forEach((e, i) => {
      const a = i % 2 ? 6 : -7, delay = i * pas
      bouge(e, [{ opacity: 0, transform: `translateY(-20px) rotate(${a}deg) scale(1.3)`, boxShadow: '0 22px 30px rgba(20, 25, 45, .26)' }, { opacity: 1, transform: `rotate(${-a / 5}deg) scale(.95)`, boxShadow: '0 1px 2px rgba(20, 25, 45, .2)', offset: .52, easing: 'ease-out' }, { transform: 'rotate(0) scale(1.015)', offset: .78 }, { opacity: 1, transform: 'none', boxShadow: '0 0 0 rgba(20, 25, 45, 0)' }], { duration: 480, delay, easing: 'cubic-bezier(.5, 0, .8, .5)', fill: 'backwards' })
      reflet(e, delay + 250)
    })
  }
}

// ───────── la poche : elle s'ouvre quand un fichier arrive au-dessus de la barre ─────────
const POCHE = (() => {
  const e = $('#poche'), eventail = e.querySelector('.eventail'), [titre, noms] = e.querySelector('p').children
  const ANGLES = { 1: [-5], 2: [-10, 8], 3: [-14, 0, 13] }
  let fin = 0
  const fermer = () => { clearTimeout(fin); corps.classList.remove('survol'); B.glisse(false) }
  return {
    entrer(chemins, x) {
      clearTimeout(fin)
      const l = chemins || [], n = l.length, vus = l.slice(0, 3)
      titre.textContent = n > 1 ? `Lâche, je prends les ${n}.` : n ? 'Lâche, je le prends.' : 'Lâche ici.'
      noms.textContent = n > 3 ? `${nomDe(l[0])}, ${nomDe(l[1])} et ${n - 2} autres` : l.map(nomDe).join(', ')
      eventail.innerHTML = vus.map((c, i) => `<span style="--a:${ANGLES[vus.length][i]}deg;--i:${i - (vus.length - 1) / 2}">${tuile(c)}</span>`).join('') + (n > 3 ? `<em>+${n - 3}</em>` : '')
      garnir(eventail)
      if (!corps.classList.contains('survol')) { corps.classList.add('survol'); SONS.poche(); B.glisse(true) }
      this.suivre(x)
    },
    // l'éventail penche vers la souris
    suivre(x) { if (x !== undefined) e.style.setProperty('--vers', Math.max(-1, Math.min(1, x / devicePixelRatio / innerWidth * 2 - 1)).toFixed(3)) },
    // un court délai : passer d'un bord à l'autre ne la fait pas clignoter
    sortir() { clearTimeout(fin); fin = setTimeout(fermer, 90) },
    lacher(chemins) {
      const bas = $('#socle').getBoundingClientRect().bottom
      const departs = [...eventail.querySelectorAll('.tuile')].map((t, i) => { const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 - bas, l: t.offsetWidth, a: parseFloat(t.parentNode.style.getPropertyValue('--a')) || 0 } })
      e.classList.add('net'); fermer()                                   // refermée d'un coup : les cartes prennent sa place
      if (chemins && chemins.length) recevoirFichiers(chemins, departs)
      else avis('Ce fichier n’est pas encore sur ton PC. Enregistre-le d’abord, puis glisse-le ici.')
      requestAnimationFrame(() => requestAnimationFrame(() => e.classList.remove('net')))
    },
  }
})()

// ───────── Ctrl + V : des fichiers copiés (on prend leur emplacement), ou une image ─────────
document.addEventListener('paste', async e => {
  if (e.target !== saisie && e.target.closest?.('input, textarea')) return
  const d = e.clipboardData; if (!d) return
  const images = [...d.items].filter(i => i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean)
  if (!images.length && [...d.types].includes('text/plain')) return
  e.preventDefault()
  const copies = await B.collerFichiers().catch(() => [])
  if (copies && copies.length) return recevoirFichiers(copies)
  const l = []; for (const f of images) l.push(await B.collerImage(new Uint8Array(await f.arrayBuffer())))
  if (l.length) recevoirFichiers(l)
})

// ───────── dans ta bulle, une fois la demande partie ─────────
function joints(l) {
  if (!l || !l.length) return ''
  const b = (c, t) => `<button type="button" data-fichier="${echapper(c)}" title="${echapper(nomDe(c))}">${tuile(c)}${t}</button>`
  return l.length < 3 ? `<div class="joints">${l.map(c => b(c, `<span>${echapper(nomDe(c))}</span>`)).join('')}</div>`
    : `<div class="joints tas">${l.slice(0, 5).map(c => b(c, '')).join('')}<span>${l.length} fichiers</span></div>`
}
