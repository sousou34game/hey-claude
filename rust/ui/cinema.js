'use strict'
// Hey Claude — la vue cinéma : une maquette de papier en 3D, et le soleil qui y travaille.
// Un seul monde continu : d'un décor à l'autre la caméra voyage, les pièces partent, les suivantes arrivent, le soleil reste.

const SCENE = '<div class="scene" hidden><canvas></canvas><div class="dit"><p class="titre"></p><p class="fait"></p></div></div>'
const CINE = (() => {
  let T = null, R = null, etat = '', raf = 0, avant = 0, H = 0, L = 0
  const vues = new Set(), calme = matchMedia('(prefers-reduced-motion: reduce)')
  const C = { papier: 0xffffff, ligne: 0xb9c2d2, rose: 0xff9fbb, cyan: 0x86dcea, soleil: 0xea6034, creme: 0xffe6d2, gris: 0xdde3ed }
  const borne = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lisse = x => (x = borne(x)) * x * (3 - 2 * x)
  const rebond = x => { x = borne(x) - 1; return 1 + 2.1 * x * x * x + 1.1 * x * x }
  const hasard = n => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }

  function charger() {
    if (etat) return; etat = 'charge'
    Promise.all([import('./trois.js'), document.fonts.load('650 60px Inter', 'a')]).then(([m]) => {
      T = m; R = new T.WebGLRenderer({ alpha: true, antialias: true })
      R.setPixelRatio(1); R.setClearColor(0, 0); R.shadowMap.enabled = true; R.shadowMap.type = T.PCFShadowMap; R.toneMapping = T.NoToneMapping; R.setScissorTest(true)
      R.domElement.addEventListener('webglcontextlost', () => { etat = 'absent'; for (const V of vues) V.boite.classList.add('sans-3d') })
      etat = 'pret'; for (const V of vues) batir(V); reveiller()
    }).catch(() => { etat = 'absent'; for (const V of vues) V.boite.classList.add('sans-3d') })
  }

  // ───── les pièces de la maquette ─────
  const formes = new Map(), garde = (cle, f) => { if (!formes.has(cle)) { const g = f(); g.userData.commun = true; formes.set(cle, g) } return formes.get(cle) }
  const teintes = new Map(), mat = c => { if (!teintes.has(c)) { const m = new T.MeshStandardMaterial({ color: c, roughness: .86 }); m.userData.commun = true; teintes.set(c, m) } return teintes.get(c) }
  const aMoi = c => new T.MeshStandardMaterial({ color: c, roughness: .86 })
  const contour = (w, h, r) => { const s = new T.Shape(), x = w / 2, y = h / 2; r = Math.min(r, x, y); s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0); s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2); s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI); s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5); return s }
  const extrude = (s, d, b, courbes = 8) => { const g = new T.ExtrudeGeometry(s, { depth: Math.max(.005, d - 2 * b), bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: 2, curveSegments: courbes }); g.translate(0, 0, -Math.max(.005, d - 2 * b) / 2); return g }
  const forme = (w, h, d, r) => garde([w, h, d, r].map(x => x.toFixed(2)).join(), () => extrude(contour(w, h, r), d, Math.min(.025, d / 3)))
  function pose(m, ombre = true) { m.castShadow = ombre; m.receiveShadow = true; return m }
  const plaque = (w, h, d, r, m) => pose(new T.Mesh(forme(w, h, d, r), m && m.isMaterial ? m : mat(m ?? C.papier)))
  const boule = (r, m) => pose(new T.Mesh(garde('b' + r, () => new T.SphereGeometry(r, 28, 20)), m && m.isMaterial ? m : mat(m ?? C.papier)))
  const en = (o, x, y, z = 0) => { o.position.set(x, y, z); return o }
  const engrenage = (r, n) => garde('e' + r + '/' + n, () => {
    const s = new T.Shape(), p = 2 * Math.PI / n, a = r - .13, b = r + .13
    for (let i = 0; i < n; i++) { const q = i * p; for (const [k, l] of [[-.3, a], [-.17, b], [.17, b], [.3, a]]) { const x = Math.cos(q + k * p) * l, y = Math.sin(q + k * p) * l; i || k > -.3 ? s.lineTo(x, y) : s.moveTo(x, y) } }
    s.closePath(); const t = new T.Path(); t.absarc(0, 0, r * .3, 0, Math.PI * 2, true); s.holes.push(t); return extrude(s, .24, .025, 14)
  })
  function fondu(cle, arrets) { return garde(cle, () => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); arrets.forEach(([p, k]) => g.addColorStop(p, k)); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c) }) }
  function ecrit(texte, w, h, { taille = .5, fond = '#fff', encre = '#14151A', gras = 650 } = {}) {
    const c = document.createElement('canvas'), k = 300; c.width = w * k; c.height = h * k; const x = c.getContext('2d')
    x.fillStyle = fond; x.fillRect(0, 0, c.width, c.height); let px = h * k * taille; x.font = `${gras} ${px}px Inter`
    const l = x.measureText(texte).width, m = c.width * .88; if (l > m) { px *= m / l; x.font = `${gras} ${px}px Inter` }
    x.fillStyle = encre; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(texte, c.width / 2, c.height * .53)
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4
    const o = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: t })); return o
  }
  function astre(couleur = C.soleil, taille = 1) {
    const g = new T.Group(), roue = new T.Group(), m = new T.MeshStandardMaterial({ color: couleur, roughness: .5, emissive: couleur, emissiveIntensity: .42 }); g.add(roue)
    const rayons = [1, .74, .9, .68, .97, .8, .7, .94, .76, .88, .7, .86].map((l, i) => {
      const r = new T.Mesh(garde('rayon', () => { const c = new T.CapsuleGeometry(.052, .44, 6, 12); c.translate(0, .22, 0); return c }), m), p = new T.Group()
      r.castShadow = true; r.userData.l = l; r.scale.y = l; p.rotation.z = -i * Math.PI / 6; p.add(r); roue.add(p); return r
    })
    const coeur = new T.Mesh(garde('coeur', () => new T.SphereGeometry(.13, 24, 18)), m); coeur.castShadow = true; roue.add(coeur)
    const halo = new T.Sprite(new T.SpriteMaterial({ map: fondu('halo', [[0, 'rgba(255,150,100,.55)'], [.35, 'rgba(255,160,130,.22)'], [1, 'rgba(255,170,150,0)']]), depthWrite: false, transparent: true })); halo.scale.setScalar(2.6); g.add(halo)
    g.scale.setScalar(taille); return { g, roue, rayons, m, halo }
  }

  // ───── les décors. Chacun dit où est la caméra, et où le soleil doit être à chaque instant ─────
  // K.ajoute(objet, retard) fait entrer une pièce ; K.va(x, y, z) envoie le soleil ; d est le récit, toujours à jour
  const LIGNES = [.62, .9, .84, .95, .5, 0, .88, .93, .7, .96, .58, 0, .9, .76]
  function chevalet(K, w = 4.7, h = 3.5, o = {}) {
    const g = new T.Group(); g.position.set(o.x ?? 1, .06, o.z ?? 0); g.rotation.set(-.17, o.ry ?? -.3, 0, 'YXZ'); K.g.add(g)
    const f = plaque(w, h, .1, .16); f.position.y = h / 2; K.ajoute(f, 0, g); g.w = w; g.h = h; g.versMonde = (x, y, z) => g.localToWorld(K.tmp.set(x, y, z)); return g
  }
  // ce qu'on construit, pièce par pièce, selon ce que c'est : une page, un mécanisme, des réglages, une feuille
  function maquette(K, m) {
    const g = chevalet(K), l = []
    const piece = (o, x, y, z = .1, plus = {}) => { const p = new T.Group(); p.position.set(x, y, z); p.add(o); g.add(p); l.push({ p, o, x, y, z, k: 0, ...plus }); return o }
    if (m === 'page' || m === 'style' || m === 'essai' || m === 'image') {
      const c = m === 'style' ? [C.rose, C.soleil, C.cyan] : [C.gris, C.rose, C.cyan]
      for (let i = 0; i < 3; i++) K.ajoute(en(boule(.055, [C.rose, C.creme, C.cyan][i]), -2.08 + i * .19, 3.27, .07), .1 + i * .05, g)
      piece(plaque(4.3, .34, .07, .08, C.gris), 0, 2.86); piece(plaque(2.1, .26, .09, .08, C.ligne), -1.1, 2.36); piece(plaque(1.7, .16, .07, .08, C.gris), -1.3, 2.03)
      piece(plaque(.95, .32, .13, .16, C.soleil), -1.67, 1.62); piece(plaque(1.95, 1.14, .13, .12, c[2]), 1.17, 2)
      for (let i = 0; i < 3; i++) piece(plaque(1.32, 1.02, .11, .12, [c[1], C.creme, c[2]][i]), -1.49 + i * 1.49, .76)
      piece(boule(.17, C.soleil), 1.5, 2.22, .2)
    } else if (m === 'programme') {
      const r = [[16, .95, 0], [10, 0, .35], [12, 0, -2.5], [8, 0, 1.75]], u = .95 / 16
      let x = .35, y = 1.85, t = 0, n = 16
      const p = [{ x, y, n: 16 }], lien = (de, n, a) => { const q = p[de], d = (q.n + n) * u; p.push({ x: q.x + Math.cos(a) * d, y: q.y + Math.sin(a) * d, n, de, a }) }
      lien(0, 10, .28); lien(0, 12, 2.72); lien(2, 8, -1.75); lien(1, 7, -1.5)
      const c = [C.soleil, C.cyan, C.rose, C.gris, C.creme]
      p.forEach((q, i) => { const e = pose(new T.Mesh(engrenage(q.n * u, q.n), mat(c[i]))); piece(e, q.x, q.y, .2, { roue: q }); const b = boule(.1, C.ligne); b.position.z = .14; e.add(b) })
      l.tourne = a => { p.forEach((q, i) => { const d = q.de === undefined ? null : p[q.de]; q.t = d ? q.a + Math.PI + Math.PI / q.n - (d.t - q.a) * d.n / q.n : a; l[i].o.rotation.z = q.t }) }
      l.tourne(0)
    } else if (m === 'reglages') {
      for (let i = 0; i < 4; i++) { const y = 2.95 - i * .76, o = new T.Group(), rail = plaque(2.5, .13, .07, .065, C.gris), b = boule(.19, [C.soleil, C.cyan, C.rose, C.soleil][i]); rail.position.x = .6; b.position.set(.6, 0, .1); o.add(en(plaque(1.05, .2, .06, .08, C.ligne), -1.5, 0), rail, b); piece(o, 0, y, .09, { curseur: b, i }) }
      l.tourne = a => { for (const q of l) q.curseur.position.x = .6 + Math.sin(a * .8 + q.i * 1.9) * .95 }
    } else {
      piece(plaque(2.3, .28, .09, .1, C.ligne), -.95, 2.98)
      LIGNES.slice(0, 9).forEach((w, i) => w && piece(plaque(+(4 * w).toFixed(1), .14, .07, .07, i % 4 === 2 ? C.rose : C.gris), -2.1 + 2 * +(w).toFixed(3), 2.5 - i * .27))
    }
    return { g, l, tourne: l.tourne || (() => { }) }
  }
  // ───── le voyage : une petite maquette par halte, selon ce qui s'y fabrique ; l'image d'un essai quand il y en a une ─────
  function miniature(sorte, image) {
    const l = [], met = (o, x, y, z = 0, plus = {}) => { const g = new T.Group(); g.add(o); g.position.set(x, y, z); g.userData = { y, ...plus }; l.push(g); return o }
    const carte = (w = 1.3, h = .96, c) => met(plaque(w, h, .08, .09, c), 0, h / 2 + .06)
    if (image) { carte(1.66, 1.04); const e = new T.Mesh(new T.PlaneGeometry(1.52, .9), new T.MeshBasicMaterial({ color: 0xe6eaf1 })); met(e, 0, .58, .046); photo(image, e); return l }
    if (sorte === 'vide') { carte(.84, .84); return l }
    if (sorte === 'programme') { met(pose(new T.Mesh(engrenage(.42, 11), mat(C.soleil))), -.18, .6, 0, { roue: .9 }); met(pose(new T.Mesh(engrenage(.25, 7), mat(C.cyan))), .52, .95, .02, { roue: -1.41 }); return l }
    if (sorte === 'reglages') { carte(1.2, 1); [[.78, .2, C.soleil], [.55, -.22, C.cyan], [.32, .05, C.rose]].forEach(([y, x, c]) => { met(plaque(.9, .07, .05, .03, C.gris), 0, y, .06); met(boule(.095, c), x, y, .11) }); return l }
    if (sorte === 'net') { met(boule(.44, C.cyan), 0, .6); const a = met(pose(new T.Mesh(garde('orbite', () => new T.TorusGeometry(.64, .035, 10, 56)), mat(C.papier))), 0, .6); a.rotation.set(1.25, .3, 0); met(boule(.1, C.soleil), .58, .78, .22); return l }
    if (sorte === 'cherche') { const a = met(pose(new T.Mesh(garde('loupe', () => new T.TorusGeometry(.34, .075, 14, 44)), mat(C.cyan))), -.08, .74); a.castShadow = true; const m = met(plaque(.14, .5, .13, .06, C.soleil), .28, .3); m.rotation.z = .75; return l }
    if (sorte === 'essai') { met(pose(new T.Mesh(garde('cerceau', () => new T.TorusGeometry(.46, .075, 14, 48)), mat(C.cyan))), 0, .62); met(boule(.17, C.soleil), 0, .62, .1); return l }
    if (sorte === 'cubes') { [[-.27, .27, C.rose], [.27, .27, C.creme], [0, .79, C.cyan]].forEach(([x, y, c]) => met(plaque(.5, .5, .5, .06, c), x, y)); return l }
    if (sorte === 'ecran') { met(plaque(.16, .3, .08, .03, C.gris), 0, .15); met(plaque(1.4, .88, .08, .09, C.papier), 0, .72); met(plaque(1.2, .68, .03, .05, C.cyan), 0, .72, .05); met(plaque(.5, .34, .05, .05, C.creme), -.2, .75, .08); return l }
    if (sorte === 'notes') { carte(.92, 1.12); [[.56, .95, C.ligne], [.68, .76, C.gris], [.6, .6, C.rose], [.68, .44, C.gris], [.4, .28, C.gris]].forEach(([w, y, c]) => met(plaque(w, .075, .05, .03, c), -.36 + w / 2, y, .06)); return l }
    carte(1.36, 1); met(plaque(1.2, .1, .05, .04, C.gris), 0, .93, .06); met(plaque(.52, .46, .08, .06, C.cyan), .32, .55, .07); met(plaque(.5, .1, .05, .04, C.ligne), -.32, .7, .06); met(plaque(.3, .13, .07, .06, C.soleil), -.42, .45, .07); [-.42, 0, .42].forEach((x, i) => met(plaque(.36, .16, .06, .04, [C.rose, C.creme, C.rose][i]), x, .2, .07)); return l
  }
  // la vraie image de l'essai, posée sur sa halte
  function photo(src, e) {
    const i = new Image(); i.crossOrigin = 'anonymous'
    i.onload = () => { if (!e.parent) return; const r = i.width / i.height, k = 1.52 / .9, t = new T.CanvasTexture(i); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; if (r > k) { t.repeat.set(k / r, 1); t.offset.set((1 - k / r) / 2, 0) } else { t.repeat.set(1, r / k); t.offset.set(0, (1 - r / k) / 2) } e.material.map = t; e.material.color.set(0xffffff); e.material.needsUpdate = true; for (const V of vues) V.jusqua = Math.max(V.jusqua, performance.now() + 300); reveiller() }
    i.src = src
  }
  function jeton() {
    const g = new T.Group(), d = pose(new T.Mesh(garde('jeton', () => { const c = new T.CylinderGeometry(.21, .21, .07, 36); c.rotateX(Math.PI / 2); return c }), mat(C.soleil))); g.add(d)
    for (const [w, x, y, a] of [[.11, -.06, -.02, -.8], [.2, .035, .012, .87]]) { const o = plaque(w, .042, .03, .018, C.papier); o.position.set(x, y, .045); o.rotation.z = a; g.add(o) } return g
  }
  const jeter = g => g.traverse(o => { if (o.geometry && !o.geometry.userData.commun) o.geometry.dispose(); const m = o.material; if (m && !m.userData.commun) { if (m.map && !m.map.userData.commun) m.map.dispose(); m.dispose() } })
  const DECORS = {
    lit(K, d) {
      const g = chevalet(K, 3.7, 3.55, { x: 1.1, ry: -.34 }), L = LIGNES.map((w, i) => w ? { w, y: 3.14 - i * .212, m: aMoi(C.ligne) } : null).filter(Boolean)
      for (const x of L) { const o = plaque(+(2.9 * x.w).toFixed(1), .1, .05, .05, x.m); o.position.set(-1.45 + 1.45 * x.w, x.y, .08); K.ajoute(o, .12 + (3.2 - x.y) * .09, g); x.o = o; x.chaud = 0 }
      const a = new T.Color(C.ligne), b = new T.Color(C.soleil), c = new T.Color(C.rose)
      return { cam: [-1.1, 2.5, 10.4], vise: [0, 1.45, 0], maj(t, dt) {
        const n = L.length, q = Math.max(0, t - .5) / .62 % (n + 1.4), i = Math.min(n - 1, Math.floor(q)), k = borne(q - i), x = L[i]
        L.forEach((y, j) => { y.chaud += ((j === i ? 1 : 0) - y.chaud) * Math.min(1, dt * (j === i ? 14 : 2.2)); y.m.color.copy(a).lerp(j <= i ? c : a, .75).lerp(b, y.chaud); y.o.position.z = .08 + y.chaud * .07 })
        K.va(g.versMonde(-1.45 + 2.9 * x.w * lisse(k), x.y + .05, .62)); K.soleil.but = .62
      } }
    },
    page(K, d) {
      const g = chevalet(K, 4.9, 3.6, { x: 1 }); for (let i = 0; i < 3; i++) K.ajoute(en(boule(.06, [C.rose, C.soleil, C.cyan][i]), -2.16 + i * .2, 3.33, .07), .1, g)
      const nom = ecrit(d.site || 'internet', 2.6, .3, { taille: .62, fond: '#EEF1F6' }); nom.position.set(.35, 3.33, .062); K.ajoute(nom, .15, g)
      const P = [[1.9, 1.15, 1.2, 2.35, C.cyan], [2.1, .24, -1.15, 2.78, C.ligne], [1.9, .13, -1.25, 2.42, C.gris], [2.1, .13, -1.15, 2.2, C.gris], [1.5, .13, -1.45, 1.98, C.gris], [4.4, .13, 0, 1.4, C.gris], [4.2, .13, -.1, 1.17, C.gris], [4.4, .13, 0, .94, C.gris], [2.6, .13, -.9, .71, C.gris]]
      const a = P.map(([w, h, x, y, c], i) => { const o = plaque(w, h, .07, .06, c); o.position.set(x, y, .08); K.ajoute(o, .2 + i * .05, g); return o })
      return { cam: [1.6, 2.4, 10.6], vise: [.1, 1.45, 0], maj(t) { const q = t / 1.1, i = Math.floor(q) % a.length, o = P[i], k = q % 1; a.forEach((x, j) => { x.position.z += ((j === i ? .22 : .08) - x.position.z) * .12 }); K.va(g.versMonde(o[2] + o[0] * (k - .5) * .8, o[3], .7)); K.soleil.but = .62 } }
    },
    cherche(K, d) {
      const l = [], nx = 9, ny = 3, a = new T.Color(C.papier), b = new T.Color(C.soleil)
      for (let i = 0; i < nx * ny; i++) {
        const x = i % nx, y = Math.floor(i / nx), t = (x - 4) * .17, g = new T.Group(), m = aMoi(C.papier), o = plaque(.78, .96, .05, .07, m)
        for (let j = 0; j < 3; j++) { const q = plaque([.5, .42, .28][j], .06, .03, .03, C.gris); q.position.set(-.25 + [.25, .21, .14][j], .24 - j * .17, .035); q.castShadow = false; o.add(q) }
        g.position.set(.75 + Math.sin(t) * 6.2, 1.05 + y * 1.1, 4.4 - Math.cos(t) * 5.4); g.rotation.y = -t * .8; g.add(o); K.ajoute(g, Math.abs(x - 4) * .04 + y * .06); l.push({ g, o, m, v: 0, ordre: hasard(i + 3) })
      }
      const rang = [...l].filter((_, i) => i % nx > 1 && i % nx < 8).sort((p, q) => p.ordre - q.ordre), s = new T.Vector3()
      return { cam: [-.6, 2.6, 10.6], vise: [.1, 1.65, 0], maj(t, dt) {
        const n = Math.min(d().n > 0 ? d().n : 0, 9), f = n ? rang[Math.floor(t / .9) % n] : null
        l.forEach(p => { const q = rang.indexOf(p), v = q >= 0 && q < n ? 1 : 0; p.v += (v - p.v) * Math.min(1, dt * 7); p.g.getWorldPosition(s); const e = borne(1 - Math.hypot(s.x - K.soleil.g.position.x, s.y - K.soleil.g.position.y) / 1.5); p.m.color.copy(a).lerp(b, p.v * .85 + e * .16); p.o.position.z = p.v * .5 + e * .2; p.o.rotation.x = -e * .16; p.o.scale.setScalar(1 + p.v * .14) })
        if (f) { f.g.getWorldPosition(s); K.va(s.x + .32, s.y + .42, s.z + 1.1) } else K.va(.5 + Math.sin(t * 1.15) * 2.9, 2.15 + Math.sin(t * 2.3 + .6) * .95, .75); K.soleil.but = .66
      } }
    },
    fabrique(K, d) {
      const M = maquette(K, d().m); let fait = 0
      return { cam: [-1.5, 2.6, 10.8], vise: [.15, 1.5, 0], maj(t, dt) {
        const n = M.l.length, r = d(), but = r.fini ? n : Math.min(n - .6, .6 + t / .85); fait += borne(but - fait, 0, dt * (r.fini ? 9 : 1.6)); let ici = null
        M.l.forEach((p, i) => { const k = borne((fait - i) * 1.15), e = lisse(k); p.p.visible = k > 0; p.p.position.set(p.x + (1 - e) * 1.1, p.y + (1 - e) * 1.5, p.z + (1 - e) * 2.3 + Math.sin(e * Math.PI) * .12); p.p.rotation.set((1 - e) * .8, (1 - e) * -1.1, (1 - e) * .5); p.p.scale.setScalar(.3 + .7 * rebond(k)); if (k > 0 && k < 1) ici = p })
        M.tourne(Math.max(0, fait - n + .7) * t * .5)
        if (ici) K.va(M.g.versMonde(ici.p.position.x + .35, ici.p.position.y + .45, ici.p.position.z + .55)); else { const p = M.l[Math.min(n - 1, Math.floor(fait))]; K.va(M.g.versMonde(r.fini ? 2.2 : p.x + .9, r.fini ? 3.75 + Math.sin(t * 2) * .08 : p.y + .6, r.fini ? .2 : 1.5)) } K.soleil.but = .7
      } }
    },
    retouche(K, d) {
      const M = maquette(K, d().m); M.l.forEach((p, i) => { p.o.material && (p.m = p.o.material = p.o.material.clone(), p.m.userData = {}, p.de = p.m.color.clone()); K.entre(p.p, .15 + i * .05) })
      const neuf = [C.soleil, C.cyan, C.rose].map(x => new T.Color(x)), ordre = M.l.map((_, i) => i).sort((a, b) => hasard(a + 2) - hasard(b + 2))
      return { cam: [1.9, 2.5, 10.6], vise: [.25, 1.5, 0], maj(t) {
        const q = Math.max(0, t - .8) / 2.5, i = Math.floor(q), k = q - i, p = M.l[ordre[i % ordre.length]], s = d().fini && t > 1 ? 0 : Math.sin(lisse(k) * Math.PI)
        M.l.forEach(o => { const e = o === p ? s : 0; o.p.position.z = o.z + e * 1.25; o.p.position.y = o.y + e * .22; o.p.rotation.y = o === p ? lisse(k) * Math.PI * 2 * (o.roue ? 0 : 1) * (s ? 1 : 0) : 0 })
        if (p.m && k > .5 && s) p.m.color.lerp(neuf[i % 3], .16)
        M.tourne(t * .35); K.va(M.g.versMonde(p.x + .55, p.y + .3 + s * .22, .75 + s * 1.25)); K.soleil.but = .66
      } }
    },
    essai(K, d) {
      const n = 5, l = [], a = new T.Color(C.papier), ok = new T.Color(C.cyan), ko = new T.Color(C.rose)
      for (let i = 0; i < n; i++) { const g = new T.Group(), m = aMoi(C.papier), o = pose(new T.Mesh(garde('anneau', () => new T.TorusGeometry(.98, .11, 16, 56)), m)); o.position.y = 1.5; o.rotation.y = 1.02; g.add(o, en(plaque(.42, .44, .34, .07, m), 0, .22)); g.position.set(-2.1 + i * 1.5, 0, -.5 + Math.sin(i * 1.3) * .35); K.ajoute(g, i * .08); l.push({ g, m, v: 0 }) }
      return { cam: [-2.4, 2.9, 9.8], vise: [.45, 1.4, 0], maj(t, dt) {
        const r = d(), T0 = .78, q = Math.max(0, t - .3) / T0, tour = Math.floor(q / (n + 1)), u = q % (n + 1), i = Math.floor(u)
        l.forEach((p, j) => { const but = r.ok ? 1 : r.rate ? (j < 3 ? 1 : 0) : j < u - .5 ? 1 : 0; p.v += (but - p.v) * Math.min(1, dt * 8); p.m.color.copy(a).lerp(r.rate && j === 3 ? ko : ok, r.rate && j === 3 ? 1 : p.v); p.g.rotation.z = r.rate && j === 3 ? -.32 - Math.sin(Math.min(t, 3) * 9) * .03 : Math.sin(borne(u - j - .4) * Math.PI * 3) * .03 * (1 - p.v) })
        if (r.rate) { K.va(3.55, .75 + Math.abs(Math.sin(t * 1.6)) * .05, .9); K.soleil.triste = 1 } else if (r.ok) K.va(.5, 2.75 + Math.abs(Math.sin(t * 3.2)) * .45, .2)
        else { const x = -3.6 + u * 1.5, k = u % 1; K.va(x, 1.5 + Math.sin(k * Math.PI) * .6, -.5 + Math.sin((x + 2.1) / 1.5 * 1.3) * .35, 26) } K.soleil.but = .62
      } }
    },
    assemble(K, d) {
      const l = [], g = new T.Group(); g.position.set(1, 0, 0); g.rotation.y = .5; K.g.add(g)
      for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) for (let z = 0; z < 2; z++) { const i = l.length, o = pose(new T.Mesh(garde('cube', () => extrude(contour(.92, .92, .1), .92, .04, 4)), mat([C.papier, C.rose, C.papier, C.cyan, C.creme, C.papier, C.soleil, C.papier][Math.floor(hasard(i + 5) * 8)]))); g.add(o); l.push({ o, x: (x - 1) * .96, y: .48 + y * .96, z: (z - .5) * .96, a: i * 2.4 }) }
      return { cam: [-.8, 3.3, 10.2], vise: [.25, 1.55, 0], maj(t, dt) {
        const n = l.length, r = d(), duree = 9.5, u = r.fini ? 99 : t % duree, fin = r.fini ? 0 : lisse((u - 8.7) / .8); g.rotation.y = .5 + t * .16; let ici = null
        l.forEach((p, i) => { const k = borne((u - .25 - i * .36) / .8), e = lisse(k), w = (1 - e) * 3; p.o.visible = k > 0; p.o.position.set(p.x + Math.cos(p.a + w) * w, p.y + (1 - e) * 2.6 * (1 - .3 * e) + Math.sin(e * Math.PI) * .25, p.z + Math.sin(p.a + w) * w); p.o.rotation.set(w * .7, w * .5, 0); p.o.scale.setScalar((.35 + .65 * e) * (1 - fin)); if (k > 0 && k < .9) ici = p })
        K.va(...(ici ? g.localToWorld(K.tmp.copy(ici.o.position)).toArray() : [1, 3.3, .3]).map((x, i) => x + (i === 1 ? .65 : i === 2 ? .7 : .25))); K.soleil.but = .7
      } }
    },
    recupere(K, d) {
      const tapis = plaque(9, 1.5, .22, .11, C.gris); tapis.rotation.x = -Math.PI / 2; tapis.position.set(1, .55, 0); K.ajoute(tapis, 0); for (const x of [-2.6, 1, 4.2]) K.ajoute(en(plaque(.24, .5, .8, .05), x, .22, 0), .1)
      const l = [0, 1, 2, 3, 4, 5].map(i => { const g = new T.Group(), o = pose(new T.Mesh(garde('colis', () => extrude(contour(1, .82, .07), .9, .04, 4)), mat([C.creme, C.rose, C.papier, C.cyan, C.creme, C.papier][i]))), r = plaque(.2, .84, .93, .02, i % 3 ? C.ligne : C.soleil); g.add(o, r); K.g.add(g); return g })
      return { cam: [1.5, 2.9, 10.8], vise: [.25, 1.6, 0], maj(t) {
        const p = 1.25, x0 = -1.7; l.forEach((g, i) => { const u = t / p - i, v = ((u % 6) + 6) % 6, vu = u > 0, tombe = borne(v / .62); g.visible = vu; g.position.set(x0 + Math.max(0, v - .7) * 1.38, 1.1 + (1 - tombe * tombe) * 3.6 + Math.sin(borne((v - .62) * 4) * Math.PI) * .1, 0); g.rotation.z = (1 - tombe) * .5; g.scale.setScalar(borne(v * 5) * borne((5.6 - v) * 3)) })
        const v = (t / p) % 1; K.va(x0 + .15, 3.35 - Math.sin(borne(v * 2) * Math.PI) * .35, .75); K.soleil.but = .74
      } }
    },
    range(K, d) {
      const g = new T.Group(); g.position.set(1.1, 0, -.2); g.rotation.y = -.32; K.g.add(g); const l = []
      const caisse = plaque(4.4, 3.3, 1.1, .14, C.papier); caisse.position.y = 1.65; K.ajoute(caisse, 0, g)
      for (let i = 0; i < 6; i++) { const o = new T.Group(), c = [C.gris, C.rose, C.gris, C.cyan, C.gris, C.creme][i]; o.add(plaque(1.95, .86, .16, .09, c), en(boule(.085, C.soleil), 0, 0, .14), en(plaque(1.8, .06, 1, .03, C.gris), 0, -.36, -.5)); const x = i % 2 ? 1.06 : -1.06, y = 2.72 - Math.floor(i / 2) * 1.03; o.position.set(x, y, .6); K.ajoute(o, .15 + i * .05, g); l.push({ o, x, y }) }
      const f = plaque(1.15, .8, .05, .06, C.papier); for (let j = 0; j < 3; j++) f.add(en(plaque([.8, .65, .4][j], .07, .03, .03, C.rose), -.4 + [.4, .32, .2][j], .2 - j * .18, .04)); g.add(f)
      return { cam: [-1.4, 3.1, 10.8], vise: [.2, 1.6, 0], maj(t) {
        const q = Math.max(0, t - .7) / 2.1, i = Math.floor(q), k = q - i, p = l[[2, 5, 0, 3, 4, 1][i % 6]], ouvre = lisse(k / .25) * (1 - lisse((k - .72) / .22)), e = lisse((k - .2) / .45)
        l.forEach(x => { x.o.position.z = .6 + (x === p ? ouvre * .85 : 0) }); f.visible = t > .7 && k < .8; f.position.set(p.x + (1 - e) * 1.9 * (p.x > 0 ? 1 : -1), p.y + 1.5 - e * 1.42, 1.25 + (1 - e) * .9); f.rotation.set(-.2, 0, (1 - e) * .5); f.scale.setScalar(.35 + .65 * lisse(k * 5))
        g.updateMatrixWorld(); K.va(g.localToWorld(K.tmp.set(f.position.x + (k < .7 ? .75 : .2), (k < .7 ? f.position.y + .45 : p.y + .1), 1.75))); K.soleil.but = .62
      } }
    },
    machine(K) {
      const M = maquette(K, 'programme'); M.l.forEach((p, i) => K.entre(p.p, .15 + i * .08))
      return { cam: [-1.6, 2.5, 10.4], vise: [.2, 1.5, 0], maj(t) { M.tourne(-t * .55); const p = M.l[0], a = -t * .55 + 1.9; K.va(M.g.versMonde(p.x + Math.cos(a) * .62, p.y + Math.sin(a) * .62, .68)); K.soleil.but = .6 } }
    },
    internet(K, d) {
      const g = new T.Group(); g.position.set(1.15, 2.05, -.3); K.g.add(g); const r = 1.55, globe = new T.Group(), b = boule(r, C.papier); globe.add(b); K.ajoute(globe, 0, g)
      const n = 700, pts = new T.InstancedMesh(garde('pt', () => new T.SphereGeometry(.032, 8, 6)), mat(0x5fcfe0), n), o = new T.Object3D()
      for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + .5) / n, a = i * 2.39996, q = Math.sqrt(1 - y * y), terre = Math.sin(a * 1 + y * 4) + Math.sin(a * 2.1 - y * 5) * .8 > .1; o.position.set(Math.cos(a) * q * r, y * r, Math.sin(a) * q * r); o.scale.setScalar(terre ? 1.45 : .001); o.updateMatrix(); pts.setMatrixAt(i, o.matrix) } globe.add(pts)
      const cartes = []; let mis = 0
      return { cam: [-.5, 2.7, 10.6], vise: [0, 1.6, 0], maj(t, dt) {
        globe.rotation.y = t * .28; globe.rotation.z = .25; const s = d().sites || []
        while (mis < Math.min(4, s.length)) { const c = new T.Group(), i = mis++, e = ecrit(s[i], 1.75, .4, { taille: .46 }); e.position.z = .042; c.add(plaque(1.95, .5, .08, .14), e); c.position.set([-1.75, 2.55, -1.6, 2.35][i], [1.05, .75, -.55, -.85][i], [1.1, .9, 1.4, 1.2][i]); K.ajoute(c, i * .14, g); cartes.push(c) }
        cartes.forEach((c, i) => { c.rotation.y = Math.sin(t * .7 + i) * .09; c.rotation.x = Math.cos(t * .6 + i * 2) * .05 })
        const a = t * 1.05; K.va(1.15 + Math.cos(a) * 2.35, 2.15 + Math.sin(a * 1.0) * .75, -.3 + Math.sin(a) * 2.1); K.soleil.but = .64
      } }
    },
    aide(K) {
      const m = astre(C.rose, .9); K.g.add(m.g); const so = [plaque(1.7, 1.7, .5, .84), plaque(1.7, 1.7, .9, .84)]; so.forEach((s, i) => { s.rotation.x = -Math.PI / 2; s.position.set(i ? 3.1 : -.9, i ? .45 : .25, 0); K.ajoute(s, i * .1) })
      const f = plaque(.72, .9, .05, .07); for (let j = 0; j < 3; j++) f.add(en(plaque([.46, .4, .25][j], .06, .03, .03, C.cyan), -.23 + [.23, .2, .125][j], .22 - j * .18, .035)); K.ajoute(f, .2)
      return { cam: [.2, 2.6, 8.6], vise: [.5, 1.45, 0], maj(t) { const q = t / 1.5, k = lisse((q % 1) * 1.25), sens = Math.floor(q) % 2, e = sens ? 1 - k : k; K.va(-.9, 1.35 + Math.sin(t * 2.1) * .07, 0); m.g.position.set(3.1, 1.65 + Math.sin(t * 2.4 + 1) * .09, 0); m.roue.rotation.z = -t * .5; f.position.set(-.2 + e * 2.6, 1.6 + Math.sin(e * Math.PI) * 1.25, .5); f.rotation.set(0, e * Math.PI * 2, Math.sin(e * Math.PI) * .3); K.soleil.but = 1 } }
    },
    ecran(K) {
      const g = chevalet(K, 5, 3, { x: 1 }); g.position.y = .75; K.ajoute(en(plaque(.5, .9, .14, .05, C.gris), 0, -.3, -.1), 0, g); const pied = plaque(1.9, 1, .1, .2, C.gris); pied.rotation.x = -Math.PI / 2; pied.position.set(1, .05, 0); K.ajoute(pied, .05)
      const P = [[-1.35, 1.95, 1.9, 1.4, C.cyan], [.95, 2.2, 2.3, .9, C.creme], [1.3, 1, 1.6, 1.1, C.rose], [-.7, .72, 1.7, .62, C.gris]], l = P.map(([x, y, w, h, c], i) => { const o = plaque(w, h, .08, .1, c); o.position.set(x, y, .1); K.ajoute(o, .2 + i * .08, g); return o })
      return { cam: [1.3, 2.6, 10.4], vise: [.2, 1.6, 0], maj(t) { const q = t / 1.5, i = Math.floor(q) % 4, k = q % 1, a = P[i], tape = Math.sin(borne((k - .55) / .25) * Math.PI); l.forEach((o, j) => { o.position.z = .1 + (j === i ? (k > .5 ? .14 - tape * .1 : 0) : 0) }); K.va(g.versMonde(a[0] + .2, a[1] - .05, .85 - tape * .35)); K.soleil.but = .62 } }
    },
    pense(K) {
      const c = new T.Group(); c.position.set(.9, 2.05, 0); K.g.add(c); const l = [], o = [[1.55, .35, .5], [2.15, -.3, -.34], [2.75, .16, .25]]
      o.forEach(([r, a, b], i) => { const p = new T.Group(), q = new T.Mesh(garde('orbite' + r, () => new T.TorusGeometry(r, .011, 6, 120)), mat(C.ligne)); q.rotation.x = Math.PI / 2; p.rotation.set(a, 0, b); p.add(q); K.ajoute(p, i * .1, c)
        for (let j = 0; j <= i; j++) { const x = [() => boule(.17, C.rose), () => plaque(.44, .56, .05, .06, C.papier), () => boule(.13, C.cyan), () => pose(new T.Mesh(engrenage(.3, 9), mat(C.creme))), () => plaque(.36, .36, .36, .07, C.cyan), () => boule(.1, C.soleil)][l.length](); p.add(x); l.push({ x, r, v: .75 / (i * .5 + 1), a: j * 2.3 + i }) } })
      return { cam: [.5, 2.7, 10.2], vise: [.15, 1.65, 0], maj(t) { l.forEach((p, i) => { const a = p.a + t * p.v; p.x.position.set(Math.cos(a) * p.r, 0, Math.sin(a) * p.r); p.x.rotation.set(t * .4 + i, t * .5, 0) }); K.va(.9, 2.05 + Math.sin(t * 1.3) * .09, 0); K.soleil.but = 1.25; K.soleil.songe = 1 } }
    },
    // le voyage : toute la demande en une fois. Un chemin, une halte par chose à faire, et le soleil là où Claude en est
    voyage(K, d) {
      const S = d().st, n = S.length, large = K.aspect() > 2.4, X = large ? Math.min(8, 1.3 * K.aspect() + .3) : 3.9, pas = 2 * X / Math.max(1, n - 1), taille = large ? 1.22 : Math.min(1.15, .55 + pas * .36)
      const lieu = i => new T.Vector3(-X + i * pas, 0, (i % 2 ? -1 : 1) * (large ? .3 : 1.05)), avant = Math.min(3, d().avant || 0), fini = new T.Vector3(X + 2.5, 0, n % 2 ? -.9 : .1)
      const pts = [new T.Vector3(-X - 5.5, 0, -1.1), new T.Vector3(-X - 2.4, 0, -.7), ...S.map((_, i) => lieu(i)), fini], route = new T.CatmullRomCurve3(pts), long = route.getLengths(400), part = i => long[Math.round((i + 2) / (pts.length - 1) * 400)] / long[400]
      const ruban = (r, c, y) => { const o = pose(new T.Mesh(new T.TubeGeometry(route, 260, r, 8), mat(c)), false); o.scale.y = .3; o.position.y = y; K.g.add(o); return o }
      ruban(.15, C.papier, .03); const trace = ruban(.1, C.soleil, .065), total = trace.geometry.index.count
      for (let i = 0; i < avant; i++) { const p = route.getPointAt(Math.max(.02, part(0) * (1 - (i + 1) * .24))), o = pose(new T.Mesh(garde('halte', () => new T.CylinderGeometry(.2, .23, .16, 32)), mat(C.rose))); o.position.set(p.x, .1, p.z); K.ajoute(o, .1 * i) }
      // l'arrivée : une arche de papier
      const but = new T.Group(); but.position.copy(fini); but.rotation.y = -.5; K.g.add(but); const arche = pose(new T.Mesh(garde('arche', () => new T.TorusGeometry(.72, .13, 16, 48, Math.PI)), mat(C.rose))); arche.position.y = .62
      K.ajoute(arche, .5, but); for (const x of [-.72, .72]) K.ajoute(en(pose(new T.Mesh(garde('pied', () => new T.CylinderGeometry(.13, .13, .62, 20)), mat(C.rose))), x, .31), .45, but)
      const H = S.map((_, i) => { const g = new T.Group(); g.position.copy(lieu(i)); K.g.add(g); const socle = pose(new T.Mesh(garde('socle', () => new T.CylinderGeometry(.62, .66, .14, 48)), aMoi(C.papier))); socle.position.y = .07; socle.scale.setScalar(taille); const pion = new T.Group(); pion.scale.setScalar(taille); pion.position.y = .14 * taille; g.add(socle, pion); return { g, socle, pion, v: 0, c: 0, cle: '', l: [], depuis: 0 } })
      const blanc = new T.Color(C.papier), rose = new T.Color(C.rose), chaud = new T.Color(C.creme); let p = Math.max(0, part(0) - .04), monde = new T.Vector3(), cx = null
      const cam = [0, 0, 0], vise = [0, 0, 0]
      const D = { cam, vise, fov: large ? 12 : 0, noms: H.map((h, i) => ({ h, i, y: -.1 })), maj(t, dt) {
        const r = d(), st = r.st, ici = st.findIndex(s => s.etat === 'ici'), vus = st.filter(s => s.etat).length, la = ici >= 0 ? ici : vus - 1, tout = r.fini
        H.forEach((h, i) => {
          const s = st[i] || {}, cle = s.etat === 'apres' || !s.etat ? 'vide' : s.sorte + '/' + (s.image || '')
          h.v += ((s.etat && t > i * .09 ? 1 : 0) - h.v) * Math.min(1, dt * 7); h.g.visible = h.v > .01; h.g.scale.setScalar(Math.max(.001, h.v))
          if (h.cle !== cle) { h.cle = cle; while (h.pion.children.length) { const o = h.pion.children[0]; h.pion.remove(o); jeter(o) } h.l = miniature(s.etat === 'apres' || !s.etat ? 'vide' : s.sorte, s.image); h.l.forEach(o => h.pion.add(o)); h.depuis = t }
          if (s.etat === 'fait' && !h.coche) { h.coche = jeton(); h.coche.position.set(.66, 1.3, .3); h.pion.add(h.coche); h.ct = t } else if (h.coche && h.coche.parent !== h.pion) h.pion.add(h.coche)
          if (h.coche) { const k = rebond((t - h.ct - .1) / .5); h.coche.scale.setScalar(Math.max(.001, k)); h.coche.rotation.y = (1 - borne((t - h.ct) / .9)) * 7 }
          // là où il travaille, les pièces arrivent une à une ; ailleurs elles sont en place
          h.l.forEach((o, j) => { const e = s.etat === 'ici' ? lisse((t - h.depuis - .5 - j * .55) / .6) : lisse((t - h.depuis - j * .05) / .35); o.visible = e > .01; o.position.y = o.userData.y + (1 - e) * 1.1; o.scale.setScalar(Math.max(.001, e)); if (o.userData.roue) o.rotation.z = t * o.userData.roue * (s.etat === 'ici' ? 1 : .12) })
          h.c += ((s.etat === 'ici' ? 1 : 0) - h.c) * Math.min(1, dt * 5); h.socle.material.color.copy(blanc).lerp(s.etat === 'fait' ? rose : chaud, s.etat === 'fait' ? .55 : h.c); h.pion.rotation.y = -.16 + Math.sin(t * .9 + i) * .05 + h.c * Math.sin(t * .8) * .16; h.pion.position.y = .14 * taille + h.c * (.05 + Math.sin(t * 2.2) * .035)
        })
        const vers = tout ? 1 : part(Math.max(0, la)); p += (vers - p) * Math.min(1, dt * 2.2); trace.geometry.setDrawRange(0, Math.floor(total * p / 48) * 48)
        const q = lieu(Math.max(0, la)), haut = 1.62 * taille
        if (tout) K.va(fini.x, 1.75 + Math.abs(Math.sin(t * 2.4)) * .35, fini.z + .2); else { const a = t * 1.5; K.va(monde.set(q.x + Math.cos(a) * .78 * taille, haut * .62 + Math.sin(a * 2) * .34, q.z + .25 + Math.sin(a) * .7)) }
        K.soleil.but = large ? .5 : .56
        // de haut, et un peu tourné vers l'endroit où ça se passe
        const suit = large ? 0 : borne(tout ? fini.x : q.x, -2.6, 2.6) * .3; cx = cx === null ? suit : cx + (suit - cx) * Math.min(1, dt * 1.5)
        if (large) { const z = (X + 2.5) / (Math.tan(.1047) * K.aspect()); cam[0] = .5; cam[1] = 1.15 + z * .2; cam[2] = z; vise[0] = .45; vise[1] = 1.4; vise[2] = 0 }
        else { cam[0] = cx - .2; cam[1] = 5.6; cam[2] = 13.2; vise[0] = cx + .4; vise[1] = -.05; vise[2] = 0 }
      } }; return D
    },
    fin(K, d) {
      [[3.6, .5], [2.5, .5], [1.5, .5]].forEach(([w, h], i) => { const o = pose(new T.Mesh(garde('rond' + w, () => new T.CylinderGeometry(w / 2, w / 2, h, 64)), mat([C.papier, C.creme, C.rose][i]))); o.position.set(1, .25 + i * .5, 0); K.ajoute(o, i * .1) })
      const l = [() => plaque(.7, .9, .06, .07, C.papier), () => pose(new T.Mesh(engrenage(.42, 11), mat(C.cyan))), () => plaque(.55, .55, .55, .07, C.soleil), () => boule(.27, C.rose)].map((f, i) => { const o = f(); K.ajoute(o, .25 + i * .08); return o })
      return { cam: [-.7, 2.8, 10.4], vise: [.2, 1.6, 0], maj(t) { l.forEach((o, i) => { const a = i * Math.PI / 2 + t * .35; o.position.set(1 + Math.cos(a) * 2.45, 1.35 + Math.sin(t * 1.4 + i * 1.7) * .14 + i * .12, Math.sin(a) * 1.7); o.rotation.set(Math.sin(t * .6 + i) * .25, t * .5 + i, 0) }); K.va(1, 2.45 + Math.abs(Math.sin(t * 2.1)) * .3 * (d().ok ? 1 : 0), 0); K.soleil.but = 1.2 } }
    },
  }

  // ───── une vue : sa scène, sa caméra, son soleil ─────
  function batir(V) {
    const s = V.scene = new T.Scene(); V.cam = new T.PerspectiveCamera(30, 16 / 9, .5, 60); V.oeil = new T.Vector3(-.5, 3.4, 13); V.vise = new T.Vector3(0, 1.4, 0); V.deOeil = V.oeil.clone(); V.deVise = V.vise.clone(); V.t0cam = -9
    s.add(new T.HemisphereLight(0xffffff, 0xefdce8, 1.85)); const k = new T.DirectionalLight(0xfff1e4, 1.75); k.position.set(-4.5, 9, 6.5); k.target.position.set(1, 1, 0); k.castShadow = true; k.shadow.mapSize.set(1024, 1024); Object.assign(k.shadow.camera, { left: -6, right: 6, top: 6, bottom: -5, near: 1, far: 22 }); k.shadow.radius = 5; k.shadow.bias = -.0006; k.shadow.normalBias = .03; V.lampe = k; s.add(k, k.target)
    const sol = new T.Mesh(new T.PlaneGeometry(60, 40), new T.ShadowMaterial({ color: 0x4a4468, opacity: .23 })); sol.rotation.x = -Math.PI / 2; sol.receiveShadow = true; s.add(sol)
    V.lueur = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: fondu('lueur', [[0, 'rgba(255,170,130,.6)'], [.4, 'rgba(255,183,170,.25)'], [1, 'rgba(255,190,190,0)']]), transparent: true, depthWrite: false })); V.lueur.rotation.x = -Math.PI / 2; V.lueur.position.y = .01; s.add(V.lueur)
    const a = V.soleil = astre(); a.g.position.set(-5, 3, 1); a.v = new T.Vector3(); a.cible = new T.Vector3(.9, 2, 0); a.raideur = 9; a.but = .8; a.taille = .2; a.lampe = new T.PointLight(0xff8f5a, 9, 6, 1.6); a.g.add(a.lampe); s.add(a.g)
    // des confettis de papier dans l'air : on sent la profondeur, et ils s'envolent quand c'est réussi
    const n = 46; V.air = new T.InstancedMesh(garde('confetti', () => new T.PlaneGeometry(.1, .06)), new T.MeshStandardMaterial({ roughness: .9, side: 2 }), n); V.air.frustumCulled = false; V.grains = []
    for (let i = 0; i < n; i++) { V.air.setColorAt(i, new T.Color([C.rose, C.cyan, C.creme, C.soleil, C.papier][i % 5])); V.grains.push({ x: -5 + hasard(i) * 11, y: hasard(i + 50) * 5, z: -2.5 + hasard(i + 90) * 6.5, v: 0, a: hasard(i + 7) * 6, t: .5 + hasard(i + 31) * .8 }) } V.fete = 0; s.add(V.air)
    V.decors = []; V.bout = new T.Object3D(); V.temps = 0; V.neuf = true
  }
  function jouer(V) {
    const d = V.recit; for (const x of V.decors) if (!x.part) x.part = V.temps
    const D = { g: new T.Group(), pieces: [], t0: V.temps, part: 0, nom: d.decor }; V.scene.add(D.g); const s = V.soleil
    const entre = (o, retard, p) => D.pieces.push({ o, retard, x: o.position.x, y: o.position.y, e: o.scale.x })
    const K = { g: D.g, tmp: new T.Vector3(), soleil: s, entre, aspect: () => V.h ? V.l / V.h : 16 / 9, ajoute(o, retard, parent = D.g) { const p = new T.Group(); p.add(o); parent.add(p); D.pieces.push({ o: p, retard: retard + (V.temps - D.t0), y: 0, pivot: o }); p.visible = false; return o },
      va(x, y, z, r) { x.isVector3 ? s.cible.copy(x) : s.cible.set(x, y, z); s.raideur = r || 9 } }
    const voir = Object.assign(() => V.recit.decor === D.nom ? D.vu = V.recit : D.vu || d, { site: d.site })
    D.r = (DECORS[d.decor] || DECORS.pense)(K, voir); V.decors.push(D); V.depuis = performance.now()
    V.deOeil.copy(V.oeil); V.deVise.copy(V.vise); V.t0cam = V.neuf ? -9 : V.temps; V.neuf = false
  }
  function vider(V, D) { V.scene.remove(D.g); D.g.traverse(o => { if (o.geometry && !o.geometry.userData.commun) o.geometry.dispose(); const m = o.material; if (m && !m.userData.commun) { if (m.map && !m.map.userData.commun) m.map.dispose(); m.dispose() } if (o.isInstancedMesh) o.dispose() }) }

  let K0 = null
  // les noms des haltes : du vrai texte, posé sous chaque maquette
  function nommer(V, D) {
    const b = V.noms; if (!b) return; b.hidden = !D.r.noms; if (!D.r.noms) return
    const st = V.recit.st || []; V.cam.updateMatrixWorld()
    while (b.children.length < st.length) b.append(el('<button type="button"><span></span></button>')); while (b.children.length > st.length) b.lastChild.remove()
    const P = D.r.noms.map(({ h, y }) => { h.g.getWorldPosition(K0); K0.y = y; K0.z += .7; K0.project(V.cam); return [(K0.x + 1) / 2 * V.l, (1 - K0.y) / 2 * V.h] }), large = P.length > 1 ? Math.abs(P[1][0] - P[0][0]) - 14 : 260
    st.forEach((s, i) => { const e = b.children[i], [x, y] = P[i] || [0, 0]; e.hidden = !s.etat; e.className = s.etat; e.disabled = !s.voir; e.dataset.halte = i; e.title = s.nom; poser(e.firstChild, typo(echapper(s.nom))); e.style.width = Math.min(230, large) + 'px'; e.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translateX(-50%)` })
  }
  function avancer(V, dt) {
    K0 = K0 || new T.Vector3()
    V.temps += dt; const t = V.temps, D = V.decors[V.decors.length - 1], s = V.soleil; if (!D) return
    s.triste = s.songe = 0; D.r.maj(t - D.t0, dt)
    for (const x of V.decors) for (const p of x.pieces) {
      const k = x.part ? 1 - borne((t - x.part - p.retard * .35) / .32) : rebond((t - x.t0 - p.retard) / .55), a = x.part ? k * k : k; p.o.visible = a > .002
      if (p.pivot) { const q = p.pivot.position; p.o.scale.setScalar(Math.max(.001, a)); p.o.position.set(q.x * (1 - a), q.y * (1 - a) - (1 - Math.min(1, a)) * .5, q.z * (1 - a)) } else if (!x.part || a > 0) p.o.scale.setScalar(Math.max(.001, a * p.e))
    }
    V.decors = V.decors.filter(x => { if (x.part && t - x.part > .8) { vider(V, x); return false } if (x.part) x.g.position.y = -lisse((t - x.part) / .7) * 1.2; return true })
    // la caméra voyage en douceur, puis respire
    const k = (x => x * x * x * (x * (x * 6 - 15) + 10))(borne((t - V.t0cam) / 1.25)), m = (a, b) => a + (b - a) * k, [cx, cy, cz] = D.r.cam, [vx, vy, vz] = D.r.vise, arc = Math.sin(k * Math.PI)
    V.oeil.set(m(V.deOeil.x, cx), m(V.deOeil.y, cy) + arc * .35, m(V.deOeil.z, cz) + arc * .9); V.vise.set(m(V.deVise.x, vx), m(V.deVise.y, vy), m(V.deVise.z, vz))
    const u = t - D.t0; V.cam.position.copy(V.oeil); V.cam.position.z += .9; V.cam.position.x += Math.sin(t * .23) * .55; V.cam.position.y += Math.sin(t * .31) * .16; V.cam.position.z -= Math.min(u, 14) * .045; V.cam.lookAt(K0.set(V.vise.x + .2, V.vise.y - .42, V.vise.z)); nommer(V, D)
    // le soleil suit sa cible comme un ressort, se penche dans les virages, s'étire quand il file
    const p = s.g.position, w = Math.min(s.raideur, 30); for (const a of 'xyz') { s.v[a] += ((s.cible[a] - p[a]) * w * w * .5 - s.v[a] * w * 1.35) * dt; p[a] += s.v[a] * dt }
    const vite = Math.min(1, s.v.length() / 9); s.taille += (s.but - s.taille) * Math.min(1, dt * 5); s.g.scale.setScalar(s.taille); s.g.quaternion.copy(V.cam.quaternion)
    s.roue.rotation.z -= dt * (s.triste ? .05 : .45 + vite * 3.2); s.roue.rotation.y = borne(s.v.x * .07, -.5, .5); s.roue.rotation.x = borne(-s.v.y * .06, -.4, .4)
    s.rayons.forEach((r, i) => { const o = r.userData.l * (1 + (s.songe ? .16 : .07) * Math.sin(t * (s.songe ? 2.2 : 5) + i * 1.7)); r.scale.y += ((s.triste ? o * .62 : o) - r.scale.y) * Math.min(1, dt * 9) })
    s.lampe.intensity = 9 + Math.sin(t * 3) * .8; V.lueur.position.set(p.x, .012, p.z); V.lueur.scale.setScalar(2.6 + p.y * 1.1); V.lueur.material.opacity = borne(1.15 - p.y * .2, .25, 1)
    if (V.recit.ok && !V.ok) V.fete = 1; V.ok = !!V.recit.ok; V.fete *= Math.exp(-dt * .9)
    V.grains.forEach((g, i) => { g.v += (-.16 - g.v) * dt * 1.4 + V.fete * dt * 7 * (hasard(i + 9) - .1) * (V.fete > .6 ? 1 : 0); g.y += g.v * dt; if (g.y < -.1) { g.y = 5.2; g.v = 0 } const o = V.bout; o.position.set(g.x + Math.sin(t * .4 + g.a) * .4, g.y, g.z); o.rotation.set(t * g.t + g.a, t * .6 * g.t, g.a); o.scale.setScalar(g.t); o.updateMatrix(); V.air.setMatrixAt(i, o.matrix) }); V.air.instanceMatrix.needsUpdate = true
  }
  // la carte graphique est prise (un jeu, un rendu) : deux fois moins d'images, et plus petites, pour lui laisser la place
  let allure = 1 / 60, sobre = false, derniere = 0
  function peindre(V) {
    const r = Math.min(devicePixelRatio || 1, 2), q = Math.min(1, (sobre ? 850 : 1500) / (V.l * r)), w = Math.round(V.l * r * q), h = Math.round(V.h * r * q); if (w < 8 || h < 8) return
    if (V.toile.width !== w || V.toile.height !== h) { V.toile.width = w; V.toile.height = h; V.cam.aspect = w / h }
    const fov = (V.decors.length && V.decors[V.decors.length - 1].r.fov) || (w / h < 1.6 ? 30 * Math.min(1.5, 1.6 / (w / h)) : 30); if (V.cam.fov !== fov || V.forme !== w / h) { V.cam.fov = fov; V.forme = w / h; const o = V.lampe.shadow.camera, x = fov < 20 ? 11 : 6; o.left = -x; o.right = x; o.updateProjectionMatrix(); V.cam.updateProjectionMatrix() }
    if (w > L || h > H) { L = Math.max(L, w); H = Math.max(H, h); R.setSize(L, H, false) }
    R.setViewport(0, 0, w, h); R.setScissor(0, 0, w, h); R.render(V.scene, V.cam); V.ctx.clearRect(0, 0, w, h); V.ctx.drawImage(R.domElement, 0, H - h, w, h, 0, 0, w, h)
  }
  function boucle(now) {
    raf = 0
    if (now - derniere > 20000) { sobre = false; allure = 1 / 60 } // un nouveau départ : la place s'est peut-être libérée
    else if (!sobre && now - derniere < 500 && (allure += ((now - derniere) / 1000 - allure) * .03) > 1 / 38) sobre = true
    if (sobre && now - derniere < 30) { raf = requestAnimationFrame(boucle); return }
    derniere = now
    const dt = Math.min(.05, Math.max(.001, (now - avant) / 1000)); avant = now; let vivant = false
    for (const V of vues) {
      if (!V.boite.isConnected) { vues.delete(V); if (V.decors) { V.decors.forEach(D => vider(V, D)); V.air.dispose() } continue }
      if (V.boite.hidden || !V.boite.offsetParent || etat !== 'pret') continue
      if (V.attente && now - V.depuis > 1500) { V.recit = V.attente; V.attente = null; dit(V); if (V.recit.decor + (V.recit.m || '') !== V.cle) { V.cle = V.recit.decor + (V.recit.m || ''); jouer(V) } }
      if (!V.decors.length) { V.cle = V.recit.decor + (V.recit.m || ''); jouer(V) }
      if (!V.vif && !V.attente && now > V.jusqua) continue
      vivant = true; avancer(V, dt); peindre(V)
    }
    if (vivant) raf = requestAnimationFrame(boucle)
  }
  const reveiller = () => { if (!raf && etat === 'pret') { avant = performance.now(); raf = requestAnimationFrame(boucle) } }
  const TAILLE = new ResizeObserver(l => { for (const { target: b, contentRect: r } of l) { b._vue.l = r.width; b._vue.h = r.height; b._vue.jusqua = Math.max(b._vue.jusqua, performance.now() + 400) } reveiller() })
  // le texte change mot à mot, seulement quand la phrase change
  function dit(V) {
    const [t, f] = V.boite.querySelector('.dit').children, r = V.recit
    if (t._t !== r.titre) { t._t = r.titre; t.innerHTML = typo(echapper(r.titre)).split(' ').map((m, i) => `<span style="--i:${i}"><b>${m}</b></span>`).join(' ') }
    poser(f, typo(echapper(r.fait || '')) + (r.depuis ? chrono(r.depuis, 4) : ''))
  }
  // montre un récit dans une boîte ; un décor reste au moins 1,5 s, le texte suit son décor
  function montrer(boite, r, vif) {
    let V = boite._vue
    if (!V) { V = boite._vue = { boite, toile: boite.firstElementChild, l: 0, h: 0, depuis: 0, jusqua: 0, recit: r, cle: '', noms: boite.querySelector('.noms') }; V.ctx = V.toile.getContext('2d'); vues.add(V); TAILLE.observe(boite); if (etat === 'pret') batir(V); if (etat === 'absent') boite.classList.add('sans-3d'); dit(V) }
    const cle = r.decor + (r.m || ''), now = performance.now(), empreinte = cle + r.titre + r.fait + vif + (r.trace || '')
    if (V.empreinte !== empreinte) { V.empreinte = empreinte; V.jusqua = now + (calme.matches ? 1600 : 9000) }
    V.vif = vif && !calme.matches
    if (etat === 'pret' && V.decors && V.decors.length && cle !== V.cle) V.attente = r
    else { V.attente = null; V.recit = r; dit(V) }
    charger(); reveiller()
  }
  return { montrer, vues, decors: Object.keys(DECORS) }
})()
