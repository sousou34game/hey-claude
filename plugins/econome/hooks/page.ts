// La page d'un design : sur ce qui se voit, connaître un seul morceau donne un morceau qui jure avec le reste.
// Trouve la page dont on parle et tous les fichiers qu'elle affiche, en suivant ses imports (v0.9.1), puis en fait un résumé court à lire
// (v0.11, demande de l'utilisateur) : tout le CSS, le sommaire du reste. Fonctions pures, testées par page.test.ts.
import { entreesFichier } from './carte.ts'
import { sommaireBalises, stylesDedans, tasserCss } from './resume.ts'

export type FichierPage = { f: string; car: number; prof?: number }      // f : chemin depuis la racine du projet
export type Page = { racine: string; entree: string; fichiers: FichierPage[]; lire?: string[] } // lire : les fichiers préparés, à lire en entier
export type Disque = { lire: (p: string) => Promise<string>; existe: (p: string) => Promise<boolean> }

const STYLES_MAX = 200000   // caractères de CSS tassé : la plus grosse feuille de ses sites en fait 121 000
const SOMMAIRE_MAX = 60000
export const MORCEAU = 42000 // Read rend 25 000 tokens au plus, et du CSS fait ~1,9 caractère par token (mesuré)
const STYLE = /\.(css|scss|sass|less|styl)$/i
const VISUEL = /\.(tsx|jsx|vue|svelte|astro|css|scss|sass|less|html?)$/i
const SCRIPT = /\.(m?js|cjs)$/i
const TIERS = /\.min\.|(^|\/)(node_modules|vendor|dist|build)\//i
export const estInterface = (chemin: string) => VISUEL.test(chemin)

const plat = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const mots = (s: string) => plat(s).split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 2)
const dossier = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')))
function droit(p: string) {
  const out: string[] = []
  for (const m of p.split('/')) { if (m === '..') out.pop(); else if (m && m !== '.') out.push(m) }
  return out.join('/')
}

// ───────── les pages d'un projet : Next, SvelteKit, Vue, HTML simple ─────────
export function entreesDe(fichiers: readonly string[]): string[] {
  const l = fichiers.filter(x => !TIERS.test(x))
  const cadre = l.filter(x => /^(src\/)?app\/(.*\/)?page\.(tsx|jsx|js)$/.test(x) || /^(src\/)?pages\/(?!api\/)(.*\/)?[^_/][^/]*\.(tsx|jsx|vue|astro)$/.test(x) || /^src\/routes\/(.*\/)?\+page\.svelte$/.test(x))
  if (cadre.length) return cadre
  const html = l.filter(x => /\.html?$/i.test(x) && x.split('/').length <= 3)
  return html.length ? html : l.filter(x => /^(src\/)?app\.(tsx|jsx|vue|svelte)$/i.test(x))
}
// « app/(site)/reservation/page.tsx » → « reservation » ; la page d'accueil → « »
export function routeDe(entree: string): string {
  return entree.replace(/\.\w+$/, '').split('/')
    .filter((m, i) => !(i < 2 && /^(src|app|pages|routes|public|www|site)$/i.test(m)) && !/^(\+?page|index|app|\(.*\)|\[.*\])$/i.test(m)).join('/')
}
// la page nommée dans le message, sinon celle en cours, sinon la dernière modifiée, sinon l'accueil
export function choisirEntree(texte: string, entrees: readonly string[], enCours = '', recents: readonly string[] = []): string {
  const m = mots(texte)
  const proche = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)))
  let choix = '', score = 0
  for (const e of entrees) {
    const cles = mots(routeDe(e))
    if (!cles.length || !cles.every(c => m.some(x => proche(x, c)))) continue
    if (cles.join('').length > score) { score = cles.join('').length; choix = e }
  }
  if (choix) return choix
  const accueil = [...entrees].filter(e => !routeDe(e)).sort((a, b) => a.length - b.length)[0]
  if (accueil && /(?<!\p{L})(accueil|hero|landing|page principale)(?!\p{L})/iu.test(texte)) return accueil
  if (enCours && entrees.includes(enCours)) return enCours
  return recents.find(r => entrees.includes(r)) ?? accueil ?? [...entrees].sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length)[0] ?? ''
}

// ───────── ce que la page affiche ─────────
export function importsDe(texte: string, chemin: string): string[] {
  const out: string[] = []
  if (/\.(html?|astro)$/i.test(chemin)) for (const m of texte.matchAll(/<(?:link|script)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"'\n]+)["']/gi)) out.push(m[1]!)
  for (const m of texte.matchAll(/(?:\bfrom|\bimport|\brequire|@import|@use)\s*\(?\s*(?:url\()?\s*["']([^"'\n]+)["']/g)) out.push(m[1]!)
  return [...new Set(out.map(x => x.replace(/[?#].*$/, '')).filter(x => x && !/^([a-z]+:|\/\/)/i.test(x)))]
}
const SUFFIXES = ['.tsx', '.jsx', '.ts', '.js', '.mjs', '.vue', '.svelte', '.css', '.scss', '/index.tsx', '/index.jsx', '/index.ts', '/index.js']
async function resoudre(d: Disque, racine: string, de: string, s: string): Promise<string> {
  const ici = dossier(de)
  const page = /\.(html?|css|scss|sass|less)$/i.test(de)
  const bases = /^[@~]\//.test(s) ? [s.slice(2), `src/${s.slice(2)}`, `app/${s.slice(2)}`]
    : s.startsWith('$lib/') ? [`src/lib/${s.slice(5)}`]
      : s.startsWith('/') ? [s.slice(1), `public${s}`, `${ici}${s}`]
        : s.startsWith('.') || page ? [`${ici}/${s}`] : []
  for (const b of bases.map(droit)) {
    const essais = /\.\w+$/.test(b) ? [b, ...SUFFIXES.map(x => b + x), ...(/\.js$/.test(b) ? [b.replace(/\.js$/, '.ts'), b.replace(/\.js$/, '.tsx')] : [])] : SUFFIXES.map(x => b + x)
    for (const e of essais) if (await d.existe(`${racine}/${e}`)) return e
  }
  return ''
}
export async function pageEntiere(d: Disque, racine: string, entree: string): Promise<Page> {
  // la mise en page commune entoure la page : elle compte autant que son contenu
  const depart: string[] = []
  const parts = dossier(entree).split('/')
  if (/(^|\/)page\.\w+$/.test(entree)) {
    for (let i = 1; i <= parts.length; i++) for (const x of ['tsx', 'jsx', 'js']) { const l = `${parts.slice(0, i).join('/')}/layout.${x}`; if (await d.existe(`${racine}/${l}`)) depart.push(l) }
  } else if (/^(src\/)?pages\//.test(entree)) {
    for (const x of ['_app.tsx', '_app.jsx', '_document.tsx']) { const l = `${entree.slice(0, entree.indexOf('pages/') + 6)}${x}`; if (await d.existe(`${racine}/${l}`)) depart.push(l) }
  } else if (entree.endsWith('+page.svelte')) {
    for (let i = 2; i <= parts.length; i++) { const l = `${parts.slice(0, i).join('/')}/+layout.svelte`; if (await d.existe(`${racine}/${l}`)) depart.push(l) }
  }
  const html = /\.html?$/i.test(entree)
  const vus = new Map<string, { car: number; prof: number }>()
  const visiter = async (f: string, prof: number): Promise<void> => {
    const deja = vus.get(f)
    if (deja) { deja.prof = Math.min(deja.prof, prof); return }
    if (vus.size >= 400 || TIERS.test(f)) return
    const texte = await d.lire(`${racine}/${f}`)
    vus.set(f, { car: texte.length, prof })
    for (const s of importsDe(texte, f)) { const x = await resoudre(d, racine, f, s); if (x && /\.(tsx?|jsx?|mjs|vue|svelte|astro|css|scss|sass|less)$/i.test(x)) await visiter(x, prof + 1) }
  }
  for (const f of [...depart, entree]) await visiter(f, 0)
  // les scripts d'une page HTML dessinent la page ; ailleurs, .ts et .js sont des données ou des calculs
  const tous = [...vus].filter(([f, v]) => v.car > 0 && (VISUEL.test(f) || (html && SCRIPT.test(f)))).map(([f, v]) => ({ f, ...v }))
  return { racine, entree, fichiers: tous.map(x => ({ f: x.f, car: x.car, prof: x.prof })) }
}

// ───────── le résumé de la page : tout le CSS, et le sommaire du reste ─────────
export function sommaireFichier(f: string, texte: string): string {
  const n = texte.split('\n').length
  const css = [...texte.matchAll(/import\s+([\w$]+)\s+from\s+["']([^"']+\.(?:css|scss|sass|less))["']/g)].map(m => `${m[1]} = ${m[2]!.split('/').pop()}`)
  const arbre = SCRIPT.test(f) || texte.length > 600000 ? '' : sommaireBalises(texte, f)
  const code = texte.length > 600000 ? [] : entreesFichier(f, texte).filter(x => x.niveau === 0 && !/^(§|script )/.test(x.texte)).slice(0, 60)
  return `## ${f} (${n} l.)${css.length ? ` · classes : ${css.join(', ')}` : ''}${code.length ? `\ncode : ${code.map(x => `${x.ligne} ${x.texte.replace(/\(.*$/, '')}`).join(' · ')}` : ''}${arbre ? `\n${arbre}` : ''}`
}
// coupe seulement entre deux règles ou deux fichiers, jamais au milieu d'un @media
export function morceaux(texte: string, max = MORCEAU): string[] {
  const out: string[] = []
  let ici = '', titre = ''
  for (const bloc of texte.split(/\n(?=\S)(?!\})/)) {
    if (ici && ici.length + bloc.length > max) { out.push(ici); ici = bloc.startsWith('## ') ? '' : `${titre} (suite)` }
    if (bloc.startsWith('## ')) titre = bloc.split('\n', 1)[0]!
    ici += (ici ? '\n' : '') + bloc
  }
  if (ici) out.push(ici)
  return out
}
export type Resume = { styles: string[]; sommaire: string; dehors: string[] }
export async function resumerPage(d: Disque, p: Page): Promise<Resume> {
  const styles: string[] = [], dehors: string[] = []
  const blocs: { f: string; prof: number; t: string }[] = []
  let total = 0
  for (const x of [...p.fichiers].sort((a, b) => Number(STYLE.test(b.f)) - Number(STYLE.test(a.f)) || (a.prof ?? 0) - (b.prof ?? 0))) {
    const texte = (await d.lire(`${p.racine}/${x.f}`)).replace(/\r\n/g, '\n')
    const css = STYLE.test(x.f) ? tasserCss(texte, 1, x.f) : stylesDedans(texte, x.f)
    if (css && total && total + css.length > STYLES_MAX) dehors.push(x.f)
    else if (css) { total += css.length; styles.push(`## ${x.f}${STYLE.test(x.f) ? '' : ' (ses <style>)'}\n${css}`) }
    if (!STYLE.test(x.f)) blocs.push({ f: x.f, prof: x.prof ?? 0, t: sommaireFichier(x.f, texte) })
  }
  // trop long : les fichiers les plus loin de la page gardent leur nom et leurs fonctions
  let taille = blocs.reduce((q, b) => q + b.t.length, 0)
  for (const b of [...blocs].sort((x, y) => y.prof - x.prof || y.t.length - x.t.length)) {
    if (taille <= SOMMAIRE_MAX) break
    const court = b.t.split('\n').slice(0, 2).filter(l => /^(## |code : )/.test(l)).join('\n').slice(0, 600)
    taille -= b.t.length - court.length; b.t = court
  }
  const ordre = new Map(p.fichiers.map((x, i) => [x.f, i] as const))
  const sommaire = blocs.sort((a, b) => ordre.get(a.f)! - ordre.get(b.f)!).map(b => b.t).join('\n\n')
  return { styles: morceaux(styles.join('\n')), sommaire, dehors }
}

// ───────── ce qui a vraiment été lu ─────────
const cleDe = (f: string) => f.replace(/\\/g, '/').toLowerCase()
export const manquants = (p: Page, lus: ReadonlySet<string>) => (p.lire ?? []).filter(x => !lus.has(cleDe(x)))
// « cat a.md b.md » : lus en entier ; « cat a.md | head », sed ou grep : non
export function lusParCat(commande: string, chemins: readonly string[]): string[] {
  const out: string[] = []
  for (const bout of commande.split(/&&|\|\||[;\n]/)) {
    const m = /^\s*(?:cat|Get-Content(?:\s+-Raw)?)\s+(.+)$/.exec(bout)
    if (!m || /[|<>]/.test(m[1]!.replace(/2>\S+/g, ''))) continue
    for (const j of m[1]!.matchAll(/"([^"]+)"|'([^']+)'|(\S+)/g)) {
      const x = (j[1] ?? j[2] ?? j[3])!.replace(/\\/g, '/').replace(/^(\.{1,2}\/)+/, '').toLowerCase()
      if (!/\.\w+$/.test(x) || /\$/.test(x)) continue
      const re = new RegExp(`(^|/)${x.replace(/^\/([a-z])\//, '$1:/').replace(/[.+^{}()|[\]]/g, '\\$&').replace(/\*/g, '[^/]*')}$`)
      for (const y of chemins) if (re.test(cleDe(y))) out.push(cleDe(y))
    }
  }
  return out
}

// ───────── ce qui est dit au modèle ─────────
export function consignePage(p: Page, lus: ReadonlySet<string> = new Set(), dehors: readonly string[] = []): string {
  const l = manquants(p, lus)
  if (!l.length) return ''
  return `LA PAGE (plugin econome). Un morceau dessiné sans connaître le reste de la page jure avec elle. ${p.entree} affiche ${p.fichiers.length} fichiers (dossier ${p.racine}/) ; econome te les a préparés : TOUT son CSS, chaque règle et chaque valeur, et le sommaire du reste (sections, balises, classes, textes, avec leurs numéros de ligne). AVANT de dessiner, lis ${l.length > 1 ? `ces ${l.length} fichiers` : 'ce fichier'} en entier, dans la même étape (Read sans offset ni limit) :
${l.map(x => `- ${x}`).join('\n')}${dehors.length ? `\nCSS trop gros pour y tenir, à lire si ta zone le touche : ${dehors.join(', ')}` : ''}
Cela remplace la lecture des ${p.fichiers.length} fichiers. Ensuite, n'ouvre à la source que les composants que tu vas MODIFIER, et la plage de CSS à éditer au moment de l'éditer. N'ouvre pas les sections voisines ni la mise en page « pour vérifier » : leur structure et leurs textes sont dans le sommaire, leur style est dans le CSS ; s'il te manque un détail précis, sa plage seule (offset/limit, la ligne est donnée). Regarde la page réelle du haut jusqu'en bas, écran par écran à taille réelle, sur ordinateur et sur téléphone : le sommaire dit ce qu'il y a, pas à quoi ça ressemble. Ta zone doit appartenir à cette page : mêmes polices, marges, rythme, couleurs et gestes que les sections voisines, ou un changement assumé et tenu partout.`
}
export function rappelManquants(p: Page, lus: ReadonlySet<string>): string {
  const l = manquants(p, lus)
  if (!l.length) return ''
  return `econome : tu modifies ce que l'utilisateur voit sans connaître le reste de la page. Lis maintenant, en entier et dans la même étape : ${l.join(', ')} ; puis vérifie que ce que tu viens d'écrire va avec le reste.`
}
