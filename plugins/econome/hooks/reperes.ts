// Repères tirés du texte des commandes et des messages. Rien que des fonctions pures : testées par reperes.test.ts.

const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\/([a-zA-Z])\//, (_, d: string) => d.toUpperCase() + ':/').replace(/\/+$/, '')
const absolu = (p: string) => /^[A-Za-z]:\//.test(p)
export function joindre(base: string, p: string, home = ''): string {
  const x = norm(p.replace(/^~(?=\/|$)/, home).replace(/^\$HOME(?=\/|$)/, home))
  if (absolu(x)) return x
  const parts = norm(base).split('/')
  for (const m of x.split('/')) { if (m === '..') parts.pop(); else if (m && m !== '.') parts.push(m) }
  return parts.join('/')
}

// ───────── fichiers modifiés par script ─────────
// la commande peut-elle écrire dans des fichiers ? (large exprès : la vraie preuve est la date des fichiers)
export function peutEcrire(cmd: string): boolean {
  const c = cmd.replace(/[\d&]*>+\s*(?:\/dev\/null|&\d|\$null)/g, '')
  return />|\btee\b|\bsed\s+(?:-\w+\s+)*-i|\bperl\s+-\w*i|\b(cp|mv|rm|patch|unzip|tar|python3?|py|node|npx|npm|pnpm|bun|deno|cargo|rojo|stylua|blender|bash|sh)\b|\bgit\s+(-C\s+\S+\s+)?(checkout|restore|apply|merge|stash|pull|reset|revert|cherry-pick|rebase)\b|Set-Content|Add-Content|Out-File|(Copy|Move|Remove|New)-Item/.test(c)
}
// dossiers cités par la commande (cd d'abord), puis le dossier courant
export function dossiersDe(cmd: string, cwd: string, home = ''): string[] {
  const out: string[] = []
  const ajoute = (p: string) => { const x = joindre(cwd, p, home); if (absolu(x) && !out.includes(x)) out.push(x) }
  for (const m of cmd.matchAll(/(?:^|[;&|\n(]\s*)cd\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|"']+))/g)) ajoute((m[1] ?? m[2] ?? m[3])!)
  if (cwd) ajoute(cwd)
  for (const m of cmd.matchAll(/["']((?:[A-Za-z]:[\\/]|\/[a-zA-Z]\/)[^"'\n]+)["']|(?<![\w"'/:])((?:[A-Za-z]:[\\/]|\/[a-zA-Z]\/)[^\s"';|&)<>,]+)/g)) ajoute((m[1] ?? m[2])!)
  return out.slice(0, 8)
}

// ───────── passages lus par script (sed -n '10,80p' fichier) ─────────
export type Plage = { f: string; de: number; a: number; t?: number } // t : heure de la lecture
export function plagesDe(cmd: string, cwd: string, home = ''): Plage[] {
  const out: Plage[] = []
  const cds = [...cmd.matchAll(/(?:^|[;&|\n(]\s*)cd\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|"']+))/g)].map(m => ({ i: m.index ?? 0, d: (m[1] ?? m[2] ?? m[3])! }))
  for (const m of cmd.matchAll(/\bsed\s+-n\s+(?:'([^'\n]+)'|"([^"\n]+)"|(\d+,\d+p))\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|"'<>]+))/g)) {
    const f = (m[4] ?? m[5] ?? m[6])!
    if (/[$*]/.test(f)) continue
    let base = cwd
    for (const c of cds) if (c.i < (m.index ?? 0)) base = joindre(base, c.d, home)
    for (const p of (m[1] ?? m[2] ?? m[3])!.matchAll(/(\d+),(\d+)p/g)) out.push({ f: joindre(base, f, home), de: Number(p[1]), a: Number(p[2]) })
  }
  return out
}
// fichiers de code qu'une commande ouvre (cat, head, sed -n, grep, Get-Content…), dans l'ordre
export function fichiersLus(cmd: string, cwd: string, home = ''): string[] {
  const out: string[] = []
  let base = cwd
  for (const bout of sansHeredoc(cmd).split(/[;&|\n]+/)) {
    const cd = /^\s*\(?\s*cd\s+(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(bout)
    if (cd) { base = joindre(base, (cd[1] ?? cd[2] ?? cd[3])!, home); continue }
    if (!/^\s*(?:cat|head|tail|sed|less|nl|cut|grep|rg|awk|type|gc|Get-Content|Select-String)\b/i.test(bout)) continue
    for (const m of bout.matchAll(/"([^"\n]+)"|'([^'\n]+)'|([^\s"'<>]+)/g)) {
      const p = (m[1] ?? m[2] ?? m[3])!
      if (/[$*{}()|\s]/.test(p.replace(/ (?=[^/\\]*[/\\])/g, '')) || !/[\w)-]\.(tsx?|jsx?|mjs|cjs|css|scss|html?|vue|svelte|py|rs|go|luau?|cs|gd|ps1|json|toml|md)$/i.test(p)) continue
      const x = joindre(base, p, home)
      if (!out.includes(x)) out.push(x)
    }
  }
  return out.slice(0, 8)
}
// plages voisines ou superposées d'un même fichier réunies (l'ordre d'arrivée est gardé)
export function fusionner(plages: Plage[], ecart = 12): Plage[] {
  const out: Plage[] = []
  for (const p of plages) {
    const x = { ...p }
    let place = out.length
    for (let i = 0; i < out.length; i++) {
      const o = out[i]!
      if (o.f.toLowerCase() !== x.f.toLowerCase() || x.de > o.a + ecart || o.de > x.a + ecart) continue
      x.de = Math.min(o.de, x.de); x.a = Math.max(o.a, x.a)
      out.splice(i, 1)
      place = Math.min(place, i)
      i = -1 // la plage a grandi : on revérifie les autres
    }
    out.splice(place, 0, x)
  }
  return out
}
// zones changées d'un `git diff -U0`
export function plagesDuDiff(diff: string, racine: string, marge = 14): Plage[] {
  const out: Plage[] = []
  let f = ''
  for (const l of diff.split('\n')) {
    const n = /^\+\+\+ (?:"?b\/(.*?)"?|(\/dev\/null))\s*$/.exec(l)
    if (n) { f = n[1] ? `${racine}/${n[1]}` : ''; continue }
    const h = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l)
    if (h && f) out.push({ f, de: Math.max(1, Number(h[1]) - marge), a: Number(h[1]) + Number(h[2] ?? 1) + marge })
  }
  return fusionner(out)
}

// ───────── sorties à ne jamais plier : du code qu'on vient de demander à lire ─────────
const LIT = /\b(cat|sed\s+-n|e?grep|rg|head|tail|awk|less|nl|Get-Content|Select-String)\b/
const FICHIER_CODE = /\.(m?js|cjs|jsx|tsx?|css|html?|py|vue|svelte|rs|cs|go|java|kts?|c|h|cc|cpp|hpp|php|luau?|gd|ps1|psm1|sh|md|json|toml|ya?ml|sql)\b/i
export function litDuCode(cmd: string): boolean {
  if (LIT.test(cmd) && /tool-results[\\/]/.test(cmd)) return true // la suite d'une sortie déjà coupée une fois : jamais une deuxième
  return /\bgit\s+(-C\s+\S+\s+)?(diff|show|blame)\b/.test(cmd) || (LIT.test(cmd) && FICHIER_CODE.test(cmd))
}

// ───────── vrai mécontentement (et pas une simple question, ni « vidéo » pris pour « vide ») ─────────
const MOT = (x: string) => `(?<![\\p{L}])(?:${x})(?![\\p{L}])`
const RATE = new RegExp([
  MOT("(marche|fonctionne|charge|s.affiche|s.ouvre|bouge|r[ée]pond)s?(nt)? (toujours |tjrs? |mm |m[eê]me )?(pas|plus|rien)"),
  MOT("(toujours|tjrs?) (pas|rien|pareil|le m[eê]me|la m[eê]me|cass[ée])"),
  MOT("encore (pareil|cass[ée]e?|un bug|le bug|le m[eê]me|la m[eê]me|une erreur|l.erreur)"),
  MOT("(pas|jamais) (bon|bonne|beau|belle|ouf|terrible|[çcs]a|normal|fait|corrig[ée]e?|r[ée]gl[ée]e?)"),
  MOT("(pas|jamais|aucunement) (vraiment |tr[eè]s |assez |du tout |plus )?(travaill[ée]\\p{L}*|soign[ée]\\p{L}*|beaux?|belles?|jolie?s?|pro|professionnel\\p{L}*)"),
  MOT("(fait|fais|trop) (.{0,14}[^\\p{L}])?ia|trop classiques?|b[aâ]cl[ée]\\p{L}*|mal fait\\p{L}*|mauvaise?s?|wtf|wdfr|wdf"),
  MOT("moche|horrible|nul|nulle|degueu(lasse)?|dégueu(lasse)?|n.importe quoi|imp(o|r|ro|or)te quoi"),
  MOT("crash|crashe|crach[ée]|plant[ée]|plante|bugg?[ée]?|bugs|erreurs?|cass[ée]e?"),
  MOT("([ée]cran|page|fen[eê]tre|tout|c.?est|est) (noire?|blanche?|blanc|vide)"),
  MOT("rien ne|arr[eê]te|c.?est quoi (encore|(se|ce|cette|ces)(?! (projet|fichier|dossier|site|jeu|outil|mot|commande|option|plugin|r[ée]glage|logiciel|appli)))"),
  MOT("t.?as (pas|rien|oubli[ée])|ta pas|tu as oubli[ée]|j.avais dit|je t.ai dit"),
  '^\\s*(non|nan)[ ,]+(?!c.?bg?v?o?n|c.?est bon|merci|rien|t.inqui)',
].join('|'), 'iu')
const RASSURE = /(aucune?|plus de|plus d.|pas de|pas d.|sans|z[ée]ro) (bugs?|erreurs?|crash)|pas (mal|la peine)/giu
export function signalEchec(texte: string): boolean {
  return RATE.test(texte.replace(/[’`]/g, "'").replace(RASSURE, ' '))
}

// ───────── commandes lentes : reconnues par les scripts qu'elles lancent, avec la durée des fois précédentes ─────────
export function sansHeredoc(cmd: string): string { return cmd.replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n[ \t]*\1[ \t]*(?=\r?\n|$)/g, ' ') }
// « find / … », « find ~ … » sans limite de temps ni de profondeur : des dizaines de minutes sur ce PC
export function rechercheSansFin(cmd: string): boolean {
  const c = sansHeredoc(cmd)
  return [...c.matchAll(/(?:^|[;&|\n(]\s*)find\s+([^;&|\n]*)/g)].some(m => !/-maxdepth\s+[1-4]\b/.test(m[1]!) && /(?:^|\s)["']?(?:\/|~|\$HOME|\/?[a-z]:?\/?|(?:\/[a-z]|[a-z]:)\/Users(?:\/[^\s\/"']+(?:\/AppData(?:\/\w+)?)?)?)\/?["']?(?=\s|$)/i.test(m[1]!.split(/\s-/)[0]!))
}
// une commande qui ne fait qu'attendre autre chose : sa durée dépend de ce qu'elle attend, pas du script
export const quAttendre = (cmd: string) => /[\\/]outils[\\/](?:attendre\.mjs|pc-libre\.ps1)\b/.test(sansHeredoc(cmd))
export function signature(cmd: string): string {
  const c = sansHeredoc(cmd)
  const s = new Set<string>()
  for (const m of c.matchAll(/(?:^|[;&|\n(]\s*|\b(?:timeout\s+\S+|env|time|nohup)\s+|\w+=\S*\s+)(?:"[^"\n]*[\\/])?(?:node|python3?|py|bash|sh|npx|bun|deno|blender)(?:\.exe)?"?\s+[^\n;&|]*?([\w.-]+\.(?:mjs|cjs|js|ts|py|sh))\b/g)) s.add(m[1]!)
  for (const m of c.matchAll(/\b(npm|pnpm|yarn|bun)\s+(?:run\s+)?(build|test|render|package|dist)\b/g)) s.add(`${m[1]} ${m[2]}`)
  for (const m of c.matchAll(/\b(remotion\s+render|cargo\s+(?:build|test)|tauri\s+build)\b/g)) s.add(m[1]!)
  return [...s].sort().slice(0, 4).join('+')
}
// durées connues (secondes) → la médiane si elle est fiable (2 passages au moins), sinon 0
export function dureeHabituelle(d: number[] | undefined): number {
  if (!d || d.length < 2) return 0
  const t = [...d].sort((a, b) => a - b)
  return t[Math.floor((t.length - 1) / 2)]!
}
