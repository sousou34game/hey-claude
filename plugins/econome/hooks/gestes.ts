// Autour de chaque outil. Avant : une commande lente part en arrière-plan. Après : des pièces indépendantes voient le geste, et chacune
// rend ce que Claude doit apprendre (le plus souvent rien). En ajouter une = une fonction, et son nom dans la liste de `apres`.
import { attenteLongue } from './decision.ts'
import { dossiersDe, dureeHabituelle, fichiersLus, peutEcrire, plagesDe, rechercheSansFin, sansHeredoc, signature } from './reperes.ts'
import { E, R, T, cle, slash, type $ } from './etat.ts'
import { lire, noter, statut } from './base.ts'
import { donnerPage, racineDe, retenirDuree, retenirPlages, toucher, touchesParScript } from './cartes.ts'
import { coach } from './coach.ts'
import { alertesADire } from './controles.ts'
import { DESIGN_TIENT, METHODE_DESIGN, fichierDeStyle, reparation } from './design.ts'
import { donnerFiches, noterFait, toileDe } from './fil.ts'
import { alleger } from './frein.ts'
import { sansCasser } from './noyau.ts'
import { estInterface, rappelManquants } from './page.ts'

export type Geste = {
  outil: string; args: Record<string, unknown>; fichier: string
  shell: boolean; commande: string; cwd: string; debut: number
  sig: string; habituelle: number            // reconnue par le script qu'elle lance, et sa durée d'habitude (secondes)
  enFond: boolean                            // envoyée en arrière-plan par econome
  aCote: boolean                             // en arrière-plan, qui que ce soit qui l'ait décidé
  lignesAvant: number                        // Write : taille du fichier qu'il remplace
  ok: boolean; resultat: unknown             // après
  touches: string[]                          // fichiers modifiés
}
export async function avant($: $, outil: string, args: Record<string, unknown>): Promise<Geste> {
  const shell = outil === 'Bash' || outil === 'PowerShell', commande = shell ? String(args.command ?? '') : ''
  const fichier = slash(String([args.file_path, args.notebook_path].find(x => typeof x === 'string') ?? ''))
  const devant = shell && args.run_in_background !== true
  const sig = devant ? signature(commande) : '', habituelle = sig && E.fondOk ? dureeHabituelle(E.durees[sig]) : 0
  const enFond = devant && (habituelle >= R.LENTE_S || attenteLongue(commande) || (E.fondOk && /\battendre\.mjs\b/.test(sansHeredoc(commande))))
  let lignesAvant = 0
  if (outil === 'Write' && fichier) { try { if (await $.fs.exists(fichier)) lignesAvant = (await lire($, fichier)).split('\n').length } catch { /* rien */ } }
  return { outil, args, fichier, shell, commande, cwd: shell ? slash(await $.session.cwd()) : '', debut: Date.now(), sig, habituelle, enFond, aCote: enFond || (shell && !devant), lignesAvant, ok: false, resultat: undefined, touches: [] }
}

// ───────── les pièces ─────────
type Dire = string[] | void
// ce qu'une commande a lancé, ouvert et duré
function suivi($: $, g: Geste): Dire {
  if (!g.shell) return
  const c = g.commande.replace(/\s+/g, ' ')
  if (E.tourCommandes.length < 12) E.tourCommandes.push(c.slice(0, 160))
  E.dernieresCommandes = [...E.dernieresCommandes.slice(-7), c.slice(0, 220)]
  retenirPlages(plagesDe(g.commande, g.cwd, E.home))
  if (g.sig && !g.aCote && g.ok) void retenirDuree($, g.sig, (Date.now() - g.debut) / 1000)
}
function arrierePlan($: $, g: Geste): Dire {
  if (!g.enFond || !g.ok) return
  const lente = g.habituelle >= R.LENTE_S
  T.attentes = (T.attentes ?? 0) + 1
  if (lente) T.lentes = (T.lentes ?? 0) + 1
  void noter($, `${lente ? `LENTE (~${Math.round(g.habituelle)} s)` : 'ATTENTE'} en fond : ${g.commande.slice(0, 80).replace(/\n/g, ' ')}`)
  return [`econome : ${lente ? `cette commande dure d'habitude ~${Math.round(g.habituelle)} s` : 'cette commande attend longtemps'}, elle a donc été lancée EN ARRIÈRE-PLAN. Tu seras prévenu quand elle se termine, avec sa sortie. En attendant, avance sur autre chose d'utile ou termine ton tour ; ne relance pas d'attente au premier plan, et ne touche pas à ce dont elle dépend (mêmes fichiers, même serveur).`]
}
// les fichiers changés, par l'outil ou par un script (reconnus à leur date) : carte, contrôle, archive
async function fichiers($: $, g: Geste): Promise<Dire> {
  if (/^(Edit|Write|NotebookEdit)$/.test(g.outil)) {
    if (!g.ok || !g.fichier) return
    toucher($, await racineDe($, g.fichier), g.touches = [g.fichier])
    if (g.outil === 'Write' && g.lignesAvant > 300) return coach('write', `${g.fichier} (${g.lignesAvant} lignes) réécrit en entier avec Write : pour un fichier existant, Edit coûte bien moins (la sortie est 5× plus chère que l'entrée).`)
  } else if (g.shell && !g.aCote && peutEcrire(g.commande)) g.touches = await touchesParScript($, g.commande, g.cwd, g.debut)
}
// ce que la toile sait des fichiers ouverts ou changés arrive avec eux
async function toile($: $, g: Geste): Promise<Dire> {
  if (E.hey && !E.travail && !E.toile) return // petite question, sans rapport avec un projet
  const l = [...new Set([...g.touches, ...(g.outil === 'Read' && g.ok ? [g.fichier] : []), ...(g.shell && g.ok ? fichiersLus(g.commande, g.cwd, E.home) : [])])]
  const ici = g.touches.length ? await toileDe($, g.touches.at(-1)!) : ''
  if (ici) E.toile = ici // on travaille là où l'on écrit ; ouvrir un fichier ailleurs ne change pas de projet
  if (l.length || E.toileNeuve) {
    const texte = (await donnerFiches($, l)).join('\n')
    return texte ? [texte.length <= 1600 ? texte : texte.slice(0,1450)+'\n… détails dans la toile du projet.'] : []
  }
}
async function design($: $, g: Geste): Promise<Dire> {
  if (!g.ok) return
  const notes: string[] = []
  // une feuille de style vient de changer : c'est du design, même si le message ne le disait pas
  if (!E.design && [...E.tourFichiers].some(fichierDeStyle)) {
    if (reparation(E.derniereDemande)) return coach('rendu', 'tu viens de toucher à ce que l\'utilisateur voit : regarde le vrai résultat, sur ordinateur et sur téléphone, avant de dire que c\'est réparé. Ne change que ce qu\'il a demandé.')
    E.design = DESIGN_TIENT
    if (!E.methodeDonnee) { E.methodeDonnee = true; notes.push(METHODE_DESIGN) }
    void noter($, 'DESIGN allumé (feuille de style modifiée)'); void statut($)
  }
  if (!E.design) return notes
  // projet pas nommé dans le message : reconnu au premier fichier ou dossier ouvert
  if (!E.page) {
    let rac = g.fichier && estInterface(g.fichier) ? await racineDe($, g.fichier) : ''
    if (!rac && g.shell) for (const d of dossiersDe(g.commande, g.cwd, E.home)) { rac = await racineDe($, `${d}/x`); if (rac) break }
    if (rac) notes.push(...(await donnerPage($, rac, E.derniereDemande)))
  }
  const page = E.page
  if (!page?.entree) return notes
  if (!E.pageRappelee && [...E.tourFichiers].some(x => estInterface(x) && cle(x).startsWith(`${cle(page.racine)}/`))) {
    const m = rappelManquants(page, E.pageLue)
    if (m) { E.pageRappelee = true; notes.push(m); void noter($, 'PAGE : modifiée sans avoir lu son résumé, rappel') }
  }
  return notes
}
function conseils(g: Geste): Dire {
  if (!g.shell || !g.ok) return
  const c = sansHeredoc(g.commande)
  if (!g.aCote && /(^|[;&|\n(]\s*|\bdo\s+|\bthen\s+)(sleep|Start-Sleep)\s+(-\w+\s+)?\d/i.test(c)) return coach('sleep', `attente passive : lance plutôt en run_in_background \`node ${E.base}/outils/attendre.mjs --url U | --port N | --fichier log --texte T | --stable F | --processus nom\` (tu seras prévenu quand c'est prêt), pas sleep.`)
  if (rechercheSansFin(c) && (g.resultat as { backgroundTaskId?: string } | undefined)?.backgroundTaskId) return coach('disque', 'cette recherche parcourt tout le disque et peut tourner une heure en ralentissant le reste : arrête-la (TaskStop) et cherche avec Glob dans un dossier précis, ou borne-la avec `timeout 60`.')
}

// `stdout` : la sortie allégée, si elle doit remplacer l'originale
export async function apres($: $, g: Geste, r: { deny?: string; isError?: boolean; text?: unknown; result?: unknown }): Promise<{ notes: string[]; stdout?: string }> {
  g.ok = r.deny === undefined && !r.isError; g.resultat = r.result
  if (!g.ok) noterFait(`→ ÉCHEC de ${g.outil} : ${(r.deny ?? (typeof r.text === 'string' ? r.text : '')).replace(/\s+/g, ' ').slice(-260)}`)
  if (r.deny !== undefined) return { notes: [] }
  const notes: string[] = []
  const pieces: [string, () => Dire | Promise<Dire>][] = [
    ['suivi', () => suivi($, g)], ['arrière-plan', () => arrierePlan($, g)], ['fichiers', () => fichiers($, g)], ['toile', () => toile($, g)],
    ['design', () => design($, g)], ['contrôles', () => alertesADire()], ['conseils', () => conseils(g)],
  ]
  for (const [nom, faire] of pieces) notes.push(...((await sansCasser($, nom, faire)) ?? []))
  return { notes, stdout: g.shell && g.ok ? await sortieCourte($, g.commande, r.result) : undefined }
}
export async function sortieCourte($: $, commande: string, resultat: unknown, principal = true): Promise<string | undefined> {
  const s = resultat as { stdout?: unknown; isImage?: boolean } | undefined
  if (!s || typeof s !== 'object' || typeof s.stdout !== 'string' || s.isImage) return undefined
  return await sansCasser($, 'frein', () => alleger($, commande, s.stdout as string, principal))
}
