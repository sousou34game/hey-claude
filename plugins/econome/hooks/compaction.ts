// La compaction en pyramide : en fin de tour, pendant que l'utilisateur lit, ou juste avant que le cache n'expire.
import { E, T, k, type $ } from './etat.ts'
import { noter, popup, stats, statut } from './base.ts'
import { pyramide } from './textes.ts'

export async function cheminTranscript($: $) {
  try {
    const id = await $.session.id()
    const racine = `${E.home}/.claude/projects`
    for (const d of await $.fs.list(racine)) {
      if (d.kind === 'dir' && (await $.fs.exists(`${racine}/${d.name}/${id}.jsonl`))) return `${racine}/${d.name}/${id}.jsonl`
    }
  } catch { /* chemin inconnu */ }
  return ''
}

export async function compterCompaction($: $, trigger: string, avant?: number, apres?: number) {
  const s = await stats($)
  s.compactions = (s.compactions ?? 0) + 1
  await $.store.set(E.mesure, s)
  T.compaction.ok++
  if (avant && apres) T.compaction.gagne += avant - apres
  await noter($, `COMPACT ${trigger} ${avant ? k(avant) : '?'}→${apres ? k(apres) : '?'}`)
  await popup($, {
    genre: 'compact', titre: 'Contexte résumé en pyramide',
    texte: avant && apres ? `${k(avant)} → ${k(apres)} tokens · −${Math.round(100 * (1 - apres / avant))} % à relire à chaque appel` : 'les vieux échanges condensés, le récent gardé précis',
    avant, apres,
  }, 12000)
}

// n°1 + n°2 : en VS Code (session SDK), $.session.compact est refusé. /compact passe par la file des commandes,
// exécutée dès que la session est au repos : pas de boucle de réessai, jamais plus de COMPACT_ATTENTE d'attente.
const COMPACT_ATTENTE = 180000
export async function compacter($: $, tokens: number, origine: string) {
  if (E.compactEnCours) return false
  E.compactEnCours = true
  try {
    if (!E.hey) $.ui.status(`éco · contexte ${k(tokens)} → compaction en pyramide…`)
    const instructions = pyramide(await cheminTranscript($), !!E.design)
    E.compteParHook = false
    const fini = await Promise.race([
      $.command.run({ command: 'compact', args: instructions }).then(() => true),
      $.clock.sleep(COMPACT_ATTENTE).then(() => false),
    ])
    if (!fini) { T.compaction.echecs++; await noter($, `COMPACTION trop longue (${origine}) : message renvoyé sans attendre`); return false }
    if (!E.compteParHook) await noter($, `COMPACT ${origine} (via /compact)`)
    E.sommaireAJoindre = true
    return true
  } catch (err) {
    T.compaction.echecs++
    await noter($, `COMPACTION ÉCHOUÉE (${origine}) : ${String(err instanceof Error ? err.message : err).slice(0, 200)}`)
    return false
  } finally {
    E.compactEnCours = false
    await statut($)
  }
}
