// Le réglage de chaque message, sans appel à un modèle (v0.4 : le tri par Haiku coûtait 1 à 2 s et choisissait Opus 9 fois sur 10).
// Le modèle choisi par l'utilisateur est gardé ; seul l'effort change. Au moindre doute : vers le haut. Fonctions pures, testées par decision.test.ts.
import { signalEchec, sansHeredoc } from './reperes.ts'
import { propre } from './design.ts'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Decision = { effort: Effort; raison: string; base?: Effort }
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const rang = (x: Effort) => EFFORTS.indexOf(x)

// messages qui ne changent rien au travail en cours : l'effort en cours est gardé
const TRIVIAL = /^\s*(ok+|oki|okay|oui|ouais|merci|mrc|thx|top|parfait|super|nickel|go+|vas[- ]?y|continue|c ?bon|c'?est bon|d'?acc?ord|dac|ça marche|ca marche|yes)\s*[?!.]*\s*$/i
export function trivial(t: string) { return t.length <= 24 && TRIVIAL.test(t) }
export function court(t: string) { return t.trim().length <= 40 && !/\n/.test(t.trim()) }

// ce que l'utilisateur écrit vite, avec des fautes : racines larges
const CREER = /\b(cr[ée]+[a-zé]*|fai[st]?|fair[e]?|refai\w*|ajout\w*|corrig\w*|r[ée]par\w*|impl[ée]ment\w*|cod\w+|d[ée]velopp\w*|am[ée]l[ie]+o\w*|modifi\w*|optimis\w*|refactor\w*|nouve\w+|rajout\w*|met[st]?|mettre|chang\w*|constr\w*|invent\w*|propos\w*|pr[ée]vo\w*|int[ée]gr\w*|il fau[tdx]|id[ée]es?|essay\w*)\b/i
const VISUEL = /\b(design|visuel\w*|beau|belle|moche\w*|joli\w*|esth[ée]ti\w*|styl\w*|couleur\w*|anim\w*|3d|2d|mod[eè]l\w*|textur\w*|rendu\w*|vid[ée]o\w*|montage\w*|logo\w*|image\w*|mini\w*atur\w*|icone\w*|icône\w*|interface|ui|ux|[ée]cran\w*|menu\w*|page\w*|map|carte\w*|perso\w*|d[ée]cor\w*|sprite\w*|effet\w*|cam[ée]ra|lumi[eè]r\w*|blender|univers|sc[eè]n\w*|assembl\w*|immers\w*|r[ée]alis\w*)\b/i
const FOND = /\b(archi\w*|strat[ée]g\w*|syst[eè]m\w*|m[ée]canism\w*|[ée]quilibr\w*|optimis\w*|performan\w*|s[ée]curit\w*|analys\w*|r[ée]fl[ée]ch\w*|pourquoi|business|busness|mon[ée]t\w*|concept\w*|refonte|complet\w*|tout(?:es?)?\s+(?:ce|ca|ça|cela|le|la|les)|plugin|jeu|multijoueur|serveur\w*)\b/i
const BLOQUE = /\b(bug\w*|plant\w*|crash\w*|erreur\w*|bloqu\w*|lag\w*|rame|saccad\w*|cass[ée]\w*|quitt\w*|peu[tx]?\s+(?:pas|plus))\b/i

// « fait donc tout cela », « oui vas-y », « continue » : la suite d'un gros travail se fait avec le même soin que ce travail
const SUITE = /^\s*(ok\w*|oui|ouais|go+|va[sz]?[- ]?y|c ?bon|cbon|contin\w*|conit\w*|d'?acc?ord|et|mtn|maintenant|fai[st]?|fair?)\b|\b(cela|contin\w*|conit\w*|la suite|reprend\w*|tout (?:ça|ca|cela))\b/i

// « en ultra », « à fond », « réfléchis bien » : il demande le maximum, il l'a
const ULTRA = /(?<![\p{L}])(?:ultra|ultrathink|[aà] fond|effort max\w*|qualit[ée] max\w*|r[ée]fl[ée]chi[st]? (?:bien|fort|plus|vraiment|mieux))(?![\p{L}])/iu

export function effortDe(texte: string, o: { images?: boolean } = {}): { effort: Effort; raison: string } {
  const t = texte.trim()
  const creer = CREER.test(t), visuel = VISUEL.test(t) || !!o.images, fond = FOND.test(t)
  if (t.length > 320 || t.split('\n').filter(l => l.trim()).length > 5) return { effort: 'xhigh', raison: 'grosse demande' }
  if (visuel && (creer || t.length > 40)) return { effort: 'xhigh', raison: 'visuel ou création' }
  if (creer && fond) return { effort: 'xhigh', raison: 'conception ou système' }
  if (creer && t.length > 110) return { effort: 'xhigh', raison: 'nouvelle fonction' }
  if (BLOQUE.test(t) && t.length > 40) return { effort: 'xhigh', raison: 'bug à comprendre' }
  return { effort: 'high', raison: creer || fond || visuel ? 'travail ciblé' : 'question ou retouche' }
}

// décision pour un message : effort gardé s'il est court, monté d'un cran s'il signale un raté (sans que la hausse colle ensuite)
// v0.9 : design = jamais moins que xhigh, max après un reproche ; enCours = message envoyé en plein travail, qui ne baisse jamais l'effort
export function decider(brut: string, avant: Decision | undefined, o: { images?: boolean; design?: boolean; enCours?: boolean } = {}): Decision {
  const texte = propre(brut)
  const garde = avant?.base ?? avant?.effort
  const neutre = trivial(texte) || (court(texte) && !CREER.test(texte) && !o.images)
  let d: Decision
  if (neutre && garde) d = { effort: rang(garde) < rang('medium') ? 'medium' : garde, raison: 'message court : effort gardé' }
  else if (neutre) d = { effort: trivial(texte) ? 'medium' : 'high', raison: 'message court' }
  else d = { ...effortDe(texte, o) }
  if (!neutre && garde && rang(garde) > rang(d.effort) && SUITE.test(texte)) { d.effort = garde; d.raison = 'suite du travail : effort gardé' }
  if (!trivial(texte) && signalEchec(texte)) {
    d.base = d.effort
    d.effort = EFFORTS[Math.min(rang('xhigh'), Math.max(rang(d.effort) + 1, rang('high')))] ?? 'xhigh'
    d.raison = "signal d'échec : effort +1"
  }
  const monter = (x: Effort, raison: string) => { if (rang(d.effort) < rang(x)) { d.base ??= d.effort; d.effort = x; d.raison = raison } }
  if (o.design && !trivial(texte)) {
    d.base = 'xhigh'
    if (signalEchec(texte)) monter('max', 'design : reproche, effort au maximum')
    else monter('xhigh', 'design')
  }
  if (ULTRA.test(texte)) monter('max', 'il demande le maximum')
  if (o.enCours && avant && rang(avant.effort) > rang(d.effort)) d = { ...avant, raison: 'message en plein travail : effort gardé' }
  return d
}

// commande qui va surtout attendre : boucle while/until avec sleep, sleep ≥ 15 s, ou boucle for dont N × sleep ≥ 30 s
export function attenteLongue(commande: string) {
  const cmd = sansHeredoc(commande) // le texte d'un fichier écrit par heredoc n'est pas une commande
  if (!/\b(sleep|Start-Sleep)\b/i.test(cmd)) return false
  if (/\b(while|until)\b/.test(cmd)) return true
  const durees = [...cmd.matchAll(/\b(?:sleep|Start-Sleep(?:\s+-(?:Seconds|s))?)\s+(\d+(?:\.\d+)?)\b(?!\s*m)/gi)].map(m => Number(m[1]))
  const plus = Math.max(0, ...durees)
  if (plus >= 15) return true
  const n = Number(cmd.match(/seq\s+(?:\d+\s+)?(\d+)|\{\d+\.\.(\d+)\}|-lt\s+(\d+)|-le\s+(\d+)/)?.slice(1).find(Boolean) ?? 0)
  return /\bfor\b/.test(cmd) && n * plus >= 30
}
