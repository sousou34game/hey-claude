// Ce qu'econome fait pour les sous-agents : sorties allégées, contrôle de leurs modifications, rapport complété.
// Rien n'est mis en arrière-plan pour eux : un agent rend son rapport à la fin de son tour, il n'attendrait pas la suite.
import { E, carteDe, f, projetCourant, slash, type $ } from './etat.ts'
import { peutEcrire } from './reperes.ts'
import { racineDe, toucherAgent, touchesParScript } from './cartes.ts'
import { alertesADire } from './controles.ts'

// un agent ne reçoit pas les règles de la session (vu en essai réel) : l'essentiel part avec sa tâche. Un fork, lui, a déjà tout
const AVEC_REPERES = /^(general-purpose|claude|Explore|Plan)$/
export async function reperesAgent($: $, type: string): Promise<string> {
  if (!AVEC_REPERES.test(type)) return ''
  const nom = projetCourant(), carte = E.projetActif ? carteDe(E.projetActif) : nom ? f(`cartes/${nom}.md`) : ''
  return [
    'Repères joints par econome (plugin de l\'utilisateur) :',
    carte && (await $.fs.exists(carte)) ? `- Carte du code de ${nom} (fichiers, fonctions, lignes exactes) : ${carte}. Lis-la avant de chercher, puis seulement les passages utiles (offset/limit).` : '',
    E.toile && `- Mémoire du projet, par chapitres (ce qui a été changé, problèmes déjà réglés) : ${f(`toile/${E.toile}`)}, un fichier par sujet. Regarde celui de ce que tu touches.`,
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
