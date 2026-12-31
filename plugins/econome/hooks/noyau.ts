// Le noyau : trois tiroirs (etat.ts), et une seule façon de sauver, de retrouver et d'oublier. Un champ rangé dans son tiroir est
// sauvé, vidé et retrouvé tout seul ; avant la 1.0, trois listes tenues à la main en oubliaient sans bruit.
import { E, TIROIRS, type $ } from './etat.ts'
import { noter } from './base.ts'

const geler = (x: unknown): unknown => (x instanceof Map ? { __map: [...x] } : x instanceof Set ? { __set: [...x] } : x)
const degeler = (x: unknown): unknown => {
  const o = x as { __map?: [unknown, unknown][]; __set?: unknown[] } | null
  return o && typeof o === 'object' ? (o.__map ? new Map(o.__map) : o.__set ? new Set(o.__set) : x) : x
}
const gardes = () => Object.keys({ ...TIROIRS.conversation(), ...TIROIRS.contexte() }) as (keyof typeof E)[]
export function photo(): Record<string, unknown> { return { v: 1, t: Date.now(), ...Object.fromEntries(gardes().map(c => [c, geler(E[c])])) } }
export function reprendre(m: Record<string, unknown>) {
  const e = E as unknown as Record<string, unknown>
  // une conversation ouverte avec une version d'avant la 1.0 : seulement ce qui a gardé le même sens
  const sur = m.v === 1 ? gardes() as string[] : ['conv', 'echange', 'finTour', 'projetActif', 'recents', 'design', 'vues', 'travail']
  for (const c of sur) if (m[c] !== undefined) e[c] = degeler(m[c])
}

type Memos = Record<string, Record<string, unknown>>
export async function memoriser($: $) {
  if (!E.actif) return
  try {
    E.sid = await $.session.id() // il change après un /clear
    const m = ((await $.store.get('sessions')) as Memos | undefined) ?? {}
    m[E.sid] = photo()
    await $.store.set('sessions', Object.fromEntries(Object.entries(m).sort((a, b) => Number(b[1].t) - Number(a[1].t)).slice(0, 15)))
  } catch { /* rien */ }
}
export async function memoDe($: $, sid: string) { return (((await $.store.get('sessions')) as Memos | undefined) ?? {})[sid] }

// la conversation vient d'être rangée : rien de ce qui avait été donné n'est encore sous les yeux de Claude
export function contexteVide() { Object.assign(E, TIROIRS.contexte()) }
// /clear : le fil repart de zéro, l'archive continue dans le même fichier
export function oublier() {
  const { conv, echange } = E
  Object.assign(E, TIROIRS.contexte(), TIROIRS.conversation(), { conv, echange, debutEchange: echange })
}
// une pièce qui casse ne casse qu'elle : son erreur va au journal, les autres continuent
export async function sansCasser<X>($: $, nom: string, faire: () => Promise<X> | X): Promise<X | undefined> {
  try { return await faire() } catch (err) { void noter($, `PIÈCE ${nom} en panne : ${String(err instanceof Error ? err.message : err).slice(0, 200)}`); return undefined }
}
