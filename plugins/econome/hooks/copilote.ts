// Le copilote : pendant que le modèle démarre, il repère dans la carte les passages de code utiles à la demande.
import { carteReduite } from './carte.ts'
import { E, MAX_MESSAGE, PETIT_MODELE, T, ajouter, cle, f, json, type $, type Copie } from './etat.ts'
import { lire, noter, stats } from './base.ts'
import { COPILOTE_MAX_CARTE, COPILOTE_MAX_LIGNES, SYSTEME_COPILOTE } from './textes.ts'
import { carteAJour } from './cartes.ts'
import { lireChantier } from './chantier.ts'
import { fichierDeStyle } from './design.ts'

// ───────── n°11 : le copilote de contexte ─────────
export async function projetDuMessage($: $, texte: string) {
  if (E.projet && E.projets.length === 1) return E.projets[0]
  const ctx = (await lireChantier($)).toLowerCase()
  const t = texte.toLowerCase()
  const nomme = E.projets.find(p => { const n = (p.split('/').pop() ?? '').toLowerCase(); return n.length > 2 && (t.includes(n) || t.includes(n.replace(/-/g, ' '))) })
  if (nomme) return nomme
  if (E.projetActif) return E.projetActif
  return E.projets.find(p => { const n = (p.split('/').pop() ?? '').toLowerCase(); return n.length > 2 && ctx.includes(n) }) ?? ''
}

export async function copilote($: $, texte: string, contexteConv: string): Promise<Copie | undefined> {
  const t0 = Date.now()
  const racine = await projetDuMessage($, texte)
  if (!racine) return
  const nom = racine.split('/').pop() ?? racine
  let carte = await lire($, f(`cartes/${nom}.md`))
  if (!carte) { try { await carteAJour($, racine); carte = await lire($, f(`cartes/${nom}.md`)) } catch { return } }
  if (!carte) return
  const contexte = contexteConv.trim()
  carte = carteReduite(carte, COPILOTE_MAX_CARTE, [texte, contexte, ...E.recents].join(' '))
  const rep = await $.model.complete({
    model: PETIT_MODELE, effort: 'low', maxTokens: 400, timeoutMs: 15000,
    system: [{ text: SYSTEME_COPILOTE, cache: true }],
    prompt: [{ text: `<carte>\n${carte}\n</carte>`, cache: true }, { text: `\n<contexte>\n${contexte || '(aucun)'}\n</contexte>\n<message>\n${texte.slice(0, MAX_MESSAGE)}\n</message>` }],
  })
  const s = await stats($)
  if (rep.isAnswered) ajouter(s.routeur, rep.usage)
  await $.store.set(E.mesure, s)
  if (!rep.isAnswered) return
  let ex: { f: string; de: number; a: number }[] = []
  try { ex = (json<{ extraits?: { f: string; de: number; a: number }[] }>(rep.text).extraits ?? []).slice(0, 3) } catch { return }
  const blocs: string[] = []
  const proposes: string[] = []
  let budget = COPILOTE_MAX_LIGNES
  for (const x of ex) {
    if (!x || typeof x.f !== 'string' || budget <= 0) continue
    if (E.design && fichierDeStyle(x.f)) continue // tout le CSS de la page est déjà donné
    const abs = `${racine}/${x.f.replace(/^\.?\//, '')}`
    if (!(await $.fs.exists(abs))) continue
    const st = await $.fs.stat(abs)
    if (E.lus.get(cle(abs)) === st.mtimeMs) continue // déjà dans le contexte, inchangé
    const lignes = (await lire($, abs)).split(/\r?\n/)
    const de = Math.max(1, Math.floor(Number(x.de) || 1))
    const a = Math.min(lignes.length, Math.floor(Number(x.a) || de + 80), de + budget - 1)
    if (a < de) continue
    budget -= a - de + 1
    proposes.push(cle(abs))
    blocs.push(`### ${abs} (lignes ${de}-${a} sur ${lignes.length})\n` + lignes.slice(de - 1, a).map((l, i) => `${de + i}\t${l}`).join('\n'))
  }
  if (!blocs.length) return
  return {
    proposes, nom, lignes: COPILOTE_MAX_LIGNES - budget, fichiers: ex.map(x => x.f).join(', '), ms: Date.now() - t0,
    texte: `Copilote econome — extraits de ${nom} probablement utiles pour ce message (lus pour toi, numéros de ligne réels ; vérifie et lis ailleurs si besoin) :\n\n${blocs.join('\n\n')}`,
  }
}
// extraits prêts : joints au résultat d'outil suivant, sauf ceux que le modèle vient de lire lui-même
export async function utiliserCopilote($: $, c: Copie): Promise<string | undefined> {
  E.copieEnAttente = undefined
  const dejaLus = c.proposes.filter(p => E.lus.has(p) || E.plages.some(x => cle(x.f) === p && x.t !== undefined && x.t >= E.debutTour))
  if (dejaLus.length === c.proposes.length) { T.copilote.essais++; T.copilote.touches++; return undefined } // il a visé juste, mais trop tard : rien à joindre
  E.copilote = c.proposes
  E.copiloteTouche = false
  T.copilote.essais++
  await noter($, `COPILOTE ${c.nom} : ${c.proposes.length} extrait(s), ${c.lignes} lignes, ${c.ms} ms`)
  return c.texte
}
