// Le carnet de chantier : objectif, décisions, fait, en cours, reste à faire, pièges — tenu à jour en fond par un petit modèle.
// Un fichier par conversation et par projet (deux conversations ne s'écrasent pas), recopié dans carnets/<projet>.md pour la suivante.
import { E, SONNET, T, f, maintenant, projetCourant, type $ } from './etat.ts'
import { demander, lire, noter } from './base.ts'
import { SYSTEME_CHANTIER } from './textes.ts'
import { lireReponseChantier, notesPourChantier, type MajChantier } from './carnet.ts'

const fichier = (nom: string) => f(`chantiers/${E.conv}-${nom || 'general'}.md`)
const sansDate = (t: string) => t.trim().replace(/^\(\d{4}-\d{2}-\d{2}[^)]*\)\s*/, '')

// le carnet de cette conversation pour le projet du moment ('' s'il n'existe pas encore)
export async function lireChantier($: $) { return sansDate(await lire($, fichier(projetCourant()))) }

// ce qu'une autre conversation a laissé sur ce projet, avec les carnets voisins récents quand il y en a plusieurs en parallèle
export async function chantierDuProjet($: $, nom: string) {
  const carnet = (await lire($, f(`carnets/${nom}.md`))).trim()
  if (!carnet) return ''
  const autres: string[] = []
  try {
    for (const x of await $.fs.list(f('chantiers'))) {
      if (x.kind !== 'file' || !x.name.endsWith(`-${nom}.md`) || x.name.startsWith(E.conv) || Date.now() - x.mtimeMs > 3 * 24 * 3600000) continue
      if (sansDate(await lire($, f(`chantiers/${x.name}`))) !== sansDate(carnet)) autres.push(f(`chantiers/${x.name}`))
    }
  } catch { /* dossier pas encore créé */ }
  return carnet + (autres.length ? `\n\nAutre(s) carnet(s) récent(s) du même projet, tenus par d'autres conversations : ${autres.slice(0, 3).join(', ')}` : '')
}

// une mise à jour à la fois, dans l'ordre
let file: Promise<unknown> = Promise.resolve()
export function majChantier($: $, o: { demande: string; reponse: string; fichiers?: string[] }): Promise<MajChantier | undefined> {
  const nom = projetCourant(), conv = E.conv, ou = fichier(nom)
  const notes = E.notes
  E.notes = []; E.pasChantier = 0
  const faire = async () => {
    const t0 = Date.now()
    try {
      const actuel = sansDate(await lire($, ou))
      const herite = actuel || !nom ? '' : sansDate(await lire($, f(`carnets/${nom}.md`)))
      const prompt = [
        `AUJOURD'HUI : ${maintenant()} · PROJET : ${nom || '(aucun projet précis)'}`,
        actuel ? `<carnet_actuel>\n${actuel}\n</carnet_actuel>` : herite ? `<carnet_actuel source="conversation précédente sur ce projet : garder ce qui reste vrai et utile">\n${herite}\n</carnet_actuel>` : '<carnet_actuel>\n(vide : premier carnet)\n</carnet_actuel>',
        `<demande_utilisateur>\n${o.demande.slice(0, 5000) || '(aucune nouvelle demande : suite automatique du travail)'}\n</demande_utilisateur>`,
        `<ce_que_l_assistant_a_dit_et_fait>\n${notesPourChantier(notes, 14000) || '(rien de noté)'}\n</ce_que_l_assistant_a_dit_et_fait>`,
        o.fichiers?.length ? `<fichiers_modifies>\n${o.fichiers.slice(0, 40).join('\n')}\n</fichiers_modifies>` : '',
        o.reponse ? `<reponse_finale>\n${o.reponse.length > 7000 ? o.reponse.slice(0, 4000) + '\n[…]\n' + o.reponse.slice(-3000) : o.reponse}\n</reponse_finale>` : '<reponse_finale>(travail en cours, pas encore rendu)</reponse_finale>',
      ].filter(Boolean).join('\n\n')
      const r = lireReponseChantier(await demander($, SYSTEME_CHANTIER, prompt, SONNET, 3000, 90000))
      if (r.carnet) {
        if (actuel) await $.fs.write(ou.replace(/\.md$/, '.avant.txt'), actuel)
        await $.fs.write(ou, `(${maintenant()}) ${r.carnet}\n`)
        if (nom) await $.fs.write(f(`carnets/${nom}.md`), `(${maintenant()}) ${r.carnet}\n`)
      }
      T.chantier.maj++
      await noter($, `CHANTIER ${nom || 'general'} : ${r.carnet ? `${r.carnet.length} car.` : 'carnet hors format, ancien gardé'}${r.fini ? ' · étape finie' : ''} ${Date.now() - t0} ms`)
      return r
    } catch (err) {
      T.chantier.echecs++
      if (E.conv === conv) E.notes = [...notes, ...E.notes].slice(-120) // rien n'est perdu : repris à la prochaine mise à jour
      await noter($, `CHANTIER échoué : ${String(err).slice(0, 200)}`)
      return undefined
    }
  }
  const p = file.then(faire, faire)
  file = p
  return p
}
// ce que le modèle vient de dire ou de faire, retenu pour le carnet
export function noterFait(ligne: string) {
  const l = ligne.trim()
  if (l) E.notes = [...E.notes, l].slice(-120)
}
