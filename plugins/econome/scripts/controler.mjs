// controler.mjs — contrôle automatique des fichiers que Claude vient de modifier. Ne modifie JAMAIS le projet.
//   node controler.mjs <racine du projet> <dossier d'état> <fin|pendant> <fichiers relatifs ou absolus…>
// Syntaxe (js, json, py, scripts dans html) sur les fichiers touchés ; Luau (luau-lsp + selene) et TypeScript (tsc) sur le projet.
// Seules les erreurs NOUVELLES sortent : celles déjà connues ou déjà présentes dans le dernier commit sont tues.
// Dernière ligne = JSON { ok, nouvelles:[{f,l,t,o}], restantes:[…], corrigees, faits:[…], absents:[…], ms }
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'

const t0 = Date.now()
const [, , racineBrute, etatDir, moment, ...args] = process.argv
const racine = path.resolve(racineBrute)
const rel = p => path.relative(racine, path.resolve(racine, p)).replace(/\\/g, '/')
const touches = [...new Set(args.map(rel))].filter(x => !x.startsWith('..') && fs.existsSync(path.join(racine, x)))
const nom = path.basename(racine).replace(/[^\w.-]+/g, '_')
fs.mkdirSync(etatDir, { recursive: true })
const fEtat = path.join(etatDir, `${nom}.json`)
const etat = (() => { try { return JSON.parse(fs.readFileSync(fEtat, 'utf8')) } catch { return {} } })()
etat.connues ??= {}; etat.signalees ??= {}; etat.lents ??= {}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'econome-ctl-'))
const faits = [], absents = []

const lancer = (cmd, a, o = {}) => new Promise(ok => {
  let out = '', fini = false
  const fin = code => { if (!fini) { fini = true; clearTimeout(h); ok({ code, out }) } }
  let p
  try { p = spawn(cmd, a, { cwd: racine, windowsHide: true, ...o }) } catch { return ok({ code: -1, out: '' }) }
  const h = setTimeout(() => { if (process.platform === 'win32') execFile('taskkill', ['/pid', String(p.pid), '/t', '/f'], () => {}); else p.kill('SIGKILL'); fin(-2) }, o.max ?? 60000)
  p.stdout?.on('data', d => { if (out.length < 2e6) out += d }); p.stderr?.on('data', d => { if (out.length < 2e6) out += d })
  p.on('error', () => fin(-1)); p.on('close', fin)
})
const existe = async cmd => (await lancer(process.platform === 'win32' ? 'where' : 'which', [cmd], { max: 5000 })).code === 0

// ───── syntaxe, fichier par fichier ─────
const sansAnsi = t => t.replace(/\x1b\[[0-9;]*m/g, '')
async function syntaxeJs(f, texte) { // → [{l,t}]
  const mod = /\.mjs$/.test(f) || (!/\.cjs$/.test(f) && /^\s*(import\s[^(]|export\s)/m.test(texte))
  const p = path.join(tmp, `${Math.random().toString(36).slice(2)}${mod ? '.mjs' : '.cjs'}`)
  fs.writeFileSync(p, texte)
  const r = await lancer(process.execPath, ['--check', p], { max: 15000 })
  if (r.code === 0 || r.code < 0) return []
  const out = sansAnsi(r.out)
  const t = /^(\w*Error: .+)$/m.exec(out)?.[1] ?? 'syntaxe invalide'
  if (/Unexpected token '<'/.test(t) || (/^\s*#!/.test(texte) && /Invalid or unexpected/.test(t))) return [] // JSX
  if (/await is only valid|Illegal return/.test(t)) return []
  return [{ l: Number(/:(\d+)\r?\n/.exec(out)?.[1] ?? 1), t }]
}
async function syntaxe(f, texte) {
  if (/\.(m|c)?js$/.test(f)) return texte.length > 1.5e6 ? [] : syntaxeJs(f, texte)
  if (/\.json$/.test(f)) {
    if (/(^|\/)(tsconfig[^/]*|jsconfig|\.eslintrc|launch|settings|devcontainer)\.json$/.test(f)) return []
    try { JSON.parse(texte.replace(/^\uFEFF/, '')); return [] } catch (e) {
      const pos = Number(/position (\d+)/.exec(e.message)?.[1] ?? NaN)
      return [{ l: Number(/line (\d+)/.exec(e.message)?.[1] ?? (Number.isNaN(pos) ? 1 : texte.slice(0, pos).split('\n').length)), t: `JSON invalide : ${e.message.slice(0, 140)}` }]
    }
  }
  if (/\.html?$/.test(f)) {
    const out = []
    for (const m of texte.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc\s*=/.test(m[1]) || !m[2].trim()) continue
      const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[1])?.[1] ?? ''
      if (type && !/^(module|text\/javascript|application\/javascript)$/i.test(type)) continue
      const debut = texte.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length - 1
      for (const e of await syntaxeJs(type === 'module' ? 'x.mjs' : 'x.js', m[2])) out.push({ l: debut + e.l, t: e.t })
    }
    return out
  }
  return []
}
async function syntaxePy(fichiers) { // → { f: [{l,t}] }
  const code = 'import sys,ast,json\nr={}\nfor p in sys.argv[1:]:\n  try:\n    ast.parse(open(p,"rb").read(),p)\n  except SyntaxError as e: r[p]=[{"l":e.lineno or 1,"t":type(e).__name__+": "+str(e.msg)}]\n  except Exception: pass\nprint(json.dumps(r))'
  const r = await lancer('python', ['-I', '-W', 'ignore', '-c', code, ...fichiers], { max: 20000 })
  if (r.code !== 0) { absents.push('python'); return {} }
  try { return JSON.parse(r.out.trim().split('\n').pop()) } catch { return {} }
}
// la même erreur était-elle déjà dans le dernier commit ? (gabarits, fichiers volontairement partiels)
async function ancienne(f) { const r = await lancer('git', ['show', `HEAD:./${f}`], { max: 8000 }); return r.code === 0 ? r.out : '' }

async function controleSyntaxe() {
  const out = [], js = touches.filter(f => /\.((m|c)?js|json|html?)$/.test(f)), py = touches.filter(f => /\.py$/.test(f))
  if (js.length || py.length) faits.push('syntaxe')
  await Promise.all(js.slice(0, 40).map(async f => {
    const e = await syntaxe(f, fs.readFileSync(path.join(racine, f), 'utf8'))
    if (!e.length) return
    const av = await ancienne(f)
    const deja = av ? (await syntaxe(f, av)).map(x => x.t) : []
    for (const x of e) if (!deja.includes(x.t)) out.push({ f, l: x.l, t: x.t, o: 'syntaxe' })
  }))
  if (py.length) {
    const r = await syntaxePy(py.map(f => path.join(racine, f)))
    for (const [p, l] of Object.entries(r)) for (const x of l) out.push({ f: rel(p), l: x.l, t: x.t, o: 'syntaxe' })
  }
  return out
}

// ───── projet entier ─────
async function controleLuau() {
  if (!touches.some(f => /\.luau?$/.test(f))) return null
  const out = [], src = fs.existsSync(path.join(racine, 'src')) ? 'src' : '.'
  const [lsp, sel] = await Promise.all([existe('luau-lsp'), existe('selene')])
  if (!lsp) absents.push('luau-lsp')
  const analyse = async () => {
    if (!lsp) return
    const a = ['analyze']
    const defs = ['globalTypes.d.luau', 'outils/globalTypes.d.luau', 'tools/globalTypes.d.luau', 'types/globalTypes.d.luau'].find(x => fs.existsSync(path.join(racine, x)))
    if (defs) a.push(`--definitions=${defs}`)
    // plan Rojo refait à côté (des fichiers ont pu être ajoutés), sans toucher à celui du projet
    if (fs.existsSync(path.join(racine, 'default.project.json'))) {
      const plan = path.join(tmp, 'sourcemap.json')
      const r = await lancer('rojo', ['sourcemap', 'default.project.json', '-o', plan], { max: 20000 })
      if (r.code === 0 && fs.existsSync(plan)) a.push(`--sourcemap=${plan}`)
      else if (fs.existsSync(path.join(racine, 'sourcemap.json'))) a.push('--sourcemap=sourcemap.json')
    }
    const r = await lancer('luau-lsp', [...a, src], { max: 90000 })
    if (r.code < 0) { absents.push('luau-lsp'); return }
    faits.push('luau-lsp')
    for (const m of r.out.matchAll(/^(.+?\.luau?)(?: \[[^\]]*\])?[(:](\d+)[,:]\d+\)?: (.+)$/gm)) {
      if (/^(LocalUnused|LocalShadow|FunctionUnused|ImportUnused|UnusedLocal|SameLineStatement|MultiLineStatement|FormatString|DeprecatedApi)\b/.test(m[3])) continue
      if (!defs && /\bUnknown (global|type) '/.test(m[3])) continue // sans les définitions Roblox, game, Vector3… sont tous « inconnus »
      out.push({ f: rel(m[1]), l: Number(m[2]), t: m[3].trim().slice(0, 260), o: 'luau-lsp' })
    }
  }
  const lint = async () => {
    if (!sel || !fs.existsSync(path.join(racine, 'selene.toml'))) return
    const r = await lancer('selene', ['--display-style', 'quiet', src], { max: 60000 })
    if (r.code < 0) return
    faits.push('selene')
    for (const m of r.out.matchAll(/^(.+?\.luau?):(\d+):\d+: error\[(\w+)\]: (.+)$/gm)) out.push({ f: rel(m[1]), l: Number(m[2]), t: `${m[3]} : ${m[4].trim().slice(0, 220)}`, o: 'selene' })
  }
  await Promise.all([analyse(), lint()])
  return { outils: ['luau-lsp', 'selene'].filter(x => faits.includes(x)), out }
}
async function controleTs() {
  const ts = touches.filter(f => /\.(ts|tsx|mts|cts)$/.test(f))
  if (!ts.length) return null
  const configs = new Set()
  for (const f of ts) for (let d = path.dirname(path.join(racine, f)); d.length >= racine.length; d = path.dirname(d)) if (fs.existsSync(path.join(d, 'tsconfig.json'))) { configs.add(d); break }
  const out = [], outils = []
  for (const d of [...configs].slice(0, 2)) {
    let bin = ''
    for (let x = d; x.length >= racine.length; x = path.dirname(x)) { const p = path.join(x, 'node_modules/typescript/bin/tsc'); if (fs.existsSync(p)) { bin = p; break } }
    if (!bin) { absents.push('tsc'); continue }
    const outil = `tsc:${rel(d) || '.'}`
    if (etat.lents[outil] && moment !== 'fin') continue // projet lent : seulement en fin de tour
    const t = Date.now()
    const r = await lancer(process.execPath, [bin, '--noEmit', '--pretty', 'false', '--incremental', '--tsBuildInfoFile', path.join(etatDir, `${nom}-${(rel(d) || 'racine').replace(/\W+/g, '_')}.tsbuildinfo`), '-p', d], { max: 120000, cwd: d })
    if (Date.now() - t > 25000) etat.lents[outil] = 1; else delete etat.lents[outil]
    const l = [...r.out.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+: .+)$/gm)]
    if (r.code < 0 || (r.code !== 0 && !l.length)) { absents.push('tsc'); continue }
    faits.push('tsc'); outils.push(outil)
    for (const m of l) out.push({ f: rel(path.resolve(d, m[1])), l: Number(m[2]), t: m[3].slice(0, 260), o: outil })
  }
  return { outils, out }
}
// contrôles propres à un projet, rangés par Claude dans controles.json : { "Projet": [{ nom, cmd, motif, max_s }] } — en fin de tour seulement
async function controlesDuProjet() {
  if (moment !== 'fin') return null
  let l = []
  try { l = JSON.parse(fs.readFileSync(path.join(etatDir, '..', 'controles.json'), 'utf8'))[nom] ?? [] } catch { return null }
  const out = [], outils = []
  await Promise.all(l.filter(c => c.cmd && touches.some(f => !c.motif || new RegExp(c.motif).test(f))).slice(0, 4).map(async c => {
    const r = await lancer(c.cmd, [], { shell: true, max: Math.min(180, c.max_s ?? 60) * 1000 })
    faits.push(c.nom); outils.push(c.nom)
    if (r.code === -2) absents.push(`${c.nom} (trop long)`)
    else if (r.code !== 0) out.push({ f: c.nom, l: 0, t: `code ${r.code} : ${sansAnsi(r.out).trim().split('\n').slice(-6).join(' ⏎ ').slice(-420)}`, o: c.nom })
  }))
  return { outils, out }
}

const sig = e => `${e.f}|${e.t.replace(/\bline \d+|\bat line \d+|:\d+/g, '')}`
const [syn, ...projets] = await Promise.all([controleSyntaxe(), controleLuau(), controleTs(), controlesDuProjet()])
const nouvelles = [], presentes = new Set()
let corrigees = 0
for (const e of syn) { presentes.add('syntaxe|' + sig(e)); if (!etat.signalees['syntaxe|' + sig(e)]) nouvelles.push(e) }
for (const r of projets) {
  if (!r) continue
  for (const outil of r.outils) {
    const la = r.out.filter(e => e.o === outil), avant = etat.connues[outil], compte = {}
    for (const e of la) {
      const s = sig(e); compte[s] = (compte[s] ?? 0) + 1; presentes.add(outil + '|' + s)
      // premier passage : pas de référence, on ne montre que les fichiers touchés
      if (avant ? compte[s] > (avant[s] ?? 0) : touches.includes(e.f)) nouvelles.push(e)
    }
    etat.connues[outil] = compte
  }
}
// ce qui avait été signalé : corrigé, ou toujours là ?
const verifie = s => { const o = s.split('|')[0]; return o === 'syntaxe' ? touches.includes(s.split('|')[1]) || !fs.existsSync(path.join(racine, s.split('|')[1])) : projets.some(r => r?.outils.includes(o)) }
const restantes = []
for (const [s, e] of Object.entries(etat.signalees)) {
  if (!verifie(s)) continue
  if (presentes.has(s)) restantes.push(e); else { delete etat.signalees[s]; corrigees++ }
}
for (const e of nouvelles) etat.signalees[`${e.o}|${sig(e)}`] = e
etat.signalees = Object.fromEntries(Object.entries(etat.signalees).slice(-200))
fs.writeFileSync(fEtat + '.tmp', JSON.stringify(etat)); fs.renameSync(fEtat + '.tmp', fEtat)
fs.rmSync(tmp, { recursive: true, force: true })
const uniques = l => [...new Map(l.map(e => [`${e.f}|${e.l}|${e.t}`, { ...e, o: e.o.split(':')[0] }])).values()]
console.log(JSON.stringify({ ok: true, nouvelles: uniques(nouvelles).slice(0, 40), restantes: uniques(restantes).slice(0, 20), corrigees, faits: [...new Set(faits)], absents: [...new Set(absents)], ms: Date.now() - t0 }))
