import { mesurer } from './base.ts'
// Leçons tirées des ratés, et recettes de commandes apprises des sessions passées.
import { E, PETIT_MODELE, RECETTES_TOUS_LES, SONNET, ajouter, f, fc, maintenant, projetCourant, type $ } from './etat.ts'
import { appelPetit, lancerNode, lire, noter, popup, stats } from './base.ts'
import { SYSTEME_CONSOLIDER, SYSTEME_LECON, SYSTEME_RECETTES } from './textes.ts'

// en fond, pendant que le modèle répond : la réponse d'avant a-t-elle raté ?
export async function leconDuMessage($: $, texte: string, conclusion: string, contexte: string) {
  if (!conclusion.trim()) return
  try {
    const c = conclusion.length > 2500 ? conclusion.slice(0, 1250) + '\n[…]\n' + conclusion.slice(-1250) : conclusion
    const r = await appelPetit($, SYSTEME_LECON, `<contexte>\n${contexte.slice(0, 1500) || '(aucun)'}\n</contexte>\n<derniere_reponse>\n${c}\n</derniere_reponse>\n<message>\n${texte.slice(0, 3000)}\n</message>`, PETIT_MODELE, 160, 30000)
    let lecon = String(r.lecon ?? '').replace(/\s+/g, ' ').trim().slice(0, 220)
    if (!lecon) return
    const nom = E.toile && E.toile !== 'divers' ? E.toile : projetCourant()
    const portee = /^\[projet\]/i.test(lecon) && nom ? nom : 'global'
    lecon = lecon.replace(/^\[(global|projet)\]\s*/i, '')
    await $.fs.write(f('lecons-brouillon.md'), (await lire($, f('lecons-brouillon.md'))) + `- [${portee}] (${new Date().toISOString().slice(0, 10)}) ${lecon}\n`)
    await noter($, `LECON ${portee} : ${lecon}`)
    await popup($, { genre: 'lecon', titre: 'Leçon retenue', texte: lecon }, 12000)
  } catch (err) { await noter($, `LEÇON échouée : ${String(err).slice(0, 160)}`) }
}

// ───────── leçons (auto-amélioration) ─────────
export function leconsPour(carnet: string, projet: string, avecGlobal = true) {
  return carnet.split(/\r?\n/) // un fichier passé en CRLF faisait échouer toutes les lignes (le . de JS ne prend pas \r)
    .map(l => l.match(/^- \[([^\]]+)\] \(×?\d*,?\s*[\d-]*\)\s*(.+)$/))
    .filter((m): m is RegExpMatchArray => !!m && ((avecGlobal && m[1] === 'global') || (!!projet && (m[1] ?? '').toLowerCase() === projet.toLowerCase())))
    .map(m => `- ${(m[2] ?? '').trim()}${m[1] === 'global' ? '' : ` (projet ${m[1]})`}`)
    .join('\n')
}

export async function consolider($: $) {
  if (E.consolidation) return
  const brouillon = await lire($, f('lecons-brouillon.md'))
  if (!brouillon.trim()) return
  E.consolidation = true
  const verrou = f('lecons.verrou')
  const moi = `${E.conv}-${Date.now()}`
  try {
    const pris = (await lire($, verrou)).trim()
    const age = Date.now() - Number(pris.split('-').pop() || 0)
    if (pris && age < 180000) { E.consolidation = false; return }
    await $.fs.write(verrou, moi)
    await $.clock.sleep(300)
    if ((await lire($, verrou)).trim() !== moi) { E.consolidation = false; return }
  } catch { /* verrou illisible : on continue */ }
  try {
    const actuel = await lire($, f('lecons.md'))
    const rep = await $.model.complete({
      model: SONNET, effort: 'medium', maxTokens: 3000, timeoutMs: 90000,
      system: [{ text: SYSTEME_CONSOLIDER, cache: true }],
      prompt: `AUJOURD'HUI : ${new Date().toISOString().slice(0, 10)}\n\n<carnet_actuel>\n${actuel.trim() || '(vide)'}\n</carnet_actuel>\n\n<nouvelles_lecons>\n${brouillon.trim()}\n</nouvelles_lecons>`,
    })
    if (rep.isAnswered) await mesurer($, s => ajouter(s.routeur, rep.usage), true)
    if (!rep.isAnswered) throw new Error(rep.reason)
    const lignes = rep.text.split('\n').map(l => l.trim()).filter(l => /^- \[[^\]]+\] \(×\d+, \d{4}-\d{2}-\d{2}\) .+/.test(l))
    if (!lignes.length && !/^\s*VIDE\s*$/.test(rep.text)) throw new Error('réponse hors format')
    await $.fs.write(f('lecons.md'), lignes.join('\n') + (lignes.length ? '\n' : ''))
    const apres = await lire($, f('lecons-brouillon.md'))
    await $.fs.write(f('lecons-brouillon.md'), apres.startsWith(brouillon) ? apres.slice(brouillon.length) : apres)
    await noter($, `LEÇONS consolidées : ${brouillon.trim().split('\n').length} nouvelle(s) → carnet de ${lignes.length}`)
    await popup($, { genre: 'lecons', titre: 'Leçons consolidées', texte: `${brouillon.trim().split('\n').length} nouvelle(s) intégrée(s) · ${lignes.length} leçon(s) actives à la prochaine session` })
  } catch (err) {
    $.ui.log(`econome: consolidation des leçons reportée (${err})`)
  } finally {
    E.consolidation = false
    try { if ((await lire($, verrou)).trim() === moi) await $.fs.write(verrou, '') } catch { /* rien */ }
  }
}

// ───────── n°15 : atelier automatique (recettes) ─────────
export async function recettes($: $) {
  const derniere = ((await $.store.get('recettesDate')) as number | undefined) ?? 0
  if (Date.now() - derniere < RECETTES_TOUS_LES) return
  await $.store.set('recettesDate', Date.now())
  try {
    const r = await lancerNode($, [`${E.scripts}/recettes.mjs`, `${E.profil}/projects`, '10'], 120000)
    const digest = String(r.digest ?? '')
    if (!r.ok || digest.length < 500) return
    const actuelles = await lire($, f('outils/RECETTES.md'))
    const rep = await $.model.complete({
      model: SONNET, effort: 'medium', maxTokens: 4000, timeoutMs: 120000,
      system: [{ text: SYSTEME_RECETTES, cache: true }],
      prompt: `<recettes_actuelles>\n${actuelles.trim() || '(aucune)'}\n</recettes_actuelles>\nGarde les recettes actuelles encore valables (au plus 10 en tout), corrige-les si les commandes ont changé.\n\n<commandes>\n${digest}\n</commandes>`,
    })
    if (rep.isAnswered) await mesurer($, s => ajouter(s.routeur, rep.usage), true)
    if (!rep.isAnswered || /^\s*VIDE\s*$/.test(rep.text) || !rep.text.includes('### ')) return
    const texte = rep.text.slice(rep.text.indexOf('### '))
    await $.fs.write(f('outils/RECETTES.md'), `# Recettes apprises automatiquement (econome, ${maintenant()})\n\n${texte.trim()}\n`)
    await noter($, `RECETTES : ${(texte.match(/^### /gm) ?? []).length} recette(s) écrites depuis ${r.sessions} sessions`)
  } catch (err) { $.ui.log(`econome: recettes : ${err}`) }
}
export function indexRecettes(md: string) {
  const out: string[] = []
  const re = /^### (.+)\n(?:Quand ?: ?(.+))?/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(md))) out.push(`- recette ${(m[1] ?? '').trim()} — ${(m[2] ?? '').trim()} — voir RECETTES.md`)
  return out.join('\n')
}
