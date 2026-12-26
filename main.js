// Hey Claude : app invisible. Raccourci global → logo + barre en bas au centre de l'écran,
// la demande part à Claude Code (mode headless, avec tes plugins), la réponse s'affiche et est lue à voix haute.
const { app, BrowserWindow, globalShortcut, ipcMain, screen, Tray, Menu, nativeImage, shell, Notification } = require('electron')
const { spawn, execFile } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const readline = require('node:readline')

const DOSSIER = __dirname
// même dossier de données qu'avant le changement de nom (« Barre Claude » → « Hey Claude »)
app.setPath('userData', path.join(app.getPath('appData'), 'claude-barre'))
// données (config, journal, petits outils) : à côté du code en développement, dans le profil une fois installée
const DONNEES = app.isPackaged ? app.getPath('userData') : __dirname
fs.mkdirSync(DONNEES, { recursive: true })
// fichiers que Python doit lire hors de l'archive asar
const HORS_ASAR = DOSSIER.replace(/app\.asar$/, 'app.asar.unpacked')
const CONFIG = lireConfig()
const LARGEUR = 880
let HAUTEUR = 150 // suit le contenu (message « taille » de la page)
let zone = null
const JOURNAL = path.join(DONNEES, 'barre.log')
function noter(t) { try { fs.appendFileSync(JOURNAL, `${new Date().toISOString().slice(0, 19)} ${t}
`) } catch { /* rien */ } }

function lireConfig() {
  const def = {
    raccourci: 'Control+Space',
    raccourciSecours: 'Control+Shift+Space',
    voix: 'fr-FR-VivienneMultilingualNeural',
    debitVoix: '+0%',
    voixActive: true,
    dossierTravail: os.homedir(),
    nouvelleConversationApresMin: 30,
  }
  try { return { ...def, ...JSON.parse(fs.readFileSync(path.join(DONNEES, 'config.json'), 'utf8')) } }
  catch { fs.writeFileSync(path.join(DONNEES, 'config.json'), JSON.stringify(def, null, 2)); return def }
}

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0) }
app.setAppUserModelId('claude.barre')

let win, tray
let visible = false
let occupe = false     // une demande tourne
let parle = false      // la voix parle (renvoyé par la page)

// ───────── fenêtre ─────────
function creerFenetre() {
  win = new BrowserWindow({
    width: LARGEUR, height: HAUTEUR, show: false, frame: false, transparent: true, resizable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: true, fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: path.join(DOSSIER, 'preload.js'), backgroundThrottling: false },
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.loadFile(path.join(DOSSIER, 'index.html'))
  // un fichier lâché ne doit jamais remplacer la page
  win.webContents.on('will-navigate', e => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // clic ailleurs = la barre s'en va (Claude continue de travailler et de parler, Ctrl+Espace la ramène)
  win.on('focus', () => { aEuFocus = true })
  // clic ailleurs = la barre s'en va. Mais si la souris bouge juste après (on attrape un fichier pour le glisser
  // dans la barre), on la laisse ouverte tant que la souris bouge. Surveille aussi le cas où Windows n'a jamais
  // donné le focus à l'ouverture (aucun « blur » n'arrive alors).
  let perdu = 0, p0 = null, pDer = null, dernierMouv = 0, bouge = false
  setInterval(() => {
    if (!visible || glisse) { perdu = 0; return }
    if (win.isFocused()) { aEuFocus = true; perdu = 0; return }
    if (!aEuFocus) return
    const p = screen.getCursorScreenPoint(), t = Date.now()
    if (!perdu) { perdu = t; p0 = pDer = p; dernierMouv = t; bouge = false; return }
    if (Math.hypot(p.x - p0.x, p.y - p0.y) > 8) bouge = true
    if (p.x !== pDer.x || p.y !== pDer.y) { dernierMouv = t; pDer = p }
    // distance du curseur à la barre : un fichier glissé s'en rapproche, un clic ailleurs suivi d'un geste s'en éloigne
    const b = win.getBounds(), dist = q => Math.hypot(Math.max(b.x - q.x, 0, q.x - b.x - b.width), Math.max(b.y - q.y, 0, q.y - b.y - b.height))
    if (!bouge && t - perdu > 220) cacher()
    else if (bouge && (t - dernierMouv > 2500 || dist(p) > dist(p0) + 60)) cacher()
  }, 80)
}
let glisse = false, aEuFocus = false, ouvertA = 0

function placer() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const z = d.workArea
  zone = z
  win.setBounds({ x: Math.round(z.x + (z.width - LARGEUR) / 2), y: Math.round(z.y + z.height - HAUTEUR), width: LARGEUR, height: HAUTEUR })
}

function montrer() {
  placer()
  visible = true
  aEuFocus = false; ouvertA = Date.now()
  win.showInactive()
  win.show()
  win.focus()
  app.focus({ steal: true })
  win.webContents.send('ouvrir')
  coucou()
  for (const ms of [60, 200, 500]) setTimeout(() => { if (visible && !win.isFocused() && !glisse) { win.focus(); app.focus({ steal: true }) } }, ms)
}

function cacher() {
  if (!visible) return
  visible = false
  win.webContents.send('fermer')
  setTimeout(() => { if (!visible) win.hide() }, 320)
}

function basculer() { visible ? cacher() : ouvrirAvecContexte() }

// ───────── contexte : la fenêtre que tu regardais + ce que tu y avais sélectionné ─────────
// La barre apparaît tout de suite sans prendre le focus ; pendant ce temps, l'outil lit la fenêtre au premier plan
// et sa sélection (Ctrl+C puis presse-papiers remis), puis la barre prend le focus. ~0,3 s.
let contexteExe = ''
async function preparerContexte() {
  const cs = path.join(HORS_ASAR, 'contexte.cs')
  if (!fs.existsSync(cs)) return
  const st = fs.statSync(cs)
  const dos = path.join(DONNEES, 'outils')
  const exe = path.join(dos, `contexte-${st.size}-${Math.round(st.mtimeMs)}.exe`)
  if (!fs.existsSync(exe)) {
    fs.mkdirSync(dos, { recursive: true })
    for (const f of fs.readdirSync(dos)) if (/^contexte-.*\.exe$/.test(f)) try { fs.unlinkSync(path.join(dos, f)) } catch { /* encore ouvert */ }
    const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    await new Promise((ok, ko) => execFile(csc, ['-nologo', '-optimize', '-target:winexe', '-codepage:65001', `-out:${exe}`,
      '-r:System.Windows.Forms.dll', '-r:System.Web.Extensions.dll', cs], { windowsHide: true, timeout: 120000 },
      (err, out) => err ? ko(new Error(String(out || err).slice(0, 400))) : ok()))
  }
  contexteExe = exe
}
function lireContexte() {
  return new Promise(ok => {
    if (!contexteExe) return ok(null)
    execFile(contexteExe, CONFIG.lireSelection === false ? [] : ['--selection'], { windowsHide: true, timeout: 1500, encoding: 'utf8', maxBuffer: 16 << 20 },
      (err, out) => { try { ok(JSON.parse(String(out).trim())) } catch { ok(null) } })
  })
}
async function ouvrirAvecContexte() {
  if (!contexteExe) return montrer()
  placer(); visible = true; aEuFocus = false; ouvertA = Date.now()
  win.showInactive()          // visible tout de suite, mais la fenêtre d'avant garde le focus le temps de lire sa sélection
  win.webContents.send('ouvrir')
  const c = await lireContexte()
  if (c) {
    const texte = typeof c.texte === 'string' ? c.texte.trim() : ''
    win.webContents.send('contexte', { titre: c.titre || '', programme: c.programme || '', texte: texte.slice(0, 30000), fichiers: Array.isArray(c.fichiers) ? c.fichiers.slice(0, 20) : [] })
  }
  if (!visible) return
  win.show(); win.focus(); app.focus({ steal: true })
  coucou()
  for (const ms of [60, 200, 500]) setTimeout(() => { if (visible && !win.isFocused() && !glisse) { win.focus(); app.focus({ steal: true }) } }, ms)
}

// ───────── Claude Code (headless, flux JSON) ─────────
function cheminClaude() {
  const ext = path.join(os.homedir(), '.vscode', 'extensions')
  try {
    const v = fs.readdirSync(ext).filter(n => /^anthropic\.claude-code-[\d.]+-win32-x64$/.test(n))
      .sort((a, b) => cmpVersion(a.match(/[\d.]+(?=-win32)/)[0], b.match(/[\d.]+(?=-win32)/)[0]))
    for (const n of v.reverse()) {
      const exe = path.join(ext, n, 'resources', 'native-binary', 'claude.exe')
      if (fs.existsSync(exe)) return exe
    }
  } catch { /* pas d'extension */ }
  return 'claude'
}
function cmpVersion(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0)
  return 0
}

const CONSIGNE_VOIX = `Tu es interrogé depuis « Hey Claude » : une barre flottante ouverte par raccourci clavier, hors de VS Code. TOUT le texte que tu écris est lu à voix haute à l'utilisateur, au fur et à mesure : écris comme tu parlerais à un ami à côté de toi.
- Français oral, naturel et simple, en le tutoyant. Phrases courtes. Aucun jargon technique : jamais de nom d'outil, de commande, de chemin de fichier, de code, d'API ou d'identifiant (dis « le Bloc-notes », « ton fichier de réglages », « internet »).
- Pas de markdown, pas de liste, pas de titre, pas d'emoji.
- Question simple : réponds directement en 1 à 3 phrases.
- Tâche avec des actions (piloter le PC, chercher, régler, modifier) : fais-la vraiment avec tes outils, et RACONTE-la : avant chaque étape importante, une phrase courte qui dit ce que tu fais et pourquoi, comme « Ok, j'ouvre le Bloc-notes. », « Ça n'a pas marché, j'essaie autrement. ». Pas plus d'une phrase par étape, et ne répète jamais la même phrase.
- Quand tu pilotes le PC, tu travailles en DUO avec Mini : un petit personnage Claude à l'écran, avec une voix de petite fille, qui fait les clics et les frappes et dit à voix haute ce qu'elle fait avec les vrais mots (« Je clique sur Paramètres », « J'écris bonjour »). Vous êtes deux collègues complices : parle-lui de temps en temps, brièvement et avec chaleur (« Mini, tu peux ouvrir le menu ? », « Bien joué Mini ! »), mais ne décris pas chaque clic, elle le montre déjà. Ne parle jamais à sa place.
- Création ou amélioration de quelque chose de visible (app, site, jeu, interface, image, 3D) : MONTRE l'avancement. Après chaque étape importante, regarde le résultat en image (capture de la page ou de l'appli, rendu) : chaque image que tu regardes s'affiche dans la barre, sous tes mots. Annonce-le simplement (« Je te montre où j'en suis. »).
- TESTE TOUJOURS toi-même ce que tu crées ou modifies avant de dire que c'est fini ; ne demande jamais à l'utilisateur de tester à ta place et ne dis jamais « je n'ai pas pu tester » sans avoir tout essayé. Page ou jeu web : lance d'abord le script de vérification de l'atelier (erreurs, débordements, FPS), corrige, recommence. Jeu ou appli interactive : joue-le vraiment. Si le jeu demande de garder des touches appuyées ou des réflexes (conduite, plateforme), écris un petit script qui le pilote dans un navigateur invisible : touches enfoncées pendant une durée, lecture de l'état du jeu (position, score, niveau réussi ou non), et vérifie que chaque niveau est faisable, ni impossible ni trop facile ; au besoin ajoute au jeu un accès discret à son état pour ce test. Appli de bureau : utilise le pilote et regarde le résultat. Dis ensuite simplement ce que tu as testé et ce que ça a donné.
- Fichier créé ou enregistré autrement qu'avec ton outil d'écriture (vidéo, image, export, rendu, téléchargement…) : termine par une ligne « 📁 C:\\chemin\\complet\\du\\fichier » (l'icône et le chemin sur la MÊME ligne, une ligne par fichier). Ces lignes s'affichent à l'écran, cliquables, mais ne sont pas lues à voix haute : à l'oral, dis juste où c'est en mots simples (« dans tes Vidéos »).
- Termine par une phrase claire sur le résultat (« Voilà, c'est écrit dans le Bloc-notes. ») et, s'il y a un souci ou une décision à prendre, dis-le simplement.`

let session = { id: null, derniere: 0, conv: null }   // conv = clé de la conversation dans l'historique

// ───────── moteur : UN processus Claude Code gardé ouvert et prêt (stream-json en entrée) ─────────
// Avant : un claude.exe lancé à chaque demande = ~12 s de démarrage (plugins, serveurs MCP) avant le 1er mot.
// Maintenant : le processus suivant est déjà chaud ; seuls les plugins utiles à la barre (pilote) sont chargés,
// sans serveurs MCP ; le modèle est choisi ici instantanément (le routeur econome coûtait ~1,5 s par demande).
let moteur = null   // { p, session, modele, enCours }
function reglagesMoteur() {
  const plugins = {}
  try {
    const st = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8'))
    for (const k of Object.keys(st.enabledPlugins || {})) plugins[k] = /^pilote@/.test(k)
  } catch { /* réglages illisibles : on garde ceux de l'utilisateur */ }
  for (const k of ['econome@mes-plugins', 'econome@claude-barre', 'sculpteur@mes-plugins']) plugins[k] = false
  return JSON.stringify({ enabledPlugins: plugins, modelSettings: { 'claude-sonnet-5-6': { effortLevel: 'medium' }, 'claude-opus-5-6': { effortLevel: 'medium' } } })
}
// trois niveaux, choisis instantanément (sans appel à un modèle) :
//  Opus   : code, création ou réparation d'une appli / d'un site / d'un jeu, 3D ;
//  Haiku  : question courte sans action (savoir, définition, calcul, traduction…) : ~3× moins cher que Sonnet ;
//  Sonnet : le reste (piloter le PC, chercher, régler, résumer une sélection…).
// Une conversation passée sur Opus y reste (« ça marche pas », « continue » parlent du travail en cours).
// limites de mot compatibles avec les accents (le \b de JavaScript ne connaît que l'ASCII)
const mots = liste => new RegExp(`(?<![\\p{L}\\d_])(?:${liste})(?![\\p{L}\\d_])`, 'iu')
const RE_CODE = mots(String.raw`code|coder|codes|script|scripts|programmer|bug|bugs|d[ée]bogu\p{L}*|compil\p{L}*|html|css|javascript|typescript|python|node|electron|blender|3d|plugin|api|refactor\p{L}*|git|commit|repo|d[ée]p[ôo]t`)
const RE_CREER = mots(String.raw`cr[ée]e[rsz]?|fais|faire|fait|d[ée]velopp\p{L}*|construi\p{L}*|refai\p{L}*|am[ée]lior\p{L}*|corrig\p{L}*|modifi\p{L}*|ajout\p{L}*|r[ée]par\p{L}*|g[ée]n[èée]r\p{L}*|programm\p{L}*|code`)
const RE_OBJET = mots(String.raw`site|sites|appli|applis|application|app|jeu|jeux|page|interface|logiciel|extension|plugin|script|programme|outil|bot|projet|fonctionnalit[ée]s?|bouton|menu|niveau|mod[èe]le|animation`)
const RE_ACTION = mots(String.raw`ouvr\p{L}*|lanc\p{L}*|ferm\p{L}*|cliqu\p{L}*|mets?|mettre|r[èée]gl\p{L}*|activ\p{L}*|d[ée]sactiv\p{L}*|install\p{L}*|t[ée]l[ée]charg\p{L}*|envoi\p{L}*|envoy\p{L}*|[ée]cri[st]|[ée]crire|tap\p{L}*|cherch\p{L}*|trouv\p{L}*|regard\p{L}*|v[ée]rifi\p{L}*|montr\p{L}*|jou(?:e|es|er|ez)|supprim\p{L}*|d[ée]plac\p{L}*|copi\p{L}*|rang\p{L}*|nettoi\p{L}*|configur\p{L}*|chang\p{L}*|baiss\p{L}*|monte|coupe|red[ée]marr\p{L}*|[ée]tein\p{L}*|rappell?\p{L}*|not(?:e|es|er)|ajout\p{L}*|cr[ée]\p{L}*|fai[st]|faire|lis|lire|r[ée]sum\p{L}*|traduis|[ée]cran|fichier|dossier|mail|message|internet|web|m[ée]t[ée]o|temps|actu\p{L}*|prix|aujourd'hui|demain|cette|ça`)
function choisirModele(question, opts = {}) {
  const q = String(question || '')
  if (opts.avant === 'opus') return 'opus'
  if (q.length > 600 || RE_CODE.test(q) || (RE_CREER.test(q) && RE_OBJET.test(q))) return 'opus'
  if (q.length < 180 && !opts.joints && !RE_ACTION.test(q)) return 'haiku'
  return 'sonnet'
}

// règles econome (cartes des projets, atelier de scripts, leçons apprises), jointes une fois par conversation
// à la première demande de code : le plugin complet (routeur, popups) reste coupé, inutile à la voix.
function reglesEconome() {
  const base = path.join(os.homedir(), '.claude', 'econome').replace(/\\/g, '/')
  const lire = f => { try { return fs.readFileSync(path.join(base, f), 'utf8').trim() } catch { return '' } }
  let index = lire('outils/INDEX.md'); if (index.length > 6000) index = index.slice(0, 6000) + '\n[…index tronqué : lire INDEX.md]'
  const lecons = lire('lecons.md').split('\n').map(l => l.match(/^- \[global\] \(×?\d*,?\s*[\d-]*\)\s*(.+)$/)).filter(Boolean).map(m => '- ' + m[1].trim()).join('\n')
  if (!fs.existsSync(path.join(base, 'cartes')) && !index && !lecons) return ''
  return `<econome>
Règles de travail pour cette tâche de code (plugin econome) :
- Cartes de code : ${base}/cartes/<nom-du-dossier-projet>.md liste fichiers, sections, fonctions et ids HTML avec numéros de ligne exacts. Avant d'explorer un projet, lis sa carte, puis ne lis que les lignes utiles (offset/limit).
- Repère avec Grep ; ne relis jamais un fichier déjà lu s'il n'a pas changé.
- Vérifie d'abord en texte (erreurs console, tailles, état) ; une capture seulement pour juger ce qui demande vraiment des yeux.
- Regroupe les étapes mécaniques dans un seul script ou une seule commande.
- Atelier : ${base}/outils contient des scripts réutilisables (index ci-dessous) ; réutilise-les plutôt que de les réécrire, lance-les avec leur chemin complet.
${index ? `<atelier_index>\n${index}\n</atelier_index>\n` : ''}${lecons ? `Leçons apprises avec l'utilisateur (applique-les) :\n${lecons}\n` : ''}</econome>`
}

// limites d'utilisation (session de 5 h, semaine) : lues dans le flux de Claude Code, ou au besoin sur le compte
let usage = { cinq: null, semaine: null, maj: 0 }, contexteTokens = 0
function majUsage(rl) {
  const w = (rl && rl.unifiedWindows) || {}
  const lire = (x, def) => x && typeof x.utilization === 'number' ? { pct: Math.round(x.utilization * 100), reset: (x.resetsAt || 0) * 1000 } : def
  usage = { cinq: lire(w.five_hour, usage.cinq), semaine: lire(w.seven_day, usage.semaine), maj: Date.now() }
  envoyerUsage()
}
function envoyerUsage() { if (win && !win.isDestroyed()) win.webContents.send('usage', { ...usage, contexte: contexteTokens }); if (distant) distant.diffuser({ k: 'usage', ...usage, contexte: contexteTokens }) }
async function lireUsageCompte() {
  if (Date.now() - usage.maj < 3 * 60000) return envoyerUsage()
  try {
    const cred = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', '.credentials.json'), 'utf8')).claudeAiOauth
    if (!cred || !cred.accessToken) return
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', { headers: { Authorization: 'Bearer ' + cred.accessToken, 'anthropic-beta': 'oauth-2025-04-20' }, signal: AbortSignal.timeout(8000) })
    if (!r.ok) return
    const j = await r.json()
    const lire = x => x && typeof x.utilization === 'number' ? { pct: Math.round(x.utilization), reset: Date.parse(x.resets_at) || 0 } : null
    usage = { cinq: lire(j.five_hour) || usage.cinq, semaine: lire(j.seven_day) || usage.semaine, maj: Date.now() }
    envoyerUsage()
  } catch { /* hors ligne : on garde la dernière valeur */ }
}

function lancerMoteur(reprise) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
    '--permission-mode', 'bypassPermissions', '--append-system-prompt', CONSIGNE_VOIX,
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--settings', reglagesMoteur(), '--model', 'sonnet']
  if (reprise) args.push('--resume', reprise)
  let p
  try { p = spawn(cheminClaude(), args, { cwd: CONFIG.dossierTravail, windowsHide: true, env: { ...process.env, CLAUDE_BARRE: '1' } }) }
  catch (err) { noter('moteur : ' + err); return null }
  // conv : ce qu'on sait de la conversation (dernier modèle, règles econome déjà jointes), gardé si le moteur est relancé
  const m = { p, session: reprise || null, modele: 'sonnet', enCours: false, erreurs: '', envoyes: 0, consommes: 0, conv: (reprise && convEtat[reprise]) || {} }
  moteur = m
  p.stderr.on('data', d => { m.erreurs = (m.erreurs + d).slice(-2000) })
  p.stdin.on('error', () => { /* processus mort : géré à la fermeture */ })
  readline.createInterface({ input: p.stdout }).on('line', ligne => {
    let j
    try { j = JSON.parse(ligne) } catch { return }
    if (j.session_id) { m.session = j.session_id; convEtat[j.session_id] = m.conv }
    if (j.type === 'rate_limit_event') { majUsage(j.rate_limit_info); return }
    if (moteur !== m || !m.enCours) return
    clearTimeout(m.attenteSuite)
    // nos messages reviennent en écho quand Claude les prend (au début du tour, ou en cours de tour s'ils ont été ajoutés)
    if (j.type === 'user' && !j.parent_tool_use_id && (typeof j.message?.content === 'string' || (Array.isArray(j.message?.content) && !j.message.content.some(b => b.type === 'tool_result')))) {
      m.consommes++; if (m.consommes > 1) envoyer({ k: 'pris' })
      return
    }
    if (j.type === 'assistant' && !j.parent_tool_use_id && j.message?.usage) {
      const u = j.message.usage; contexteTokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
    }
    traiter(j)
    if (j.type === 'result') {
      // un message ajouté pendant le travail et pas encore pris : Claude enchaîne un tour de plus
      if (m.consommes < m.envoyes) { envoyer({ k: 'bloc' }); m.attenteSuite = setTimeout(() => finTour(m, 0), 8000) }
      else finTour(m, 0)
    }
  })
  p.on('close', code => {
    if (m.enCours) { if (!finRecue) envoyer({ k: 'erreur', t: m.erreurs.trim().split('\n').pop() || `Claude s'est arrêté (code ${code})` }); finTour(m, code) }
    if (moteur === m) { moteur = null; if (!quitter) setTimeout(() => { if (!moteur && !quitter) lancerMoteur(session.id) }, 1500) }
  })
  return m
}
let quitter = false
// conversation changée (nouvelle, historique) : le moteur chaud suit tout de suite
function prechauffer() {
  if (occupe || quitter) return
  if (!moteur || (moteur.session || null) !== (session.id || null)) { tuerMoteur(); lancerMoteur(session.id) }
}
function tuerMoteur() {
  const m = moteur
  moteur = null
  if (m && m.p && m.p.pid) { m.enCours = false; execFile('taskkill', ['/pid', String(m.p.pid), '/T', '/F'], () => {}) }
}
// une demande : texte simple (mobile) ou { question, contexte, fichiers } (barre)
const convEtat = {}
function demander(entree) {
  const d = typeof entree === 'string' ? { question: entree } : (entree || {})
  const question = String(d.question || '').trim()
  const fichiers = Array.isArray(d.fichiers) ? d.fichiers.filter(f => typeof f === 'string') : []
  let texte = question
  if (fichiers.length) texte = 'Fichiers joints (chemins) :\n' + fichiers.map(f => '- ' + f).join('\n') + '\n\n' + texte
  if (d.contexte) texte = d.contexte + '\n\n' + texte
  if (!texte) return
  // Claude travaille déjà : le message s'ajoute à la file (comme dans VS Code) au lieu de tout couper
  if (occupe && moteur && moteur.enCours && moteur.p.exitCode === null) {
    moteur.envoyes++
    noter(`ajout en cours de travail : ${question.slice(0, 80)}`)
    moteur.p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: texte } }) + '\n')
    envoyer({ k: 'file', t: question })
    return
  }
  if (occupe) arreter()
  const maintenant = Date.now()
  if (maintenant - session.derniere > CONFIG.nouvelleConversationApresMin * 60000) { session.id = null; session.conv = null }
  session.derniere = maintenant
  // le moteur chaud doit être sur la bonne conversation (nouvelle, reprise depuis l'historique…)
  if (!moteur || (moteur.session || null) !== (session.id || null) || moteur.p.exitCode !== null) { tuerMoteur(); lancerMoteur(session.id) }
  if (!moteur) { envoyer({ k: 'erreur', t: 'Claude Code introuvable' }); return }
  const m = moteur
  const modele = choisirModele(question, { avant: m.conv.modele, joints: fichiers.length > 0 })
  m.conv.modele = modele
  // première demande de code de la conversation : les règles econome (cartes, atelier, leçons) partent avec
  if (modele === 'opus' && !m.conv.econome) { const r = reglesEconome(); if (r) texte = r + '\n\n' + texte; m.conv.econome = true }
  if (modele !== m.modele) { m.modele = modele; m.p.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'm' + maintenant, request: { subtype: 'set_model', model: modele } }) + '\n') }
  noter(`demande (${modele}) : ${question.slice(0, 80)}`)
  occupe = true; m.enCours = true; finRecue = false; m.envoyes = 1; m.consommes = 0
  envoyer(d.mobile ? { k: 'debut', nouvelle: !session.id, modele, mobile: true, q: question } : { k: 'debut', nouvelle: !session.id, modele })
  m.p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: texte } }) + '\n')
}
function finTour(m, code) {
  if (!m.enCours) return
  clearTimeout(m.attenteSuite)
  m.enCours = false
  occupe = false
  noter(`claude fini code=${code} session=${session.id}`)
  envoyer({ k: 'fin' })
  finRecue = false
  // la barre a été fermée pendant le travail : petite notification, un clic la rouvre sur la réponse
  if (!visible && Notification.isSupported()) {
    const corps = derniereReponse.replace(/```[\s\S]*?```/g, ' ').replace(/[*#`_>]/g, '').replace(/\s+/g, ' ').trim()
    const n = new Notification({ title: 'Hey Claude a fini', body: corps.length > 180 ? corps.slice(0, 177) + '…' : corps || 'Réponse prête.', silent: true, icon: path.join(DOSSIER, 'build', 'icon.png') })
    n.on('click', montrer); n.show()
  }
  derniereReponse = ''
}
// conversation expirée pendant que la barre dort : on prépare déjà un moteur neuf
setInterval(() => {
  if (!occupe && session.id && Date.now() - session.derniere > CONFIG.nouvelleConversationApresMin * 60000) { session.id = null; session.conv = null; tuerMoteur(); lancerMoteur(null) }
}, 60000)

let finRecue = false, derniereReponse = ''
function traiter(j) {
  if (j.session_id) session.id = j.session_id
  const sous = !!j.parent_tool_use_id
  if (j.type === 'stream_event') {
    const ev = j.event
    if (ev.type === 'content_block_delta') {
      if (ev.delta.type === 'text_delta') envoyer({ k: sous ? 'pensee' : 'texte', t: ev.delta.text })
      else if (ev.delta.type === 'thinking_delta') envoyer({ k: 'pensee', t: ev.delta.thinking })
    } else if (ev.type === 'content_block_start' && !sous) {
      if (ev.content_block.type === 'text') envoyer({ k: 'bloc' })
    }
    return
  }
  if (j.type === 'assistant') {
    for (const b of j.message.content || []) {
      // fichiers écrits : affichés à la fin de la réponse avec leur emplacement (un clic ouvre l'Explorateur dessus)
      if (b.type === 'tool_use' && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name) && typeof (b.input || {}).file_path === 'string')
        envoyer({ k: 'fichier', chemin: path.resolve(CONFIG.dossierTravail, b.input.file_path), cree: b.name === 'Write' && !fs.existsSync(path.resolve(CONFIG.dossierTravail, b.input.file_path)) })
      if (b.type === 'tool_use') envoyer({ k: 'outil', t: (sous ? '↳ ' : '') + libelle(b.name, b.input || {}), dire: phraseOrale(b.name, b.input || {}) })
      // un sous-agent n'envoie pas toujours de flux partiel : son texte complet va au raisonnement
      if (sous && b.type === 'text' && b.text) envoyer({ k: 'pensee', t: '\n' + b.text + '\n' })
    }
    return
  }
  if (j.type === 'user') { images(j, sous); return }
  if (j.type === 'system' && j.subtype === 'ui_status' && j.text) { envoyer({ k: 'statut', t: j.text }); return }
  if (j.type === 'result' && typeof j.result === 'string') derniereReponse = j.result
  if (j.type === 'result' || j.total_cost_usd !== undefined) {
    finRecue = true
    if (j.is_error) envoyer({ k: 'erreur', t: typeof j.result === 'string' ? j.result : 'erreur' })
  }
}

// ───────── captures : chaque image que Claude regarde s'affiche dans la barre ─────────
const CAPTURES = path.join(DONNEES, 'captures')
let nCapture = 0, derniereSous = 0
function images(j, sous) {
  for (const b of (j.message && j.message.content) || []) {
    if (b.type !== 'tool_result' || !Array.isArray(b.content)) continue
    for (const c of b.content) if (c.type === 'image' && c.source && c.source.data) capture(c.source.data, sous)
  }
}
function vignette(img) {
  const { width } = img.getSize()
  return 'data:image/jpeg;base64,' + (width > 900 ? img.resize({ width: 900, quality: 'good' }) : img).toJPEG(80).toString('base64')
}
function capture(b64, sous) {
  // un agent (pilote) prend beaucoup de captures : une toutes les 8 s suffit pour suivre
  if (sous && Date.now() - derniereSous < 8000) return
  if (sous) derniereSous = Date.now()
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'))
    if (img.isEmpty()) return
    fs.mkdirSync(CAPTURES, { recursive: true })
    const f = path.join(CAPTURES, `${Date.now()}-${++nCapture}.jpg`)
    fs.writeFileSync(f, img.toJPEG(90))
    envoyer({ k: 'image', src: vignette(img), fichier: f })
  } catch (err) { noter('capture : ' + err) }
}
function nettoyerCaptures() {
  try { for (const n of fs.readdirSync(CAPTURES)) { const f = path.join(CAPTURES, n); if (Date.now() - fs.statSync(f).mtimeMs > 60 * 864e5) fs.unlinkSync(f) } } catch { /* rien */ }
}

// ───────── historique : conversations + demandes ─────────
const HISTO = path.join(DONNEES, 'historique.json')
let histo = { conversations: [], demandes: [] }
try { histo = { ...histo, ...JSON.parse(fs.readFileSync(HISTO, 'utf8')) } } catch { /* premier lancement */ }
let minuteurHisto = 0
function sauverHisto() { clearTimeout(minuteurHisto); minuteurHisto = setTimeout(() => { try { fs.writeFileSync(HISTO, JSON.stringify(histo)) } catch { /* rien */ } }, 300) }
function memoriser(e) {
  if (!e || !e.q || !session.id) return
  let c = session.conv && histo.conversations.find(x => x.cle === session.conv)
  if (!c) { c = { cle: session.id, titre: e.q.slice(0, 90), cree: Date.now(), echanges: [] }; session.conv = c.cle } else histo.conversations.splice(histo.conversations.indexOf(c), 1)
  histo.conversations.unshift(c)
  c.reprise = session.id; c.maj = Date.now()
  c.echanges.push({ q: e.q, r: String(e.r || '').slice(0, 20000), fichiers: (Array.isArray(e.fichiers) ? e.fichiers : []).filter(f => f && typeof f.chemin === 'string').slice(0, 40).map(f => ({ chemin: f.chemin, cree: !!f.cree })), captures: (e.captures || []).filter(f => typeof f === 'string').slice(0, 30), t: Date.now() })
  if (c.echanges.length > 60) c.echanges.splice(0, c.echanges.length - 60)
  histo.conversations = histo.conversations.slice(0, 150)
  sauverHisto()
}

function libelle(nom, i) {
  const s = k => (typeof i[k] === 'string' ? i[k] : '')
  const base = p => p.split(/[\\/]/).pop()
  if (nom.startsWith('mcp__pilote__')) {
    if (s('note')) return '🖱 ' + s('note')
    const o = nom.slice(13)
    return '🖱 ' + ({ souris: 'clique', clavier: 'tape au clavier', ecran: 'regarde l’écran', elements: 'lit les boutons', enchainer: 'enchaîne des actions' }[o] || o)
  }
  switch (nom) {
    case 'Bash': case 'PowerShell': return '⌘ ' + (s('description') || s('command').slice(0, 70))
    case 'Read': return '📄 lit ' + base(s('file_path'))
    case 'Edit': case 'Write': return '✏️ modifie ' + base(s('file_path'))
    case 'Grep': return '🔎 cherche « ' + s('pattern') + ' »'
    case 'Glob': return '🔎 cherche des fichiers'
    case 'Agent': case 'Task': return '🤖 agent : ' + s('description')
    case 'WebSearch': return '🌐 cherche : ' + s('query')
    case 'WebFetch': return '🌐 lit une page web'
    case 'Skill': return '🧩 compétence ' + s('skill')
    case 'ToolSearch': return '🧰 charge des outils'
  }
  return '⚙ ' + (s('description') || nom.replace(/^mcp__[^_]+__/, ''))
}

// ce que la voix dit d'une action quand Claude ne l'a pas commentée lui-même (agent pilote surtout)
function phraseOrale(nom, i) {
  const s = k => (typeof i[k] === 'string' ? i[k] : '')
  if (nom.startsWith('mcp__pilote__')) return ''   // Mini (le personnage) annonce déjà ses gestes à voix haute
  switch (nom) {
    case 'Read': return 'Je lis un fichier.'
    case 'Edit': case 'Write': return 'Je modifie un fichier.'
    case 'Grep': case 'Glob': return 'Je cherche dans tes fichiers.'
    case 'Bash': case 'PowerShell': return 'Je lance une petite commande.'
    case 'WebSearch': return 'Je cherche sur internet.'
    case 'WebFetch': return 'Je lis une page internet.'
    case 'Agent': case 'Task': return s('subagent_type').startsWith('pilote') ? 'Mini, à toi de jouer !' : 'Je confie une partie du travail à un assistant.'
  }
  return ''
}

// arrêter la réponse en cours : le moteur est remplacé par un neuf sur la même conversation (rien n'est perdu)
function arreter() {
  if (!occupe) return
  occupe = false
  tuerMoteur()
  lancerMoteur(session.id)
}

let distant = null
function envoyer(m) { if (win && !win.isDestroyed()) win.webContents.send('claude', m); if (distant) distant.diffuser(m) }

// ───────── voix (edge-tts, serveur python persistant) ─────────
let tts = null, ttsN = 0
const ttsAttente = new Map()
function serveurVoix() {
  if (tts) return tts
  tts = spawn(PYTHON, [path.join(HORS_ASAR, 'voix.py')], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } })
  readline.createInterface({ input: tts.stdout }).on('line', l => {
    try { repondreVoix(JSON.parse(l)) } catch { /* ligne illisible */ }
  })
  tts.on('close', () => { tts = null; for (const w of ttsAttente.values()) w.ok(null); ttsAttente.clear() })
  return tts
}
function repondreVoix(r) {
  const w = ttsAttente.get(r.id); if (!w) return
  ttsAttente.delete(r.id)
  noter(`voix #${r.id} ${r.fichier ? 'ok' : 'ERREUR ' + r.erreur}`)
  if (r.fichier) {
    const b = fs.readFileSync(r.fichier); fs.unlink(r.fichier, () => {})
    w.ok(b.toString('base64'))
  } else w.ok(null)
}
const VOIX_EDGE = [
  { id: 'fr-FR-VivienneMultilingualNeural', nom: 'Vivienne', desc: 'Femme · naturelle, chaleureuse' },
  { id: 'fr-FR-RemyMultilingualNeural', nom: 'Rémy', desc: 'Homme · naturel, posé' },
  { id: 'fr-FR-DeniseNeural', nom: 'Denise', desc: 'Femme · claire, classique' },
  { id: 'fr-FR-HenriNeural', nom: 'Henri', desc: 'Homme · grave, classique' },
]
// voix : edge-tts seulement (les voix locales Qwen ont été retirées : trop lourdes pour un outil d'appoint)
const VOIX = [...VOIX_EDGE]
if (!VOIX.some(v => v.id === CONFIG.voix)) { CONFIG.voix = VOIX[0].id; sauverConfig() }
const qwenPret = false
function annulerVoix() { /* rien à annuler côté serveur edge */ }
function sauverConfig() { try { fs.writeFileSync(path.join(DONNEES, 'config.json'), JSON.stringify(CONFIG, null, 2)) } catch { /* rien */ } }

function parler(texte, voix = CONFIG.voix) {
  return new Promise(ok => {
    const id = ++ttsN
    ttsAttente.set(id, { ok }); noter('dire : ' + texte.slice(0, 140))
    serveurVoix().stdin.write(JSON.stringify({ id, texte, voix, debit: CONFIG.debitVoix }) + '\n')
    setTimeout(() => { if (ttsAttente.has(id)) { ttsAttente.delete(id); ok(null) } }, 20000)
  })
}

// ───────── dictée : Win+H (saisie vocale Windows) ─────────
function dictee() {
  const exe = path.join(DONNEES, 'outils', 'winh.exe')
  const lancer = () => execFile(exe, [], () => {})
  if (fs.existsSync(exe)) return lancer()
  fs.mkdirSync(path.dirname(exe), { recursive: true })
  const cs = path.join(DONNEES, 'outils', 'winh.cs')
  fs.writeFileSync(cs, `using System;using System.Runtime.InteropServices;using System.Threading;
static class P{[DllImport("user32.dll")]static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);
static void Main(){Thread.Sleep(60);keybd_event(0x5B,0,0,UIntPtr.Zero);keybd_event(0x48,0,0,UIntPtr.Zero);keybd_event(0x48,0,2,UIntPtr.Zero);keybd_event(0x5B,0,2,UIntPtr.Zero);}}`)
  execFile('C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', ['-nologo', '-target:winexe', `-out:${exe}`, cs], err => { if (!err) lancer() })
}

// ───────── démarrage automatique avec Windows ─────────
function demarrageAuto() {
  if (!app.isPackaged) {
    // en développement : raccourci « electron.exe <dossier> » dans le dossier Démarrage
    const demarrage = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
    const lnk = path.join(demarrage, 'Hey Claude.lnk')
    if (fs.existsSync(lnk)) return
    fs.rmSync(path.join(demarrage, 'Barre Claude.lnk'), { force: true })
    const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk.replace(/'/g, "''")}');$s.TargetPath='${process.execPath.replace(/'/g, "''")}';$s.Arguments='"${DOSSIER.replace(/'/g, "''")}"';$s.WorkingDirectory='${DOSSIER.replace(/'/g, "''")}';$s.WindowStyle=7;$s.Save()`
    execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true }, () => {})
  } else app.setLoginItemSettings({ openAtLogin: true })
}

// ───────── IPC ─────────
ipcMain.on('taille', (_, h) => {
  HAUTEUR = Math.max(120, Math.min(950, h))
  if (!win || !zone) return
  const b = win.getBounds()
  if (b.height !== HAUTEUR) win.setBounds({ x: b.x, y: Math.round(zone.y + zone.height - HAUTEUR), width: LARGEUR, height: HAUTEUR })
})
ipcMain.on('demander', (_, t) => demander(t))
ipcMain.on('ouvrir-lien', (_, u) => { if (typeof u === 'string' && /^https?:\/\//i.test(u)) shell.openExternal(u) })
ipcMain.on('usage', () => { lireUsageCompte() })
// montrer un fichier : l'Explorateur s'ouvre dessus (jamais d'exécution) ; un dossier s'ouvre tel quel
ipcMain.on('montrer-fichier', (_, f) => {
  if (typeof f !== 'string' || !f) return
  const c = path.resolve(CONFIG.dossierTravail, f.trim().replace(/^["']|["']$/g, ''))
  try { if (fs.statSync(c).isDirectory()) shell.openPath(c); else shell.showItemInFolder(c) } catch { if (fs.existsSync(path.dirname(c))) shell.openPath(path.dirname(c)) }
})
// image collée dans la barre (Ctrl+V) : enregistrée en PNG, son chemin est joint à la demande
ipcMain.handle('coller-image', (_, octets) => {
  const dossier = path.join(DONNEES, 'collages'); fs.mkdirSync(dossier, { recursive: true })
  const d = new Date(), z = n => String(n).padStart(2, '0')
  const f = path.join(dossier, `capture ${z(d.getDate())}-${z(d.getMonth() + 1)} ${z(d.getHours())}h${z(d.getMinutes())}m${z(d.getSeconds())}.png`)
  fs.writeFileSync(f, Buffer.from(octets)); return f
})
ipcMain.on('voix-annuler', () => annulerVoix())
ipcMain.on('arreter', () => { arreter(); envoyer({ k: 'fin', arrete: true }) })
ipcMain.on('nouvelle', () => { arreter(); session.id = null; session.conv = null; prechauffer() })
ipcMain.on('memoriser', (_, e) => memoriser(e))
ipcMain.on('demande', (_, q) => { histo.demandes = [q, ...histo.demandes.filter(x => x !== q)].slice(0, 200); sauverHisto() })
ipcMain.handle('historique', () => ({
  conversations: histo.conversations.map(c => ({ cle: c.cle, titre: c.titre, maj: c.maj, n: c.echanges.length, texte: c.echanges.map(e => e.q).join(' ').slice(0, 2000) })),
  demandes: histo.demandes,
  active: session.conv,
}))
function reprendreConversation(cle, maxCaptures = 30) {
  const c = histo.conversations.find(x => x.cle === cle)
  if (!c) return null
  arreter(); session.conv = c.cle; session.id = c.reprise || c.cle; session.derniere = Date.now(); prechauffer()
  return { titre: c.titre, echanges: c.echanges.map(e => ({ q: e.q, r: e.r, fichiers: e.fichiers || [], captures: e.captures.filter(f => fs.existsSync(f)).slice(-maxCaptures).map(f => { try { return { src: vignette(nativeImage.createFromPath(f)), fichier: f } } catch { return null } }).filter(Boolean) })) }
}
ipcMain.handle('conversation', (_, cle) => reprendreConversation(cle))
ipcMain.on('ouvrir-capture', (_, f) => { if (typeof f === 'string' && path.resolve(f).startsWith(path.resolve(CAPTURES))) shell.openPath(f) })
ipcMain.on('cacher', () => cacher())
ipcMain.on('glisse', (_, v) => { glisse = v; if (!v && visible) { win.focus(); app.focus({ steal: true }) } })
// tour de parole avec Mini (le personnage du pilote) : elle ne parle pas pendant Claude, et Claude attend qu'elle ait fini
const DUO_CLAUDE = path.join(os.tmpdir(), 'claude-duo-claude.txt'), DUO_PERSO = path.join(os.tmpdir(), 'claude-duo-perso.txt')
ipcMain.handle('perso-parle', () => { try { return Math.max(0, Number(fs.readFileSync(DUO_PERSO, 'utf8')) - Date.now()) } catch { return 0 } })
ipcMain.on('parle', (_, v) => { parle = v; try { fs.writeFileSync(DUO_CLAUDE, `${v ? 1 : 0} ${Date.now()}`) } catch { /* pas grave */ } noter(`parole ${v}`); if (!v && visible && !occupe && win && !win.isFocused()) setTimeout(() => { if (!parle && !occupe && !win.isFocused()) cacher() }, 6000) })
ipcMain.on('log', (_, t) => noter('page ' + t))
ipcMain.on('dictee', () => dictee())
ipcMain.on('icone', (_, url) => { if (tray) tray.setImage(nativeImage.createFromDataURL(url)) })
ipcMain.handle('voix', (_, t) => parler(t))
ipcMain.handle('config', () => ({ raccourci: raccourciActif, voixActive: CONFIG.voixActive, voix: CONFIG.voix, liste: VOIX, qwenPret }))
ipcMain.handle('voix-essai', (_, id) => {
  const v = VOIX.find(x => x.id === id)
  return parler(`Salut, moi c'est ${v ? v.nom : 'Claude'}. Dis-moi ce que je peux faire pour toi.`, id)
})
ipcMain.on('voix-choisir', (_, id) => { CONFIG.voix = id; sauverConfig() })
ipcMain.on('voix-active', (_, v) => { CONFIG.voixActive = v; sauverConfig() })

let raccourciActif = ''
app.whenReady().then(() => {
  creerFenetre()
  try {
    distant = require('./distant').demarrer({ dossier: DOSSIER, donnees: DONNEES, config: CONFIG, sauverConfig, noter,
      surQuitter: f => app.on('will-quit', f),
      demander: t => demander(t), arreter: () => { arreter(); envoyer({ k: 'fin', arrete: true }) },
      nouvelle: () => { arreter(); session.id = null; session.conv = null; prechauffer() },
      version: () => app.getVersion(), python: () => PYTHON, horsAsar: HORS_ASAR, parler: t => parler(t),
      historique: () => histo.conversations.slice(0, 80).map(c => ({ cle: c.cle, titre: c.titre, maj: c.maj, n: c.echanges.length, active: c.cle === session.conv })),
      conversation: cle => reprendreConversation(cle, 2),
      usage: () => ({ ...usage, contexte: contexteTokens }),
      maj: () => { noter('mise à jour demandée depuis le téléphone'); verifierMaj().then(majSiLibre) } })
  } catch (e) { noter('distant : ' + e) }
  lancerMoteur(null)   // Claude déjà prêt pour la 1re demande
  for (const r of [CONFIG.raccourci, CONFIG.raccourciSecours]) {
    try { if (globalShortcut.register(r, basculer)) { raccourciActif = r; break } } catch { /* raccourci invalide */ }
  }
  tray = new Tray(nativeImage.createEmpty())
  tray.setToolTip(`Hey Claude · ${raccourciActif.replace('Control', 'Ctrl').replace('Space', 'Espace')}`)
  construireMenu = () => tray.setContextMenu(Menu.buildFromTemplate([
    ...(majPrete ? [{ label: `✨ Installer la nouvelle version (${majPrete.v})`, click: installerMaj }, { type: 'separator' }] : []),
    { label: `Ouvrir (${raccourciActif.replace('Control', 'Ctrl').replace('Space', 'Espace')})`, click: montrer },
    { label: 'Choisir la voix…', click: () => { montrer(); setTimeout(() => win.webContents.send('panneau-voix'), 350) } },
    { label: 'Nouvelle conversation', click: () => { arreter(); session.id = null; session.conv = null; prechauffer() } },
    { label: "Petit Claude à l'ouverture", type: 'checkbox', checked: CONFIG.coucou !== false, click: m => { CONFIG.coucou = m.checked; sauverConfig() } },
    { type: 'separator' },
    { label: 'Copier le lien du téléphone', click: () => { const { clipboard } = require('electron'); clipboard.writeText(distant.lien()) } },
    { label: 'Quitter', click: () => app.quit() },
  ]))
  construireMenu()
  setTimeout(verifierMaj, 30000); setInterval(verifierMaj, 30 * 60 * 1000)
  tray.on('click', montrer)
  installation().catch(err => noter('installation : ' + err)).finally(() => { serveurVoix() })
  demarrageAuto()
  nettoyerCaptures()
  preparerPerso().catch(err => noter('personnage : ' + err))
  preparerContexte().catch(err => noter('contexte : ' + err))
  if (process.argv.includes('--ouvrir')) win.webContents.once('did-finish-load', () => setTimeout(montrer, 300))
})
// ───────── à l'ouverture (Ctrl+Espace) : le petit personnage Claude (overlay du plugin pilote) sort de la barre et dit « Hey ! » ─────────
let persoExe = '', persoVoix = ''
async function preparerPerso() {
  const hooks = path.join(app.isPackaged ? process.resourcesPath : DOSSIER, 'plugins', 'pilote', 'hooks')
  const cs = path.join(hooks, 'overlay.cs')
  if (!fs.existsSync(cs)) return
  const st = fs.statSync(cs)
  const dos = path.join(DONNEES, 'intro')
  const exe = path.join(dos, `overlay-${st.size}-${Math.round(st.mtimeMs)}.exe`)
  if (!fs.existsSync(exe)) {
    fs.mkdirSync(dos, { recursive: true })
    for (const f of fs.readdirSync(dos)) if (/^overlay-.*\.exe$/.test(f)) try { fs.unlinkSync(path.join(dos, f)) } catch { /* encore ouvert */ }
    const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    await new Promise((ok, ko) => execFile(csc, ['-nologo', '-optimize', '-platform:x64', '-target:winexe', '-codepage:65001',
      `-out:${exe}`, '-r:System.Drawing.dll', '-r:System.Windows.Forms.dll', cs], { windowsHide: true, timeout: 120000 },
      (err, out) => err ? ko(new Error(String(out || err).slice(0, 400))) : ok()))
  }
  persoExe = exe; persoVoix = path.join(hooks, 'voix')
}
let posLogo = null   // position du logo dans la fenêtre une fois la barre déployée (mesurée une fois)
function coucou() {
  if (!persoExe || CONFIG.coucou === false) return
  const lancer = ([x, y]) => {
    if (!visible) return
    const b = win.getBounds()
    // il sort du logo de la barre (pixels réels de l'écran : l'overlay est DPI-aware)
    const p = screen.dipToScreenPoint({ x: Math.round(b.x + x), y: Math.round(b.y + y) })
    spawn(persoExe, ['--coucou', persoVoix, String(p.x), String(p.y)], { detached: true, stdio: 'ignore' }).unref()
  }
  if (posLogo) return lancer(posLogo)
  // première fois : on attend la fin du déploiement de la barre pour mesurer le logo
  win.webContents.executeJavaScript(`new Promise(ok => setTimeout(() => { const r = document.getElementById('orbe').getBoundingClientRect(); ok([r.left + r.width / 2, r.top]) }, 650))`)
    .then(pos => { posLogo = pos; lancer(pos) }).catch(err => noter('coucou : ' + err))
}

// ───────── mises à jour : nouvelle release GitHub → téléchargée en silence, installée en un clic ─────────
const DEPOT = 'sousou34game/hey-claude'
let majPrete = null, construireMenu = () => {}
const plusRecente = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false }
async function verifierMaj() {
  if (!app.isPackaged || majPrete) return
  try {
    const h = { 'User-Agent': 'hey-claude', Accept: 'application/vnd.github+json' }
    const r = await fetch(`https://api.github.com/repos/${DEPOT}/releases/latest`, { headers: h })
    if (!r.ok) return
    const j = await r.json(), v = String(j.tag_name || '').replace(/^v/, '')
    if (!plusRecente(v, app.getVersion())) return
    const a = (j.assets || []).find(x => /\.exe$/i.test(x.name))
    if (!a) return
    const dest = path.join(os.tmpdir(), a.name)
    if (!fs.existsSync(dest) || fs.statSync(dest).size !== a.size) {
      const d = await fetch(a.browser_download_url, { headers: { 'User-Agent': 'hey-claude' } })
      if (!d.ok) return
      fs.writeFileSync(dest + '.part', Buffer.from(await d.arrayBuffer()))
      if (fs.statSync(dest + '.part').size !== a.size) return
      fs.renameSync(dest + '.part', dest)
    }
    majPrete = { v, exe: dest }
    noter('mise à jour prête : ' + v)
    construireMenu()
    if (Notification.isSupported()) {
      const n = new Notification({ title: `Hey Claude ${v} est prête`, body: 'Clique ici pour l’installer (quelques secondes, Hey Claude redémarre tout seul).', icon: path.join(DOSSIER, 'build', 'icon.png') })
      n.on('click', installerMaj); n.show()
    }
  } catch (err) { noter('mise à jour : ' + err) }
}
// installée toute seule dès que Hey Claude ne sert pas (personne n'a à cliquer, surtout sur Shadow)
function majSiLibre() {
  if (!majPrete || occupe || visible || Date.now() - session.derniere < 90000) return
  noter('mise à jour automatique (Hey Claude libre)'); installerMaj()
}
setInterval(majSiLibre, 60000)
function installerMaj() {
  if (!majPrete) return
  noter('installation de la mise à jour ' + majPrete.v)
  // installeur NSIS silencieux ; --force-run relance Hey Claude une fois installé
  spawn(majPrete.exe, ['/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref()
  setTimeout(() => app.quit(), 300)
}

// ───────── premier lancement (version installée) : voix + plugins econome et pilote ─────────
let PYTHON = 'python'
function lancer(cmd, args, ms = 300000) {
  return new Promise(ok => execFile(cmd, args, { windowsHide: true, timeout: ms, maxBuffer: 1 << 24 }, (err, out, errs) => ok({ ok: !err, out: String(out || ''), err: String(errs || err || '') })))
}
async function installation() {
  // 1) Python + edge-tts pour la voix
  for (const py of ['python', 'py']) {
    const r = await lancer(py, ['-c', 'import sys; print(sys.version)'], 20000)
    if (r.ok && /^3\./.test(r.out.trim())) { PYTHON = py; break }
  }
  if (!(await lancer(PYTHON, ['-c', 'import edge_tts'], 20000)).ok) {
    noter('installation : edge-tts')
    const r = await lancer(PYTHON, ['-m', 'pip', 'install', '--user', '--quiet', 'edge-tts'])
    noter(r.ok ? 'edge-tts installé' : 'edge-tts : échec ' + r.err.slice(0, 300))
    if (tts) { tts.kill(); tts = null }
  }
  // 2) plugins econome + pilote (livrés avec l'app), seulement s'ils ne sont pas déjà là
  if (!app.isPackaged) return
  // nouvelle version de l'app : les plugins livrés sont plus récents → mise à jour de ceux déjà installés
  if (CONFIG.pluginsInstalles && CONFIG.pluginsVersion !== app.getVersion()) {
    const claude = cheminClaude()
    fs.cpSync(path.join(process.resourcesPath, 'plugins'), path.join(DONNEES, 'plugins'), { recursive: true, force: true })
    const m = await lancer(claude, ['plugin', 'marketplace', 'update', 'claude-barre'], 120000)
    noter('marketplace mise à jour : ' + (m.ok ? 'ok' : m.err.slice(0, 200)))
    for (const n of ['econome', 'pilote']) {
      const r = await lancer(claude, ['plugin', 'update', `${n}@claude-barre`], 180000)
      noter(`plugin ${n} : ` + (r.ok ? 'mis à jour' : r.err.slice(0, 200)))
    }
    CONFIG.pluginsVersion = app.getVersion(); sauverConfig()
    return
  }
  if (CONFIG.pluginsInstalles) return
  const claude = cheminClaude()
  const liste = await lancer(claude, ['plugin', 'list', '--json'], 60000)
  if (!liste.ok) { noter('plugins : Claude Code introuvable (' + liste.err.slice(0, 200) + ')'); return }
  let deja = []
  try { deja = JSON.parse(liste.out).map(p => String(p.id).split('@')[0]) } catch { /* rien */ }
  const manquants = ['econome', 'pilote'].filter(n => !deja.includes(n))
  if (manquants.length) {
    const cible = path.join(DONNEES, 'plugins')
    fs.cpSync(path.join(process.resourcesPath, 'plugins'), cible, { recursive: true, force: true })
    const m = await lancer(claude, ['plugin', 'marketplace', 'add', cible], 120000)
    noter('marketplace : ' + (m.ok ? 'ok' : m.err.slice(0, 300)))
    for (const n of manquants) {
      const r = await lancer(claude, ['plugin', 'install', `${n}@claude-barre`], 180000)
      noter(`plugin ${n} : ` + (r.ok ? 'installé' : r.err.slice(0, 300)))
    }
  }
  CONFIG.pluginsInstalles = true; CONFIG.pluginsVersion = app.getVersion(); sauverConfig()
}

app.on('second-instance', () => montrer())
app.on('will-quit', () => { globalShortcut.unregisterAll(); quitter = true; tuerMoteur(); if (tts) tts.kill() })
app.on('window-all-closed', e => e.preventDefault())
