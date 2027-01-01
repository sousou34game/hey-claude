// Les crochets : ce que Claude Code appelle, et la pièce qui y répond. Rien d'autre ici (plan : ../SOMMAIRE.md).
import type { Register } from 'claude-code'
import { E, IMAGE_LUE, RECHERCHE, T, cle, f, fc, slash } from './etat.ts'
import { noter, statut } from './base.ts'
import { reperesAgent, suivreAgent } from './agents.ts'
import { lireEtRepondre, livrer, rechercher, regarder, souvenir } from './annexes.ts'
import { demarrer } from './cartes.ts'
import { agentFini, erreursDeLAgent } from './controles.ts'
import { suiteDeConversation } from './conversation.ts'
import { declarerOutils, menage, prendreRecherchesPerdues, preparer } from './demarrage.ts'
import { commandeEco } from './eco.ts'
import { noterFait, outilToile } from './fil.ts'
import { lecture, alleger, cheminsCourts } from './frein.ts'
import { apres, avant, sortieCourte } from './gestes.ts'
import { noticeCourte, POWERSHELL_COURT } from './hey.ts'
import { resumeEtape } from './journal.ts'
import { messageArrive } from './message.ts'
import { contexteVide, memoriser, oublier, sansCasser } from './noyau.ts'
import { SECOURS, filtrerCompetences, raccourcirMcp } from './textes.ts'
import { finDeTour, mesurerEtape } from './tour.ts'
import { agentParti, agentRendu, brancherVscode, messageVu, pendantOutil, reprendreAttentes } from './vscode/brancher.ts'

type Args = Record<string, unknown>
const pret = () => E.actif && !!E.base
const outil = async <X>(faire: () => Promise<X>) => { if (!pret()) return { deny: 'econome désactivé' }; try { return await faire() } catch (err) { return { deny: `econome : ${err}` } } }

export const register: Register = on => {
  // ───────── la session ─────────
  on('session.start', async ($, e, next) => {
    E.pret = preparer($, e.cwd)
    const r = await next(e)
    await E.pret
    if (!E.off) await $.command.register({ name: 'eco', description: 'Économe · état, on, off, fond on/off, reset, score, toile, carte' })
    if (E.off || !E.actif) return r // claude annexe : ni outils, ni cartes, ni thermostat
    await declarerOutils($)
    const plusTard = (ms: number, nom: string, faire: () => Promise<unknown>) => $.clock.after(ms, () => { if (pret()) void sansCasser($, nom, faire) })
    if (!E.hey && E.projet) plusTard(100, 'cartes', () => demarrer($, e.cwd))
    const perdues = prendreRecherchesPerdues()
    if (perdues.length) plusTard(2000, 'recherches', () => livrer($, `${RECHERCHE} — interrompue par le rechargement du plugin, à relancer si elle est encore utile : ${perdues.map(q => `« ${q.slice(0, 200)} »`).join(' ; ')}`))
    if (!E.actif) return r
    if (!E.hey) plusTard(500, 'attentes', () => reprendreAttentes($))
    plusTard(10000, 'ménage', () => menage($))
    return r
  })
  on('prompt.compose', async ($, e, next) => {
    if (E.pret) await E.pret
    const r = await next(e)
    if (!pret() || E.hey) return r // dans la barre, les règles arrivent avec le premier vrai travail (message.ts)
    return { ...r, sections: [...r.sections, { id: 'econome:regles', text: 'Lis le code par plages utiles. Les sorties abrégées indiquent où retrouver la suite. Mémoire sur demande avec mcp__econome__toile.', scope: 'session' as const }] }
  })
  on('command.run', { command: 'clear' }, async ($, e, next) => {
    const r = await next(e)
    if (!pret()) return r
    oublier()
    E.dernierMessage = ''; E.alertes.clear(); E.aControler.clear()
    await $.fs.write(fc('conclusion'), '')
    await memoriser($); await statut($)
    return r
  })
  on('command.run', { command: 'eco' }, async ($, e) => {
    const text = await commandeEco($, e.args)
    if (E.actif && !E.sid) { await preparer($, E.cwd); await declarerOutils($) }
    return { text, isTextDisplayOnly: true as const }
  })

  // ───────── un message arrive ─────────
  on('prompt.submit', async ($, e, next) => {
    if (E.pret) await E.pret
    if (pret()) messageVu($, e)
    if (!pret() || e.command || e.isMeta || e.origin.kind === 'plugin' || e.origin.kind === 'task-notification') return next(e)
    const ajouts = await sansCasser($, 'message', () => messageArrive($, e.text, !!e.attachments?.length))
    return ajouts?.length ? next({ ...e, context: [...(e.context ?? []), ...ajouts] }) : next(e)
  })

  // ───────── Claude travaille ─────────
  on('turn.start', async ($, e, next) => { if (pret() && e.agentId === undefined) E.tourEnCours = true; return next(e) })
  // chaque étape : le modèle et l'effort choisis pour la demande ; seules les actions et les réponses alimentent la mémoire
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined || !pret()) return yield* next(e)
    E.pasTour++
    E.luEtape = 0
    const effort = E.decision?.effort, model = E.modele, flux = next({ ...e, ...(effort ? { effort } : {}), ...(model ? { model } : {}) })
    for await (const c of flux) yield c
    const r = await flux.result
    const usage = r.usage
    if (usage) await sansCasser($, 'mesure étape', () => mesurerEtape($, usage))
    await sansCasser($, 'journal', () => {
      for (const l of resumeEtape(r.answer, r.toolUses, '')) noterFait(l)
    })
    return r
  })
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    if (e.tool !== 'Read' || !pret() || typeof e.file_path !== 'string') return next(e)
    const chemin = e.file_path
    if (cle(chemin).includes('/econome/vestiaire/')) T.vestiaire.rouverts++
    if (e.agentId !== undefined) return next(e) // ce qu'un agent lit n'est pas dans la conversation principale
    const image = IMAGE_LUE.test(chemin) || /\.(webp|gif)$/i.test(chemin)
    const r = await next(e)
    if (r.deny !== undefined || r.isError) return r
    if (image) E.vues = [slash(chemin), ...E.vues.filter(x => cle(x) !== cle(chemin))].slice(0, 12)
    if (r.result.type!=='text' || r.result.file.notText) return r
    const f = r.result.file
    const part = await sansCasser($, 'lecture', () => lecture(chemin, f.content, f.startLine, f.totalLines, e.limit!==undefined || e.offset!==undefined))
    if (!part) return r
    return { result: { ...r.result, file: { ...f, content: part.content, numLines: part.numLines } }, context: [...(r.context ?? []),part.note] }
  })
  on('tool.call', { tool: 'Glob' }, async ($, e, next) => {
    const r = await next(e)
    if (!pret() || r.deny !== undefined || r.isError) return r
    const l=await cheminsCourts($, r.result.filenames, e.agentId===undefined)
    if (!l) return r
    return {result:{...r.result,filenames:l.filenames,numFiles:l.filenames.length,truncated:true},context:[...(r.context??[]),l.note]}
  })
  on('tool.call', { tool: 'Grep' }, async ($, e, next) => {
    const r = await next(e)
    if (!pret() || r.deny !== undefined || r.isError) return r
    if (!r.result.content) {
      const l=await cheminsCourts($,r.result.filenames,e.agentId===undefined)
      if (!l) return r
      return {result:{...r.result,filenames:l.filenames,numFiles:l.filenames.length},context:[...(r.context??[]),l.note]}
    }
    const content = await alleger($, 'Grep '+e.pattern, r.result.content, e.agentId===undefined, !!e.offset)
    if (!content) return r
    return { result: { ...r.result, content, numLines: content.split('\n').length }, context:r.context }
  })
  on('tool.call', async ($, e, next) => {
    if (!pret()) return next(e)
    const args = e as unknown as Args, shell = e.tool === 'Bash' || e.tool === 'PowerShell'
    if (e.agentId !== undefined) {
      const agent = e.agentId, debut = Date.now(), r = await pendantOutil($, e.tool, args, true, () => next(e))
      if (r.deny !== undefined) return r
      const dire = (await sansCasser($, 'agent', () => suivreAgent($, agent, e.tool, args, debut))) ?? []
      const stdout = shell && !r.isError ? await sortieCourte($, String(args.command ?? ''), r.result, false) : undefined
      const context = dire.length ? [...(r.context ?? []), ...dire] : r.context
      return stdout === undefined ? (dire.length ? { ...r, context } : r) : { result: { ...(r.result as object), stdout } as typeof r.result, context }
    }
    const g = await avant($, e.tool, args)
    const envoi = g.enFond ? ({ ...e, run_in_background: true } as typeof e) : e
    const r = await pendantOutil($, e.tool, envoi as unknown as Args, false, () => next(envoi))
    const { notes, stdout } = await apres($, g, r)
    const stderr = shell && r.deny===undefined && !r.isError && typeof (r.result as {stderr?:unknown})?.stderr==='string'
      ? await alleger($, g.commande+' stderr', (r.result as {stderr:string}).stderr) : undefined
    const context = notes.length ? [...(r.context ?? []), ...notes] : r.context
    if (r.deny !== undefined || (!notes.length && stdout === undefined && stderr === undefined)) return r
    return stdout === undefined && stderr === undefined ? { ...r, context } : { result: { ...(r.result as object), ...(stdout===undefined?{}:{stdout}), ...(stderr===undefined?{}:{stderr}) } as typeof r.result, context }
  })
  on('tool.call', { tool: 'mcp__econome__toile' }, async ($, e) => outil(() => outilToile($, e as unknown as Args)))
  on('tool.call', { tool: 'mcp__econome__lire_et_repondre' }, async ($, e) => outil(() => lireEtRepondre($, e as unknown as Args)))
  on('tool.call', { tool: 'mcp__econome__regarder' }, async ($, e) => outil(() => regarder($, e as unknown as Args)))
  on('tool.call', { tool: 'mcp__econome__rechercher' }, async ($, e) => outil(() => rechercher($, e as unknown as Args)))
  on('tool.call', { tool: 'mcp__econome__souvenir' }, async ($, e) => outil(() => souvenir($, e as unknown as Args)))

  // ───────── la conversation se range : pas de résumé, la toile a déjà tout (conversation.ts) ─────────
  on('session.compact', async ($, e, next) => {
    if (!pret() || e.agentId !== undefined) return next(e)
    if (e.trigger === 'precompute') return { skip: 'econome range la conversation sans résumé' }
    try { return await suiteDeConversation($, e.messages, e.trigger, e.instructions) } catch (err) {
      T.compaction.echecs++
      contexteVide() // le résumé n'aura ni règles ni toile : le prochain message les redonnera
      await noter($, `RANGEMENT en panne (${e.trigger}) : ${String(err instanceof Error ? err.stack ?? err.message : err).slice(0, 400)}`)
      return next({ ...e, instructions: [e.instructions, SECOURS].filter(Boolean).join('\n\n') }) // secours : Claude Code résume lui-même
    }
  })
  on('turn.complete', async ($, e, next) => {
    if (!pret()) return next(e)
    if (e.agentId === undefined) E.tourEnCours = false
    else if (e.reason !== 'answer') { agentFini(e.agentId); agentRendu($, e.agentId, 'arrete') } // arrêté sans rapport : ses erreurs reviennent à la conversation
    const r = await next(e)
    if (!pret()) return r
    await sansCasser($, 'fin de tour', () => finDeTour($, e.agentId === undefined, e.reason, e.reason === 'answer' ? e.answer : '', e.usage, e.usage?.model))
    return r
  })

  // ───────── les sous-agents ─────────
  on('agent.spawn', async ($, e, next) => {
    if (!pret() || e.resume) return next(e)
    const plus = await sansCasser($, 'agent', () => reperesAgent($, e.subagentType))
    const r = await next(plus ? { ...e, prompt: `${e.prompt}\n\n---\n${plus}` } : e)
    if (r.deny === undefined) { noterFait(`agent ${e.subagentType} lancé : ${e.description}`); agentParti($, r.agentId, e.subagentType, e.description) }
    return r
  })
  on('agent.report', async ($, e, next) => {
    const r = await next(e)
    if (!pret()) return r
    agentRendu($, e.agentId, e.status === 'completed' ? 'fini' : e.status === 'failed' ? 'echec' : 'arrete')
    if (r.consumed !== undefined) return r
    noterFait(`rapport de l'agent ${e.subagentType} (${e.status}) : ${e.text.replace(/\s+/g, ' ').slice(0, 600)}`)
    const erreurs = await erreursDeLAgent($, e.agentId)
    if (!erreurs) return r
    await noter($, `CONTROLE joint au rapport de l'agent ${e.subagentType}`)
    return { ...r, text: `${r.text}\n\n---\n${erreurs}\nCes erreurs sont dans le code rendu par l'agent : corrige-les avant de t'appuyer dessus.` }
  })

  // ───────── textes fixes, relus à chaque étape : allégés ─────────
  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    if (E.pret) await E.pret // les pièces jointes peuvent passer avant la fin de session.start
    const r = await next(e)
    return E.actif && typeof r.text === 'string' ? { ...r, text: filtrerCompetences(r.text) } : r
  })
  on('prompt.attachment', { type: 'mcp_instructions_delta' }, async ($, e, next) => {
    if (E.pret) await E.pret
    const r = await next(e)
    return E.actif && typeof r.text === 'string' ? { ...r, text: raccourcirMcp(r.text) } : r
  })
  on('tool.describe', async ($, e, next) => {
    const r=await next(e)
    if (!E.actif || !E.embarque || e.provider?.tier!=='core' || e.provider.plugin!=='engine' ||
        e.isDeferred || e.description!==r.description || r.breakPromptCache) return r
    const description=noticeCourte(e.tool,r.description)
    if (description===r.description) return r
    E.noticesCourtes.add(e.tool)
    return {...r,description}
  })
  on('tool.describe', { tool: 'PowerShell' }, async ($, e, next) => {
    if (E.pret) await E.pret
    const r = await next(e)
    return E.actif && E.hey ? { ...r, description: POWERSHELL_COURT } : r
  })

  brancherVscode(on) // sonnette, autorisations, carte au-dessus de la saisie
}
