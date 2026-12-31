// Mode design (v0.9) : dès que le travail touche à ce que l'utilisateur voit (site, appli, interface), la méthode de design passe devant.
// v0.11, à sa demande : les économies restent en marche ; seul le CSS est lu en entier, le reste de la page passe par un sommaire. Fonctions pures, testées par design.test.ts ; l'état est dans E (etat.ts).

// ce que l'extension ajoute autour du message (fichier ouvert, sélection…) n'est pas ce que l'utilisateur a écrit
export function propre(texte: string): string {
  const brut = texte.startsWith('[Contexte automatique de Hey Claude') && texte.includes('\n>>>\n\n')
    ? texte.slice(texte.lastIndexOf('\n>>>\n\n')+6) : texte
  const t = brut.replace(/^\[Contexte automatique de Hey Claude[^\]]*\]\n[\s\S]*?\n\s*\n/, '').replace(/<(ide_\w+|system-reminder)>[\s\S]*?<\/\1>/g, ' ').trim()
  return t || texte.trim()
}

const M = (x: string) => new RegExp(`(?<![\\p{L}])(?:${x})(?![\\p{L}])`, 'iu')
// ces mots suffisent
const FORT = M('(web ?)?desi[gn]{1,2}s?|maquettes?|nav ?bars?|barre de nav\\p{L}*|hero|landing\\p{L}*|css|tailwind|ui|ux|interfaces?|mise en page|typo(graphie)?s?|polices? d.[ée]criture|div|front ?end|webdesign')
// ceux-là, seulement avec un avis ou une envie sur l'apparence
const LIEU = M('sites?|pages?|ac+[eu]{2}il|navs?|front|header|footer|menus?|boutons?|sections?|cartes?|cards?|formulaires?|applis?|apps?|[ée]crans?|bloc|bandeau|onglets?|popups?|fen[eê]tres?|logos?|ic[oô]nes?')
const AVIS = M([
  'beaux?|belles?|moches?|jolie?s?|laids?|styl\\p{L}*|esth[ée]t\\p{L}*|visuel\\p{L}*|couleurs?|anim\\p{L}*|refontes?|refai\\p{L}*|redesi\\p{L}*',
  'classiques?|banale?s?|moderne\\p{L}*|premium|luxe|[ée]pur[ée]\\p{L}*|centr[ée]\\p{L}*|align[ée]\\p{L}*|travaillée?s?|(?:plus|tr[eè]s|assez|pas|bien|mal|trop|moins|mieux) travaille[er]?s?|soign[ée]\\p{L}*|innovant\\p{L}*',
  'pas ouf|(fait|fais|trop) (.{0,14}[^\\p{L}])?ia|rendu|apparence|look',
].join('|'))
// « change le texte du lien », « corrige la faute dans le menu » : un mot à changer, pas un dessin (tout le CSS de la page était lu pour ça)
const CONTENU = M("(?:chang|remplac|corrig|modifi|renomm|enl[èe]v|supprim|retir)\\p{L}*\\s+(?:\\S+\\s+){0,3}?(?:textes?|mots?|phrases?|orthographe|fautes?|libell[ée]s?|num[ée]ros?|prix|horaires?|adresses?|e-?mails?|liens?)")
const DESSIN = M('desi[gn]{1,2}s?|maquettes?|css|tailwind|ui|ux|mise en page|typo\\p{L}*|polices?|tailles?|plus (?:grand|gros|petit|gras)\\p{L}*')
const TECHNIQUE = M('calcul\\p{L}*|requ[eê]tes?|tests?|test[ée]r?|analyse[rs]?|d[ée]pendances?|imports?|exports?|constantes?|fonctions?|donn[ée]es|erreurs?|total|vaut|renvoie|sql|http|api|json|compil\\p{L}*|types?|valeurs?')
const retouche = (t: string) => CONTENU.test(t) && !AVIS.test(t) && !DESSIN.test(t)
export function demandeDesign(texte: string): boolean {
  // « par exemple un site, il doit refaire la nav… » illustre une idée : ce qui suit l'exemple ne compte pas
  const t = propre(texte).replace(/[’`]/g, "'").replace(/(\S+\s+){3}\S*?\b(par\s+)?(exemple|imaginons|admettons)\b[\s\S]*$/i, m => m.split(/\b(?:par\s+)?(?:exemple|imaginons|admettons)\b/i)[0]!)
  if (/^(?:c[' ]?est quoi|qu[' ]?est.ce que|que (?:signifie|fait)|(?:quelle est la )?d[ée]finition|explique[- ]moi|à quoi sert)\b/i.test(t) && t.length<150 && !/\b(?:cr[ée]e|change|refais|modifie|ajoute|corrige)\b/i.test(t)) return false
  // Un nom de module cité pour une opération technique ne demande pas à
  // lui seul une inspection visuelle. Garder les termes visuels hors du chemin.
  const visuel=TECHNIQUE.test(t) && !AVIS.test(t)
    ? t.replace(/(?:^|[\s("'«\x60])(?:[\p{L}\d_.-]+[\\/])*[\p{L}\d_.-]+\.(?:[cm]?[jt]sx?|py|rs|go|java|json|sql)\b/giu,' ')
    : t
  return !retouche(t) && (FORT.test(visuel) || (LIEU.test(visuel) && AVIS.test(visuel)))
}
// « corrige », « ça passe dessous », « ça marche plus » : une réparation. Toute la méthode de design n'y a rien à faire
const REPARE = M("corrig\\p{L}*|r[ée]par\\p{L}*|bugs?|bugg?u?[ée]e?s?|probl[èe]mes?|(marche|fonctionne|s.affiche|s.ouvre|apparai[tî]t?) (pas|plus)|passe (en )?(sous|dessous|derri[èe]re|dessus)|d[ée]bord\\p{L}*|chevauch\\p{L}*|cass[ée]\\p{L}*|d[ée]cal[ée]\\p{L}*|coup[ée]e?s?|cach[ée]e?s?")
export function reparation(texte: string): boolean {
  const t = propre(texte).replace(/[’`]/g, "'")
  return (REPARE.test(t) || retouche(t)) && !demandeDesign(texte)
}
// une feuille de style modifiée : c'est du design, même si le message ne le disait pas
export const fichierDeStyle = (chemin: string) => /\.(css|scss|sass|less|styl)$/i.test(chemin)

// le mode tient d'un message à l'autre, puis s'éteint après trois demandes qui n'ont plus rien à voir
export const DESIGN_TIENT = 3
export function suiteDesign(reste: number, o: { design: boolean; neutre: boolean }): number {
  if (o.design) return DESIGN_TIENT
  return o.neutre ? reste : Math.max(0, reste - 1)
}

// remarques du coach qui poussent à moins regarder : muettes pendant un design
export const COACH_MUET = new Set(['images', 'navig'])

// ───────── reconnaître le projet nommé dans le message, même par le nom du dossier parent (« mon projet/web ») ─────────
const GENERIQUE = /^(web|site|app|appli|front(end)?|client|www|public|src|studio|outils?|back(end)?|api|jeu|hooks)$/i
export function projetNomme(texte: string, racines: readonly string[]): string {
  const mots = propre(texte).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 2)
  const proche = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)))
  let choix = '', score = 0
  for (const r of racines) {
    const parts = r.split('/').filter(Boolean)
    const base = parts.at(-1) ?? ''
    const nom = GENERIQUE.test(base) ? (parts.at(-2) ?? '') : base
    const cles = nom.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 2 && !GENERIQUE.test(x))
    if (!cles.length || !cles.every(c => mots.some(m => proche(m, c)))) continue
    // deux dossiers du même projet (web, studio) : celui du site l'emporte pour un design
    const s = cles.join('').length + (/^(web|site|app|appli|front(end)?|www)$/i.test(base) ? 0.5 : 0)
    if (s > score) { score = s; choix = r }
  }
  return choix
}

// ───────── la méthode, donnée avec le premier message de design et rendue après chaque compaction ─────────
export const METHODE_DESIGN = 'Design. Observe le rendu réel sur ordinateur et mobile. Repère les styles communs et les composants concernés avec Grep et des lectures ciblées. Préserve les choix validés. Vérifie le résultat après modification, corrige les défauts visibles et signale les limites de vérification.'

// après une compaction, le modèle n'a plus vu une seule image : il doit regarder de nouveau avant de dessiner
export function rappelDesign(vues: readonly string[], page = ''): string {
  return [METHODE_DESIGN, page, vues.length ? 'Captures disponibles si utiles '+vues.slice(0,3).join(', ') : ''].filter(Boolean).join('\n')
}
// ajouté aux consignes du résumé : ce qu'un résumé ordinaire perd et qu'un design ne peut pas perdre
