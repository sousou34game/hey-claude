// Ce qu'econome fait pour les sous-agents : sorties allégées, contrôle de leurs modifications, rapport complété.
// Rien n'est mis en arrière-plan pour eux : un agent rend son rapport à la fin de son tour, il n'attendrait pas la suite.
import { E, VESTIAIRE_PLACES, T, f, projetCourant, slash, type $ } from './etat.ts'
import { litDuCode, peutEcrire } from './reperes.ts'
import { nettoyer, plier } from './sortie.ts'
import { racineDe, toucherAgent, touchesParScript } from './cartes.ts'
import { alertesADire } from './controles.ts'

// sortie d'une commande : bruit retiré, long journal plié (le milieu reste lisible dans un fichier) ; undefined = rien à changer
export async function alleger($: $, commande: string, stdout: string): Promise<string | undefined> {
  if (litDuCode(commande)) return undefined // du code demandé à lire est rendu tel quel
  const net = nettoyer(stdout)
  let sortie = net.texte
  T.nettoyage.gagne += Math.max(0, net.avant - sortie.length)
  if (sortie.length > T.vestiaire.seuil) {
    E.vestiaireN = (E.vestiaireN + 1) % VESTIAIRE_PLACES
    const chemin = f(`vestiaire/${E.conv}-${E.vestiaireN}.log`)
    await $.fs.write(chemin, sortie)
    const plie = plier(sortie, chemin)
    if (plie.length < sortie.length) { T.vestiaire.plies++; T.vestiaire.gagne += sortie.length - plie.length; sortie = plie }
  }
  return sortie === stdout ? undefined : sortie
}
// un agent ne reçoit pas les règles de la session (vu en essai réel) : l'essentiel part avec sa tâche. Un fork, lui, a déjà tout
const AVEC_REPERES = /^(general-purpose|claude|Explore|Plan)$/
export async function reperesAgent($: $, type: string): Promise<string> {
  if (!AVEC_REPERES.test(type)) return ''
  const nom = projetCourant()
  const carte = nom ? f(`cartes/${nom}.md`) : ''
  return [
    'Repères joints par econome (plugin de l\'utilisateur) :',
    carte && (await $.fs.exists(carte)) ? `- Carte du code de ${nom} (fichiers, fonctions, lignes exactes) : ${carte}. Lis-la avant de chercher, puis seulement les passages utiles (offset/limit).` : '',
    '- Mets dans la même étape tous les appels d\'outils indépendants ; ne relis pas un fichier déjà lu.',
    '- Tu n\'es pas seul sur ces fichiers : modifie avec Edit, seulement ceux de ta tâche.',
    '- Les fichiers que tu modifies sont contrôlés tout seuls ; si econome te signale une erreur, corrige-la avant de rendre ton rapport.',
  ].filter(Boolean).join('\n')
}
// un agent vient de se servir d'un outil : ses fichiers sont contrôlés, et c'est à lui que ses erreurs sont dites
export async function suivreAgent($: $, agent: string, outil: string, args: Record<string, unknown>, debut: number): Promise<string[]> {
  const fichier = typeof args.file_path === 'string' ? args.file_path : typeof args.notebook_path === 'string' ? args.notebook_path : ''
  if ((outil === 'Edit' || outil === 'Write' || outil === 'NotebookEdit') && fichier) toucherAgent($, await racineDe($, fichier), [fichier], agent)
  else if ((outil === 'Bash' || outil === 'PowerShell') && args.run_in_background !== true && peutEcrire(String(args.command ?? ''))) {
    await touchesParScript($, String(args.command ?? ''), slash(await $.session.cwd()), debut, agent)
  }
  return alertesADire(agent)
}
