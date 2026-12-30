// Petits services partagés : fichiers, journal, statut, popups, compteurs sauvegardés.
import { atom, update } from 'claude-code'
import type { Popup, GenrePopup } from '../types'
import { E, T, ajouter, json, poserT, thermoVide, vieillir, statsVides, k, f, PALIER_SECU, VERSION, VESTIAIRE_PLAFOND, type $, type Memo, type Stats, type Thermo } from './etat.ts'

// ───────── popups : une petite carte au-dessus de la zone de saisie, qui s'efface seule ─────────
const POPUP = atom({ plugin: 'econome', key: 'popup' } as const, null)
export const LOOK: Record<GenrePopup, { icone: string; couleur: string }> = {
  lecon: { icone: '🧠', couleur: 'claude' },
  compact: { icone: '🗜️', couleur: 'success' },
  carnet: { icone: '📒', couleur: 'warning' },
  lecons: { icone: '🎓', couleur: 'claude' },
  copilote: { icone: '🧭', couleur: 'suggestion' },
  controle: { icone: '🔎', couleur: 'warning' },
  sonnette: { icone: '🔔', couleur: 'claude' },
}
let popupId = 0
export async function popup($: $, p: Omit<Popup, 'id'>, ms = 9000) {
  if (E.hey) return
  const id = ++popupId
  await update($, POPUP, () => ({ ...p, id }))
  $.clock.after(ms, () => { void update($, POPUP, cur => (cur?.id === id ? null : cur)) })
}
export async function memoriser($: $) {
  if (!E.sid || !E.actif) return
  try {
    const m = ((await $.store.get('sessions')) as Record<string, Memo> | undefined) ?? {}
    m[E.sid] = { conv: E.conv, decision: E.decision, finTour: E.finTour, projetActif: E.projetActif, t: Date.now(), echange: E.echange, recents: E.recents, demande: E.derniereDemande, recherches: E.recherches, design: E.design, methodeDonnee: E.methodeDonnee, vues: E.vues, travail: E.travail, reglesDonnees: E.reglesDonnees, page: E.page, pageLue: [...E.pageLue] }
    await $.store.set('sessions', Object.fromEntries(Object.entries(m).sort((a, b) => b[1].t - a[1].t).slice(0, 15)))
  } catch { /* rien */ }
}

// ───────── outils avec $ ─────────
export async function lire($: $, p: string) { try { return String(await $.fs.read(p)) } catch { return '' } }
export async function stats($: $): Promise<Stats> { return ((await $.store.get(E.mesure)) as Stats | undefined) ?? statsVides() }
export const cleThermo = () => (E.test ? 'thermostat-test' : 'thermostat')
// D8 : plusieurs sessions (et les annexes) écrivent le même thermostat : on ajoute nos deltas à la valeur stockée
let Tbase: Thermo = thermoVide()
const cloner = <X,>(x: X): X => JSON.parse(JSON.stringify(x)) as X
function fusion(stocke: unknown, base: unknown, local: unknown): unknown {
  if (typeof local === 'number') return (typeof stocke === 'number' ? stocke : 0) + local - (typeof base === 'number' ? base : 0)
  if (local && typeof local === 'object') {
    const o: Record<string, unknown> = { ...((stocke && typeof stocke === 'object' ? stocke : {}) as Record<string, unknown>) }
    for (const [c, v] of Object.entries(local)) o[c] = fusion((stocke as Record<string, unknown> | undefined)?.[c], (base as Record<string, unknown> | undefined)?.[c], v)
    return o
  }
  return local
}
export async function sauverThermo($: $) {
  if (!E.actif) return
  try {
    const stocke = (await $.store.get(cleThermo())) as Thermo | undefined
    poserT({ ...thermoVide(), ...(fusion(stocke ?? thermoVide(), Tbase, T) as Thermo) })
    if (stocke?.depuis) T.depuis = stocke.depuis
    T.vestiaire.seuil = Math.max(5000, Math.min(VESTIAIRE_PLAFOND, T.vestiaire.seuil))
    vieillir()
    Tbase = cloner(T)
    await $.store.set(cleThermo(), T)
  } catch { /* rien */ }
}
export async function suivreCout($: $, s: Stats) {
  const c = (await $.session.usage()).cost?.usd ?? 0
  if (c >= E.dernierCout) s.usd += c - E.dernierCout
  E.dernierCout = c
}
export async function statut($: $) {
  if (E.hey) return // la barre a son propre affichage : ce texte y apparaîtrait comme une phrase de Claude
  const u = await $.session.usage()
  const h5 = u.rateLimits.find(r => r.kind === 'five_hour')
  const quota = h5 ? ` · 5h ${h5.percentUsed}%` : ''
  const d = E.decision
  const ctx = u.context.tokens ?? 0
  const plein = Math.min(5, Math.round((ctx / PALIER_SECU) * 5))
  const jauge = ctx ? ` · ${'▰'.repeat(plein)}${'▱'.repeat(5 - plein)} ${k(ctx)}` : ''
  $.ui.status(E.actif ? `${E.design ? 'éco · design' : 'éco'} · ${d ? d.effort : 'auto'}${jauge}${quota}` : `éco off${quota}`)
}
// écritures du journal en file : deux noter() simultanés se relisaient puis s'écrasaient (lignes perdues)
let fileJournal: Promise<void> = Promise.resolve()
export function noter($: $, ligne: string): Promise<void> {
  const horodatee = `${new Date().toISOString().slice(0, 19)} v${VERSION} ${E.conv.slice(-8)} ${ligne}\n`
  fileJournal = fileJournal.then(async () => {
    const journal = (await lire($, f('journal.log'))).split('\n').slice(-4000).join('\n')
    await $.fs.write(f('journal.log'), journal + horodatee)
  }).catch(() => {})
  return fileJournal
}
// petit appel de fond qui rend du JSON ; compté dans la mesure
export async function appelPetit($: $, systeme: string, prompt: string, modele: string, maxTokens: number, timeoutMs = 20000) {
  return json<Record<string, unknown>>(await demander($, systeme, prompt, modele, maxTokens, timeoutMs))
}
export async function demander($: $, systeme: string, prompt: string, modele: string, maxTokens: number, timeoutMs: number, effort: 'low' | 'medium' = 'low') {
  const rep = await $.model.complete({ model: modele, system: [{ text: systeme, cache: true }], prompt, maxTokens, effort, timeoutMs })
  const s = await stats($)
  if (rep.isAnswered) ajouter(s.routeur, rep.usage)
  await suivreCout($, s)
  await $.store.set(E.mesure, s)
  if (!rep.isAnswered) throw new Error(rep.reason)
  return rep.text
}
export async function lancerNode($: $, args: string[], timeoutMs = 120000) {
  const r = await $.process.run([E.node, ...args], { timeoutMs })
  const derniere = r.stdout.trim().split(/\r?\n/).pop() ?? ''
  return JSON.parse(derniere) as Record<string, unknown>
}
export function chargerThermo(x: Thermo) { poserT(x); Tbase = cloner(x) }
