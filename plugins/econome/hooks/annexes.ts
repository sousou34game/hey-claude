import { mesurer } from './base.ts'
// Outils qui travaillent hors de la conversation : gros fichiers, images, web, souvenirs.
import { E, RECHERCHE, SONNET, T, ajouter, f, texteOutil, type $ } from './etat.ts'
import { lancerNode, lire, noter, stats } from './base.ts'
import { memoriser } from './noyau.ts'
import { commencer, finir, voirFichier } from './vscode/attentes.ts'


// travail long hors du hook : un claude -p annexe, lancé par $.process.run (un appel $ en cours ne compte pas
// dans le temps imparti au hook, contrairement à une attente de sous-agent). ECONOME_OFF=1 : pas de routeur là-bas.
// D4 : annexe légère, comme le moteur de Hey Claude : aucun plugin, aucun serveur MCP, pas de transcript
let reglagesAnnexe = ''
export async function claudeAnnexe($: $, prompt: string, outils: string, ms = 300000) {
  const exe = await trouverClaude($)
  if (!reglagesAnnexe) {
    const plugins: Record<string, boolean> = {}
    try { for (const c of Object.keys((JSON.parse(await lire($, `${E.profil}/settings.json`)) as { enabledPlugins?: Record<string, boolean> }).enabledPlugins ?? {})) plugins[c] = false } catch { /* réglages illisibles */ }
    plugins['econome@mes-plugins'] = false
    reglagesAnnexe = JSON.stringify({ enabledPlugins: plugins })
  }
  const t0 = Date.now()
  const r = await $.process.run([exe, '-p', prompt, '--model', 'sonnet', '--allowedTools', outils, '--settings', reglagesAnnexe,
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--no-session-persistence', '--disable-slash-commands'], { timeoutMs: ms, env: { ECONOME_OFF: '1' }, cwd: E.base })
  void noter($, `ANNEXE ${outils} ${Date.now() - t0} ms code ${r.exitCode}`)
  const t = r.stdout.split(/\r?\n/).filter(l => !/^Warning: this sign-in/.test(l)).join('\n').trim()
  if (r.exitCode !== 0 && !t) throw new Error(`claude annexe : code ${r.exitCode} ${r.stderr.slice(0, 300)}`)
  return t || '(réponse vide)'
}
let claudeExe = ''
export async function trouverClaude($: $) {
  if (claudeExe) return claudeExe
  // le claude de l'extension VS Code (le plus récent) ; celui du PATH est une vieille version
  const ext = `${E.home}/.vscode/extensions`
  try {
    const dossiers = (await $.fs.list(ext)).filter(d => d.kind === 'dir' && /^anthropic\.claude-code-/.test(d.name)).sort((x, y) => y.mtimeMs - x.mtimeMs)
    for (const d of dossiers) {
      const p = `${ext}/${d.name}/resources/native-binary/claude.exe`
      if (await $.fs.exists(p)) return (claudeExe = p)
    }
  } catch { /* pas d'extension */ }
  return (claudeExe = 'claude')
}
export async function lireEtRepondre($: $, e: Record<string, unknown>) {
  const liste = (Array.isArray(e.fichiers) ? e.fichiers : [e.fichier ?? e.fichiers]).filter((x): x is string => typeof x === 'string')
  const question = String(e.question ?? '')
  if (!liste.length || !question) return { deny: 'Donne fichiers (liste de chemins absolus) et question.' }
  let corpus = ''
  for (const p of liste.slice(0, 12)) {
    const t = await lire($, p)
    if (!t) { corpus += `\n### ${p}\n(introuvable)\n`; continue }
    corpus += `\n### ${p}\n` + t.split(/\r?\n/).map((l, i) => `${i + 1}\t${l}`).join('\n') + '\n'
    if (corpus.length > 500000) { corpus = corpus.slice(0, 500000) + '\n[…tronqué]'; break }
  }
  const rep = await $.model.complete({
    model: SONNET, effort: 'medium', maxTokens: 3000, timeoutMs: 180000,
    system: 'Tu réponds pour un assistant de code qui N\'A PAS ces fichiers dans son contexte. Réponds précisément à la question : chemins et numéros de ligne exacts, noms exacts, extraits de code courts seulement quand ils sont indispensables. Si la réponse n\'est pas dans les fichiers, dis-le.',
    prompt: `${corpus}\n\nQUESTION : ${question}`,
  })
  if (rep.isAnswered) await mesurer($, s => ajouter(s.routeur, rep.usage), true)
  if (!rep.isAnswered) return { deny: `lecture déportée impossible (${rep.reason})` }
  T.loupe.appels++
  T.loupe.gagne += Math.max(0, corpus.length - rep.text.length) / 3.5
  return texteOutil(rep.text)
}
export async function regarder($: $, e: Record<string, unknown>) {
  const images = (Array.isArray(e.images) ? e.images : [e.image ?? e.images]).filter((x): x is string => typeof x === 'string')
  const question = String(e.question ?? '')
  if (!images.length || !question) return { deny: 'Donne images (chemins absolus) et question.' }
  T.loupe.appels++
  T.loupe.gagne += images.length * 800
  for (const x of images) voirFichier($, x)
  const t = await claudeAnnexe($, `Lis ces images avec l'outil Read : ${images.join(', ')}\nPuis réponds à cette question, précisément et en 200 mots au plus (positions, textes lus, défauts visibles, couleurs) : ${question}\nN'effectue aucune autre action.`, 'Read', 180000)
  return texteOutil(t)
}
export async function rechercher($: $, e: Record<string, unknown>) {
  const question = String(e.question ?? '')
  if (!question) return { deny: 'Donne la question.' }
  T.loupe.appels++
  const faire = () => claudeAnnexe($, `Recherche sur le web (WebSearch, et WebFetch sur les pages qui comptent ; forums, GitHub, Reddit compris si utile) puis réponds à : ${question}\nRéponse : 250 mots au plus, faits vérifiés, dates, et les URLs sources. Si c'est incertain, dis-le. Aucune autre action.`, 'WebSearch,WebFetch', 600000)
  if (!E.fondOk || e.attendre === true) return texteOutil(await faire())
  // v0.3 : la recherche (1 à 3 min) ne bloque plus le tour ; sa réponse arrive d'elle-même
  const conv = E.conv
  E.recherches.push(question)
  const attente = commencer($, { genre: 'recherche', description: `Recherche : ${question}`.slice(0, 70), cleHabitude: 'rechercher' })
  await memoriser($)
  $.clock.after(0, async () => {
    let t = ''
    try { t = await faire() } catch (err) { t = `La recherche a échoué : ${String(err).slice(0, 300)}` }
    if (attente) finir($, attente, t.startsWith('La recherche a échoué') ? 'echec' : 'fini')
    E.recherches = E.recherches.filter(q => q !== question)
    await memoriser($)
    if (E.conv === conv) await livrer($, `${RECHERCHE} — « ${question.slice(0, 300)} »\n\n${t}`)
  })
  return texteOutil('Recherche lancée à côté (1 à 3 minutes). Sa réponse t\'arrivera d\'elle-même, même si ton tour est fini : ne la relance pas et ne l\'attends pas avec un sleep. Avance sur ce qui n\'en dépend pas ; s\'il ne reste rien d\'autre, termine ton tour en disant que la recherche est en cours. N\'invente pas son résultat.')
}
// entre dans le tour en cours après l'outil du moment, ou réveille la session si elle est au repos
export async function livrer($: $, texte: string) {
  try { await $.prompt.submit({ text: texte, wait: false }) } catch (err) { await noter($, `LIVRAISON échouée : ${String(err).slice(0, 200)}`) }
}
export async function souvenir($: $, e: Record<string, unknown>) {
  const question = String(e.question ?? '')
  if (!question) return { deny: 'Donne la question.' }
  T.souvenirs.appels++
  try { await lancerNode($, [`${E.scripts}/souvenirs.mjs`, 'index', `${E.profil}/projects`, f('souvenirs')], 120000) } catch { /* index d'hier */ }
  const r = await lancerNode($, [`${E.scripts}/souvenirs.mjs`, 'chercher', f('souvenirs'), f('carnets'), question], 60000)
  const ex = (r.extraits as { source: string; texte: string }[] | undefined) ?? []
  if (!ex.length) return texteOutil('Aucun souvenir trouvé pour cette question (mots-clés absents de l\'historique).')
  const rep = await $.model.complete({
    model: 'haiku', effort: 'low', maxTokens: 900, timeoutMs: 30000,
    system: 'On te donne des extraits d\'anciennes conversations entre un utilisateur (U) et son assistant de code (A). Réponds à la question à partir d\'eux seulement : faits, chemins, commandes, décisions, avec la date. Si les extraits ne répondent pas, dis-le en une phrase.',
    prompt: ex.map(x => `--- ${x.source}\n${x.texte}`).join('\n\n') + `\n\nQUESTION : ${question}`,
  })
  if (rep.isAnswered) await mesurer($, s => ajouter(s.routeur, rep.usage), true)
  if (!rep.isAnswered) return texteOutil(ex.slice(0, 3).map(x => `--- ${x.source}\n${x.texte}`).join('\n\n'))
  T.souvenirs.trouves++
  return texteOutil(rep.text)
}
