// La conversation : un tour = ta demande + ce que Claude a fait + sa réponse.
// Pendant le travail, la dernière phrase de Claude reste en grand ; les précédentes deviennent des étapes.

const echapper = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const deschapper = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const typo = s => s.replace(/« /g, '«\u00a0').replace(/ (?=[»?!:;%€])/g, '\u00a0')
const COCHE = '<svg viewBox="0 0 24 24"><path d="M4.5 12.8 10 18.2 19.5 6.8"/></svg>'

// ───────────────── texte de Claude → page ─────────────────
const RE_LIEN = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/(?:(?!&quot;|&lt;|&gt;)[^\s<>])+/g
function enLigne(t) {
  const codes = []
  return typo(echapper(t)).replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0001${codes.length - 1}\u0001` })
    .replace(RE_LIEN, (m, txt, url) => {
      if (txt) return `<a data-lien href="${url}">${txt}</a>`
      const fin = (m.match(/[.,;:!?)\]»]+$/) || [''])[0], u = fin ? m.slice(0, -fin.length) : m
      return `<a data-lien href="${u}">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>${fin}`
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(«])\*([^*\s][^*\n]*)\*(?=$|[\s.,;:!?)»])/g, '$1<em>$2</em>')
    .replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${codes[i]}</code>`)
}
function carteFichier(chemin, etiquette) {
  const c = chemin.trim().replace(/^["'`]|["'`]$/g, '')
  const nom = c.split(/[\\/]/).filter(Boolean).pop() || c, dossier = c.slice(0, c.length - nom.length).replace(/[\\/]$/, '')
  return `<button type="button" class="fichier" data-fichier="${echapper(c)}" title="Afficher dans l’Explorateur"><b>${echapper(nom)}</b><small>${echapper(dossier)}</small>${etiquette ? `<i>${etiquette}</i>` : ''}</button>`
}
const propre = t => String(t || '').replace(/\[\[(?:plan|fait|filme|ouvre)\s*:[^\]]*\]\]\n?/g, '').replace(/\[\[[^\]]*$/, '').trim()
// où s'arrêtent les premières phrases d'un long paragraphe (170 caractères au plus, jamais au milieu d'un gras ou d'un lien)
function debutPhare(t) {
  let fin = 0
  for (const m of t.slice(0, 172).matchAll(/[.!?…»]\s+(?=[\p{Lu}«\d])/gu)) {
    const a = t.slice(0, m.index + 1)
    if (a.length > 11 && !/\b(?:M|Mme|Dr|St|etc|ex)\.$/.test(a) && (a.match(/\*\*|`/g) || []).length % 2 === 0 && (a.match(/[[(]/g) || []).length === (a.match(/[\])]/g) || []).length) fin = m.index + m[0].length
  }
  return fin
}
// un vrai petit Markdown : paragraphes, titres, listes, tableaux, code, fichiers
function rendu(md, phare = true) {
  const sortie = [], l = propre(md).split('\n')
  let para = [], liste = null, premier = phare
  const finPara = () => {
    if (!para.length) return
    let t = para.join('\n'); para = []
    const p = (x, c = '') => sortie.push(`<p${c}>${enLigne(x).replace(/\n/g, '<br>')}</p>`)
    // la première phrase est la réponse : en grand ; un long paragraphe continue dessous, à la taille du texte
    if (premier && t.length > 170) { const n = debutPhare(t); if (n) { p(t.slice(0, n).trim(), ' class="phare"'); t = t.slice(n).trim(); premier = false } }
    p(t, premier && t.length <= 170 ? ' class="phare"' : ''); premier = false
  }
  const finListe = () => { if (liste) { sortie.push(`<${liste.g}${liste.n > 1 ? ` start="${liste.n}"` : ''}>${liste.l.map(x => `<li>${enLigne(x).replace(/\n/g, '<br>')}</li>`).join('')}</${liste.g}>`); liste = null; premier = false } }
  for (let i = 0; i < l.length; i++) {
    const x = l[i]
    if (/^\s*```/.test(x)) {
      finPara(); finListe(); const c = []
      while (++i < l.length && !/^\s*```/.test(l[i])) c.push(l[i])
      sortie.push(`<pre>${echapper(c.join('\n'))}</pre>`); premier = false; continue
    }
    const f = x.match(/^\s*📁\s*(.*)$/u)
    if (f) { finPara(); finListe(); const c = f[1] || l[++i] || ''; if (c.trim()) sortie.push(`<div class="fichiers">${carteFichier(c)}</div>`); continue }
    if (/^\s*\|.*\|\s*$/.test(x) && /^\s*\|[\s:|-]+\|\s*$/.test(l[i + 1] || '')) {
      finPara(); finListe()
      const cases = y => y.trim().slice(1, -1).split('|').map(c => enLigne(c.trim())), t = [`<tr>${cases(x).map(c => `<th>${c}</th>`).join('')}</tr>`]
      for (i += 2; i < l.length && /^\s*\|.*\|\s*$/.test(l[i]); i++) t.push(`<tr>${cases(l[i]).map(c => `<td>${c}</td>`).join('')}</tr>`)
      i--; sortie.push(`<table>${t.join('')}</table>`); premier = false; continue
    }
    const h = x.match(/^#{1,6}\s+(.*)$/), p = x.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/)
    if (h) { finPara(); finListe(); sortie.push(`<h3>${enLigne(h[1])}</h3>`); premier = false } else if (p) {
      finPara(); const g = p[1] ? 'ul' : 'ol'
      if (!liste || liste.g !== g) { finListe(); liste = { g, n: Number(p[2] || 1), l: [] } }
      liste.l.push(p[3])
    } else if (!x.trim()) { finPara(); if (liste && !/^\s*(?:[-*•]|\d+[.)])\s/.test(l[i + 1] || '')) finListe() } else if (liste && /^\s{2,}\S/.test(x)) liste.l[liste.l.length - 1] += '\n' + x.trim()
    else { finListe(); para.push(x) }
  }
  finPara(); finListe()
  return sortie.join('')
}

// ───────────────── les tours ─────────────────
// tours, choisi (un tour ancien dont on regarde le suivi)… vivent dans chaque fenêtre : voir fenetres.js
let numero = 0
const courant = () => tours[tours.length - 1]
const duree = s => (s = Math.max(1, Math.round(s))) < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ' ' + String(s % 60).padStart(2, '0') : ''}`
const action = t => { t = String(t || '').replace(/^↳\s*/, '').replace(/^[^\p{L}\d«"]+/u, '').trim(); return t ? t[0].toUpperCase() + t.slice(1) : '' }
const nouveauTour = (q, plus = {}) => {
  const t = { id: ++numero, q, ajouts: [], segs: [], plan: [], fichiers: [], captures: [], travaux: [], films: [], etat: 'cours', debut: Date.now(), duree: 0, pensee: '', ...plus }
  tours.push(t); choisi = vueChoisie = null; return t
}
const texteTour = t => t.segs.map(s => s.t.trim()).filter(Boolean).join('\n\n')
const reponse = t => { for (let i = t.segs.length - 1; i >= 0; i--) if (propre(t.segs[i].t)) return propre(t.segs[i].t); return '' }
const iciPlan = t => { const i = t.plan.findIndex(p => !p.fait); return i < 0 ? t.plan.length - 1 : i }
function seg(t) { return t.segs[t.segs.length - 1] }
function ouvrirSeg(t) {
  const s = seg(t); if (s && !s.fin) s.fin = Date.now()
  const n = { t: '', actions: [], debut: Date.now(), fin: 0, p: iciPlan(t) }
  t.segs.push(n); return n
}
// une étape = une phrase de Claude, ou à défaut sa première action
const MINI = 'Mini s’en occupe', aMini = s => s.actions.includes(MINI) || !!(s.gestes && s.gestes.length)
const nomEtape = s => {
  let x = propre(s.t).split(/\n/)[0].replace(/\*\*|`/g, '').replace(/\s*:$/, '')
  // « Mini, tu t'en occupes ? » s'adresse à elle : l'étape dit qui fait quoi
  if (aMini(s)) x = x.replace(/^[^.?!]*\bmini\b[^.?!]*[.?!]+\s*/i, '') || MINI
  return x || (s.actions[0] === MINI ? MINI : enClair(s.actions[0])) || ''
}
const dernierGeste = s => s && s.gestes && s.gestes[s.gestes.length - 1] || ''
// le dernier texte est la réponse, pas une étape
function etapes(t) {
  const l = t.segs.filter(s => nomEtape(s))
  if (t.etat === 'cours') return l
  const d = l[l.length - 1]
  return d && propre(d.t) && !d.actions.length ? l.slice(0, -1) : l
}
// la question que Claude pose à la fin est mise à part, avec des réponses toutes prêtes
function question(t) {
  if (t.etat !== 'fini' || t !== courant()) return null
  const r = reponse(t); if (!/\?\s*$/.test(r)) return null
  // le dernier paragraphe entier s'il est court (la phrase d'avant dit de quoi on parle), sinon la seule question
  const dernier = r.split(/\n{2,}/).pop(), m = dernier.match(/^((?:.*?[.!…:]\s+)?)([^.!…\n]{5,240}\?)\s*$/s)
  if (!m || /^\s*(?:[-*•|]|\d+[.)])/.test(dernier)) return null
  const garde = dernier.length <= 230, q = m[2].trim()
  const simple = /^(?:et |alors |du coup |sinon )?(?:tu (?:veux|voudrais|préfères)|veux-tu|est-ce que|je (?:le|la|les|te|l’|l'|peux|continue|commence|m’|lance)|on |dois-je|puis-je|ça te|c’est bon|vous voulez)/i.test(q) && !/\bou\b/i.test(q)
  return { q, avant: garde ? m[1].trim() : '', reste: r.slice(0, r.length - (garde ? dernier.length : dernier.length - m[1].length)).trim(), simple }
}

// ───────────────── dessin ─────────────────
const el = (h) => { const d = document.createElement('template'); d.innerHTML = h.trim(); return d.content.firstElementChild }
const selectionDans = e => { const s = getSelection(); return s && !s.isCollapsed && s.rangeCount && e.contains(s.getRangeAt(0).commonAncestorContainer) }
const poser = (e, h) => { if (e._h !== h) { e._h = h; e.innerHTML = h } }

// le fil des étapes. Plusieurs demandes : elles servent de repères, les étapes se rangent dessous.
function filEtapes(t, { tout = false, soleil = false, court = false } = {}) {
  const l = etapes(t), cours = t.etat === 'cours', ici = iciPlan(t)
  const noeud = e => `<span class="noeud">${e === 'fait' ? COCHE : e === 'en-cours' && soleil ? '<i class="place"></i>' : ''}</span>`
  const temps = s => s.fin && s.fin - s.debut > 1500 ? `<time>${duree((s.fin - s.debut) / 1000)}</time>` : ''
  if (t.plan.length) return `<ol class="fil-etapes">${t.plan.map((p, i) => {
    const e = p.fait ? 'fait' : cours ? (i === ici ? 'en-cours' : 'apres') : 'rate'
    const mes = court ? [] : l.filter(s => (s.p === i || (i === 0 && s.p < 0)) && !(cours && s === l[l.length - 1])), voir = tout || e === 'en-cours', replie = tout && !cours
    const total = p.fait && mes.length ? mes.reduce((a, s) => a + ((s.fin || Date.now()) - s.debut), 0) : 0
    const ligne = `<span>${typo(echapper(p.t))}</span>${total > 1500 ? `<time>${duree(total / 1000)}</time>` : ''}`, sous = voir && mes.length
    return `<li class="demande ${e}">${noeud(e)}${replie && sous ? `<details><summary>${ligne}</summary>` : `<div class="l">${ligne}</div>`}${sous ? `<ul class="sous-etapes">${mes.slice(tout ? 0 : -4).map(s => `<li>${typo(echapper(nomEtape(s)))}</li>`).join('')}</ul>` : ''}${e === 'en-cours' && !court && dernierGeste(l[l.length - 1]) ? `<ul class="gestes">${l[l.length - 1].gestes.slice(-3).map(x => `<li>${typo(echapper(x))}</li>`).join('')}</ul>` : ''}${replie && sous ? '</details>' : ''}</li>`
  }).join('')}</ol>`
  const vus = court ? l.slice(0, cours ? -1 : undefined).slice(-3) : l
  // petit mode, Mini à l'œuvre : ses derniers gestes à côté de l'image (celui du moment est déjà écrit au-dessus)
  if (!vus.length) { const g = court && cours && l.length && l[0].gestes; return g && g.length > 1 ? `<ul class="gestes">${g.slice(-6, -1).map(x => `<li>${typo(echapper(x))}</li>`).join('')}</ul>` : '' }
  return `<ol class="fil-etapes">${vus.map((s, i) => {
    const e = s !== l[l.length - 1] ? 'fait' : cours ? 'en-cours' : t.etat === 'erreur' ? 'rate' : 'fait', brut = nomEtape(s), nom = brut === MINI && e === 'fait' ? 'Fait par Mini' : brut, g = s.gestes || []
    const d = (tout || e === 'en-cours') && (propre(s.t) || g.length) ? clairs(s.actions.filter(x => x !== MINI)).filter(x => x !== brut).slice(tout ? 0 : -1) : []
    // les gestes de Mini : les trois derniers pendant qu'elle travaille, puis repliés
    const gestes = !g.length ? '' : e === 'en-cours' ? `<ul class="gestes">${g.slice(court ? -1 : -3).map(x => `<li>${typo(echapper(x))}</li>`).join('')}</ul>`
      : court ? '' : `<details class="gestes"><summary>${g.length > 1 ? `Voir les ${g.length} gestes` : 'Voir son geste'}</summary><ul>${g.map(x => `<li>${typo(echapper(x))}</li>`).join('')}</ul></details>`
    return `<li class="${e}">${noeud(e)}<div class="l"><span>${typo(echapper(nom))}</span>${temps(s)}</div>${d.length ? `<span class="d">${d.map(echapper).join('<br>')}</span>` : ''}${gestes}</li>`
  }).join('')}</ol>`
}
function bilan(t) {
  const n = etapes(t).length, f = t.plan.filter(p => p.fait).length, s = t.duree ? ` en ${duree(t.duree)}` : ''
  if (t.etat === 'erreur' || t.etat === 'arrete') return 'Arrêté avant la fin'
  if (t.plan.length > 1) return f === t.plan.length ? `Tout est fait${s}` : `${f} sur ${t.plan.length} faite${f > 1 ? 's' : ''}`
  return n ? `Fait${s}` : ''
}
// pendant le travail : ce qu'il reste, en toutes lettres
function reste(t) {
  const n = t.plan.length, r = t.plan.filter(p => !p.fait).length
  return n < 2 ? 'Où j’en suis' : r === n ? `${n} choses à faire` : r > 1 ? `Encore ${r} choses à faire` : r ? 'Plus qu’une chose à faire' : 'Je termine'
}
function construire(t) {
  t.el = el(`<article class="tour"><div class="moi"></div><div class="lui bulle">
    <div class="ici"><i class="place"></i><div class="texte"></div></div><p class="action"></p><div class="suite">${ECRAN}<div class="schema"></div></div>
    <div class="films"></div><div class="attend"></div><p class="derriere"></p><div class="fichiers"></div><div class="fin"></div><div class="detail" hidden></div></div></article>`)
  t.x = Object.fromEntries(['moi', 'lui', 'texte', 'action', 'suite', 'ecran', 'schema', 'films', 'attend', 'derriere', 'fichiers', 'fin', 'detail'].map(c => [c, t.el.querySelector('.' + c)]))
  t.el.addEventListener('click', e => {
    const b = e.target.closest('button, .long'); if (!b) return
    if (b.classList.contains('long')) b.classList.toggle('tout')
    else if (b.dataset.travail) deplier(b, t)
    else if (b.dataset.dire) window.envoyerTexte(b.dataset.dire)
    else if ('copier' in b.dataset) { navigator.clipboard.writeText(reponse(t)); b.textContent = 'Copié'; setTimeout(() => { b.textContent = 'Copier' }, 1400) }
    else if ('etapes' in b.dataset) voirEtapes(t)
    else if ('stop' in b.dataset) arreterDerriere()
    else if ('refaire' in b.dataset) window.envoyerTexte(t.q)
    else if ('compte' in b.dataset) montrerVue('comptes')
  })
  filEl.append(t.el)
}
function voirEtapes(t) {
  if (plein() && !enCotes()) { choisi = choisi === t || t === courant() ? null : t; vueChoisie = null; dessinerSuivi(); return }
  const d = t.x.detail; d.hidden = !d.hidden
  if (!d.hidden) d.innerHTML = filEtapes(t, { tout: true }) + (faits(t).length || t.films.length ? `<div class="journal">${coulisses ? journal(t) : histoire(t)}</div>` : '') + (t.pensee.trim() ? `<div class="pensee">${echapper(t.pensee.trim())}</div>` : '')
  const b = t.x.fin.querySelector('[data-etapes]'); if (b) b.textContent = d.hidden ? 'Voir les étapes' : 'Cacher les étapes'
  suivreBas(true)
}
// dans le détail d'une réponse, un travail s'ouvre sous sa ligne
function deplier(ligne, t) {
  const w = [...t.travaux, ...t.films].find(x => x.rang === Number(ligne.dataset.travail)), ouvert = ligne.nextElementSibling
  for (const e of ligne.parentElement.querySelectorAll('.ecran')) e.remove()
  for (const e of ligne.parentElement.querySelectorAll('.la')) e.classList.remove('la')
  if (!w || (ouvert && ouvert.classList.contains('ecran'))) return
  const e = el(ECRAN); ligne.classList.add('la'); ligne.after(e); peindreEcran(e, choseDe(w, ligne.dataset.geste), enRoute(w)); e.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}
// ce qui se passe à l'instant, en une ligne, avec le temps écoulé
function ligneAction(t) {
  if (F.statut) return [F.statut, 0]
  const s = seg(t), g = dernierGeste(s), w = [...t.travaux].reverse().find(w => !w.fin && !w.derriere && !w.sous && w.genre !== 'pensee')
  if (w) return [g && w.genre === 'ecran' ? g : dire(w), w.depuis || w.debut]
  if (F.pense) return ['Je réfléchis', F.pense]
  return [g || (s && enClair(s.actions[s.actions.length - 1])) || '', 0]
}
// ce que l'écran montre : ce que tu as choisi, sinon le direct
const choses = t => [...t.travaux.filter(w => w.genre !== 'ecran'), ...t.captures, ...t.films].sort((a, b) => a.rang - b.rang)
function laChose(t) {
  if (vueChoisie && (t.captures.includes(vueChoisie) || t.travaux.includes(vueChoisie) || t.films.includes(vueChoisie))) return vueChoisie
  // un essai en cours passe en direct ; la réponse arrivée, c'est son film qu'on veut voir
  const film = enDirect(t) || (t.etat !== 'cours' && filmsVus(t).pop()); if (film) return film
  if (F.vu && F.vuDe === t) return F.vu
  const l = choses(t).filter(x => x.genre !== 'film'); return l[l.length - 1] || null
}
// chaque chose reste au moins 0,6 s à l'écran ; si tout va vite on saute à la dernière, le travail n'attend jamais
function montrer(chose, t) {
  const W = F, image = !!(chose.src && W.vu && W.vu.src), attente = image || !W.vu || W.vuDe !== t ? 0 : 620 - (Date.now() - W.vuA)
  W.aVoir = [chose, t]
  const poserVue = () => { clearTimeout(W.minuteurVue); W.minuteurVue = 0; if (W.vu !== W.aVoir[0]) { [W.vu, W.vuDe] = W.aVoir; W.vuA = Date.now() } }
  if (attente <= 0) poserVue(); else if (!W.minuteurVue) W.minuteurVue = setTimeout(() => { poserVue(); avec(W, dessiner) }, attente)
}
function dessinerTour(t) {
  if (!t.el) construire(t)
  const x = t.x, cours = t.etat === 'cours', dernier = t === courant()
  t.el.classList.toggle('cours', cours); t.el.classList.toggle('dernier', dernier)
  poser(x.moi, (t.mobile ? '<small>Depuis ton téléphone</small>' : '') + joints(t.joints) + [t.q, ...t.ajouts].map((q, i) => `<p class="mots${i ? '' : ' long'}">${typo(echapper(q))}</p>`).join('')); garnir(x.moi)
  if (selectionDans(x.texte)) { t.apres = true; return }
  const s = seg(t), q = question(t)
  const dire = q ? q.reste : t.etat === 'erreur' && s && s.actions.length ? '' : reponse(t)
  // une action sans phrase ne laisse jamais la bulle vide
  poser(x.texte, dire ? rendu(dire) : cours ? `<p class="phare">${s && s.actions.length ? 'Je m’en occupe.' : 'Je regarde ça.'}</p>` : '')
  x.texte.parentElement.hidden = !dire && !cours
  // petit mode et côte à côte : l'écran et où il en est, dans la bulle ; ce que l'écran nomme déjà ne se répète pas au-dessus
  const la = cours && !(plein() && !enCotes()) ? laChose(t) : null, liste = cours ? filEtapes(t, { court: true }) : ''
  const [a, depuis] = cours && !(la && !la.src && la.genre !== 'film' && !F.statut && !F.pense) ? ligneAction(t) : ['', 0]
  poser(x.action, a ? `<span>${typo(echapper(enBref(a, 110)))}</span>${depuis ? chrono(depuis, 3) : ''}` : ''); x.action.hidden = !a
  // ce qui continue derrière : une commande longue ne bloque plus personne
  const fond = dernier ? F.derriere : []
  poser(x.derriere, fond.length ? `${SOLEIL}<span>${typo(echapper(fond.length > 1 ? `${fond.length} commandes tournent` : enBref(fond[0].t || 'Une commande', 70)))}${cours ? ' en fond' : fond.length > 1 ? ' encore. Je reprends dès qu’elles finissent.' : ' : ça tourne encore. Je reprends dès que c’est fini.'}</span>${chrono(fond[0].depuis, 3)}${cours ? '' : '<button type="button" class="lien" data-stop>Arrêter</button>'}` : ''); x.derriere.hidden = !fond.length
  x.suite.hidden = !(la || liste); x.ecran.hidden = !la; peindreEcran(x.ecran, la, true); poser(x.schema, liste)
  x.suite.classList.toggle('sans-ecran', !la); x.suite.classList.toggle('sans-liste', !liste); x.suite.classList.toggle('large', !!la && la.genre === 'film')
  dessinerFilms(t, x.films)
  poser(x.attend, t.etat === 'erreur' ? `<div class="rate-bloc" title="${echapper(t.erreur[2] || '')}"><p>${echapper(t.erreur[0])}</p><span>${echapper(t.erreur[1])}</span>${t.erreur[3] ? `<button type="button" class="noir" data-compte>Changer de compte</button>` : ''}<button type="button" class="contour" data-refaire>Réessayer</button></div>`
    : q ? `<p>${q.avant ? enLigne(q.avant) + ' ' : ''}<b>${enLigne(q.q)}</b></p>${q.simple ? '<div class="choix"><button type="button" class="noir" data-dire="Oui, vas-y">Oui, vas-y</button><button type="button" class="contour" data-dire="Non">Non</button></div>' : ''}` : '')
  x.attend.hidden = !x.attend._h
  x.attend.classList.toggle('seul', x.texte.parentElement.hidden)
  poser(x.fichiers, cartes(t.fichiers))
  x.fichiers.hidden = cours || !t.fichiers.length
  const b = cours ? '' : bilan(t)
  const modele = ['haiku', 'sonnet', 'opus'].includes(t.modele) ? t.modele[0].toUpperCase() + t.modele.slice(1) : ''
  poser(x.fin, cours ? '' : (t.etat === 'arrete' ? `<span class="lien">${t.echap ? 'Annulé avec Échap' : 'Arrêté'}</span>` : '') + (b ? `<button type="button" class="lien" data-etapes>Voir les étapes</button>${t.duree ? `<span class="temps">${duree(t.duree)}</span>` : ''}` : '') + (dire && t.etat !== 'erreur' ? '<button type="button" class="lien" data-copier>Copier</button>' : '')
    + (t.projet ? '<span class="modele" title="Claude a rangé cette conversation dans ce projet">Projet ' + echapper(t.projet) + '</span>' : '')
    + (modele && dire && t.etat !== 'erreur' ? '<span class="modele" title="Modèle demandé par Hey Claude">' + modele + '</span>' : ''))
  x.fin.hidden = !x.fin._h
}
// la réponse est là : le film de l'essai, dans la bulle
function dessinerFilms(t, boite) {
  const l = t.etat === 'cours' ? [] : filmsVus(t), direct = t.etat === 'cours' ? null : enDirect(t)
  const la = direct || (l.includes(t.filmVu) ? t.filmVu : l[l.length - 1]) || null
  if (!boite.children.length) boite.append(el('<div></div>'), el('<div class="bobine"></div>'))
  const [ecran, bobine] = boite.children, cle = l.map(f => f.id).join() + '/' + (la && la.id)
  boite.hidden = !la; if (la) boite.style.setProperty('--cadre', formeDe(la)); poserFilm(ecran, la); bobine.hidden = l.length < 2
  if (bobine._cle !== cle) { bobine._cle = cle; bobine.replaceChildren(...(l.length > 1 ? vignettes(l, la, f => { t.filmVu = f; f.neuf = true; dessinerTour(t) }) : [])) }
}
document.addEventListener('selectionchange', () => { for (const W of fenetres) for (const t of W.tours) if (t.apres && !selectionDans(t.x.texte)) { t.apres = false; avec(W, () => dessinerTour(t)) } })

// ───────────────── plein écran, à droite : le direct, où il en est, tout ce qu'il a fait ─────────────────
const dessinerSuivi = () => { avec(active, suivi); dessinerFenetres() }
const voirDirect = () => { $('#direct').hidden = !(choisi || (corps.classList.contains('occupe') && !enBas())) || corps.classList.contains('petit') || enCotes() }
function suivi() {
  // on garde à l'écran le dernier suivi utile : la droite ne clignote pas entre deux demandes
  const a = x => x.captures.length || x.films.length || x.travaux.length || x.plan.length || x.fichiers.length || x.segs.some(s => s.actions.length)
  const utiles = tours.filter(a), t = choisi || utiles[utiles.length - 1], cotes = enCotes()
  const ici = courant(), pas = ici && ici.etat === 'cours' && seg(ici)
  $('#discret p').textContent = pas && ici.q || 'Je m’en occupe'   // la demande ; le geste en cours, c'est Mini qui le dit
  corps.classList.toggle('accueil', !tours.length && !cotes)
  corps.classList.toggle('suivi', !!t && !cotes)
  corps.classList.toggle('soleil-droite', !!t && t.etat === 'cours' && plein() && !cotes)
  voirDirect()
  if (!t || cotes || !plein()) return
  peindreChemin(t)
  const vus = choses(t).length ? t : [...tours.slice(0, tours.indexOf(t))].reverse().find(x => choses(x).length) || t
  const cours = t.etat === 'cours'; let c = laChose(vus)
  // fini, et rien à voir en image : la dernière scène dit ce qui a été fait
  if (c && !cours && !vueChoisie && !coulisses && !c.src && c.genre !== 'film' && vus.etat !== 'cours' && !enRoute(c)) c = vus.scenefin || (vus.scenefin = { genre: 'fin', t: vus, fin: 1, entree: {}, images: [] })
  const film = c && c.genre === 'film', vif = c && !film && ((cours && !vueChoisie && vus === t) || (!c.src && enRoute(c)))
  $('#vue').hidden = !c; peindreEcran($('#vue .ecran'), c, vif)
  $('#vue figcaption').hidden = film
  const bouton = $('#vue [data-action=coulisses]'); bouton.hidden = !c || !!c.src; bouton.textContent = coulisses ? 'Revenir à la vue simple' : 'Voir les coulisses'
  if (c) $('#vue figcaption span').textContent = vus !== t ? 'À la demande d’avant' : cours && !vueChoisie ? (c.src ? 'Ce que Claude voit' : 'Ce que Claude fait') : cours ? 'Un peu plus tôt' : c.src ? 'Ce que Claude a vu' : 'Ce que Claude a fait'
  // Mini a pris plusieurs images pendant un même travail : on peut toutes les revoir
  const images = film && c.fin ? filmsVus(vus) : c && c.src && (!cours || vueChoisie) ? (c.w ? c.w.images : vus.captures) : []
  $('#bobine').hidden = images.length < 2
  const cle = vus.id + '/' + images.length + '/' + images.indexOf(c)
  if ($('#bobine')._cle !== cle) {
    $('#bobine')._cle = cle; $('#bobine').textContent = ''
    if (film) $('#bobine').append(...vignettes(images, c, v => { vueChoisie = v; v.neuf = true; dessinerSuivi() }))
    else for (const v of images) {
      const b = el('<button type="button" aria-label="Voir cette image"><img alt=""></button>'); b.firstChild.src = v.src; b.classList.toggle('la', v === c)
      b.onclick = () => { vueChoisie = v; dessinerSuivi() }
      $('#bobine').append(b)
    }
    const la = $('#bobine .la'); if (la) la.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  const h = filEtapes(t, { tout: !cours, soleil: cours }), l = (coulisses ? journal : histoire)(t, vus === t ? c : null), boite = $('#avance .journal'), bas = boite.scrollHeight - boite.scrollTop - boite.clientHeight < 50
  $('#avance').hidden = !h && !l; $('#avance').classList.toggle('sans-schema', !h); $('#avance').classList.toggle('sans-journal', !l)
  $('#avance h2').textContent = cours ? reste(t) : bilan(t)
  poser($('#avance .corps'), h + (!cours && t.pensee.trim() && !t.travaux.some(w => w.genre === 'pensee') ? `<details><summary class="lien">Voir son raisonnement</summary><div class="pensee">${echapper(t.pensee.trim())}</div></details>` : ''))
  $('#avance .titre-journal span').textContent = cours ? 'Depuis le début' : 'Ce que j’ai fait'
  $('#avance [data-action=direct]').hidden = !vueChoisie || !cours
  boite._t = t; poser(boite, l); if (bas && !vueChoisie) boite.scrollTop = boite.scrollHeight
  $('#faits').hidden = cours || !t.fichiers.length
  poser($('#faits .fichiers'), cartes(t.fichiers))
}
// toute la demande d'un coup d'œil, au-dessus de la scène du moment
function peindreChemin(t) {
  const v = voyage(t), b = $('#chemin'); b.hidden = !v || v.st.filter(h => h.etat).length < 2; if (b.hidden) return
  b._v = v; b._t = t; CINE.montrer(b.firstElementChild, v, t.etat === 'cours')
  const n = tours.indexOf(t); poser(b.querySelector('figcaption b'), typo(echapper(t.projet || F.projet || 'Toute la demande'))); poser(b.querySelector('figcaption span'), (n ? `Demande ${n + 1} de la conversation, ` : '') + echapper(n ? v.fait.toLowerCase() : v.fait))
}
$('#chemin').addEventListener('click', e => { const x = e.target.closest('[data-halte]'), b = e.currentTarget, h = x && b._v.st[x.dataset.halte]; if (!h || !h.voir) return; vueChoisie = vueChoisie === h.voir ? null : h.voir; if (b._t !== courant()) choisi = b._t; dessinerSuivi() })
$('#avance .journal').addEventListener('click', e => {
  const b = e.target.closest('[data-travail]'), t = e.currentTarget._t; if (!b || !t) return
  const w = [...t.travaux, ...t.films].find(x => x.rang === Number(b.dataset.travail)); if (!w) return
  const c = choseDe(w, b.dataset.geste), direct = t.etat === 'cours' && c === F.vu
  vueChoisie = direct || (vueChoisie === c && t.etat === 'cours') ? null : c; dessinerSuivi()
})

// ───────────────── un seul dessin par image, défilement qui suit ─────────────────
let prevu = 0
function dessiner() {
  F.sale = true
  if (!prevu) prevu = requestAnimationFrame(() => {
    prevu = 0
    for (const W of fenetres) if (W.sale) avec(W, () => { W.sale = false; const bas = enBas(), t = courant(); if (t) dessinerTour(t); if (bas) suivreBas(true) })
    dessinerSuivi(); battre()
  })
}
const enBas = () => filEl.scrollHeight - filEl.scrollTop - filEl.clientHeight < 90
function suivreBas(force) { if (force || enBas()) filEl.scrollTop = filEl.scrollHeight }
function revenirDirect() { choisi = null; vueChoisie = null; dessinerSuivi(); suivreBas(true) }
$('#direct').onclick = revenirDirect
function viderFil() { F.suivant = null; F.profilTravail = null; tours = []; choisi = vueChoisie = null; F.vu = F.vuDe = null; F.derriere = []; F.statut = ''; F.pense = 0; filEl.textContent = ''; dessinerSuivi() }
function redessinerTout() { for (const W of fenetres) avec(W, () => tours.forEach(dessinerTour)); dessinerSuivi(); for (const W of fenetres) avec(W, () => suivreBas(true)); battre() }

document.addEventListener('click', e => {
  const c = s => e.target.closest && e.target.closest(s)
  const f = c('[data-fichier]'), a = c('a[data-lien]'), i = c('[data-capture]')
  if (f) B.montrerFichier(f.dataset.fichier)
  else if (a) { e.preventDefault(); B.ouvrirLien(a.getAttribute('href')) } else if (i && i.dataset.capture) B.ouvrirCapture(i.dataset.capture)
})

// ───────────────── le soleil : il va là où est la main ─────────────────
const soleil = { place: null, x: 0, y: 0, s: 0, de: null, t0: 0 }
function placeCourante() {
  const voir = p => p && p.offsetParent && p.offsetWidth > 4
  const parole = corps.classList.contains('parole'), voix = corps.classList.contains('voix')
  if (corps.classList.contains('discret')) return $('#place-discret')
  if (voix && (parole || !corps.classList.contains('occupe'))) return $('#place-ecoute')
  if (corps.classList.contains('occupe') && !corps.classList.contains('vue-ouverte')) {
    const c = courant(), p = corps.classList.contains('soleil-droite') ? $('#avance .place') : c && c.el && c.el.querySelector('.ici .place')
    if (voir(p)) return p
    if (soleil.place && soleil.place.isConnected && voir(soleil.place)) return soleil.place
  }
  return voix ? $('#place-ecoute') : $('#place-barre')
}
window.placerSoleil = now => {
  const p = placeCourante(); if (!p) return
  const r = p.getBoundingClientRect(), o = $('#orbe')
  const cible = { x: r.left + r.width / 2, y: r.top + r.height / 2, s: Math.max(r.width, p.id === 'place-barre' ? 42 : r.width) / 100 }
  if (p !== soleil.place) {
    // une étape qui avance recrée son repère : même endroit logique, même glissade
    soleil.de = soleil.place ? { x: soleil.x, y: soleil.y, s: soleil.s } : null; soleil.t0 = now; soleil.place = p
  }
  let k = soleil.de ? Math.min(1, (now - soleil.t0) / 560) : 1
  k = 1 - (1 - k) ** 4
  if (k >= 1) soleil.de = null
  const m = (a, b) => soleil.de ? a + (b - a) * k : b, d = soleil.de || cible
  soleil.x = m(d.x, cible.x); soleil.y = m(d.y, cible.y); soleil.s = m(d.s, cible.s)
  o.style.transform = `translate(${soleil.x - 50}px, ${soleil.y - 50}px) scale(${soleil.s})`
  const zone = p.closest('.fil, #suivi')
  if (zone) { const z = zone.getBoundingClientRect(); o.classList.toggle('loin', cible.y < z.top + 8 || cible.y > z.bottom - 4) } else o.classList.remove('loin')
}
