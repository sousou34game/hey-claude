// Réglages, compteurs (thermostat) et état d'une session. Aucun appel à $ ici.
import type { EngineInterface } from 'claude-code'
import type { Page } from './page.ts'
import type { Plage } from './reperes.ts'
import type { Decision } from './decision.ts'
export type $ = EngineInterface
export const VERSION = '2.5.2'

// délais et seuils que ECONOME_TEST=1 raccourcit
export const R = {
  RANGER_LOIN: 112000,         // référence de la jauge visuelle
  GARDE: 30000,                // caractères des dernières étapes gardées entières en plein travail, et au repos
  GARDE_FIN: 14000,
  LU_BUDGET: 36000,            // caractères de code lus par demande avant de freiner, et tailles freinées
  LU_ETAPE: 12000,
  LU_SEUL: 8000,
  LENTE_S: 60,                 // une commande qui dure d'habitude plus que ça part en arrière-plan
  CONTROLE_MS: 4000,           // calme demandé après la dernière modification avant de contrôler
  SONNETTE_MS: 120000,         // un travail plus long que ça sonne quand il est fini
  SONNETTE_ECART_MS: 15000,
  ATTENTE_PAS_MS: 5000,        // attentes : lecture des sorties
  ATTENTE_MONTRE_MS: 12000,    // un travail de fond plus court que ça n'apparaît jamais dans la fenêtre
  ATTENTE_OUTIL_MS: 20000,     // pareil pour un outil au premier plan
  ATTENTE_1RE_MS: 9000,        // 1re vérification, puis une 2e vite (la 1re ne voit presque rien), puis toutes les 3 minutes
  ATTENTE_2E_MS: 75000,
  ATTENTE_VERIF_MS: 180000,
}
export function reglagesDeTest() { Object.assign(R, { RANGER_LOIN: 60000, LENTE_S: 8, CONTROLE_MS: 1500, SONNETTE_MS: 20000, ATTENTE_PAS_MS: 2000, ATTENTE_MONTRE_MS: 4000, ATTENTE_OUTIL_MS: 6000, ATTENTE_1RE_MS: 3000, ATTENTE_2E_MS: 12000, ATTENTE_VERIF_MS: 20000 }) }
export const PETIT_MODELE = 'haiku'
export const SONNET = 'sonnet'
export const MAX_INDEX = 7000         // caractères de l'index de l'atelier injectés dans les règles
export const IMAGE_LUE = /\.(png|jpe?g|bmp)$/i
export const PIXELS_MAX = 1150000   // copies montrées dans la petite fenêtre ; ce que Claude lit n'est jamais réduit
export const BORD_MAX = 1568
export const VESTIAIRE_DEFAUT = 9000   // caractères au-delà desquels un long journal est plié
export const VESTIAIRE_PLAFOND = 14000 // les longs journaux sont pliés ici ; bashOutputMaxChars (100000) laisse passer le code entier
export const KIT_EXTRAITS = 5200      // caractères de code remis sous les yeux du modèle après une compaction en plein travail
export const KIT_PLAGE_MAX = 220
export const REV_THERMO = 5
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
  toile: { maj: number; echecs: number; donnees: number; ouvertes: number }
  frein: { retenues: number; redemandees: number; gagne: number }
  vestiaire: { plies: number; rouverts: number; gagne: number; seuil: number }
  nettoyage: { gagne: number }
  compaction: { ok: number; echecs: number; gagne: number; froid: number }
  coach: { notes: number }
  loupe: { appels: number; gagne: number }
  souvenirs: { appels: number; trouves: number }
  controles: { lances: number; erreurs: number; corrigees: number; reveils: number; ms: number }
}
export function thermoVide(): Thermo {
  return {
    depuis: maintenant(), rev: REV_THERMO,
    toile: { maj: 0, echecs: 0, donnees: 0, ouvertes: 0 }, frein: { retenues: 0, redemandees: 0, gagne: 0 },
    vestiaire: { plies: 0, rouverts: 0, gagne: 0, seuil: VESTIAIRE_DEFAUT }, nettoyage: { gagne: 0 },
    compaction: { ok: 0, echecs: 0, gagne: 0, froid: 0 },
    coach: { notes: 0 }, loupe: { appels: 0, gagne: 0 }, souvenirs: { appels: 0, trouves: 0 },
    controles: { lances: 0, erreurs: 0, corrigees: 0, reveils: 0, ms: 0 },
  }
}
// un système qui fait perdre se coupe, mais retente 1 fois sur 8 pour voir si ça a changé
export function allume(essais: number, reussites: number, tauxMin: number) {
  if (essais < 10) return true
  if (reussites / essais >= tauxMin) return true
  return Math.random() < 0.125
}

export let T: Thermo = thermoVide()
export function poserT(x: Thermo) { T = x }
// ───────── les trois tiroirs ─────────
// Un champ se range selon ce qui l'efface ; c'est la seule chose à décider en l'ajoutant. Sauvegarde, /clear et rangement de la
// conversation s'en servent tels quels (noyau.ts).
// 1) ce que Claude a sous les yeux : vidé dès que la conversation est rangée
const contexte = () => ({
  modificationsPrecedentes: [] as string[],
  reglesDonnees: false,                // règles et leçons déjà dans la conversation (barre)
  methodeDonnee: false,                // la méthode de design aussi
  fichesDonnees: new Set<string>(),    // « projet/ » et « projet/front/accueil/navbar » déjà donnés
  demandesEntieres: new Set<string>(), // répétitions détectées pour la demande
  pageLue: new Set<string>(),          // fichiers de la page lus en entier (design)
  pageRappelee: false,                 // « tu modifies sans avoir tout lu » : dit une fois
})
// 2) le fil de la conversation : sauvé, retrouvé après un rechargement, vidé par /clear
const conversation = () => ({
  lu: 0, // lectures de la demande, y compris après un rangement
  conv: 'defaut',
  echange: 0,                          // numéro du dernier échange archivé
  retraits: [] as number[],
  consignes: [] as {n:number; texte:string; tag:string; stable:boolean}[],
  debutEchange: 0,                     // le premier après un /clear
  decision: undefined as Decision | undefined,
  modele: undefined as 'opus' | 'sonnet' | 'claude-opus-5-5' | undefined, // modèle de cette demande (undefined : celui de la session)
  finTour: 0,                          // heure de la fin du dernier tour
  travail: false,                      // dans la barre : la conversation est devenue un vrai chantier
  toile: '',                           // projet de la toile sur lequel on travaille
  projetActif: '',                     // racine de code déduite des fichiers modifiés
  derniereDemande: '',                 // mot pour mot
  dernieresCommandes: [] as string[],
  recents: [] as string[],             // fichiers modifiés récemment (le plus récent d'abord), tous outils confondus
  plages: [] as Plage[],               // passages de code lus récemment (le plus récent à la fin)
  notes: [] as string[],               // ce que Claude a dit et fait depuis le dernier passage du scribe
  pasScribe: 0,
  recherches: [] as string[],          // recherches web en cours à côté
  design: 0,                           // mode design : messages pendant lesquels il tient encore (0 = éteint)
  vues: [] as string[],                // dernières images regardées (la plus récente d'abord)
  page: undefined as Page | undefined, // la page sur laquelle porte le design, et son résumé préparé
})
// 3) le programme : repart de zéro à chaque chargement
const programme = () => ({
  actif: false,
  off: false,                          // ECONOME_OFF=1 : claude annexe → econome ne fait rien du tout
  test: false,
  hey: false,                          // lancé par Hey Claude (CLAUDE_BARRE=1)
  tableauxLus: 0, extraitsReutilises: 0, noticesCourtes: new Set<string>(),
  syntheses: false, cwd: '', profil: '', embarque: false, modeleBarre: false, cibles: 0, luEtape: 0,
  base: '', home: '', scripts: '', node: 'node',
  sid: '',                             // id de session
  projet: '',                          // dossier de lancement ('' = dossier perso)
  projets: [] as string[],
  cartesSales: new Set<string>(),      // projets touchés : leur carte est refaite en fin de tour
  outils: '', lecons: '', leconsBrutes: '', consolidation: false,
  mesure: 'stats', dernierCout: 0,
  pret: null as Promise<void> | null,
  fondOk: false,                       // un travail de fond peut réveiller la session
  compactEnCours: false, rangee: false,
  toileNeuve: '',                      // toile montée en fond, à donner avec le prochain résultat
  tourId: 0, tourEnCours: false, debutTour: 0, pasTour: 0, reveilsTour: 0, debutDemande: 0,
  dernierMessage: '',                  // tout ce qu'il a écrit pendant ce tour
  tourFichiers: new Set<string>(), tourCommandes: [] as string[],
  coachTour: { dit: new Set<string>() },
  vestiaireN: 0,
  durees: {} as Record<string, number[]>, // durée des commandes déjà vues (secondes)
  filtresNotes: new Set<string>(),
  aControler: new Map<string, Set<string>>(), // racine du projet → fichiers modifiés pas encore contrôlés
  alertes: new Map<string, Erreur[]>(),       // racine → erreurs trouvées, pas encore dites
  controleDit: new Set<string>(),
  sonnette: true, fenetre: true, captures: true, permissions: '', finSonnee: false, // hors de la barre
})
export const TIROIRS = { contexte, conversation }
export const E = { ...programme(), ...conversation(), ...contexte() }
export type Erreur = { f: string; l: number; t: string; o: string }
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
// « web », « studio », « src » : un morceau de projet, pas un nom de projet
export const PARTIE = /^(web|site|app|appli|front(end)?|back(end)?|client|server|serveur|www|public|src|src-tauri|studio|outils?|tools?|scripts?|api|hooks|rust|lib|atelier|tests?|docs?|jeu|film|banc)$/i
// la carte du code d'un dossier : « web » porte aussi le nom de son projet, sinon deux projets s'écrasent
export const carteDe = (racine: string) => { const p = racine.split('/'), b = p.at(-1) ?? racine; return f(`cartes/${PARTIE.test(b) && p.length > 2 ? `${p.at(-2)} ${b}` : b}.md`) }
export const nomProjet = (racine: string) => (racine.split('/').pop() ?? racine).replace(/[^\w.-]+/g, '_')
export const texteOutil = (t: string) => ({ result: [{ type: 'text' as const, text: t }] })
