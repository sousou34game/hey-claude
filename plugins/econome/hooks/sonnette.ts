// La sonnette : prévient l'utilisateur quand on a besoin de lui, ou quand il y a quelque chose à venir voir.
// Le son passe par PowerShell : $.audio.play ne joue rien dans un terminal Windows.
import { E, R, T, f, k, texteOutil, type $ } from './etat.ts'
import { noter, popup } from './base.ts'
import { annoncer } from './attentes.ts'

export type Sonnerie = 'besoin' | 'montrer'
type Attente = { type: string; description?: string; command?: string }
const SERVEUR = /\b(serve|server|dev|start|watch|vite|next|preview|rojo|http\.server|nodemon|tail -f)\b/i // tourne sans fin : ne fait attendre personne
let derniere = { t: 0, genre: '' as Sonnerie | '' }
let enAttente = false // du travail continue en fond : il réveillera la session

// ce qui tourne encore quand le tour s'arrête
export function noterFond(taches: readonly Attente[] | undefined, reveils: number) {
  enAttente = reveils > 0 || (taches ?? []).some(t => t.type !== 'shell' || !SERVEUR.test(`${t.command ?? ''} ${t.description ?? ''}`))
}
export async function sonner($: $, genre: Sonnerie, texte: string): Promise<boolean> {
  if (!E.actif || !E.base || !E.sonnette || !E.fondOk) return false
  // deux raisons de sonner au même moment = une seule sonnerie ; un vrai besoin passe quand même après un « viens voir »
  if (Date.now() - derniere.t < R.SONNETTE_ECART_MS && !(genre === 'besoin' && derniere.genre === 'montrer')) return false
  derniere = { t: Date.now(), genre }
  T.sonnette = (T.sonnette ?? 0) + 1
  void popup($, { genre: 'sonnette', titre: genre === 'besoin' ? 'Claude a besoin de toi' : 'À venir voir', texte: texte.replace(/\s+/g, ' ').slice(0, 200) }, 30000)
  annoncer($, genre, texte) // le même message hors de VS Code, là où l'utilisateur regarde
  void jouer($, genre).then(err => noter($, `SONNETTE ${genre} « ${texte.replace(/\s+/g, ' ').slice(0, 100)} »${err ? ` : son impossible, ${err}` : ''}`))
  return true
}
async function jouer($: $, genre: Sonnerie): Promise<string> {
  try {
    const perso = f(`sonnettes/${genre}.wav`)
    const son = (await $.fs.exists(perso)) ? perso : `${$.plugin.root.replace(/\\/g, '/')}/sons/${genre}.wav`
    const r = await $.process.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', `(New-Object System.Media.SoundPlayer '${son.replace(/'/g, "''")}').PlaySync()`], { timeoutMs: 20000 })
    return r.exitCode === 0 ? '' : r.stderr.trim().slice(0, 160) || `code ${r.exitCode}`
  } catch (err) { return String(err).slice(0, 160) }
}

// fin de tour : une seule sonnerie par demande, et seulement si l'utilisateur a eu le temps de partir faire autre chose
export async function sonnerFin($: $, raison: string, reponse: string) {
  if (raison === 'aborted' || !E.debutDemande) return
  if (raison !== 'answer') { await sonner($, 'besoin', 'Claude s’est arrêté sur une erreur'); return }
  if (E.finSonnee || enAttente || E.ouvriers.size || E.recherches.length || E.finTour - E.debutDemande < R.SONNETTE_MS) return
  E.finSonnee = true
  await sonner($, 'montrer', `Terminé en ${Math.round((E.finTour - E.debutDemande) / 60000) || 1} min : ${reponse.replace(/[*#`>|]/g, '').trim().slice(0, 140)}`)
}
// l'outil que Claude appelle lui-même
export async function outilSonner($: $, a: Record<string, unknown>) {
  const genre: Sonnerie = a.genre === 'montrer' ? 'montrer' : 'besoin'
  const texte = String(a.raison ?? '').trim() || 'Viens voir'
  if (!E.sonnette) return texteOutil('La sonnette est coupée par l’utilisateur (/eco son on pour la remettre). Continue sans lui.')
  const ok = await sonner($, genre, texte)
  if (ok) { if (genre === 'montrer') E.finSonnee = true; else E.debutDemande = Date.now() }
  return texteOutil(ok ? 'Sonnerie jouée. Dis aussi en clair, dans ta réponse, ce que l’utilisateur doit faire ou regarder. S’il ne répond pas, avance sur ce qui ne dépend pas de lui.' : 'Pas de nouvelle sonnerie : elle vient déjà de sonner, ou cette session ne peut pas sonner.')
}
export async function reglerSon($: $, quoi: string | undefined) {
  if (quoi === 'on' || quoi === 'off') { E.sonnette = quoi === 'on'; await $.store.set('sonnette', E.sonnette) }
  if (quoi === 'test') {
    const e1 = await jouer($, 'besoin'), e2 = await jouer($, 'montrer')
    return e1 || e2 ? `Son impossible : ${e1 || e2}` : 'Tu viens d’entendre les deux : « j’ai besoin de toi » (la sonnette, deux fois), puis « viens voir » (deux notes douces).'
  }
  const persos = (await Promise.all(['besoin', 'montrer'].map(async g => ((await $.fs.exists(f(`sonnettes/${g}.wav`))) ? g : '')))).filter(Boolean)
  return `Sonnette ${E.sonnette ? 'allumée' : 'coupée'} · ${k(T.sonnette ?? 0)} sonneries. /eco son on | off | test. Tes propres sons : ${f('sonnettes')}/besoin.wav et montrer.wav${persos.length ? ` (en place : ${persos.join(', ')})` : ''}.`
}
