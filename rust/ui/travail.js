// Le direct : chaque commande, chaque fichier, chaque page que Claude touche, montré pendant que ça se passe.
// Un « travail » = un outil de Claude. L'écran en montre un en grand, le journal les garde tous.

const GENRES = { Bash: 'commande', PowerShell: 'commande', Write: 'ecrit', Edit: 'modif', MultiEdit: 'modif', NotebookEdit: 'modif', Read: 'lit', Grep: 'cherche', Glob: 'cherche', WebSearch: 'web', WebFetch: 'page', Agent: 'assistant', Task: 'assistant' }
const MUETS = /^(?:ToolSearch|TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet)$/
const SIGNES = { commande: '›', ecrit: '+', modif: '±', lit: '≡', cherche: '?', web: '@', page: '@', assistant: '&', pensee: '…', autre: '·', film: '●' }
const genreDe = nom => GENRES[nom] || (/^mcp__pilote__/.test(nom) ? 'ecran' : 'autre')
const nomFichier = p => String(p || '').split(/[\\/]/).filter(Boolean).pop() || ''
const extension = p => (nomFichier(p).match(/\.(\w+)$/) || ['', ''])[1].toLowerCase()
const site = u => String(u || '').replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0]
const enBref = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t }
// un motif de recherche se lit sans ses barres obliques
const motif = p => String(p || '').replace(/\\[bB]/g, '').replace(/\\(?=[^\w\s])/g, '')
let ordre = 0                                                             // chaque chose montrable porte son rang

// ───────── ce que Claude demande arrive par petits bouts : on lit un JSON pas encore fini ─────────
function partiel(s) {
  if (!s) return {}
  try { return JSON.parse(s) } catch { /* pas fini */ }
  const pile = []; let dans = false, ech = false
  for (const c of s) {
    if (dans) { if (ech) ech = false; else if (c === '\\') ech = true; else if (c === '"') dans = false } else if (c === '"') dans = true
    else if (c === '{') pile.push('}'); else if (c === '[') pile.push(']'); else if (c === '}' || c === ']') pile.pop()
  }
  const fin = pile.reverse().join('')
  if (dans) s = (ech ? s.slice(0, -1) : s).replace(/\\u[0-9a-fA-F]{0,3}$/, '') + '"'
  for (const x of [s, s + ':null', s.replace(/:\s*$/, ':null'), s.replace(/,\s*$/, ''), s.replace(/,?\s*"[^"]*"\s*:?\s*$/, '')]) try { return JSON.parse(x + fin) } catch { /* essai suivant */ }
  return null
}
// un nom de fichier ou un titre à moitié écrit ne s'affiche pas
const entier = (brut, cle) => new RegExp(`"${cle}"\\s*:\\s*"(?:\\\\.|[^"\\\\])*"`).test(brut)
function lireEntree(w) {
  if (w.pret || w.lu === w.brut.length) return
  w.lu = w.brut.length
  const e = partiel(w.brut); if (!e) return
  for (const c of ['file_path', 'description', 'pattern', 'query', 'url']) if (e[c] && !entier(w.brut, c)) delete e[c]
  w.entree = e
}

// ───────── les travaux d'une demande ─────────
function travail(t, id, nom) {
  let w = t.travaux.find(x => x.id === id)
  if (!w) { w = { id, nom: nom || '', genre: genreDe(nom || ''), rang: ++ordre, debut: Date.now(), etape: t.plan.length ? iciPlan(t) : -1, depuis: 0, fin: 0, brut: '', entree: {}, titre: '', sortie: '', images: [] }; t.travaux.push(w) }
  return w
}
const enRoute = w => !w.fin && (w.pret || w.derriere)
function titreDe(w) {
  const e = w.entree || {}, f = nomFichier(e.file_path || e.notebook_path)
  switch (w.genre) {
    case 'commande': return e.description || w.titre || (w.pret ? 'Lance une commande' : 'Prépare une commande')
    case 'ecrit': return f ? `Écrit ${f}` : 'Écrit un fichier'
    case 'modif': return f ? `Modifie ${f}` : 'Prépare une retouche'
    case 'lit': return f ? `Lit ${f}` : 'Lit un fichier'
    case 'cherche': return e.pattern ? `Cherche « ${enBref(motif(e.pattern), 44)} »` : 'Cherche dans les fichiers'
    case 'web': return e.query ? `Cherche « ${enBref(e.query, 60)} »` : 'Cherche sur internet'
    case 'page': return e.url ? `Lit ${site(e.url)}` : 'Lit une page internet'
    case 'assistant': return e.description ? `Un assistant : ${e.description}` : 'Confie le travail à un assistant'
    case 'pensee': return 'Réfléchit'
    case 'film': return w.fin ? `Vidéo de l’essai : ${w.titre}` : `Essai en direct : ${w.titre}`
    case 'ecran': return (!w.fin && w.gestes && w.gestes.length && w.gestes[w.gestes.length - 1].t) || w.titre || 'Regarde l’écran'
  }
  return /TaskOutput|BashOutput/.test(w.nom) ? 'Attend la fin d’une commande' : w.titre || 'Se sert d’un outil'
}
// dans l'écran, ce qui est cherché s'affiche déjà en grand dessous
const enTete = w => w.genre === 'web' ? 'Cherche sur internet' : w.genre === 'cherche' ? 'Cherche dans les fichiers' : titreDe(w)
// combien de lignes ajoutées et enlevées
function compte(w) {
  if (w.genre === 'ecrit') { const n = String(w.entree.content || '').split('\n').length; return w.entree.content ? { plus: n, moins: 0 } : null }
  if (w.genre !== 'modif') return null
  if (w.patch) { const l = w.patch.flatMap(h => h.l || []); return { plus: l.filter(x => x[0] === '+').length, moins: l.filter(x => x[0] === '-').length } }
  const r = retouches(w); return r.length ? { plus: r.reduce((a, x) => a + (x.new_string ? x.new_string.split('\n').length : 0), 0), moins: r.reduce((a, x) => a + (x.old_string ? x.old_string.split('\n').length : 0), 0) } : null
}
const retouches = w => (Array.isArray(w.entree.edits) ? w.entree.edits : [w.entree]).filter(x => x && (x.old_string || x.new_string))

// ───────── couleurs du code : chaînes en cyan, mots du langage en soleil, nombres en rose ─────────
const MOTS_CODE = 'async|await|break|case|catch|class|const|continue|def|default|do|elif|else|enum|except|export|extends|false|False|finally|fn|for|foreach|from|function|if|impl|import|in|interface|let|local|loop|match|mod|mut|new|None|not|null|and|or|param|pass|pub|private|public|raise|return|self|static|struct|super|switch|then|this|throw|true|True|try|type|undefined|use|using|var|void|where|while|with|yield'
const REGLES = {}
function regleDe(ext) {
  if (ext in REGLES) return REGLES[ext]
  const prose = /^(?:|md|txt|log|csv)$/.test(ext), balises = /^(?:html?|xml|svg|vue)$/.test(ext), diese = /^(?:py|sh|ps1|ya?ml|toml|rb|r|ini|env|cfg)$/.test(ext)
  const com = diese ? '#.*$' : balises ? '<!--.*?(?:-->|$)' : '(?<!:)\\/\\/.*$|\\/\\*.*?(?:\\*\\/|$)'
  const txt = '"(?:\\\\.|[^"\\\\])*"' + (balises || ext === 'json' ? '' : "|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\.|[^`\\\\])*`")
  return REGLES[ext] = prose ? null : new RegExp(`(${com})|(${txt})|(${balises ? '<\\/?[\\w-]+|\\/?>' : `(?<![\\w.$-])(?:${MOTS_CODE})(?![\\w-])`})|(?<![\\w#-])(\\d+(?:\\.\\d+)?)(?![\\w-])`, 'g')
}
function peindreAvec(re, l, noms) {
  if (!re || l.length > 600) return echapper(l)
  let s = '', i = 0; re.lastIndex = 0
  for (const m of l.matchAll(re)) { const k = m.slice(1).findIndex(x => x !== undefined); s += echapper(l.slice(i, m.index)) + `<span class="${noms[k]}">${echapper(m[0])}</span>`; i = m.index + m[0].length }
  return s + echapper(l.slice(i))
}
const code = (l, ext) => peindreAvec(regleDe(ext), l, ['c-com', 'c-txt', 'c-mot', 'c-nb'])
// une commande : le programme en gras, ses options en cyan
const RE_COMMANDE = /(^\s*#.*$)|("(?:\\.|[^"\\])*"|'[^']*')|((?<=^\s*|[|;&(]\s*|\bdo\s+|\bthen\s+)[\w./:~$\\-]+(?=\s|$|;))|((?<=\s)--?[\w-]+)/gm
const commande = t => { let s = '', i = 0; for (const m of t.matchAll(RE_COMMANDE)) { const k = m.slice(1).findIndex(x => x !== undefined); s += echapper(t.slice(i, m.index)) + `<span class="${['c-com', 'c-txt', 'c-prog', 'c-opt'][k]}">${echapper(m[0])}</span>`; i = m.index + m[0].length } return s + echapper(t.slice(i)) }

// ───────── ce qu'on voit d'un travail ─────────
const ligne = (n, h, c = '') => `<div class="l${c}"><i>${n || ''}</i><span>${h || ' '}</span></div>`
const CURSEUR = '<u class="curseur"></u>'
function lignes(texte, ext, { vif, de = 1, c = '', numeros = true } = {}) {
  const l = String(texte || '').replace(/\r/g, '').split('\n'), saute = vif ? Math.max(0, l.length - 70) : 0
  return l.slice(saute, saute + 500).map((x, i) => ligne(numeros ? de + saute + i : '', code(x, ext) + (vif && saute + i === l.length - 1 ? CURSEUR : ''), c)).join('')
}
const MAL = /\b(?:error|erreur|failed|échec|échoué|exception|traceback|fatal|panicked)\b|✘|✗/i, PAS_MAL = /\b(?:0|no|aucune?|sans) (?:errors?|erreurs?|failed|échecs?)\b/i
// la sortie d'une commande : sans codes de couleur, une barre de progression ne garde que son dernier état
function sortieDe(t, vif) {
  const l = String(t || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '').replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/g, '').replace(/\r\n/g, '\n').split('\n').map(x => x.replace(/\r+$/, '').split('\r').pop())
  while (l.length && !l[l.length - 1].trim()) l.pop()
  while (l.length && !l[0].trim()) l.shift()
  return l.slice(vif ? -120 : 0).map(x => MAL.test(x) && !PAS_MAL.test(x) ? `<b class="mal">${echapper(x)}</b>` : echapper(x)).join('\n')
}
function corpsDe(w, vif) {
  const e = w.entree || {}, ext = extension(e.file_path), ecrit = vif && !w.pret, attend = vif && w.pret && !w.sortie && !w.fin ? CURSEUR : ''
  const ou = p => { const n = nomFichier(p), d = String(p || '').slice(0, -n.length); return p ? `<p class="ou"><span>${echapper(d)}</span><b>${echapper(n)}</b></p>` : '' }
  switch (w.genre) {
    case 'commande': return { haut: e.command ? `<p class="cmd"><i>›</i><span>${commande(e.command)}${ecrit ? CURSEUR : ''}</span></p>` : '', flot: w.sortie ? `<pre class="${w.erreur ? 'rate' : ''}">${sortieDe(w.sortie, vif)}</pre>` : w.fin && !w.erreur ? '<p class="calme">C’est fait. Cette commande n’a rien écrit.</p>' : attend, suit: true }
    case 'ecrit': return { haut: ou(e.file_path), flot: e.content ? lignes(e.content, ext, { vif: ecrit }) : '', suit: true }
    case 'modif': return { haut: ou(e.file_path), flot: w.patch ? w.patch.map(h => { let n = h.n || 1; return (h.l || []).map(x => { const ote = x[0] === '-', mis = x[0] === '+'; const s = ligne(ote ? '' : n, code(x.slice(1), ext), ote ? ' ote' : mis ? ' mis' : ''); if (!ote) n++; return s }).join('') }).join('<hr>')
      : retouches(w).map(x => (x.old_string ? lignes(x.old_string, ext, { c: ' ote', numeros: false }) : '') + (x.new_string ? lignes(x.new_string, ext, { vif: ecrit, c: ' mis', numeros: false }) : '')).join('<hr>'), suit: ecrit }
    case 'lit': {
      const l = String(w.sortie || '').replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/g, '').split('\n').slice(0, 400)
      return { haut: ou(e.file_path), flot: w.sortie ? l.map(x => { const m = x.match(/^\s*(\d+)(?:→|\t)(.*)$/); return m ? ligne(m[1], code(m[2], ext)) : x.trim() ? ligne('', echapper(x)) : '' }).join('') : '', derive: true }
    }
    case 'cherche': {
      let re = null; try { re = w.nom === 'Grep' && e.pattern ? new RegExp(e.pattern, 'gi') : null } catch { /* motif d'un autre langage */ }
      const marque = x => { if (!re || x.length > 400) return echapper(x); let s = '', i = 0; for (const m of x.matchAll(re)) { if (!m[0]) break; s += echapper(x.slice(i, m.index)) + `<mark>${echapper(m[0])}</mark>`; i = m.index + m[0].length } return s + echapper(x.slice(i)) }
      const l = String(w.sortie || '').split('\n').filter(x => x.trim()).slice(0, 200)
      return { haut: `<p class="cmd"><i>?</i><span><span class="c-txt">${echapper(motif(e.pattern))}</span>${e.path || e.glob ? ` <span class="c-com">${echapper(enBref(e.glob || nomFichier(e.path), 60))}</span>` : ''}</span></p>`, flot: l.map(x => { const m = x.match(/^((?:[A-Za-z]:)?[^:]*[\\/.][^:]*?)(?:[:-](\d+)[:-](.*))?$/); return m ? `<div class="l trouve"><span><b>${echapper(nomFichier(m[1]))}</b>${m[2] ? `<i>${m[2]}</i>${marque(m[3].trim())}` : `<em>${echapper(m[1].slice(0, -nomFichier(m[1]).length))}</em>`}</span></div>` : ligne('', marque(x)) }).join('') || attend }
    }
    case 'web': {
      const l = [...String(w.sortie || '').matchAll(/\{"title":"((?:\\.|[^"\\])*)","url":"((?:\\.|[^"\\])*)"/g)].slice(0, 12).map(m => { try { return [JSON.parse(`"${m[1]}"`), m[2]] } catch { return [m[1], m[2]] } })
      return { haut: e.query ? `<p class="recherche mots">${echapper(e.query)}${ecrit ? CURSEUR : ''}</p>` : '', flot: l.map(([t, u]) => `<a class="resultat" data-lien href="${echapper(u)}"><b>${echapper(t)}</b><span>${echapper(site(u))}</span></a>`).join('') || (w.sortie ? `<div class="texte">${rendu(w.sortie, false)}</div>` : attend && `<p class="calme">Les résultats arrivent ${attend}</p>`) }
    }
    case 'page': return { haut: e.url ? `<p class="ou"><span>${echapper(e.url)}</span></p>` : '', flot: w.sortie ? `<div class="texte">${rendu(w.sortie, false)}</div>` : e.prompt ? `<p class="calme">${echapper(e.prompt)}</p>` : '' }
    case 'assistant': return { haut: '', flot: `<div class="texte">${w.sortie ? rendu(w.sortie, false) : echapper(e.prompt || '').replace(/\n/g, '<br>')}</div>`, suit: ecrit }
    case 'pensee': return { haut: '', flot: `<p class="reflexion">${echapper(w.sortie.trim())}${vif ? CURSEUR : ''}</p>`, suit: true }
  }
  const l = Object.entries(e).filter(([, v]) => v !== null && v !== '').slice(0, 12)
  return { haut: '', flot: (l.length ? `<dl>${l.map(([c, v]) => `<dt>${echapper(c)}</dt><dd>${echapper(enBref(typeof v === 'string' ? v : JSON.stringify(v), 400))}</dd>`).join('')}</dl>` : '') + (w.sortie ? `<pre>${sortieDe(w.sortie)}</pre>` : '') }
}

// ───────── l'écran : une image, ou un travail ─────────
const ECRAN = '<div class="ecran"><img alt="Ce que Claude regarde" hidden><div class="panneau" hidden><header><b></b><span></span></header><div class="haut-p"></div><div class="flot"></div></div><div class="cine" hidden></div>' + SCENE + '</div>'
const chrono = (t, mini = 0) => `<time data-depuis="${t}"${mini ? ` data-mini="${mini}"` : ''}></time>`
const TAILLES = new ResizeObserver(l => { for (const { target: f } of l) { if (f._bas) f.scrollTop = f.scrollHeight; f.classList.toggle('monte', f.scrollTop > 4) } })
function peindreEcran(boite, chose, vif) {
  const [img, p, cine, scene] = boite.children, image = chose && chose.src, film = chose && chose.genre === 'film' ? chose : null
  const change = boite._chose !== chose, conte = !!chose && !image && !film && !coulisses && !boite.closest('.detail')
  boite._chose = chose; img.hidden = !image; p.hidden = !chose || !!image || !!film || conte; scene.hidden = !conte; boite.classList.toggle('en-scene', conte); cine.hidden = !film; boite.classList.toggle('vif', !!vif && !!chose && !image && !chose.fin); boite.classList.toggle('texte-vu', !!chose && !image && !film && !conte); boite.classList.toggle('en-film', !!film)
  poserFilm(cine, film)
  if (!chose || film) return
  if (image) { if (img._src !== image) { img._src = image; img.src = image } img.dataset.capture = chose.fichier || ''; return }
  if (chose.brut !== undefined) lireEntree(chose)
  const loin = conte && vif && !boite.closest('#vue') && F.vuDe && F.vuDe.etat === 'cours' && vueDEnsemble(F.vuDe)
  if (loin) { CINE.montrer(scene, loin, true); return }
  if (conte) { const fini = !!chose.fin && !chose.derriere; CINE.montrer(scene, { ...recit(chose), fini, depuis: !fini && vif && chose.pret ? chose.depuis || chose.debut : 0 }, !!vif); return }
  const [tete, haut, flot] = p.children, c = corpsDe(chose, vif && !chose.fin), n = compte(chose)
  poser(tete.children[0], typo(echapper(enTete(chose))))
  poser(tete.children[1], (n ? `<em class="plus">+${n.plus}</em>${n.moins ? `<em class="moins">−${n.moins}</em>` : ''}` : '') + (chose.erreur ? '<em class="mal">n’a pas marché</em>' : chose.fin ? (chose.fin - chose.debut > 1500 ? `<time>${duree((chose.fin - chose.debut) / 1000)}</time>` : '') : vif || chose.derriere ? chrono(chose.depuis || chose.debut, 1) : ''))
  poser(haut, c.haut); haut.hidden = !c.haut
  const colle = change || flot.scrollHeight - flot.scrollTop - flot.clientHeight < 60, avant = flot._h
  if (!flot._suivi) { flot._suivi = true; TAILLES.observe(flot) } flot._bas = !!(c.suit && vif && colle)
  if (!selectionDans(flot)) poser(flot, c.flot)
  if (change) flot.scrollTop = 0
  if (!boite.classList.contains('grand') && flot.scrollHeight > flot.clientHeight + 6 && boite.offsetParent) agrandirEcran(boite)
  if (c.suit && vif && colle && avant !== flot._h) flot.scrollTop = flot.scrollHeight
  flot._derive = c.derive && vif                                          // un fichier lu défile doucement, comme sous ses yeux
  flot.classList.toggle('monte', flot.scrollTop > 4)
  if (change && corps.classList.contains('ouvert')) p.animate([{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
}
// il ne grandit qu'une fois par demande : la page ne monte pas à chaque ligne
function agrandirEcran(boite) {
  const de = boite.offsetHeight, fil = boite.closest('.fil'), bas = fil && fil.scrollHeight - fil.scrollTop - fil.clientHeight < 90
  boite.classList.add('grand'); const a = boite.offsetHeight
  const suit = () => { if (bas) fil.scrollTop = fil.scrollHeight }; suit()
  if (a > de && !boite.closest('.detail')) boite.animate([{ height: de + 'px' }, { height: a + 'px' }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' }).onfinish = suit
}
// appelé à chaque image de l'animation du soleil
window.derouler = dt => { for (const f of document.querySelectorAll('.vif .flot')) if (f._derive) { f._y = (Math.abs((f._y ?? 0) - f.scrollTop) > 2 ? f.scrollTop : f._y) + dt * 26; f.scrollTop = f._y; f.classList.toggle('monte', f.scrollTop > 4) } }

// ───────── le journal : tout ce qu'il a fait, une ligne chacun ─────────
const faits = t => t.travaux.filter(w => w.genre !== 'ecran' || w.images.length || !w.fin)
function journal(t, la) {
  return [...faits(t), ...t.films].sort((a, b) => a.rang - b.rang).map(w => {
    const n = compte(w), i = w.affiche ? { src: w.affiche } : w.images[w.images.length - 1], vit = enRoute(w) && (t.etat === 'cours' || w.derriere)
    return `<button type="button" class="ligne${vit ? ' vit' : ''}${w.erreur ? ' rate' : ''}${w.sous ? ' sous' : ''}${w === la || (la && w.images.includes(la)) ? ' la' : ''}" data-travail="${w.rang}"><i>${i ? `<img src="${echapper(i.src)}" alt="">` : SIGNES[w.genre] || '·'}</i><span>${typo(echapper(titreDe(w)))}</span><small>${w.duree ? minutes(w.duree) : w.erreur ? '<em class="mal">raté</em>' : vit ? chrono(w.depuis || w.debut, 1) : n ? `<em class="plus">+${n.plus}</em>${n.moins ? `<em class="moins">−${n.moins}</em>` : ''}` : w.fin - w.debut > 1500 ? duree((w.fin - w.debut) / 1000) : ''}</small></button>` + (w.genre === 'film' ? [] : w.gestes || []).map((g, i) => `<button type="button" class="ligne geste" data-travail="${w.rang}" data-geste="${i}"><i></i><span>${typo(echapper(g.t))}</span></button>`).join('')
  }).join('')
}
// un geste de Mini montre l'image prise juste après lui
const choseDe = (w, geste) => { const g = geste !== undefined && w.gestes && w.gestes[geste]; return (g && w.images.find(c => c.rang > g.rang)) || w.images[w.images.length - 1] || w }

// ce qu'on garde d'un travail pour le revoir plus tard
const gardable = v => typeof v === 'string' ? (v.length > 6000 ? v.slice(0, 5000) + '\n…\n' + v.slice(-900) : v) : v
const garder = w => ({ n: w.nom, g: w.genre, t: w.titre, e: Object.fromEntries(Object.entries(w.entree || {}).map(([c, v]) => [c, gardable(v)])), s: gardable(w.sortie), x: w.erreur ? 1 : 0, d: Math.max(0, (w.fin || Date.now()) - w.debut), p: w.patch, i: w.images.slice(-6).map(c => c.fichier), a: w.sous ? 1 : 0, m: w.gestes && w.gestes.map(g => g.t), k: w.etape })
const reprendre = (g, captures) => ({ id: '', nom: g.n || '', genre: g.g || 'autre', rang: ++ordre, debut: 0, etape: g.k ?? -1, fin: g.d || 1, pret: true, brut: '', entree: g.e || {}, titre: g.t || '', sortie: g.s || '', erreur: !!g.x, patch: g.p, sous: !!g.a, gestes: (g.m || []).map(t => ({ t, rang: Infinity })), images: captures.filter(c => (g.i || []).includes(c.fichier)) })
