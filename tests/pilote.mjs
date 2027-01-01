// node --test tests/pilote.mjs (Node 24). Aucun accès au bureau ni au réseau.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bienEcrit, autorisationPour, gesteValide } from '../plugins/pilote/hooks/register.ts'

test('un montant, une adresse et une option doivent garder leur sens', () => {
  for (const [a,b] of [['1,50','150'],['-100','100'],['a+b@e.fr','ab@e.fr'],['côte','cote']]) {
    assert.equal(bienEcrit(a,b,false),false)
  }
  assert.ok(bienEcrit('01 23 45 67 89','0123456789',false))
  assert.ok(bienEcrit('Île de France','ÎLE DE FRANCE',true))
  assert.ok(!bienEcrit('Paris','Paris Est',true))
})
test('un accord sur une action ne vaut pas pour une autre', () => {
  for(const [a,b] of [['Payer','envoyer le document'],['Installer','désinstaller'],
    ['Supprimer','pas de suppression'],['Envoyer','ne rien envoyer'],['Publish','do not publish'],
    ['Commander',''],['Envoyer et payer','envoyer un message'],['Réinitialiser','installer']]) {
    assert.equal(autorisationPour(a,b),false)
  }
  assert.ok(autorisationPour('Envoyer','envoyer ce message à Alice'))
  assert.ok(autorisationPour('Delete','supprimer le brouillon'))
})
test('les positions invalides et le texte manquant sont rejetés', () => {
  for(const l of ['clic -1,2','clic 21,300','double 200,12','glisser 2,3 10,301','glisser 2,2','remplacer 2,2','clic 3,4 1,2']) {
    assert.equal(gesteValide(l,200,300),false,l)
  }
  for(const l of ['clic 0,0','glisser 2,3 199,299','texte 4,8 "123"','defiler 0,0 bas 8','fini "ok"']) {
    assert.ok(gesteValide(l,200,300),l)
  }
})

let numero=0
async function session({hey=true, reponses=[], nom='OK', titre='Exercice', lecture, horloge=()=>Date.now()}={}) {
  const {register}=await import('../plugins/pilote/hooks/register.ts?test='+ ++numero)
  const hooks={}, outils=[], lancements=[], appels=[], fichiers=new Map()
  register((evenement,...args)=>{
    const fn=args.pop(), options=args[0]??{}
    hooks[options.tool??options.command??evenement]=fn
  })
  const reponse=args=>{
    appels.push(args)
    const cmd=args[0]
    if(cmd==='ocr-repere' && lecture) return lecture(args)
    if(cmd==='tour') return {ok:true,pris:true}
    if(cmd==='capture')return {ok:true,titre,ox:0,oy:0,iw:200,ih:300,echelle:1}
    if(cmd==='sous')return {ok:true,nom,type:'bouton',rect:[0,0,20,20]}
    if(cmd==='titre')return {ok:true,titre}
    if(cmd==='penser') return {ok:true,texte:reponses.shift()??'arret "fin test"',entree:12,lecture:8,ecriture:7,sortie:4,connue:true,identique:reponses.length===0}
    return {ok:true,lignes:[],verdict:'Change'}
  }
  const $={
    env:{get:async k=>k==='CLAUDE_BARRE' && hey?'1':''},
    plugin:{root:'test'}, store:{get:async()=>undefined,set:async()=>{}},
    ui:{log(){},status(){},toast(){}},
    fs:{exists:async()=>true,stat:async()=>({size:1,mtimeMs:5}),
      write:async(k,v)=>fichiers.set(k.split('/').pop(),v),
      read:async(k,o)=>o?.as==='bytes'?{base64:'AQID'}:''},
    clock:{now:async()=>horloge(),after:(ms,f)=>{if(ms!==50&&ms!==300)setImmediate(f)},every(){}},
    tool:{register:async spec=>outils.push(spec)},
    command:{register:async()=>{}},agent:{register:async()=>{}},
    process:{spawn:async function*({argv}){
      lancements.push(argv[1])
      if(argv[1]==='serveur') yield {stream:'stdout',text:'PORT 4321\n'}
      await new Promise(()=>{})
    },run:async argv=>({exitCode:0,stdout:JSON.stringify(reponse(argv.slice(1)))})},
    http:{fetch:async(url,{body})=>({ok:true,text:JSON.stringify(reponse(body.split('\n')))})},
  }
  const appeler=(k,e={})=>hooks[k]($,e,async x=>x)
  await appeler('session.start')
  const outil=(k,e={})=>appeler('mcp__pilote__'+k,e)
  return {outils,lancements,appels,fichiers,appeler,outil}
}
test('six outils différés dans Hey Claude, sept outils directs ailleurs', async()=>{
  for (const hey of [true,false]){
    const s=await session({hey})
    assert.equal(s.outils.length,7)
    assert.equal(s.outils.filter(t=>t.isDeferred).length,hey?6:0)
    assert.ok(!s.outils.find(t=>t.name==='faire').isDeferred)
    assert.equal(s.lancements.length,0)
  }
})
test('arrêt, y compris les captures et la lecture', async()=>{
  const s=await session()
  await s.appeler('pilote',{args:'off'})
  for(const t of s.outils) assert.match((await s.outil(t.name)).deny,/arrêté/i)
  assert.equal(s.appels.length,0)
})
test('une image manquante au maximum par fil et remise à zéro après clear',async()=>{
  const s=await session()
  const voir=async(agentId)=> (await s.outil('ecran',{agentId})).result.some(b=>b.type==='image')
  assert.ok(await voir())
  assert.ok(!await voir())
  assert.ok(await voir())
  assert.ok(await voir('A'))
  assert.ok(!await voir('A'))
  await s.appeler('clear')
  assert.ok(await voir())
})
test('une série invalide ne clique jamais, même la première ligne valide',async()=>{
  const s=await session({reponses:Array(8).fill('clic 5,6\nclic 200,10')})
  const r=await s.outil('faire',{but:'Exercice'})
  assert.match(r.result?.[0].text??r.deny,/sans progression/)
  assert.equal(s.appels.filter(a=>a[0]==='penser').length,3)
  assert.ok(!s.appels.some(a=>a.includes('clic')))
})
test('un paiement ne se répète pas quand la page reste illisible',async()=>{
  const s=await session({nom:'Payer',reponses:['clic 5,6','clic 5,6 autre','arret "à vérifier"']})
  const r=await s.outil('faire',{but:'Exercice',autorise:'payer la commande'})
  assert.match(r.result?.[0].text??r.deny,/doublon/)
  assert.equal(s.appels.filter(a=>a.includes('clic')).length,1)
})
test('un accord de suppression ne permet pas un envoi par Entrée',async()=>{
  const s=await session({titre:'Messages',reponses:['touches enter','arret "accord requis"']})
  await s.outil('faire',{but:'Exercice',autorise:'supprimer le brouillon'})
  assert.ok(!s.appels.some(a=>a.includes('touches')))
})
test('le diagnostic totalise entrée, cache et sortie sans enregistrer le contenu',async()=>{
  const s=await session({reponses:['clic 5,6','fini "réponse privée"']})
  const r=await s.outil('faire',{but:'Objectif privé'})
  assert.match(r.result?.[0].text??r.deny,/FAIT/)
  const json=s.fichiers.get('faire-dernier.json')
  assert.doesNotMatch(json,/privé|Exercice/)
  assert.deepEqual(JSON.parse(json).usage,{entree:24,lecture:16,ecriture:14,sortie:8,images:1,identiques:1,inconnus:0})
  assert.equal(s.lancements.length,2)
  assert.ok(s.appels.filter(a=>a[0]==='penser').every(a=>a[8]))
})

const etiquette=(valeur,y=100,bande=false)=>({
  ok:true,cadreLecture:'fenetre-A',bande,lignes:[['Référence : '+valeur,20,y,240,20]]
})
const relever=(s,agentId)=>s.outil('faire',{but:'Lire une référence',lecture:'Référence',agentId})
test('la seconde lecture réutilise la position, jamais la valeur',async()=>{
  const s=await session({lecture:a=>a.length===1?etiquette('A'):etiquette('B',100,true)})
  assert.match((await relever(s)).result[0].text,/Référence : A/)
  assert.match((await relever(s)).result[0].text,/Référence : B/)
  assert.deepEqual(s.appels.map(a=>a[0]),['ocr-repere','ocr-repere'])
  assert.deepEqual(s.appels[1].slice(1),['fenetre-A','100','20'])
})
test('libellé déplacé, retour à la fenêtre complète puis nouvelle position',async()=>{
  const s=await session({lecture:a=>a.length===4?{...etiquette(''),bande:true,lignes:[]}:etiquette('nouveau',a.length===1?100:320)})
  await relever(s)
  assert.match((await relever(s)).result[0].text,/nouveau/)
  await relever(s)
  assert.deepEqual(s.appels[2].slice(1),['verifier','fenetre-A'])
  assert.deepEqual(s.appels[3].slice(1),['fenetre-A','320','20'])
})
test('chaque fil garde sa position et clear vide tous les indices',async()=>{
  const s=await session({lecture:()=>etiquette('A')})
  await relever(s,'a');await relever(s,'b');await relever(s,'a')
  await s.appeler('clear');await relever(s,'a')
  assert.deepEqual(s.appels.map(a=>a.length),[1,1,4,1])
})
test('les indices expirent et un changement de fenêtre interrompt la relecture',async()=>{
  let t=1000
  const s=await session({horloge:()=>t,lecture:a=>a.length===1?etiquette('A'):{ok:false,erreur:'Fenêtre différente'}})
  await relever(s);t+=120000;await relever(s)
  assert.match((await relever(s)).deny,/Fenêtre différente/)
  assert.deepEqual(s.appels.map(a=>a.length),[1,1,4])
})
test('requête ambiguë, vide ou arrêtée, aucun geste automatique',async()=>{
  const s=await session({lecture:()=>({...etiquette(''),lignes:[...etiquette('A').lignes,...etiquette('B').lignes]})})
  assert.match((await relever(s)).result[0].text,/Plusieurs/)
  assert.ok((await s.outil('faire',{but:'test',lecture:''})).deny)
  assert.ok((await s.outil('faire',{but:'test',lecture:'Nom',fenetre:'autre'})).deny)
  await s.appeler('pilote',{args:'off'})
  assert.match((await relever(s)).deny,/arrêté/)
  assert.equal(s.appels.length,1)
})
