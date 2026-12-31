// Générateur de carte du code : 100 % local, zéro token.
// Pour chaque fichier : sections, fonctions, classes, méthodes, constantes,
// ids HTML, @media CSS, avec leur numéro de ligne exact.

export type Fichier = { chemin: string; texte: string }

export const EXTENSIONS = /\.(m?js|cjs|jsx|tsx?|css|html?|py|vue|svelte|rs|cs|go|java|kts?|c|h|cc|cpp|hpp|php|luau?|gd|ps1|psm1|sh)$/i
export const DOSSIERS_IGNORES = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'vendor', 'coverage',
  '.next', '.cache', 'fonts', 'icons', 'images', 'img', '__pycache__', '.venv', 'venv', 'AppData',
  'target', 'bin', 'obj', 'Library', 'Temp', '.godot',
])
export const TAILLE_MAX = 300_000 // au-delà : bibliothèque copiée, pas du code du projet

const MOTS_CLES = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with', 'else', 'do', 'try'])

const RE_SECTION = /^\s*(?:\/\/+|\/\*+|<!--|#)\s*[-=─━#*~]{3,}\s*(.+?)\s*[-=─━#*~]{3,}\s*(?:\*+\/|-->)?\s*$/
const RE_SECTION_BLOC = /^(?:\/\*+|<!--)\s*([^*\-=<>][^*]{2,70}?)\s*(?:\*+\/|-->)\s*$/ // /* Titre */ en colonne 0
const RE_FONCTION = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)\s*\(([^)]*)/
const RE_FLECHE = /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s+)?(?:function\b[^(]*\(([^)]*)|\(([^)]*)\)\s*=>|([\w$]+)\s*=>)/
const RE_CLASSE = /^\s*(?:export\s+)?(?:default\s+)?class\s+([\w$]+)/
const RE_METHODE = /^(\s{2,8})(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?([\w$]+)\s*\(([^)]*)\)\s*\{\s*$/
const RE_PROPRIETE_FN = /^(\s{2,8})([\w$]+)\s*:\s*(?:async\s+)?(?:function\s*\(([^)]*)|\(([^)]*)\)\s*=>)/
const RE_DECL_RACINE = /^(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=/
const RE_PY = /^(\s*)(?:async\s+)?(def|class)\s+(\w+)\s*(\([^)]*\))?/
// autres langages : une déclaration par ligne, en tête de ligne
const RE_RUST = /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe|const|extern(?:\s+"\w+")?)\s+)*(fn|struct|enum|trait|impl|mod|type|union)\b\s*(?:<[^>]*>\s*)?([\w:]+(?:<[^>]*>)?(?:\s+for\s+[\w:<>]+)?)\s*(\([^)]*)?/
const RE_GO = /^(?:func\s+(\([^)]*\)\s*)?([\w]+)\s*\(([^)]*)|type\s+(\w+)\s+(struct|interface))/
const RE_CLIKE_TYPE = /^(\s*)(?:(?:public|private|protected|internal|static|sealed|abstract|partial|final|open|data|export)\s+)*(class|interface|struct|enum|record|object|namespace)\s+([\w.]+)/
const RE_CLIKE_FN = /^(\s*)(?:(?:public|private|protected|internal|static|virtual|override|async|abstract|final|inline|extern|unsafe|suspend|fun|func|function|local|def)\s+)+(?:[\w<>\[\],.?*& ]+?\s+)?([\w~]+)\s*\(([^)]*)/
const RE_C_FN = /^(?:static\s+|inline\s+|extern\s+)*[\w:<>*&]+[\s*&]+([\w:~]+)\s*\(([^;]*)$/
const RE_LUA = /^(\s*)(?:local\s+)?function\s+([\w.:]+)\s*(?:<[^>]*>)?\s*\(([^)]*)/
const RE_LUA_AFF = /^(\s*)(?:local\s+)?([\w.:]+)\s*(?::[^=]+)?=\s*function\s*\(([^)]*)/ // M.x = function(…)
const RE_LUA_TYPE = /^(?:export\s+)?type\s+(\w+)/
const RE_LUA_TABLE = /^(?:local\s+)?([A-Za-z_][\w.]*)\s*(?::[^=]+)?=\s*(?:table\.freeze\()?\{/ // tables de données à la racine
const RE_LUA_SECTION = /^--+\s*[-=─]{3,}\s*(.*?[A-Za-zÀ-ÿ].*?)\s*[-=─]*\s*$/
const RE_GD = /^(\s*)(?:static\s+)?(func|class|signal)\s+(\w+)\s*(\([^)]*\))?/
const RE_PS = /^\s*function\s+([\w-]+)/i
const RE_SH = /^\s*(?:function\s+)?([\w-]+)\s*\(\)\s*\{/

const RE_MEDIA = /^\s*@(media|keyframes|supports|container)\s+([^{]+)/
const RE_ID = /<([a-zA-Z][\w-]*)\b[^>]*\bid\s*=\s*["']([^"']+)["']/g
const RE_SCRIPT = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/

const court = (s: string, n = 40) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n - 1) + '…' : t
}

type Entree = { ligne: number; texte: string; niveau: 0 | 1 } // niveau 1 = détail retiré en premier si trop long

export function entreesFichier(chemin: string, texte: string): Entree[] {
  const lignes = texte.split(/\r?\n/)
  const ext = (chemin.match(/\.(\w+)$/)?.[1] ?? '').toLowerCase()
  const estCss = ext === 'css'
  const estHtml = ext === 'html' || ext === 'htm'
  const estPy = ext === 'py'
  const estLua = ext === 'lua' || ext === 'luau'
  const autre = ['rs', 'go', 'cs', 'java', 'kt', 'kts', 'c', 'h', 'cc', 'cpp', 'hpp', 'php', 'lua', 'luau', 'gd', 'ps1', 'psm1', 'sh'].includes(ext) ? ext : ''
  const out: Entree[] = []
  const ids: { ligne: number; t: string }[] = []

  lignes.forEach((l, i) => {
    const n = i + 1
    if (l.length > 400) return // ligne minifiée
    let m: any // groupes de regex : toujours présents quand le motif correspond

    if ((m = l.match(RE_SECTION)) && m[1].length > 1) return void out.push({ ligne: n, texte: '§ ' + court(m[1], 60), niveau: 0 })
    if ((estCss || estHtml) && (m = l.match(RE_SECTION_BLOC))) return void out.push({ ligne: n, texte: '§ ' + court(m[1], 60), niveau: 0 })

    if (estCss) {
      if ((m = l.match(RE_MEDIA))) out.push({ ligne: n, texte: '@' + m[1] + ' ' + court(m[2], 50), niveau: 1 })
      return
    }
    if (estPy) {
      if ((m = l.match(RE_PY))) out.push({ ligne: n, texte: (m[2] === 'class' ? 'class ' : '') + m[3] + (m[4] ? '(' + court(m[4].slice(1, -1)) + ')' : ''), niveau: m[1].length ? 1 : 0 })
      return
    }
    if (autre) {
      if (autre === 'rs' && (m = l.match(RE_RUST))) out.push({ ligne: n, texte: (m[2] === 'fn' ? '' : m[2] + ' ') + court(m[3], 50) + (m[2] === 'fn' && m[4] ? '(' + court(m[4].slice(1)) + ')' : ''), niveau: m[1].length > 4 ? 1 : 0 })
      else if (autre === 'go' && (m = l.match(RE_GO))) out.push({ ligne: n, texte: m[2] ? (m[1] ? court(m[1], 20) + ' ' : '') + m[2] + '(' + court(m[3]) + ')' : m[5] + ' ' + m[4], niveau: 0 })
      else if (estLua) {
        if ((m = l.match(RE_LUA)) || (m = l.match(RE_LUA_AFF))) out.push({ ligne: n, texte: m[2] + '(' + court(m[3]) + ')', niveau: m[1].length ? 1 : 0 })
        else if ((m = l.match(RE_LUA_SECTION))) out.push({ ligne: n, texte: '§ ' + court(m[1], 60), niveau: 0 })
        else if ((m = l.match(RE_LUA_TYPE))) out.push({ ligne: n, texte: 'type ' + m[1], niveau: 1 })
        else if ((m = l.match(RE_LUA_TABLE))) out.push({ ligne: n, texte: m[1] + ' = {}', niveau: 1 })
      }
      else if (autre === 'gd' && (m = l.match(RE_GD))) out.push({ ligne: n, texte: (m[2] === 'func' ? '' : m[2] + ' ') + m[3] + (m[4] ? '(' + court(m[4].slice(1, -1)) + ')' : ''), niveau: m[1].length ? 1 : 0 })
      else if ((autre === 'ps1' || autre === 'psm1') && (m = l.match(RE_PS))) out.push({ ligne: n, texte: m[1] + '()', niveau: 0 })
      else if (autre === 'sh' && (m = l.match(RE_SH))) out.push({ ligne: n, texte: m[1] + '()', niveau: 0 })
      else if ((m = l.match(RE_CLIKE_TYPE))) out.push({ ligne: n, texte: m[2] + ' ' + m[3], niveau: 0 })
      else if ((m = l.match(RE_CLIKE_FN)) && !MOTS_CLES.has(m[2])) out.push({ ligne: n, texte: m[2] + '(' + court(m[3]) + ')', niveau: m[1].length > 4 ? 1 : 0 })
      else if (/^(c|h|cc|cpp|hpp)$/.test(autre) && (m = l.match(RE_C_FN)) && !MOTS_CLES.has(m[1])) out.push({ ligne: n, texte: m[1] + '(' + court(m[2]) + ')', niveau: 0 })
      return
    }
    if (estHtml) {
      if ((m = l.match(RE_SCRIPT))) out.push({ ligne: n, texte: 'script ' + m[1], niveau: 0 })
      for (const id of l.matchAll(RE_ID)) ids.push({ ligne: n, t: id[1]!.toLowerCase() + '#' + id[2] })
    }

    if ((m = l.match(RE_CLASSE))) return void out.push({ ligne: n, texte: 'class ' + m[1], niveau: 0 })
    if ((m = l.match(RE_FONCTION))) return void out.push({ ligne: n, texte: m[1] + '(' + court(m[2]) + ')', niveau: 0 })
    if ((m = l.match(RE_FLECHE))) return void out.push({ ligne: n, texte: m[1] + '(' + court(m[2] ?? m[3] ?? m[4] ?? '') + ') =>', niveau: /^\S/.test(l) ? 0 : 1 })
    if ((m = l.match(RE_METHODE)) && !MOTS_CLES.has(m[2])) return void out.push({ ligne: n, texte: '.' + m[2] + '(' + court(m[3]) + ')', niveau: 1 })
    if ((m = l.match(RE_PROPRIETE_FN))) return void out.push({ ligne: n, texte: '.' + m[2] + '(' + court(m[3] ?? m[4] ?? '') + ')', niveau: 1 })
    if (!estHtml && (m = l.match(RE_DECL_RACINE))) out.push({ ligne: n, texte: m[1], niveau: 1 })
  })

  // ids HTML : regroupés par paquets pour rester compact
  for (let k = 0; k < ids.length; k += 6) {
    const paquet = ids.slice(k, k + 6)
    const l0 = paquet[0]!.ligne
    out.push({ ligne: l0, texte: paquet.map(x => x.t + (x.ligne !== l0 ? ':' + x.ligne : '')).join(' '), niveau: 1 })
  }
  return out.sort((a, b) => a.ligne - b.ligne)
}

// format de la carte : à changer quand la carte change de contenu, pour refaire celles qui datent d'avant
export const FORMAT_CARTE = 'format 3'

// horsGit : fichiers ignorés par git (essais, scripts jetables) → leur nom seulement, à la fin
export function construireCarte(projet: string, fichiers: Fichier[], date: string, horsGit: string[] = []): string {
  // le dossier qui contient le plus de code passe en premier (src avant les outils et les livraisons)
  const nbLignes = new Map(fichiers.map(f => [f.chemin, f.texte.split(/\r?\n/).length] as const))
  const dossier = (c: string) => (c.includes('/') ? c.slice(0, c.indexOf('/')) : '')
  const poids = new Map<string, number>()
  for (const f of fichiers) poids.set(dossier(f.chemin), (poids.get(dossier(f.chemin)) ?? 0) + nbLignes.get(f.chemin)!)
  const ordre = (a: Fichier, b: Fichier) => {
    const x = dossier(a.chemin), y = dossier(b.chemin)
    return x === y ? a.chemin.localeCompare(b.chemin) : (poids.get(y)! - poids.get(x)!) || x.localeCompare(y)
  }
  const blocs: string[] = []
  for (const f of [...fichiers].sort(ordre)) {
    let e = entreesFichier(f.chemin, f.texte)
    if (e.length > 220) e = e.filter(x => x.niveau === 0)
    blocs.push(`## ${f.chemin} (${nbLignes.get(f.chemin)} l.)` + (e.length ? '\n' + e.map(x => `${x.ligne} ${x.texte}`).join('\n') : ''))
  }
  if (horsGit.length) blocs.push(`## (noms seulement : essais et scripts jetables, copies)\n${horsGit.slice(0, 60).join(' · ')}${horsGit.length > 60 ? ` … +${horsGit.length - 60}` : ''}`)
  return [
    `# Carte du code : ${projet}`,
    `Générée ${date} par econome (${fichiers.length} fichiers, ${FORMAT_CARTE}). Format : <ligne> <élément>. § = section, .x() = méthode, tag#id = élément HTML.`,
    `Usage : repère la ligne ici, puis Read avec offset/limit autour. Ne lis pas un fichier entier sans raison.`,
    '',
    blocs.join('\n\n'),
    '',
  ].join('\n')
}

// carte trop longue pour un petit modèle : les fichiers cités ou touchés récemment gardent leur détail, les autres seulement leur nom
export function carteReduite(carte: string, max: number, indices: string): string {
  if (carte.length <= max) return carte
  const [tete, ...blocs] = carte.split(/\n(?=## )/)
  const mots = indices.toLowerCase()
  const nomDe = (b: string) => (/^## (\S+)/.exec(b)?.[1] ?? '')
  const cite = (b: string) => { const n = nomDe(b).split('/').pop()!.replace(/\..*$/, '').toLowerCase(); return n.length > 2 && mots.includes(n) }
  const garde = new Set<string>()
  let reste = max - (tete?.length ?? 0) - blocs.reduce((q, b) => q + b.split('\n', 1)[0]!.length + 1, 0)
  for (const b of [...blocs.filter(cite), ...blocs.filter(b => !cite(b))]) {
    if (b.length > reste) continue
    garde.add(b)
    reste -= b.length
  }
  return [tete, ...blocs.map(b => (garde.has(b) ? b : b.split('\n', 1)[0]!))].join('\n').slice(0, max + 2000)
}

// plan d'un seul fichier (lecture poussée) : les éléments de niveau 0, puis le détail s'il reste de la place
export function planFichier(chemin: string, texte: string, max = 90): string {
  let e = entreesFichier(chemin, texte)
  if (e.length > max) e = e.filter(x => x.niveau === 0)
  if (e.length > max) e = e.filter((_, i) => i % Math.ceil(e.length / max) === 0)
  return e.map(x => `${x.ligne} ${x.texte}`).join('\n')
}
