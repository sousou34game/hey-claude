// Les attentes : chaque long travail (commande en fond, commande lente, agent, recherche) est suivi, son temps restant
// est affiché dans une petite fenêtre Windows hors de VS Code (fenetre/attentes.cs), et revérifié toutes les 3 minutes.
// Trois façons de savoir, de la plus sûre à la moins sûre :
//   1. mesure  : l'avancement réel (45/300 dans la sortie ou un journal, fichiers produits, commande « compte ») et son rythme
//   2. bot     : un petit modèle lit la commande, la fin des sorties et ce qui a été produit, et estime ce qui reste
//   3. annonce : la durée donnée par Claude au lancement, ou celle des fois précédentes
// Rien de tout ça n'attend dans un hook : tout se fait dans une minuterie, arrêtée quand il n'y a plus rien à suivre.
import { E, PETIT_MODELE, R, T, cle, f, projetCourant, slash, type $ } from '../etat.ts'
import { appelPetit, lire, noter } from '../base.ts'
import { captureFichier, capturesOutil, capturesRecentes, nettoyerCaptures, reprendreCaptures, toutesCaptures, viderCaptures, type Capture } from './captures.ts'
import type { Vue } from './images.ts'
import { quAttendre, signature } from '../reperes.ts'
import { ATTENTE } from '../textes.ts'
import { adoucir, annonceDe, appelDans, cheminsCites, corriger, dureeAnnoncee, finDansSortie, habitude, lancementDans, lignesFinies, mesuresDe, meilleure, nombreRendu, noterMesures, noterPoint, resteDe, retenirPassage, sansFin, titreDe, type Annoncee, type Passage, type Serie, type Series } from './avancement.ts'

type Etat = 'cours' | 'fini' | 'echec' | 'arrete'
type Compteur = { dossier?: string; ext?: string; lignes?: string; total: number }
export type Attente = {
  id: string; genre: 'fond' | 'outil' | 'agent' | 'recherche'; etat: Etat
  titre: string; detail: string; commande: string; description: string; cwd: string; cleHabitude: string
  sortie: string; debut: number; fin: number; finReelle: number; source: '' | 'mesure' | 'bot' | 'annonce' | 'habitude'
  part: number; verifie: number; prochaine: number; recompte: number; verifs: number; suivis: { t: number; reste: number }[]
  series: Series; globale: boolean; compteur?: Compteur; compte: string; serieCompte?: Serie
  lus: Record<string, { de: number; taille: number }>; empreinte: string; cachee: boolean; occupe: boolean; sorties: number
  dAgent: boolean // lancé par un sous-agent : absent de la liste de la conversation
}
const attentes = new Map<string, Attente>()
let annonce: { id: string; genre: 'besoin' | 'montrer'; titre: string; texte: string; t: number } | undefined
let minuterie: { cancel: () => void } | undefined
let habitudes: Record<string, Passage[]> = {}
let prevues: Annoncee[] = [] // durées annoncées par Claude et durées vraies
let battement = 0, dernierEcrit = '', ecritVisible = false, ecritA = 0, lanceeA = 0, exe = '', numero = 0, enRoute = false

const dossier = () => f('attentes')
const fichier = () => `${dossier()}/${(E.sid || E.conv).replace(/[^\w-]/g, '')}.txt`
const net = (t: string) => t.replace(/[\t\r\n]+/g, ' ').trim()
const actif = () => E.actif && !!E.base && E.fenetre && E.fondOk

// ───────── mise en route ─────────
export async function reprendreAttentes($: $) {
  habitudes = ((await $.store.get('attentesPassees')) as Record<string, Passage[]> | undefined) ?? {}
  prevues = ((await $.store.get('annoncesPassees')) as Annoncee[] | undefined) ?? []
  if (!actif()) return
  // après /reload-plugins, les travaux de fond continuent : on reprend leur suivi
  try {
    const garde = JSON.parse(await lire($, fichier().replace(/txt$/, 'json')) || 'null') as { t: number; l: Attente[]; c?: Capture[] } | null
    if (garde && Date.now() - garde.t < 3 * 60000) reprendreCaptures(garde.c)
    if (garde && Date.now() - garde.t < 3 * 60000) for (const j of garde.l) if (j.genre === 'fond' && j.sortie) attentes.set(j.id, { ...j, occupe: false })
  } catch { /* rien à reprendre */ }
  // fichiers des conversations d'avant
  try { for (const x of await $.fs.list(dossier())) if (/\.(txt|json)$/.test(x.name) && Date.now() - x.mtimeMs > 24 * 3600000) await $.fs.remove(`${dossier()}/${x.name}`) } catch { /* pas encore de dossier */ }
  await nettoyerCaptures($)
  if (attentes.size || toutesCaptures().length) demarrer($)
}
function demarrer($: $) {
  if (!minuterie) minuterie = $.clock.every(R.ATTENTE_PAS_MS, () => { if (!enRoute) { enRoute = true; void battre($).catch(err => noter($, `ATTENTES : ${String(err).slice(0, 200)}`)).finally(() => { enRoute = false }) } })
}

// ───────── début et fin d'un travail ─────────
export function commencer($: $, quoi: { id?: string; genre: Attente['genre']; description: string; commande?: string; cwd?: string; sortie?: string; cleHabitude?: string; debut?: number; dAgent?: boolean }): string {
  if (!actif()) return ''
  const commande = quoi.commande ?? '', m = Date.now(), debut = quoi.debut ?? m, an = annonceDe(commande)
  const id = (quoi.id || `${quoi.genre}${++numero}`).replace(/[^\w-]/g, '')
  const cleHabitude = quoi.cleHabitude || (quAttendre(commande) ? `attente : ${titreDe(quoi.description).toLowerCase().replace(/\d+/g, '#').slice(0, 80)}` : signature(commande)) || (commande ? 'commande' : quoi.description.slice(0, 60))
  const dit = corriger(prevues, an.ms || dureeAnnoncee(quoi.description)), avant = habitude(habitudes[cleHabitude], commande)
  attentes.set(id, {
    id, genre: quoi.genre, etat: 'cours', titre: titreDe(quoi.description) || net(commande).slice(0, 60) || 'Travail en cours', detail: '', commande, description: quoi.description, cwd: slash(quoi.cwd ?? ''), cleHabitude,
    sortie: slash(quoi.sortie ?? ''), debut, fin: dit ? debut + dit : avant ? debut + avant : 0, finReelle: 0, source: dit ? 'annonce' : avant ? 'habitude' : '',
    part: -1, verifie: 0, prochaine: m + R.ATTENTE_1RE_MS, recompte: m + R.ATTENTE_1RE_MS, verifs: 0, suivis: [], series: {}, globale: !!(an.total && an.compte), compte: an.compte, ...(an.total && an.compte ? { serieCompte: { total: an.total, points: [], reprises: 0, vu: m } } : {}),
    lus: {}, empreinte: '', cachee: sansFin(commande), occupe: false, sorties: 0, dAgent: !!quoi.dAgent,
  })
  demarrer($)
  return id
}
export function finir($: $, id: string, etat: Etat = 'fini', heureSure = true) {
  const j = attentes.get(id.replace(/[^\w-]/g, ''))
  if (!j || j.etat !== 'cours') return
  j.etat = etat; j.finReelle = Date.now()
  const s = (j.finReelle - j.debut) / 1000
  if (!visible(j)) attentes.delete(j.id) // jamais montré : il part sans bruit
  if (etat === 'fini' && s >= 5 && heureSure) {
    habitudes[j.cleHabitude] = retenirPassage(habitudes[j.cleHabitude], j.commande, s)
    const dit = annonceDe(j.commande).ms || dureeAnnoncee(j.description)
    if (dit) prevues = [...prevues, { dit: Math.round(dit / 1000), s: Math.round(s) }].slice(-40)
    void garderHabitudes($)
  }
  if (j.genre === 'fond' && !j.cachee) {
    T.attentesVues = (T.attentesVues ?? 0) + 1
    const an = j.suivis.map(x => `${Math.round(x.reste / 1000)}s à ${Math.round((x.t - j.debut) / 1000)}s`).slice(0, 8).join(', ')
    void noter($, `ATTENTE finie (${etat}) « ${j.titre.slice(0, 70)} » ${Math.round(s)} s · ${j.source || 'sans estimation'} · ${j.verifs} vérif.${an ? ` · restes annoncés : ${an}` : ''}`)
  }
  void ecrire($, true)
}
async function garderHabitudes($: $) {
  try {
    const stocke = ((await $.store.get('attentesPassees')) as Record<string, Passage[]> | undefined) ?? {}
    const l = Object.entries({ ...stocke, ...habitudes }).slice(-150)
    await $.store.set('attentesPassees', Object.fromEntries(l))
    if (prevues.length) await $.store.set('annoncesPassees', prevues)
  } catch { /* rien */ }
}
// la notification de Claude Code : « <task-id>b12</task-id> … <status>completed</status> »
export function finParNotification($: $, texte: string) {
  for (const m of texte.matchAll(/<task-id>([\w-]+)<\/task-id>([\s\S]*?)(?=<task-id>|$)/g)) {
    const st = /<status>(\w+)<\/status>/.exec(m[2]!)?.[1] ?? ''
    if (/completed|failed|killed|stopped/.test(st)) finir($, m[1]!, st === 'completed' ? (/exit code 0\b/.test(m[2]!) || !/exit code/.test(m[2]!) ? 'fini' : 'echec') : st === 'failed' ? 'echec' : 'arrete')
  }
}
// au repos, Claude Code donne la liste de ce qui tourne : ce qui n'y est plus est fini
export function accorder($: $, taches: readonly Tache[] | undefined, conversation: string) {
  if (!taches) return
  for (const t of taches) if (t.type === 'shell' && t.command && !attentes.has(t.id) && !cherches.has(t.id) && actif()) { cherches.add(t.id); void rattraper($, t, conversation).catch(err => noter($, `ATTENTE ${t.id} non reprise : ${String(err).slice(0, 160)}`)) }
  for (const j of [...attentes.values()]) if (j.genre === 'fond' && j.etat === 'cours' && !j.dAgent && Date.now() - j.debut > 15000 && !taches.some(t => t.id === j.id)) void relever($, j).then(() => finir($, j.id, 'fini', false)) // fini on ne sait quand
}
// un travail lancé avant que ce plugin soit chargé : la conversation dit quand il est parti et où va sa sortie
type Tache = { id: string; type: string; description: string; command?: string }
const cherches = new Set<string>()
async function rattraper($: $, t: Tache, conversation: string) {
  const PAGE = 4 * 1024 * 1024, { size } = await $.fs.stat(conversation)
  let trouve: ReturnType<typeof lancementDans>, args: Record<string, unknown> | undefined
  for (let k = 1; k <= 12 && !args; k++) { // de la fin vers le début, 40 Mo au plus : ces fichiers dépassent parfois 900 Mo
    const de = Math.max(0, size - k * (PAGE - 300000)), page = String(await $.fs.read(conversation, { offset: de, length: Math.min(PAGE, size - de) }))
    trouve ??= lancementDans(page, t.id)
    if (trouve) args = appelDans(page, trouve.outil)
    if (!de || (trouve && !trouve.outil)) break
  }
  if (!trouve || attentes.has(t.id)) return
  commencer($, { id: t.id, genre: 'fond', description: String(args?.description ?? t.description), commande: String(args?.command ?? t.command), cwd: trouve.cwd, sortie: trouve.sortie, debut: trouve.debut })
}
export function commandeEnFond($: $, r: { result?: unknown }, args: Record<string, unknown>, cwd: string, dAgent = false): string {
  const s = r.result as { backgroundTaskId?: string; backgroundOutputPath?: string } | undefined
  if (!s || typeof s !== 'object' || !s.backgroundTaskId) return ''
  return commencer($, { id: s.backgroundTaskId, genre: 'fond', description: String(args.description ?? ''), commande: String(args.command ?? ''), cwd, sortie: s.backgroundOutputPath ?? '', dAgent })
}
const NOMS: [RegExp, string][] = [[/^mcp__sculpteur__rendu/, 'Rendu 3D'], [/^mcp__sculpteur__/, 'Travail dans Blender'], [/^mcp__Roblox_Studio__generate/, 'Création dans Roblox'], [/^mcp__Roblox_Studio__/, 'Travail dans Roblox Studio'], [/^mcp__playwright__/, 'Navigation sur une page'], [/^mcp__pilote__/, 'Claude utilise le PC'], [/^mcp__econome__(regarder|lire)/, 'Lecture à côté'], [/^WebSearch|^WebFetch/, 'Recherche web'], [/^(Bash|PowerShell)$/, 'Commande']]
// un outil au premier plan : il n'apparaît que s'il dure
export function suivreOutil($: $, outil: string, args: Record<string, unknown>, cwd: string): (() => void) | undefined {
  if (/^(AskUserQuestion|ExitPlanMode|Agent|Task\w*|Read|Edit|Write|Glob|Grep|mcp__econome__(sonner|rechercher))$/.test(outil) || args.run_in_background === true || !actif()) return undefined
  const commande = typeof args.command === 'string' ? args.command : ''
  const dit = [args.description, args.note].find(x => typeof x === 'string' && x) as string | undefined
  const id = commencer($, { genre: 'outil', description: dit || (NOMS.find(([m]) => m.test(outil))?.[1] ?? outil.replace(/^mcp__([^_]+(?:_[^_]+)*)__/, '$1 : ').replace(/_/g, ' ')), commande, cwd, cleHabitude: commande ? '' : outil })
  return id ? () => finir($, id) : undefined
}

// il attend une autorisation : ce n'est plus l'outil qui travaille, la sonnette le dit déjà
export function suspendreOutils() { for (const j of attentes.values()) if (j.genre === 'outil') j.cachee = true }

// ───────── l'annonce de la sonnette, dans la même fenêtre ─────────
export function annoncer($: $, genre: 'besoin' | 'montrer', texte: string) {
  if (!actif()) return
  annonce = { id: `s${++numero}`, genre, titre: genre === 'besoin' ? 'Claude a besoin de toi' : 'À venir voir', texte: net(texte).slice(0, 180), t: Date.now() }
  demarrer($); void ecrire($, true); void ouvrir($)
}
export function retirerAnnonce($: $) { if (annonce) { annonce = undefined; void ecrire($, true) } }

// ───────── ce que Claude regarde, dans la même fenêtre ─────────
async function apresCapture($: $, vu: Promise<boolean>) {
  try { if (await vu) { demarrer($); await ecrire($, true); void ouvrir($) } } catch (err) { await noter($, `CAPTURE non montrée : ${String(err).slice(0, 200)}`) }
}
export function voirFichier($: $, chemin: string, vue?: Vue) { if (actif() && E.captures) void apresCapture($, captureFichier($, chemin, vue)) }
export function voirResultat($: $, outil: string, args: Record<string, unknown>, resultat: unknown) { if (actif() && E.captures && outil.startsWith('mcp__')) void apresCapture($, capturesOutil($, outil, args, resultat)) }

// pilote regarde et clique sur le vrai écran : la fenêtre s'efface pendant ce temps, et revient peu après
let voileJusqua = 0, voiles = 0
export async function voiler($: $): Promise<(() => void) | undefined> {
  const m = Date.now()
  if (!actif() || m - ecritA > 90000 || !dernierEcrit || !ecritVisible) return undefined
  const poser = async (ms: number) => { voileJusqua = Date.now() + ms; try { await $.fs.write(`${dossier()}/voile`, String(voileJusqua)) } catch { /* rien */ } }
  const deja = voileJusqua > m + 300
  voiles++
  await poser(120000)
  if (!deja) await $.clock.sleep(150) // le temps qu'elle disparaisse
  return () => { if (--voiles <= 0) { voiles = 0; void poser(4000) } }
}

// ───────── la minuterie ─────────
const visible = (j: Attente) => !j.cachee && (j.etat !== 'cours' ? j.finReelle : Date.now()) - j.debut >= (j.genre === 'outil' ? R.ATTENTE_OUTIL_MS : j.verifs || j.source ? R.ATTENTE_MONTRE_MS : R.ATTENTE_MONTRE_MS + 8000)
async function battre($: $) {
  battement++
  const m = Date.now()
  if (annonce && m - annonce.t > (annonce.genre === 'besoin' ? 60 : 10) * 60000) annonce = undefined
  for (const j of [...attentes.values()]) {
    if (j.etat !== 'cours') { if (m - j.finReelle > 60000) attentes.delete(j.id); continue }
    if (j.genre === 'outil' && m - j.debut > 20 * 60000) { attentes.delete(j.id); continue } // sans doute interrompu sans nous le dire
    if (j.genre === 'fond') {
      await relever($, j)
      if (j.etat !== 'cours' || j.cachee) continue
      if (battement % 3 === 0) try { await compter($, j) } catch { /* dossier effacé ou pas encore créé : les autres travaux continuent */ }
      if (j.compte && m >= j.recompte && !j.occupe) { // souvent au début, le temps de connaître le rythme
        j.recompte = m + (m - j.debut < R.ATTENTE_VERIF_MS * 2 ? R.ATTENTE_VERIF_MS / 4 : R.ATTENTE_VERIF_MS)
        j.occupe = true; void lancerCompte($, j).finally(() => { j.occupe = false })
      }
      if (m >= j.prochaine && !j.occupe) { j.occupe = true; void verifier($, j).catch(err => noter($, `ATTENTE vérif. impossible : ${String(err).slice(0, 160)}`)).finally(() => { j.occupe = false }) }
    }
    calculer(j, m)
  }
  await ecrire($)
  const images = capturesRecentes(m, false).length > 0
  if (images || [...attentes.values()].some(visible)) void ouvrir($)
  if (!attentes.size && !annonce && !images) { minuterie?.cancel(); minuterie = undefined; await ecrire($, true) }
}

// ce qui est arrivé depuis la dernière lecture : ses avancements sont notés, et le texte est rendu
async function nouveau($: $, j: Attente, chemin: string): Promise<string> {
  const { size } = await $.fs.stat(chemin), vu = j.lus[chemin] ?? { de: 0, taille: 0 }
  if (size === vu.taille) return ''
  const de = Math.max(size < vu.taille ? 0 : vu.de, size - 60000)
  const t = String(await $.fs.read(chemin, { offset: de, length: size - de })), { lignes, suite } = lignesFinies(t)
  j.lus[chemin] = { de: size - suite, taille: size }
  noterMesures(j.series, mesuresDe(lignes), Date.now())
  return t
}
async function relever($: $, j: Attente) {
  if (!j.sortie) return
  try {
    const t = await nouveau($, j, j.sortie)
    j.sorties = 0
    if (!t) return
    const fin = finDansSortie(t)
    if (fin) finir($, j.id, fin.etat)
  } catch { if (++j.sorties > 24) finir($, j.id, 'arrete') } // plus de fichier depuis 2 minutes : la tâche n'existe plus
}
// journaux cités et fichiers produits, toutes les 15 s
async function compter($: $, j: Attente) {
  for (const p of journaux(j)) { try { await nouveau($, j, p) } catch { /* pas encore là */ } }
  const c = j.compteur
  if (!c) return
  const s = (j.serieCompte ??= { total: c.total, points: [], reprises: 0, vu: 0 })
  let n: number | undefined
  if (c.dossier) n = (await produits($, c.dossier, j.debut, c.ext)).faits
  else if (c.lignes) { let k = 0; for (const p of [j.sortie, ...journaux(j)]) { try { k = Math.max(k, (await bout($, p, 2000000)).split(/[\r\n]+/).filter(l => l.trimStart().startsWith(c.lignes!)).length) } catch { /* rien */ } } n = k }
  if (n === undefined) return
  if (n > c.total) { j.compteur = undefined; j.serieCompte = undefined; j.globale = false; j.prochaine = 0; return } // mauvais total : le bot revoit
  noterPoint(s, n, Date.now())
}
const journaux = (j: Attente) => cites(j).filter(p => /\.(log|err|out|txt)$/i.test(p) && cle(p) !== cle(j.sortie)).slice(0, 4)
const memoCites = new Map<string, string[]>()
function cites(j: Attente): string[] {
  let l = memoCites.get(j.id)
  if (!l) { l = cheminsCites(j.commande, j.cwd, E.home, { TEMP: `${E.home}/AppData/Local/Temp`, TMP: `${E.home}/AppData/Local/Temp` }); if (memoCites.size > 60) memoCites.clear(); memoCites.set(j.id, l) }
  return l
}
async function bout($: $, chemin: string, max: number): Promise<string> {
  const { size, mtimeMs } = await $.fs.stat(chemin)
  void mtimeMs
  const de = Math.max(0, size - max)
  return String(await $.fs.read(chemin, { offset: de, length: size - de }))
}
async function produits($: $, d: string, depuis: number, ext?: string) {
  const l = (await $.fs.list(d)).filter(x => x.kind === 'file' && (!ext || x.name.toLowerCase().endsWith('.' + ext.toLowerCase().replace(/^\./, ''))))
  const neufs = l.filter(x => x.mtimeMs >= depuis - 2000)
  return { faits: neufs.length, tous: l.length, dernier: Math.max(0, ...neufs.map(x => x.mtimeMs)), liste: neufs }
}

// ───────── le temps restant ─────────
function serieQuiCompte(j: Attente): Serie | undefined { return j.serieCompte?.points.length ? j.serieCompte : j.globale ? meilleure(j.series)?.[1] : undefined }
function calculer(j: Attente, m: number) {
  const s = serieQuiCompte(j)
  const r = s && resteDe(s, j.debut, m, s === j.serieCompte ? s.vu : m)
  if (s && s.points.length) j.part = Math.min(1, s.points.at(-1)!.n / s.total)
  if (r && (r.sur || !j.fin && !j.compte)) { // un seul « compte » peut inclure ce qui était déjà fait avant : il ne donne pas le rythme
    j.fin = r.ms ? adoucir(j.source === 'mesure' ? j.fin : 0, m + r.ms, m) : m // tout est compté, la commande finit encore : « bientôt »
    j.source = r.sur ? 'mesure' : j.source || 'bot'
    return
  }
  // la barre suit alors le temps estimé (dessinée par la fenêtre)
  if (!s) j.part = -1
}

// ───────── la vérification, toutes les 3 minutes ─────────
async function verifier($: $, j: Attente) {
  const m = Date.now()
  j.prochaine = m + (j.verifs ? R.ATTENTE_VERIF_MS : R.ATTENTE_2E_MS)
  try { await compter($, j) } catch { /* dossier absent */ }
  const s = serieQuiCompte(j), dernier = s?.points.at(-1)
  j.verifie = Date.now()
  // l'avancement réel suffit, et il bouge : pas besoin du modèle (il a quand même donné un titre à la première vérification)
  if (j.verifs && s && dernier && s.points.length > 1 && m - dernier.t < Math.max(R.ATTENTE_VERIF_MS, 3 * (dernier.t - s.points[0]!.t) / Math.max(1, s.points.length - 1))) { j.verifs++; calculer(j, m); retenirSuivi(j, m); return }
  const p = await preuves($, j, m)
  const empreinte = p.vivant
  // rien de neuf à lire et l'estimation tient encore : la redemander donnerait la même chose
  if (j.verifs && empreinte === j.empreinte && j.fin > m) { j.verifs++; retenirSuivi(j, m); return }
  j.empreinte = empreinte
  const r = await appelPetit($, ATTENTE, p.texte, PETIT_MODELE, 500, 45000)
  if (j.etat !== 'cours') return
  j.verifs++; j.verifie = Date.now()
  T.attentesBot = (T.attentesBot ?? 0) + 1
  if (r.genre === 'serveur') { j.cachee = true; return }
  if (typeof r.titre === 'string' && r.titre.trim()) j.titre = net(r.titre).slice(0, 60)
  j.detail = typeof r.detail === 'string' ? net(r.detail).slice(0, 60) : ''
  if (!j.serieCompte) {
    j.globale = r.mesure_globale === true && !!meilleure(j.series)
    const c = r.compter as Compteur | null | undefined
    if (!j.globale && c && typeof c === 'object' && Number(c.total) > 1 && (c.dossier || c.lignes)) {
      j.compteur = { total: Math.round(Number(c.total)), ...(c.dossier ? { dossier: slash(String(c.dossier)), ext: String(c.ext ?? '') } : { lignes: String(c.lignes) }) }
      try { await compter($, j) } catch { j.compteur = undefined; j.serieCompte = undefined }
    }
  }
  const reste = Number(r.reste_s)
  const mesure = serieQuiCompte(j)
  if (!(mesure && resteDe(mesure, j.debut, Date.now(), mesure === j.serieCompte ? mesure.vu : undefined)?.sur)) {
    if (r.genre === 'evenement' && !habitudes[j.cleHabitude]?.length) { j.fin = 0; j.source = '' }
    else if (r.reste_s !== null && Number.isFinite(reste) && reste >= 0) { j.fin = Date.now() + Math.max(5, Math.min(reste, 86400)) * 1000; j.source = 'bot' }
    else if (j.fin <= Date.now()) { j.fin = 0; j.source = '' }
  }
  calculer(j, Date.now()); retenirSuivi(j, Date.now())
  await ecrire($, true)
}
function retenirSuivi(j: Attente, m: number) { if (j.fin > m) j.suivis = [...j.suivis, { t: m, reste: j.fin - m }].slice(-30) }
// la commande « compte » que Claude a écrite dans la sienne (rendu sur une autre machine…) : elle rend le nombre déjà fait
async function lancerCompte($: $, j: Attente) {
  if (E.permissions !== 'bypassPermissions') { j.compte = ''; j.serieCompte = undefined; j.globale = false; return } // pas sans l'accord de l'utilisateur
  try {
    const bash = (await $.env.get('CLAUDE_CODE_GIT_BASH_PATH')) || 'C:/Program Files/Git/bin/bash.exe'
    const r = await $.process.run([(await $.fs.exists(bash)) ? bash : 'bash', '-c', j.compte], { cwd: j.cwd || E.home, timeoutMs: 60000 })
    const n = nombreRendu(r.stdout)
    if (n !== undefined && j.serieCompte && n <= j.serieCompte.total) noterPoint(j.serieCompte, n, Date.now())
  } catch (err) { await noter($, `ATTENTE « compte » impossible : ${String(err).slice(0, 160)}`); j.compte = '' }
}
const duree = (ms: number) => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)}` }
async function preuves($: $, j: Attente, m: number): Promise<{ texte: string; vivant: string }> {
  const heure = (t: number) => { const d = new Date(t); return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}` }
  const l: string[] = [], c = cites(j)
  l.push(`Commande :\n${j.commande.slice(0, 2600)}`, `Description donnée par l'assistant : ${j.description || '(aucune)'}`, `Lancée à ${heure(j.debut)}, il y a ${duree(m - j.debut)}. Il est ${heure(m)}.`)
  const dit = annonceDe(j.commande).ms || dureeAnnoncee(j.description)
  if (dit) l.push(`Durée totale prévue par l'assistant au lancement : ${duree(dit)}. D'après ses prévisions passées, compte plutôt ${duree(corriger(prevues, dit))}.`)
  const passes = habitudes[j.cleHabitude]
  if (passes?.length) l.push(`Durées des fois précédentes (mêmes scripts, réglages parfois différents) :\n${passes.map(p => `- ${duree(p.s * 1000)} : ${p.c.slice(-220)}`).join('\n')}`)
  // les scripts lancés disent combien il y a d'images, d'étapes, de tests
  if (!j.verifs) {
    let place = 9000
    for (const p of c.filter(x => /\.(py|mjs|js|sh|ps1|ts)$/i.test(x) && !/\/(outils|node_modules)\//.test(x)).slice(0, 3)) {
      const t = place > 500 ? await lire($, p) : ''
      if (t) { l.push(`Script ${p} :\n${extrait(t, Math.min(place, 5000))}`); place -= Math.min(t.length, 5000) }
    }
  }
  const vivant: string[] = []
  const sortie = j.sortie ? (await bout($, j.sortie, 1800).catch(() => '')).trim() : ''
  l.push(sortie ? `Fin de sa sortie :\n${sortie}` : 'Sa sortie est vide pour l\'instant.')
  vivant.push(sortie)
  for (const p of journaux(j)) {
    try { const s = await $.fs.stat(p); if (s.mtimeMs < j.debut - 1000) continue; const t = (await bout($, p, 1200)).trim(); l.push(`Journal ${p} (écrit il y a ${duree(m - s.mtimeMs)}) :\n${t}`); vivant.push(t) } catch { /* pas de journal */ }
  }
  const faits = await dossiersActifs($, c, j.debut)
  if (faits.length) { l.push(`Fichiers apparus depuis le début dans les dossiers de la commande (d'autres travaux y écrivent parfois : n'en tiens compte que si cette commande crée bien ces fichiers) :\n${faits.map(x => `- ${x.d} : ${x.n} .${x.ext} (${x.tous} dans le dossier), le dernier il y a ${duree(m - x.dernier)}, le premier il y a ${duree(m - x.premier)}`).join('\n')}`); vivant.push(faits.map(x => x.d + x.n).join()) }
  const b = meilleure(j.series)
  if (b) {
    const r = resteDe(b[1], j.debut, m), d = b[1].points.at(-1)!
    l.push(`Avancement relevé dans la sortie : ${d.n}/${b[1].total}${r ? `, à ce rythme il reste ${duree(r.ms)} pour finir ces ${b[1].total}` : ''}`)
  }
  const reparties = Object.entries(j.series).filter(([, s]) => s.reprises).map(([k, s]) => `${k} (${s.reprises} fois)`)
  if (reparties.length) l.push(`Compteurs repartis à zéro (étapes ou échantillons, ne disent pas l'ensemble) : ${reparties.slice(0, 4).join(', ')}`)
  if (j.suivis.length) l.push(`Tes vérifications d'avant : ${j.suivis.slice(-4).map(x => `à ${heure(x.t)} reste ${duree(x.reste)}`).join(' ; ')}`)
  return { texte: l.join('\n\n'), vivant: vivant.join('|').slice(-4000) }
}
// début du script, puis les lignes qui parlent de quantités
function extrait(t: string, max: number): string {
  if (t.length <= max) return t
  const cles = t.slice(max * .6).split('\n').filter(l => /frame|image|plan|range\(|total|duree|durée|fps|samples|for .* in|jobs|argv|add_argument/i.test(l)).map(l => l.trim().slice(0, 160)).join('\n')
  return `${t.slice(0, Math.round(max * .6))}\n[…]\n${cles.slice(0, Math.round(max * .4))}`
}
const SANS_PRODUIT = /^(node_modules|__pycache__|venv|env|site-packages|target|AppData)$/i // rien d'intéressant dedans, et des milliers de fichiers
type Actif = { d: string; ext: string; n: number; tous: number; dernier: number; premier: number }
async function dossiersActifs($: $, c: string[], debut: number): Promise<Actif[]> {
  const out: Actif[] = [], vus = new Set<string>()
  let reste = 70 // dossiers lus au plus
  const voir = async (d: string, fond: number): Promise<void> => {
    if (vus.has(cle(d)) || reste-- <= 0 || cle(d) === cle(E.home) || d.split('/').length < 3) return
    vus.add(cle(d))
    let l
    try { l = await $.fs.list(d) } catch { return }
    const par: Record<string, Actif> = {}
    for (const x of l) {
      if (x.kind !== 'file') continue
      const ext = (/\.(\w{1,6})$/.exec(x.name)?.[1] ?? '').toLowerCase()
      if (!ext) continue
      const a = (par[ext] ??= { d, ext, n: 0, tous: 0, dernier: 0, premier: Infinity }); a.tous++
      if (x.mtimeMs >= debut - 2000) { a.n++; a.dernier = Math.max(a.dernier, x.mtimeMs); a.premier = Math.min(a.premier, x.mtimeMs) }
    }
    out.push(...Object.values(par).filter(a => a.n))
    if (fond > 0) for (const x of l) if (x.kind === 'dir' && !x.isLink && !SANS_PRODUIT.test(x.name) && !x.name.startsWith('.')) await voir(`${d}/${x.name}`, fond - 1)
  }
  for (const p of c) await voir(/\.\w{1,6}$/.test(p) ? p.replace(/\/[^/]+$/, '') : p, 2)
  return out.sort((a, b) => b.n - a.n).slice(0, 6)
}

// ───────── vers la fenêtre ─────────
async function ecrire($: $, force = false) {
  if (!E.base) return
  const m = Date.now()
  const montres = actif() ? [...attentes.values()].filter(visible) : []
  const images = actif() && E.captures ? capturesRecentes(m, montres.length > 0) : []
  const plein = montres.length > 0 || !!annonce || images.length > 0
  const corps = [
    `PROJET ${net(projetCourant())}`,
    `TOUR ${E.tourId}`,
    ...montres.map(j => {
      const s = serieQuiCompte(j)?.points.at(-1)
      const compte = s && serieQuiCompte(j)!.total !== 100 ? `${Math.floor(s.n)} sur ${serieQuiCompte(j)!.total}` : ''
      return `T ${[j.id, j.etat, net(j.titre), compte || net(j.detail), j.debut, Math.round(j.fin), j.part.toFixed(4), j.source === 'mesure' ? 'mesure' : 'estime', j.verifie, j.finReelle].join('\t')}`
    }),
    ...(annonce ? [`S ${[annonce.id, annonce.genre, annonce.titre, annonce.texte, annonce.t].join('\t')}`] : []),
    ...images.map(c => `I ${[c.id, c.t, net(c.titre), c.copie, c.origine, c.mtime].join('\t')}`),
  ].join('\n')
  if (corps === dernierEcrit && !(m - ecritA > 20000 && plein) || (!force && corps === dernierEcrit && m - ecritA < 20000)) return
  if (!plein && !ecritA) return // rien à dire et rien d'écrit : pas de fichier pour rien
  dernierEcrit = corps; ecritA = m; ecritVisible = plein
  try {
    await $.fs.write(fichier(), `VIE ${m}\n${corps}\nFIN\n`)
    await $.fs.write(fichier().replace(/txt$/, 'json'), JSON.stringify({ t: m, c: images, l: [...attentes.values()].filter(j => j.genre === 'fond' && j.etat === 'cours') }))
  } catch { /* au prochain battement */ }
}
// la fenêtre est compilée une fois, puis ouverte à part : elle survit à cette conversation et se ferme seule
async function ouvrir($: $) {
  if (Date.now() - lanceeA < 45000) return
  lanceeA = Date.now()
  try {
    if (!exe) exe = await compiler($)
    // elle dit toutes les 10 s qu'elle est là : inutile de la relancer
    try { const la = `${dossier()}/ouverte`; if (Date.now() - (await $.fs.stat(la)).mtimeMs < 25000 && (await lire($, la)).trim() === exe.split('/').pop()) return } catch { /* pas ouverte */ }
    // « start » la détache : elle n'appartient ni à ce tour ni à cette session. Déjà ouverte, la deuxième se retire d'elle-même
    const w = (p: string) => p.replace(/\//g, '\\')
    await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${w(exe).replace(/'/g, "''")}' -ArgumentList '"${w(dossier()).replace(/'/g, "''")}"'`], { timeoutMs: 20000 })
  } catch (err) { await noter($, `FENETRE impossible : ${String(err).slice(0, 300)}`) }
}
async function compiler($: $): Promise<string> {
  const source = `${slash($.plugin.root)}/fenetre/attentes.cs`, NET = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319'
  const nom = `attentes-${(await $.fs.stat(source)).size}.exe`, sortie = f(`fenetre/${nom}`), w = (p: string) => p.replace(/\//g, '\\')
  if (await $.fs.exists(sortie)) return sortie
  await $.fs.write(f('fenetre/lisez-moi.txt'), 'La fenêtre des attentes du plugin econome, compilée ici depuis fenetre/attentes.cs. Se refait toute seule.\n')
  const r = await $.process.run([`${NET}/csc.exe`, '-nologo', '-optimize', '-platform:x64', '-target:winexe', '-codepage:65001', `-out:${w(sortie)}`, `-lib:${w(NET)}\\WPF`, '-r:PresentationFramework.dll', '-r:PresentationCore.dll', '-r:WindowsBase.dll', `-r:${w(NET)}\\System.Xaml.dll`, w(source)], { timeoutMs: 60000 })
  if (r.exitCode !== 0) throw new Error(`compilation : ${(r.stdout + r.stderr).trim().slice(0, 260)}`)
  for (const x of await $.fs.list(f('fenetre'))) if (/^attentes-\d+\.exe$/.test(x.name) && x.name !== nom) { try { await $.fs.remove(f(`fenetre/${x.name}`)) } catch { /* encore ouverte */ } }
  return sortie
}

// ───────── /eco popup ─────────
export async function reglerFenetre($: $, quoi: string | undefined, plus?: string): Promise<string> {
  if (quoi === 'on' || quoi === 'off') {
    E.fenetre = quoi === 'on'; await $.store.set('fenetre', E.fenetre)
    if (!E.fenetre) { attentes.clear(); viderCaptures(); annonce = undefined; await ecrire($, true) }
  }
  if (quoi === 'images') {
    E.captures = plus ? plus === 'on' : !E.captures; await $.store.set('captures', E.captures)
    if (!E.captures) viderCaptures()
    await ecrire($, true)
    return E.captures ? 'La fenêtre montre de nouveau les images que Claude regarde.' : 'La fenêtre ne montre plus les images que Claude regarde (/eco popup images on pour les remettre).'
  }
  if (quoi === 'place') { try { await $.fs.remove(f('attentes/fenetre.cfg')) } catch { /* jamais déplacée */ } return 'La fenêtre reviendra en bas à droite à sa prochaine ouverture.' }
  if (quoi === 'test' && E.fenetre) {
    const id = commencer($, { genre: 'recherche', description: 'Essai de la fenêtre (40 s)', cleHabitude: 'essai' })
    if (!id) return 'La fenêtre ne peut pas s’ouvrir dans cette session (elle marche dans VS Code et le terminal).'
    const j = attentes.get(id)!; j.debut -= R.ATTENTE_MONTRE_MS; j.verifs = 1
    lanceeA = 0; await ecrire($, true); await ouvrir($)
    $.clock.after(40000, () => { finir($, id) })
    return 'Regarde en bas à droite de ton écran : un compte à rebours de 40 secondes.'
  }
  const l = [...attentes.values()].filter(j => j.etat === 'cours' && !j.cachee)
  return [
    `Fenêtre des attentes ${E.fenetre ? 'allumée' : 'coupée'}. /eco popup on | off | test | place (la remet en bas à droite) | images on|off (ce que Claude regarde : ${E.captures ? 'montré' : 'coupé'}).`,
    ...l.map(j => `- ${j.titre} : ${j.fin > Date.now() ? `encore ${duree(j.fin - Date.now())}` : 'durée inconnue'} (${j.source || 'pas encore estimé'}, ${j.verifs} vérifications)`),
  ].join('\n')
}
