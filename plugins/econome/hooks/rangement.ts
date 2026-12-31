// Le rangement : quand la conversation grossit, ses étapes finies deviennent un journal, et leurs sorties vont sur le disque.
// Aucun modèle n'est appelé (10 ms, contre 30 à 60 s de résumé) : Claude Code accepte qu'un plugin lui rende lui-même la suite.
// Appris en essai le 30 déc. 2026 : une ancienne sortie remplacée par « rangé dans … » fait croire au modèle qu'il ne l'a jamais lue,
// et il recommence tout. On retire donc les étapes entières, et le journal dit ce qui a été fait ET trouvé. Fonctions pures.
import type { SessionMessage } from 'claude-code'
import { couper, dit, geste } from './journal.ts'

export const TOILE = '<toile>'
const FAIT = '<deja_fait>'
type Appel = SessionMessage['toolUses'][number]

const avecImage = (r: unknown): boolean => !!r && typeof r === 'object' && ((r as { type?: string }).type === 'image' || (Array.isArray(r) && r.some(x => (x as { type?: string } | null)?.type === 'image')))
// en caractères ; une image compte ~2 500 tokens, une réflexion (dont la taille n'est pas donnée) ~400
export function poids(m: SessionMessage): number {
  let n = m.text.length
  for (const u of m.toolUses) n += JSON.stringify(u.input ?? {}).length + 60
  for (const r of m.toolResults ?? []) n += r.text.length + (avecImage(r.result) ? 9000 : 0) + 40
  return n || 1400
}
const notre = (m: SessionMessage) => m.text.startsWith(TOILE) || m.text.startsWith(FAIT)
const evenement = (m: SessionMessage) => /^\s*(<task-notification|\[SYSTEM NOTIFICATION|<local-command|<command-name)/.test(m.text)
export const estDemande = (m: SessionMessage) => m.role === 'user' && !m.toolResults?.length && !!m.text.trim() && !notre(m) && !evenement(m)

function issue(u: Appel, r: { text: string; isError: boolean } | undefined, garder: (texte: string) => string): string {
  if (!r) return ''
  const t = r.text.replace(/\s+/g, ' ').trim()
  if (r.isError) return ` → ÉCHEC : ${t.slice(-240)}`
  if (!t) return ' → fait'
  if (u.tool === 'Read' && r.text.length > 8000) return ' → extrait archivé dans '+garder(r.text)
  if (u.tool === 'Read') return ` → lu, ${r.text.split('\n').length} lignes`
  if (t.length <= 240) return ` → ${t}`
  const deja = /rangées? dans (\S+\.(?:log|txt))/.exec(r.text)?.[1]
  return ` → ${t.slice(0, 170)}… (sortie entière : ${deja ?? garder(r.text)})`
}
// une ligne par geste, avec ce qu'il a donné
export function raconter(rows: readonly SessionMessage[], garder: (texte: string) => string): string[] {
  const rendus = new Map(rows.flatMap(m => (m.toolResults ?? []).map(r => [r.tool_use_id, r] as const)))
  const out: string[] = []
  for (const m of rows) {
    if (m.role === 'user') {
      if (m.toolResults?.length || !m.text.trim() || notre(m)) continue
      out.push(evenement(m) ? `événement : ${m.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(-300)}` : `L'UTILISATEUR A AJOUTÉ PENDANT CE TRAVAIL, mot pour mot : « ${m.text.trim().slice(0, 4000)} »`)
      continue
    }
    const x = dit(m.text)
    if (x) out.push(x)
    for (const u of m.toolUses) out.push(geste({ name: u.tool, input: u.input }) + issue(u, rendus.get(u.tool_use_id), garder))
  }
  return out
}

export type Consignes = {
  tete: (avant: string) => string        // le premier message : règles, sommaire de la toile, fiches ouvertes (reçoit les échanges d'avant)
  demande: string                        // la demande en cours, pour la reconnaître parmi les messages
  garde: number                          // caractères des dernières étapes gardées entières
  journalMax: number
  precieux?: (u: Appel) => boolean       // sorties à garder entières même anciennes (tout le CSS pendant un design)
  garder: (texte: string) => string      // met une sortie de côté et rend son chemin
}
export function ranger(rows: readonly SessionMessage[], o: Consignes): { messages: SessionMessage[]; etapes: number; gardes: number } {
  const debutDe = o.demande.trim().slice(0, 80)
  let premier = -1
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!estDemande(rows[i]!)) continue
    if (premier < 0) premier = i
    if (debutDe && rows[i]!.text.includes(debutDe)) { premier = i; break }
    if (!debutDe) break
  }
  // les dernières étapes, entières ; toujours au moins une : son résultat n'a peut-être pas encore été lu
  // Un groupe d'appels et ses résultats sont inséparables, même en parallèle.
  // Une étape géante peut elle aussi être archivée. Les messages utilisateur
  // autonomes gardent leur handle (consignes, pièces jointes, corrections).
  const groupes: SessionMessage[][] = []
  for (const m of rows.slice(premier+1)) {
    if (m.role==='user' && !m.toolResults?.length) { groupes.push([m]); continue }
    let g = groupes.at(-1)
    if (!g || g[0]!.role!=='assistant' || (m.role==='assistant' && g.at(-1)!.role==='user')) {
      g=[]; groupes.push(g)
    }
    g.push(m)
  }
  const anciens: SessionMessage[] = [], gardes: SessionMessage[] = []
  let reste = o.garde, reserve = Math.min(6000, o.journalMax)
  for (const g of groupes.reverse()) {
    const m=g[0]!
    if (notre(m)) { anciens.unshift(...g); continue }
    if (m.role==='user' && !m.toolResults?.length && !evenement(m)) { gardes.unshift(...g); continue }
    const ids = new Set(g.flatMap(x=>x.toolUses.map(u=>u.tool_use_id)))
    const resultats = new Set(g.flatMap(x=>(x.toolResults ?? []).map(r=>r.tool_use_id)))
    if (ids.size!==resultats.size || [...ids].some(id=>!resultats.has(id))) throw new Error('appel en cours, rangement natif requis')
    const n=g.reduce((s,x)=>s+poids(x),0)
    if (n<=reste) { gardes.unshift(...g); reste-=n; continue }
    if (n<=reserve && o.precieux && g.some(x=>x.toolUses.some(o.precieux!))) {
      gardes.unshift(...g); reserve-=n; continue
    }
    anciens.unshift(...g)
  }
  const ancien = anciens.filter(m => m.text.startsWith(FAIT)).at(-1)?.text.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2)) ?? []
  const lignes = [...ancien, ...raconter(anciens, o.garder)].filter((x,i,l)=>i===0 || x!==l[i-1])
  const message = (text: string): SessionMessage => ({ role: 'user', text, toolUses: [] })
  const messages = [message(`${TOILE}\n${o.tete(echangesAvant(rows.slice(0, Math.max(0, premier))))}\n</toile>`)]
  if (premier >= 0) messages.push(rows[premier]!)
  if (lignes.length) messages.push(message(FAIT+'\nÉtapes précédentes, vérifie les échecs avant de poursuivre.\n'+couper(lignes, o.journalMax)+'\n</deja_fait>'))
  messages.push(...gardes)
  return { messages, etapes: lignes.length, gardes: gardes.length }
}
// les deux échanges d'avant, avec ses mots et la fin de la réponse
export function echangesAvant(rows: readonly SessionMessage[]): string {
  const out: string[] = []
  let fin = rows.length
  for (let i = rows.length - 1; i >= 0 && out.length < 2; i--) {
    if (!estDemande(rows[i]!)) continue
    const rep = rows.slice(i + 1, fin).filter(m => m.role === 'assistant' && m.text.trim()).at(-1)?.text.trim() ?? ''
    const q = rows[i]!.text.trim()
    out.unshift(`Il a écrit : « ${q.length > 1500 ? `${q.slice(0, 1200)} […] ${q.slice(-280)}` : q} »${rep ? `\nTu as répondu : « ${rep.length > 1800 ? `${rep.slice(0, 900)} […] ${rep.slice(-850)}` : rep} »` : ''}`)
    fin = i
  }
  return out.join('\n\n')
}
