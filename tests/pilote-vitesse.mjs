// Exécuter avec Node 24. Aucun bureau, réseau ou modèle réel.
// Les durées injectées sont des hypothèses et non des mesures utilisateur.
import assert from 'node:assert/strict'
import {setTimeout as dormir} from 'node:timers/promises'
import {performance} from 'node:perf_hooks'
import {test} from 'node:test'
let id=0
async function essai(scenario) {
  const origine='../plugins/pilote'
  const {register}=await import(origine+'/hooks/register.ts?cas='+ ++id)
  const hooks={},appels=[],effets=[],champs=new Map(), tentatives=new Map()
  register((evt,...args)=>{const fn=args.pop(),p=args[0]??{};hooks[p.tool??p.command??evt]=fn})
  let pret, visible=0, prises=0, incomplet=false, valide=false
  const pause=async ()=>{}
  const demarrer=()=>{if(!pret)pret=pause(380);return pret}
  const charger=scenario.startsWith('chargement')
  const formulaire=!charger && scenario!=='demarrage'
  const nb=10
  const texte=Array.from({length:nb},(_,i)=>'texte 50,'+(10+i*20)+' "v'+i+'"').concat('clic 50,230').join('\n')
  const reponses=charger?[!scenario.endsWith('simple')?'attendre 2 "Dossier prêt"':'attendre 2','fini "observé"']:formulaire?[texte,'arret "fin de scénario"']:['fini "prêt"']
  const sous=(x,y)=>{
    const i=(Number(y)-10)/20
    const soumettre=i===11
    let valeur=champs.get(i)??''
    const t=tentatives.get(i)??0
    if(valeur!==''){
      tentatives.set(i,t+1)
      if(scenario==='champs en retard' && t<2) valeur=''
      if(scenario==='un retard' && i===5 && t<2) valeur=''
      if(scenario==='erreur' && i===2) valeur='valeur incorrecte'
      if(scenario==='mutation' && ((i===4 && t<1) || (i===1 && t>=1))) valeur='modifiée'
    }
    const change=scenario==='bouton déplacé' && soumettre && tentatives.size>0
    return {ok:true,nom:soumettre?'Continuer':'Champ '+i,type:soumettre?'bouton':'champ',rect:[30,Number(y)+(change?14:0),65,12],valeur}
  }
  async function repondre(args){
    appels.push(args[0])
    let [cmd,...a]=args
    if(cmd==='tour') return {ok:true,pris:true}
    if(cmd==='chauffer') {await demarrer();return {ok:true}}
    if(cmd==='capture'){prises++;if(!formulaire) await pause(220);return {ok:true,titre:'Test',ox:0,oy:0,iw:200,ih:300,echelle:1}}
    if(cmd==='penser'){
      if(!formulaire) await demarrer()
      return {ok:true,texte:reponses.shift()??'arret "fin"',sortie:3,connue:true}
    }
    if(cmd==='attendre'){await pause(+a[0]);return {ok:true}}
    if(cmd==='attendre-que'){
      if(scenario.endsWith('echap'))return {ok:true,stop:true}
      const expire=scenario.endsWith('absent')
      const ms=expire?+a[1]:360
      await pause(ms);visible++
      return {ok:true,trouve:!expire,expire,ms}
    }
    if(cmd==='sous-lot'){
      if(scenario==='echap') return {ok:true,stop:true}
      const lot=[]
      for(let j=1;j<a.length;j+=2)lot.push(sous(a[j],a[j+1]))
      if(scenario==='incomplet'){lot.pop();incomplet=true}
      await pause(5+3*lot.length)
      return {ok:true,champs:lot}
    }
    if(cmd==='sous'){await pause(8);return sous(...a)}
    if(cmd==='calme'){cmd=a[1];a=a.slice(2)}
    if(cmd==='remplir'){
      const i=(+a[1]-10)/20
      champs.set(i,Buffer.from(a[3],'base64').toString('utf8'));effets.push('saisie '+i)
    }
    if(cmd==='clic'){effets.push('clic');valide=true}
    return {ok:true,verdict:'Change',lignes:[]}
  }
  const $={
    env:{get:async k=>k==='CLAUDE_BARRE'?'1':''},plugin:{root:'test'},store:{get:async()=>undefined},ui:{log(){},status(){},toast(){}},
    fs:{exists:async()=>true,stat:async()=>({size:1,mtimeMs:5}),write:async()=>{},read:async()=>''},
    clock:{now:async()=>Date.now(),after(ms,fn){
      if(ms===50||ms===300||ms===120)return {cancel(){}}
      const t=setTimeout(fn,ms===6000 ? ms : 0);return {cancel:()=>clearTimeout(t)}
    },every(){}},
    tool:{register:async()=>{}},command:{register:async()=>{}},agent:{register:async()=>{}},
    process:{spawn:async function*({argv}){
      if(argv[1]==='serveur'){yield {stream:'stdout',text:'PORT 4321\n'}}
      await new Promise(()=>{})
    },run:async()=>{throw Error('Processus inattendu')}},
    http:{fetch:async(url,{body})=>({ok:true,text:JSON.stringify(await repondre(body.split('\n')))})},
  }
  await hooks['session.start']($,{},async x=>x)
  if(formulaire||charger) {
    reponses.unshift('fini "prêt"')
    await hooks['mcp__pilote__faire']($,{but:'Préchauffage'})
    await dormir(4)
    prises=0;appels.length=0
  }
  const t0=performance.now()
  const res=await hooks['mcp__pilote__faire']($,{but:'Exercice'})
  const ms=Math.round(performance.now()-t0)
  return {ms,effets,valide,incomplet,prises,visible,appels,texte:res.deny??res.result?.[0]?.text}
}

for(const scenario of ['champs stables','champs en retard','un retard']) {
  test(scenario + ' : dix saisies ordonnées puis une seule validation',async()=>{
    const r=await essai(scenario)
    assert.deepEqual(r.effets,[...Array.from({length:10},(_,i)=>'saisie '+i),'clic'])
    const n=r.appels.filter(a=>a.startsWith('sous')).length
    assert.ok(n <= (scenario==='champs stables'?13:16))
  })
}
for(const s of ['incomplet','echap','erreur','mutation','bouton déplacé']){
  test('aucune validation du formulaire : '+s,async()=>{
    const r=await essai(s)
    assert.ok(!r.valide)
    if(s==='incomplet'||s==='echap') assert.equal(r.effets.length,0)
    else assert.equal(r.effets.length,10)
  })
}
for(const s of ['chargement','chargement absent','chargement simple','chargement echap']){
  test(s,async()=>{
    const r=await essai(s)
    assert.equal(r.effets.length,0)
    assert.equal(r.prises,s==='chargement echap'?1:2)
    assert.ok(r.appels.includes(s==='chargement simple'?'attendre':'attendre-que'))
    if(s==='chargement'||s==='chargement absent')assert.equal(r.visible,1)
  })
}
