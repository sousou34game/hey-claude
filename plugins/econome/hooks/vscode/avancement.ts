// Où en est un long travail ? Tout ce qui se lit dans un texte : avancement, rythme, durée annoncée, chemins cités.
// Rien que des fonctions pures (aucun appel à $), testées par avancement.test.ts. Le suivi lui-même est dans attentes.ts.
import { joindre, sansHeredoc } from '../reperes.ts'

// ───────── « 45/300 », « 12 sur 80 », « 37 % » dans une sortie ─────────
export type Mesure = { cle: string; n: number; total: number; ligne: string }
const COUPLE = /(?<![\w./:,-])(\d{1,7})\s*(?:\/|\bof\b|\bsur\b|\bout of\b)\s*(\d{1,7})(?![\w/:]|[.,-]\d)/g
const POURCENT = /(?<![\w.,:/-])(\d{1,3}(?:[.,]\d+)?)\s?%/g
export function mesuresDe(texte: string): Mesure[] {
  const out: Mesure[] = []
  for (const brute of texte.split(/[\r\n]+/)) {
    const l = brute.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim()
    if (!l || l.length > 600) continue
    const mot = (/[\p{L}]{2,}/u.exec(l)?.[0] ?? '').toLowerCase()
    let couple = false
    for (const m of l.matchAll(COUPLE)) {
      const n = Number(m[1]), total = Number(m[2])
      if (total < 2 || n > total) continue
      couple = true
      out.push({ cle: `${mot}:${total}`, n, total, ligne: l.slice(0, 160) })
    }
    if (couple) continue // « 45% 45/100 » : une seule mesure, la plus précise
    for (const m of l.matchAll(POURCENT)) {
      const n = Number(m[1]!.replace(',', '.'))
      if (n <= 100) out.push({ cle: `${mot}:%`, n, total: 100, ligne: l.slice(0, 160) })
    }
  }
  return out
}

// ce qu'on vient de lire d'un fichier qui grandit : les lignes finies, et le nombre d'octets de la dernière, peut-être en cours d'écriture (à relire).
// Relire une ligne déjà comptée ferait croire que le compteur est reparti en arrière
export function lignesFinies(t: string): { lignes: string; suite: number } {
  const k = Math.max(t.lastIndexOf('\n'), t.lastIndexOf('\r')) + 1
  let suite = 0
  for (const c of t.slice(k)) { const p = c.codePointAt(0)!; suite += p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4 }
  return { lignes: t.slice(0, k), suite }
}

// une série : la même mesure vue plusieurs fois. Ce qui repart en arrière (échantillons d'une image, étapes) ne vaut pas pour l'ensemble
export type Serie = { total: number; points: { t: number; n: number }[]; reprises: number; vu: number }
export type Series = Record<string, Serie>
export function noterMesures(series: Series, mesures: Mesure[], t: number) {
  for (const x of mesures) noterPoint((series[x.cle] ??= { total: x.total, points: [], reprises: 0, vu: t }), x.n, t)
}
export function noterPoint(s: Serie, n: number, t: number) {
  s.vu = t // compté à cette heure-là, même si rien n'a bougé
  const d = s.points.at(-1)
  if (d && n < d.n) { s.reprises++; s.points = [{ t, n }]; return }
  if (d && n === d.n) return
  if (d && d.t === t) { d.n = n; return } // plusieurs lignes lues d'un coup : la dernière compte
  s.points.push({ t, n })
  if (s.points.length > 80) s.points.splice(1, 1)
}
// la série qui dit le mieux où on en est : jamais repartie en arrière, encore vivante, la plus fournie
export function meilleure(series: Series): [string, Serie] | undefined {
  return Object.entries(series)
    .filter(([, s]) => !s.reprises && s.points.length && s.total > 1)
    .sort(([ka, a], [kb, b]) => Number(b.points.length > 1) - Number(a.points.length > 1) || Number(ka.endsWith(':%')) - Number(kb.endsWith(':%')) || b.total - a.total)[0]
}
// temps restant (ms) d'après le rythme réel ; sûr = au moins deux points
// vu : dernière fois où on a compté. Une sortie est lue sans arrêt (vu = m) ; un compteur relu de temps en temps ne dit rien entre deux lectures
export function resteDe(s: Serie, debut: number, m: number, vu = m): { ms: number; sur: boolean } | undefined {
  const p = s.points, d = p.at(-1)
  if (!d) return undefined
  if (d.n >= s.total) return { ms: 0, sur: true }
  const un = p[0]!
  let par: number, sur = false
  if (p.length < 2 || d.n - un.n < s.total * .01) {
    if (d.n <= 0 || d.t - debut < 3000) return undefined
    par = (d.t - debut) / d.n // démarrage compris : un peu trop long, jamais trop court
  } else {
    sur = true
    const tout = (d.t - un.t) / (d.n - un.n)
    // rythme récent : le dernier tiers du temps mesuré (une scène peut devenir plus lourde)
    const seuil = d.t - (d.t - un.t) / 3
    const r = [...p].reverse().find(x => x.t <= seuil) ?? un
    const recent = d.n > r.n ? (d.t - r.t) / (d.n - r.n) : tout
    par = tout * .4 + recent * .6
  }
  // plus rien depuis longtemps : le rythme annoncé n'est plus le bon
  const pas = p.length > 1 ? (d.t - un.t) / (p.length - 1) : 0 // temps habituel entre deux changements vus
  if (vu - d.t > Math.max(par * 3, pas * 2.5)) par = Math.max(par, (vu - (sur ? un.t : debut)) / (d.n - (sur ? un.n : 0) + 1))
  // le temps passé depuis le dernier point compte, sauf si ça bloque : on n'annonce pas « 0 » pour autant
  return { ms: Math.max(0, (s.total - d.n - 1) * par + par * .15 - (m - vu), (s.total - d.n) * par - (m - d.t)), sur }
}

// ───────── durée annoncée par Claude : « Rendu du plan pluie (~25 min) » ─────────
const DUREE = String.raw`(?:~|≈|env(?:iron|\.)?|about|approx\.?)?\s*(?:(\d+)\s*h(?:eures?|ours?)?\s*(\d{1,2})?(?:\s*min\w*)?|(\d+(?:[.,]\d+)?)\s*(min|mn|m|sec|s)\w*)`
export function dureeAnnoncee(description: string): number {
  const m = new RegExp(String.raw`\(\s*${DUREE}\s*\)`, 'i').exec(description)
  return m ? enMs(m) : 0
}
function enMs(m: RegExpExecArray | RegExpMatchArray): number {
  if (m[1]) return (Number(m[1]) * 60 + Number(m[2] ?? 0)) * 60000
  const v = Number(m[3]!.replace(',', '.'))
  return Math.round(v * (/^s/i.test(m[4]!) ? 1000 : 60000))
}
export function titreDe(description: string): string {
  return description.replace(new RegExp(String.raw`\s*\(\s*${DUREE}\s*\)`, 'i'), '').replace(/\s*\((?:in )?background\)|\s+in (?:the )?background$/i, '').replace(/[\t\r\n]+/g, ' ').trim()
}
// dernière ligne facultative d'une commande : « #suivi 25min total=554 compte=ssh hote 'ls out | wc -l' »
export type Annonce = { ms: number; total: number; compte: string }
export function annonceDe(commande: string): Annonce {
  const m = /^[ \t]*#\s*suivi\b[ \t:]*(.*)$/im.exec(commande)
  if (!m) return { ms: 0, total: 0, compte: '' }
  const compte = /\bcompte=(.+)$/.exec(m[1]!)?.[1]?.trim() ?? ''
  const reste = m[1]!.replace(/\bcompte=.+$/, '')
  const d = new RegExp(DUREE, 'i').exec(reste.replace(/\btotal=\d+/, ''))
  return { ms: d ? enMs(d) : 0, total: Number(/\btotal=(\d+)/.exec(reste)?.[1] ?? 0), compte }
}
// ce que rend la commande « compte » : le dernier nombre de sa sortie
export function nombreRendu(sortie: string): number | undefined {
  const m = [...sortie.matchAll(/(?<![\w.])(\d{1,8})(?![\w.])/g)].at(-1)
  return m ? Number(m[1]) : undefined
}

// ───────── ce que la commande cite : journaux, dossiers de sortie, scripts ─────────
// X="a/b"; cd "$X/c" → chemins complets, d'après les affectations simples de la commande
export function developper(cmd: string, env: Record<string, string>): string {
  const vars: Record<string, string> = { ...env }
  const rempl = (t: string) => t.replace(/\$\{(\w+)\}|\$(?:env:)?(\w+)/g, (tout, a?: string, b?: string) => vars[(a ?? b)!] ?? tout)
  for (const m of cmd.matchAll(/(?:^|[;&|\n(]|\s)\$?(\w+)\s?=\s?(?:"([^"\n]*)"|'([^'\n]*)'|([^\s;&|"']+))/g)) {
    const v = m[2] ?? m[3] ?? m[4] ?? ''
    if (v && !/[`]|\$\(/.test(v)) vars[m[1]!] = m[3] !== undefined ? v : rempl(v)
  }
  return rempl(cmd)
}
export function cheminsCites(commande: string, cwd: string, home: string, env: Record<string, string> = {}): string[] {
  const c = developper(sansHeredoc(commande), { HOME: home, USERPROFILE: home, ...env })
  let base = cwd
  const out: string[] = []
  const ajoute = (p: string) => {
    if (/[*?<>|$`]|^-|:\/\/|@/.test(p) || p.length < 3) return
    const x = joindre(base, p, home)
    if (/^[A-Za-z]:\/[^/]/.test(x) && !out.includes(x)) out.push(x)
  }
  for (const m of c.matchAll(/(?:^|[;&|\n(]\s*)cd\s+(?:"([^"\n]+)"|'([^'\n]+)'|([^\s;&|"']+))|"([^"\n]+)"|'([^'\n]+)'|([^\s;&|"'()<>=]+)/g)) {
    const cd = m[1] ?? m[2] ?? m[3]
    if (cd) { base = joindre(base, cd, home); continue }
    const p = (m[4] ?? m[5] ?? m[6])!
    if (/[\\/]/.test(p) || /^[\w.-]+\.(log|txt|err|out|py|mjs|js|sh|ps1|ts)$/i.test(p) || (m[6] && /^(out|dist|build|rendus?|sortie|frames|images)\b/i.test(p))) ajoute(p.trim())
  }
  if (base && !out.includes(base)) out.push(base)
  return out.slice(0, 24)
}

// ───────── un serveur tourne sans fin : ce n'est pas une attente ─────────
const SANS_FIN = /\bnext\s+dev\b|\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|watch|preview)\b|(^|\s)vite(?!\s+build)(\s|$)|http\.server|spring-boot:(test-)?run|\brojo(\.exe)?["']?\s+serve\b|\bnodemon\b|\btail\s+-[fF]|\buvicorn\b|\bflask\s+run\b|\bservice\s+start\b/
export const sansFin = (commande: string) => SANS_FIN.test(sansHeredoc(commande))

// ───────── fin d'un travail de fond, écrite par Claude Code au bout de sa sortie ─────────
export function finDansSortie(texte: string): { etat: 'fini' | 'echec' | 'arrete' } | undefined {
  const m = /\n?\[(?:exited with code (-?\d+)|(killed|stopped|timed out)[^\]]*)\]\s*$/i.exec(texte)
  if (!m) return undefined
  return { etat: m[1] === undefined ? 'arrete' : Number(m[1]) === 0 ? 'fini' : 'echec' }
}

// ───────── un travail lancé avant nous, retrouvé dans la conversation (.jsonl) ─────────
export type Lancement = { debut: number; sortie: string; cwd: string; outil: string }
export function lancementDans(texte: string, id: string): Lancement | undefined {
  const k = texte.indexOf(`"backgroundTaskId":"${id}"`) // guillemets non échappés : jamais une citation dans un message
  if (k < 0) return undefined
  const de = texte.lastIndexOf('\n', k) + 1, a = texte.indexOf('\n', k)
  try {
    const x = JSON.parse(texte.slice(de, a < 0 ? undefined : a)) as { timestamp?: string; cwd?: string; toolUseResult?: { backgroundOutputPath?: string }; message?: { content?: { tool_use_id?: string }[] } }
    const debut = Date.parse(x.timestamp ?? '')
    return debut ? { debut, sortie: x.toolUseResult?.backgroundOutputPath ?? '', cwd: x.cwd ?? '', outil: x.message?.content?.[0]?.tool_use_id ?? '' } : undefined
  } catch { return undefined }
}
export function appelDans(texte: string, outil: string): Record<string, unknown> | undefined {
  const k = outil ? texte.indexOf(`"id":"${outil}"`) : -1
  if (k < 0) return undefined
  const de = texte.lastIndexOf('\n', k) + 1, a = texte.indexOf('\n', k)
  try { return (JSON.parse(texte.slice(de, a < 0 ? undefined : a)) as { message: { content: { id?: string; input?: Record<string, unknown> }[] } }).message.content.find(c => c.id === outil)?.input } catch { return undefined }
}

// ───────── durées des fois précédentes ─────────
export type Passage = { s: number; c: string } // secondes, commande (raccourcie)
const forme = (c: string) => sansHeredoc(c).replace(/^[ \t]*#\s*suivi.*$/gim, '').replace(/\s+/g, ' ').trim().slice(0, 400)
export function retenirPassage(l: Passage[] | undefined, commande: string, s: number): Passage[] { return [...(l ?? []), { s: Math.round(s), c: forme(commande) }].slice(-6) }
// la même commande exactement → sa durée ; sinon la médiane, seulement si les passages se ressemblent (du simple au double au plus)
export function habitude(l: Passage[] | undefined, commande: string): number {
  if (!l?.length) return 0
  const f = forme(commande)
  const pareils = l.filter(p => p.c === f)
  const t = (pareils.length ? pareils : l).map(p => p.s).sort((a, b) => a - b)
  if (!pareils.length && (t.length < 2 || t.at(-1)! > t[0]! * 2)) return 0
  return t[Math.floor((t.length - 1) / 2)]! * 1000
}

// Claude annonce souvent trop long (mesuré sur 26 travaux : 0,55 fois la durée prévue sous 8 min, juste au-delà).
// Sa prévision est corrigée par la médiane vrai/prévu des travaux d'une longueur voisine
export type Annoncee = { dit: number; s: number } // secondes
export function corriger(l: Annoncee[], ms: number): number {
  if (!ms) return 0
  const r = l.filter(p => p.dit * 1000 > ms / 2.5 && p.dit * 1000 < ms * 2.5).slice(-12).map(p => p.s / p.dit).sort((a, b) => a - b)
  const x = r.length >= 4 ? r[Math.floor((r.length - 1) / 2)]! : ms < 8 * 60000 ? .6 : 1
  return Math.round(ms * Math.min(2, Math.max(.3, x)))
}

// l'aiguille ne saute pas pour rien : petite correction → en douceur, vrai changement → tout de suite
export function adoucir(avant: number, apres: number, m: number): number {
  if (!avant || avant <= m) return apres
  const ecart = Math.abs(apres - avant), reste = Math.max(1, apres - m)
  return ecart > reste * .25 ? apres : Math.round(avant + (apres - avant) * .35)
}
