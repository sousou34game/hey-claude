// Hors de la barre (VS Code, terminal) : la fenêtre des longs travaux, les captures montrées, la sonnette, la carte au-dessus de la saisie.
// Hey Claude fait déjà tout cela lui-même : rien d'ici n'y tourne.
import { atom, read } from 'claude-code'
import type { Register, RenderElement } from 'claude-code'
import { E, IMAGE_LUE, k, slash, type $ } from '../etat.ts'
import { LOOK } from '../base.ts'
import { accorder, commandeEnFond, commencer, finParNotification, finir, retirerAnnonce, suivreOutil, suspendreOutils, voiler, voirFichier, voirResultat } from './attentes.ts'
import { noterFond, outilSonner, sonner } from './sonnette.ts'
export { reprendreAttentes } from './attentes.ts'

// même valeur que dans base.ts : le moteur veut la voir déclarée dans le fichier qui la lit
const POPUP = atom({ plugin: 'econome', key: 'popup' } as const, null)
const ici = () => E.actif && !!E.base && !E.hey

// ───────── appelées par register.ts : un évènement n'a droit qu'à un crochet par plugin ─────────
export function messageVu($: $, e: { text: string; command?: unknown; isMeta?: boolean; origin: { kind: string } }) {
  if (!ici()) return
  if (e.origin.kind === 'task-notification') finParNotification($, e.text)
  else if (!e.command && !e.isMeta && e.origin.kind !== 'plugin') retirerAnnonce($) // il est là
}
export async function pendantOutil<X extends { deny?: string; isError?: boolean; result?: unknown }>($: $, nom: string, args: Record<string, unknown>, agent: boolean, faire: () => Promise<X>): Promise<X> {
  if (!ici()) return faire()
  const attendu = !agent && (nom === 'AskUserQuestion' || nom === 'ExitPlanMode')
  if (attendu) void sonner($, 'besoin', nom === 'ExitPlanMode' ? 'Un plan attend ton accord' : `Une question t’attend : ${JSON.stringify(args.questions ?? '').match(/"question":"([^"]+)"/)?.[1] ?? ''}`)
  const cwd = nom === 'Bash' || nom === 'PowerShell' ? slash(await $.session.cwd()) : ''
  const suivi = agent ? undefined : suivreOutil($, nom, args, cwd)
  const voile = nom.startsWith('mcp__pilote__') ? await voiler($) : undefined
  let r: X
  try { r = await faire() } finally { suivi?.(); voile?.() }
  if (attendu) retirerAnnonce($) // il a répondu
  if (r.deny !== undefined) return r
  const chemin = String(args.file_path ?? '')
  if (nom === 'Read' && !r.isError && (IMAGE_LUE.test(chemin) || /\.(webp|gif)$/i.test(chemin))) voirFichier($, chemin)
  else voirResultat($, nom, args, r.result)
  if (cwd) commandeEnFond($, r, args, cwd, agent)
  return r
}
export function agentParti($: $, id: string | undefined, type: string, description: string) { if (ici() && id) commencer($, { id, genre: 'agent', description, cleHabitude: `agent ${type}` }) }
export function agentRendu($: $, id: string, etat: 'fini' | 'echec' | 'arrete') { if (ici()) finir($, id, etat) }

export function brancherVscode(on: Parameters<Register>[0]) {
  on('tool.call', { tool: 'mcp__econome__sonner' }, async ($, e) => { try { return await outilSonner($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })
  // une autorisation ou un formulaire attend l'utilisateur ; ce qui tourne encore quand Claude s'arrête
  on('classic.UserPromptSubmit', async ($, e, next) => { E.permissions = e.permission_mode ?? E.permissions; return next(e) })
  on('classic.PermissionRequest', async ($, e, next) => { if (ici()) { suspendreOutils(); void sonner($, 'besoin', `Autorisation demandée : ${e.tool_name}`) } return next(e) })
  on('classic.Elicitation', async ($, e, next) => { if (ici()) void sonner($, 'besoin', `Une information t’est demandée : ${e.message}`); return next(e) })
  on('classic.Stop', async ($, e, next) => {
    E.permissions = e.permission_mode ?? E.permissions
    if (ici()) { noterFond(e.background_tasks, e.session_crons?.length ?? 0); accorder($, e.background_tasks, e.transcript_path) }
    return next(e)
  })
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const p = await read($, POPUP)
    if (!p) return next(e)
    const { Box, Text, Progress } = $.ui.resolve(e)
    const { icone, couleur } = LOOK[p.genre]
    const barre = p.avant && p.apres
      ? h(Progress, { label: 'contexte', value: p.apres, max: p.avant, valueText: `${k(p.avant)} → ${k(p.apres)}`, color: couleur })
      : null
    return h(Box, { borderStyle: 'round', borderColor: couleur, paddingX: 1, flexDirection: 'column' },
      h(Box, { flexDirection: 'row', gap: 1 },
        h(Text, { color: couleur, bold: true }, `${icone} ${p.titre}`),
        h(Text, { dimColor: true, wrap: 'truncate-end' }, p.texte),
      ),
      barre,
    ) as RenderElement
  })
}
