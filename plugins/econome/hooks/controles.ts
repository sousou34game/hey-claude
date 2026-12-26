// Contrôles automatiques : après chaque modification (dès que ça se calme), les outils de vérification du projet passent en fond.
// Le modèle n'apprend que les erreurs NOUVELLES ; s'il a déjà fini son tour, il est réveillé, une seule fois par demande.
import { CONTROLE, E, R, T, cle, f, nomProjet, type $, type Erreur } from './etat.ts'
import { lancerNode, lire, noter, popup } from './base.ts'

const versions = new Map<string, number>()      // racine → numéro de la dernière modification
const touchesDuTour = new Map<string, Set<string>>()
let file: Promise<unknown> = Promise.resolve()   // un seul contrôle à la fois, tous projets confondus (le PC sert aussi à autre chose)

// qui a modifié quoi : les erreurs d'un agent au travail lui sont dites à lui, pas à la conversation principale
const auteurs = new Map<string, string>()        // fichier → agent
const auTravail = new Set<string>()              // agents dont le tour n'est pas fini
const cleF = (racine: string, rel: string) => cle(`${racine}/${rel}`)
export function noterAuteur(fichiers: string[], agent: string | undefined, parDate = false) {
  if (agent) auTravail.add(agent)
  for (const x of fichiers) {
    if (!agent) auteurs.delete(cle(x))
    else if (!parDate || !auteurs.has(cle(x))) auteurs.set(cle(x), agent) // reconnu à sa date : un auteur déjà sûr reste l'auteur
  }
}
export function agentFini(agent: string) { auTravail.delete(agent) }
const pour = (racine: string, x: Erreur) => { const a = auteurs.get(cleF(racine, x.f)); return a && auTravail.has(a) ? a : undefined }
// retire des alertes celles que `garder` désigne, et les rend
function prendre(garder: (racine: string, x: Erreur) => boolean): [string, Erreur[]][] {
  const out: [string, Erreur[]][] = []
  for (const [racine, l] of [...E.alertes]) {
    const pris = l.filter(x => garder(racine, x)), reste = l.filter(x => !garder(racine, x))
    if (pris.length) out.push([racine, pris])
    if (reste.length) E.alertes.set(racine, reste); else E.alertes.delete(racine)
  }
  return out
}
// l'agent a fini : un dernier contrôle de ce qu'il a modifié, dont le résultat est joint à son rapport
export async function erreursDeLAgent($: $, agent: string): Promise<string> {
  const siens = [...auteurs].filter(([, a]) => a === agent).map(([x]) => x)
  agentFini(agent)
  if (!siens.length) return ''
  const racines = [...E.aControler.keys()].filter(r => siens.some(x => x.startsWith(cle(r) + '/')))
  const passes = Promise.all(racines.map(r => { versions.set(r, (versions.get(r) ?? 0) + 1); return controler($, r, 'pendant') }))
  await Promise.race([passes, $.clock.sleep(20000)]) // trop long : les erreurs arriveront à la conversation principale
  const l = prendre((r, x) => auteurs.get(cleF(r, x.f)) === agent)
  for (const x of siens) if (auteurs.get(x) === agent) auteurs.delete(x)
  return l.map(([r, x]) => texteErreurs(r, x, 'dans les fichiers modifiés par cet agent')).join('\n\n')
}

export function prevoirControle($: $, racine: string, fichiers: string[]) {
  if (!E.actif || !E.base || !racine) return
  for (const m of [E.aControler, touchesDuTour]) { const s = m.get(racine) ?? new Set<string>(); for (const x of fichiers) s.add(x); m.set(racine, s) }
  const v = (versions.get(racine) ?? 0) + 1
  versions.set(racine, v)
  $.clock.after(R.CONTROLE_MS, () => { if (versions.get(racine) === v) void controler($, racine, 'pendant') })
}

const id = (x: Erreur) => `${x.f}|${x.t}`
type Bilan = { ok?: boolean; nouvelles?: Erreur[]; restantes?: Erreur[]; corrigees?: number; faits?: string[]; absents?: string[]; ms?: number }
export function controler($: $, racine: string, moment: 'pendant' | 'fin'): Promise<void> {
  const faire = async () => {
    const attente = E.aControler.get(racine) ?? new Set<string>()
    const liste = moment === 'fin' ? [...new Set([...attente, ...(touchesDuTour.get(racine) ?? [])])] : [...attente]
    E.aControler.delete(racine)
    const nom = nomProjet(racine)
    if (!liste.length || (moment === 'fin' && !attente.size && !(await resteAFaire($, nom)))) return
    try {
      const b = (await lancerNode($, [`${E.scripts}/controler.mjs`, racine, f('controles'), moment, ...liste.slice(-60)], 240000)) as Bilan
      T.controles.lances++
      T.controles.ms += b.ms ?? 0
      T.controles.erreurs += b.nouvelles?.length ?? 0
      T.controles.corrigees += b.corrigees ?? 0
      // les erreurs déjà trouvées mais pas encore dites restent à dire si elles sont toujours là
      const pasDites = new Set((E.alertes.get(racine) ?? []).map(id))
      const aDire = [...(b.nouvelles ?? []), ...(b.restantes ?? []).filter(x => pasDites.has(id(x)))]
      if (aDire.length) E.alertes.set(racine, aDire); else E.alertes.delete(racine)
      const faits = (b.faits ?? []).join(', ')
      if (b.nouvelles?.length || b.corrigees) await noter($, `CONTROLE ${nom} (${moment}, ${faits}) : ${b.nouvelles?.length ?? 0} nouvelle(s), ${b.corrigees ?? 0} corrigée(s), ${b.restantes?.length ?? 0} restante(s), ${b.ms ?? 0} ms`)
      if (b.absents?.length && !E.controleDit.has('absents:' + racine)) { E.controleDit.add('absents:' + racine); infos.push(`econome — contrôle automatique : outil(s) absent(s) sur ce PC pour ${nom} : ${b.absents.join(', ')}. Ces vérifications-là ne sont donc PAS faites.`) }
      if (aDire.length) return
      if (b.corrigees && !b.restantes?.length) infos.push(`econome — contrôle automatique de ${nom} repassé : les erreurs signalées sont corrigées.`)
      else if (faits && !b.restantes?.length && !E.controleDit.has('ok:' + racine)) { E.controleDit.add('ok:' + racine); infos.push(`econome — contrôle automatique de ${nom} : rien à signaler (${faits}). Il repasse après chaque modification et ne te dira que les erreurs nouvelles.`) }
    } catch (err) { await noter($, `CONTROLE ${nom} impossible : ${String(err).slice(0, 200)}`) }
  }
  const p = file.then(faire, faire)
  file = p
  return p
}

// rien n'a changé depuis le dernier contrôle : la fin de tour n'a d'intérêt que pour les vérifications gardées pour elle
async function resteAFaire($: $, nom: string) {
  try {
    if (((JSON.parse((await lire($, f('controles.json'))) || '{}') as Record<string, unknown[]>)[nom] ?? []).length) return true
    return Object.keys((JSON.parse((await lire($, f(`controles/${nom}.json`))) || '{}') as { lents?: object }).lents ?? {}).length > 0
  } catch { return true }
}

let infos: string[] = []
function texteErreurs(racine: string, l: Erreur[], ou = 'depuis tes modifications') {
  const vus = l.slice(0, 15)
  return `econome — contrôle automatique de ${nomProjet(racine)} : ${l.length} erreur(s) nouvelle(s) ${ou} :\n`
    + vus.map(x => `- ${x.f}:${x.l} — ${x.t} [${x.o}]`).join('\n') + (l.length > vus.length ? `\n(… ${l.length - vus.length} autres)` : '')
}
// ce que le modèle doit apprendre maintenant (joint à un résultat d'outil ou au message suivant) ; vidé en le lisant
export function alertesADire(agent?: string): string[] {
  const out = agent ? [] : [...infos]
  if (!agent) infos = []
  for (const [racine, l] of prendre((r, x) => pour(r, x) === agent)) out.push(`${texteErreurs(racine, l)}\nCorrige-les (si c'est une étape intermédiaire que tu allais compléter, termine-la d'abord). Le contrôle repasse tout seul après ta correction.`)
  return out
}
// fin du tour : dernier contrôle, avec les vérifications propres au projet. true = la session a été réveillée pour corriger
export async function controleFinal($: $, tour: number): Promise<boolean> {
  const racines = [...touchesDuTour.keys()]
  if (!racines.length) return false
  const libre = () => E.tourId === tour && !E.tourEnCours
  for (const r of racines) {
    versions.set(r, (versions.get(r) ?? 0) + 1) // le contrôle « pendant » encore prévu n'a plus lieu d'être
    // un agent y travaille encore : pas les vérifications longues, son code n'est peut-être qu'à moitié écrit
    const occupe = [...auteurs].some(([x, a]) => auTravail.has(a) && x.startsWith(cle(r) + '/'))
    await controler($, r, occupe ? 'pendant' : 'fin')
  }
  infos = [] // « tout va bien » n'intéresse plus personne une fois le tour rendu
  if (![...E.alertes].some(([r, l]) => l.some(x => !pour(r, x))) || !libre()) return false // un nouveau message est arrivé : les erreurs seront dites dans son tour
  if (!E.fondOk || E.reveilsTour >= 1) return false
  E.reveilsTour++
  T.controles.reveils++
  const pris = prendre((r, x) => !pour(r, x))
  const l = pris.map(([r, x]) => texteErreurs(r, x)).join('\n\n')
  const n = pris.reduce((a, [, x]) => a + x.length, 0)
  await popup($, { genre: 'controle', titre: 'Contrôle automatique', texte: `${n} erreur(s) trouvée(s) après la réponse, Claude les corrige` })
  await noter($, `CONTROLE réveil : ${n} erreur(s)`)
  try {
    await $.prompt.submit({ text: `${CONTROLE} (message du plugin econome, pas de l'utilisateur) — vérification faite après ta réponse.\n\n${l}\n\nCorrige ces erreurs, puis dis en une ou deux phrases ce qui a été corrigé. Si l'une d'elles n'en est pas une, explique-le en une phrase sans rien changer.`, wait: false })
    return true
  } catch (err) { await noter($, `CONTROLE réveil impossible : ${String(err).slice(0, 160)}`); return false }
}
// nouvelle demande de l'utilisateur : les compteurs du tour repartent
export function nouveauTourControles() {
  touchesDuTour.clear()
  E.reveilsTour = 0
  for (const x of [...E.controleDit]) if (x.startsWith('ok:')) E.controleDit.delete(x)
}
