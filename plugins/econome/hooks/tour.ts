// Fin de tour : mesures, archive, carnet de chantier, dernier contrôle, puis compaction — tout pendant que l'utilisateur lit.
import { E, PALIER_SECU, R, T, ajouter, fc, vide, type $, type Usage } from './etat.ts'
import { lire, memoriser, noter, sauverThermo, stats, statut, suivreCout } from './base.ts'
import { cartesDe } from './cartes.ts'
import { archiver, titrer } from './memoire.ts'
import { majChantier } from './chantier.ts'
import { compacter } from './compaction.ts'
import { controleFinal } from './controles.ts'
import { sonnerFin } from './sonnette.ts'

export async function finDeTour($: $, principal: boolean, raison: string, reponse: string, usage: Usage | undefined, modele: string | undefined) {
  const fini = raison === 'answer'
  const s = await stats($)
  if (usage && modele) ajouter(s.parModele[modele] ??= vide(), usage)
  if (principal) {
    E.finTour = Date.now()
    await suivreCout($, s)
    if (E.actif && E.base && reponse) await $.fs.write(fc('conclusion'), reponse)
    // le copilote a-t-il visé juste ?
    if (E.copilote.length) { if (E.copiloteTouche) T.copilote.touches++; E.copilote = [] }
    E.copieEnAttente = undefined
    E.coachTour = { petits: 0, images: 0, navig: 0, dit: new Set() }
    await sauverThermo($)
    await statut($)
  }
  await $.store.set(E.mesure, s)
  if (!principal || !E.actif || !E.base) return
  const demande = E.dernierMessage, tour = E.tourId
  E.dernierMessage = ''
  await memoriser($)
  $.clock.after(0, () => { void suiteDuTour($, demande, reponse, raison, tour).catch(err => noter($, `FIN DE TOUR : ${String(err).slice(0, 200)}`)) })
}

// `libre` : aucun nouveau message n'est arrivé entre-temps
async function suiteDuTour($: $, demande: string, reponse: string, raison: string, tour: number) {
  const fini = raison === 'answer'
  const libre = () => E.tourId === tour && !E.tourEnCours && !E.compactEnCours
  if (E.cartesSales.size) { const r = [...E.cartesSales]; E.cartesSales.clear(); await cartesDe($, r) }
  if (E.hey && !E.travail) { await archiver($, demande, reponse); return }
  const echange = await archiver($, demande, reponse)
  // carnet et contrôle en même temps
  const pCarnet = (E.notes.length || demande.trim().length + reponse.trim().length > 60 ? majChantier($, { demande, reponse, fichiers: echange?.fichiers }) : Promise.resolve(undefined))
    .then(async m => { if (echange) await titrer($, echange, m?.titre ?? ''); return m })
  const reveille = fini && (await controleFinal($, tour))
  if (!reveille && libre()) await sonnerFin($, raison, reponse)
  await sauverThermo($)
  if (reveille) { await pCarnet; return } // la suite du travail décidera de la compaction
  const tokens = (await $.session.usage()).context.tokens ?? 0
  if (E.testCompact) { E.testCompact = false; await pCarnet; await compacter($, tokens, 'test') }
  else if (!fini) { /* tour interrompu : /compact serait refusé ; ce sera fait à la fin du prochain */ }
  else if (tokens > R.COMPACT_ETAPE) { if (libre()) await compacter($, tokens, tokens > PALIER_SECU ? 'palier' : 'fin-de-tour') }
  // « étape finie » : pas pendant un design, où il faut ensuite regarder de nouveau les images et relire le CSS (v0.11)
  else if (tokens > R.COMPACT_MIN && reponse && demande && (!E.design || E.test)) { if ((await pCarnet)?.fini && libre()) await compacter($, tokens, 'etape') }
  // absence longue → compaction juste avant que le cache n'expire (relue au tarif cache, pas plein tarif)
  if (tokens > R.FROID_COMPACT) {
    $.clock.after(Math.max(1000, R.FROID_AVANT_MS - (Date.now() - E.finTour)), async () => {
      if (!libre()) return
      const t = (await $.session.usage()).context.tokens ?? 0
      if (t > R.FROID_COMPACT) { T.compaction.froid++; await compacter($, t, 'absence') }
    })
  }
  await pCarnet
}
export async function conclusionPrecedente($: $) { return await lire($, fc('conclusion')) }
