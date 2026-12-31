// Ce que Claude a dit et fait, en une ligne par geste : sert au scribe de la toile et au rangement de la conversation. Fonctions pures.
export type Geste = { name: string; input?: unknown }
const s = (x: unknown, n: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const objet = (x: unknown) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>

export function dit(texte: string): string {
  const t = texte.replace(/\s+/g, ' ').trim()
  return t ? `dit : ${t.length > 700 ? `${t.slice(0, 450)} […] ${t.slice(-230)}` : t}` : ''
}
// ce qu'il a compris en chemin et ne dit pas toujours : la vraie cause d'un problème est souvent là
export function pense(texte: string): string {
  const t = texte.replace(/\s+/g, ' ').trim()
  return t.length < 40 ? '' : `pense : ${t.length > 480 ? `${t.slice(0, 300)} […] ${t.slice(-170)}` : t}`
}
export function geste(u: Geste): string {
  const a = objet(u.input)
  switch (u.name) {
    case 'Write': return `écrit ${s(a.file_path, 200)}`
    case 'Edit': case 'NotebookEdit': return `modifie ${s(a.file_path ?? a.notebook_path, 200)}`
    case 'Bash': case 'PowerShell': return `lance (${s(a.description, 90) || 'commande'}) : ${s(a.command, 170)}`
    case 'Agent': case 'Task': return `confie à un agent : ${s(a.description, 120)}`
    case 'AskUserQuestion': return `pose une question à l'utilisateur : ${s(JSON.stringify(a.questions ?? ''), 300)}`
    case 'Read': return `lit ${s(a.file_path, 200)}${typeof a.offset === 'number' ? ` (à partir de la ligne ${a.offset}${typeof a.limit === 'number' ? `, ${a.limit} lignes` : ''})` : ''}`
    case 'Grep': case 'Glob': return `cherche « ${s(a.pattern, 100)} »${a.path ? ` dans ${s(a.path, 140)}` : ''}`
    default: return `utilise ${u.name.replace(/^mcp__/, '')} : ${s(JSON.stringify(a), 140)}`
  }
}
// pour le scribe : les lectures ne disent rien de ce qui a été fait
export function resumeEtape(reponse: string, outils: readonly Geste[], pensee = ''): string[] {
  return [pense(pensee), dit(reponse), ...outils.filter(u => !/^(Read|Grep|Glob|ToolSearch|TodoWrite)$/.test(u.name)).map(geste)].filter(Boolean)
}
// du plus ancien au plus récent ; s'il y en a trop, le milieu saute
export function couper(notes: readonly string[], max: number): string {
  const tout = notes.map(n => `- ${n}`)
  if (tout.reduce((a, x) => a + x.length + 1, 0) <= max) return tout.join('\n')
  const texte = tout.join('\n'), coupe = '\n[…]\n'
  if (max<=coupe.length) return texte.slice(0,Math.max(0,max))
  const debut = Math.floor((max-coupe.length)*0.28)
  return texte.slice(0,debut)+coupe+texte.slice(-(max-coupe.length-debut))
}
