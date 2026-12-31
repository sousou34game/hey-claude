import { mesurer } from './base.ts'
// Une chose vient d'être faite : l'échange est archivé, la toile mise à jour, le travail contrôlé, puis la conversation rangée si elle est
// devenue lourde. Tout se passe pendant que l'utilisateur lit.
import { E, R, T, ajouter, fc, vide, type $, type Usage } from './etat.ts'
import { lire, noter, sauverThermo, stats, statut, suivreCout } from './base.ts'
import { cartesDe } from './cartes.ts'
import { controleFinal } from './controles.ts'
import { archiver, retenirReprise, scribe, titrer, toileDe, type Echange } from './fil.ts'
import { memoriser, sansCasser } from './noyau.ts'
import { sonnerFin } from './vscode/sonnette.ts'

// turn.complete donne un total attribué au dernier modèle. Une seule source
// par tour, y compris si le contexte a été rangé entre deux étapes.
let etapes = 0
export async function mesurerEtape($: $, usage: Usage & { model:string }) {
  await mesurer($, s => ajouter(s.parModele[usage.model] ??= vide(), usage))
  etapes++
}
export function aResumer(fini:boolean, fichiers:number, pas:number) {
  return fini && (fichiers >= 2 || (fichiers === 1 && pas >= 5))
}
export async function finDeTour($: $, principal: boolean, raison: string, reponse: string, usage: Usage | undefined, modele: string | undefined) {
  const deja = principal && etapes>0
  if (principal) etapes = 0
  await mesurer($, s => {
    if (!deja && usage && modele) ajouter(s.parModele[modele] ??= vide(), usage)
  },principal)
  if (principal) {
    E.finTour = Date.now()
    if (E.actif && E.syntheses && E.base && reponse) await $.fs.write(fc('conclusion'), reponse)
    E.coachTour = { dit: new Set() }
    await sauverThermo($)
    await statut($)
  }
  if (!principal || !E.actif || !E.base) return
  const demande = E.dernierMessage, tour = E.tourId
  E.dernierMessage = ''
  // Figer la demande et les fichiers avant le prochain message ou la fermeture du CLI.
  const echange = await sansCasser($, 'archive', () => archiver($,demande,reponse))
  if (echange && E.embarque && !E.syntheses) {
    await sansCasser($, 'sommaire local', () => titrer($,echange,''))
    const fichier=echange.fichiers.at(-1)
    if (fichier) await sansCasser($, 'reprise locale', async () => {
      const nom = await toileDe($,fichier)
      if (!nom || E.tourId!==tour) return
      E.toile = nom
      await retenirReprise($,echange,demande,reponse,raison==='answer')
    })
    E.notes=[]
  }
  await memoriser($)
  $.clock.after(0, () => { void suiteDuTour($, demande, reponse, raison === 'answer', tour, raison, echange).catch(err => noter($, `FIN DE TOUR : ${String(err).slice(0, 200)}`)) })
}

async function suiteDuTour($: $, demande: string, reponse: string, fini: boolean, tour: number, raison: string, echange: Echange|undefined) {
  const libre = () => E.actif && E.tourId === tour && !E.tourEnCours && !E.compactEnCours // aucun nouveau message entre-temps
  if (!libre()) return
  if (E.cartesSales.size) { const r = [...E.cartesSales]; E.cartesSales.clear(); await cartesDe($, r) }
  if (!libre()) return
  // le projet de cet échange est celui des fichiers qu'il a changés, le dernier d'abord
  let change = false
  for (const x of [...(echange?.fichiers ?? [])].reverse()) { const n = await toileDe($, x); if (n) { E.toile = n; change = true; break } }
  if (E.hey && !E.travail && !change) { if (libre()) E.notes=[]; if (echange && E.syntheses) await titrer($, echange, ''); return } // petite question : sa phrase, sans modèle
  // la toile et le contrôle en même temps
  if (E.syntheses && change && echange && libre()) await sansCasser($, 'reprise locale', () => retenirReprise($,echange,demande,reponse,fini))
  const aDire = E.syntheses && libre() && aResumer(fini, echange?.fichiers?.length ?? 0, E.pasTour)
  if (!aDire && libre()) E.notes = []
  const toile = (aDire ? scribe($, { demande, reponse, fichiers: echange?.fichiers }) : Promise.resolve(undefined))
    .then(async m => { if (echange && E.syntheses) await titrer($, echange, m?.titre ?? ''); await memoriser($); return m })
  const reveille = fini && (await controleFinal($, tour))
  if (!E.hey && !reveille && libre()) await sonnerFin($, raison, reponse)
  await toile
  await sauverThermo($)
  // Claude Code déclenche le rangement à la demande ou à la limite du contexte.

}
export async function conclusionPrecedente($: $) { return await lire($, fc('conclusion')) }
