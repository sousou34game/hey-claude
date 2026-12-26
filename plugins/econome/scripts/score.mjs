// score.mjs — le tableau de score d'econome : temps par demande, attente, corrections, par version du plugin.
// Tout vient des transcripts de Claude Code : même mesure pour toutes les versions, y compris celles d'avant le score.
//   node score.mjs maj <dossier projects> <dossier econome> [jours]   relit les transcripts changés → scores.jsonl
//   node score.mjs rapport <dossier econome> [jours]                  tableau par version
//   node score.mjs brut <dossier econome>                             une ligne par demande
// Dernière ligne de sortie = JSON (lu par le plugin).
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const FORMAT = 3
let signalEchec = t => /\b(marche pas|toujours pas|pas bon|pas ça|t'?as pas|tu n'as pas|encore (le|la|un) (bug|probl))/i.test(t)
try { ({ signalEchec } = await import(new URL('../hooks/reperes.ts', import.meta.url).href)) } catch { /* vieux node : motif simple */ }

const [action, a, b, c] = process.argv.slice(2)
const lireJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return d } }
const lignes = p => { try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean) } catch { return [] } }
const norm = t => t.replace(/\s+/g, ' ').trim().toLowerCase()
const texteDe = x => typeof x === 'string' ? x : Array.isArray(x) ? x.filter(y => y.type === 'text').map(y => y.text).join('\n') : ''

// le journal dit quelle version tournait et si une leçon a été tirée, message par message
function journal(base) {
  const versions = [], lecons = []
  let dernier = {}
  for (const l of lignes(`${base}/journal.log`)) {
    const m = /^(\S+?)(?:Z)? v(\S+) (\S+) (.*)$/.exec(l)
    if (!m) continue
    const t = Date.parse(m[1] + 'Z'), conv = m[3], g = /« ([\s\S]*?) »/.exec(m[4])
    if (/^(RAPIDE|DECISION|sonnet\/|opus\/)/.test(m[4]) && g) { dernier[conv] = norm(g[1]); versions.push({ t, v: m[2], d: norm(g[1]) }) }
    else if (m[4].startsWith('LECON ') && dernier[conv]) lecons.push({ t, d: dernier[conv] })
  }
  return { versions, lecons }
}
const colle = (liste, t, texte) => liste.find(x => Math.abs(x.t - t) < 120000 && x.d.length > 0 && texte.startsWith(x.d.slice(0, 38)))

async function lireTranscript(p, vus, J) {
  const out = []
  let d = null, prev = 0
  const ouverts = new Map(), etapes = new Map()
  const clore = suivant => {
    if (!d) return
    const e = [...etapes.values()]
    d.etapes = e.length; d.seules = e.filter(x => x.n === 1).length; d.multi = e.filter(x => x.n > 1).length
    d.outils = e.reduce((q, x) => q + x.n, 0)
    d.sortie = e.reduce((q, x) => q + x.o, 0); d.lu = e.reduce((q, x) => q + x.r, 0)
    d.modele = Math.round(d.modele); d.attente = Math.round(d.attente); d.question = Math.round(d.question)
    if (suivant !== undefined) d.corrige = suivant.trim().length > 2 && signalEchec(suivant)
    if (d.etapes) out.push(d)
    d = null
  }
  const rl = readline.createInterface({ input: fs.createReadStream(p, 'utf8'), crlfDelay: Infinity })
  for await (const l of rl) {
    if (!l.startsWith('{') || (!l.includes('"type":"user"') && !l.includes('"type":"assistant"') && !l.includes('compact_boundary'))) continue
    let o; try { o = JSON.parse(l) } catch { continue }
    if (o.isSidechain) continue
    const t = Date.parse(o.timestamp ?? '')
    if (!t) continue
    if (o.subtype === 'compact_boundary') { if (d) d.compactions++; continue }
    const cont = o.message?.content
    if (o.type === 'user' && o.origin?.kind === 'human' && !o.isMeta && !Array.isArray(cont)?.find?.(x => x.type === 'tool_result')) {
      const texte = texteDe(cont).replace(/<(system-reminder|ide_\w+|local-command-\w+|command-\w+)>[\s\S]*?<\/\1>/g, '').trim()
      const cmd = /<command-name>/.test(texteDe(cont))
      if (cmd && !texte) continue
      const n = norm(texte)
      // un message glissé pendant le travail ne coupe pas la demande : il en fait partie, mais peut signaler un raté
      if (d) clore(texte)
      ouverts.clear(); etapes.clear(); prev = t
      if (vus.has(o.uuid)) { d = null; continue }
      vus.add(o.uuid)
      const v = colle(J.versions, t, n)
      const lec = colle(J.lecons, t, n)
      if (lec && out.length) out[out.length - 1].lecon = true
      d = { id: o.uuid, t, s: path.basename(p, '.jsonl').slice(0, 8), v: v?.v ?? '', texte: texte.replace(/\s+/g, ' ').slice(0, 90), modele: 0, attente: 0, question: 0, compactions: 0, lecon: false, corrige: null, projet: path.basename(o.cwd ?? '') }
      continue
    }
    if (!d) { prev = t; continue }
    const ecart = Math.max(0, (t - prev) / 1000)
    const premier = ouverts.size ? [...ouverts.values()] : null
    if (premier) { if (ecart < 7200) { if (premier.includes('AskUserQuestion')) d.question += ecart; else d.attente += ecart } }
    else if (o.type === 'assistant' && ecart < 900) d.modele += ecart
    prev = t
    if (o.type === 'assistant') {
      const id = o.message.id ?? o.uuid, u = o.message.usage ?? {}
      const e = etapes.get(id) ?? { n: 0, o: 0, r: 0 }
      e.o = Math.max(e.o, u.output_tokens ?? 0); e.r = Math.max(e.r, u.cache_read_input_tokens ?? 0)
      for (const x of Array.isArray(cont) ? cont : []) if (x.type === 'tool_use') { e.n++; ouverts.set(x.id, x.name) }
      etapes.set(id, e)
    } else if (Array.isArray(cont)) for (const x of cont) if (x.type === 'tool_result') ouverts.delete(x.tool_use_id)
  }
  clore()
  return out
}

const mediane = l => { const s = [...l].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0 }
const somme = (l, f) => l.reduce((q, x) => q + (f(x) || 0), 0)
function groupe(l) {
  const et = somme(l, x => x.etapes), vrai = l.filter(x => x.outils > 0), juges = l.filter(x => x.corrige !== null)
  return {
    demandes: l.length, travail: vrai.length,
    minutes: +(mediane(vrai.map(x => x.modele + x.attente)) / 60).toFixed(1),
    minutesMoy: +(somme(vrai, x => x.modele + x.attente) / 60 / (vrai.length || 1)).toFixed(1),
    parEtape: +(somme(l, x => x.modele + x.attente) / (et || 1)).toFixed(1),
    attente: Math.round(100 * somme(l, x => x.attente) / (somme(l, x => x.modele + x.attente) || 1)),
    seules: Math.round(100 * somme(l, x => x.seules) / (somme(l, x => x.seules + x.multi) || 1)),
    corriges: Math.round(100 * juges.filter(x => x.corrige).length / (juges.length || 1)),
    lecons: Math.round(100 * juges.filter(x => x.lecon).length / (juges.length || 1)),
    contexte: Math.round(somme(l, x => x.lu) / (et || 1) / 1000),
    heures: +(somme(l, x => x.modele + x.attente) / 3600).toFixed(1),
  }
}

if (action === 'maj') {
  const racine = a, base = b, jours = Number(c ?? 14), J = journal(base)
  const etat = lireJson(`${base}/scores-etat.json`, {})
  if (etat.format !== FORMAT) { etat.format = FORMAT; etat.fichiers = {}; fs.writeFileSync(`${base}/scores.jsonl`, '') }
  const garde = new Map(lignes(`${base}/scores.jsonl`).map(l => { const o = JSON.parse(l); return [o.id, o] }))
  const liste = []
  for (const d of fs.readdirSync(racine, { withFileTypes: true })) {
    if (!d.isDirectory() || /econome-(essai|test)|scratchpad/i.test(d.name)) continue
    for (const f of fs.readdirSync(path.join(racine, d.name))) {
      if (!f.endsWith('.jsonl')) continue
      const p = path.join(racine, d.name, f), st = fs.statSync(p)
      if (st.mtimeMs < Date.now() - jours * 86400000 || etat.fichiers[p] === st.size) continue
      liste.push({ p, st })
    }
  }
  liste.sort((x, y) => x.st.mtimeMs - y.st.mtimeMs)
  const vus = new Set()
  let lus = 0
  for (const { p, st } of liste) {
    for (const d of await lireTranscript(p, vus, J)) { const av = garde.get(d.id); if (av?.v && !d.v) d.v = av.v; if (av?.lecon) d.lecon = true; garde.set(d.id, d) }
    etat.fichiers[p] = st.size; lus++
  }
  const tout = [...garde.values()].sort((x, y) => x.t - y.t)
  // une demande sans ligne de journal prend la version de la demande d'avant
  let v = ''
  for (const d of tout) { if (d.v) v = d.v; else d.v = v || 'avant' }
  fs.writeFileSync(`${base}/scores.jsonl`, tout.map(x => JSON.stringify(x)).join('\n') + '\n')
  fs.writeFileSync(`${base}/scores-etat.json`, JSON.stringify(etat))
  console.log(JSON.stringify({ ok: true, lus, demandes: tout.length }))
} else {
  const base = a, jours = Number(b ?? 30)
  const tout = lignes(`${base}/scores.jsonl`).map(l => JSON.parse(l)).filter(x => x.t > Date.now() - jours * 86400000)
  if (action === 'brut') for (const x of tout) console.log([new Date(x.t).toISOString().slice(0, 16), 'v' + x.v, `${Math.round((x.modele + x.attente) / 60)}min`, `${x.etapes}ét`, x.corrige ? 'REPROCHE' : x.lecon ? 'leçon' : '', x.texte].join(' · '))
  const g = {}
  for (const x of tout) (g[x.v] ??= []).push(x)
  console.log(JSON.stringify({ ok: true, versions: Object.fromEntries(Object.entries(g).map(([v, l]) => [v, groupe(l)])) }))
}
