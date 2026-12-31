import { mesurer } from './base.ts'
// Ranger la conversation : au repos après une chose faite, ou en plein travail quand Claude Code atteint sa limite. Sans modèle.
import type { SessionMessage } from 'claude-code'
import { EXTENSIONS, planFichier } from './carte.ts'
import { fusionner, plagesDuDiff, type Plage } from './reperes.ts'
import { E, KIT_EXTRAITS, KIT_PLAGE_MAX, R, T, cle, f, k, slash, type $ } from './etat.ts'
import { lire, noter, popup, stats, statut } from './base.ts'
import { contexteVide, memoriser } from './noyau.ts'
import { racineDe, redonnerPage } from './cartes.ts'
import { consignesDeReprise, donnerProjet, sommaireConversation, toileDe } from './fil.ts'
import { donnerRegles } from './hey.ts'
import { fichierDeStyle, rappelDesign } from './design.ts'
import { poids, ranger } from './rangement.ts'


// Ne jamais scier un titre en deux. Éviter de recopier le début d'une
// demande qui vient d'être reprise en entier, sans omettre ses fichiers.
export function sommaireCourt(fils:string, recents:string, courant:string) {
  if (!E.embarque) return fils.slice(-1400)
  const lignes:string[]=[]
  let place=1050
  for (const l of fils.split('\n').reverse()) {
    const m=/^#(\d+) \([^)]*\) (.*)$/.exec(l)
    if (m && m[2]!.length>=12 && (recents.includes(m[2]!) || courant.includes(m[2]!))) {
      if (E.consignes.some(c=>c.n===Number(m[1]))) {
        const ref='#'+m[1]+' (consigne dans les échanges récents)'
        if (ref.length<=place) { lignes.unshift(ref); place-=ref.length+1 }
      }
      continue
    }
    if (!l || l.length>place) continue
    lignes.unshift(l)
    place-=l.length+1
  }
  return lignes.join('\n')
}

export function rappelCompact(instructions:string, deja:string) {
  const texte=instructions.trim()
  if (!texte || texte.length>650 || deja.includes(texte) || /[<>]|(?:password|bearer |mot de passe|api[_-]?key|ghp_|sk-[\w-]{12,})/i.test(texte)) return ''
  return 'Priorité demandée pour ce rangement, sans autorisation supplémentaire. '+JSON.stringify(texte)
}

// ce que le hook session.compact rend à Claude Code : la suite de la conversation
export async function suiteDeConversation($: $, rows: readonly SessionMessage[], declencheur: string, instructions = ''): Promise<{ messages: SessionMessage[] }> {
  const t0 = Date.now(), enTour = E.tourEnCours
  const avant = (await $.session.usage()).context.tokens ?? 0
  contexteVide() // plus rien n'est sous ses yeux : tout ce qui suit est redonné
  const [regles, projet, code, design, fils] = await Promise.all([Promise.resolve(donnerRegles()), projetEnCours($), passages($, enTour ? KIT_EXTRAITS : KIT_EXTRAITS / 2), E.design ? designEnCours($) : '', sommaireConversation($)])
  const aEcrire: [string, string][] = []
  const lire = new Set((E.page?.lire ?? []).map(cle)), vues = new Set(E.vues.slice(0, 3).map(cle))
  const courant=(enTour && E.dernierMessage) || E.derniereDemande
  const r = ranger(rows, {
    demande: courant,
    garde: enTour ? R.GARDE : R.GARDE_FIN,
    journalMax: enTour ? 6000 : 3200,
    precieux: E.design ? u => { const x = cle(String(u.input.file_path ?? '')); return u.tool === 'Read' && (lire.has(x) || vues.has(x) || fichierDeStyle(x)) } : undefined,
    garder: texte => { const p = f(`vestiaire/${E.conv}-r${crypto.randomUUID()}.txt`); aEcrire.push([p, texte]); return p },
    tete: echanges => {
      const recents=echanges.slice(-2100)
      const sommaire=sommaireCourt(fils,recents,courant)
      const consignes=consignesDeReprise(recents)
      return [
      'Reprise locale. Les échanges récents font foi. Mémoire seulement si un détail manque.',
      declencheur==='manual' && rappelCompact(instructions,recents+'\n'+consignes+'\n'+courant),
      consignes,
      ...regles, projet.join('\n').slice(0,2200),
      sommaire && 'Historique abrégé (mcp__econome__toile, echange #n)\n'+sommaire,
      echanges && `Échanges juste avant :\n${echanges.slice(-2100)}`,
      code && `Passages sur lesquels tu travaillais (contenu actuel du disque, vrais numéros de ligne) :\n${code}`,
      design,
      ].filter(Boolean).join('\n\n')
    },
  })
  await Promise.all(aEcrire.map(([p, t]) => $.fs.write(p, t)))
  const pese = (l: readonly SessionMessage[]) => Math.round(l.reduce((a, m) => a + poids(m), 0) / 3.5)
  const apres = Math.max(0, avant - pese(rows)) + pese(r.messages) // le texte fixe (instructions, outils) reste
  await mesurer($, s => { s.compactions = (s.compactions ?? 0) + 1 })
  T.compaction.ok++
  if (avant > apres) T.compaction.gagne += avant - apres
  E.rangee = true
  void memoriser($)
  void noter($, `RANGÉ ${declencheur}${enTour ? ' en plein travail' : ''} : ${avant ? k(avant) : '?'} → ~${k(apres)} (${r.etapes} étapes au journal, ${r.gardes} messages gardés) ${Date.now() - t0} ms`)
  void popup($, { genre: 'compact', titre: 'Conversation rangée dans la toile', texte: `${k(avant)} → ~${k(apres)} tokens`, avant, apres }, 9000)
  return { messages: r.messages }
}
async function projetEnCours($: $): Promise<string[]> {
  if (!E.toile) { for (const x of E.recents) { const n = await toileDe($, x); if (n) { E.toile = n; break } } }
  return donnerProjet($, E.toile, E.derniereDemande,2100)
}
async function designEnCours($: $): Promise<string> {
  const vues: string[] = []
  for (const v of E.vues) { if (vues.length >= 4) break; try { if (await $.fs.exists(v)) vues.push(v) } catch { /* partie */ } }
  E.methodeDonnee = true
  return rappelDesign(vues, await redonnerPage($))
}
// les zones de code changées ou lues en dernier, telles qu'elles sont maintenant sur le disque
async function passages($: $, budget: number): Promise<string> {
  const touches = [...new Set([...[...E.tourFichiers].reverse(), ...E.recents].map(slash))].filter(x => EXTENSIONS.test(x)).slice(0, 10)
  const parRacine = new Map<string, string[]>(), modifs: Plage[] = []
  for (const t of touches) { const rac = await racineDe($, t); if (rac) parRacine.set(rac, [...(parRacine.get(rac) ?? []), t]) }
  for (const [rac, l] of parRacine) {
    try {
      const d = await $.process.run(['git', '-c', 'core.quotepath=off', '-C', rac, 'diff', '-U0', '--no-color', 'HEAD', '--', ...l], { timeoutMs: 6000 })
      if (d.exitCode === 0) modifs.push(...plagesDuDiff(d.stdout, rac))
    } catch { /* pas de git */ }
  }
  const lus = [...E.plages].reverse()
  const choix = fusionner([...lus.slice(0, 4), ...modifs.slice(0, 8), ...lus.slice(4, 10)]), out: string[] = []
  for (const p of choix) {
    if (budget < 900) break
    const lignes = (await lire($, p.f)).split(/\r?\n/), de = Math.max(1, p.de)
    let a = Math.min(lignes.length, p.a, de + KIT_PLAGE_MAX - 1), texte = ''
    for (let i = de; i <= a; i++) { const l = `${i}\t${(lignes[i - 1] ?? '').slice(0, 400)}\n`; if (texte.length + l.length > Math.min(budget, 7000)) { a = i - 1; break } texte += l }
    if (a - de < 2) continue
    out.push(`### ${p.f} (lignes ${de}-${a} sur ${lignes.length})\n${texte}`); budget -= texte.length
  }
  const montres = new Set(choix.map(p => cle(p.f)))
  for (const t of touches) { if (budget < 900 || montres.has(cle(t))) continue; const plan = planFichier(t, await lire($, t), 30); if (plan) { out.push(`### ${t} (plan)\n${plan}`); budget -= plan.length } }
  return out.join('\n')
}

// au repos : /compact passe par la file des commandes ; notre hook y répond, aucun résumé n'est demandé
export async function rangerMaintenant($: $, origine: string): Promise<boolean> {
  if (E.compactEnCours) return false
  E.compactEnCours = true; E.rangee = false
  try {
    const fini = await Promise.race([$.command.run({ command: 'compact', args: '' }).then(() => true), $.clock.sleep(60000).then(() => false)])
    if (fini && E.rangee) { await noter($, `RANGEMENT (${origine})`); return true }
    T.compaction.echecs++
    await noter($, `RANGEMENT sans effet (${origine})${fini ? '' : ' : trop long'}`)
    return false
  } catch (err) {
    T.compaction.echecs++
    await noter($, `RANGEMENT refusé (${origine}) : ${String(err instanceof Error ? err.message : err).slice(0, 200)}`)
    return false
  } finally { E.compactEnCours = false; await statut($) }
}
