// Réglages, compteurs (thermostat) et état d'une session. Aucun appel à $ ici.
import type { EngineInterface } from 'claude-code'
import type { Page } from './page.ts'
import type { Plage } from './reperes.ts'
import type { Decision } from './decision.ts'
export type $ = EngineInterface
export const VERSION = '2.3.0'

// délais et seuils que ECONOME_TEST=1 raccourcit
export const R = {
  COMPACT_MIN: 100000,         // en dessous, une compaction ne rapporte rien
  COMPACT_ETAPE: 160000,       // fin de tour au-delà : compaction tout de suite, pendant que l'utilisateur lit
  FROID_AVANT_MS: 50 * 60000,  // compaction faite PENDANT l'absence, tant que le cache est encore chaud
  FROID_COMPACT: 100000,
  LENTE_S: 60,                 // une commande qui dure d'habitude plus que ça part en arrière-plan
  CONTROLE_MS: 4000,           // calme demandé après la dernière modification avant de contrôler
  SONNETTE_MS: 120000,         // un travail plus long que ça sonne quand il est fini
  SONNETTE_ECART_MS: 15000,
  CHANTIER_PAS: 15,            // étapes entre deux mises à jour du carnet pendant un long travail
  ATTENTE_PAS_MS: 5000,        // attentes : lecture des sorties
  ATTENTE_MONTRE_MS: 12000,    // un travail de fond plus court que ça n'apparaît jamais dans la fenêtre
  ATTENTE_OUTIL_MS: 20000,     // pareil pour un outil au premier plan
  ATTENTE_1RE_MS: 9000,        // 1re vérification, puis une 2e vite (la 1re ne voit presque rien), puis toutes les 3 minutes
  ATTENTE_2E_MS: 75000,
  ATTENTE_VERIF_MS: 180000,
}
export function reglagesDeTest() { Object.assign(R, { COMPACT_MIN: 5000, COMPACT_ETAPE: 40000, FROID_AVANT_MS: 15000, FROID_COMPACT: 5000, LENTE_S: 8, CONTROLE_MS: 1500, SONNETTE_MS: 20000, CHANTIER_PAS: 3, ATTENTE_PAS_MS: 2000, ATTENTE_MONTRE_MS: 4000, ATTENTE_OUTIL_MS: 6000, ATTENTE_1RE_MS: 3000, ATTENTE_2E_MS: 12000, ATTENTE_VERIF_MS: 20000 }) }
export const PALIER_SECU = 250000
export const PETIT_MODELE = 'haiku'
export const SONNET = 'sonnet'
export const MAX_MESSAGE = 3000
export const MAX_INDEX = 7000         // caractères de l'index de l'atelier injectés dans les règles
export const IMAGE_LUE = /\.(png|jpe?g|bmp)$/i
export const PIXELS_MAX = 1150000   // copies montrées dans la petite fenêtre ; ce que Claude lit n'est jamais réduit
export const BORD_MAX = 1568
export const LECTURE_GROSSE = 2500     // lignes au-delà desquelles un Read entier reçoit le début + le plan
export const LECTURE_DEBUT = 600
export const VESTIAIRE_DEFAUT = 9000   // caractères au-delà desquels un long journal est plié
export const VESTIAIRE_PLACES = 60
export const VESTIAIRE_PLAFOND = 14000 // les longs journaux sont pliés ici ; bashOutputMaxChars (100000) laisse passer le code entier
export const KIT_EXTRAITS = 26000      // caractères de code remis sous les yeux du modèle après une compaction en plein travail
export const KIT_PLAGE_MAX = 220
export const REV_THERMO = 4
export const RECETTES_TOUS_LES = 24 * 3600000
export const SCORE_TOUS_LES = 12 * 3600000
// messages qu'econome envoie lui-même : ils passent sans être traités comme une demande
export const RECHERCHE = 'Résultat de recherche econome'
export const CONTROLE = 'Contrôle automatique econome'

export type Compteur = { tours: number; entree: number; cacheEcrit: number; cacheLu: number; sortie: number }
export type Stats = { depuis: string; usd: number; routeur: Compteur; parModele: Record<string, Compteur>; clears: number; compactions?: number }
export type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
// chaque système compte ses effets ; les règles en déduisent s'il reste allumé
export type Thermo = {
  depuis: string
  rev?: number
  reprise?: number
  lentes?: number
  scripts?: number
  attentes?: number
  memoire?: number
  sonnette?: number
  attentesVues?: number
  attentesBot?: number
  copilote: { essais: number; touches: number }
  lecture: { limitees: number; redemandees: number }
  vestiaire: { plies: number; rouverts: number; gagne: number; seuil: number }
  nettoyage: { gagne: number }
  compaction: { ok: number; echecs: number; gagne: number; froid: number }
  effort: { montees: number; baisses: number }
  coach: { notes: number }
  loupe: { appels: number; gagne: number }
  souvenirs: { appels: number; trouves: number }
  controles: { lances: number; erreurs: number; corrigees: number; reveils: number; ms: number }
  ouvriers: { lances: number; finis: number; ms: number }
  chantier: { maj: number; echecs: number }
}
export function thermoVide(): Thermo {
  return {
    depuis: maintenant(), rev: REV_THERMO,
    copilote: { essais: 0, touches: 0 }, lecture: { limitees: 0, redemandees: 0 },
    vestiaire: { plies: 0, rouverts: 0, gagne: 0, seuil: VESTIAIRE_DEFAUT }, nettoyage: { gagne: 0 },
    compaction: { ok: 0, echecs: 0, gagne: 0, froid: 0 }, effort: { montees: 0, baisses: 0 },
    coach: { notes: 0 }, loupe: { appels: 0, gagne: 0 }, souvenirs: { appels: 0, trouves: 0 },
    controles: { lances: 0, erreurs: 0, corrigees: 0, reveils: 0, ms: 0 }, ouvriers: { lances: 0, finis: 0, ms: 0 }, chantier: { maj: 0, echecs: 0 },
  }
}
// un système qui fait perdre se coupe, mais retente 1 fois sur 8 pour voir si ça a changé
export function allume(essais: number, reussites: number, tauxMin: number) {
  if (essais < 10) return true
  if (reussites / essais >= tauxMin) return true
  return Math.random() < 0.125
}
export const copiloteAllume = () => allume(T.copilote.essais, T.copilote.touches, 0.3)
export const lectureAllumee = () => allume(T.lecture.limitees, T.lecture.limitees - T.lecture.redemandees, 0.5)
// les compteurs vieillissent : au-delà de 60 essais on divise par 2 (le thermostat suit les habitudes récentes)
export function vieillir() {
  if (T.copilote.essais > 60) { T.copilote.essais /= 2; T.copilote.touches /= 2 }
  if (T.lecture.limitees > 60) { T.lecture.limitees /= 2; T.lecture.redemandees /= 2 }
  // vestiaire : trop de sorties rouvertes → plier moins tôt ; presque jamais → plier plus tôt.
  // compteurs remis à zéro après chaque réglage (avant, le même constat relevait le seuil à chaque tour, jusqu'à tout couper)
  if (T.vestiaire.plies >= 10) {
    const taux = T.vestiaire.rouverts / T.vestiaire.plies
    if (taux > 0.35) T.vestiaire.seuil = Math.min(VESTIAIRE_PLAFOND, Math.round(T.vestiaire.seuil * 1.3))
    else if (taux < 0.05) T.vestiaire.seuil = Math.max(5000, Math.round(T.vestiaire.seuil * 0.9))
    T.vestiaire.plies = 0; T.vestiaire.rouverts = 0
  }
}
export let T: Thermo = thermoVide()
export function poserT(x: Thermo) { T = x }
// état du module : repart de zéro à chaque rechargement, relu depuis $.store au session.start
export const E = {
  actif: false,
  hey: false,           // lancé par Hey Claude (CLAUDE_BARRE=1) : profil de hey.ts
  travail: false,       // dans la barre : la conversation est devenue un vrai chantier
  filHey: [] as string[],
  reglesDonnees: false, // dans la barre : règles et leçons déjà dans le contexte (à redonner après une compaction)
  decision: undefined as Decision | undefined,
  base: '',
  home: '',
  projets: [] as string[],
  cartesSales: new Set<string>(),   // n°10 : seulement les projets touchés
  dernierCout: 0,
  mesure: 'stats',
  conv: 'defaut',
  compactEnCours: false,
  projet: '',         // dossier projet de lancement ('' = dossier perso)
  projetActif: '',    // n°6 : projet déduit des fichiers modifiés (racine)
  projetsVus: new Set<string>(),
  carnet: '',
  outils: '',
  lecons: '',
  leconsBrutes: '',
  consolidation: false,
  compteParHook: false,
  tourEnCours: false,
  pas: 0,        // étapes du modèle depuis le chargement
  pasKit: -99,   // étape de la dernière reprise
  finTour: 0,                                   // n°4 : heure de la fin du dernier tour
  lus: new Map<string, number>(),               // fichiers lus (minuscule → mtime) : le copilote ne les renvoie pas
  demandesEntieres: new Set<string>(),          // n°5 : Read limité déjà fait → la 2e demande passe entière
  copilote: [] as string[],                     // fichiers proposés pour ce tour
  copieEnAttente: undefined as Copie | undefined, // extraits prêts, joints au prochain résultat d'outil
  copiloteTouche: false,
  etape: { n: 0, erreur: false, trivial: true }, // n°14
  coachTour: { petits: 0, images: 0, navig: 0, dit: new Set<string>() },
  node: 'node',
  scripts: '',
  vestiaireN: 0,
  pret: null as Promise<void> | null,
  testCompact: false,  // ECONOME_TEST_COMPACT=1 : compaction forcée en fin de tour (tests de bout en bout)
  test: false,
  filtresNotes: new Set<string>(),
  off: false,          // ECONOME_OFF=1 : claude annexe (loupe) → econome ne fait rien du tout
  sid: '',             // id de session : l'état survit à /reload-plugins
  tourId: 0,           // change à chaque message : annule une compaction « absence » programmée
  dernierMessage: '',
  tourFichiers: new Set<string>(),   // mémoire de conversation : ce que le tour a modifié
  tourCommandes: [] as string[],
  derniereDemande: '',               // gardée après la fin du tour : le kit de reprise la redonne mot pour mot
  dernieresCommandes: [] as string[],
  recents: [] as string[],           // fichiers modifiés récemment (le plus récent d'abord), tous outils confondus
  plages: [] as Plage[],             // passages de code lus récemment (le plus récent à la fin)
  durees: {} as Record<string, number[]>, // durée des commandes déjà vues (secondes)
  fondOk: false,                     // session ouverte (VS Code, terminal) : un travail de fond peut la réveiller
  recherches: [] as string[],        // recherches web en cours à côté
  echange: 0,                        // numéro du dernier échange archivé
  notes: [] as string[],             // ce que le modèle a dit et fait depuis la dernière mise à jour du carnet
  pasChantier: 0,  // étapes depuis la dernière mise à jour du carnet
  aControler: new Map<string, Set<string>>(), // racine du projet → fichiers modifiés pas encore contrôlés
  alertes: new Map<string, Erreur[]>(), // racine → erreurs trouvées par les contrôles, pas encore dites au modèle
  controleDit: new Set<string>(),    // « tout est bon » dit une fois par tour et par projet, outils absents une fois par session
  reveilsTour: 0,
  debutTour: 0,
  pasTour: 0,
  ouvriers: new Map<string, { t: number; quoi: string }>(),
  sonnette: true,                    // /eco son off la coupe
  fenetre: true,                     // /eco popup off : plus de fenêtre des attentes
  captures: true,                    // /eco popup images off : la fenêtre ne montre plus les images regardées
  permissions: '',                   // mode d'autorisation de la session, dit par Claude Code
  debutDemande: 0,                   // heure du dernier message de l'utilisateur
  finSonnee: false,                  // une seule sonnerie de fin par demande
  design: 0,                         // mode design : messages pendant lesquels il tient encore (0 = éteint)
  methodeDonnee: false,              // la méthode de design est dans le contexte (à redonner après une compaction)
  vues: [] as string[],              // dernières images regardées (la plus récente d'abord) : à regarder de nouveau après une compaction
  page: undefined as Page | undefined, // la page sur laquelle porte le design, et son résumé préparé (v0.11)
  pageLue: new Set<string>(),        // fichiers lus en entier depuis la dernière compaction
  pageRappelee: false,               // « tu modifies sans avoir tout lu » : dit une fois
  sommaireAJoindre: false,           // après une compaction : le sommaire revient devant le modèle
}
export type Erreur = { f: string; l: number; t: string; o: string }
export type Copie = { texte: string; proposes: string[]; nom: string; lignes: number; fichiers: string; ms: number }
export type Memo = { conv: string; decision?: Decision; finTour: number; projetActif: string; t: number; echange?: number; recents?: string[]; demande?: string; recherches?: string[]; design?: number; methodeDonnee?: boolean; vues?: string[]; travail?: boolean; reglesDonnees?: boolean; page?: Page; pageLue?: string[] }
// ───────── petits outils sans $ ─────────
export function vide(): Compteur { return { tours: 0, entree: 0, cacheEcrit: 0, cacheLu: 0, sortie: 0 } }
export function maintenant() { return new Date().toISOString().slice(0, 16).replace('T', ' ') }
export function statsVides(): Stats { return { depuis: maintenant(), usd: 0, routeur: vide(), parModele: {}, clears: 0 } }
export function slash(p: string) { return p.replace(/\\/g, '/').replace(/\/+$/, '') }
export function cle(p: string) { return slash(p).toLowerCase() }
export function k(n: number) { return n >= 1000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k' : String(Math.round(n)) }
export function f(nom: string) { return `${E.base}/${nom}` }
export function fc(quoi: 'conclusion') { return `${E.base}/conversations/${E.conv}-${quoi}.md` }
// projet sur lequel on travaille : celui du dossier de lancement, sinon celui des fichiers modifiés
export function projetCourant() { return E.projetActif ? nomProjet(E.projetActif) : E.projet }
export function ajouter(c: Compteur, u: Usage) {
  c.tours++; c.entree += u.input_tokens ?? 0; c.cacheEcrit += u.cache_creation_input_tokens ?? 0
  c.cacheLu += u.cache_read_input_tokens ?? 0; c.sortie += u.output_tokens ?? 0
}
export function resume(s: Stats, actif: boolean) {
  const t = [s.routeur, ...Object.values(s.parModele)].reduce((a, c) => ({ e: a.e + c.entree + c.cacheEcrit, l: a.l + c.cacheLu, o: a.o + c.sortie }), { e: 0, l: 0, o: 0 })
  const modeles = Object.entries(s.parModele).map(([m, c]) => `${m.replace('claude-', '')}×${c.tours}`).join(' ') || 'aucun tour'
  return `[${s.depuis}, éco ${actif ? 'on' : 'off'}] $${s.usd.toFixed(3)} · ${modeles} · routeur×${s.routeur.tours} · entrée+cache écrit ${k(t.e)} · cache lu ${k(t.l)} · sortie ${k(t.o)}`
}
export function json<T>(texte: string): T { return JSON.parse(texte.slice(texte.indexOf('{'), texte.lastIndexOf('}') + 1)) as T }
export const nomProjet = (racine: string) => (racine.split('/').pop() ?? racine).replace(/[^\w.-]+/g, '_')
export const texteOutil = (t: string) => ({ result: [{ type: 'text' as const, text: t }] })
