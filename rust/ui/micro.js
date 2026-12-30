// À la voix : on parle, Claude fait, Claude répond à voix haute, puis il réécoute. Rien à toucher.

const MICRO = (() => {
  const HZ = 16000, PAS = 512 / HZ * 1000
  let actif = false, flux = null, ctx = null, possible = true, voixAvant = true
  let blocs = [], avant = [], parle = false, silence = 0, forts = 0, bruit = .006, dernierEssai = 0, enRoute = false, avance = null, phrase = 0
  let pret = true, comprend = false                                       // pret : la reconnaissance est chargée ; comprend : phrase finie, mots pas encore là
  let panne = null, mots = '', debut = ''   // debut : ce qui a déjà été dit quand on reprend sa phrase
  const etatEl = $('#ec-etat'), motsEl = $('#ec-mots'), disEl = $('#ec-dis')

  // ── ce que l'écran dit ──
  const dis = (...l) => l.map((x, i) => (i === 0 ? '' : i === l.length - 1 ? ' ou ' : ', ') + `<em>« ${x} »</em>`).join('')
  function peindre() {
    if (!actif) return
    const t = courant(), parole = corps.classList.contains('parole')
    let e = 'Je t’écoute', d = `Par exemple ${dis('ouvre YouTube', 'range mes téléchargements')}`
    if (panne) [e, d] = panne
    else if (!pret && !occupe && !parole) { e = parle ? 'Je t’entends' : comprend ? 'J’ai bien entendu' : 'Je me prépare à t’écouter'; d = parle ? '' : comprend ? 'Encore un instant et je m’y mets' : 'Quelques secondes, la première fois. Tu peux déjà parler' }
    else if (parole) { e = 'Je te réponds'; d = `Dis ${dis('stop')} pour me couper` } else if (occupe) { e = 'Je m’en occupe'; d = `Dis ${dis('stop')} pour tout arrêter, ou commence par ${dis('ajoute')} pour compléter` } else if (corps.dataset.vue === 'conversations') { e = 'Laquelle ?'; d = `Dis ${dis('ouvre la 2')} ou un mot de la conversation` } else if (t && question(t)) { e = 'À toi de répondre'; d = question(t).simple ? `Dis ${dis('oui', 'non')}, ou explique` : 'Réponds comme tu parles' } else if (fenetres.length > 1) d = `Dis ${dis(...(t ? ['répète'] : []), 'conversation ' + (fenetres.indexOf(active) ? 1 : 2), 'ferme cette conversation')}`; else if (t) d = `Dis ${dis('répète', 'nouvelle conversation', 'ferme')}`
    if (pret && !panne && !occupe && !parole && !mots && (parle || comprend)) { e = 'Je t’entends'; d = '' }
    etatEl.textContent = e; motsEl.textContent = mots
    if (disEl._h !== d) { disEl._h = d; disEl.innerHTML = d }
    disEl.hidden = !!mots && !occupe
    $('#ecoute').classList.toggle('mots-la', !!mots)
  }
  const niveau = v => document.documentElement.style.setProperty('--niveau', v.toFixed(3))

  // ── le son ──
  async function ouvrir() {
    panne = null
    try {
      flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
      ctx = new AudioContext({ sampleRate: HZ }); await ctx.audioWorklet.addModule('micro-capteur.js')
      const n = new AudioWorkletNode(ctx, 'capteur'); ctx.createMediaStreamSource(flux).connect(n)
      n.port.onmessage = m => paquet(m.data)
      flux.getAudioTracks()[0].onended = () => { if (actif) { panne = ['Le micro s’est débranché', 'Rebranche-le et je t’écoute de nouveau.']; fermer(); peindre() } }
    } catch (e) {
      panne = e.name === 'NotAllowedError' ? ['Windows bloque le micro', 'Ouvre Paramètres, Confidentialité, Microphone, et autorise les applications de bureau.'] : ['Je ne trouve pas de micro', 'Branche-en un et je t’écoute aussitôt. En attendant, tu peux écrire.']
      B.log('micro : ' + e.name + ' ' + e.message)
    }
  }
  // un micro vient d'être branché : on reprend tout seul
  navigator.mediaDevices?.addEventListener('devicechange', () => { if (actif && panne && !flux) ouvrir().then(peindre) })
  function fermer() { if (flux) flux.getTracks().forEach(t => t.stop()); if (ctx) ctx.close(); flux = ctx = null; blocs = []; avant = []; parle = false; niveau(0) }

  function paquet(x) {
    if (!actif) return
    let s = 0; for (const v of x) s += v * v
    const v = Math.sqrt(s / x.length)
    if (!parle) bruit += (Math.min(v, .03) - bruit) * (v < bruit ? .2 : .01)
    // quand Claude parle dans les enceintes, il faut parler plus fort que lui pour l'interrompre
    const seuil = Math.max(.012, bruit * 3) * (corps.classList.contains('parole') ? 2.2 : 1)
    niveau(Math.min(1, v / .12))
    if (!parle) {
      avant.push(x); if (avant.length > 12) avant.shift()
      forts = v > seuil ? forts + 1 : 0
      if (forts >= 3) { parle = true; blocs = avant; avant = []; silence = 0; phrase++; dernierEssai = Date.now(); avance = null; debut = occupe || VOIX.enCours() ? '' : mots; peindre() }
      return
    }
    blocs.push(x)
    if (v > seuil * .8) { silence = 0; avance = null } else silence += PAS
    // les mots s'affichent pendant qu'on parle ; dès 450 ms de silence on prépare déjà la version finale
    if (silence >= 450 && !avance) avance = transcrire()
    else if (pret && silence < 200 && !enRoute && Date.now() - dernierEssai > 700 && blocs.length > 20) {
      dernierEssai = Date.now(); enRoute = true; const n = phrase
      transcrire().then(t => { enRoute = false; if (n === phrase && parle && t && !occupe) { mots = joint(t); peindre() } })
    }
    if (silence >= 1100 || blocs.length * PAS > 60000) { parle = false; comprend = true; forts = 0; const f = avance || transcrire(), n = phrase; peindre(); f.then(t => { if (n === phrase) comprend = false; if (n === phrase && actif) entendu(t) }) }
  }
  function wav() {
    const n = blocs.length * 512, b = new ArrayBuffer(44 + n * 2), d = new DataView(b), t = (o, s) => [...s].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)))
    t(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); t(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true)
    d.setUint32(24, HZ, true); d.setUint32(28, HZ * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); t(36, 'data'); d.setUint32(40, n * 2, true)
    let o = 44; for (const x of blocs) for (const v of x) { d.setInt16(o, Math.max(-1, Math.min(1, v)) * 32767, true); o += 2 }
    return new Uint8Array(b)
  }
  // Whisper invente ces phrases quand il n'y a que du bruit
  const INVENTE = /sous-titr|amara\.org|merci d.avoir regard|abonnez-vous|^\s*(merci|\.+|…|you|bye)[.! ]*$/i
  async function transcrire() {
    try {
      const r = await B.transcrire(wav())
      if (r && r.erreur) { panne = ['Je n’arrive pas à t’entendre', r.erreur]; return '' }
      const t = String((r && r.texte) || '').trim(); return INVENTE.test(t) ? '' : t
    } catch (e) { B.log('transcrire : ' + e); return '' }
  }

  // ── ce qu'on a entendu ──
  const NOMBRES = { un: 1, une: 1, premiere: 1, premier: 1, deux: 2, deuxieme: 2, trois: 3, troisieme: 3, quatre: 4, quatrieme: 4, cinq: 5, cinquieme: 5, six: 6, sixieme: 6, sept: 7, septieme: 7, huit: 8, huitieme: 8, neuf: 9, dix: 10 }
  const plat = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
  function commande(t) {
    const p = plat(t).replace(/^(?:(?:hey|ok|dis|he|eh) )?claude /, '').replace(/ (?:s il te plait|stp|claude)$/, '')
    if (/^(?:stop|arrete(?: toi| tout)?|tais toi|chut|silence|c est bon arrete)$/.test(p)) { toutArreter(); return true }
    // les fenêtres : on en change même quand Claude travaille
    if (/^(?:ouvre|lance|commence|mets)(?: moi)? une (?:autre |nouvelle )?conversation (?:a cote|en plus|en meme temps)$/.test(p)) { ouvrirACote(); return true }
    if (fenetres.length > 1) {
      const m = p.match(/^(?:(?:va sur|passe a|montre|ouvre)(?: moi)? )?(?:la )?conversation (?:numero )?(\d|[a-z]+)$/), n = m && (Number(m[1]) || NOMBRES[m[1]])
      if (n && fenetres[n - 1] && corps.dataset.vue !== 'conversations') { activer(fenetres[n - 1]); return true }
      if (/^(?:conversation suivante|la suivante|l autre conversation)$/.test(p)) { suivante(1); return true }
      if (/^ferme cette conversation$/.test(p)) { fermerFenetre(active); return true }
      if (/^agrandis cette conversation$/.test(p)) { agrandir(active); return true }
      if (/^(?:mets(?: les| tout)? )?cote a cote$/.test(p)) { coteACote(); return true }
    }
    if (occupe || VOIX.enCours()) return false
    if (/^(?:repete|redis(?: le)?|relis(?: la reponse)?|quoi|pardon)$/.test(p)) { const c = courant(); if (c) VOIX.dire(reponse(c)); return true }
    if (/^nouvelle conversation$|^on (?:passe|change).{0,20}sujet$/.test(p)) { nouvelleConversation(); return true }
    if (/^(?:montre|ouvre|affiche|voir)(?: moi)? (?:les|mes) conversations$|^(?:mes |les )?conversations$/.test(p)) { if (corps.dataset.vue !== 'conversations') montrerVue('conversations'); return true }
    if (/^(?:plein ecran|mets(?: toi)? en plein ecran|en grand)$/.test(p)) { changerTaille(true); return true }
    if (/^(?:reduis|petit mode|en petit|reduis toi)$/.test(p)) { changerTaille(false); return true }
    if (/^(?:ferme(?: toi)?|au revoir|a plus tard|c est tout(?: merci)?|merci c est (?:bon|tout))$/.test(p)) { B.cacher(); return true }
    if (corps.dataset.vue === 'conversations') {
      const m = p.match(/^(?:(?:ouvre|prends|va sur|montre)(?: moi)? )?(?:la |le |numero |conversation )*(\d+|[a-z]+)$/), l = [...document.querySelectorAll('.conv')]
      const n = m && (Number(m[1]) || NOMBRES[m[1]])
      if (n && l[n - 1]) { l[n - 1].click(); return true }
      if (/^(?:retour|annule|non)$/.test(p)) { montrerVue(null); return true }
      const cle = p.replace(/^(?:ouvre|cherche|trouve)(?: moi)? (?:celle |la conversation )?(?:sur |de |du |avec )?(?:le |la |les )?/, '')
      const b = l.find(x => plat(x.textContent).includes(cle)); if (b && cle) { b.click(); return true }
    }
    return false
  }
  const joint = t => (debut + ' ' + t).trim()
  function entendu(t, attente = 260) {
    t = joint(t); debut = ''
    if (!t) { mots = ''; peindre(); return }
    if (commande(t)) { mots = ''; peindre(); return }
    if (occupe || VOIX.enCours()) {
      // pendant qu'il travaille ou parle, seul ce qui lui est adressé compte (pas la télé, ni quelqu'un d'autre)
      const m = t.match(/^\s*(?:(?:hey |ok |dis )?claude[\s,.!]+|ajoute[\s,:]+|et aussi[\s,]+)(.+)/i)
      if (m && occupe) { mots = ''; envoyerTexte(m[1][0].toUpperCase() + m[1].slice(1)) } else if (m) { VOIX.stop(); mots = ''; envoyerTexte(m[1]) }
      peindre(); return
    }
    mots = t; peindre()
    // un battement pour se relire, puis ça part
    setTimeout(() => { if (actif && mots === t && !parle) { mots = ''; envoyerTexte(t); peindre() } }, attente)
  }

  async function demarrer() {
    if (!possible) { saisie.focus(); B.dictee(); return }          // pas de reconnaissance sur ce PC : dictée de Windows
    if (actif && flux) return
    if (!actif) voixAvant = VOIX.estActif()
    actif = true; mots = ''; VOIX.actif(true); localStorage.voix = '1'
    corps.classList.add('voix'); $('#barre').hidden = true; $('#ecoute').hidden = false
    pret = false; B.ecoute(true).then(r => { pret = r !== false; peindre() }); if (corps.dataset.vue === 'conversations') listeConversations()
    peindre(); await ouvrir(); peindre()
  }
  function arreter(oublier = true) {
    if (!actif) return
    actif = comprend = false; fermer(); if (oublier) localStorage.voix = ''
    corps.classList.remove('voix'); $('#barre').hidden = false; $('#ecoute').hidden = true
    VOIX.actif(voixAvant); B.ecoute(false); majEnvoyer(); saisie.focus()
  }
  window.addEventListener('parler', demarrer)
  window.addEventListener('taire', () => arreter())
  $('#ec-ecrire').onclick = () => arreter()
  // une touche tapée pendant l'écoute : on veut écrire
  document.addEventListener('keydown', e => { if (actif && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) { arreter(); saisie.value = '' } })
  new MutationObserver(peindre).observe(corps, { attributes: true, attributeFilter: ['class', 'data-vue'] })
  B.sur('appel', () => demarrer())                                  // « Hey Claude »
  B.sur('appel-dit', t => {                                         // « Hey Claude, ouvre YouTube » : la suite de la phrase
    t = String(t || '').replace(/^[\s,.!…-]*(?:(?:h[eéè]+y?|e[ht]|ok(?:ay)?|dis|ouais)[\s,.!-]+)?(?:claude|cloud|clo[ds]e?)\b[\s,.!?…-]*/i, '')
    if (!actif || !t || INVENTE.test(t)) return
    t = t[0].toUpperCase() + t.slice(1)
    if (parle) { debut = t; mots = joint(mots); peindre() } else entendu(t, 900)
  })
  B.sur('ouvrir', () => { if (localStorage.voix) demarrer() })      // la dernière fois, c'était à la voix
  B.sur('fermer', () => arreter(false))
  B.config().then(c => { possible = c.ecoutePossible !== false })
  return { demarrer, arreter, entendu, commande, essai: (m, n) => { panne = null; mots = m || ''; niveau(n || 0); peindre() } }
})()
