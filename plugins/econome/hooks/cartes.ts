// Cartes du code : trouver les projets, tenir leurs cartes à jour, reconnaître ce que le travail touche.
import { construireCarte, EXTENSIONS, DOSSIERS_IGNORES, TAILLE_MAX, FORMAT_CARTE, type Fichier } from './carte.ts'
import { dossiersDe, type Plage } from './reperes.ts'
import { PARTIE, carteDe, E, T, cle, f, maintenant, nomProjet, slash, type $ } from './etat.ts'
import { lire, noter, statut } from './base.ts'
import { noterAuteur, prevoirControle } from './controles.ts'
import { slug } from './toile.ts'
import { choisirEntree, consignePage, entreesDe, pageEntiere, resumerPage, routeDe, type Page } from './page.ts'

export const MARQUEURS_PROJET = ['.git', 'package.json', 'index.html', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'project.godot', 'default.project.json']

// les dossiers où l'on range des projets, jamais un projet eux-mêmes
export const CONTENANT = /^(desktop|bureau|documents|downloads|t[ée]l[ée]chargements|onedrive|videos?|pictures|images|music|projets?|projects?|dev|repos?|code|sources?|users)$/i
// aucun marqueur (atelier de mod, scripts en vrac) : le premier dossier sous son dossier personnel tient lieu de projet
export function sansMarqueur(fichier: string, maison: string): string {
  const p = slash(fichier), chez = slash(maison)
  if (!cle(p).startsWith(`${cle(chez)}/`)) return ''
  const l = p.slice(chez.length + 1).split('/')
  if (l[0]!.startsWith('.') || /^(appdata|application data|local settings)$/i.test(l[0]!)) return ''
  let i = 0
  while (l.length - i > 2 && CONTENANT.test(l[i]!)) i++
  return l.length - i > 1 && !CONTENANT.test(l[i]!) ? `${chez}/${l.slice(0, i + 1).join('/')}` : ''
}
// là, un sous-dossier de plus de 600 fichiers de code est une copie (jeu décompilé, bibliothèque), pas du travail : son nom suffit
export function sansCopies(l: readonly Trouve[], max = 600): { fichiers: Trouve[]; copies: string[] } {
  const nb = new Map<string, number>(), haut = (x: Trouve) => x.chemin.slice(0, x.chemin.indexOf('/') + 1)
  for (const x of l) nb.set(haut(x), (nb.get(haut(x)) ?? 0) + 1)
  const gros = new Set([...nb].filter(([d, n]) => d && n > max).map(([d]) => d))
  return { fichiers: l.filter(x => !gros.has(haut(x))), copies: [...gros].map(d => `${d} (${nb.get(d)} fichiers, trop pour être détaillés)`) }
}

// ───────── cartes du code ─────────
export async function estProjet($: $, d: string) {
  for (const m of MARQUEURS_PROJET) if (await $.fs.exists(`${d}/${m}`)) return true
  return false
}
export async function trouverProjets($: $, cwd: string) {
  if (cwd.toLowerCase() !== E.home.toLowerCase() && (await estProjet($, cwd))) return [cwd]
  const out: string[] = []
  for (const e of await $.fs.list(cwd)) {
    if (e.kind !== 'dir' || e.isLink || e.name.startsWith('.') || /^(AppData|Application Data|Local Settings)$/i.test(e.name)) continue
    try { if (await estProjet($, `${cwd}/${e.name}`)) out.push(`${cwd}/${e.name}`) } catch { /* dossier protégé */ }
    if (out.length >= 20) break
  }
  return out
}
// n°6/10 : la racine de projet d'un fichier : un projet connu, sinon le dossier parent qui porte un marqueur
export async function racineDe($: $, fichier: string) {
  const p = cle(fichier)
  const connu = E.projets.filter(r => p.startsWith(cle(r) + '/')).sort((a, b) => b.length - a.length)[0]
  if (connu) return connu
  const parts = slash(fichier).split('/')
  for (let i = parts.length - 1; i >= 2; i--) {
    const d = parts.slice(0, i).join('/')
    if (cle(d) === cle(E.home)) break
    if (cle(d).startsWith(cle(E.home) + '/.claude') || cle(d).includes('/appdata/')) return ''
    try { if (await estProjet($, d)) return d } catch { return '' }
  }
  return sansMarqueur(fichier, E.home)
}
export type Trouve = { chemin: string; abs: string; mtimeMs: number }
export async function parcourir($: $, d: string, rel: string, prof: number, acc: { fichiers: Trouve[]; mtimeMax: number }) {
  const sous: Promise<void>[] = []
  for (const e of await $.fs.list(d)) {
    if (e.kind === 'dir') {
      if (prof < 4 && !e.isLink && !DOSSIERS_IGNORES.has(e.name) && !e.name.startsWith('.')) sous.push(parcourir($, `${d}/${e.name}`, rel + e.name + '/', prof + 1, acc).catch(() => {}))
    } else if (e.kind === 'file' && EXTENSIONS.test(e.name) && !/\.min\./.test(e.name) && e.size < TAILLE_MAX) {
      acc.fichiers.push({ chemin: rel + e.name, abs: `${d}/${e.name}`, mtimeMs: e.mtimeMs })
      acc.mtimeMax = Math.max(acc.mtimeMax, e.mtimeMs)
    }
  }
  await Promise.all(sous)
}
async function fichiersDe($: $, racine: string) {
  const acc = { fichiers: [] as Trouve[], mtimeMax: 0 }
  await parcourir($, racine, '', 0, acc)
  if (acc.fichiers.length <= 600 || (await estProjet($, racine))) return { ...acc, copies: [] as string[] }
  const r = sansCopies(acc.fichiers)
  return { ...r, mtimeMax: r.fichiers.reduce((a, x) => Math.max(a, x.mtimeMs), 0) }
}
// ce que git suit ou suivrait (le reste — .gitignore — ce sont des essais, des rendus, des copies) ; undefined hors git
export async function suivisParGit($: $, racine: string) {
  try {
    if (!(await $.fs.exists(`${racine}/.git`))) return undefined
    const r = await $.process.run(['git', '-c', 'core.quotepath=off', '-C', racine, 'ls-files', '-co', '--exclude-standard'], { timeoutMs: 15000 })
    if (r.exitCode !== 0) return undefined
    const l = r.stdout.split(/\r?\n/).filter(Boolean)
    return l.length ? { fichiers: new Set(l), dossiers: l.filter(x => x.endsWith('/')) } : undefined
  } catch { return undefined }
}
export async function carteAJour($: $, racine: string, forcer = false) {
  const nom = racine.split('/').pop() ?? racine
  const chemin = carteDe(racine)
  const acc = await fichiersDe($, racine)
  if (!acc.fichiers.length) return null
  const ancienne = await lire($, chemin)
  if (!forcer && ancienne.slice(0, 400).includes(FORMAT_CARTE) && (await $.fs.stat(chemin)).mtimeMs >= acc.mtimeMax) return { nom, chemin, refaite: false, lignes: 0, tokens: 0 }
  const git = await suivisParGit($, racine)
  const suivi = (x: Trouve) => !git || git.fichiers.has(x.chemin) || git.dossiers.some(d => x.chemin.startsWith(d))
  const contenus: Fichier[] = await Promise.all(acc.fichiers.filter(suivi).map(async x => ({ chemin: x.chemin, texte: await lire($, x.abs) })))
  const horsGit = [...acc.copies, ...acc.fichiers.filter(x => !suivi(x)).sort((a, b) => b.mtimeMs - a.mtimeMs).map(x => x.chemin)]
  const carte = construireCarte(nom, contenus, maintenant(), horsGit)
  await $.fs.write(chemin, carte)
  return { nom, chemin, refaite: true, lignes: carte.split('\n').length, tokens: Math.round(carte.length / 3.5) }
}
export async function cartesDe($: $, racines: Iterable<string>) {
  for (const p of racines) {
    try { await carteAJour($, p) } catch (err) { $.ui.log(`econome: carte ${p} : ${err}`) }
  }
}
export async function demarrer($: $, cwd: string) {
  try {
    E.projets = await trouverProjets($, slash(cwd))
    await cartesDe($, E.projets)
  } catch (err) { $.ui.log(`econome: cartes : ${err}`) }
  await statut($)
}

// ───────── v0.9 : les projets déjà travaillés, où qu'ils soient sur le disque (pour les reconnaître quand il les nomme) ─────────
const connus = () => f('projets.json')
export async function projetsConnus($: $): Promise<string[]> {
  let l: string[] = []
  try { const x = JSON.parse((await lire($, connus())) || '[]') as unknown; if (Array.isArray(x)) l = x.filter((y): y is string => typeof y === 'string') } catch { /* fichier abîmé : reconstruit au fil du travail */ }
  return [...E.projets, ...l.filter(x => !E.projets.some(p => cle(p) === cle(x)))]
}
// ses projets bougent (déplacés, supprimés) : au démarrage, la liste est remise d'aplomb, et le Bureau et les Documents sont regardés
let recherche: Promise<void> | undefined
export function retrouverProjets($: $): Promise<void> { return recherche ??= chercherProjets($) }
async function chercherProjets($: $) {
  const l: string[] = [], garder = (d: string) => { if (!l.some(x => cle(x) === cle(d))) l.push(d) }
  const contenu = async (d: string) => { try { return (await $.fs.list(d)).filter(x => !x.isLink && !x.name.startsWith('.git/')) } catch { return [] } }
  const marque = (x: readonly { name: string }[]) => x.some(y => MARQUEURS_PROJET.includes(y.name))
  const avant = await projetsConnus($)
  for (const r of avant) { const x = await contenu(r); if (marque(x) || (x.length && (await $.fs.exists(f(`toile/${slug(r.slice(r.lastIndexOf('/') + 1))}.md`))))) garder(r) }
  const connusAvant = l.length
  for (const lieu of ['Desktop', 'Bureau', 'Documents', 'OneDrive/Desktop', 'OneDrive/Bureau', 'OneDrive/Documents']) {
    for (const x of await contenu(`${E.home}/${lieu}`)) {
      if (x.kind !== 'dir' || x.name.startsWith('.')) continue
      const d = `${E.home}/${lieu}/${x.name}`, dedans = await contenu(d)
      if (marque(dedans)) garder(d)
      for (const y of dedans) if (y.kind === 'dir' && PARTIE.test(y.name) && marque(await contenu(`${d}/${y.name}`))) garder(`${d}/${y.name}`)
    }
  }
  if (l.length === avant.length && connusAvant === l.length) return
  await $.fs.write(connus(), JSON.stringify(l.slice(0, 60), null, 1))
  await noter($, `PROJETS : ${avant.length - connusAvant} disparu(s), ${l.length - connusAvant} retrouvé(s)`)
}
async function retenirProjet($: $, racine: string) {
  try {
    const l = (await projetsConnus($)).filter(x => cle(x) !== cle(racine))
    const texte = JSON.stringify([racine, ...l].slice(0, 60), null, 1)
    if (texte !== (await lire($, connus()))) await $.fs.write(connus(), texte)
  } catch { /* rien */ }
}

// ───────── v0.3 : ce que le travail touche, quel que soit l'outil ─────────
export function retenirPlages(l: Plage[]) {
  for (const p of l) if (EXTENSIONS.test(p.f)) E.plages = [...E.plages.filter(o => !(cle(o.f) === cle(p.f) && o.de === p.de)), { ...p, t: Date.now() }].slice(-30)
}
export async function retenirDuree($: $, sig: string, s: number) {
  E.durees[sig] = [...(E.durees[sig] ?? []), Math.round(s)].slice(-5)
  if (s < 5 && E.durees[sig]!.length > 1) return // rien à apprendre d'une commande rapide : pas d'écriture
  try {
    const stocke = ((await $.store.get('durees')) as Record<string, number[]> | undefined) ?? {}
    delete stocke[sig]
    stocke[sig] = E.durees[sig]!
    await $.store.set('durees', Object.fromEntries(Object.entries(stocke).slice(-150)))
  } catch { /* rien */ }
}
// des fichiers viennent de changer : archive, carte, contrôle, projet actif
export function toucher($: $, racine: string, fichiers: string[]) {
  for (const x of fichiers) {
    const p = slash(x)
    E.tourFichiers.add(p)
    E.recents = [p, ...E.recents.filter(o => cle(o) !== cle(p))].slice(0, 20)
  }
  noterAuteur(fichiers, undefined)
  if (!racine) return
  E.cartesSales.add(racine)
  if (!E.projets.some(p => cle(p) === cle(racine))) E.projets.push(racine)
  E.projetActif = racine
  void retenirProjet($, racine)
  prevoirControle($, racine, fichiers)
}
// la même chose pour un sous-agent : carte, archive et contrôle, sans changer le projet actif de la conversation
export function toucherAgent($: $, racine: string, fichiers: string[], agent: string, parDate = false) {
  for (const x of fichiers) E.tourFichiers.add(slash(x))
  noterAuteur(fichiers, agent, parDate)
  if (!racine) return
  E.cartesSales.add(racine)
  prevoirControle($, racine, fichiers)
}
// les fichiers qu'un script vient de changer, reconnus à leur date
export async function touchesParScript($: $, cmd: string, cwd: string, debut: number, agent?: string): Promise<string[]> {
  const racines: string[] = []
  for (const d of dossiersDe(cmd, cwd, E.home)) {
    const rac = await racineDe($, d + '/x')
    if (rac && !racines.some(o => cle(o) === cle(rac))) racines.push(rac)
    if (racines.length >= 2) break
  }
  const touches: string[] = []
  for (const rac of racines) {
    const acc = await fichiersDe($, rac)
    const changes = acc.fichiers.filter(x => x.mtimeMs >= debut - 50).sort((a, b) => a.mtimeMs - b.mtimeMs).slice(-25)
    if (!changes.length) continue
    T.scripts = (T.scripts ?? 0) + changes.length
    if (agent) toucherAgent($, rac, changes.map(x => x.abs), agent, true)
    else toucher($, rac, changes.map(x => x.abs))
    touches.push(...changes.map(x => x.abs))
  }
  return touches
}

// ───────── la page, dès que le design porte sur un projet connu : tout son CSS et le sommaire du reste, prêts à lire (v0.11) ─────────
function disque($: $) {
  const lus = new Map<string, Promise<string>>()
  return {
    lire: (p: string) => { let x = lus.get(p); if (!x) lus.set(p, x = lire($, p)); return x },
    existe: async (p: string) => { try { return await $.fs.exists(p) } catch { return false } },
  }
}
async function preparerPage($: $, racine: string, entree: string): Promise<{ page: Page; dehors: string[]; car: number }> {
  const d = disque($)
  const page = await pageEntiere(d, racine, entree)
  const r = await resumerPage(d, page)
  const nom = `${nomProjet(/^(web|site|app|front(end)?|client)$/i.test(racine.split('/').pop()!) ? racine.split('/').slice(-2).join('-') : racine)}-${routeDe(entree).replace(/[^\p{L}\p{N}]+/gu, '-') || 'accueil'}`
  const ecrits: [string, string][] = [
    ...r.styles.map((t, i): [string, string] => [f(`pages/${nom}-css${r.styles.length > 1 ? `-${i + 1}` : ''}.md`), `TOUT LE CSS de ${entree}${r.styles.length > 1 ? `, partie ${i + 1} sur ${r.styles.length}` : ''} (${racine}/). Une règle par ligne, précédée de son numéro de ligne dans le fichier.\n${t}\n`]),
    [f(`pages/${nom}-sommaire.md`), `SOMMAIRE de ce que ${entree} affiche (${racine}/), dans l'ordre où la page l'appelle. Par ligne : numéro de ligne, balise ou composant, classes, #id, →lien, "texte". × devant : répété par une boucle ; ×3 derrière : trois à la suite.\n${r.sommaire}\n`],
  ]
  for (const [chemin, texte] of ecrits) await $.fs.write(chemin, texte)
  page.lire = ecrits.map(x => x[0])
  return { page, dehors: r.dehors, car: ecrits.reduce((q, x) => q + x[1].length, 0) }
}
export async function donnerPage($: $, racine: string, texte = ''): Promise<string[]> {
  if (!racine) return []
  const avant = E.page && cle(E.page.racine) === cle(racine) ? E.page.entree : ''
  if (!E.page) E.page = { racine, entree: '', fichiers: [] } // deux outils en même temps : une seule recherche
  const acc = { fichiers: [] as Trouve[], mtimeMax: 0 }
  await parcourir($, racine, '', 0, acc)
  const recents = E.recents.filter(x => cle(x).startsWith(cle(racine) + '/')).map(x => slash(x).slice(racine.length + 1))
  const entree = choisirEntree(texte, entreesDe(acc.fichiers.map(x => x.chemin)), avant, recents)
  if (!entree || entree === avant) return []
  const { page, dehors, car } = await preparerPage($, racine, entree)
  E.page = page
  E.pageRappelee = false
  void noter($, `PAGE ${nomProjet(racine)}/${entree} : ${page.fichiers.length} fichiers, ${Math.round(page.fichiers.reduce((a, x) => a + x.car, 0) / 1000)}k car. → ${Math.round(car / 1000)}k car. à lire (tout le CSS + sommaire)`)
  const c = consignePage(page, E.pageLue, dehors)
  return c ? [c] : []
}
// après une compaction, plus rien n'est lu : le résumé est refait sur le disque et redonné
export async function redonnerPage($: $): Promise<string> {
  if (!E.page?.entree) return ''
  let dehors: string[] = []
  try { const x = await preparerPage($, E.page.racine, E.page.entree); E.page = x.page; dehors = x.dehors } catch { /* les anciens fichiers feront l'affaire */ }
  return consignePage(E.page, E.pageLue, dehors)
}
