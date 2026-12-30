// Appelé par sync-plugins.ps1 : la copie publiée (dépôt public, PC des clients) ne garde rien de personnel.
//   node nettoyer-plugins.mjs <dossier plugins> <version>
// Un texte attendu introuvable = erreur : la source a changé, adapter la liste ci-dessous avant de publier.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const [, , dossier, version] = process.argv
const eco = path.join(dossier, 'econome')
const lire = f => fs.readFileSync(f, 'utf8')

// notes de développement et essais : inutiles chez un client, et pleins de noms de projets
fs.rmSync(path.join(eco, 'SOMMAIRE.md'), { force: true })
for (const p of ['econome', 'pilote']) for (const n of fs.readdirSync(path.join(dossier, p, 'hooks'))) if (n.endsWith('.test.ts')) fs.rmSync(path.join(dossier, p, 'hooks', n))

// l'index de l'atelier ne cite que les scripts réellement livrés
const atelier = path.join(eco, 'atelier')
const livres = new Set(fs.readdirSync(atelier))
fs.writeFileSync(path.join(atelier, 'INDEX.md'), lire(path.join(atelier, 'INDEX.md')).split('\n').filter(l => { const m = /^- ([\w.-]+)/.exec(l); return !m || livres.has(m[1]) }).join('\n'))

// phrases écrites pour un seul utilisateur → valables pour tout le monde
const remplacer = (f, paires) => {
  const p = path.join(eco, f)
  let t = lire(p)
  for (const [a, b] of paires) {
    if (!t.includes(a)) throw new Error(`${f} : texte introuvable, à revoir → ${a}`)
    t = t.replaceAll(a, b)
  }
  fs.writeFileSync(p, t)
}
remplacer('hooks/textes.ts', [
  [`His n°1 complaint is "not beautiful", "looks AI-made", "not worked on".`, `The usual complaint about AI-made designs is "not beautiful", "looks AI-made", "not worked on".`],
  [`FRONT-END (his own rule, 2026-12-26): read`, `FRONT-END: read`],
  [`esigning a piece without knowing the rest of the page is what made his sites ugly`, `esigning a piece without knowing the rest of the page gives ugly, inconsistent sites`],
  [`c'est ce qui a rendu ses sites laids`, `c'est ce qui rend les sites laids`],
  [`Waiting window (the user asked for it on 2026-12-24)`, `Waiting window`],
  [`shows him how long`, `shows the user how long`],
  [`just to tell him where it is`, `just to tell the user where it is`],
  [`also shows him, live,`, `also shows the user, live,`],
  [`only to show it to him if`, `only to show it to the user if`],
  [`Workers (the user explicitly asked for them on 2026-12-23): for MECHANICAL`, `Workers (part of this plugin): for MECHANICAL`],
  [`Doorbell (the user asked for it): when`, `Doorbell: when`],
])
remplacer('hooks/design.ts', [
  [`Son reproche n°1 : « pas beau », « fait IA », « pas travaillé ».`, `Le reproche le plus courant : « pas beau », « fait IA », « pas travaillé ».`],
])

// l'exemple de dossier cité en commentaire
const des = path.join(eco, 'hooks', 'design.ts')
fs.writeFileSync(des, lire(des).replace(/« [^»\n]+\/web »/g, '« mon projet/web »'))

// même numéro que l'application, sinon econome annonce sans fin une « nouvelle version installée »
const etat = path.join(eco, 'hooks', 'etat.ts')
const t = lire(etat)
if (!/export const VERSION = '[^']*'/.test(t)) throw new Error('etat.ts : VERSION introuvable')
fs.writeFileSync(etat, t.replace(/export const VERSION = '[^']*'/, `export const VERSION = '${version}'`))

// dernier filet : rien de personnel ni de secret ne sort
// (les noms à ne jamais publier sont dans ~/.hey-claude-mots-prives.txt, une expression par ligne, hors du dépôt)
const mots = lire(path.join(os.homedir(), '.hey-claude-mots-prives.txt')).split(/\r?\n/).filter(Boolean)
if (!mots.length) throw new Error('~/.hey-claude-mots-prives.txt est vide')
const INTERDIT = new RegExp([...mots, 'Users[\\\\/]+(?!Public)\\w+[\\\\/]', '\\bsk-[\\w-]{20,}', 'AIza[\\w-]{20,}', 'ghp_\\w{20,}'].join('|'), 'i')
// seule exception : l'adresse du relais, déjà publique dans rust/src/distant.rs (Mini y prend sa voix)
const PUBLIC = 'https://hey-claude-relais-production.up.railway.app'
const fautes = []
const parcourir = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) parcourir(p); else if (!/\.wav$/.test(p)) lire(p).split('\n').forEach((l, i) => { if (INTERDIT.test(l.replaceAll(PUBLIC, ''))) fautes.push(`${p}:${i + 1} ${l.trim().slice(0, 140)}`) }) } }
parcourir(dossier)
if (fautes.length) throw new Error('infos personnelles dans la copie à publier :\n' + fautes.join('\n'))
console.log('copie publiée nettoyée')
