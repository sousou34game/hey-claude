// Profil « Hey Claude » (v0.12) : dans la barre, une conversation commence presque vide. Les règles, l'atelier et les leçons n'arrivent
// que lorsqu'elle devient un vrai chantier, le carnet du bon projet suit tout seul, et ce que la barre montre déjà (attentes, images,
// sonnerie) n'est pas fait deux fois. Tout ce qui est propre à la barre est ici ; ailleurs, seulement des « if (E.hey) ».
import { E, f, maintenant, type $ } from './etat.ts'
import { lire, noter } from './base.ts'

// « continue », « on en était où », « reprends » : la barre repart d'une conversation neuve après 30 min, le fil doit suivre
const REPRISE = /^\s*(?:ok\s+|bon\s+|vas[- ]?y\s+|et\s+|alors\s+|allez\s+)*(?:contin\w*|cont[iu]+n\w*|reprend\w*|la suite|on (?:en )?[ée]tait|on en est o[uù]|o[uù] (?:on )?en (?:est|[ée]tait|es)|tu en es o[uù]|[çc]a en est o[uù]|on reprend\w*|finis|termine)(?![\p{L}])/iu
export function demandeSuite(texte: string): boolean { return texte.trim().length <= 160 && REPRISE.test(texte) }

// un modèle de travail (Opus, Fable) : la barre ne le choisit que pour du code, de la création ou une grosse demande
export function modeleDeTravail(modele: string): boolean { return /opus|fable/i.test(modele) }

// l'index de l'atelier, une ligne courte par script : le détail se lit dans INDEX.md quand il sert
export function indexCourt(index: string): string {
  return index.split('\n').map(l => {
    const m = /^- (?:([\w.-]+)(?: \([^)]*\))?) — (.*)$/.exec(l.trim())
    if (!m) return ''
    const quoi = m[2]!.split(/ — `| ; | : (?=[a-z])/)[0]!.trim()
    return `- ${m[1]} : ${quoi.length > 110 ? quoi.slice(0, 107).replace(/\s+\S*$/, '') + '…' : quoi}`
  }).filter(Boolean).join('\n')
}

export function reglesHey(o: { cartes: string; atelier: string; index: string; lecons: string }): string {
  return `<econome>
Règles de travail pour ce chantier (plugin econome). La qualité passe toujours en premier ; ceci n'enlève que le gaspillage.
- Projet connu : ${o.cartes}/<dossier-du-projet>.md donne ses fichiers, fonctions et sections avec leurs numéros de ligne. Lis-la avant d'explorer, puis seulement les passages utiles. Ne relis pas un fichier déjà lu qui n'a pas changé ; borne les sorties longues (head, cut, grep précis).
- Chaque étape relit toute la conversation : envoie ensemble tout ce qui est indépendant, et groupe le mécanique dans une seule commande. Modifie un fichier existant avec Edit, pas Write.
- Ce qui se voit (site, appli, image, 3D) : aucune économie sur le regard ni sur les passes. Charge frontend-design:frontend-design avant de dessiner une interface, regarde le vrai résultat en grand, critique, corrige, recommence.
- Contrôles automatiques après chaque modification (js, ts, json, py, html, luau) : seules les erreurs nouvelles te sont dites. Lance quand même les tests complets avant de livrer.
- Carnet de chantier (objectif, décisions, fait, reste à faire, pièges) tenu tout seul par projet, rendu après un résumé et dans la conversation suivante. Le disque et l'utilisateur font foi.
- Outils d'econome, à charger avec ToolSearch (select:<nom>) quand ils servent : mcp__econome__souvenir (ce qui a été fait ou décidé dans d'anciennes conversations), mcp__econome__rappel (détail exact de cette conversation perdu dans un résumé), mcp__econome__lire_et_repondre (question sur de gros fichiers sans les charger), mcp__econome__rechercher (recherche web faite à côté).
- Sous-agents seulement s'il les demande.
- Atelier de scripts prêts, dans ${o.atelier} (mode d'emploi de chacun : INDEX.md, une ligne à lire avec grep). Réutilise-les ; un script qui resservira va là, avec sa ligne dans INDEX.md :
${indexCourt(o.index)}${o.lecons ? `\nLeçons apprises avec l'utilisateur, à appliquer :\n${o.lecons}` : ''}
</econome>`
}
export function donnerRegles(): string[] {
  if (!E.hey || !E.travail || E.reglesDonnees) return []
  E.reglesDonnees = true
  return [reglesHey({ cartes: `${E.base}/cartes`, atelier: `${E.base}/outils`, index: E.outils, lecons: E.lecons })]
}

// le dernier chantier, quelle que soit la conversation (moins de trois jours)
export async function dernierChantier($: $): Promise<string[]> {
  try {
    const l = (await $.fs.list(f('chantiers'))).filter(x => x.kind === 'file' && x.name.endsWith('.md') && !x.name.startsWith(E.conv) && Date.now() - x.mtimeMs < 3 * 24 * 3600000).sort((a, b) => b.mtimeMs - a.mtimeMs)
    const x = l[0]
    if (!x) return []
    const texte = (await lire($, f(`chantiers/${x.name}`))).trim()
    if (!texte) return []
    const m = /^(\d{4}-\d{2}-\d{2}-[0-9a-f]{8})-(.*)\.md$/.exec(x.name)
    if (m) E.projetsVus.add(m[2]!.toLowerCase())
    void noter($, `HEY suite : carnet de ${x.name}`)
    return [`econome : il reprend un travail commencé dans une conversation précédente. Voici le dernier carnet de chantier (il est ${maintenant()}). Si sa demande parle clairement d'autre chose, ignore-le.${m ? ` Échanges d'alors, mot pour mot : ${f(`memoire/${m[1]}-archive.md`)} (cherche dedans avec grep, ne le lis pas en entier).` : ''}\n${texte}`]
  } catch { return [] }
}

// PowerShell : 9 300 caractères de mode d'emploi relus à chaque étape, dont l'essentiel tient en dix lignes
export const POWERSHELL_COURT = `Exécute une commande Windows PowerShell 5.1 (réglages Windows, processus, registre, services, WMI). Pour le reste, préfère Bash ; pour lire, chercher ou modifier des fichiers, préfère Read, Grep, Glob, Edit, Write.
- Le dossier courant suit d'un appel à l'autre (session principale) ; variables et fonctions, non.
- 5.1 : pas de && ni || (écris A; if ($?) { B }), pas de ?: ni ??, pas de ConvertFrom-Json -AsHashtable.
- Pas de 2>&1 sur un programme natif : cela fausse $? ; stderr est déjà capturé.
- Set-Content et Add-Content écrivent en ANSI : ajoute -Encoding utf8.
- Chemins avec espaces entre guillemets ; programme : & "C:\\Program Files\\App\\app.exe" arg. Registre : HKCU:\\, HKLM:\\. Variables : $env:NOM.
- Texte sur plusieurs lignes : @'…'@, avec '@ en début de ligne. Arguments mal compris par PowerShell : --%.
- Aucune saisie possible : jamais Read-Host, Get-Credential, Out-GridView, pause, git -i. Suppression ou arrêt voulus : -Confirm:$false, et -Force si besoin.
- -ErrorAction SilentlyContinue rend quand même un code 1 : pour ignorer un échec, try { … -ErrorAction Stop } catch {}.
- Regarde avant de supprimer ou d'écraser ; git : jamais --no-verify, jamais de commande destructrice sans nécessité.
- timeout en ms (120000 par défaut, 600000 au plus). Long : run_in_background, tu seras prévenu à la fin ; pas de boucle avec Start-Sleep.
- Commandes indépendantes : plusieurs appels dans la même étape.`
