// La toile : la mémoire d'un projet, en chapitres dans des chapitres (front › accueil › navbar), avec une phrase à chaque étage.
// Au bout, une fiche : ce qui a été changé, les problèmes rencontrés et leur solution, ce que l'utilisateur aime ou refuse.
// Un nœud = un fichier Markdown lisible : front/accueil/navbar.md. Ici, seulement des fonctions pures (tests : toile.test.ts).

export type Noeud = {
  chemin: string        // '' : le projet lui-même
  titre: string
  phrase: string
  fichiers: string[]
  liens: string[]       // chemins d'autres fiches à connaître quand on touche celle-ci
  montee: string        // le projet seulement : jour où toute la toile a été montée d'un coup à partir du code et des vieux échanges
  etat: string          // le projet seulement, comme reste et decisions
  reste: string[]
  decisions: string[]
  problemes: string[]   // « [ouvert] … » ou « [réglé 2026-12-30] problème → solution (d854871c#3) »
  changements: string[] // le plus récent d'abord
  respecter: string[]
}
export type Toile = { nom: string; noeuds: Map<string, Noeud> }
type Listes = 'reste' | 'decisions' | 'problemes' | 'changements' | 'respecter'

const MAX: Record<Listes, number> = { reste: 14, decisions: 30, problemes: 40, changements: 40, respecter: 16 }
const SECTIONS: [Listes, string][] = [['reste', 'Reste à faire'], ['decisions', 'Décisions'], ['problemes', 'Problèmes'], ['changements', 'Changements'], ['respecter', 'À respecter']]

// ───────── mots : il écrit vite, « acceuil » doit trouver « accueil » et « nav » trouver « navbar » ─────────
export const plat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const slug = (s: string) => plat(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44).replace(/-+$/, '')
const VIDES = new Set(('les des une pour avec dans sur que qui quoi est sont pas plus tout tous toute toutes mais donc car par the and faut fait faire refaire refais '
  + 'veux peux peut dois doit cest quand comme aussi bien encore juste alors ensuite apres avant moi toi lui elle ils elles nous vous mon ton son mes tes ses nos vos leur leurs '
  + 'cette ces cet ceci cela truc chose choses voila non oui bon regarde mets met mettre change changer modifie modifier ajoute ajouter enleve enlever corrige corriger bug probleme problemes '
  + 'nouveau nouvelle petit petite grand grande trop tres peu mieux beau belle fichier fichiers projet page pages src index main components component composant html css tsx jsx mjs').split(' '))
export function mots(texte: string): string[] {
  return [...new Set(plat(texte.replace(/([a-z])([A-Z])/g, '$1 $2')).split(/[^a-z0-9]+/).filter(x => x.length > 2 && !VIDES.has(x)))]
}
const FAMILLES = ['nav navbar navigation menu entete header barre', 'pied footer', 'accueil home landing hero', 'tarif tarifs prix pricing', 'bouton boutons button cta', 'photo photos image images galerie gallery',
  'son audio voix', 'serveur backend back api server', 'front frontend interface', 'telephone mobile responsive iphone', 'reservation booking', 'connexion login auth compte', 'donnees bdd database base', 'style styles theme couleur couleurs', 'reglage reglages settings parametres']
const FAMILLE = new Map(FAMILLES.flatMap((l, i) => l.split(' ').map((m): [string, number] => [m, i])))
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9
  let pp: number[] = [], p = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const c = [i]
    for (let j = 1; j <= b.length; j++) {
      const egal = a[i - 1] === b[j - 1] ? 0 : 1
      c[j] = Math.min(p[j]! + 1, c[j - 1]! + 1, p[j - 1]! + egal)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j]!, pp[j - 2]! + 1)
    }
    pp = p; p = c
  }
  return p[b.length]!
}
export function ressemble(a: string, b: string): number {
  if (a === b) return 1
  const fa = FAMILLE.get(a)
  if (fa !== undefined && fa === FAMILLE.get(b)) return 0.75
  const [c, l] = a.length <= b.length ? [a, b] : [b, a]
  if (l.startsWith(c) && (c.length >= 4 || l.length - c.length <= 3)) return 0.8
  return c.length >= 5 && distance(a, b) <= (l.length >= 7 ? 2 : 1) ? 0.7 : 0
}
// ───────── le projet que le message nomme ─────────
// ces mots de tous les jours sont aussi des noms de dossier : il faut qu'il les présente (« l'appli mange », « sur mange »)
const QUOTIDIEN = /^(mange|marge|range|pilote|film|banc|labo|essai|test|demo|photo|video|musique|camion|fenetre|outils?|memoire|bureau|hooks|economi\w*)$/
// dans un nom de dossier, ce qu'il ne dit jamais : « big-ambitions-fps » s'appelle « big ambitions » (seul, un mot rare suffit : « precision-fps » garde les deux)
const GENERIQUE = /^(fps|mods?|jeux?|projets?|applis?|app|site|plugin|video|clip|v\d+)$/
export function nommeDans(texte: string, nom: string, ignorer?: RegExp): number {
  const t = plat(texte).replace(/[^a-z0-9]+/g, ' '), q = t.split(' '), fautes = mots(texte).filter(x => !QUOTIDIEN.test(x))
  const tous = plat(nom).split(/[^a-z0-9]+/).filter(y => y.length > 2 && !ignorer?.test(y)), utiles = tous.filter(y => !GENERIQUE.test(y))
  const m = utiles.length > 1 ? utiles : tous, long = m.join('').length, exact = m.some(y => q.includes(y))
  if (!m.length) return 0
  if (m.length === 1 && QUOTIDIEN.test(m[0]!)) return new RegExp(`\\b(projet|site|appli|app|jeu|dossier|plugin|sur|dans) (?:(?:l|le|la|mon|ma) )?${m[0]}\\b`).test(t) ? long : 0
  // une faute de frappe passe (« polsh nante »), jamais sur un mot courant (« projet » n'est pas « projeo ») ni sur un nom trop court
  const ok = m.every(y => q.includes(y) || (y.length >= 5 && long >= 6 && fautes.some(z => z.length >= 5 && distance(z, y) <= (y.length < 8 ? 1 : exact && z[0] === y[0] ? 3 : 2)))) // « big ambicien »
  return ok ? long : 0
}
// la fiche qu'il nomme en entier (« le compteur de vitesse »), deux mots au moins
export function ficheNommee(t: Toile, texte: string): string {
  const q = mots(texte)
  let choix = '', force = 1
  for (const n of t.noeuds.values()) {
    const m = mots(n.titre)
    if (n.chemin && m.length > force && m.every(y => q.some(z => z === y || (y.length >= 5 && z.length >= 5 && distance(z, y) <= (y.length < 8 ? 1 : 2))))) { choix = n.chemin; force = m.length }
  }
  return choix
}
// deux phrases qui parlent de la même chose
export function proches(a: string, b: string, taux = 0.6): boolean {
  const x = mots(a), y = mots(b), n = Math.min(x.length, y.length)
  return n >= 2 && x.filter(m => y.some(o => ressemble(m, o) >= 0.7)).length / n >= taux
}

// ───────── un nœud, sur le disque ─────────
const titreDe = (c: string) => { const s = (c.split('/').pop() ?? '').replace(/-/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }
export const parent = (c: string) => (c.includes('/') ? c.slice(0, c.lastIndexOf('/')) : '')
export function neuf(chemin: string, titre = '', phrase = ''): Noeud {
  return { chemin, titre: titre || titreDe(chemin), phrase, fichiers: [], liens: [], montee: '', etat: '', reste: [], decisions: [], problemes: [], changements: [], respecter: [] }
}
export function ecrire(n: Noeud): string {
  const l = [`# ${n.titre}`, `> ${n.phrase}`]
  if (n.fichiers.length) l.push(`fichiers : ${n.fichiers.join(', ')}`)
  if (n.liens.length) l.push(`liens : ${n.liens.join(', ')}`)
  if (n.montee) l.push(`montée : ${n.montee}`)
  if (n.etat) l.push('', '## Où on en est', n.etat)
  for (const [c, nom] of SECTIONS) if (n[c].length) l.push('', `## ${nom}`, ...n[c].map(x => `- ${x}`))
  return l.join('\n') + '\n'
}
export function lireNoeud(chemin: string, texte: string): Noeud {
  const n = neuf(chemin)
  let section = ''
  for (const brut of texte.split(/\r?\n/)) {
    const l = brut.trim()
    if (!l) continue
    if (l.startsWith('## ')) { section = plat(l.slice(3)); continue }
    if (!section) {
      if (l.startsWith('# ')) n.titre = l.slice(2).trim()
      else if (l.startsWith('>')) n.phrase = l.slice(1).trim()
      else {
        const m = /^(fichiers?|liens?)\s*:\s*(.+)$/i.exec(l)
        const monte = /^mont[ée]e\s*:\s*(\S+)/i.exec(l)
        if (monte) n.montee = monte[1]!
        if (m) n[/^f/i.test(m[1]!) ? 'fichiers' : 'liens'] = m[2]!.split(',').map(x => x.trim()).filter(Boolean)
      }
      continue
    }
    if (section.startsWith('ou on en est')) { n.etat = n.etat ? `${n.etat} ${l}` : l; continue }
    const s = SECTIONS.find(([, nom]) => plat(nom) === section)
    if (s && l.startsWith('- ')) n[s[0]].push(l.slice(2).trim())
  }
  return n
}

// ───────── se repérer ─────────
export const enfants = (t: Toile, c: string) => [...t.noeuds.values()].filter(n => n.chemin && parent(n.chemin) === c).sort((a, b) => a.chemin.localeCompare(b.chemin))
export const chemin = (t: Toile, c: string) => c.split('/').map((_, i, a) => t.noeuds.get(a.slice(0, i + 1).join('/'))?.titre ?? titreDe(a[i]!)).join(' › ')
const bref = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, '')}…`)
const ouverts = (n: Noeud) => n.problemes.filter(p => p.startsWith('[ouvert]'))
// l'arbre des chapitres, une phrase par ligne ; trop grand : phrases plus courtes, puis étages du bas repliés
export function arbre(t: Toile, max = 2600): string {
  const rendre = (long: number, prof: number) => {
    const l: string[] = []
    const descendre = (c: string, p: number) => {
      for (const n of enfants(t, c)) {
        const sous = enfants(t, n.chemin), o = ouverts(n).length
        l.push(`${'  '.repeat(p)}- ${n.titre} (${n.chemin})${n.phrase ? ` : ${bref(n.phrase, long)}` : ''}${o ? ` [${o} problème${o > 1 ? 's' : ''} ouvert${o > 1 ? 's' : ''}]` : ''}${sous.length && p + 1 >= prof ? ` [+${sous.length} dedans]` : ''}`)
        if (p + 1 < prof) descendre(n.chemin, p + 1)
      }
    }
    descendre('', 0)
    return l.join('\n')
  }
  for (const [long, prof] of [[130, 9], [70, 9], [90, 3], [60, 2], [40, 1]] as const) { const x = rendre(long, prof); if (x.length <= max) return x }
  return rendre(40, 1).slice(0, max)
}
export function sommaire(t: Toile, max = 4200): string {
  const p = t.noeuds.get('') ?? neuf('', t.nom)
  const liste = (nom: string, l: readonly string[], n: number) => (l.length ? `${nom} :\n${l.slice(0, n).map(x => `- ${bref(x, 230)}`).join('\n')}` : '')
  const tete = [`${p.titre}${p.phrase ? ` : ${p.phrase}` : ''}`, p.etat && `Où on en est : ${bref(p.etat, 500)}`, liste('Reste à faire', p.reste, 8), liste('Décisions', p.decisions, 6), liste('Derniers échanges', p.changements, 5)].filter(Boolean).join('\n')
  const a = arbre(t, Math.max(700, max - tete.length))
  return a ? `${tete}\nChapitres :\n${a}` : tete
}
// une fiche telle que Claude la reçoit : ses problèmes ouverts d'abord, puis ce qui a déjà été réglé et comment
export function montrer(t: Toile, n: Noeud, max = 1500): string {
  const l = [`${n.chemin ? chemin(t, n.chemin) : n.titre}${n.phrase ? ` : ${n.phrase}` : ''}${n.chemin ? ` (${n.chemin})` : ''}`]
  if (n.fichiers.length) l.push(`  fichiers : ${n.fichiers.join(', ')}`)
  const o = ouverts(n), regles = n.problemes.filter(p => !p.startsWith('[ouvert]'))
  const blocs: [string, string[]][] = [['Problèmes', [...o, ...regles]], ['À respecter', n.respecter], ['Changements', n.changements]]
  let reste = max - l.join('\n').length
  for (const [nom, x] of blocs) {
    if (!x.length) continue
    const pris: string[] = []
    for (const y of x) { const s = `    - ${bref(y, 260)}`; if (reste - s.length < 0) break; pris.push(s); reste -= s.length + 1 }
    if (pris.length) l.push(`  ${nom} :`, ...pris, ...(pris.length < x.length ? [`    (+${x.length - pris.length} dans la fiche)`] : []))
  }
  if (n.liens.length) l.push(`  Liée à : ${n.liens.join(', ')}`)
  return l.join('\n')
}
export const parlante = (n: Noeud) => n.problemes.length + n.changements.length + n.respecter.length > 0

export type Trouve = { n: Noeud; score: number }
export function chercher(t: Toile, texte: string, max = 3): Trouve[] {
  const q = mots(texte)
  const index = [...t.noeuds.values()].filter(n => n.chemin).map(n => ({ n, score: 0, touches: 0, champs: [
    [mots(`${n.titre} ${n.chemin.split('/').pop()}`), 5], [mots(parent(n.chemin)), 2.5], [mots(n.fichiers.map(x => x.split('/').pop()).join(' ')), 4],
    [mots(n.phrase), 1.6], [mots([...n.problemes, ...n.changements, ...n.respecter].join(' ')), 0.8]] as [string[], number][] }))
  for (const m of q) {
    const v = index.map(x => Math.max(0, ...x.champs.map(([l, p]) => p * Math.max(0, ...l.map(y => ressemble(m, y))))))
    const nb = v.filter(x => x > 0).length
    if (!nb) continue
    const rare = Math.log(1 + index.length / nb) // un mot présent partout ne distingue rien
    v.forEach((x, i) => { if (x > 0) { index[i]!.score += x * rare; index[i]!.touches++ } })
  }
  const l = index.filter(x => x.score >= 3).sort((a, b) => b.score - a.score || b.touches - a.touches)
  return l.filter(x => x.score >= l[0]!.score * 0.55).slice(0, max).map(x => ({ n: x.n, score: x.score }))
}
// les fiches d'un fichier (les chemins notés peuvent être relatifs)
export function fichesDe(t: Toile, fichier: string): Noeud[] {
  const p = plat(fichier.replace(/\\/g, '/'))
  return [...t.noeuds.values()].filter(n => n.chemin && n.fichiers.some(x => { const y = plat(x.replace(/\\/g, '/').replace(/^\.\//, '')); return p === y || p.endsWith(`/${y}`) }))
}

// ───────── ce que le scribe (petit modèle) écrit à chaque chose faite ─────────
export type MajFiche = { chemin: string; titre: string; phrase: string; fichiers: string[]; changes: string[]; regles: string[]; ouverts: string[]; respecter: string[]; liens: string[]; perimes: string[] }
export type Maj = { titre: string; fini: boolean; projet?: { titre: string; phrase: string }; etat: string; reste?: string[]; decisions: string[]; perimes: string[]; fiches: MajFiche[] }
export function lireMaj(texte: string): Maj {
  const m: Maj = { titre: '', fini: false, etat: '', decisions: [], perimes: [], fiches: [] }
  let f: MajFiche | undefined
  for (const brut of texte.split(/\r?\n/)) {
    const x = /^[\s*#>-]*(TITRE|FINI|PROJET|[ÉE]TAT|RESTE|D[ÉE]CISION|FICHE|CHANG[ÉE]|R[ÉE]GL[ÉE]|OUVERT|RESPECTER|LIEN|P[ÉE]RIM[ÉE])[\s*]*:[\s*]*(.*)$/u.exec(brut.trim())
    if (!x) continue
    const quoi = plat(x[1]!), v = x[2]!.replace(/\*\*/g, '').trim().slice(0, 420)
    const vide = !v || /^(-|—|rien|aucune?|n\/a)\.?$/i.test(v)
    if (quoi === 'reste') { m.reste ??= []; if (!vide) m.reste.push(v); continue }
    if (vide) continue
    const p = v.split('|').map(y => y.trim())
    if (quoi === 'titre') m.titre = v.slice(0, 140)
    else if (quoi === 'fini') m.fini = /^oui\b/i.test(v)
    else if (quoi === 'projet') m.projet = p.length > 1 ? { titre: p[0]!, phrase: p.slice(1).join(' ') } : { titre: '', phrase: v }
    else if (quoi === 'etat') m.etat = m.etat ? `${m.etat} ${v}` : v
    else if (quoi === 'decision') m.decisions.push(v)
    else if (quoi === 'fiche') { f = { chemin: p[0]!, titre: p[1] ?? '', phrase: p[2] ?? '', fichiers: (p[3] ?? '').split(',').map(y => y.trim().replace(/\\/g, '/')).filter(y => /[./]/.test(y)), changes: [], regles: [], ouverts: [], respecter: [], liens: [], perimes: [] }; m.fiches.push(f) }
    else if (quoi === 'perime') (f ?? m).perimes.push(v)
    else if (f) (quoi === 'change' ? f.changes : quoi === 'regle' ? f.regles : quoi === 'ouvert' ? f.ouverts : quoi === 'respecter' ? f.respecter : f.liens).push(v)
  }
  return m
}
export function normaliser(c: string, nom = ''): string {
  const l = c.split(/[/›>]/).map(slug).filter(Boolean)
  if (l.length > 1 && l[0] === slug(nom)) l.shift()
  return l.slice(0, 5).join('/')
}
const ajouter = (l: string[], x: string, max: number) => (l.some(y => plat(y) === plat(x)) ? l : [x, ...l].slice(0, max))
// une ligne démentie s'en va : elle seule, et seulement si on la reconnaît (recopiée sans sa date, son état ni sa référence)
const nue = (x: string) => plat(x).replace(/^[-\s]*(\[[^\]]*\]\s*)?(\d{4}-\d\d-\d\d\s+)?/, '').replace(/\s*\([0-9a-f]{8}#\d+\)\s*$/, '').replace(/[….\s]+$/, '')
export function oublier(l: string[], x: string): string[] {
  const a = nue(x)
  if (a.length < 12) return l
  let i = l.findIndex(y => nue(y).startsWith(a.slice(0, 90)))
  if (i < 0) i = l.findIndex(y => proches(a, nue(y), 0.85))
  return i < 0 ? l : l.filter((_, k) => k !== i)
}
// « 25/12 : … », « 2026-12-25 … » : la chose garde sa vraie date ; sinon celle du jour, et aucune pour une chose ancienne dont on ne sait pas la date
export function dater(x: string, jour: string, ancien = false): [string, string] {
  const m = /^\(?(?:le |du )?(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?)\)?\s*[:,—–-]?\s+/i.exec(x)
  if (!m) return [ancien ? '' : jour, x]
  const deux = (n: string) => n.padStart(2, '0')
  let d = m[1] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[6] ?? jour.slice(0, 4)}-${deux(m[5]!)}-${deux(m[4]!)}`
  if (!m[1] && !m[6] && d > jour) d = `${Number(jour.slice(0, 4)) - 1}${d.slice(4)}` // « 28/12 » lu en janvier
  return [d, x.slice(m[0].length)]
}
// range la mise à jour dans la toile et rend les nœuds changés ; une ligne ne s'en va que démentie, une à la fois
export function appliquer(t: Toile, m: Maj, o: { jour: string; ref: string; ancien?: boolean; suite?: boolean }): Set<string> {
  const date = (x: string) => dater(x, o.jour, o.ancien).filter(Boolean).join(' ')
  const touches = new Set<string>()
  const prendre = (c: string): Noeud => {
    const deja = t.noeuds.get(c)
    if (deja) return deja
    if (c) prendre(parent(c))
    const n = neuf(c, c ? '' : t.nom)
    t.noeuds.set(c, n); touches.add(c)
    return n
  }
  const signer = (x: string) => (o.ref ? `${x} (${o.ref})` : x)
  const p = prendre('')
  if (m.projet) { if (m.projet.titre) p.titre = m.projet.titre; if (m.projet.phrase) p.phrase = m.projet.phrase; touches.add('') }
  if (m.etat) { p.etat = m.etat; touches.add('') }
  if (m.reste) { p.reste = m.reste.slice(0, MAX.reste); touches.add('') }
  for (const x of m.perimes.slice(0, o.ancien ? 12 : 3)) { const l = oublier(p.decisions, x); if (l !== p.decisions) { p.decisions = l; touches.add('') } }
  for (const d of m.decisions) if (!p.decisions.some(x => proches(x, d, 0.85))) { p.decisions = [date(d), ...p.decisions].slice(0, MAX.decisions); touches.add('') }
  if (m.titre && o.ref && o.suite) { // le même travail, un peu plus loin : une seule ligne
    const i = p.changements.findIndex(x => x.includes(`(${o.ref.split('#')[0]}#`))
    if (i >= 0) p.changements = p.changements.filter((_, k) => k !== i)
  }
  if (m.titre && o.ref) { p.changements = ajouter(p.changements, signer(`${o.jour} ${m.titre}`), MAX.changements); touches.add('') }
  for (const f of m.fiches) {
    let c = normaliser(f.chemin, t.nom)
    if (!c) continue
    // le scribe a inventé un second endroit pour un fichier qui a déjà sa fiche à lui
    if (!t.noeuds.has(c) && f.fichiers.length === 1 && !/\.html?$/i.test(f.fichiers[0]!)) {
      const memes = fichesDe(t, `/${f.fichiers[0]!}`).filter(n => n.fichiers.length === 1)
      if (memes.length === 1) c = memes[0]!.chemin
    }
    const n = prendre(c)
    touches.add(c)
    if (f.titre) n.titre = f.titre
    if (f.phrase) n.phrase = f.phrase
    n.fichiers = [...n.fichiers, ...f.fichiers.filter(x => !n.fichiers.some(y => plat(x).endsWith(plat(y)) || plat(y).endsWith(plat(x))))].slice(0, 12)
    n.liens = [...new Set([...n.liens, ...f.liens.map(x => normaliser(x, t.nom)).filter(x => x && x !== c)])].slice(0, 8)
    for (const x of f.perimes.slice(0, o.ancien ? 12 : 4)) for (const c of ['problemes', 'changements', 'respecter'] as const) { const l = oublier(n[c], x); if (l !== n[c]) { n[c] = l; break } }
    for (const x of f.changes) n.changements = ajouter(n.changements, signer(date(x)), MAX.changements)
    for (const x of f.respecter) if (!n.respecter.some(y => proches(x, y, 0.85))) n.respecter = [x, ...n.respecter].slice(0, MAX.respecter)
    for (const x of f.ouverts) if (!n.problemes.some(y => y.startsWith('[ouvert]') && proches(x, y))) n.problemes = [`[ouvert] ${signer(x)}`, ...n.problemes].slice(0, MAX.problemes)
    for (const brut of f.regles) {
      const [quand, x] = dater(brut, o.jour, o.ancien)
      const souci = x.split(/→|->/)[0]!
      const i = n.problemes.findIndex(y => y.startsWith('[ouvert]') && proches(souci, y))
      if (i >= 0) n.problemes.splice(i, 1)
      else if (n.problemes.some(y => plat(y).includes(plat(x)))) continue
      n.problemes = [`[réglé${quand ? ` ${quand}` : ''}] ${signer(x)}`, ...n.problemes].slice(0, MAX.problemes)
    }
  }
  return touches
}
