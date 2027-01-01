import { cible, sansInterdictionEcriture } from './cible.ts'
import { signalEchec } from './reperes.ts'
// Un message arrive : de quoi parle-t-il, et que donner à Claude pour qu'il ne soit pas perdu ? Aucun modèle n'est appelé avant sa réponse.
import { decider, modelePour, trivial, court, annonceReglage, voulu } from './decision.ts'
import { E, type $ } from './etat.ts'
import { noter, popup, statut } from './base.ts'
import { donnerPage, projetsConnus } from './cartes.ts'
import { alertesADire, nouveauTourControles } from './controles.ts'
import { versionPlusRecente } from './demarrage.ts'
import { METHODE_DESIGN, demandeDesign, projetNomme as racineNommee, propre, suiteDesign } from './design.ts'
import { dernierFil, donnerProjet, etatProjet, listeProjets, projetNomme, projetParFiche } from './fil.ts'
import { demandeSuite, donnerRegles, modeleDeTravail } from './hey.ts'
import { leconDuMessage } from './lecons.ts'
import { memoriser, sansCasser } from './noyau.ts'
import { conclusionPrecedente } from './tour.ts'

const RESERVE = 3600000 // la conversation reste en réserve une heure (la réserve de 5 min pèse autant dans son quota : mesuré le 31 déc. 2026)


// la toile du projet dont il parle : son sommaire une fois, puis seulement les fiches qui touchent à la demande
async function toileDuMessage($: $, ecrit: string, suite: boolean, petite: boolean): Promise<string[]> {
  const rien = trivial(ecrit)

  const nom = rien && petite ? '' : (await projetNomme($, ecrit)) || (E.toile || rien ? '' : await projetParFiche($, ecrit))
  if (nom) E.toile = nom
  if (suite && !nom) return dernierFil($, ecrit, petite ? 1900 : 3000)
  if (E.toile) return donnerProjet($, E.toile, rien ? '' : ecrit, petite ? 1900 : 3000)
  return /\b(?:liste|quels?|montre).{0,30}\bprojets?\b/i.test(ecrit) ? listeProjets($, true) : []

}

// Seul le dernier tour achevé est concerné. Ni recherche sur disque, ni
// extrait de l'ancienne réponse. Réinitialisé par /compact et /clear.
export function suiteCorrection(t:string) {
  if (!E.embarque || E.tourEnCours || !E.modificationsPrecedentes.length || !E.cwd || t.length>1100 ||
    /(?:autre projet|nouve(?:au|lle) projet|autre dossier|oublie|repars de z[ée]ro|sans toucher|ne modifie|ne change|question seulement|explique seulement)/i.test(t) ||
    !/(?:apr[eè]s (?:ta |la |tes |les )?(?:(?:premi[eè]re|derni[eè]re|pr[ée]c[ée]dente)s? )?(?:corrections?|modifications?)|(?:ta|la) (?:correction|modification) (?:pr[ée]c[ée]dente|que tu)|tu viens de (?:faire|modifier|corriger)|garde (?:tout )?le reste|conserve (?:tout )?le reste|sur (?:ce|les m[eê]mes?) fichiers?\b)/i.test(t)) return ''
  const accueil=E.cwd.toLowerCase()===E.home.toLowerCase()
  const base=(accueil ? E.projetActif : E.cwd).replace(/\\/g,'/').replace(/\/$/,'')
  if (!base || base.toLowerCase()===E.home.toLowerCase() || (accueil &&
    (!base.toLowerCase().startsWith(E.home.toLowerCase()+'/') || /\/(?:\.|appdata\/)/i.test(base) ||
      !E.modificationsPrecedentes.every(x=>x.replace(/\\/g,'/').toLowerCase().startsWith(base.toLowerCase()+'/'))))) return ''
  const fichiers=E.modificationsPrecedentes.map(x=>x.replace(/\\/g,'/')).map(x=>x.toLowerCase().startsWith(base.toLowerCase()+'/') ? x.slice(base.length+1) : x)
  if (fichiers.some(x=>x.length>120 || !/^(?:[\p{L}\d_-][\p{L}\d_.-]*\/){0,7}[\p{L}\d_-][\p{L}\d_.-]*\.[a-zA-Z0-9]{1,6}$/u.test(x) || /(?:private|secret|token|password|credential|keychain|\.env)/i.test(x))) return ''
  const cites=[...t.matchAll(/(?:^|\s)([\w/-]+\.[a-z]{2,5})\b/ig)]
  if (cites.some(m=>!fichiers.includes(m[1]!))) return ''
  return 'Fichiers modifiés au tour précédent dans ce projet '+JSON.stringify(fichiers)+'. Si la correction les concerne, réutilise le contexte récent, vérifie les incertitudes et regroupe les changements liés.'
}

export async function messageArrive($: $, texte: string, images: boolean): Promise<string[]> {
  const ecrit = propre(texte), extrait = ecrit.slice(0, 80).replace(/\n/g, ' ')
  if (!E.embarque) void versionPlusRecente($)
  E.tourId++
  E.debutDemande = Date.now(); E.finSonnee = false
  if (!E.tourEnCours) { E.lu = 0; E.luEtape = 0; E.demandesEntieres.clear() }
  E.dernierMessage = E.dernierMessage ? `${E.dernierMessage}\n\n${texte}` : texte // envoyé en plein travail : les deux demandes comptent
  if (!trivial(ecrit)) E.derniereDemande = ecrit.slice(0, 6000)
  if (!E.tourEnCours) { E.debutTour = Date.now(); E.pasTour = 0; nouveauTourControles() }
  const design = demandeDesign(ecrit), dejaDesign = E.design > 0
  const premiere = E.echange === E.debutEchange && !E.fichesDonnees.size, suite = premiere && demandeSuite(ecrit)

  const local = !images && !design && !E.tourEnCours && !texte.includes('\n<<<\n') ? await sansCasser($, 'cible', () => cible($, ecrit)) : ''
  const reglageDemande = voulu(ecrit)
  const simple = !images && !design && !suite && !E.tourEnCours && !reglageDemande.effort && !reglageDemande.modele && !E.decision?.voulu
  const courtSeul = simple && (/^(merci|mrc|thx|bonjour|salut|top|parfait|super)[!. ]*$/i.test(ecrit) || /^[\d ()+*/.,=?%-]+$/.test(ecrit))
  if (E.hey && !E.travail) E.travail = design || modeleDeTravail(await $.session.model())
  if (courtSeul || (simple && E.hey && !E.travail)) {
    E.decision = undefined; E.modele = undefined
    if (local) return [local]
    if (courtSeul || !/\b(?:projets?|reprendre|reprends?|souviens|derni[eè]re fois)\b/i.test(ecrit)) return []
    const bref = ((await sansCasser($, 'toile', () => toileDuMessage($, ecrit, suite, true))) ?? []).join('\n')
    return bref ? [bref.slice(0,2000)] : []
  }

  // le mode design tient quelques messages, l'effort est choisi sur place
  E.design = suiteDesign(E.design, { design, neutre: trivial(ecrit) || court(ecrit) })
  if (E.design && !dejaDesign) {
    void noter($, `DESIGN allumé « ${extrait} »`)
    void popup($, { genre: 'carnet', titre: 'Mode design', texte: 'lectures ciblées et vérification du rendu' })
  } else if (!E.design && dejaDesign) { E.methodeDonnee = false; void noter($, 'DESIGN éteint') }
  const d = E.decision = decider(texte, E.decision, { images, design: E.design > 0, enCours: E.tourEnCours })
  // Hey Claude a déjà appliqué le choix de la barre, y compris en mode Auto.
  if (E.modeleBarre) E.modele = undefined
  else await sansCasser($, 'modèle', async () => {
    const froid = !E.finTour || Date.now() - E.finTour > RESERVE
    E.modele = modelePour(d, { grand: modeleDeTravail(await $.session.model()), froid, ctx: (await $.session.usage()).context.tokens ?? 0, avant: E.modele, enCours: E.tourEnCours })
  })
  void noter($, `DECISION ${E.modele ? `${E.modele}/` : ''}${d.effort} « ${extrait.slice(0, 60)} » → ${d.raison}`)

  const suivi = !local && !images && !design ? suiteCorrection(ecrit) : ''
  // Une modification délimitée à un seul fichier n'a pas besoin de conseils
  // de recherche multi-fichiers. Les alertes et la mémoire restent actives.
  const cibleUnique=E.embarque && !design && !E.design && !local && !suivi && !images && !suite && !E.tourEnCours &&
    /\b(?:corrige|modifie|[ée]dite|edit|fix)\b/i.test(sansInterdictionEcriture(ecrit)) &&
    (ecrit.match(/[\w.-]+\.[cm]?[jt]sx?\b/gi) ?? []).length===1 &&
    /\b(?:uniquement|seulement|un seul fichier|aucun autre fichier|sans toucher au reste|sans changer le reste)\b/i.test(ecrit)
  const testsExternes=/\b(?:je teste|tests? (?:sont )?(?:lanc[ée]s? )?s[ée]par[ée]ment|je (?:vais )?(?:lance[rs]?|faire|v[ée]rifie[rs]?)\b.{0,24}\btests?)\b/i.test(ecrit)
  const ajouts=local ? [local] : suivi ? [suivi] : !cibleUnique ? [...donnerRegles()]
    : testsExternes ? [] : ['Vérifie la modification et les cas limites.']
  // Un choix de modèle préfixant une tâche ne demande pas une seconde réponse.
  const reglageSeul = ecrit.length<=90 && /^(?:(?:ok|stp|passe|mets?|mettre|moi|toi|change|utilise|travaille|sur|en|de|du|mode|mod[eè]le|effort|puissance|avec|claude|opus|sonnet|haiku|xhigh|high|low|medium|max|ultra|[aà] fond|et|pour|la suite|maintenant|5[.,][56])[\s!.,-]*)+$/i.test(ecrit)
  const reglage = !E.embarque ? annonceReglage(reglageDemande, E.modele)
    : !reglageSeul ? ''
    : E.modeleBarre && reglageDemande.modele ? 'Le modèle se choisit dans la barre de Hey Claude. Indique le sélecteur à côté du bouton d’envoi.'
    : annonceReglage(reglageDemande, E.modele)
  if (E.embarque && !design && !suivi && !cibleUnique && /\b(?:corrige\w*|modifie\w*|optimise\w*|impl[ée]mente\w*|programme\w*|edit|fix|code (?:une?|moi|la|le|des?))\b/i.test(sansInterdictionEcriture(ecrit))) {
    ajouts.push('Préserve les cas limites. Évite les parcours quadratiques. Modifications ciblées, sans digression.' +
      (/\b(?:une|deux|[1-3]) phrases?\b|\b(?:json|seulement|uniquement)\b/i.test(ecrit) ? ' Respecte la longueur demandée.' : ''))
  }
  if (reglage) ajouts.push(reglage)
  if (!local && (suite || !d.simple)) {
    const toile = (await sansCasser($, 'toile', () => toileDuMessage($, ecrit, suite, false))) ?? []
    const extrait = toile.join('\n')
    if (extrait) ajouts.push(extrait.length<=3400 ? extrait : extrait.slice(0,3200)+'\n… suite disponible via mcp__econome__toile.')
  }
  // la page dont il parle : tout son CSS et le sommaire de ce qu'elle affiche, AVANT de dessiner
  if (design) ajouts.push(...((await sansCasser($, 'page', async () => donnerPage($, racineNommee(ecrit, await projetsConnus($)) || E.projetActif || (E.projets.length === 1 ? E.projets[0]! : ''), ecrit))) ?? []))
  if (design && !E.methodeDonnee) { E.methodeDonnee = true; ajouts.push(METHODE_DESIGN) }
  ajouts.push(...alertesADire()) // erreurs trouvées après la dernière réponse, pas encore dites

  // à côté, pendant que Claude répond : la réponse d'avant l'a-t-elle déçu ?
  if (E.syntheses && signalEchec(ecrit) && !trivial(ecrit)) $.clock.after(0, () => { void sansCasser($, 'leçon', async () => { if (!E.actif || !E.syntheses) return; const avant = await conclusionPrecedente($); await $.fs.write(`${E.base}/conversations/${E.conv}-conclusion.md`, ''); await leconDuMessage($, ecrit, avant, await etatProjet($)) }) })
  void statut($); void memoriser($)
  return ajouts
}
