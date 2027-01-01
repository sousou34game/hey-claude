// Logo animé, voix de Claude et petits sons de la barre.
const $ = s => document.querySelector(s)
const B = window.barre
const corps = document.body

// ───────────────── logo Claude animé (canvas) ─────────────────
const LOGO = (() => {
  const cv = $('#logo'), cx = cv.getContext('2d')
  const N = 12
  const longueurs = [1, .74, .9, .68, .97, .8, .7, .94, .76, .88, .7, .86]
  const decalages = Array.from({ length: N }, (_, i) => (i * 2.399) % (Math.PI * 2))
  let etat = 'repos', rot = 0, t0 = performance.now(), dernier = t0, ouverture = 0
  let amps = new Float32Array(N), ampGlobal = 0, cible = new Float32Array(N), cibleGlobal = 0
  let lissage = new Float32Array(N).fill(1)

  function rayon(c, ang, r0, r1, l0, l1) {
    const cs = Math.cos(ang), sn = Math.sin(ang), px = -sn, py = cs
    c.beginPath()
    c.moveTo(cs * r0 + px * l0, sn * r0 + py * l0)
    c.lineTo(cs * r1 + px * l1, sn * r1 + py * l1)
    c.arc(cs * r1, sn * r1, l1, ang + Math.PI / 2, ang - Math.PI / 2, true)
    c.lineTo(cs * r0 - px * l0, sn * r0 - py * l0)
    c.closePath(); c.fill()
  }
  function dessiner(c, taille, facteurs, rotation, echelle, couleur) {
    const R = taille / 2
    c.save(); c.clearRect(0, 0, taille, taille); c.translate(R, R); c.rotate(rotation); c.scale(echelle, echelle)
    c.fillStyle = couleur
    for (let i = 0; i < N; i++) {
      const ang = (i / N) * Math.PI * 2 + Math.sin(i * 1.7) * .06
      const l = Math.min(1.12, longueurs[i] * facteurs[i])
      rayon(c, ang, R * .1, R * .86 * l, R * .085, R * .05)
    }
    c.beginPath(); c.arc(0, 0, R * .17, 0, Math.PI * 2); c.fill()
    c.restore()
  }
  function image() {
    const now = performance.now(), dt = Math.min(.05, (now - dernier) / 1000), t = (now - t0) / 1000
    dernier = now
    const vitesse = etat === 'reflexion' ? 1.6 : etat === 'parole' ? .25 : .08
    rot += vitesse * dt
    ouverture = Math.min(1, ouverture + dt * 2.2)
    for (let i = 0; i < N; i++) {
      let f = 1
      if (etat === 'repos') f = 1 + .045 * Math.sin(t * 1.7 + decalages[i])
      else if (etat === 'reflexion') f = .86 + .3 * Math.max(0, Math.sin(t * 5.5 - i * (Math.PI * 2 / N) * 1.5)) ** 2
      else if (etat === 'parole') {
        amps[i] += (cible[i] - amps[i]) * Math.min(1, dt * 22)
        f = .78 + amps[i] * .55 + .05 * Math.sin(t * 13 + decalages[i])
      }
      lissage[i] += (f - lissage[i]) * Math.min(1, dt * 14)
    }
    ampGlobal += (cibleGlobal - ampGlobal) * Math.min(1, dt * 18)
    const ressort = ouverture < 1 ? 1 + Math.sin(ouverture * Math.PI) * .18 : 1
    const respire = etat === 'parole' ? 1 + ampGlobal * .16 : etat === 'reflexion' ? 1 + .04 * Math.sin(t * 4) : 1 + .025 * Math.sin(t * 1.7)
    dessiner(cx, cv.width, lissage, rot + (1 - ouverture) * -2, ressort * respire * ouverture ** .5, '#E2683C')
    const eclat = etat === 'parole' ? .3 + ampGlobal * .9 : etat === 'reflexion' ? .35 + .2 * Math.sin(t * 4) : .14
    document.documentElement.style.setProperty('--eclat', eclat.toFixed(3))
    if (window.derouler) derouler(dt)
    if (window.placerSoleil) placerSoleil(now)
    // barre cachée : l'animation s'arrête (0 % de processeur au repos), elle repart à l'ouverture
    if (!document.body.classList.contains('ouvert') && now - fermeA > 600) { enPause = true; return }
    requestAnimationFrame(image)
  }
  let enPause = false, fermeA = 0
  requestAnimationFrame(image)

  // icône de la zone de notification : le même logo, fixe
  const ic = document.createElement('canvas'); ic.width = ic.height = 64
  dessiner(ic.getContext('2d'), 64, new Float32Array(N).fill(1), 0, 1.05, '#D97757')
  B.icone(ic.toDataURL('image/png'))

  return {
    etat: e => { etat = e },
    ouvrir: () => { ouverture = 0; if (enPause) { enPause = false; dernier = performance.now(); requestAnimationFrame(image) } },
    ferme: () => { fermeA = performance.now() },
    audio: (bandes, global) => { cible = bandes; cibleGlobal = global },
  }
})()

// ───────────────── voix : synthèse + lecture + analyse pour le logo ─────────────────
const VOIX = (() => {
  let ctx, analyseur, donnees, file = [], enLecture = false, source = null, generation = 0, active = true
  function initAudio() {
    if (ctx) return
    ctx = new AudioContext()
    analyseur = ctx.createAnalyser(); analyseur.fftSize = 256; analyseur.smoothingTimeConstant = .55
    analyseur.connect(ctx.destination)
    donnees = new Uint8Array(analyseur.frequencyBinCount)
    const N = 12
    ;(function mesure() {
      if (enLecture) {
        analyseur.getByteFrequencyData(donnees)
        const bandes = new Float32Array(N); let tot = 0
        for (let i = 0; i < N; i++) {
          const a = 2 + Math.floor(i * 3.2), b = a + 4
          let s = 0; for (let k = a; k < b; k++) s += donnees[k]
          bandes[(i * 5) % N] = Math.min(1, s / (b - a) / 200); tot += bandes[(i * 5) % N]
        }
        LOGO.audio(bandes, Math.min(1, tot / N * 1.4))
      }
      if (enLecture || document.body.classList.contains('ouvert')) requestAnimationFrame(mesure)
      else setTimeout(mesure, 250)  // rien à mesurer : on vérifie juste de temps en temps
    })()
  }
  function nettoyer(t) {
    return t.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/^[ \t]*📁[^\n]*(\n[ \t]*[A-Za-z]:\\[^\n]*)?/gm, ' ').replace(/^[ \t]*[A-Za-z]:\\[^\n]*$/gm, ' ').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*|__|^#+\s*|^\s*[-*•]\s+/gm, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, 'le lien').replace(/[A-Za-z]:\\[^\s,;]+/g, 'le fichier').replace(/\s+/g, ' ').trim()
  }
  // le texte est déjà à l'écran : la voix le suit à son rythme
  function dire(phrase) {
    if (!active) return false
    const p = nettoyer(phrase)
    initAudio()
    const g = generation
    const parlable = p && /[\p{L}\d]/u.test(p)
    file.push({ audio: parlable ? B.voix(p).then(b64 => (g === generation ? b64 : null)) : Promise.resolve(null) })
    lire()
    return true
  }
  // UNE seule boucle de lecture à la fois (avant : un arrêt + un essai pouvaient en lancer deux → voix superposées)
  let boucle = false, finJouer = null
  function jouer(tampon) {
    return new Promise(ok => {
      source = ctx.createBufferSource(); source.buffer = tampon; source.connect(analyseur)
      finJouer = ok
      source.onended = () => { source = null; finJouer = null; ok() }
      source.start()
    })
  }
  async function lire() {
    if (boucle || !file.length) return
    boucle = true
    const g = generation
    enLecture = true
    corps.classList.add('parole'); LOGO.etat('parole'); B.parle(true)
    try {
      while (file.length && g === generation) {
        const { audio } = file.shift()
        const b64 = await audio
        if (g !== generation) break
        // Mini (le personnage du pilote) parle : on attend la fin de sa réplique, jamais les deux en même temps
        for (let n = 0; n < 40 && g === generation; n++) { let reste = 0; try { reste = await B.persoParle() } catch { /* */ } if (reste <= 0) break; await new Promise(r => setTimeout(r, Math.min(reste, 100))) }
        if (g !== generation) break
        if (b64 && b64.flux) { // voix naturelle : morceaux joués dès qu'ils arrivent
          await jouerFlux(b64.flux, g)
          continue
        }
        let tampon = null
        if (b64) try { tampon = await ctx.decodeAudioData(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer) } catch { tampon = null }
        if (g !== generation) break
        if (!tampon) continue // rien à dire, ou synthèse ratée
        await jouer(tampon)
      }
    } finally {
      boucle = false
      if (g === generation) { enLecture = false; fin() }
      if (file.length) lire() // arrivé pendant un arrêt : nouvelle boucle propre
    }
  }
  // ── voix en flux : la phrase arrive par morceaux (~0,8 s), enchaînés sans blanc sur l'horloge audio ──
  const flux = new Map(), sourcesFlux = new Set()
  B.sur('voix-morceau', m => {
    const e = flux.get(m.id) || { morceaux: [], fin: false }
    flux.set(m.id, e)
    if (m.b64) e.morceaux.push(m.b64)
    if (m.fin) e.fin = true
  })
  const pause = ms => new Promise(r => setTimeout(r, ms))
  async function jouerFlux(id, g) {
    if (!flux.has(id)) flux.set(id, { morceaux: [], fin: false })
    const e = flux.get(id)
    let premier = true, prochain = 0
    const debut = Date.now()
    while (g === generation) {
      if (e.morceaux.length) {
        let tampon = null
        try { tampon = await ctx.decodeAudioData(Uint8Array.from(atob(e.morceaux.shift()), c => c.charCodeAt(0)).buffer) } catch { continue }
        if (g !== generation) break
        const src = ctx.createBufferSource(); src.buffer = tampon; src.connect(analyseur)
        const quand = Math.max(ctx.currentTime + .03, prochain)
        src.start(quand); sourcesFlux.add(src); src.onended = () => sourcesFlux.delete(src)
        if (premier) { premier = false; B.log(`flux #${id} 1er son après ${Date.now() - debut} ms`) }
        prochain = quand + tampon.duration
      } else if (e.fin || Date.now() - debut > 30000) break
      else await pause(30)
    }
    flux.delete(id)
    while (g === generation && ctx.currentTime < prochain) await pause(40)
  }
  function fin() {
    corps.classList.remove('parole'); B.parle(false); window.dispatchEvent(new Event('voix-finie'))
    LOGO.audio(new Float32Array(12), 0)
    LOGO.etat(corps.classList.contains('occupe') ? 'reflexion' : 'repos')
  }
  function stop() {
    generation++; file = []
    if (source) { try { source.onended = null; source.stop() } catch {} source = null }
    if (finJouer) { const f = finJouer; finJouer = null; f() }
    for (const src of sourcesFlux) { try { src.stop() } catch {} }
    sourcesFlux.clear(); flux.clear(); B.annulerVoix()
    if (enLecture) { enLecture = false; fin() }
  }
  function essai(id) {
    stop(); initAudio()
    if (ctx.state === 'suspended') ctx.resume()
    const g = generation
    file.push({ audio: B.essaiVoix(id).then(b64 => (g === generation ? b64 : null)) })
    lire()
  }
  return { dire, stop, essai, enCours: () => boucle || enLecture || file.length > 0, actif: v => { active = v; if (!v) stop() }, estActif: () => active }
})()

// ───────────────── sound design : sons doux synthétisés (aucun fichier, quasi rien en mémoire) ─────────────────
// palette chaude « Claude » : sinus + triangle feutrés, attaques douces, petite salle de réverbération,
// intervalles pentatoniques (rien d'agressif, rien de « bip » système)
const SONS = (() => {
  let ctx, sortie, salle
  function init() {
    if (ctx) return true
    try { ctx = new AudioContext() } catch { return false }
    sortie = ctx.createGain(); sortie.gain.value = 0.32
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3
    sortie.connect(comp); comp.connect(ctx.destination)
    // réverbération courte et douce (réponse impulsionnelle générée)
    salle = ctx.createConvolver()
    const n = Math.floor(ctx.sampleRate * 1.4), ir = ctx.createBuffer(2, n, ctx.sampleRate)
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2) }
    salle.buffer = ir
    const retour = ctx.createGain(); retour.gain.value = 0.22
    const filtre = ctx.createBiquadFilter(); filtre.type = 'lowpass'; filtre.frequency.value = 3200
    salle.connect(filtre); filtre.connect(retour); retour.connect(sortie)
    return true
  }
  // une note feutrée : fondamentale sinus + triangle une octave au-dessus, très peu
  function note(f, t, dur, vol = 0.5, glisse = 0) {
    const g = ctx.createGain(), lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(Math.min(6000, f * 6), t); lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 1.5), t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    for (const [type, mult, v] of [['sine', 1, 1], ['triangle', 2, 0.18], ['sine', 3, 0.05]]) {
      const o = ctx.createOscillator(), og = ctx.createGain()
      o.type = type; o.frequency.setValueAtTime(f * mult, t)
      if (glisse) o.frequency.exponentialRampToValueAtTime(f * mult * glisse, t + Math.min(dur, 0.18))
      og.gain.value = v; o.connect(og); og.connect(lp); o.start(t); o.stop(t + dur + 0.05)
    }
    lp.connect(g); g.connect(sortie); g.connect(salle)
  }
  // souffle filtré (air, mouvement)
  function souffle(t, dur, de, a, vol = 0.12) {
    const n = Math.floor(ctx.sampleRate * dur), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1
    const s = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain()
    s.buffer = b; bp.type = 'bandpass'; bp.Q.value = 1.4
    bp.frequency.setValueAtTime(de, t); bp.frequency.exponentialRampToValueAtTime(a, t + dur)
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    s.connect(bp); bp.connect(g); g.connect(sortie); g.connect(salle); s.start(t); s.stop(t + dur)
  }
  const jouer = f => { if (!init()) return; if (ctx.state === 'suspended') ctx.resume(); f(ctx.currentTime + 0.02) }
  return {
    // ouverture : deux notes qui montent (ré → la) + un souffle qui s'ouvre
    ouvrir: () => jouer(t => { souffle(t, 0.35, 500, 2400, 0.07); note(587.3, t + 0.02, 0.55, 0.32); note(880, t + 0.11, 0.9, 0.26) }),
    // fermeture : la même idée qui redescend, plus discrète
    fermer: () => jouer(t => { souffle(t, 0.28, 2000, 450, 0.05); note(880, t, 0.35, 0.18); note(587.3, t + 0.08, 0.55, 0.16) }),
    // envoi : petit « pluck » qui part vers le haut + souffle bref (la question s'envole)
    envoyer: () => jouer(t => { souffle(t, 0.22, 900, 3600, 0.06); note(659.3, t, 0.3, 0.26, 1.5) }),
    // un fichier approche : la barre s'ouvre, à peine un souffle ; il se colle : un petit « toc » par fichier
    poche: () => jouer(t => { souffle(t, 0.26, 400, 1500, 0.05); note(440, t + 0.02, 0.3, 0.1, 1.25) }),
    coller: n => jouer(t => { for (let i = 0; i < Math.min(n, 4); i++) { souffle(t + 0.2 + i * 0.07, 0.05, 1800, 500, 0.12); note([523.3, 659.3, 784, 1046.5][i], t + 0.21 + i * 0.07, 0.32, 0.2) } }),
    // réponse terminée : accord chaud arpégé (ré – fa# – la – ré), doux et posé
    reponse: () => jouer(t => { [587.3, 740, 880, 1174.7].forEach((f, i) => note(f, t + i * 0.055, 1.1 - i * 0.12, 0.2 - i * 0.03)) }),
    // début de réponse : une seule goutte très légère
    debut: () => jouer(t => note(1174.7, t, 0.25, 0.08)),
  }
})()
