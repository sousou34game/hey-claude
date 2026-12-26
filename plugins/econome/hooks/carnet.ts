// Mise en forme du carnet de chantier. Fonctions pures, testées par carnet.test.ts.
export type MajChantier = { titre: string; fini: boolean; carnet: string }
const SECTIONS = ['Objectif', 'Décisions', 'Fait', 'En cours', 'Reste à faire', 'Pièges']
export const CARNET_MAX = 6000

export function lireReponseChantier(t: string): MajChantier {
  const titre = (/^\W*TITRE\W*:\s*(.+)$/im.exec(t)?.[1] ?? '').replace(/\*+/g, '').trim().slice(0, 140)
  const fini = /^\W*FINI\W*:\s*\W*oui\b/im.test(t)
  const m = /^\W*CARNET\W*:?\s*$/im.exec(t)
  let carnet = (m ? t.slice(m.index + m[0].length) : t.slice(Math.max(0, t.indexOf('## Objectif')))).replace(/\n```\s*$/, '').trim()
  // un carnet amputé ne remplace jamais le précédent : l'objectif et la plupart des sections doivent y être
  const presentes = SECTIONS.filter(s => new RegExp(`^## ${s}\\s*$`, 'm').test(carnet)).length
  if (!carnet.startsWith('## Objectif') || presentes < 5) carnet = ''
  if (carnet.length > CARNET_MAX) carnet = raccourcir(carnet, CARNET_MAX)
  return { titre, fini, carnet }
}
// trop long : on coupe dans « Fait » d'abord (le plus ancien est en tête), jamais dans les décisions ni le reste à faire
export function raccourcir(carnet: string, max: number) {
  const bouts = carnet.split(/\n(?=## )/)
  const i = bouts.findIndex(b => b.startsWith('## Fait'))
  if (i >= 0) {
    const l = bouts[i]!.split('\n')
    while (bouts.join('\n').length > max && l.length > 3) { l.splice(1, 1); bouts[i] = l.join('\n') }
  }
  const t = bouts.join('\n')
  return t.length <= max ? t : t.slice(0, t.lastIndexOf('\n', max))
}
// les notes, du plus ancien au plus récent ; s'il y en a trop, le milieu saute
export function notesPourChantier(notes: readonly string[], max: number) {
  const tout = notes.map(n => `- ${n}`)
  let total = tout.reduce((a, x) => a + x.length + 1, 0)
  if (total <= max) return tout.join('\n')
  const debut = tout.slice(0, 5)
  const fin: string[] = []
  total = debut.reduce((a, x) => a + x.length + 1, 40)
  for (let i = tout.length - 1; i >= 5; i--) {
    if (total + tout[i]!.length + 1 > max) break
    fin.unshift(tout[i]!); total += tout[i]!.length + 1
  }
  return [...debut, `[… ${tout.length - 5 - fin.length} notes sautées]`, ...fin].join('\n')
}
// quelques sections seulement (ce qu'un ouvrier a besoin de savoir)
export function sections(carnet: string, noms: string[], max: number) {
  return carnet.split(/\n(?=## )/).filter(b => noms.some(n => b.startsWith(`## ${n}`)) && b.split('\n').slice(1).join('').replace(/[-\s]/g, '')).join('\n').slice(0, max)
}
// ce qu'une étape du modèle a fait, en une ligne par action
export function resumeEtape(answer: string, outils: readonly { name: string; input?: unknown }[]): string[] {
  const out: string[] = []
  const t = answer.replace(/\s+/g, ' ').trim()
  if (t) out.push(`dit : ${t.length > 700 ? t.slice(0, 450) + ' […] ' + t.slice(-230) : t}`)
  for (const u of outils) {
    const a = (u.input && typeof u.input === 'object' ? u.input : {}) as Record<string, unknown>
    const s = (x: unknown, n: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
    if (u.name === 'Edit' || u.name === 'Write' || u.name === 'NotebookEdit') out.push(`${u.name === 'Write' ? 'écrit' : 'modifie'} ${s(a.file_path ?? a.notebook_path, 200)}`)
    else if (u.name === 'Bash' || u.name === 'PowerShell') out.push(`lance (${s(a.description, 90) || 'commande'}) : ${s(a.command, 170)}`)
    else if (u.name === 'Agent' || u.name === 'Task') out.push(`confie à un agent : ${s(a.description, 120)}`)
    else if (u.name === 'AskUserQuestion') out.push(`pose une question à l'utilisateur : ${s(JSON.stringify(a.questions ?? ''), 300)}`)
    else if (u.name.startsWith('mcp__')) out.push(`utilise ${u.name.slice(5)} : ${s(JSON.stringify(a), 140)}`)
  }
  return out
}
