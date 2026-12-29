// Une page résumée pour un design (v0.11) : son CSS en entier mais tassé, et le sommaire de ce qu'elle affiche
// (balises, classes, textes, avec le numéro de ligne). Fonctions pures, testées par resume.test.ts.

// ───────── le CSS : une règle par ligne, rien n'est retiré sauf les blancs et les images encodées ─────────
type Bloc = { l: number; tete: string; corps: (Bloc | string)[] }
const COMMENTAIRE_MAX = 70
const net = (s: string) => s.replace(/\s+/g, ' ').trim()
const sansDonnees = (s: string) => s.replace(/url\(\s*(["']?)data:[^)]*\)/gi, 'url(data:…)')

function lireCss(t: string, ligne: number, doubleBarre: boolean): Bloc {
  const racine: Bloc = { l: ligne, tete: '', corps: [] }
  const pile = [racine]
  let mot = '', debut = ligne
  const ajouter = (s: string) => { if (!mot.trim() && s.trim()) debut = ligne; mot += s }
  const vider = (fin = '') => { const x = net(mot); if (x) pile.at(-1)!.corps.push(pile.length === 1 ? `${debut} ${x}${fin}` : x + fin); mot = '' }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (c === '/' && t[i + 1] === '*') {
      const f = t.indexOf('*/', i + 2), fin = f < 0 ? t.length : f + 2
      const com = net(t.slice(i + 2, f < 0 ? t.length : f).replace(/[-=─━*~]{3,}/g, ' '))
      if (!mot.trim() && com) pile.at(-1)!.corps.push(`/* ${com.length > COMMENTAIRE_MAX ? com.slice(0, COMMENTAIRE_MAX - 1) + '…' : com} */`)
      ligne += t.slice(i, fin).split('\n').length - 1
      i = fin - 1
    } else if (doubleBarre && c === '/' && t[i + 1] === '/' && t[i - 1] !== ':') {
      const f = t.indexOf('\n', i); i = (f < 0 ? t.length : f) - 1
    } else if (c === '"' || c === "'") {
      let j = i + 1
      while (j < t.length && t[j] !== c) j += t[j] === '\\' ? 2 : 1
      ajouter(t.slice(i, j + 1)); ligne += t.slice(i, j + 1).split('\n').length - 1; i = j
    } else if (c === '(' && /url$/i.test(mot)) { // url(data:…;base64,…) contient des « ; »
      const f = t.indexOf(')', i), fin = f < 0 ? t.length : f + 1
      ajouter(t.slice(i, fin)); ligne += t.slice(i, fin).split('\n').length - 1; i = fin - 1
    } else if (c === '#' && t[i + 1] === '{') { const f = t.indexOf('}', i); ajouter(t.slice(i, f + 1)); i = f < 0 ? t.length : f } // #{…} de Sass
    else if (c === '{') { const b: Bloc = { l: mot.trim() ? debut : ligne, tete: net(mot), corps: [] }; mot = ''; pile.at(-1)!.corps.push(b); pile.push(b) }
    else if (c === '}') { vider(); if (pile.length > 1) pile.pop() }
    else if (c === ';') vider(';')
    else { ajouter(c); if (c === '\n') ligne++ }
  }
  vider()
  return racine
}
function ecrireCss(b: Bloc, marge: string, out: string[]) {
  const dit = (s: string) => out.push(marge + s)
  for (const x of b.corps) {
    if (typeof x === 'string') { dit(x); continue }
    if (x.corps.some(y => typeof y !== 'string' || y.startsWith('/*'))) {
      // @media, @keyframes, règles imbriquées : une ligne par règle
      const simples = x.corps.every(y => typeof y === 'string')
      dit(`${x.l} ${x.tete}{`)
      if (simples) dit(' ' + x.corps.join(' ')); else ecrireCss(x, marge + ' ', out)
      dit('}')
    } else {
      // Read coupe les lignes de plus de 2 000 caractères : une règle immense est écrite sur plusieurs
      let l = `${x.l} ${x.tete}{`
      for (const y of x.corps as string[]) { if (l.length + y.length > 1500) { dit(l); l = ' ' } l += y }
      dit(l.replace(/;$/, '') + '}')
    }
  }
}
// ce qui reste quand on retire blancs, commentaires et numéros : doit être pareil avant et après
export function essence(css: string, numerote = false): string {
  const t = numerote ? css.replace(/^( *)\d+ (?=\S)/gm, '$1') : css
  return sansDonnees(t.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?(?:\*\/|$)/g, (_, c: string | undefined) => c ?? '')).replace(/\s+/g, '').replace(/;+(?=\}|$)/g, '')
}
export function tasserCss(texte: string, premiere = 1, chemin = 'a.css'): string {
  if (/\.(sass|styl)$/i.test(chemin)) return texte.trim() // l'indentation y a un sens
  const barre = /\.(scss|less)$/i.test(chemin)
  const out: string[] = []
  ecrireCss(lireCss(sansDonnees(texte), premiere, barre), '', out)
  const tasse = out.join('\n')
  // au moindre doute, le texte d'origine : jamais une règle perdue
  if (!barre && essence(tasse, true) !== essence(texte)) return sansDonnees(texte).trim()
  return tasse
}

// ───────── ce que la page affiche : l'arbre des balises ─────────
type Noeud = { l: number; nom: string; det: string; txt: string; rep: boolean; enfants: Noeud[] }
const VIDES = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i
const SANS_INTERET = /^(meta|link|base|br|wbr|path|g|defs|circle|rect|line|polyline|polygon|ellipse|use|stop|linearGradient|radialGradient|clipPath|mask|noscript|param)$/ // <Link> de Next n'est pas <link>
const TEXTE_MAX = 90
const LIGNES_MAX = 170 // par fichier
const couper = (s: string, n: number) => { const x = net(s); return x.length > n ? x.slice(0, n - 1) + '…' : x }
const noeud = (l: number, nom: string): Noeud => ({ l, nom, det: '', txt: '', rep: false, enfants: [] })

type Attr = { n: string; v: string; expr: boolean }
function decrire(nom: string, attrs: Attr[]): string {
  const out: string[] = []
  for (const { n, v, expr } of attrs) {
    if (!v && !n.startsWith('data-')) continue
    if (/^(class|className|:class|class:list)$/.test(n)) {
      if (!expr) { const c = net(v); out.unshift(/[:[\]/]/.test(c) || c.split(' ').length > 4 ? ` "${couper(c, 300)}"` : '.' + c.split(' ').join('.')); continue }
      const c: string[] = []
      for (const m of v.matchAll(/([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)(?!\s*\()|"([^"]*)"|'([^']*)'|`([^`$]*)/g)) {
        if (m[1]) c.push(`${m[1]}.${m[2]}`); else { const s = net(m[3] ?? m[4] ?? m[5] ?? ''); if (s) c.push(s) }
      }
      if (c.length) out.unshift(` ${couper([...new Set(c)].join(' '), 220)}`)
    } else if (n === 'id') out.push(`#${expr ? `{${couper(v, 30)}}` : v}`)
    else if (n === 'style' || n === ':style') out.push(` style{${couper(v.replace(/^\{|\}$/g, ''), 120)}}`)
    else if (/^(href|to|src|poster|srcset)$/i.test(n)) out.push(` ${/^(href|to)$/i.test(n) ? '→' : ''}${couper(v.replace(/^data:.*/, 'data:…'), 60)}`)
    else if (n.startsWith('data-')) out.push(` [${n}${v ? `=${couper(v, 30)}` : ''}]`)
    else if (/^(alt|placeholder|title|label)$/i.test(n)) out.push(` ${n}="${couper(v, 60)}"`)
    else if (/^[A-Z]/.test(nom) && !expr && !/^(key|ref|aria-|on[A-Z])/.test(n)) out.push(` ${n}=${couper(v, 40)}`)
  }
  return out.join('')
}

// lecteur commun : HTML, Vue, Svelte, et le JSX dans du TypeScript
export function arbre(texte: string, jsx: boolean): Noeud[] {
  const t = texte
  let i = 0, garde = 0
  const lignes: number[] = [0]
  for (let k = t.indexOf('\n'); k >= 0; k = t.indexOf('\n', k + 1)) lignes.push(k + 1)
  const ligneDe = (p: number) => { let a = 0, b = lignes.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (lignes[m]! <= p) a = m; else b = m - 1 } return a + 1 }
  const avance = () => { if (++garde > 4_000_000) throw new Error('trop long') }
  const chaine = () => { const q = t[i]!; i++; while (i < t.length && t[i] !== q) { avance(); i += t[i] === '\\' ? 2 : 1 } i++ }
  const gabarit = (out: Noeud[]) => { i++; while (i < t.length && t[i] !== '`') { avance(); if (t[i] === '\\') i += 2; else if (t[i] === '$' && t[i + 1] === '{') { i += 2; code(out, '}') } else i++ } i++ }

  // du code jusqu'à l'accolade fermante (ou la fin) : on n'en garde que les balises
  function code(out: Noeud[], fin: string) {
    let prof = 0
    const debut = i
    while (i < t.length) {
      avance()
      const c = t[i]!
      if (c === '"' || c === "'") { if (/[\p{L}]/u.test(t[i - 1] ?? '') && c === "'") i++; else chaine() }
      else if (c === '`') gabarit(out)
      else if (c === '/' && t[i + 1] === '/' && t[i - 1] !== ':') { const f = t.indexOf('\n', i); i = f < 0 ? t.length : f }
      else if (c === '/' && t[i + 1] === '*') { const f = t.indexOf('*/', i + 2); i = f < 0 ? t.length : f + 2 }
      else if (c === '/' && /[=(,:[!&|?{};\n]\s*$|\breturn\s*$/.test(t.slice(Math.max(0, i - 12), i)) && /^\/(?![*/])(?:\\.|\[(?:\\.|[^\]\n\\])*\]|[^/\n\\[])+\//.test(t.slice(i, i + 300))) i += /^\/(?:\\.|\[(?:\\.|[^\]\n\\])*\]|[^/\n\\[])+\//.exec(t.slice(i, i + 300))![0].length
      else if (c === '{') { prof++; i++ }
      else if (c === '}') { if (fin === '}' && prof === 0) { i++; return } prof--; i++ }
      else if (c === '<' && /[A-Za-z>]/.test(t[i + 1] ?? '') && !/[\w$)\]]/.test(t[i - 1] ?? '') && !/^<[A-Za-z][\w.]*(?:\s+extends\b|\s*,|>\s*\()/.test(t.slice(i, i + 60))) {
        const rep = /\.(map|flatMap)\s*\(|Array\.from\s*\(/.test(t.slice(Math.max(debut, i - 400), i))
        const avant = out.length
        balise(out)
        if (rep && fin === '}') for (const n of out.slice(avant)) n.rep = true
      } else i++
    }
  }
  function attributs(): { l: Attr[]; ferme: boolean; dedans: Noeud[] } {
    const l: Attr[] = [], dedans: Noeud[] = []
    while (i < t.length) {
      avance()
      const c = t[i]!
      if (c === '>') { i++; return { l, ferme: false, dedans } }
      if (c === '/' && t[i + 1] === '>') { i += 2; return { l, ferme: true, dedans } }
      if (c === '{') { i++; code(dedans, '}'); continue } // {...props}
      const m = /^[^\s=>/{]+/.exec(t.slice(i, i + 80))
      if (!m) { i++; continue }
      const n = m[0]; i += n.length
      const eg = /^\s*=\s*/.exec(t.slice(i, i + 40))
      if (!eg) { l.push({ n, v: '', expr: false }); continue }
      i += eg[0].length
      const d = i
      if (t[i] === '"' || t[i] === "'") { const q = t[i]!; const f = t.indexOf(q, i + 1); i = f < 0 ? t.length : f + 1; l.push({ n, v: t.slice(d + 1, i - 1), expr: n.startsWith(':') }) }
      else if (t[i] === '{') { i++; code(dedans, '}'); l.push({ n, v: t.slice(d + 1, i - 1), expr: true }) }
      else { const v = /^[^\s>]*/.exec(t.slice(i, i + 2000))![0]; i += Math.max(1, v.length); l.push({ n, v, expr: false }) }
    }
    return { l, ferme: true, dedans }
  }
  function balise(out: Noeud[]) {
    const n = noeud(ligneDe(i), '')
    i++
    const m = /^[A-Za-z][\w.:-]*/.exec(t.slice(i, i + 80))
    n.nom = m ? m[0] : ''
    i += n.nom.length
    const a = attributs()
    n.det = decrire(n.nom, a.l)
    n.enfants.push(...a.dedans)
    if (/^(script|style)$/i.test(n.nom) && !jsx) { if (!a.ferme) { const f = t.toLowerCase().indexOf(`</${n.nom.toLowerCase()}`, i); i = f < 0 ? t.length : t.indexOf('>', f) + 1 } if (/^script$/i.test(n.nom) && n.det) out.push(n); return }
    if (!a.ferme && !(VIDES.test(n.nom) && (!jsx || /^[a-z]/.test(n.nom)))) contenu(n)
    if (/^svg$/i.test(n.nom)) n.enfants = []
    if (!n.nom || SANS_INTERET.test(n.nom)) { out.push(...n.enfants); return }
    out.push(n)
  }
  // jusqu'à la balise fermante ; une fermante qui n'est pas la nôtre est laissée au parent (HTML : <li>, <p> jamais fermés)
  function contenu(n: Noeud) {
    let txt = ''
    while (i < t.length) {
      avance()
      const c = t[i]!
      if (c === '<') {
        if (t.startsWith('<!--', i)) { const f = t.indexOf('-->', i); i = f < 0 ? t.length : f + 3; continue }
        if (t[i + 1] === '/') {
          const f = t.indexOf('>', i), nom = t.slice(i + 2, f < 0 ? t.length : f).trim()
          if (nom.toLowerCase() === n.nom.toLowerCase() || jsx) { i = f < 0 ? t.length : f + 1; break }
          if (/^(li|p|td|tr|th|dt|dd|option)$/i.test(n.nom)) break
          i = f < 0 ? t.length : f + 1; continue
        }
        if (/[A-Za-z>]/.test(t[i + 1] ?? '')) {
          if (!jsx && /^(li|p|td|tr|th|dt|dd|option)$/i.test(n.nom) && new RegExp(`^<${n.nom}\\b`, 'i').test(t.slice(i, i + 12))) break
          const k = n.enfants.length; balise(n.enfants)
          // <b>, <em>, <span> au milieu d'une phrase : leur texte reste dans la phrase
          const x = n.enfants[k]; if (x && n.enfants.length === k + 1 && !x.det && !x.enfants.length && /^(b|strong|em|i|span|small|u|mark)$/.test(x.nom)) { txt += ' ' + x.txt; n.enfants.pop() }
          continue
        }
        txt += c; i++
      } else if (c === '{' && jsx) {
        const d = ++i, k = n.enfants.length; code(n.enfants, '}')
        const e = net(t.slice(d, i - 1))
        if (n.enfants.length === k && e && !e.startsWith('/*')) txt += /^["'`][^"'`$]*["'`]$/.test(e) ? e.slice(1, -1) : `{${couper(e, 40)}}`
      } else if (c === '\n') { txt += ' '; i++ }
      else { txt += c; i++ }
    }
    n.txt = couper(txt.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&(apos|rsquo|#39);/g, '’'), TEXTE_MAX)
  }

  const racines: Noeud[] = []
  if (jsx) code(racines, '')
  else { const r = noeud(1, '#'); while (i < t.length) { avance(); contenu(r) } racines.push(...r.enfants) }
  return racines
}

const forme = (n: Noeud): string => `${n.nom}|${n.det.replace(/ (→|[a-z]+=|\/|https?:|#).*$/i, '')}(${n.enfants.map(forme).join()})`
const textes = (n: Noeud): string => [n.txt, ...n.enfants.map(textes)].filter(Boolean).join(' / ')
function ecrireArbre(l: Noeud[], marge: string, out: string[]) {
  for (let k = 0; k < l.length; k++) {
    const n = l[k]!, f = forme(n)
    let pareils = 1
    while (k + pareils < l.length && forme(l[k + pareils]!) === f) pareils++
    out.push(`${n.l} ${marge}${n.rep ? '×' : ''}${n.nom}${n.det}${pareils > 1 ? ` ×${pareils}` : ''}${n.txt ? ` "${n.txt}"` : ''}`)
    ecrireArbre(n.enfants, marge + ' ', out)
    if (pareils > 1) { const autres = l.slice(k + 1, k + pareils).map(textes).filter(Boolean); if (autres.length) out.push(`${l[k + 1]!.l} ${marge} (les suivants : ${couper(autres.join(' ; '), 260)})`) }
    k += pareils - 1
  }
}
export function sommaireBalises(texte: string, chemin: string): string {
  const jsx = /\.(tsx|jsx|m?js)$/i.test(chemin)
  // Astro : le code entre --- n'affiche rien ; Vue et Svelte : <script> et <style> sont sautés par le lecteur
  const t = /\.astro$/i.test(chemin) ? texte.replace(/^---[\s\S]*?\n---/, x => x.replace(/[^\n]/g, ' ')) : texte
  const out: string[] = []
  try { ecrireArbre(arbre(t, jsx), '', out) } catch { return '' }
  // un fichier immense : on garde les étages du dessus
  const fond = (l: string) => /^\d+( *)/.exec(l)![1]!.length
  for (let p = 12; out.length > LIGNES_MAX && p > 2; p--) out.splice(0, out.length, ...out.filter(l => fond(l) <= p))
  return out.slice(0, LIGNES_MAX).join('\n')
}

// les <style> écrits dans une page : c'est du CSS comme le reste
export function stylesDedans(texte: string, chemin: string): string {
  if (!/\.(html?|vue|svelte|astro)$/i.test(chemin)) return ''
  return [...texte.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)]
    .map(m => tasserCss(m[1]!, texte.slice(0, m.index! + m[0].indexOf('>') + 1).split('\n').length)).filter(Boolean).join('\n')
}
