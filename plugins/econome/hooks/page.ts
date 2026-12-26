// La page entière (v0.9.1) : sur ce qui se voit, lire un morceau à part donne un morceau qui jure avec le reste.
// Trouve la page dont on parle et tous les fichiers qu'elle affiche (composants, styles), en suivant ses imports. Fonctions pures, testées par page.test.ts.

export type FichierPage = { f: string; car: number }                     // f : chemin depuis la racine du projet
export type Page = { racine: string; entree: string; fichiers: FichierPage[]; reste: FichierPage[] } // reste : au-delà du budget
export type Disque = { lire: (p: string) => Promise<string>; existe: (p: string) => Promise<boolean> }

export const PAGE_BUDGET = 320000 // caractères (~90k tokens) : la plus grosse page de ses sites en fait 240 000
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
  const garde = new Set<string>()
  let total = 0
  for (const x of [...tous].sort((a, b) => a.prof - b.prof)) { if (garde.size && total + x.car > PAGE_BUDGET) continue; garde.add(x.f); total += x.car }
  const net = (x: { f: string; car: number }) => ({ f: x.f, car: x.car })
  return { racine, entree, fichiers: tous.filter(x => garde.has(x.f)).map(net), reste: tous.filter(x => !garde.has(x.f)).map(net) }
}

// ───────── ce qui a vraiment été lu ─────────
const cleDe = (racine: string, f: string) => `${racine}/${f}`.toLowerCase()
export const manquants = (p: Page, lus: ReadonlySet<string>) => p.fichiers.filter(x => !lus.has(cleDe(p.racine, x.f)))
// « cat a.tsx b.css » : lus en entier ; « cat a.tsx | head », sed ou grep : non
export function lusParCat(commande: string, p: Page): string[] {
  const out: string[] = []
  for (const bout of commande.split(/&&|\|\||[;\n]/)) {
    const m = /^\s*(?:cat|Get-Content(?:\s+-Raw)?)\s+(.+)$/.exec(bout)
    if (!m || /[|<>]/.test(m[1]!.replace(/2>\S+/g, ''))) continue
    for (const j of m[1]!.matchAll(/"([^"]+)"|'([^']+)'|(\S+)/g)) {
      const x = (j[1] ?? j[2] ?? j[3])!.replace(/\\/g, '/').replace(/^(\.{1,2}\/)+/, '').toLowerCase()
      if (!/\.\w+$/.test(x) || /\$/.test(x)) continue
      const re = new RegExp(`(^|/)${x.replace(/^\/([a-z])\//, '$1:/').replace(/[.+^{}()|[\]]/g, '\\$&').replace(/\*/g, '[^/]*')}$`)
      for (const y of p.fichiers) if (re.test(cleDe(p.racine, y.f))) out.push(cleDe(p.racine, y.f))
    }
  }
  return out
}

// ───────── ce qui est dit au modèle ─────────
const kt = (car: number) => `~${Math.max(1, Math.round(car / 3500))}k tokens`
export function consignePage(p: Page, lus: ReadonlySet<string> = new Set()): string {
  const l = manquants(p, lus)
  if (!l.length) return ''
  const total = l.reduce((a, x) => a + x.car, 0)
  return `LA PAGE ENTIÈRE (plugin econome). Un morceau dessiné sans connaître le reste de la page jure avec elle : c'est ce qui a rendu ses sites laids. Voici tout ce que ${p.entree} affiche (${l.length} fichier${l.length > 1 ? 's' : ''}, ${kt(total)}), dossier ${p.racine}/ :
${l.map(x => `- ${x.f}${x.car > 80000 ? ' (long : lis-le par tranches, jusqu\'au bout)' : ''}`).join('\n')}${p.reste.length ? `\nPlus loin dans la page, à lire si ta zone les touche : ${p.reste.slice(0, 20).map(x => x.f).join(', ')}` : ''}
Lis-les TOUS en entier AVANT de dessiner : Read sans offset ni limit, tous dans la même étape. Ni grep, ni sed, ni head, ni mcp__econome__lire_et_repondre pour ces fichiers-là ; les cartes du code et « lire seulement la plage utile » valent pour le back, pas ici. Regarde ensuite la page réelle du haut jusqu'en bas, écran par écran à taille réelle, sur ordinateur et sur téléphone (une capture de toute la hauteur est trop réduite pour être jugée). Ta zone doit appartenir à cette page : mêmes polices, marges, rythme, couleurs et gestes que les sections voisines, ou un changement assumé et tenu partout. Si la demande vise une autre page, fais la même chose avec ses fichiers à elle.`
}
export function rappelManquants(p: Page, lus: ReadonlySet<string>): string {
  const l = manquants(p, lus)
  if (l.length < 3) return ''
  return `econome : tu modifies ce que l'utilisateur voit sans avoir lu en entier ${l.length} fichiers de cette page (${p.racine}/) : ${l.slice(0, 40).map(x => x.f).join(', ')}. Lis-les maintenant, tous dans une même étape avec Read, puis vérifie que ce que tu viens d'écrire va avec le reste (inutile pour ceux que tu as déjà lus en entier autrement).`
}
