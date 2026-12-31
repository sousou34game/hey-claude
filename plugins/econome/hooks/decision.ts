// Le réglage de chaque demande, sans appel à un modèle : la puissance et le modèle. Fonctions pures, testées par decision.test.ts.
// Mesuré sur ses conversations (31 déc. 2026) : changer de puissance ne fait rien relire (101 fois sur 101), elle suit donc chaque demande.
// Changer de modèle fait presque toujours tout relire : seulement quand la réserve est déjà perdue et la conversation petite.
// Opus 5.6 en medium fait mieux qu'Opus 5.5 à fond (FrontierCode 2.0, chiffres d'Anthropic : 56 contre 47,3 ; 57,6 en xhigh) : pas de retour à 5.5 tout seul,
// et le code s'arrête à high ; xhigh reste pour ce qui se voit.
import { signalEchec, sansHeredoc } from './reperes.ts'
import { propre } from './design.ts'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type Modele = 'opus' | 'sonnet' | 'claude-opus-5-5'
// base : la puissance du travail en cours, reprise par « continue » ; rates : reproches de suite ; voulu : modèle qu'il a nommé
export type Decision = { effort: Effort; raison: string; base?: Effort; rates?: number; simple?: boolean; voulu?: Modele }
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const rang = (x: Effort) => EFFORTS.indexOf(x)
const auMoins = (x: Effort, y: Effort) => (rang(x) < rang(y) ? y : x)

// ce que l'utilisateur écrit vite, avec des fautes : racines larges, accents compris
const mots = (liste: string) => new RegExp(`(?<![\\p{L}\\d_])(?:${liste})(?![\\p{L}\\d_])`, 'iu')

// messages qui ne changent rien au travail en cours
const TRIVIAL = /^\s*(ok+|oki|okay|oui|ouais|merci|mrc|thx|top|parfait|super|nickel|go+|vas[- ]?y|continue|c ?bon|c'?est bon|d'?acc?ord|dac|ça marche|ca marche|yes)\s*[?!.]*\s*$/i
export function trivial(t: string) { return t.length <= 24 && TRIVIAL.test(t) }
export function court(t: string) { return t.trim().length <= 40 && !/\n/.test(t.trim()) }
const MERCI = /^\s*(?:(?:ok+|oui|bon)\s+)?(?:merci|mrc|thx|top|parfait|super|nickel|bravo|salut|bonjour|coucou|hello)(?:\s+(?:merci|beaucoup|claude|bravo|top))*\s*[!.]*\s*$/i

// « go », « continue », « fait donc tout cela » : la suite du même travail, avec le même soin. « ok et rajoute un menu » n'en est pas une.
const ELAN = /^(?:(?:ok\w*|oui|ouais|go+|va[sz]?[- ]?y|c ?bon|cbon|c'?est bon|d'?acc?ord|dac|yes|bon|bah|alors|allez|mtn|maintenant|et|tu peux?|peu[tx]?)[\s,.!]*)+/i
const CONTINUER = mots("contin\\p{L}*|conit\\p{L}*|con[iu]+[et]\\p{L}*|cointu\\p{L}*|la suite|repren[ds]?|finis|termine")
const TOUT_CA = /^(?:(?:fai[st]?|fair?e?|refait|lance|d[ée]marr\p{L}*|applique|go)(?!\p{L}).{0,14}(?<!\p{L})(?:cela|[çc]a|sa|tout|tt)|(?:r[ée]par|am[ée]l|corrig|r[èe]gl|chang|met|fini|optimis|modifi|appliqu|int[ée]gr|ajout)\p{L}*.{0,30}(?<!\p{L})(?:tout|tt)\s+(?:cela|[çc]a|sa))(?!\p{L}).{0,12}$/iu
export function suite(t: string) {
  const reste = t.trim().replace(ELAN, '').trim()
  return !reste || /^(?:ca|ça|sa|tt)[.!]*$/i.test(reste) || (CONTINUER.test(t) && t.length <= 160) || (t.length <= 60 && TOUT_CA.test(reste))
}

const CREER = mots("cr[ée]+\\p{L}*|refai\\p{L}*|refont\\p{L}*|redesign\\p{L}*|d[ée]velopp\\p{L}*|constr\\p{L}*|invent\\p{L}*|impl[ée]ment\\p{L}*|nouv\\p{L}+|am[ée]l[ieo]+r\\p{L}*|optimis\\p{L}*|refactor\\p{L}*|int[ée]gr\\p{L}*|fai[st]?|faire|coder|codez|codons|cod[ée]r\\p{L}*|g[ée]n[ée]r\\p{L}*|transform\\p{L}*|r[ée][ée]cri\\p{L}*|travaill\\p{L}*|retravaill\\p{L}*|propos\\p{L}*|pr[ée]vo\\p{L}*|essay\\p{L}*|r[ée]essay\\p{L}*|id[ée]es?")
const RETOUCHER = mots("ajout\\p{L}*|raj[ou]+t\\p{L}*|corrig\\p{L}*|r[ée]par\\p{L}*|modifi\\p{L}*|met[st]?|mettre|remet\\p{L}*|chang\\p{L}*|enl[eè]v\\p{L}*|vire\\p{L}*|retir\\p{L}*|supprim\\p{L}*|d[ée]cal\\p{L}*|agrandi\\p{L}*|r[ée]dui\\p{L}*|diminu\\p{L}*|augment\\p{L}*|rempla\\p{L}*|activ\\p{L}*|d[ée]sactiv\\p{L}*|r[èe]gl\\p{L}*|d[ée]plac\\p{L}*|centr\\p{L}*|renomm\\p{L}*|annul\\p{L}*|il fau[tdx]")
const VISUEL = mots("design|visuel\\p{L}*|beau|belle|moche\\p{L}*|joli\\p{L}*|esth[ée]ti\\p{L}*|styl\\p{L}*|couleur\\p{L}*|anim\\p{L}*|3d|2d|mod[eè]l\\p{L}*|textur\\p{L}*|rendu\\p{L}*|vid(?:[ée]o|oe|feo)\\p{L}*|montage\\p{L}*|logo\\p{L}*|image\\p{L}*|mini\\p{L}*atur\\p{L}*|ic[oô]ne\\p{L}*|interface|ui|ux|[ée]cran\\p{L}*|menu\\p{L}*|page\\p{L}*|nav ?bar\\p{L}*|site|map\\p{L}*|perso|persos|personnag\\p{L}*|d[ée]cor\\p{L}*|sprite\\p{L}*|effet\\p{L}*|cam[ée]ra|lumi[eè]r\\p{L}*|blender|univers|sc[eè]n\\p{L}*|immers\\p{L}*|r[ée]alis\\p{L}*|affiche|maquette|clip")
// à réfléchir avant de faire
const FOND = mots("archi\\p{L}*|strat[ée]g\\p{L}*|m[ée]canism\\p{L}*|[ée]quilibr\\p{L}*|performan\\p{L}*|optimis\\p{L}*|s[ée]curit\\p{L}*|analys\\p{L}*|r[ée]analys\\p{L}*|r[ée]?[fl]+[ée]*ch\\p{L}*|business|busness|mon[ée]t\\p{L}*|concept\\p{L}*|refonte|restructur\\p{L}*|structur\\p{L}*|pourquoi|pk|compar\\p{L}*|expliqu\\p{L}*")
const PROJET = mots("syst[eè]m\\p{L}*|sysmt\\p{L}*|plugins?|jeu|jeux|multijoueur|serveur\\p{L}*|app|appli|application|mod|bot|extension|logiciel|fonction\\p{L}*|notif\\p{L}*|base de donn[ée]es|complet\\p{L}*")
const BLOQUE = mots("bug\\p{L}*|plant\\p{L}*|crash\\p{L}*|erreur\\p{L}*|bloqu\\p{L}*|lag\\p{L}*|latence|rame|saccad\\p{L}*|cass[ée]\\p{L}*|probl[eè]m\\p{L}*|marche (?:pas|plus)|peu[tx]? (?:pas|plus)")

// ───────── ce qu'il demande lui-même : « en ultra », « opus high », « en sonnet » ─────────
const NIVEAUX: [Effort, string][] = [['low', 'low'], ['medium', 'm[ée]di[ua]m'], ['high', 'hi(?:gh|gt|ght|hg)'], ['xhigh', 'x-?hi(?:gh|gt|ght)'], ['max', 'ultra|ultrathink']]
const AUTRE_IA = /(?:astra|chat ?g[pt]+|g[pt]{2}|gemini|codex|grok|midjourney)[^.!?\n]{0,30}$/i
// « c'est de passer à Opus 5.5 », ou les deux versions citées : il en parle, il ne le demande pas
const EN_PARLE = /(?<![\p{L}])d(?:e\s+|['’]\s*)(?:re)?(?:passer|mettre|prendre|utiliser)(?![\p{L}])/iu
export function voulu(t: string): { effort?: Effort; modele?: Modele } {
  const niveaux = NIVEAUX.flatMap(([e, l]) => [...t.matchAll(new RegExp(mots(l).source, 'giu'))].filter(m => !AUTRE_IA.test(t.slice(0, m.index))).map(m => ({ e, i: m.index, l: m[0].length })))
  const modeles = [...new Set([...t.matchAll(/(?<![\p{L}])(opus|sonnet)(?![\p{L}])/giu)].map(m => m[1]!.toLowerCase() as Modele))]
  // plusieurs niveaux ou les deux modèles cités : il en parle, il ne les demande pas
  if (new Set(niveaux.map(n => n.e)).size > 1 || modeles.length > 1) return {}
  const n = niveaux[0], devant = n ? t.slice(Math.max(0, n.i - 22), n.i) : ''
  const effort = n && (/(?:^|\s)(?:en|mode|effort|puissance|(?:opus|sonnet)(?:\s*[\d.]+)?(?:\s+en)?)\s*$/i.test(devant) || /ultrathink/i.test(t) || t.trim().length <= 14) ? n.e : undefined
  const compare = EN_PARLE.test(t) || (/5[.,]5/.test(t) && /5[.,]6/.test(t))
  const nomme = modeles[0] && !compare && new RegExp(`(?:en|avec|sur|utilis\\p{L}*|utlis\\p{L}*|pren\\p{L}*|passe\\p{L}*|met[st]?)\\s+(?:toi\\s+)?(?:en\\s+|sur\\s+|[àa]\\s+)?${modeles[0]}`, 'iu').test(t) ? modeles[0] : undefined
  const modele: Modele | undefined = nomme === 'opus' && /opus\s*5[.,]5(?!\d)/i.test(t) ? 'claude-opus-5-5' : nomme
  return { ...(effort ? { effort } : {}), ...(modele ? { modele } : {}) }
}
const A_FOND = /(?<![\p{L}])(?:r[ée]?[fl]+[ée]*chi[st]?|travaille|donne[- ]toi|mets?[- ]toi|vas[- ]?y)\s+(?:bien|fort|plus|vraiment|mieux|[aà] fond)(?![\p{L}])/iu

export function effortDe(texte: string, o: { images?: boolean } = {}): { effort: Effort; raison: string } {
  const t = texte.trim(), n = t.length
  const creer = CREER.test(t), retouche = RETOUCHER.test(t), visuel = VISUEL.test(t) || !!o.images, fond = FOND.test(t), projet = PROJET.test(t), bloque = BLOQUE.test(t)
  const longue = n > 320 || t.split('\n').filter(l => l.trim()).length > 5
  if (creer && visuel && n > 40) return { effort: 'xhigh', raison: 'création visible' }
  if (creer && fond && (projet || n > 90)) return { effort: 'high', raison: 'conception' }
  if (longue) return visuel ? { effort: 'xhigh', raison: 'grosse demande' } : { effort: 'high', raison: creer ? 'gros travail de code' : 'longue demande' }
  if (fond || bloque) return { effort: 'high', raison: bloque ? 'bug à comprendre' : 'à réfléchir' }
  if (visuel && (creer || retouche)) return { effort: 'high', raison: 'retouche visible' }
  if ((creer || retouche) && (projet || n > 110)) return { effort: 'high', raison: 'nouvelle fonction' }
  return { effort: 'medium', raison: creer || retouche ? 'travail ciblé' : 'question ou petite action' }
}

// décision pour une demande. design : xhigh dès qu'on touche à quelque chose, high pour une question ; enCours : un message envoyé en plein travail ne baisse rien
export function decider(brut: string, avant: Decision | undefined, o: { images?: boolean; design?: boolean; enCours?: boolean } = {}): Decision {
  const texte = propre(brut), garde = avant?.base ?? avant?.effort, veut = voulu(texte)
  const petit = court(texte) && !CREER.test(texte) && !RETOUCHER.test(texte) && !o.images
  let d: Decision
  if (/^[\d ()+*/.,=?%-]+$/.test(texte) && /\d/.test(texte)) d = { effort: 'low', raison: 'calcul simple', base: garde }
  else if (MERCI.test(texte)) d = { effort: 'low', raison: 'remerciement', base: garde }
  else if (suite(texte)) d = { effort: auMoins(garde ?? 'high', 'high'), raison: 'suite du travail : même puissance' }
  else if (petit && garde && !/\?/.test(texte)) d = { effort: auMoins(garde, 'medium'), raison: 'message court : même puissance' }
  else {
    d = effortDe(texte, o)
    // une petite question au milieu d'un gros travail : « continue » retrouvera la puissance de ce travail
    if (garde && rang(d.effort) < rang('high') && rang(garde) > rang(d.effort)) d.base = garde
  }
  // simple : une question ou un mot, jamais un travail sur ses fichiers (Opus les garde tous)
  d.simple = rang(d.effort) <= rang('medium') && !o.images && !o.design && texte.length <= 200 && !CREER.test(texte) && !RETOUCHER.test(texte)
  if (o.design && !MERCI.test(texte)) d.effort = auMoins(d.effort, CREER.test(texte) || RETOUCHER.test(texte) ? 'xhigh' : 'high')
  // un reproche : au moins high ; deux de suite, un cran de plus ; sur du visuel, le maximum dès le premier
  if (!trivial(texte) && signalEchec(texte)) {
    d.rates = (avant?.rates ?? 0) + 1; d.simple = false
    const cran = o.design ? 'max' : d.rates < 2 ? auMoins(d.effort, 'high') : EFFORTS[Math.min(rang('xhigh'), rang(auMoins(d.effort, 'high')) + 1)]!
    if (cran !== d.effort) { d.base ??= d.effort; d.effort = cran; d.raison = o.design ? 'reproche sur le rendu : le maximum' : d.rates < 2 ? 'reproche' : 'reproches de suite : un cran de plus' }
  } else if (trivial(texte) && avant?.rates) d.rates = avant.rates
  if (A_FOND.test(texte) && rang(d.effort) < rang('xhigh')) { d.base ??= d.effort; d.effort = 'xhigh'; d.raison = 'il demande de bien réfléchir' }
  if (veut.effort) { d.base ??= d.effort; d.effort = veut.effort; d.raison = `il demande ${veut.effort === 'max' ? 'ultra' : veut.effort}` }
  const garder = veut.modele ?? avant?.voulu // « passe en sonnet » tient jusqu'à ce qu'il en nomme un autre
  if (garder) d.voulu = garder
  if (o.enCours && avant && !veut.effort && rang(avant.effort) > rang(d.effort)) d = { ...avant, ...(garder ? { voulu: garder } : {}), raison: 'message en plein travail : même puissance' }
  return d
}

// Le modèle de la demande ; undefined : celui de la session. Changer fait tout réécrire, et environ 40 000 jetons écrits valent 1 % de sa tranche de 5 h :
// Sonnet ne prend donc une demande simple que si la réserve est déjà perdue et la conversation petite, puis garde les demandes simples suivantes.
export const PETITE = 60000
export function modelePour(d: Decision, o: { grand: boolean; froid: boolean; ctx: number; avant?: Modele; enCours?: boolean }): Modele | undefined {
  if (d.voulu) return d.voulu === 'claude-opus-5-5' && o.ctx > 150000 ? undefined : d.voulu // l'ancien Opus s'arrête à 200 000 jetons
  if (o.enCours) return d.simple ? o.avant : undefined // un vrai travail ajouté en route repasse sur Opus
  return o.grand && d.simple && (o.avant === 'sonnet' || (o.froid && o.ctx < PETITE)) ? 'sonnet' : undefined
}

// Le réglage qu'il vient de nommer, dit à Claude : sinon il répond qu'il ne peut pas changer de modèle (vu le 31 déc. 2026).
const NOMS: Record<Modele, string> = { opus: 'le dernier Opus', sonnet: 'Sonnet', 'claude-opus-5-5': 'Opus 5.5' }
export function annonceReglage(v: { effort?: Effort; modele?: Modele }, modele: Modele | undefined): string {
  const faits: string[] = []
  if (v.modele) faits.push(modele === v.modele ? `cette réponse est produite par ${NOMS[v.modele]}, les suivantes aussi` : `cette conversation est trop longue pour ${NOMS[v.modele]}, elle reste sur le dernier Opus`)
  if (v.effort) faits.push(`puissance ${v.effort === 'max' ? 'ultra' : v.effort} pour cette demande`)
  return faits.length ? `econome (le plugin de l'utilisateur, qui choisit le modèle et la puissance de chaque demande) : il vient de nommer un réglage, il est appliqué : ${faits.join(' ; ')}. Le nom de modèle écrit dans ton environnement date du début de la conversation, il n'est pas remis à jour. Dis-lui simplement que c'est fait ; il n'a aucune commande à taper.` : ''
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
