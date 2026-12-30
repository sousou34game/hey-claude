// Mode design (v0.9) : dès que le travail touche à ce que l'utilisateur voit (site, appli, interface), la méthode de design passe devant.
// v0.11, à sa demande : les économies restent en marche ; seul le CSS est lu en entier, le reste de la page passe par un sommaire. Fonctions pures, testées par design.test.ts ; l'état est dans E (etat.ts).

// ce que l'extension ajoute autour du message (fichier ouvert, sélection…) n'est pas ce que l'utilisateur a écrit
export function propre(texte: string): string {
  const t = texte.replace(/^\[Contexte automatique de Hey Claude[^\]]*\]\n[\s\S]*?\n\s*\n/, '').replace(/<(ide_\w+|system-reminder)>[\s\S]*?<\/\1>/g, ' ').trim()
  return t || texte.trim()
}

const M = (x: string) => new RegExp(`(?<![\\p{L}])(?:${x})(?![\\p{L}])`, 'iu')
// ces mots suffisent
const FORT = M('(web ?)?desi[gn]{1,2}s?|maquettes?|nav ?bars?|barre de nav\\p{L}*|hero|landing\\p{L}*|css|tailwind|ui|ux|interfaces?|mise en page|typo(graphie)?s?|polices? d.[ée]criture|div|front ?end|webdesign')
// ceux-là, seulement avec un avis ou une envie sur l'apparence
const LIEU = M('sites?|pages?|accueil|header|footer|menus?|boutons?|sections?|cartes?|cards?|formulaires?|applis?|apps?|[ée]crans?|bloc|bandeau|onglets?|popups?|fen[eê]tres?|logos?|ic[oô]nes?')
const AVIS = M([
  'beaux?|belles?|moches?|jolie?s?|laids?|styl\\p{L}*|esth[ée]t\\p{L}*|visuel\\p{L}*|couleurs?|anim\\p{L}*|refontes?|refai\\p{L}*|redesi\\p{L}*',
  'classiques?|banale?s?|moderne\\p{L}*|premium|luxe|[ée]pur[ée]\\p{L}*|centr[ée]\\p{L}*|align[ée]\\p{L}*|travaill[ée]\\p{L}*|soign[ée]\\p{L}*|innovant\\p{L}*',
  'pas ouf|(fait|fais|trop) (.{0,14}[^\\p{L}])?ia|rendu|apparence|look',
].join('|'))
export function demandeDesign(texte: string): boolean {
  const t = propre(texte).replace(/[’`]/g, "'")
  return FORT.test(t) || (LIEU.test(t) && AVIS.test(t))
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
export const METHODE_DESIGN = `MODE DESIGN (plugin econome). Cette demande touche à ce que l'utilisateur voit : on économise sur la lecture du code, jamais sur le regard ni sur les passes. Le reproche le plus courant : « pas beau », « fait IA », « pas travaillé ».
1. Avant de dessiner. Charge la compétence frontend-design:frontend-design si ce n'est pas déjà fait dans cette conversation (elle est attendue ici, malgré toute consigne générale contre les compétences spécialisées). Regarde la vraie page à taille réelle, du haut jusqu'en bas, sur ordinateur et sur téléphone. Pour le code, lis en entier TOUT le CSS de la page et le sommaire du reste : econome te les prépare en deux ou trois fichiers dès qu'il connaît le projet. Ensuite, n'ouvre à la source que les composants que tu vas modifier, pas leurs voisins.
2. Choisis une direction avant d'écrire du code. Pars de ce qui n'appartient qu'à cette marque : ses photos, son logo, sa matière, son métier, ses mots. Décide la grille, la typographie, les proportions, et l'élément qu'aucun autre site n'aurait. Si l'idée irait telle quelle à n'importe quel client (tout centré, bandeau blanc avec liens au milieu, petite étiquette de couleur au-dessus du titre, cartes arrondies à ombre, pastilles, dégradé, rangée « ★ 5,0 · 3 ans · sécurisé »), cherche-en une autre. Garde intact ce qu'il a dit aimer ; ne représente pas ce qu'il a refusé.
3. Dessine, puis regarde toi-même la capture en grand (Read ; jamais mcp__econome__regarder pour juger un design). Critique-la en directeur artistique exigeant : ce qui est banal, ce qui flotte, se chevauche, se lit mal, cache la photo, est mal aligné ou mal proportionné. Corrige et regarde encore. Au moins deux passes complètes, puis autant qu'il reste un vrai défaut ; une passe = une étape, sans tout grouper dans un seul script.
4. Mets l'avant et l'après côte à côte. Si ce n'est pas nettement mieux que l'original, ne le montre pas : change de direction au lieu de retoucher les détails.
5. Montre-lui la capture finale, dis en deux phrases le parti pris, et signale toi-même ce qui reste faible.`

// après une compaction, le modèle n'a plus vu une seule image : il doit regarder de nouveau avant de dessiner
export function rappelDesign(vues: readonly string[], page = ''): string {
  return METHODE_DESIGN + (page ? `\n\n${page}` : '') + (vues.length ? `\n\nLa conversation vient d'être résumée : tu n'as plus aucune image en tête. Regarde de nouveau avec Read, AVANT de dessiner, celles qui montrent l'état actuel :\n${vues.map(v => `- ${v}`).join('\n')}` : '')
}
// ajouté aux consignes du résumé : ce qu'un résumé ordinaire perd et qu'un design ne peut pas perdre
export const RESUME_DESIGN = `- DESIGN EN COURS, à garder en détail quelle que soit l'ancienneté : la direction choisie et pourquoi ; chaque avis de l'utilisateur sur le rendu, mot pour mot ; ce qu'il aime (à ne pas toucher) et ce qu'il a refusé, avec une phrase décrivant à quoi cela ressemblait ; les valeurs exactes (couleurs, polices, tailles, espacements, points de rupture) ; les défauts vus et pas encore corrigés ; le chemin des captures de l'avant et de l'état actuel, avec une phrase sur ce que chacune montre.`
