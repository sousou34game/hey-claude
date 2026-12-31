// Analyse statique hors ligne. Aucune exécution du projet ni de ses dépendances.
// Le parseur Babel 7.29.11 est distribué sous licence MIT (vendor/LICENSE-babel.txt).
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const ext = ['.ts','.tsx','.js','.jsx','.mjs','.cjs','.mts','.cts']
const tables = ['.csv','.tsv','.txt']
const interdit = /^(?:\.|node_modules$|vendor$|appdata$|dist$|build$|target$|con$|prn$|aux$|nul$|com\d$|lpt\d$)|(?:secret|credential|private|passwd|password|token|keychain|authentic|\.env\b|\.min\.)/i
function cibler(dossier, fichier, mots, orienter=false, meta={}) {
  const racine = fs.realpathSync(dossier)
  if (path.parse(racine).root === racine || !Array.isArray(mots) || fs.lstatSync(dossier).isSymbolicLink()) return ''
  const valides = new Set(mots.slice(0,40))
  // Plusieurs chemins explicites, sans résolution par homonymie. Une seule enveloppe
  // pour tous les fichiers. Au moindre doute, on laisse les outils faire la lecture.
  const ensemble=Array.isArray(fichier)
  const comparer=ensemble && fichier.length===2 && fichier.every(n=>typeof n==='string' && ext.includes(path.extname(n))) && fichier[0].toLowerCase()!==fichier[1].toLowerCase()
  if (ensemble && !comparer) {
    if (!fichier.length || fichier.length>4 || fichier.some(n=>typeof n!=='string') || new Set(fichier).size!==fichier.length) return ''
    const docs=fichier.filter(f=>f.endsWith('.md')), data=fichier.filter(f=>tables.includes(path.extname(f)))
    if (docs.length>1 || data.length>3 || docs.length+data.length!==fichier.length) return ''
    if (!data.length && (mots.length || docs[0]!=='README.md')) return ''
  } else if (!comparer && typeof fichier!=='string') return ''
  const git = fs.existsSync(path.join(racine,'.git'))
  if (!ensemble && git && !fichier.includes('/') && /^[\w.-]+$/.test(fichier) && !fs.existsSync(path.join(racine,fichier))) {
    // Seulement les chemins suivis. Une ambiguïté laisse la recherche à Claude.
    const r=spawnSync('git',['-c','core.fsmonitor=false','ls-files','-z','--',':(glob)**/'+fichier],{cwd:racine,windowsHide:true,timeout:400,maxBuffer:64000})
    const candidats=r.status===0 ? r.stdout.toString('utf8').split('\0').filter(Boolean) : []
    if (candidats.length!==1) return ''
    fichier=candidats[0]
  }
  const vus = new Map(), extraits = []
  let restant = 5200
  function sur(nom) {
    if (!nom || nom.length>220 || ![...ext,...tables,...(ensemble ? ['.md'] : [])].includes(path.extname(nom))) return false
    let p = racine
    for (const partie of nom.split('/')) {
      if (!/^[\p{L}0-9._-]+$/u.test(partie) || interdit.test(partie) || partie.endsWith('.')) return false
      p = path.join(p,partie)
      if (!fs.existsSync(p) || fs.lstatSync(p).isSymbolicLink()) return false
    }
    const s = fs.statSync(p)
    if (!s.isFile() || s.nlink!==1 || s.size>350000 || path.relative(racine,fs.realpathSync(p)) !== nom.split('/').join(path.sep)) return false
    if (git && spawnSync('git',['-c','core.fsmonitor=false','check-ignore','-q','--',nom],{cwd:racine,windowsHide:true,timeout:400,stdio:'ignore'}).status!==1) return false
    return true
  }
  function importer(nom, source) {
    if (!/^\.\/[\p{L}\d._/-]+$/u.test(source) || source.includes('..')) return
    if (path.extname(source) && !ext.includes(path.extname(source))) return
    const base = (nom.includes('/') ? nom.slice(0,nom.lastIndexOf('/')+1) : '')+source.slice(2)
    const choix = path.extname(base) ? [base] : ext.flatMap(e=>[base+e,base+'/index'+e])
    const trouves = choix.filter(x=>fs.existsSync(path.join(racine,x)))
    if (trouves.length===1 && sur(trouves[0])) return trouves[0]
  }
  function analyser(nom) {
    if (vus.has(nom)) return vus.get(nom)
    if (vus.size>=3 || !sur(nom)) return
    const code = fs.readFileSync(path.join(racine,nom),'utf8')
    if (code.length>350000 || /[\u0000\uFFFD]|-----BEGIN .*PRIVATE|(?:api[_-]?key|password|secret|(?:access[_-]?)?token|authorization|passwd|private[_-]?key)["']?\s*[:=]|bearer\s+\S+|(?:sk-|ghp_)[\w-]{15,}/i.test(code)) return
    const plugins=[]
    if (/\.[cm]?tsx?$/.test(nom)) plugins.push('typescript')
    if (/x$/.test(nom)) plugins.push('jsx')
    const {program:{body}} = require('./vendor/babel.cjs').parse(code,{sourceType:'unambiguous',plugins,attachComment:false})
    const defs=new Map(), imports=new Map(), exposes=new Map(), relais=new Map()
    let externe=false, imperatif=false
    for (const ligne of body) {
      if (ligne.type==='ImportDeclaration' || ligne.source || ligne.type==='ExportAllDeclaration') externe=true
      if (ligne.type==='ExportNamedDeclaration' && ligne.exportKind!=='type') for (const spec of ligne.specifiers) {
        if (spec.type!=='ExportSpecifier' || spec.exportKind==='type' || !spec.exported.name || !spec.local.name) continue
        relais.set(spec.exported.name,{ligne,source:ligne.source?.value,nom:spec.local.name})
      }
      if (ligne.type==='ImportDeclaration') for (const s of ligne.specifiers) {
        if (s.type==='ImportSpecifier' || s.type==='ImportDefaultSpecifier')
          imports.set(s.local.name,{ligne,source:ligne.source.value,nom:s.imported?.name || 'default'})
      }
      const d = ligne.declaration || ligne
      // Une affectation, un branchement ou un appel de module peut modifier
      // une valeur après sa déclaration. Dans le doute, ne pas isoler l'initialiseur.
      if (!/^(?:\w*Declaration|EmptyStatement)$/.test(d.type) || (d.type==='VariableDeclaration' && d.kind!=='const')) imperatif=true
      const noms = d.declarations?.map(x=>x.id.name) || [d.id?.name]
      for (const id of noms.filter(Boolean)) {
        defs.set(id,ligne)
        if (ligne.type==='ExportNamedDeclaration') exposes.set(id,ligne)
      }
      if (ligne.type==='ExportDefaultDeclaration') exposes.set('default',ligne)
    }
    const autonome=!externe && !/\b(?:require|import)\s*\(|\b(?:module\.exports|exports\.|process\.env)\b/.test(code)
    const module={nom,code,defs,imports,exposes,relais,autonome,imperatif,choisis:new Set()}
    vus.set(nom,module)
    return module
  }
  // Les littéraux et commentaires ne sont pas des références à des modules.
  function nomsDans(ligne) {
    const ids=new Set(), pile=[ligne]
    while (pile.length) {
      const n=pile.pop()
      if (n.type==='Identifier') { ids.add(n.name); continue }
      for (const [k,v] of Object.entries(n)) {
        if (k==='key' && !n.computed && !n.shorthand || k==='property' && !n.computed) continue
        if (Array.isArray(v)) { for (const x of v) if (x?.type) pile.push(x) }
        else if (v?.type) pile.push(v)
      }
    }
    return ids
  }
  // Les réexports nommés suivent uniquement le symbole demandé. Aucun export *
  // ni choix arbitraire entre modules homonymes. Le budget de fichiers reste commun.
  const suivis=new Set()
  let abandon=false
  function suivre(m,lien,profondeur,sauts) {
    if (profondeur>4 || sauts>=2 || restant<120) return
    const cible=importer(m.nom,lien.source)
    const autre=cible && analyser(cible)
    if (!autre) return
    const cle=cible+'\0'+lien.nom
    if (suivis.has(cle)) return
    suivis.add(cle)
    const relais=autre.relais.get(lien.nom)
    if (!relais) { inclure(autre,autre.exposes.get(lien.nom),profondeur,sauts+1); return }
    inclure(autre,relais.ligne,profondeur,sauts+1)
    if (!autre.choisis.has(relais.ligne)) return
    if (relais.source) suivre(autre,relais,profondeur+1,sauts+1)
    else {
      inclure(autre,autre.defs.get(relais.nom),profondeur+1,sauts+1)
      const lienLocal=autre.imports.get(relais.nom)
      if (lienLocal) {
        inclure(autre,lienLocal.ligne,profondeur+1,sauts+1)
        if (autre.choisis.has(lienLocal.ligne)) suivre(autre,lienLocal,profondeur+1,sauts+1)
      }
    }
  }
  function entier(m) {
    return m.nom+' L1–'+m.code.trimEnd().split(/\r?\n/).length+'\n'+m.code.trimEnd()
  }
  function inclure(m,ligne,profondeur=0,sauts=0) {
    if (!ligne || m.choisis.has(ligne) || profondeur>4 || extraits.length>=12) return
    if (m.imperatif) {
      if (!m.autonome || m.code.length>1400 || entier(m).length+2>restant) { abandon=true;return }
      if (!m.choisis.size) {
        const tout=entier(m)
        extraits.push(tout)
        restant-=tout.length+2
      }
      m.choisis.add(ligne)
      return
    }
    const src=m.code.slice(ligne.start,ligne.end)
    const extrait=m.nom+' L'+ligne.loc.start.line+'–'+ligne.loc.end.line+'\n'+src
    if (extrait.length>restant || src.length>3000) return
    m.choisis.add(ligne)
    extraits.push(extrait)
    restant-=extrait.length+2
    if (ligne.type==='ImportDeclaration' || ligne.type==='ExportNamedDeclaration' && !ligne.declaration) return
    for (const id of nomsDans(ligne)) {
      if (m.defs.has(id)) inclure(m,m.defs.get(id),profondeur+1,sauts)
      const lien=m.imports.get(id)
      if (!lien || restant<120) continue
      inclure(m,lien.ligne,profondeur+1,sauts)
      if (sauts>=2 || !m.choisis.has(lien.ligne)) continue
      suivre(m,lien,profondeur+1,sauts)
    }
  }
  // Une entrée nommée dans le contrat. Seulement les noms des modules
  // importés sont fournis, jamais leur contenu ou un résultat d'exécution.
  function cheminsContrat(texte) {
    const paths=[...new Set([...texte.matchAll(/(?:^|[\s(\x60'"])((?:src|lib|app|packages)\/[\p{L}\d._\/-]+\.[cm]?[jt]sx?)(?=[\s)\x60'".,;:]|$)/gu)].map(m=>m[1]))]
    if (paths.length!==1) return ''
    try {
      const m=analyser(paths[0])
      if (!m || m.imports.size>12) return ''
      const deps=[]
      for (const source of new Set([...m.imports.values()].map(l=>l.source))) {
        if (!source.startsWith('.')) continue
        if (deps.length===3) return ''
        const cible=importer(m.nom,source)
        if (!cible || cible===m.nom) return ''
        deps.push(cible)
      }
      if (!deps.length) return ''
      const liste=m.nom+' → '+deps.join(', ')
      return liste.length<=240 ? '\nImports locaux directs repérés sur disque\n'+liste : ''
    } catch { return '' }
  }
  if (comparer) {
    const modules=fichier.map(analyser)
    if (modules.some(m=>!m || !m.autonome || m.code.length>1400 || !m.defs.size || !m.code.trim())) return ''
    const sortie=modules.map(entier).join('\n\n')
    if (sortie.length>2200) return ''
    meta.complets=true
    return sortie
  }
  if (ensemble || tables.includes(path.extname(fichier))) {
    if (!ensemble && mots.length!==1 || mots.length>8 || mots.some(id=>typeof id!=='string' || !/^[a-zA-Z]{2,12}[-_]\d{2,12}$/.test(id))) return ''
    const demandes=new Set(mots)
    let compteur=0
    for (const nom of ensemble ? fichier : [fichier]) {
      if (!sur(nom)) return ''
      const texte=fs.readFileSync(path.join(racine,nom),'utf8').replace(/^\uFEFF/,'')
      if (texte.length>350000 || /[\u0000\uFFFD@]|\r(?!\n)|-----BEGIN|(?:sk-|ghp_)[\w-]{15,}|credential|(?:api[_-]?key|password|secret|token|telephone|téléphone|e-?mail|adresse|account|client|private key|mot de passe|bearer\s|https?:\/\/)/i.test(texte)) return ''
      if (nom.endsWith('.md')) {
        if (!texte.trim() || texte.length>1600) return ''
        extraits.push(nom+'\n'+texte+(orienter && !mots.length ? cheminsContrat(texte) : ''))
        continue
      }
      if (!demandes.size || /["']/.test(texte)) return ''
      const lignes=texte.split(/\r?\n/), entete=lignes[0]
      const sep=['|','\t',';',','].filter(c=>entete.includes(c))
      if (sep.length!==1 || entete.length>350) return ''
      const cols=entete.split(sep[0]).map(c=>c.trim().toLowerCase())
      if (cols.some(c=>!c) || new Set(cols).size!==cols.length) return ''
      const retenues=[], trouvees=new Set()
      for (let i=1;i<lignes.length;i++) {
        const l=lignes[i]
        if (!l.trim()) continue
        const champs=l.split(sep[0])
        if (champs.length!==cols.length) return ''
        let correspond=false
        for (const champ of champs) {
          const id=champ.trim()
          if (demandes.has(id)) { trouvees.add(id); correspond=true }
        }
        if (!correspond) continue
        if (l.length>360 || ++compteur>32) return ''
        retenues.push('L'+(i+1)+' '+l)
      }
      if (trouvees.size!==demandes.size) return ''
      extraits.push(nom+'\nL1 '+entete+'\n'+retenues.join('\n'))
    }
    const rendu=extraits.join('\n\n')
    return rendu.length<=4500 ? rendu : ''
  }
  const m=analyser(fichier)
  if (!m) return ''
  const lignes=[...m.defs].filter(([id])=>valides.has(id)).map(([,l])=>l)
  if (!lignes.length && m.defs.size<=3 && m.code.length<1400) lignes.push(...m.defs.values())
  // Un petit module autonome peut être plus court que ses extraits et
  // fournit un état cohérent aux questions suivantes sur le même fichier.
  if (lignes.length && m.autonome && m.code.length<=(m.imperatif ? 1400 : 720) && m.defs.size<=9) {
    meta.complets=true
    return entier(m)
  }
  for (const l of lignes) inclure(m,l)
  if (abandon) return ''
  return extraits.join('\n\n')
}
module.exports={cibler}
if (require.main===module) {
  let texte=''
  const meta={}
  try { texte=cibler(process.argv[2],process.argv[3].startsWith('[') ? JSON.parse(process.argv[3]) : process.argv[3],JSON.parse(process.argv[4]==='-' ? fs.readFileSync(0,'utf8') : process.argv[4]),process.argv[5]==='carte',meta) } catch { /* lecture habituelle */ }
  console.log(JSON.stringify({texte,...meta}))
}
