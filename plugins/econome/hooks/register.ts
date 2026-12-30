// Les hooks : ce que Claude Code appelle. Le travail est dans les autres modules (plan : ../SOMMAIRE.md).
import { atom, read } from 'claude-code'
import type { Register, RenderElement } from 'claude-code'
import { EXTENSIONS, planFichier } from './carte.ts'
import { dureeHabituelle, peutEcrire, plagesDe, rechercheSansFin, sansHeredoc, signature, dossiersDe } from './reperes.ts'
import { attenteLongue, court, decider, rang, trivial } from './decision.ts'
import { CONTROLE, E, IMAGE_LUE, LECTURE_DEBUT, LECTURE_GROSSE, R, RECHERCHE, T, cle, copiloteAllume, f, fc, k, lectureAllumee, nomProjet, slash } from './etat.ts'
import { LOOK, lancerNode, lire, memoriser, noter, popup, statut } from './base.ts'
import { filtrerCompetences, pyramide, raccourcirMcp, regles } from './textes.ts'
import { demarrer, donnerPage, projetsConnus, racineDe, reperesDuProjet, retenirDuree, retenirPlages, toucher, touchesParScript } from './cartes.ts'
import { consolider, leconDuMessage, recettes } from './lecons.ts'
import { estInterface, lusParCat, rappelManquants, sommaireFichier } from './page.ts'
import { copilote, utiliserCopilote } from './copilote.ts'
import { lireEtRepondre, livrer, rechercher, regarder, souvenir } from './annexes.ts'
import { coach } from './coach.ts'
import { METHODE_DESIGN, demandeDesign, fichierDeStyle, projetNomme, propre, suiteDesign, DESIGN_TIENT } from './design.ts'
import { lireChantier, majChantier, noterFait } from './chantier.ts'
import { resumeEtape } from './carnet.ts'
import { oublier, rappel, rendreKit, retrouvailles } from './memoire.ts'
import { cheminTranscript, compterCompaction } from './compaction.ts'
import { agentFini, alertesADire, erreursDeLAgent, nouveauTourControles } from './controles.ts'
import { OUVRIER_TYPE, declarerOuvrier, ouvrierFini, ouvrierLance, preparerOuvrier } from './ouvriers.ts'
import { conclusionPrecedente, finDeTour } from './tour.ts'
import { alleger, reperesAgent, suivreAgent } from './agents.ts'
import { noterFond, outilSonner, sonner } from './sonnette.ts'
import { commandeEco } from './eco.ts'
import { accorder, commandeEnFond, commencer, finParNotification, finir, reprendreAttentes, retirerAnnonce, suivreOutil, suspendreOutils, voiler, voirFichier, voirResultat } from './attentes.ts'
import { POWERSHELL_COURT, demandeSuite, dernierChantier, donnerRegles, modeleDeTravail } from './hey.ts'
import { declarerOutils, installerAtelier, prendreRecherchesPerdues, preparer, scoreEnFond, versionPlusRecente } from './demarrage.ts'

// même valeur que dans base.ts : le moteur veut la voir déclarée dans le fichier qui la lit
const POPUP = atom({ plugin: 'econome', key: 'popup' } as const, null)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    E.pret = preparer($, e.cwd)
    const r = await next(e)
    await E.pret
    if (E.off) return r // annexe → ni outils, ni cartes, ni thermostat
    await declarerOutils($)
    if (E.actif) { try { await declarerOuvrier($) } catch (err) { await noter($, `OUVRIER non déclaré : ${String(err).slice(0, 200)}`) } }
    // node pour les scripts de fond
    try { const w = await $.process.run(['where', 'node'], { timeoutMs: 5000 }); const p = w.stdout.split(/\r?\n/)[0]?.trim(); if (p) E.node = p } catch { /* node du PATH */ }
    $.clock.after(100, () => { void demarrer($, e.cwd) })
    $.clock.after(1500, () => { void installerAtelier($).catch(err => $.ui.log(`econome: atelier : ${err}`)) })
    const perdues = prendreRecherchesPerdues()
    if (perdues.length) $.clock.after(2000, () => { void livrer($, `${RECHERCHE} — interrompue par le rechargement du plugin, à relancer si elle est encore utile : ${perdues.map(q => `« ${q.slice(0, 200)} »`).join(' ; ')}`) })
    if (E.actif) {
      $.clock.after(500, () => { void reprendreAttentes($).catch(err => $.ui.log(`econome: attentes : ${err}`)) })
      $.clock.after(3000, () => { void consolider($) })
      $.clock.after(20000, () => { void lancerNode($, [`${E.scripts}/souvenirs.mjs`, 'index', `${E.home}/.claude/projects`, f('souvenirs')], 180000).catch(() => {}) })
      $.clock.after(60000, () => { void recettes($) })
      $.clock.after(120000, () => { void scoreEnFond($) })
    }
    return r
  })

  on('prompt.compose', async ($, e, next) => {
    if (E.pret) await E.pret
    const r = await next(e)
    if (!E.actif || !E.base || E.hey) return r // dans la barre, les règles arrivent avec le premier vrai travail (hey.ts)
    return { ...r, sections: [...r.sections, { id: 'econome:regles', text: regles(`${E.base}/cartes`, `${E.base}/outils`, E.outils, E.lecons), scope: 'session' as const }] }
  })

  // nouveau message : l'effort est choisi sur place, sans appel à un modèle ; copilote et leçon travaillent à côté
  on('prompt.submit', async ($, e, next) => {
    const o = e.origin
    if (!E.actif || !E.base) return next(e)
    if (o.kind === 'plugin' && o.name === $.plugin.name) {
      if (!e.text.startsWith(RECHERCHE) && !e.text.startsWith(CONTROLE)) return next(e)
      const plus = E.tourEnCours ? [] : await retrouvailles($)
      return plus.length ? next({ ...e, context: [...(e.context ?? []), ...plus] }) : next(e)
    }
    if (o.kind === 'task-notification') finParNotification($, e.text)
    if (e.command || e.isMeta || o.kind === 'plugin' || o.kind === 'task-notification') return next(e)

    retirerAnnonce($) // il est là
    void versionPlusRecente($)
    const tour = ++E.tourId
    E.debutDemande = Date.now(); E.finSonnee = false
    const avantProjet = E.carnet
    E.dernierMessage = E.dernierMessage ? `${E.dernierMessage}\n\n${e.text}` : e.text // envoyé en plein travail : les deux demandes comptent
    if (!trivial(propre(e.text))) E.derniereDemande = propre(e.text).slice(0, 6000)
    if (!E.tourEnCours) { E.debutTour = Date.now(); E.pasTour = 0; nouveauTourControles() }
    const [conclusion, chantier, u] = await Promise.all([conclusionPrecedente($), lireChantier($), $.session.usage()])
    const ecrit = propre(e.text), design = demandeDesign(ecrit), dejaDesign = E.design > 0
    // v0.12 : dans la barre, une petite question ne déclenche rien : ni règles, ni carnet, ni petits modèles
    if (E.hey && !E.travail) {
      E.travail = design || modeleDeTravail(await $.session.model())
      const fil = !E.reglesDonnees && E.echange === 0 && demandeSuite(ecrit) ? await dernierChantier($) : []
      if (!E.travail) { E.decision = undefined; const plus = [...(await retrouvailles($)), ...fil]; return plus.length ? next({ ...e, context: [...(e.context ?? []), ...plus] }) : next(e) }
      await noter($, `HEY chantier « ${ecrit.slice(0, 80).replace(/\n/g, ' ')} »`)
      E.filHey = fil
    }
    // v0.9 : mode design, dès que le travail touche à ce qu'il voit
    E.design = suiteDesign(E.design, { design, neutre: trivial(ecrit) || court(ecrit) })
    if (E.design && !dejaDesign) {
      void noter($, `DESIGN allumé « ${ecrit.slice(0, 80).replace(/\n/g, ' ')} »`)
      void popup($, { genre: 'carnet', titre: 'Mode design', texte: 'tout le CSS lu, le reste en sommaire, réflexion maximale' })
    } else if (!E.design && dejaDesign) { E.methodeDonnee = false; void noter($, 'DESIGN éteint') }
    const d = E.decision = decider(e.text, E.decision, { images: !!e.attachments?.length, design: E.design > 0, enCours: E.tourEnCours })
    void noter($, `DECISION ${d.effort} ctx=${u.context.tokens ?? 0} « ${ecrit.slice(0, 60).replace(/\n/g, ' ')} » → ${d.raison}`)
    if (conclusion) await $.fs.write(fc('conclusion'), '')

    const vraiTravail = !trivial(ecrit) && ecrit.length > 12 && !(court(ecrit) && d.raison.startsWith('message court'))
    if (vraiTravail && rang(d.effort) >= rang('high') && copiloteAllume()) {
      $.clock.after(0, () => { void copilote($, e.text, chantier || avantProjet).then(c => { if (c && E.tourId === tour) E.copieEnAttente = c }).catch(err => $.ui.log(`econome: copilote : ${err}`)) })
    }
    if (!trivial(ecrit)) $.clock.after(0, () => { void leconDuMessage($, ecrit, conclusion, chantier) })
    void statut($)

    const ajouts = [...donnerRegles(), ...E.filHey, ...(await retrouvailles($))]
    E.filHey = []
    // le projet qu'il nomme : son carnet et ses leçons tout de suite, sans attendre la première modification
    if (E.hey && !design) { try { const rac = projetNomme(ecrit, await projetsConnus($)); if (rac) ajouts.push(...(await reperesDuProjet($, nomProjet(rac)))) } catch (err) { $.ui.log(`econome: projet : ${err}`) } }
    if (E.carnet) {
      const carnet = E.carnet
      E.carnet = ''
      void popup($, { genre: 'carnet', titre: `Reprise de ${E.projet}`, texte: carnet.replace(/^\([^)]*\)\s*/, '').replace(/^## Objectif\s*/, '').slice(0, 160) })
      ajouts.push(`Carnet de chantier du projet ${E.projet} (plugin econome, état laissé à la dernière session — à ignorer si le message parle d'autre chose) :\n${carnet}`)
    }
    if (design) {
      // ses règles et ses refus sur ce projet, AVANT de dessiner (avant : seulement après la première modification)
      try { const rac = projetNomme(ecrit, await projetsConnus($))
        if (rac) ajouts.push(...(await reperesDuProjet($, nomProjet(rac))))
        // la page dont il parle : tout son CSS et le sommaire de ce qu'elle affiche
        ajouts.push(...(await donnerPage($, rac || E.projetActif || (E.projets.length === 1 ? E.projets[0]! : ''), ecrit))) } catch (err) { $.ui.log(`econome: design : ${err}`) }
      if (!E.methodeDonnee) { E.methodeDonnee = true; ajouts.push(METHODE_DESIGN) }
    }
    ajouts.push(...alertesADire()) // erreurs trouvées après la dernière réponse, pas encore dites
    void memoriser($)
    return ajouts.length ? next({ ...e, context: [...(e.context ?? []), ...ajouts] }) : next(e)
  })

  on('session.compact', async ($, e, next) => {
    if (!E.actif || e.agentId !== undefined || !E.base) return next(e)
    if (e.trigger === 'precompute') return next(e)
    const deja = (e.instructions ?? '').includes('RÉSUMÉ EN PYRAMIDE')
    const consignes = deja ? '' : pyramide(await cheminTranscript($), !!E.design)
    const r = await next(deja ? e : { ...e, instructions: e.instructions ? `${e.instructions}\n\n${consignes}` : consignes })
    if (r.skip === undefined) {
      E.compteParHook = true
      E.sommaireAJoindre = true
      // ce qui était lu avant n'est plus dans le contexte
      E.lus.clear(); E.demandesEntieres.clear()
      E.pageLue.clear(); E.pageRappelee = false
      E.methodeDonnee = false
      E.reglesDonnees = false
      if (E.tourEnCours) await rendreKit($, r.tokensBefore ?? 100000) // en plein travail : tout de suite, sans attendre le prochain message
      await compterCompaction($, e.trigger, r.tokensBefore, r.tokensAfter)
    }
    return r
  })

  // effort du message, remonté après une erreur ; ce que l'étape a dit et fait va au carnet
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined || !E.actif || !E.base) return yield* next(e)
    E.pas++; E.pasTour++
    const d = E.decision
    let effort = d?.effort
    if (effort && e.index > 0 && E.etape.erreur && rang(effort) < rang('high')) { effort = 'high'; T.effort.montees++ }
    E.etape = { n: 0, erreur: false, trivial: true }
    const r = yield* next(effort ? { ...e, effort } : e)
    try {
      for (const l of resumeEtape(r.answer, r.toolUses)) noterFait(l)
      if (r.toolUses.length && ++E.pasChantier >= R.CHANTIER_PAS) void majChantier($, { demande: E.derniereDemande, reponse: '', fichiers: [...E.tourFichiers] }) // long travail : le carnet suit
    } catch (err) { $.ui.log(`econome: carnet : ${err}`) }
    return r
  })

  // l'ouvrier part avec les repères du chantier ; son rapport est compté. Pour tous les agents : départ et rapport au carnet
  on('agent.spawn', async ($, e, next) => {
    if (!E.actif || !E.base || e.resume) return next(e)
    if (e.subagentType !== OUVRIER_TYPE) {
      const plus = await reperesAgent($, e.subagentType)
      const r = await next(plus ? { ...e, prompt: `${e.prompt}\n\n---\n${plus}` } : e)
      if (r.deny === undefined) {
        noterFait(`agent ${e.subagentType} lancé : ${e.description}`)
        if (r.agentId) commencer($, { id: r.agentId, genre: 'agent', description: e.description, cleHabitude: `agent ${e.subagentType}` })
      }
      return r
    }
    const p = await preparerOuvrier($, e)
    if ('deny' in p) return p
    const r = await next({ ...e, prompt: p.prompt, background: true })
    if (r.deny === undefined && r.agentId) {
      commencer($, { id: r.agentId, genre: 'agent', description: e.description, cleHabitude: `ouvrier ${e.description}` })
      await ouvrierLance($, r.agentId, e.description)
    }
    return r
  })
  on('agent.report', async ($, e, next) => {
    const r = await next(e)
    finir($, e.agentId, e.status === 'completed' ? 'fini' : e.status === 'failed' ? 'echec' : 'arrete')
    if (!E.actif || !E.base || r.consumed !== undefined) return r
    if (e.subagentType === OUVRIER_TYPE) await ouvrierFini($, e.agentId, e.status, e.text)
    else noterFait(`rapport de l'agent ${e.subagentType} (${e.status}) : ${e.text.replace(/\s+/g, ' ').slice(0, 600)}`)
    const erreurs = await erreursDeLAgent($, e.agentId)
    if (!erreurs) return r
    await noter($, `CONTROLE joint au rapport de l'agent ${e.subagentType}`)
    return { ...r, text: `${r.text}\n\n---\n${erreurs}\nCes erreurs sont dans le code rendu par l'agent : corrige-les avant de t'appuyer dessus.` }
  })

  // Read : images allégées, lecture poussée (n°5), vestiaire rouvert (n°18), suivi des fichiers lus
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    if (e.tool !== 'Read' || !E.actif || !E.base || typeof e.file_path !== 'string') return next(e)
    const chemin = e.file_path
    if (cle(chemin).includes('/econome/vestiaire/')) T.vestiaire.rouverts++
    // v0.8 : les images ne sont plus réduites. Depuis Opus 4.7 Claude voit jusqu'à 2 576 px ; Claude Code les met lui-même à la bonne taille
    if (IMAGE_LUE.test(chemin) || /\.(webp|gif)$/i.test(chemin)) { const r = await next(e); if (r.deny === undefined && !r.isError) { voirFichier($, chemin); if (e.agentId === undefined) E.vues = [slash(chemin), ...E.vues.filter(x => cle(x) !== cle(chemin))].slice(0, 12) } return r }
    const principal = e.agentId === undefined // ce qu'un agent a lu n'est pas dans la conversation principale
    if (principal && EXTENSIONS.test(chemin) && typeof e.offset === 'number') retenirPlages([{ f: slash(chemin), de: e.offset, a: e.offset + (typeof e.limit === 'number' ? e.limit : 200) - 1 }])
    const kc = cle(chemin)
    let mtime = 0
    try { mtime = (await $.fs.stat(chemin)).mtimeMs } catch { return next(e) }
    // n°5 : Read entier d'un gros fichier de code → début + plan ; la 2e demande passe entière
    if (EXTENSIONS.test(chemin) && e.offset === undefined && e.limit === undefined) {
      const kd = `${e.agentId ?? ''}|${kc}`
      if (E.demandesEntieres.has(kd)) { E.demandesEntieres.delete(kd); T.lecture.redemandees++ }
      else if (!fichierDeStyle(chemin) && lectureAllumee()) { // une feuille de style se lit toujours en entier
        const texte = await lire($, chemin)
        const n = texte.split(/\r?\n/).length
        if (n > LECTURE_GROSSE) {
          const r = await next({ ...e, limit: LECTURE_DEBUT })
          if (r.deny !== undefined || r.isError) return r
          E.demandesEntieres.add(kd)
          T.lecture.limitees++
          return { ...r, context: [...(r.context ?? []), `econome : ${chemin} fait ${n} lignes ; seules les ${LECTURE_DEBUT} premières sont lues. Plan du fichier (ligne élément) pour viser la bonne plage avec offset/limit — redemande le fichier sans offset/limit seulement s'il te le faut en entier :\n${estInterface(chemin) ? sommaireFichier(chemin, texte) : planFichier(chemin, texte)}`] }
        }
      }
    }
    const r = await next(e)
    if (principal && r.deny === undefined && !r.isError && e.offset === undefined && e.limit === undefined) { E.lus.set(kc, mtime); E.pageLue.add(kc) }
    return r
  })

  // tous les outils : projets touchés, sorties nettoyées/pliées, effort par étape, coach, copilote
  on('tool.call', async ($, e, next) => {
    if (!E.actif || !E.base) return next(e)
    const outil = e.tool
    const args = e as unknown as Record<string, unknown>
    if (e.agentId !== undefined) {
      const depart = Date.now()
      const voile = outil.startsWith('mcp__pilote__') ? await voiler($) : undefined
      let r
      try { r = await next(e) } finally { voile?.() }
      if (r.deny !== undefined) return r
      voirResultat($, outil, args, r.result)
      if (outil === 'Bash' || outil === 'PowerShell') commandeEnFond($, r, args, slash(await $.session.cwd()), true) // le rendu lancé par un ouvrier compte aussi
      let dire: string[] = []
      try { dire = await suivreAgent($, e.agentId, outil, args, depart) } catch (err) { $.ui.log(`econome: agent : ${err}`) }
      const context = dire.length ? [...(r.context ?? []), ...dire] : r.context
      const s = r.result as { stdout?: unknown; isImage?: boolean } | undefined
      const court_ = (outil === 'Bash' || outil === 'PowerShell') && !r.isError && s && typeof s === 'object' && typeof s.stdout === 'string' && !s.isImage ? await alleger($, String(args.command ?? ''), s.stdout) : undefined
      if (court_ !== undefined) return { result: { ...(r.result as object), stdout: court_ } as typeof r.result, context }
      return dire.length ? { ...r, context } : r
    }
    // une question ou un plan à valider : l'utilisateur est attendu
    if (outil === 'AskUserQuestion' || outil === 'ExitPlanMode') void sonner($, 'besoin', outil === 'ExitPlanMode' ? 'Un plan attend ton accord' : `Une question t’attend : ${JSON.stringify(args.questions ?? '').match(/"question":"([^"]+)"/)?.[1] ?? ''}`)
    const fichier = typeof args.file_path === 'string' ? args.file_path : typeof args.notebook_path === 'string' ? args.notebook_path : ''
    // coach : Write qui réécrit un gros fichier existant
    let ancienLignes = 0
    if (outil === 'Write' && fichier) { try { if (await $.fs.exists(fichier)) ancienLignes = (await lire($, fichier)).split('\n').length } catch { /* rien */ } }

    // A3 : attente longue au premier plan (boucle + sleep) → lancée en arrière-plan ; le modèle est prévenu à la fin
    const shell = outil === 'Bash' || outil === 'PowerShell'
    const commande = shell ? String(args.command ?? '') : ''
    // v0.3 : une commande connue pour être lente (rendu, série de tests) part aussi en arrière-plan
    const sig = shell && args.run_in_background !== true ? signature(commande) : ''
    const habituelle = sig && E.fondOk ? dureeHabituelle(E.durees[sig]) : 0
    const lente = habituelle >= R.LENTE_S
    const enFond = shell && args.run_in_background !== true && (lente || attenteLongue(commande) || (E.fondOk && /\battendre\.mjs\b/.test(sansHeredoc(commande))))
    const cwd = shell ? slash(await $.session.cwd()) : ''
    const debut = Date.now()
    const suivi = enFond ? undefined : suivreOutil($, outil, args, cwd)
    const voile = outil.startsWith('mcp__pilote__') ? await voiler($) : undefined
    let r
    try { r = await next(enFond ? ({ ...e, run_in_background: true } as typeof e) : e) } finally { suivi?.(); voile?.() }
    if (r.deny === undefined) voirResultat($, outil, args, r.result)
    if (shell && r.deny === undefined) commandeEnFond($, r, args, cwd)
    if (outil === 'AskUserQuestion' || outil === 'ExitPlanMode') retirerAnnonce($) // il a répondu
    const notes: string[] = []
    if (r.isError || r.deny !== undefined) noterFait(`→ ÉCHEC de ${outil} : ${(r.deny ?? (typeof r.text === 'string' ? r.text : '')).replace(/\s+/g, ' ').slice(-260)}`)
    if (enFond && r.deny === undefined && !r.isError) {
      T.attentes = (T.attentes ?? 0) + 1
      if (lente) T.lentes = (T.lentes ?? 0) + 1
      void noter($, `${lente ? `LENTE (~${Math.round(habituelle)} s)` : 'ATTENTE'} en fond : ${String(args.command ?? '').slice(0, 80).replace(/\n/g, ' ')}`)
      notes.push(`econome : ${lente ? `cette commande dure d'habitude ~${Math.round(habituelle)} s` : 'cette commande attend longtemps'}, elle a donc été lancée EN ARRIÈRE-PLAN.` + ' Tu seras prévenu quand elle se termine, avec sa sortie. En attendant, avance sur autre chose d\'utile ou termine ton tour ; ne relance pas d\'attente au premier plan, et ne touche pas à ce dont elle dépend (mêmes fichiers, même programme ouvert) avant sa fin.')
    }
    if (sig && !enFond && r.deny === undefined && !r.isError) void retenirDuree($, sig, (Date.now() - debut) / 1000)
    // n°14 : ce que l'étape suivante doit savoir
    E.etape.n++
    if (r.isError) E.etape.erreur = true
    if (!(r.isReadOnly || outil === 'Read' || outil === 'Grep' || outil === 'Glob') || r.isError) E.etape.trivial = false

    if (fichier && E.copilote.includes(cle(fichier))) E.copiloteTouche = true
    if (shell && E.copilote.some(x => commande.toLowerCase().includes(x.split('/').pop()!))) E.copiloteTouche = true
    if (shell && r.deny === undefined) {
      const c = commande.replace(/\s+/g, ' ')
      if (E.tourCommandes.length < 12) E.tourCommandes.push(c.slice(0, 160))
      E.dernieresCommandes = [...E.dernieresCommandes.slice(-7), c.slice(0, 220)]
      retenirPlages(plagesDe(commande, cwd, E.home))
    }

    if ((outil === 'Edit' || outil === 'Write' || outil === 'NotebookEdit') && fichier && !r.isError && r.deny === undefined) {
      const racine = await racineDe($, fichier)
      notes.push(...(await toucher($, racine, [fichier])))
      if (outil === 'Write' && ancienLignes > 300) notes.push(...coach('write', `${fichier} (${ancienLignes} lignes) réécrit en entier avec Write : pour un fichier existant, Edit coûte bien moins (la sortie est 5× plus chère que l'entrée).`))
    }
    // v0.3 : fichiers modifiés par script (python, sed -i, node…) : reconnus à leur date, sur le disque
    else if (shell && !enFond && args.run_in_background !== true && r.deny === undefined && peutEcrire(commande)) {
      try { notes.push(...(await touchesParScript($, commande, cwd, debut))) } catch (err) { $.ui.log(`econome: suivi des scripts : ${err}`) }
    }

    // v0.9 : une feuille de style vient de changer → mode design, même si le message ne le disait pas
    if (!E.design && r.deny === undefined && !r.isError && [...E.tourFichiers].some(fichierDeStyle)) {
      E.design = DESIGN_TIENT
      if (E.decision && rang(E.decision.effort) < rang('xhigh')) E.decision = { effort: 'xhigh', raison: 'design', base: 'xhigh' }
      if (!E.methodeDonnee) { E.methodeDonnee = true; notes.push(METHODE_DESIGN) }
      void noter($, 'DESIGN allumé (feuille de style modifiée)')
      void statut($)
    }

    // la page. Projet pas nommé dans le message : reconnu au premier fichier ou dossier ouvert
    if (E.design && r.deny === undefined && !r.isError) {
      try {
        if (!E.page) {
          let rac = fichier && estInterface(fichier) ? await racineDe($, fichier) : ''
          if (!rac && shell) for (const d of dossiersDe(commande, cwd, E.home)) { rac = await racineDe($, `${d}/x`); if (rac) break }
          if (rac) notes.push(...(await donnerPage($, rac, E.derniereDemande)))
        }
        if (E.page?.entree) {
          const page = E.page, sortie = (r.result as { stdout?: unknown } | undefined)?.stdout
          if (shell && typeof sortie === 'string' && sortie.length < 95000) for (const x of lusParCat(commande, page.lire ?? [])) E.pageLue.add(x)
          if (!E.pageRappelee && [...E.tourFichiers].some(x => estInterface(x) && cle(x).startsWith(cle(page.racine) + '/'))) {
            const m = rappelManquants(page, E.pageLue)
            if (m) { E.pageRappelee = true; notes.push(m); void noter($, 'PAGE : modifiée sans avoir lu son résumé, rappel') }
          }
        }
      } catch (err) { $.ui.log(`econome: page : ${err}`) }
    }

    // extraits du copilote et résultats des contrôles : joints au premier résultat d'outil qui suit
    if (r.deny === undefined) {
      if (E.copieEnAttente && E.pasTour <= 4) { const c = await utiliserCopilote($, E.copieEnAttente); if (c) notes.push(c) }
      notes.push(...alertesADire())
    }

    if ((outil === 'Bash' || outil === 'PowerShell') && !r.isError && r.deny === undefined && r.result && typeof r.result === 'object') {
      const cmd = String(args.command ?? '')
      if (!enFond && /(^|[;&|\n(]\s*|\bdo\s+|\bthen\s+)(sleep|Start-Sleep)\s+(-\w+\s+)?\d/i.test(cmd)) notes.push(...coach('sleep', 'attente passive détectée : pour attendre un processus ou un fichier, lance plutôt en run_in_background `node ' + E.base + '/outils/attendre.mjs --url U | --port N | --fichier log --texte T | --stable F | --processus nom` (tu seras prévenu quand c’est prêt), pas sleep.'))
      if (/taskkill|Stop-Process|kill\b/i.test(cmd) && /npx|npm|electron|Start-Process|python|node\b/i.test(cmd.replace(/^.*?(taskkill|Stop-Process|kill)/i, ''))) notes.push(...coach('relancer', 'arrêt + relance à la main : `node ' + E.base + '/outils/relancer.mjs --tuer motif|--port N --lancer "cmd" --dossier D --pret-url|--pret-port|--pret-texte` fait tout en un appel et montre la fin du journal.'))
      if (rechercheSansFin(cmd) && (r.result as { backgroundTaskId?: string }).backgroundTaskId) notes.push(...coach('disque', 'cette recherche parcourt tout le disque et peut tourner une heure en ralentissant les rendus : arrête-la (TaskStop) et cherche avec Glob dans un dossier précis, ou borne-la avec `timeout 60`.'))
      if (/\.jsonl/.test(cmd) && /python|node\s+-e|node\s+-|<<\s*'?EOF/i.test(cmd)) notes.push(...coach('transcripts', 'analyse des conversations : `node ' + E.base + '/outils/transcripts.mjs sessions|messages|commandes|outils|cherche|stats [motif] --depuis 7j --projet x` évite d’écrire un script à chaque fois.'))
      const res = r.result as { stdout?: unknown; isImage?: boolean }
      if (typeof res.stdout === 'string' && !res.isImage) {
        const sortie = await alleger($, cmd, res.stdout)
        if (sortie !== undefined) return { result: { ...(r.result as object), stdout: sortie } as typeof r.result, context: [...(r.context ?? []), ...notes] }
      }
    }
    // coach : images lues une à une, navigateur piloté pas à pas
    if (outil === 'Read' && /\.(png|jpe?g|webp|gif)$/i.test(String(args.file_path ?? '')) && ++E.coachTour.images === 8) notes.push(...coach('images', '8 images lues dans ce tour (jusqu’à ~4 800 tokens chacune, relues à chaque appel). Pour juger le rendu, continue à regarder toi-même ; pour une simple question sur une image, mcp__econome__regarder ; pour un détail, outils/zoom.py ; pour un parcours d’interface, outils/parcours.mjs rend UNE planche légendée.'))
    if (/^mcp__playwright__/.test(outil) && ++E.coachTour.navig === 6) notes.push(...coach('navig', '6 appels playwright dans ce tour : `node ' + E.base + '/outils/parcours.mjs <url> --etapes "capture:a; clic:#b; taper:#c=x; …"` joue tout le scénario (bureau + mobile) en un appel et rend une planche + les erreurs.'))
    // coach : petits appels en série
    const taille = typeof r.text === 'string' ? r.text.length : 0
    if (taille < 400 && outil !== 'Edit' && outil !== 'Write' && !outil.startsWith('mcp__pilote')) {
      if (++E.coachTour.petits === 5) notes.push(...coach('serie', '5 petits appels d\'outil d\'affilée dans ce tour : chaque étape relit tout le contexte et prend ~20 s ; envoie ensemble les appels indépendants, ou regroupe les étapes mécaniques en une seule commande.'))
    } else E.coachTour.petits = 0

    if (!notes.length || r.deny !== undefined) return r
    return { ...r, context: [...(r.context ?? []), ...notes] }
  })

  on('tool.call', { tool: 'mcp__econome__lire_et_repondre' }, async ($, e) => { try { return await lireEtRepondre($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })
  on('tool.call', { tool: 'mcp__econome__regarder' }, async ($, e) => { try { return await regarder($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })
  on('tool.call', { tool: 'mcp__econome__rechercher' }, async ($, e) => { try { return await rechercher($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })
  on('tool.call', { tool: 'mcp__econome__rappel' }, async ($, e) => { try { return await rappel($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })
  on('tool.call', { tool: 'mcp__econome__souvenir' }, async ($, e) => { try { return await souvenir($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })

  on('tool.call', { tool: 'mcp__econome__sonner' }, async ($, e) => { try { return await outilSonner($, e as unknown as Record<string, unknown>) } catch (err) { return { deny: `econome : ${err}` } } })

  // une autorisation ou un formulaire attend l'utilisateur ; ce qui tourne encore quand Claude s'arrête
  on('classic.UserPromptSubmit', async ($, e, next) => {
    E.permissions = e.permission_mode ?? E.permissions
    return next(e)
  })
  on('classic.PermissionRequest', async ($, e, next) => {
    suspendreOutils()
    void sonner($, 'besoin', `Autorisation demandée : ${e.tool_name}`)
    return next(e)
  })
  on('classic.Elicitation', async ($, e, next) => {
    void sonner($, 'besoin', `Une information t’est demandée : ${e.message}`)
    return next(e)
  })
  on('classic.Stop', async ($, e, next) => {
    noterFond(e.background_tasks, e.session_crons?.length ?? 0)
    accorder($, e.background_tasks, e.transcript_path)
    E.permissions = e.permission_mode ?? E.permissions
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) E.tourEnCours = true
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) E.tourEnCours = false
    else if (e.reason !== 'answer') { finir($, e.agentId, 'arrete'); agentFini(e.agentId) } // arrêté sans rapport : ses erreurs reviennent à la conversation
    const r = await next(e)
    try { await finDeTour($, e.agentId === undefined, e.reason, e.reason === 'answer' ? e.answer : '', e.usage, e.usage?.model) }
    catch (err) { $.ui.log(`econome: ${err}`) }
    return r
  })

  on('command.run', { command: 'eco' }, async ($, e) => ({ text: await commandeEco($, e.args), isTextDisplayOnly: true as const }))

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

  // n°9 : texte fixe allégé
  on('prompt.attachment', { type: 'skill_listing' }, async ($, e, next) => {
    if (E.pret) await E.pret // les pièces jointes peuvent passer avant la fin de session.start
    const r = await next(e)
    if (!E.actif || typeof r.text !== 'string') return r
    const t = filtrerCompetences(r.text)
    if (!E.filtresNotes.has('skills')) { E.filtresNotes.add('skills'); await noter($, `FILTRE compétences ${r.text.length}→${t.length} car.`) }
    return { ...r, text: t }
  })
  on('prompt.attachment', { type: 'mcp_instructions_delta' }, async ($, e, next) => {
    if (E.pret) await E.pret // les pièces jointes peuvent passer avant la fin de session.start
    const r = await next(e)
    if (!E.actif || typeof r.text !== 'string') return r
    const t = raccourcirMcp(r.text)
    if (!E.filtresNotes.has('mcp')) { E.filtresNotes.add('mcp'); await noter($, `FILTRE instructions MCP ${r.text.length}→${t.length} car.`) }
    return { ...r, text: t }
  })

  // dans la barre : le mode d'emploi de PowerShell, relu à chaque étape, est ramené à l'essentiel
  on('tool.describe', { tool: 'PowerShell' }, async ($, e, next) => {
    if (E.pret) await E.pret
    const r = await next(e)
    return E.actif && E.hey ? { ...r, description: POWERSHELL_COURT } : r
  })

  on('command.run', { command: 'clear' }, async ($, e, next) => {
    const r = await next(e)
    if (E.base) await oublier($)
    return r
  })
}
