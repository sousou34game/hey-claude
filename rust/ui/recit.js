'use strict'
// Hey Claude — le récit : ce que fait Claude, dit avec des mots de tous les jours.
// Ni nom de fichier, ni commande, ni ligne de code : ça, c'est dans les coulisses.

let coulisses = localStorage.coulisses === '1'

const MATIERES = {
  page: ['la page', 'Je regarde comment la page est faite', 'Je construis la page', 'J’ajuste la page'],
  style: ['l’apparence', 'Je regarde l’apparence', 'J’habille la page', 'Je retouche l’apparence'],
  programme: ['le mécanisme', 'Je regarde comment ça marche', 'Je fabrique le mécanisme', 'J’améliore le mécanisme'],
  reglages: ['les réglages', 'Je regarde les réglages', 'Je prépare les réglages', 'Je change un réglage'],
  notes: ['les notes', 'Je relis les notes', 'J’écris les notes', 'Je complète les notes'],
  souvenir: ['mes souvenirs', 'Je me rappelle ce que tu m’as dit', 'Je retiens ce que tu m’as dit', 'Je mets mes souvenirs à jour'],
  essai: ['un essai', 'Je relis un essai', 'Je prépare un essai', 'J’améliore un essai'],
  image: ['une image', 'Je regarde une image', 'Je dessine une image', 'Je retouche une image'],
  tableau: ['le tableau', 'Je lis le tableau', 'Je remplis le tableau', 'Je corrige le tableau'],
  document: ['le document', 'Je lis le document', 'J’écris le document', 'Je corrige le document'],
}
const PAR_EXTENSION = Object.fromEntries(Object.entries({
  page: 'html htm vue svelte jsx tsx astro php', style: 'css scss sass less',
  programme: 'js mjs cjs ts py rs cs lua luau go java kt swift c h cpp hpp rb sh ps1 psm1 bat cmd sql glsl gd',
  reglages: 'json jsonc toml yaml yml ini cfg conf env xml plist lock', notes: 'md mdx txt', image: 'png jpg jpeg webp gif svg bmp ico', tableau: 'csv tsv xlsx xls',
}).flatMap(([m, l]) => l.split(' ').map(x => [x, m])))
function matiere(chemin) {
  const c = String(chemin || ''), n = nomFichier(c)
  if (/^(?:claude|memory|agents)\.md$/i.test(n) || /[\\/]memory[\\/]/i.test(c)) return 'souvenir'
  const m = PAR_EXTENSION[extension(c)] || 'document'
  return m === 'programme' && /(?:^|[._-])(?:tests?|specs?|essais?)(?:[._-]|$)|[\\/](?:tests?|essais[\w-]*)[\\/]/i.test(n + c.slice(0, -n.length)) ? 'essai' : m
}

// une commande : ce qu'elle est en train de faire, vu de loin
const SORTES = [
  ['essai', /\b(?:essa[iy]\w*|test\w*|vérifi\w*|contrôl\w*|mesur\w*|captur\w*|photograph\w*)/i, /\b(?:cargo (?:test|clippy|check)|npm (?:run )?test|pytest|jest|vitest|playwright|node --check|eslint|unittest)\b/],
  ['recupere', /\b(?:télécharg\w*|récupér\w*|install\w*|download\w*)/i, /\b(?:npm (?:i|install|ci)|pip3? install|curl|wget|winget|git (?:clone|pull|fetch)|cargo add|Invoke-WebRequest)\b/],
  ['assemble', /\b(?:constru\w*|compil\w*|assembl\w*|build\w*|génér\w*|rendu|encod\w*|export\w*)/i, /\b(?:cargo (?:build|run)|npm run build|tsc|vite|webpack|make|ffmpeg|blender|tauri|esbuild)\b/],
  ['range', /\b(?:rang\w*|copi\w*|déplac\w*|sauvegard\w*|enregistr\w*|renomm\w*|nettoy\w*|commit\w*|cré\w* (?:le|un) dossier)/i, /(?:^|[;&|]\s*)(?:git (?:add|commit|push|mv)|mv|cp|mkdir|Move-Item|Copy-Item)\b/],
  ['cherche', /\b(?:cherch\w*|trouv\w*|repér\w*|list\w*|find|search)/i, /(?:^|[;&|]\s*)(?:grep|rg|find|ls|Get-ChildItem)\b/],
  ['lit', /\b(?:lire|lis|relire|voir|regard\w*|affich\w*|état|show|read|check)\b/i, /(?:^|[;&|]\s*)(?:cat|sed -n|head|tail|git (?:status|diff|log|show)|Get-Content)\b/],
]
function sorteDe(w) {
  if (w._sorte && w.pret) return w._sorte
  const e = w.entree || {}, d = e.description || w.titre || '', c = e.command || ''
  const s = (SORTES.find(x => x[1].test(d)) || SORTES.find(x => x[2].test(c)) || ['machine'])[0]
  return w._sorte = s
}
const COMMANDES = {
  essai: ['J’essaie pour de vrai', 'Essai terminé'], recupere: ['Je récupère ce qu’il me faut', 'C’est arrivé'], assemble: ['J’assemble tout', 'C’est assemblé'],
  range: ['Je range à sa place', 'C’est rangé'], cherche: ['Je cherche le bon endroit', 'J’ai fait le tour'], lit: ['Je regarde où on en est', 'J’ai vu'], machine: ['L’ordinateur travaille pour moi', 'C’est fait'],
}
// une description n'est montrée que si elle se comprend : pas de chemin, de fichier ni d'option dedans
const claire = d => { d = String(d || '').replace(/`/g, '').trim(); return d && d.length < 90 && !/[\\/{}<>|$=_]|\w\.\w|(?:^|\s)--?\w/.test(d) ? d[0].toUpperCase() + d.slice(1) : '' }
const combien = (n, un, des) => n === 1 ? `1 ${un}` : `${n} ${des}`
const pages = n => { const p = Math.max(1, Math.round(n / 45)); return p === 1 ? 'environ une page' : `environ ${p} pages` }
const trouves = w => { const s = String(w.sortie || ''); return /^(?:No (?:matches|files)|Aucun)/i.test(s.trim()) ? 0 : s.split('\n').filter(x => x.trim() && !/^(?:Found \d+|\[|\(Results)/.test(x)).length }
const lignesDe = s => String(s || '').split('\n').length
const sitesDe = w => [...new Set([...String(w.sortie || '').matchAll(/"url":"((?:\\.|[^"\\])*)"/g)].map(m => site(m[1])))].filter(Boolean)
function reussis(w) { const s = String(w.sortie || ''), n = re => [...s.matchAll(re)].reduce((a, m) => a + Number(m[1]), 0); return { ok: n(/\b(\d+) (?:passed|réussis?)\b/gi), ko: n(/\b(\d+) (?:failed|échoués?|ratés?)\b/gi) } }

// { decor, titre, fait } : le décor à jouer, la grande phrase, le petit fait vrai dessous
function recit(w) {
  const e = w.entree || {}, f = e.file_path || e.notebook_path, m = matiere(f), M = MATIERES[m], fini = !!w.fin && !w.derriere, rate = !!w.erreur
  switch (w.genre) {
    case 'lit': return { decor: 'lit', m, titre: rate ? 'Je ne l’ai pas trouvé, je continue' : f ? M[1] : 'J’ouvre un document', fait: w.sortie && !rate ? pages(lignesDe(w.sortie)).replace(/^e/, 'E') : '' }
    case 'ecrit': return { decor: 'fabrique', m, titre: f ? M[2] : 'Je prépare quelque chose de neuf', fait: e.content ? (fini ? pages(lignesDe(e.content)).replace(/^e/, 'E') : 'Déjà ' + pages(lignesDe(e.content))) : '' }
    case 'modif': { const n = w.patch ? w.patch.length : retouches(w).length; return { decor: 'retouche', m, titre: rate ? 'Ça ne s’emboîte pas, je recommence' : f ? M[3] : 'Je prépare une retouche', fait: fini && n && !rate ? combien(n, 'endroit changé', 'endroits changés') : '' } }
    case 'cherche': { const n = trouves(w); return { decor: 'cherche', n: w.sortie ? n : -1, titre: !fini && !w.sortie ? 'Je cherche le bon endroit' : n ? (n === 1 ? 'Trouvé' : 'J’ai trouvé') : 'Rien ici, je cherche ailleurs', fait: w.sortie && n ? (w.nom === 'Glob' ? combien(n, 'document', 'documents') : `À ${combien(n, 'endroit', 'endroits')}`) : '' } }
    case 'web': { const l = sitesDe(w); return { decor: 'internet', sites: l, titre: l.length ? `J’ai trouvé ${combien(l.length, 'site', 'sites')}` : 'Je cherche sur internet', fait: e.query ? `« ${enBref(e.query, 70)} »` : '' } }
    case 'page': return { decor: 'page', site: site(e.url), titre: rate ? 'Ce site ne répond pas' : e.url ? `Je lis ${site(e.url)}` : 'J’ouvre un site', fait: '' }
    case 'assistant': return { decor: 'aide', titre: fini ? 'Mon assistant a fini' : 'Je me fais aider', fait: claire(e.description) }
    case 'pensee': return { decor: 'pense', titre: fini ? 'J’ai réfléchi' : 'Je réfléchis', fait: '' }
    case 'ecran': { const g = w.gestes && w.gestes.length && w.gestes[w.gestes.length - 1].t; return { decor: 'ecran', titre: g && !fini ? g : fini ? 'J’ai regardé ton écran' : 'Je regarde ton écran', fait: '' } }
    case 'film': return { decor: 'essai', titre: titreDe(w), fait: '' }
    case 'fin': return bilanDit(w.t)
    case 'commande': {
      const s = sorteDe(w), [vif, fin] = COMMANDES[s], dit = claire(e.description || w.titre)
      if (rate) return { decor: s === 'lit' || s === 'cherche' ? s : s === 'machine' ? 'retouche' : s, m: 'programme', n: 0, rate, titre: 'Ça coince, je regarde pourquoi', fait: dit }
      const r = s === 'essai' && fini ? reussis(w) : null
      if (r && r.ko) return { decor: 'essai', rate: true, titre: 'Tout ne passe pas encore', fait: `${combien(r.ok, 'essai réussi', 'essais réussis')}, ${combien(r.ko, 'raté', 'ratés')}` }
      if (r && r.ok) return { decor: 'essai', ok: true, titre: 'Tout passe', fait: combien(r.ok, 'essai réussi', 'essais réussis') }
      return { decor: s, m: 'document', n: s === 'cherche' && w.sortie ? trouves(w) : -1, ok: fini, titre: fini ? fin : vif, fait: dit }
    }
  }
  return /TaskOutput|BashOutput/.test(w.nom) ? { decor: 'machine', titre: 'J’attends que ça finisse', fait: '' } : { decor: 'pense', titre: 'Je prépare la suite', fait: '' }
}
// la demande est finie : ce qui a été fait, en une ligne
function bilanDit(t) {
  const u = g => new Set(t.travaux.filter(w => w.genre === g && !w.erreur).map(w => (w.entree.file_path || w.rang))).size
  const neufs = u('ecrit'), touches = u('modif'), lus = u('lit'), essais = t.travaux.filter(w => w.genre === 'commande' && !w.erreur && sorteDe(w) === 'essai').length, net = u('web') + u('page')
  const l = [neufs && combien(neufs, 'création', 'créations'), touches && combien(touches, 'retouche', 'retouches'), essais && combien(essais, 'essai', 'essais'), lus && combien(lus, 'document lu', 'documents lus'), net && combien(net, 'recherche sur internet', 'recherches sur internet')].filter(Boolean).slice(0, 3)
  return { decor: 'fin', ok: t.etat === 'fini', titre: t.etat === 'erreur' ? 'Je me suis arrêté là' : t.etat === 'arrete' ? 'Arrêté' : 'C’est fini', fait: l.join(', ') }
}
const dire = w => recit(w).titre

// ───────── l'histoire : ce qui a été fait, regroupé, sans signes ni chiffres de développeur ─────────
// une action notée telle quelle par le moteur (« lit horde.js ») : la même chose, en clair
function enClair(a) {
  a = String(a || '').trim(); let m
  if (coulisses || !a) return a
  if (/^(?:lit|lit les|lit l’)\s*(?:l’écran|les boutons)$|^regarde l’écran$/.test(a)) return 'Je regarde ton écran'
  if (/^lit une page web$/.test(a)) return 'Je lis un site'
  if ((m = a.match(/^lit (\S.*\.\w+)$/))) return MATIERES[matiere(m[1])][1]
  if ((m = a.match(/^modifie (\S.*)$/))) return MATIERES[matiere(m[1])][3]
  if (/^cherche :/.test(a)) return 'Je cherche sur internet'
  if (/^cherche (?:«|des fichiers)/.test(a)) return 'Je cherche le bon endroit'
  if (/^agent\b/.test(a)) return 'Je me fais aider'
  if (/^(?:charge des outils|compétence\b)/.test(a) || /^[A-Z]\w*[a-z][A-Z]\w*$/.test(a)) return 'Je prépare la suite'
  return claire(a) || 'L’ordinateur travaille pour moi'
}
const clairs = l => l.map(enClair).filter((x, i, t) => x && x !== t[i - 1])
// les fichiers de la fin : ceux qui servent à l'utilisateur d'abord, la mécanique repliée
const TECHNIQUES = ['programme', 'style', 'reglages', 'essai', 'souvenir']
function cartes(l) {
  const c = f => carteFichier(f.chemin, f.cree ? 'créé' : 'modifié'), t = coulisses ? [] : l.filter(f => TECHNIQUES.includes(matiere(f.chemin))), v = l.filter(f => !t.includes(f))
  return v.map(c).join('') + (t.length ? `<details class="gestes techniques"><summary>${t.length > 1 ? `Voir les ${t.length} fichiers techniques` : 'Voir le fichier technique'}</summary><div class="fichiers">${t.map(c).join('')}</div></details>` : '')
}

const GROUPES = { lit: n => `Lu ${combien(n, 'document', 'documents')}`, cherche: n => n > 1 ? `Cherché à ${n} reprises` : 'Cherché le bon endroit', pense: () => 'Réfléchi', internet: n => `Cherché ${n > 1 ? n + ' fois ' : ''}sur internet`, page: n => `Lu ${combien(n, 'site', 'sites')}`, essai: n => `Fait ${combien(n, 'essai', 'essais')}`, recupere: () => 'Récupéré ce qu’il fallait', assemble: () => 'Assemblé le tout', range: () => 'Rangé', machine: () => 'Fait travailler l’ordinateur', aide: n => `Demandé de l’aide${n > 1 ? ` ${n} fois` : ''}`, ecran: () => 'Regardé l’écran' }
function histoire(t, la) {
  const g = []
  for (const w of [...faits(t), ...t.films].sort((a, b) => a.rang - b.rang)) {
    if (w.sous) continue
    const r = recit(w), vit = enRoute(w) && (t.etat === 'cours' || w.derriere), cle = w.genre === 'film' ? 'film' + w.rang : r.decor + (GROUPES[r.decor] ? '' : r.m || ''), d = g[g.length - 1]
    if (d && d.cle === cle && !vit && !d.vit) { d.l.push(w); d.r = r } else g.push({ cle, r, vit, l: [w] })
  }
  return g.map(({ r, vit, l }) => {
    const w = l[l.length - 1], i = w.affiche ? { src: w.affiche } : w.images[w.images.length - 1], ici = l.some(x => x === la || (la && x.images.includes(la)))
    const nom = w.genre === 'film' ? 'Vidéo de l’essai' : vit ? r.titre : l.length === 1 && w.genre === 'commande' && !w.erreur && r.fait ? claire((w.entree || {}).description || w.titre) || r.fait: GROUPES[r.decor] ? GROUPES[r.decor](l.length) : r.decor === 'fabrique' ? `Créé ${MATIERES[r.m][0]}` : r.decor === 'retouche' ? `Retouché ${MATIERES[r.m][0]}` : r.titre
    return `<button type="button" class="ligne clair${vit ? ' vit' : ''}${ici ? ' la' : ''}" data-travail="${w.rang}"><i>${i ? `<img src="${echapper(i.src)}" alt="">` : `<u class="${w.erreur ? 'mal' : ''}"></u>`}</i><span>${typo(echapper(nom))}</span><small>${vit ? chrono(w.depuis || w.debut, 3) : ''}</small></button>`
  }).join('')
}

// ───────── le voyage : toute la demande vue de loin. Une halte par chose à faire, sinon par étape franchie ─────────
const MINIATURES = { style: 'page', image: 'page', souvenir: 'notes', tableau: 'notes', document: 'notes' }, PAR_COMMANDE = { recupere: 'cubes', assemble: 'cubes', range: 'cubes', lit: 'notes', machine: 'programme' }
const POIDS = ['', 'notes', 'cherche', 'net', 'ecran', 'cubes', 'essai', 'reglages', 'programme', 'page']
function sorteChose(w) {
  const e = w.entree || {}
  if (w.genre === 'film') return 'essai'
  if (w.genre === 'ecrit' || w.genre === 'modif') { const m = matiere(e.file_path || e.notebook_path); return MINIATURES[m] || m }
  if (w.genre === 'commande') { const s = sorteDe(w); return PAR_COMMANDE[s] || s }
  return { web: 'net', page: 'net', cherche: 'cherche', ecran: 'ecran', lit: 'notes', assistant: 'programme' }[w.genre] || ''
}
function voyage(t) {
  const cours = t.etat === 'cours', l = etapes(t), plan = t.plan.length > 1, ici = iciPlan(t); let H
  if (plan) H = t.plan.map((p, i) => ({ nom: p.t, etat: p.fait ? 'fait' : cours && i === ici ? 'ici' : 'apres', segs: l.filter(s => s.p === i || (i === 0 && s.p < 0)) }))
  else {
    if (!l.length) return null
    const de = Math.floor((l.length - 1) / 5) * 5, x = l.slice(de, de + 5); H = x.map((s, i) => ({ nom: nomEtape(s), etat: cours && de + i === l.length - 1 ? 'ici' : 'fait', segs: [s] })); while (H.length < 5) H.push({ nom: '', etat: '', segs: [] }); H.de = de
  }
  const quand = (w, s) => s.debut && w.debut >= s.debut - 400 && (!s.fin || w.debut < s.fin - 400)
  for (const h of H) {
    const i = H.indexOf(h), de = x => plan && x.etape >= 0 ? x.etape === i : h.segs.some(s => quand(x, s)), w = t.travaux.filter(de), f = t.films.filter(de), film = f.filter(x => x.fin).pop(), im = [...w.flatMap(x => x.images), ...t.captures.filter(x => !x.w && plan && de(x))].sort((a, b) => a.rang - b.rang).pop()
    h.voir = film || im || null; h.image = film ? film.affiche : im ? im.src : ''
    h.sorte = POIDS[Math.max(0, ...[...w, ...f].map(x => POIDS.indexOf(sorteChose(x))))] || 'notes'; delete h.segs
  }
  const n = e => H.filter(h => h.etat === e).length, faites = n('fait'), apres = n('apres'), la = H.find(h => h.etat === 'ici'), m = (x, a, b) => x && `${x} ${x > 1 ? b : a}`
  return { decor: 'voyage', m: plan ? 'p' + H.length : 'e' + H.de, st: H, avant: tours.indexOf(t), fini: t.etat === 'fini', ok: t.etat === 'fini', titre: la ? la.nom : t.etat === 'fini' ? 'Tout est fait' : 'Je m’en occupe',
    fait: plan ? [m(faites, 'faite', 'faites'), la && '1 en cours', m(apres, 'à venir', 'à venir')].filter(Boolean).join(', ') : cours ? `Étape ${l.length}` : m(l.length, 'étape', 'étapes'), trace: H.map(h => h.etat + h.sorte + (h.image ? h.image.length : 0) + h.nom).join('/') }
}
// petit mode : la vue d'ensemble revient au départ, à chaque halte, puis de temps en temps ; le reste, c'est la scène du moment
function vueDEnsemble(t) {
  const v = voyage(t); if (!v || v.st.filter(h => h.etat).length < 2) return null
  const now = Date.now(), ici = v.m + v.st.findIndex(h => h.etat === 'ici'), x = t.ensemble || (t.ensemble = { ici: '', jusqua: 0 })
  if (x.ici !== ici) { x.ici = ici; if (t.plan.length > 1) x.jusqua = now + 5200 }
  if (now > x.jusqua + 22000) x.jusqua = now + 5200
  clearTimeout(x.minuteur); const W = F; x.minuteur = setTimeout(() => { if (t.etat === 'cours') avec(W, dessiner) }, (now < x.jusqua ? x.jusqua : x.jusqua + 22000) - now + 60)
  return now < x.jusqua ? v : null
}
