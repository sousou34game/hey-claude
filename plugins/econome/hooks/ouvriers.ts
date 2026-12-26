// L'ouvrier : un sous-agent Sonnet pour les tâches mécaniques, en arrière-plan. Jamais le visuel, la création ni le code source.
import type { AgentSpawnInput } from 'claude-code'
import { E, SONNET, T, f, projetCourant, type $ } from './etat.ts'
import { noter } from './base.ts'
import { lireChantier, noterFait } from './chantier.ts'
import { sections } from './carnet.ts'
import { OUVRIER, OUVRIER_QUAND, pourOuvrier } from './textes.ts'

export const OUVRIER_TYPE = 'econome:ouvrier'
const EN_MEME_TEMPS = 4
const OUBLIE_MS = 60 * 60000

export async function declarerOuvrier($: $) {
  await $.agent.register({
    name: 'ouvrier', description: OUVRIER_QUAND, prompt: OUVRIER, model: SONNET, effort: 'medium', maxTurns: 80,
    tools: ['Bash', 'PowerShell', 'Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'], background: true, omitClaudeMd: true,
  })
}
export async function preparerOuvrier($: $, e: AgentSpawnInput): Promise<{ deny: string } | { prompt: string }> {
  for (const [a, o] of E.ouvriers) if (Date.now() - o.t > OUBLIE_MS) E.ouvriers.delete(a)
  if (E.ouvriers.size >= EN_MEME_TEMPS) return { deny: `econome : déjà ${E.ouvriers.size} ouvriers au travail (${[...E.ouvriers.values()].map(o => o.quoi).join(' ; ')}). Attends qu'un d'eux rende son rapport, ou regroupe cette tâche avec une autre.` }
  const nom = projetCourant()
  const carte = nom ? f(`cartes/${nom}.md`) : ''
  return {
    prompt: pourOuvrier(e.prompt, {
      projet: E.projetActif || nom, carte: carte && (await $.fs.exists(carte)) ? carte : '',
      chantier: sections(await lireChantier($), ['Objectif', 'Décisions', 'Pièges'], 2200),
      atelier: f('outils'), outils: E.outils.split('\n').filter(l => l.startsWith('- ') && !l.startsWith('- recette')).map(l => l.slice(0, 130)).join('\n').slice(0, 3000),
    }),
  }
}
export async function ouvrierLance($: $, id: string, quoi: string) {
  E.ouvriers.set(id, { t: Date.now(), quoi })
  T.ouvriers.lances++
  noterFait(`ouvrier lancé : ${quoi}`)
  await noter($, `OUVRIER lancé « ${quoi.slice(0, 80)} »`)
}
export async function ouvrierFini($: $, id: string, etat: string, rapport: string) {
  const o = E.ouvriers.get(id)
  E.ouvriers.delete(id)
  T.ouvriers.finis++
  if (o) T.ouvriers.ms += Date.now() - o.t
  noterFait(`rapport de l'ouvrier « ${o?.quoi ?? '?'} » (${etat}) : ${rapport.replace(/\s+/g, ' ').slice(0, 600)}`)
  await noter($, `OUVRIER ${etat} « ${(o?.quoi ?? '?').slice(0, 80)} » ${o ? Math.round((Date.now() - o.t) / 1000) + ' s' : ''}`)
}
