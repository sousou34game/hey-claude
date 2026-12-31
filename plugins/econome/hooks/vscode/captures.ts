// Les dernières images que Claude a regardées (captures, rendus, planches) : montrées en direct dans la fenêtre des attentes,
// pour que l'utilisateur les voie sans ouvrir VS Code. Une copie est gardée : Claude réécrit souvent le même fichier.
import { E, cle, f, slash, type $ } from '../etat.ts'
import { reduireImage, type Vue } from './images.ts'

export type Capture = { id: string; t: number; titre: string; copie: string; origine: string; mtime: number; marque: string }
export const MAX_CAPTURES = 30
const SEULES_MS = 20 * 60000, AVEC_TRAVAIL_MS = 2 * 3600000 // montrées tant qu'elles sont fraîches, plus longtemps s'il y a un travail en cours
let captures: Capture[] = [] // la plus récente d'abord
let numero = 0

export const NOMS_IMAGES: [RegExp, string][] = [[/^mcp__pilote__/, 'Écran du PC'], [/^mcp__sculpteur__/, 'Blender'], [/^mcp__Roblox_Studio__/, 'Roblox Studio'], [/^mcp__playwright__|chrome|browser/i, 'Page web']]
export function titreCapture(outil: string, args: Record<string, unknown>): string {
  const dit = [args.note, args.description].find(x => typeof x === 'string' && x.trim()) as string | undefined
  return (dit ?? NOMS_IMAGES.find(([m]) => m.test(outil))?.[1] ?? 'Image').replace(/\s+/g, ' ').trim().slice(0, 90)
}
// les images rendues par un outil MCP : blocs de l'API, ou forme brute du protocole
export function imagesDe(resultat: unknown): { base64: string; ext: string }[] {
  const l = Array.isArray(resultat) ? resultat : resultat && typeof resultat === 'object' && Array.isArray((resultat as { content?: unknown }).content) ? (resultat as { content: unknown[] }).content : []
  const out: { base64: string; ext: string }[] = []
  for (const b of l as { type?: unknown; data?: unknown; mimeType?: unknown; source?: { data?: unknown; media_type?: unknown } }[]) {
    if (!b || typeof b !== 'object' || b.type !== 'image') continue
    const data = b.source?.data ?? b.data, type = String(b.source?.media_type ?? b.mimeType ?? '')
    if (typeof data === 'string' && data.length > 100) out.push({ base64: data, ext: /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : /gif/.test(type) ? 'gif' : 'jpg' })
  }
  return out
}
export const capturesRecentes = (m: number, travail: boolean): Capture[] => (captures[0] && m - captures[0].t < (travail ? AVEC_TRAVAIL_MS : SEULES_MS) ? captures : [])
export const toutesCaptures = () => captures
export function reprendreCaptures(l: Capture[] | undefined) { if (Array.isArray(l) && !captures.length) captures = l }
export function viderCaptures() { captures = [] }

const dossier = () => f('captures')
const nouveau = (ext: string) => `${dossier()}/${(E.sid || E.conv).replace(/[^\w-]/g, '').slice(0, 12)}-${Date.now()}-${++numero}.${ext}`
async function ajouter($: $, c: Omit<Capture, 'id' | 't'>): Promise<boolean> {
  // la même image regardée à nouveau revient devant, sans doublon
  const deja = captures.find(x => x.marque === c.marque)
  captures = [{ ...c, id: deja?.id ?? `i${Date.now()}-${++numero}`, t: Date.now() }, ...captures.filter(x => x !== deja)]
  for (const x of [...captures.splice(MAX_CAPTURES), ...(deja && deja.copie !== c.copie ? [deja] : [])]) await jeter($, x)
  return true
}
async function jeter($: $, c: Capture) { if (cle(c.copie).startsWith(cle(dossier()))) { try { await $.fs.remove(c.copie) } catch { /* déjà partie */ } } }

export async function captureFichier($: $, chemin: string, vue?: Vue): Promise<boolean> {
  const { size, mtimeMs } = await $.fs.stat(chemin), marque = `${cle(chemin)}|${Math.round(mtimeMs)}|${size}`
  if (size > 40e6) return false
  const deja = captures.find(x => x.marque === marque)
  let copie = deja?.copie ?? slash((vue ?? (await reduireImage($, chemin)))?.out ?? '') // l'image allégée est déjà une copie
  if (!copie) { copie = nouveau(/\.(\w+)$/.exec(chemin)?.[1]?.toLowerCase() ?? 'png'); await $.fs.write(`${dossier()}/.garder`, ''); await $.fs.copy(chemin, copie) }
  return ajouter($, { titre: slash(chemin).split('/').pop()!, copie, origine: slash(chemin), mtime: Math.round(mtimeMs), marque })
}
export async function capturesOutil($: $, outil: string, args: Record<string, unknown>, resultat: unknown): Promise<boolean> {
  let vu = false
  for (const im of imagesDe(resultat).slice(0, 6)) {
    const marque = `${outil}|${im.base64.length}|${im.base64.slice(-400)}`
    const deja = captures.find(x => x.marque === marque), copie = deja?.copie ?? nouveau(im.ext)
    if (!deja) await $.fs.write(copie, { base64: im.base64 })
    vu = await ajouter($, { titre: titreCapture(outil, args), copie, origine: '', mtime: 0, marque }) || vu
  }
  return vu
}
// les copies des conversations d'avant
export async function nettoyerCaptures($: $) {
  try { for (const x of await $.fs.list(dossier())) if (x.kind === 'file' && Date.now() - x.mtimeMs > 24 * 3600000) await $.fs.remove(`${dossier()}/${x.name}`) } catch { /* pas encore de dossier */ }
}
