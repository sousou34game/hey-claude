// Profil « Hey Claude » (v0.12) : dans la barre, une conversation commence presque vide. Les règles, l'atelier et les leçons n'arrivent
// que lorsqu'elle devient un vrai chantier, la toile du bon projet suit toute seule, et ce que la barre montre déjà (attentes, images,
// sonnerie) n'est pas fait deux fois. Tout ce qui est propre à la barre est ici ; ailleurs, seulement des « if (E.hey) ».
import { E } from './etat.ts'

// « continue », « on en était où », « reprends » : la barre repart d'une conversation neuve après 30 min, le fil doit suivre
const REPRISE = /^\s*(?:ok\s+|bon\s+|vas[- ]?y\s+|et\s+|alors\s+|allez\s+)*(?:contin\w*|conit\w*|cont[iu]+n\w*|reprend\w*|la suite|on (?:en )?[ée]tait|on en est o[uù]|o[uù] (?:on )?en (?:est|[ée]tait|es)|tu en es o[uù]|[çc]a en est o[uù]|on reprend\w*|finis|termine)(?![\p{L}])/iu
export function demandeSuite(texte: string): boolean { return texte.trim().length <= 160 && REPRISE.test(texte) }

// un modèle de travail (Opus, Fable) : la barre ne le choisit que pour du code, de la création ou une grosse demande
export function modeleDeTravail(modele: string): boolean { return /opus|fable/i.test(modele) }

// l'index de l'atelier, une ligne courte par script : le détail se lit dans INDEX.md quand il sert
export function indexCourt(index: string): string {
  return index.split('\n').map(l => {
    const m = /^- (?:([\w.-]+)(?: \([^)]*\))?) — (.*)$/.exec(l.trim())
    if (!m) return ''
    const quoi = m[2]!.split(/ — `| ; | : (?=[a-z])/)[0]!.trim()
    return `- ${m[1]} : ${quoi.length > 90 ? quoi.slice(0, 87).replace(/\s+\S*$/, '') + '…' : quoi}`
  }).filter(Boolean).join('\n')
}

export function donnerRegles(): string[] {
  if (!E.hey || !E.travail || E.reglesDonnees) return []
  E.reglesDonnees = true
  if (E.embarque) return ['Cible les lectures utiles, groupe les appels indépendants et vérifie tes changements. Pour les gros fichiers, lis par plages.']
  return ['Lis les lignes utiles avec Grep puis Read par plage. Vérifie les changements et le rendu visuel si concerné. Les sorties abrégées restent accessibles par leur chemin. Mémoire sur demande avec mcp__econome__toile. Atelier local dans '+E.base+'/outils/INDEX.md.']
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

// Paires stables pour Claude Code 2.1.354. Toute variation (nouvelle version,
// autre plugin, consigne locale) conserve le texte reçu, y compris les ajouts.
// Seule la documentation change. Le schéma, les permissions et la disponibilité
// restent déterminés par le moteur. Ne jamais invalider le cache au fil des tours.
const notices = new Map<string,readonly [string,string]>([
  ["Edit",["Performs exact string replacement in a file.\n\n- You must Read the file in this conversation before editing, or the call will fail.\n- `old_string` must match the file exactly, including indentation, and be unique — the edit fails otherwise. Strip the Read line prefix (line number + tab) before matching.\n- `replace_all: true` replaces every occurrence instead.",
    "Exact replacement. Must Read first in this conversation. Match unique old_string including indentation, without Read’s number and tab. replace_all replaces every match."]],
  ["Glob",["Fast file pattern matching. Supports glob patterns like \"**/*.js\" or \"src/**/*.ts\". Returns matching file paths sorted by modification time, oldest first.",
    "Glob paths (**/*.js), oldest modification first."]],
  ["Grep",["Content search built on ripgrep. Prefer this over `grep`/`rg` via Bash — results integrate with the permission UI and file links.\n\n- Rust regex syntax (e.g. \"log.*Error\", \"function\\s+\\w+\"). Ripgrep, not grep — escape literal braces (`interface\\{\\}`).\n- Filter with `glob` (e.g. \"**/*.tsx\") or `type` (e.g. \"js\", \"py\", \"rust\").\n- `output_mode`: \"content\" (matching lines), \"files_with_matches\" (paths only, default), or \"count\".\n- `multiline: true` for patterns that span lines.",
    "Prefer to Bash grep/rg for permissions and file links. Rust regex, escape literal braces. Filter by glob/type. output_mode defaults to files_with_matches, also content/count. Use multiline for cross-line matches."]],
  ["Read",["Reads a file from the local filesystem.\n\n- `file_path` must be an absolute path.\n- By default, returns up to 25,000 tokens a call, however many lines that is. A longer file comes as its first page, or as an error that says how to read it.\n- When you already know which part of the file you need, only read that part. This can be important for larger files.\n- Results are returned using cat -n format, with line numbers starting at 1\n- Reads images (PNG, JPG, …) and presents them visually. Reads PDFs via the `pages` parameter (e.g. \"1-5\", max 20 pages/request; not needed up to 10 pages). Reads Jupyter notebooks (.ipynb) as cells with outputs.\n- Reading a directory, a missing file, or an empty file returns an error or system reminder rather than content.\n- Do NOT re-read a file you just edited to verify — Edit/Write would have errored if the change failed, and the harness tracks file state for you.",
    "Read absolute file_path, only needed ranges. Lines numbered from 1. Limit 25k tokens, then first page or error. Images shown, notebooks include outputs. PDF pages like 1-5, required over 10 pages, max 20 per call. Directory, missing or empty file gives error/reminder. Do NOT reread to verify Edit/Write. Failures are reported and state tracked."]],
  ["Write",["Writes a file to the local filesystem, overwriting if one exists.\n\nWhen to use: creating a new file, or fully replacing one you've already Read. Overwriting an existing file you haven't Read will fail. For partial changes, use Edit instead.",
    "Create or overwrite whole file. Existing file must be Read first. For partial changes use Edit."]],
])
export function noticeCourte(nom:string, description:string) {
  const paire=notices.get(nom)
  return paire && description===paire[0] ? paire[1] : description
}
