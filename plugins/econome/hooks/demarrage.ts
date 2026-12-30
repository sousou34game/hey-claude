// Mise en route d'une session : dossiers, réglages, mémoire de la session, outils déclarés, atelier de scripts.
import type { Decision } from './decision.ts'
import { EFFORTS } from './decision.ts'
import { E, MAX_INDEX, REV_THERMO, SCORE_TOUS_LES, T, f, nomProjet, reglagesDeTest, slash, thermoVide, VERSION, type $, type Memo, type Thermo } from './etat.ts'
import { chargerThermo, cleThermo, lancerNode, lire, noter, popup } from './base.ts'
import { indexRecettes, leconsPour } from './lecons.ts'
import { chantierDuProjet } from './chantier.ts'
import { majScore } from './eco.ts'

// décision mémorisée par une version précédente : seul l'effort compte encore
function decisionGardee(d: unknown): Decision | undefined {
  const x = d as Partial<Decision> | undefined
  return x?.effort && EFFORTS.includes(x.effort) ? { effort: x.effort, raison: 'reprise de la conversation', ...(x.base && EFFORTS.includes(x.base) ? { base: x.base } : {}) } : undefined
}

export let recherchesPerdues: string[] = []
export function prendreRecherchesPerdues() { const l = recherchesPerdues; recherchesPerdues = []; return l }

export async function installerAtelier($: $) {
  const source = `${slash($.plugin.root)}/atelier`
  const cible = `${E.base}/outils`
  if (!(await $.fs.exists(source))) return
  let nouveaux = 0
  for (const x of await $.fs.list(source)) {
    if (x.kind !== 'file') continue
    const de = `${source}/${x.name}`, vers = `${cible}/${x.name}`
    const texte = (await lire($, de)).replace(/\{\{HOME\}\}/g, E.home)
    if (x.name === 'INDEX.md') {
      // index existant : on n'ajoute que les lignes des scripts qu'il ne cite pas
      const actuel = await lire($, vers)
      const manquent = texte.split('\n').filter(l => { const m = /^- ([\w.-]+)/.exec(l); return m && !actuel.includes(`- ${m[1]} `) })
      if (manquent.length) { await $.fs.write(vers, (actuel.trimEnd() ? actuel.trimEnd() + '\n' : '') + manquent.join('\n') + '\n'); nouveaux += manquent.length }
    } else if (!(await $.fs.exists(vers))) { await $.fs.write(vers, texte); nouveaux++ }
  }
  if (!nouveaux) return
  await noter($, `ATELIER : ${nouveaux} élément(s) installé(s)`)
  if (!(await $.fs.exists(`${cible}/node_modules/playwright-core`))) {
    try { await $.process.run(['cmd', '/c', 'npm', 'install', '--no-audit', '--no-fund', '--silent'], { cwd: cible, timeoutMs: 300000 }) } catch { /* npm absent */ }
  }
}

export async function preparer($: $, cwdDepart: string) {
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? cwdDepart
  E.home = slash(home)
  E.base = slash((await $.env.get('ECONOME_BASE')) || E.home + '/.claude/econome') // ECONOME_BASE : dossier à part pour les essais
  E.scripts = slash($.plugin.root) + '/scripts'
  E.test = (await $.env.get('ECONOME_TEST')) === '1'
  E.actif = ((await $.store.get('actif')) as boolean | undefined) ?? E.test
  E.sonnette = ((await $.store.get('sonnette')) as boolean | undefined) ?? true
  E.fenetre = ((await $.store.get('fenetre')) as boolean | undefined) ?? true
  E.captures = ((await $.store.get('captures')) as boolean | undefined) ?? true
  E.off = (await $.env.get('ECONOME_OFF')) === '1'
  E.hey = (await $.env.get('CLAUDE_BARRE')) === '1'
  if (E.hey) { E.sonnette = false; E.fenetre = false; E.captures = false } // la barre montre déjà les travaux et les images, et prévient à la fin
  E.travail = false; E.reglesDonnees = false
  if (E.off) { E.actif = false; return } // claude annexe lancé par la loupe : rien à préparer
  E.finTour = 0
  E.testCompact = (await $.env.get('ECONOME_TEST_COMPACT')) === '1'
  // ECONOME_TEST=1 : délais raccourcis pour tester de bout en bout (pause « 1 h » = 20 s…), thermostat à part, remis à zéro
  if (E.test) reglagesDeTest()
  E.lus.clear(); E.demandesEntieres.clear(); E.projetsVus.clear(); E.projetActif = ''; E.filtresNotes.clear()
  const neuf = thermoVide()
  const garde = E.test ? undefined : ((await $.store.get('thermostat')) as Thermo | undefined)
  // nouvelle façon de compter (v0.4 : copilote sans attente, plus de routeur) : ces mesures-là repartent de zéro, une fois
  chargerThermo(!garde ? neuf : garde.rev === REV_THERMO ? { ...neuf, ...garde } : { ...neuf, ...garde, rev: REV_THERMO, copilote: neuf.copilote, effort: neuf.effort })
  if (garde && garde.rev !== REV_THERMO) await $.store.set(cleThermo(), T)
  const cwd = slash(cwdDepart)
  E.projet = cwd.toLowerCase() === E.home.toLowerCase() ? '' : nomProjet(cwd)
  E.carnet = E.projet ? await chantierDuProjet($, E.projet) : ''
  const index = (await lire($, f('outils/INDEX.md'))).trim()
  const rec = indexRecettes(await lire($, f('outils/RECETTES.md')))
  const tout = [index, rec].filter(Boolean).join('\n')
  E.outils = tout.length > MAX_INDEX ? tout.slice(0, MAX_INDEX) + '\n[…index tronqué : lire INDEX.md]' : tout
  E.decision = undefined
  E.sid = ''
  try { E.sid = await $.session.id() } catch { /* pas d'id */ }
  // D9 : après /reload-plugins (même session), on reprend la conversation où elle en était
  const memo = E.sid ? (((await $.store.get('sessions')) as Record<string, Memo> | undefined) ?? {})[E.sid] : undefined
  if (memo) {
    E.conv = memo.conv; E.decision = decisionGardee(memo.decision); E.finTour = memo.finTour; E.projetActif = memo.projetActif; E.echange = memo.echange ?? 0
    E.recents = memo.recents ?? []; E.derniereDemande = memo.demande ?? ''; recherchesPerdues = memo.recherches ?? []
    E.design = memo.design ?? 0; E.methodeDonnee = memo.methodeDonnee ?? false; E.vues = memo.vues ?? []; E.travail = memo.travail ?? false; E.reglesDonnees = memo.reglesDonnees ?? false; E.page = memo.page?.lire ? memo.page : undefined; E.pageLue = new Set(memo.pageLue ?? [])
    E.carnet = '' // déjà donné à cette conversation
  } else {
    E.echange = 0; E.design = 0; E.methodeDonnee = false; E.vues = []; E.page = undefined; E.pageLue.clear(); E.pageRappelee = false
    E.conv = new Date().toISOString().slice(0, 10) + '-' + crypto.randomUUID().slice(0, 8)
  }
  E.leconsBrutes = await lire($, f('lecons.md'))
  E.lecons = leconsPour(E.leconsBrutes, E.projet)
  if (E.projet) E.projetsVus.add(E.projet.toLowerCase())
  E.mesure = 'stats:' + E.conv
  E.durees = ((await $.store.get('durees')) as Record<string, number[]> | undefined) ?? {}
  E.fondOk = E.test || E.hey || /^(cli|claude-vscode|claude-desktop)$/.test((await $.env.get('CLAUDE_CODE_ENTRYPOINT')) ?? '')
  E.dernierCout = (await $.session.usage()).cost?.usd ?? 0
}

export async function declarerOutils($: $) {
  await $.command.register({ name: 'eco', description: 'econome : état | score [jours] | carnet | son [on|off|test] | popup [on|off|test|place] | on | off | reset | carte [dossier]' })
  // n°12 / n°17 : les outils d'econome
  await $.tool.register({
  name: 'lire_et_repondre', isDeferred: E.hey,
  description: 'Pose une question sur un ou plusieurs gros fichiers SANS les charger dans ta conversation : un modèle annexe les lit en entier et ne te renvoie que la réponse (chemins, numéros de ligne). Pour comprendre, localiser, résumer. Pour modifier, lis ensuite la plage exacte avec Read.',
  inputSchema: { type: 'object', properties: { fichiers: { type: 'array', items: { type: 'string' }, description: 'chemins absolus' }, question: { type: 'string' } }, required: ['fichiers', 'question'] },
  })
  await $.tool.register({
  name: 'regarder', isDeferred: E.hey,
  description: 'Pose une question sur une ou plusieurs images (captures, rendus) SANS les charger dans ta conversation : un modèle annexe les regarde et répond en texte. Jamais pour juger un design ou un rendu : dans ce cas, lis l\'image toi-même.',
  inputSchema: { type: 'object', properties: { images: { type: 'array', items: { type: 'string' }, description: 'chemins absolus' }, question: { type: 'string' } }, required: ['images', 'question'] },
  })
  await $.tool.register({
  name: 'rechercher', isDeferred: E.hey,
  description: 'Recherche web faite à côté (plusieurs recherches et pages lues) ; ne renvoie qu\'une réponse courte et sourcée. À préférer à WebSearch/WebFetch dès qu\'il faut plus d\'une recherche. Tourne en arrière-plan : la réponse arrive d\'elle-même en 1 à 3 min, continue ton travail pendant ce temps.',
  inputSchema: { type: 'object', properties: { question: { type: 'string' }, attendre: { type: 'boolean', description: 'true : bloque jusqu\'à la réponse (seulement si rien d\'autre ne peut avancer sans elle)' } }, required: ['question'] },
  })
  await $.tool.register({
  name: 'rappel', isDeferred: E.hey,
  description: 'Retrouve un détail EXACT de CETTE conversation perdu dans un résumé (code, commande, valeur, chemin, décision, ce que l\'utilisateur a dit) : chaque échange est archivé mot pour mot et numéroté #n (voir le sommaire). Donne question, ou numeros pour relire des échanges entiers.',
  inputSchema: { type: 'object', properties: { question: { type: 'string' }, numeros: { type: 'array', items: { type: 'number' }, description: 'numéros d\'échanges #n à relire en entier' } } },
  })
  await $.tool.register({
  name: 'souvenir', isDeferred: E.hey,
  description: 'Cherche dans les anciennes conversations avec cet utilisateur et les carnets de projet : comment une chose a été faite, déployée, réglée, quel bug a été corrigé, ce qui a été décidé. Avant de redécouvrir quelque chose de déjà fait.',
  inputSchema: { type: 'object', properties: { question: { type: 'string', description: 'question avec les mots-clés précis (nom du projet, de l\'outil, du fichier)' } }, required: ['question'] },
  })
  if (E.hey) return // la barre prévient elle-même
  await $.tool.register({
  name: 'sonner', isDeferred: E.hey,
  description: "Fait sonner le PC de l'utilisateur, qui fait souvent autre chose pendant que tu travailles. genre « besoin » : tu es bloqué sans lui (connexion, captcha, mot de passe, choix, geste à faire à la main). genre « montrer » : quelque chose est affiché et mérite son œil maintenant (rendu, page, jeu lancé). Inutile avant AskUserQuestion et à la fin d'un long travail : ça sonne tout seul.",
  inputSchema: { type: 'object', properties: { genre: { type: 'string', enum: ['besoin', 'montrer'] }, raison: { type: 'string', description: 'une phrase courte, affichée à l’écran : quoi faire ou regarder, et où' } }, required: ['genre', 'raison'] },
  })
}

// score : relu dans les transcripts deux fois par jour, en fond
export async function scoreEnFond($: $) {
  if (E.test) return
  const dernier = ((await $.store.get('scoreDate')) as number | undefined) ?? 0
  if (Date.now() - dernier < SCORE_TOUS_LES) return
  try { const r = await majScore($); await $.store.set('scoreDate', Date.now()); await noter($, `SCORE : ${JSON.stringify(r).slice(0, 160)}`) } catch (err) { await noter($, `SCORE impossible : ${String(err).slice(0, 160)}`) }
}

// une conversation ouverte garde l'ancienne version jusqu'à /reload-plugins : on le dit une fois, au message suivant
let versionDite = ''
export async function versionPlusRecente($: $) {
  try {
    const v = (JSON.parse(await lire($, `${slash($.plugin.root)}/.claude-plugin/plugin.json`)) as { version?: string }).version ?? ''
    if (!v || v === VERSION || v === versionDite) return
    versionDite = v
    await popup($, { genre: 'carnet', titre: `econome ${v} est installé`, texte: `Cette conversation tourne encore avec la ${VERSION} : tape /reload-plugins pour en profiter` }, 30000)
  } catch { /* fichier en cours de copie */ }
}
