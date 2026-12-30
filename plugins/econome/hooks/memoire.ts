// Mémoire de conversation : archive mot pour mot, sommaire, et kit de reprise après une compaction en plein travail.
import { donnerRegles } from './hey.ts'
import { EXTENSIONS, planFichier } from './carte.ts'
import { fusionner, plagesDuDiff, type Plage } from './reperes.ts'
import { E, KIT_EXTRAITS, KIT_PLAGE_MAX, PETIT_MODELE, T, cle, fc, k, texteOutil, type $ } from './etat.ts'
import { lire, noter, statut } from './base.ts'
import { racineDe, redonnerPage } from './cartes.ts'
import { lireChantier } from './chantier.ts'
import { notesPourChantier } from './carnet.ts'
import { rappelDesign } from './design.ts'

const fm = (quoi: 'archive' | 'sommaire') => `${E.base}/memoire/${E.conv}-${quoi}.md`
export async function archiver($: $, demande: string, reponse: string): Promise<Echange | undefined> {
  if (!demande && !reponse) return undefined
  const n = ++E.echange
  const heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  const fichiers = [...E.tourFichiers]
  const commandes = E.tourCommandes.slice(0, 12)
  E.tourFichiers = new Set(); E.tourCommandes = []
  const bloc = `\n## #${n} · ${new Date().toISOString().slice(0, 10)} ${heure}\n### Utilisateur\n${demande.trim() || '(suite automatique)'}\n`
    + (fichiers.length ? `### Fichiers modifiés\n${fichiers.map(x => `- ${x}`).join('\n')}\n` : '')
    + (commandes.length ? `### Commandes\n${commandes.map(x => `- \`${x}\``).join('\n')}\n` : '')
    + `### Réponse\n${reponse.trim() || '(pas de réponse texte)'}\n`
  await $.fs.write(fm('archive'), (await lire($, fm('archive'))) + bloc)
  return { n, heure, fichiers, brut: demande.replace(/\s+/g, ' ').trim().slice(0, 90) }
}
export type Echange = { n: number; heure: string; fichiers: string[]; brut: string }
// la ligne du sommaire, avec le titre donné par le carnet de chantier (sinon le début de la demande)
export async function titrer($: $, x: Echange, titre: string) {
  const nomsF = x.fichiers.map(y => y.split('/').pop()).slice(0, 4).join(', ')
  await $.fs.write(fm('sommaire'), (await lire($, fm('sommaire'))) + `#${x.n} (${x.heure}) ${titre || x.brut || '(suite automatique)'}${nomsF ? ` [${nomsF}]` : ''}\n`)
}
export async function sommaireCourt($: $) {
  const l = (await lire($, fm('sommaire'))).trim().split('\n').filter(Boolean)
  if (!l.length) return ''
  return (l.length > 80 ? [`(… ${l.length - 80} échanges plus anciens : mcp__econome__rappel)`, ...l.slice(-80)] : l).join('\n')
}
// ───────── v0.3 : kit de reprise — après une compaction en plein travail, le modèle retrouve ses fichiers ouverts ─────────
export async function passage($: $, p: Plage, max: number): Promise<{ texte: string; nb: number } | undefined> {
  const lignes = (await lire($, p.f)).split(/\r?\n/)
  if (lignes.length < 2 || p.de > lignes.length) return undefined
  const de = Math.max(1, p.de)
  let a = Math.min(lignes.length, p.a, de + KIT_PLAGE_MAX - 1)
  let texte = ''
  for (let i = de; i <= a; i++) {
    const l = `${i}\t${(lignes[i - 1] ?? '').slice(0, 400)}\n`
    if (texte.length + l.length > max) { a = i - 1; break }
    texte += l
  }
  return a - de < 2 ? undefined : { texte: `### ${p.f} (lignes ${de}-${a} sur ${lignes.length})\n${texte}`, nb: a - de + 1 }
}
export async function kitReprise($: $, budget: number): Promise<{ texte: string; passages: number; lignes: number } | undefined> {
  const code = (x: string) => EXTENSIONS.test(x)
  const touches = [...new Set([...[...E.tourFichiers].reverse(), ...E.recents])].filter(code).slice(0, 12)
  // 1) les zones changées depuis le dernier commit, 2) les passages lus en dernier
  const modifs: Plage[] = []
  const parRacine = new Map<string, string[]>()
  for (const t of touches.slice(0, 8)) { const rac = await racineDe($, t); if (rac) parRacine.set(rac, [...(parRacine.get(rac) ?? []), t]) }
  for (const [rac, l] of parRacine) {
    try {
      const d = await $.process.run(['git', '-c', 'core.quotepath=off', '-C', rac, 'diff', '-U0', '--no-color', 'HEAD', '--', ...l], { timeoutMs: 8000 })
      if (d.exitCode === 0) modifs.push(...plagesDuDiff(d.stdout, rac))
    } catch { /* pas de git */ }
  }
  const lus = [...E.plages].reverse()
  const choix = fusionner([...lus.slice(0, 4), ...modifs.slice(0, 10), ...lus.slice(4, 16)])
  let lignes = 0
  const blocs: string[] = []
  for (const p of choix) {
    if (budget < 800) break
    const x = await passage($, p, Math.min(budget, 9000))
    if (!x) continue
    blocs.push(x.texte); budget -= x.texte.length; lignes += x.nb
  }
  // les autres fichiers touchés : seulement leur plan
  const montres = new Set(choix.map(p => cle(p.f)))
  const plans: string[] = []
  for (const t of touches) {
    if (montres.has(cle(t)) || plans.length >= 4) continue
    const plan = planFichier(t, await lire($, t), 40)
    if (plan) plans.push(`### ${t}\n${plan}`)
  }
  const som = await sommaireCourt($)
  const chantier = await lireChantier($)
  const notes = notesPourChantier(E.notes, 6000)
  const parts = [
    E.derniereDemande && `## Dernière demande de l'utilisateur, mot pour mot\n${E.derniereDemande.slice(0, 3000)}`,
    chantier && `## Carnet de chantier (tenu par econome ; le disque et l'utilisateur font foi)\n${chantier.replace(/^## /gm, '### ')}`,
    notes && `## Ce que tu as dit et fait depuis la dernière mise à jour du carnet, dans l'ordre\n${notes}`,
    touches.length && `## Fichiers modifiés récemment (le dernier d'abord)\n${touches.map(x => `- ${x}`).join('\n')}`,
    !notes && E.dernieresCommandes.length && `## Dernières commandes\n${E.dernieresCommandes.slice(-6).map(x => `- ${x}`).join('\n')}`,
    blocs.length && `## Passages sur lesquels tu travaillais (contenu actuel, numéros de ligne réels)\n${blocs.join('\n')}`,
    plans.length && `## Plan des autres fichiers touchés (ligne élément)\n${plans.join('\n')}`,
    E.design && `## Design en cours\n${rappelDesign(await vuesARevoir($), await redonnerPage($))}`,
    som && `## Sommaire de la conversation (détail exact d'un échange #n : mcp__econome__rappel)\n${som}`,
  ].filter(Boolean)
  if (!parts.length) return undefined
  return { passages: blocs.length, lignes, texte: `REPRISE (plugin econome) : la conversation vient d'être résumée en plein travail. Voici l'état réel, lu à l'instant sur le disque : continue la tâche en cours sans relire ces passages ni refaire ce qui est fait.\n\n${parts.join('\n\n')}` }
}
// Le kit ne doit jamais remplir à lui seul un petit contexte : taille selon la fenêtre, et sans code si la compaction précédente vient d'avoir lieu
export async function rendreKit($: $, avant: number) {
  const t0 = Date.now()
  const serre = E.pas - E.pasKit < 6
  E.pasKit = E.pas
  try {
    const kit = await kitReprise($, serre ? 0 : Math.min(KIT_EXTRAITS, Math.round(avant * 0.25)))
    if (!kit) return
    await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: [...donnerRegles(), kit.texte].join('\n\n') }] } })
    E.sommaireAJoindre = false
    if (E.design) E.methodeDonnee = true
    T.reprise = (T.reprise ?? 0) + 1
    await noter($, `REPRISE : ${kit.passages} passage(s), ${kit.lignes} lignes, ~${k(Math.round(kit.texte.length / 3.5))} tokens, ${Date.now() - t0} ms`)
  } catch (err) { await noter($, `REPRISE échouée : ${String(err).slice(0, 200)}`) }
}

export async function rappel($: $, e: Record<string, unknown>) {
  const archive = await lire($, fm('archive'))
  if (!archive.trim()) return texteOutil('Archive vide pour cette conversation (rien n\'a encore été archivé).')
  const nums = (Array.isArray(e.numeros) ? e.numeros : []).map(Number).filter(x => x > 0)
  const blocs = archive.split(/\n(?=## #\d+ · )/)
  if (nums.length) {
    const t = blocs.filter(b => nums.includes(Number(/^## #(\d+)/.exec(b.trim())?.[1]))).join('\n').slice(0, 40000)
    return texteOutil(t || `Aucun échange ${nums.join(', ')} dans l'archive (dernier : #${E.echange}).`)
  }
  const question = String(e.question ?? '')
  if (!question) return { deny: 'Donne question (ce que tu cherches) ou numeros (échanges #n à relire).' }
  const corpus = archive.length > 450000 ? '[…début de l\'archive coupé]\n' + archive.slice(-450000) : archive
  const rep = await $.model.complete({
    model: PETIT_MODELE, effort: 'low', maxTokens: 3000, timeoutMs: 60000,
    system: 'On te donne l\'archive mot pour mot d\'une conversation entre un utilisateur et son assistant de code, découpée en échanges #n. L\'assistant a perdu ces détails après un résumé. Renvoie les passages qui répondent à sa question, RECOPIÉS EXACTEMENT (code, commandes, valeurs, chemins, phrases de l\'utilisateur), chacun précédé de son numéro #n. Pas de reformulation. Si rien ne correspond, dis-le en une ligne.',
    prompt: `${corpus}\n\nQUESTION : ${question}`,
  })
  if (!rep.isAnswered) return { deny: `rappel impossible (${rep.reason})` }
  T.memoire = (T.memoire ?? 0) + 1
  void noter($, `RAPPEL « ${question.slice(0, 60)} »`)
  return texteOutil(rep.text)
}

// après une compaction au repos : le carnet et le sommaire reviennent avec le message suivant
// les images regardées avant le résumé, encore sur le disque : la dernière version de chacune
async function vuesARevoir($: $): Promise<string[]> {
  const out: string[] = []
  for (const v of E.vues) { if (out.length >= 4) break; try { if (await $.fs.exists(v)) out.push(v) } catch { /* partie */ } }
  return out
}
export async function retrouvailles($: $): Promise<string[]> {
  if (!E.sommaireAJoindre) return []
  E.sommaireAJoindre = false
  const [chantier, som] = await Promise.all([lireChantier($), sommaireCourt($)])
  const out: string[] = E.hey ? donnerRegles() : []
  if (chantier) out.push(`Carnet de chantier (plugin econome, à jour de la fin du dernier tour ; le disque et l'utilisateur font foi) :\n${chantier}`)
  if (som) out.push(`Sommaire de cette conversation (plugin econome) — chaque échange #n est archivé mot pour mot ; pour un détail exact, mcp__econome__rappel (question ou numeros) :\n${som}`)
  if (E.design) { out.push(rappelDesign(await vuesARevoir($), await redonnerPage($))); E.methodeDonnee = true }
  return out
}

// /clear demandé par l'utilisateur
export async function oublier($: $) {
  E.decision = undefined
  E.design = 0; E.methodeDonnee = false; E.vues = []; E.page = undefined; E.pageLue.clear(); E.pageRappelee = false
  E.lus.clear(); E.demandesEntieres.clear()
  E.plages = []; E.recents = []; E.dernieresCommandes = []; E.derniereDemande = ''
  E.notes = []; E.pasChantier = 0; E.alertes.clear(); E.aControler.clear(); E.copieEnAttente = undefined; E.sommaireAJoindre = false
  await $.fs.write(fc('conclusion'), '')
  await statut($)
}
