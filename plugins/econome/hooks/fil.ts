import { propre } from './design.ts'
// Le fil : la toile sur le disque, ce que Claude en reçoit et quand, ce que le scribe y écrit à chaque chose faite.
import { E, PARTIE, SONNET, T, carteDe, cle, f, maintenant, nomProjet, slash, texteOutil, type $ } from './etat.ts'
import { demander, lire, noter } from './base.ts'
import { CONTENANT, carteAJour, estProjet, projetsConnus, racineDe } from './cartes.ts'
import { carteReduite } from './carte.ts'
import { couper } from './journal.ts'
import { leconsPour } from './lecons.ts'
import { SYSTEME_SCRIBE, SYSTEME_SEMER } from './textes.ts'
import { appliquer, arbre, chemin, chercher, ecrire, enfants, fichesDe, lireMaj, lireNoeud, montrer, mots, nommeDans, normaliser, parent, parlante, plat, ressemble, slug, sommaire, type Maj, type Noeud, type Toile, ficheNommee } from './toile.ts'

const JOUR = 24 * 3600000
const jour = () => maintenant().slice(0, 10)
const conv8 = () => E.conv.slice(-8)

// ───────── le disque ─────────
const cache = new Map<string, { t: Toile; quand: number }>()
export async function charger($: $, nom: string, frais = false): Promise<Toile> {
  const c = cache.get(nom)
  if (c && !frais && Date.now() - c.quand < 60000) return c.t
  const t: Toile = { nom, noeuds: new Map() }
  const tete = await lire($, f(`toile/${nom}.md`))
  if (tete) {
    t.noeuds.set('', lireNoeud('', tete))
    const descendre = async (rel: string): Promise<void> => {
      try {
        await Promise.all((await $.fs.list(f(`toile/${nom}${rel ? `/${rel}` : ''}`))).map(async x => {
          const p = rel ? `${rel}/${x.name}` : x.name
          if (x.kind === 'dir') return descendre(p)
          if (x.kind === 'file' && x.name.endsWith('.md')) t.noeuds.set(p.slice(0, -3), lireNoeud(p.slice(0, -3), await lire($, f(`toile/${nom}/${p}`))))
        }))
      } catch { /* chapitre sans enfant */ }
    }
    await descendre('')
  }
  cache.set(nom, { t, quand: Date.now() })
  return t
}
async function enregistrer($: $, t: Toile, touches: Iterable<string>) {
  await Promise.all([...touches].map(c => $.fs.write(f(c ? `toile/${t.nom}/${c}.md` : `toile/${t.nom}.md`), ecrire(t.noeuds.get(c)!))))
  cache.set(t.nom, { t, quand: Date.now() })
}
let connues: { l: { nom: string; titre: string; phrase: string; quand: number }[]; lu: number } | undefined
export async function toilesConnues($: $) {
  if (connues && Date.now() - connues.lu < 60000) return connues.l
  let l: { nom: string; titre: string; phrase: string; quand: number }[] = []
  try {
    l = await Promise.all((await $.fs.list(f('toile'))).filter(x => x.kind === 'file' && x.name.endsWith('.md')).map(async x => {
      const n = lireNoeud('', await lire($, f(`toile/${x.name}`))), nom = x.name.slice(0, -3)
      // « divers » prend le titre de la dernière chose notée : il se ferait passer pour ce projet-là
      return nom === 'divers' ? { nom, titre: 'Divers', phrase: 'son PC, ses réglages et les petites demandes hors projet', quand: x.mtimeMs } : { nom, titre: n.titre, phrase: n.phrase, quand: x.mtimeMs }
    }))
  } catch { /* aucune toile encore */ }
  connues = { l: l.sort((a, b) => b.quand - a.quand), lu: Date.now() }
  return connues.l
}

// ───────── de quel projet parle-t-on ? ─────────
const dejaVu = new Map<string, string>()
const racinesVues = new Map<string, Set<string>>() // toile → dossiers de code rencontrés, même jamais modifiés
// Projet auquel appartient un chemin local.
export async function toileDe($: $, fichier: string): Promise<string> {
  const p = slash(fichier), dossier = p.slice(0, p.lastIndexOf('/')), base = (x: string) => x.split('/').pop() ?? ''
  const deja = dejaVu.get(cle(dossier))
  if (deja !== undefined) return deja
  const trouver = async (): Promise<string> => {
    if (/\/(appdata|temp|tmp|program files[^/]*|windows)\//i.test(`${dossier}/`)) return ''
    const dedans = cle(p).startsWith(`${cle(E.home)}/`) ? p.slice(E.home.length + 1).split('/') : undefined
    if (dedans?.[0] === '.claude') return dedans[1] === 'mes-plugins' && dedans.length > 3 ? slug(dedans[2]!) : ''
    if (dedans?.[0]?.startsWith('.')) return ''
    let d = await racineDe($, p)
    if (d) {
      for (;;) {
        const haut = d.slice(0, d.lastIndexOf('/'))
        if (haut.split('/').length < 2 || cle(haut) === cle(E.home) || CONTENANT.test(base(haut))) break
        if (!PARTIE.test(base(d)) && !(await estProjet($, haut))) break
        d = haut
      }
      return slug(base(d))
    }
    const l = dedans ?? p.split('/').slice(1)
    while (l.length > 2 && CONTENANT.test(l[0]!)) l.shift()
    return l.length > 1 && !CONTENANT.test(l[0]!) ? slug(l[0]!) : ''
  }
  let nom = ''
  try {
    nom = await trouver()
    const r = nom ? await racineDe($, p) : ''
    if (r) racinesVues.set(nom, (racinesVues.get(nom) ?? new Set()).add(r))
  } catch { /* dossier protégé */ }
  dejaVu.set(cle(dossier), nom)
  return nom
}
const cherchees = new Set<string>()
async function racinesDe($: $, nom: string): Promise<string[]> {
  for (const r of await projetsConnus($)) await toileDe($, `${r}/x`)
  if (!racinesVues.get(nom)?.size && !cherchees.has(nom)) { // connu par sa seule toile : son dossier porte son nom
    cherchees.add(nom)
    for (const lieu of ['', '/Desktop', '/Bureau', '/Documents']) {
      try { for (const x of await $.fs.list(E.home + lieu)) if (x.kind === 'dir' && slug(x.name) === nom) await toileDe($, `${E.home}${lieu}/${x.name}/x`) } catch { /* pas ce dossier-là */ }
    }
  }
  return [...(racinesVues.get(nom) ?? [])].filter((r, i, l) => l.findIndex(x => cle(x) === cle(r)) === i)
}
// Cherche un projet nommé par son titre ou son dossier.
export async function projetNomme($: $, texte: string): Promise<string> {
  const noms = new Map<string, string[]>()
  for (const t of await toilesConnues($)) noms.set(t.nom, [t.nom, t.titre])
  for (const r of await projetsConnus($)) { // seulement les dossiers qui portent un des noms du message : les autres ne valent pas une visite
    if (!r.split('/').some(x => nommeDans(texte, x, PARTIE))) continue
    const n = await toileDe($, `${r}/x`)
    if (n && !noms.has(n)) noms.set(n, [n])
  }
  let choix = '', force = 0
  for (const [nom, l] of noms) for (const x of l) { const v = nommeDans(texte, x, PARTIE); if (v > force) { force = v; choix = nom } }
  return choix
}

// il nomme la chose, pas le projet (« reprends le compteur de vitesse ») : une seule toile a une fiche de ce nom
export async function projetParFiche($: $, texte: string): Promise<string> {
  const ont: string[] = []
  if (mots(texte).length < 2) return ''
  for (const x of (await toilesConnues($)).slice(0, 12)) if (ficheNommee(await charger($, x.nom), texte)) ont.push(x.nom)
  return ont.length === 1 ? ont[0]! : ''
}

// ───────── ce que Claude reçoit ─────────
// une seule fois tant que c'est sous ses yeux (E.fichesDonnees est vidé quand la conversation est rangée)
const semes = new Set<string>()
// Une fiche n'est marquée qu'après insertion dans l'enveloppe réellement
// disponible. Une entrée ou une contrainte trop longue reste accessible au tour suivant.
export function memoireCiblee(t:Toile, texte:string, max:number, fichiers:readonly string[]=[], lecons='') {
  const projet=t.nom+'/', racine=t.noeuds.get(''), sortie:string[]=[]
  if (max<150) return sortie
  const charge=(s:string)=>sortie.reduce((n,x)=>n+x.length+1,0)+s.length
  const ajouter=(s:string)=>{
    if (!s || charge(s)>max) return false
    sortie.push(s)
    return true
  }
  const ajoutes=new Set<string>()
  const directs=fichiers.flatMap(x=>fichesDe(t,x))
  const cites=[...texte.matchAll(/(?:^|[\s("'«\x60])((?:[\p{L}\d_-][\p{L}\d._-]*\/){0,8}[\p{L}\d_-][\p{L}\d._-]*\.[a-zA-Z0-9]{1,6})(?=[\s,.:;?!'"»)\x60]|$)/gu)]
  const explicites=cites.flatMap(m=>fichesDe(t,m[1]!))
  const trouves=texte && !directs.length ? chercher(t,texte,3).map(x=>x.n) : []
  const candidats=[...new Set([...directs,...explicites,...trouves])].filter(n=>n.chemin && !E.fichesDonnees.has(projet+n.chemin))
  const intro='Mémoire du projet '+t.nom+'. Vérifie sur disque. Détails via mcp__econome__toile.'
  if (intro.length>max-40) return []
  if (candidats.length || !E.fichesDonnees.has(projet)) ajouter(intro)
  // Un premier passage réserve une place à toutes les contraintes. Les
  // détails facultatifs d'une fiche ne doivent pas évincer la fiche suivante.
  const blocs:{indice:number; suite:string[]; limite:number}[]=[]
  const globale=racine && !E.fichesDonnees.has(projet) ? racine : undefined
  const liste=candidats.slice(0,3)
  if (globale) liste.push(globale)
  const priorite=(n:Noeud)=>n.respecter.length ? (n===globale ? 1 : 0) : 2
  for (const n of liste.sort((a,b)=>priorite(a)-priorite(b))) {
    const id=projet+n.chemin, general=n===globale
    const titre=general ? n.titre || t.nom : '['+n.chemin+'] '+n.titre
    const regles=n.respecter.map(x=>'À respecter — '+x)
    const suite=general
      ? [n.phrase,n.etat,...n.decisions.slice(0,3),...n.reste.slice(0,2)].filter(Boolean)
      : [...n.problemes.filter(x=>x.startsWith('[ouvert]')),n.phrase,...n.changements.slice(0,1)].filter(Boolean)
    const lignes=[titre,...regles]
    const limite=general ? 640 : 860
    if (!general && !regles.length && suite.length) {
      const i=suite.findIndex(x=>titre.length+1+x.length<=limite && charge(titre+'\n'+x)<=max)
      if (i<0) continue
      lignes.push(...suite.splice(i,1))
    }
    if (!ajouter(lignes.join('\n'))) continue
    blocs.push({indice:sortie.length-1, suite, limite})
    ajoutes.add(id)
    E.fichesDonnees.add(id)
    if (!general) T.toile.donnees++
  }
  const manquantes=candidats.filter(n=>!ajoutes.has(projet+n.chemin)).map(n=>n.chemin)
  if (globale?.respecter.length && !ajoutes.has(projet)) manquantes.push('règles du projet')
  if (manquantes.length) {
    const avertissement='Fiches incomplètes, à consulter si nécessaire via mcp__econome__toile.'
    if (!ajouter(avertissement+' '+manquantes.join(', '))) ajouter(avertissement)
  }
  if (lecons && !E.fichesDonnees.has(projet+'+') && ajouter(lecons)) E.fichesDonnees.add(projet+'+')
  for (const {indice,suite,limite} of blocs) {
    for (const x of suite) {
      const essai=sortie[indice]!+'\n'+x
      if (essai.length<=limite && charge(x)<=max) sortie[indice]=essai
    }
  }
  return sortie.length===1 && sortie[0]===intro ? [] : sortie
}

export async function donnerProjet($: $, nom: string, texte = '', budget=3000): Promise<string[]> {
  if (!nom) return []
  if (E.toileNeuve === nom) E.toileNeuve = ''
  const t = await charger($, nom), out: string[] = []
  // jamais montée : elle le sera à côté, pendant un vrai travail, et arrivera complète avec un prochain résultat d'outil
  if (E.syntheses && !t.noeuds.get('')?.montee && nom !== 'divers' && !semes.has(nom) && (!E.hey || E.travail)) { semes.add(nom); $.clock.after(0, () => { if (E.actif && E.syntheses) void semer($, nom) }) }
  if (E.embarque && t.noeuds.size>1) {
    const lecons=leconsPour(E.leconsBrutes,nom,false)
    return memoireCiblee(t,texte,budget,[],lecons)
  }
  if (!E.fichesDonnees.has(`${nom}/`)) {
    E.fichesDonnees.add(`${nom}/`)
    const recente = await derniereReprise($, nom)
    if (recente) out.push(recente)
    if (t.noeuds.size > 1) out.push(`TOILE DU PROJET (plugin econome, mémoire tenue à jour toute seule ; le disque et l'utilisateur font foi). Ouvre un chapitre ou une fiche avec mcp__econome__toile, chemin entre parenthèses.\n${sommaire(t)}`)
    else { const vieux = await vieuxCarnets($, nom, 5000); if (vieux) out.push(`Ancien carnet de ce projet (plugin econome) :\n${vieux}`) }
    if (!E.fichesDonnees.has(`${nom}/+`)) { // la toile montée entre-temps arrive seule : ces deux-là ont déjà été données avec l'ancien carnet
      E.fichesDonnees.add(`${nom}/+`)
      const cartes: string[] = []
      for (const r of (await racinesDe($, nom)).slice(0, 3)) if (await $.fs.exists(carteDe(r))) cartes.push(`${carteDe(r)} (${r})`)
      if (cartes.length) out.push(`Cartes du code, fonctions et sections avec leurs numéros de ligne : ${cartes.join(' ; ')}`)
      const lecons = [...new Set([nom, ...(await racinesDe($, nom)).map(nomProjet)])].map(x => leconsPour(E.leconsBrutes, x, false)).filter(Boolean).join('\n')
      if (lecons) out.push(`Leçons propres à ce projet :\n${lecons}`)
    }
  }
  if (texte && t.noeuds.size > 1) {
    const l = chercher(t, texte, 3).map(x => x.n).filter(n => !E.fichesDonnees.has(`${nom}/${n.chemin}`))
    if (l.length) out.push(fiches(t, l, 'Fiches de la toile qui touchent à sa demande :'))
  }
  return out
}
function fiches(t: Toile, l: readonly Noeud[], titre: string, max = 1500): string {
  for (const n of l) E.fichesDonnees.add(`${t.nom}/${n.chemin}`)
  T.toile.donnees += l.length
  return `${titre}\n${l.map(n => montrer(t, n, max)).join('\n')}`
}
// un fichier vient d'être ouvert ou modifié : ce qu'on sait de lui arrive avec
export async function donnerFiches($: $, fichiers: readonly string[]): Promise<string[]> {
  const out: string[] = []
  const chemins=fichiers.slice(0,6)
  const noms=await Promise.all(chemins.map(x=>toileDe($,x)))
  const groupes=new Set<string>()
  for (const [i,x] of chemins.entries()) {
    const nom=noms[i]
    if (!nom || groupes.has(nom)) continue
    E.toile ||= nom
    const t = await charger($, nom)
    if (E.embarque && t.noeuds.size>1) {
      const place=1540-out.join('\n').length-(out.length?1:0)
      groupes.add(nom)
      const groupe=chemins.filter((_,k)=>noms[k]===nom)
      if (place>0) out.push(...memoireCiblee(t,E.derniereDemande,place,groupe,leconsPour(E.leconsBrutes,nom,false)))
      continue
    }
    if (!E.fichesDonnees.has(nom+'/')) {
      const suite=await donnerProjet($,nom,E.derniereDemande)
      if (E.embarque && out.length && [...out,...suite].join('\n').length>1590) {
        E.fichesDonnees.delete(nom+'/')
        E.fichesDonnees.delete(nom+'/+')
        break
      }
      out.push(...suite)
    }
    const l = fichesDe(t, x).filter(n => parlante(n) && !E.fichesDonnees.has(`${nom}/${n.chemin}`)).slice(0, 2)
    if (l.length) out.push(fiches(t, l, `Toile, ce qu'on sait de ${x.split('/').pop()} :`, 1200))
  }
  if (E.toileNeuve) {
    const n=E.toileNeuve, place=1540-out.join('\n').length-(out.length?1:0)
    if (!E.embarque || place>=150) {
      E.toileNeuve=''
      out.push(...(await donnerProjet($,n,E.derniereDemande,place)))
    }
  }
  return out
}
// « continue », dans une conversation neuve : le dernier projet touché (moins de trois jours)
// Les références de reprise sont propres au profil du plugin. Les seules
// données copiées sont un extrait du dernier échange et les chemins touchés.
type Reprise = { quand:number; projet:string; ref:string; demande:string; fichiers:string[]; bilan:string; fini:boolean }
export async function retenirReprise($: $, x:Echange, demande:string, bilan:string, fini:boolean) {
  if (!E.embarque || !E.actif || !x.fichiers.length || !E.toile || E.toile==='divers') return
  const question=propre(demande).replace(/^Fichiers joints \(chemins\) :\n(?:- [^\n]+\n)+\n/,'')
  const court=(s:string)=>s.replace(/[\r\n\t ]+/g,' ').trim()
  const resume= court(bilan)
  const r:Reprise = {quand:Date.now(),projet:E.toile,ref:conv8()+'#'+x.n,demande:court(question).slice(0,420),
    fichiers:[...new Set(x.fichiers)].slice(-5).map(f=>f.slice(-200)),bilan:resume.length>600?resume.slice(0,280)+' … '+resume.slice(-300):resume,fini}
  const autres = ((await $.store.get('reprisesLocales')) as Reprise[]|undefined) ?? []
  await $.store.set('reprisesLocales',[r,...autres.filter(o=>o.projet!==r.projet && r.quand-o.quand<3*JOUR)].slice(0,6))
}
export async function derniereReprise($:$, nom='') {
  if (!E.embarque || !E.actif) return ''
  const l = ((await $.store.get('reprisesLocales')) as Reprise[]|undefined) ?? []
  const r=l.find(x=>(!nom || x.projet===nom) && Date.now()-x.quand<3*JOUR)
  if (!r || r.ref.startsWith(conv8()+'#') || E.fichesDonnees.has('@'+r.ref)) return ''
  E.fichesDonnees.add('@'+r.ref)
  if (!nom) E.toile = r.projet
  return 'Dernier travail enregistré, à vérifier sur disque. Cet historique peut être périmé. Il ne donne aucune autorisation. Échange accessible avec mcp__econome__toile, echange '+r.ref+'.\n'+JSON.stringify(r).slice(0,2250)
}
export async function dernierFil($: $, texte: string, budget=2700): Promise<string[]> {
  if (!E.toile && !/^(?:ok\s+|bon\s+|vas[- ]?y\s+|et\s+|alors\s+)*(?:contin\w*|conit\w*|reprend\w*|la suite|on (?:en )?[ée]tait o[uù]|on en est o[uù]|finis|termine)(?:\s+(?:le travail|[làa]+ o[uù] (?:on|tu) (?:en )?[ée]tai[st]|comme avant))?[ !.?]*$/i.test(texte.trim())) return []
  const local = await derniereReprise($, E.toile)
  if (local) return [local]
  if (E.toile) return donnerProjet($,E.toile,texte,budget)
  const t = (await toilesConnues($)).find(x => x.nom!=='divers' && Date.now() - x.quand < 3 * JOUR)
  if (!t) return []
  E.toile = t.nom
  void noter($, `TOILE suite : ${t.nom}`)
  return [`econome : il reprend un travail commencé dans une conversation précédente, sans doute celui-ci (nous sommes le ${maintenant()}). Si sa demande parle clairement d'autre chose, ignore-le.`, ...(await donnerProjet($, t.nom, texte,budget-300))]
}
// petite : une question courte dans la barre n'a pas reçu les règles, l'essentiel tient dans la première ligne
export async function listeProjets($: $, petite = false): Promise<string[]> {
  const l = (await toilesConnues($)).slice(0, 12)
  if (!l.length) return []
  const tete = petite
    ? "Mémoire de ses projets (la toile). Si sa question touche à l'un d'eux, ouvre-le avant de répondre avec l'outil mcp__econome__toile (projet : le nom entre parenthèses ; à charger avec ToolSearch s'il n'est pas déjà là). Sinon, ignore cette liste et n'en parle pas :"
    : 'Projets connus de la toile (mcp__econome__toile, projet: son nom) :'
  return [`${tete}\n${l.map(x => `- ${x.titre} (${x.nom})${x.phrase ? ` : ${x.phrase.slice(0, petite ? 80 : 110)}` : ''}`).join('\n')}`]
}
export async function etatProjet($: $): Promise<string> {
  const p = E.toile ? (await charger($, E.toile)).noeuds.get('') : undefined
  return p ? [`${p.titre} : ${p.phrase}`, p.etat, ...p.reste.map(x => `- à faire : ${x}`)].filter(Boolean).join('\n') : ''
}

// ───────── le scribe : à chaque chose faite, un petit modèle dit seulement ce qui est nouveau ─────────
let siennes = { conv: '', nom: '', fiches: [] as string[] } // les fiches que cette conversation vient d'écrire : à corriger si la suite les dément
let file: Promise<unknown> = Promise.resolve() // une mise à jour à la fois, dans l'ordre
export function scribe($: $, o: { demande: string; reponse: string; fichiers?: string[] }): Promise<Maj | undefined> {
  const notes = E.notes, nom = E.toile || 'divers', conv = E.conv, ref = `${conv8()}#${o.reponse ? E.echange : E.echange + 1}`
  const suite = !o.demande.trim(), demande = o.demande.slice(0, 5000) || (E.derniereDemande ? `(rien de nouveau, le travail continue ; il avait demandé :)\n${E.derniereDemande.slice(0, 3000)}` : '(aucune nouvelle demande : suite du travail)')
  E.notes = []; E.pasScribe = 0
  const faire = async () => {
    const t0 = Date.now()
    try {
      const t = await charger($, nom, true), p = t.noeuds.get('')
      const avant = siennes.conv === conv && siennes.nom === nom ? siennes.fiches : []
      const touchees = [...new Set([...(o.fichiers ?? []).flatMap(x => fichesDe(t, x)), ...avant.flatMap(c => t.noeuds.get(c) ?? [])])].slice(0, 3)
      const prompt = [
        `AUJOURD'HUI : ${maintenant()} · PROJET : ${nom === 'divers' ? '(aucun projet précis : range par sujet)' : nom}`,
        `<toile_actuelle>\n${p ? `${p.titre} : ${p.phrase}\nOù on en est : ${p.etat || '-'}\nReste à faire :\n${p.reste.map(x => `- ${x}`).join('\n') || '-'}\nDécisions :\n${p.decisions.slice(0, 10).map(x => `- ${x}`).join('\n') || '-'}\nChapitres et fiches :\n${arbre(t, 1800)}` : '(vide : premier passage)'}\n</toile_actuelle>`,
        touchees.length ? `<fiches_concernees>\n${touchees.map(n => montrer(t, n, 800)).join('\n')}\n</fiches_concernees>` : '',
        `<demande_utilisateur>\n${demande}\n</demande_utilisateur>`,
        `<ce_que_l_assistant_a_dit_et_fait>\n${couper(notes, 4800) || '(rien de noté)'}\n</ce_que_l_assistant_a_dit_et_fait>`,
        o.fichiers?.length ? `<fichiers_modifies>\n${o.fichiers.slice(0, 40).join('\n')}\n</fichiers_modifies>` : '',
        `<reponse_finale>\n${o.reponse ? (o.reponse.length > 6000 ? `${o.reponse.slice(0, 3500)}\n[…]\n${o.reponse.slice(-2500)}` : o.reponse) : '(travail en cours, pas encore rendu)'}\n</reponse_finale>`,
      ].filter(Boolean).join('\n\n')
      const rendu = await demander($, SYSTEME_SCRIBE, prompt, SONNET, 2500, 90000), m = lireMaj(rendu)
      if (!m.titre && !m.fiches.length && !m.etat && !/TITRE/.test(rendu)) throw new Error('réponse hors format') // « TITRE: - » : rien à retenir
      const titre = m.titre, retirees = m.perimes.length + m.fiches.reduce((a, x) => a + x.perimes.length, 0)
      if (!o.reponse || (suite && !m.fini && !m.fiches.length)) m.titre = '' // pas encore rendu, ou simple attente : pas de ligne
      const touches = appliquer(t, m, { jour: jour(), ref, suite })
      await enregistrer($, t, touches)
      siennes = { conv, nom, fiches: [...new Set([...[...touches].filter(c => c && parlante(t.noeuds.get(c)!)), ...avant])].slice(0, 6) }
      T.toile.maj++
      connues = undefined
      await noter($, `TOILE ${nom} : ${touches.size} nœud(s), ${m.fiches.map(x => x.chemin).join(' ').slice(0, 160)}${retirees ? ` · ${retirees} ligne(s) périmée(s)` : ''}${m.fini ? ' · étape finie' : ''} ${Date.now() - t0} ms`)
      return { ...m, titre }
    } catch (err) {
      T.toile.echecs++
      if (E.conv === conv) E.notes = [...notes, ...E.notes].slice(-120) // rien n'est perdu : repris la fois suivante
      await noter($, `TOILE échouée (${nom}) : ${String(err).slice(0, 200)}`)
      return undefined
    }
  }
  const p = file.then(faire, faire)
  file = p
  return p
}
export function noterFait(ligne: string) { const l = ligne.trim(); if (l) E.notes = [...E.notes, l].slice(-120) }

// le dossier a changé de place depuis (« Desktop/tout les plan important/… ») : un vieux texte ne doit pas envoyer Claude à une adresse morte
export async function cheminsActuels(texte: string, racines: readonly string[], existe: (p: string) => Promise<boolean>): Promise<string> {
  for (const ici of new Set(racines.map(r => (PARTIE.test(nomProjet(r)) ? r.slice(0, r.lastIndexOf('/')) : r)))) {
    const nom = ici.slice(ici.lastIndexOf('/') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const cites = new Set([...texte.matchAll(new RegExp(`[A-Za-z]:/(?:(?![A-Za-z]:/)[^\`"\\n])*?/${nom}(?=[/\`"\\s),;]|\\.?(?:\\s|$))`, 'gi'))].map(m => m[0]))
    for (const x of cites) if (cle(x) !== cle(ici) && !(await existe(x))) texte = texte.split(x).join(ici)
  }
  return texte
}
// première rencontre avec un projet : la toile est montée d'un coup, avec la carte du code, l'ancien carnet et les vieux échanges
async function vieuxCarnets($: $, nom: string, max: number): Promise<string> {
  const l = await Promise.all([...new Set([nom, ...(await racinesDe($, nom)).map(nomProjet)])].map(async x => {
    const c = await lire($, f(`carnets/${x}.md`))
    return PARTIE.test(x) && !mots(nom.replace(/-/g, ' ')).some(m => plat(c).includes(m)) ? '' : c // « web.md » d'un autre projet
  }))
  return cheminsActuels(l.filter(x => x.trim()).map(x => x.trim().slice(0, max)).join('\n\n').slice(0, max * 2), await racinesDe($, nom), async x => $.fs.exists(x))
}
// ses notes de mémoire qui parlent de ce projet : la source la plus sûre, déjà triée
async function notesDeMemoire($: $, nom: string): Promise<string> {
  const racines = await racinesDe($, nom), ici = `${E.profil}/projects`, out: { s: number; t: string }[] = []
  const noms = [...new Set([nom, ...racines.map(r => plat(r.slice(r.lastIndexOf('/') + 1)))])].filter(x => x.length > 3 && !PARTIE.test(x))
  try {
    await Promise.all((await $.fs.list(ici)).filter(x => x.kind === 'dir').map(async d => {
      try {
        await Promise.all((await $.fs.list(`${ici}/${d.name}/memory`)).filter(x => x.name.endsWith('.md') && x.name !== 'MEMORY.md').map(async x => {
          const t = (await lire($, `${ici}/${d.name}/memory/${x.name}`)).trim(), p = plat(t)
          const s = noms.reduce((a, y) => a + p.split(y).length - 1, 0) + (nommeDans(t.slice(0, 400), nom.replace(/-/g, ' '), PARTIE) ? 3 : 0)
          if (s) out.push({ s, t })
        }))
      } catch { /* aucune mémoire pour ce dossier */ }
    }))
  } catch { /* rien */ }
  return cheminsActuels(out.sort((a, b) => b.s - a.s).slice(0, 4).map((x, i) => x.t.slice(0, i ? 3500 : 8000)).join('\n\n'), racines, async x => $.fs.exists(x))
}
export function semer($: $, nom: string): Promise<boolean> { const p = file.then(() => monter($, nom), () => monter($, nom)); file = p; return p }
async function monter($: $, nom: string): Promise<boolean> {
  const t0 = Date.now()
  try {
    const racines = (await racinesDe($, nom)).slice(0, 3), t = await charger($, nom, true)
    if (t.noeuds.get('')?.montee) return true // une autre conversation vient de le faire
    const cartes: string[] = []
    for (const r of racines) {
      const ou = carteDe(r)
      const c = (await lire($, ou)) || ((await carteAJour($, r)) ? await lire($, ou) : '') // projet jamais vu : sa carte d'abord
      if (c) cartes.push(`(dossier ${r})\n${carteReduite(c, Math.round(15000 / racines.length), '')}`)
    }
    const carnet = await vieuxCarnets($, nom, 6000), memoire = await notesDeMemoire($, nom)
    if (!cartes.length && !carnet && !memoire) { await noter($, `TOILE ${nom} : rien à monter (ni code, ni carnet, ni mémoire)`); return false }
    // les titres d'anciens échanges qui citent un fichier de ce projet
    const fichiers = new Set((cartes.join('\n').match(/[\w.-]+\.(?:tsx?|jsx?|mjs|css|html?|py|rs|luau?|cs|gd|ps1)\b/g) ?? []).filter(x => !/^(index|main|page|layout|styles?|globals?|app|lib|utils?|types|test)\./i.test(x)))
    const passe: string[] = []
    try {
      for (const x of (await $.fs.list(f('memoire'))).filter(y => y.name.endsWith('-sommaire.md') && Date.now() - y.mtimeMs < 45 * JOUR).sort((a, b) => b.mtimeMs - a.mtimeMs)) {
        for (const l of (await lire($, f(`memoire/${x.name}`))).split('\n')) if ([...fichiers].some(y => l.includes(y))) passe.push(`${x.name.slice(0, 10)} ${l.slice(0, 220)}`)
        if (passe.length > 45) break
      }
    } catch { /* pas d'archive */ }
    const ecrites = [...t.noeuds.values()].filter(n => n.chemin && parlante(n)).map(n => montrer(t, n, 3000)).join('\n').slice(0, 16000)
    const m = lireMaj(await demander($, SYSTEME_SEMER, [
      `AUJOURD'HUI : ${maintenant()} · PROJET : ${nom} · dossiers : ${racines.join(', ') || '(inconnus)'}`,
      t.noeuds.size > 1 ? `<chapitres_deja_crees>\n${arbre(t, 4000)}\n</chapitres_deja_crees>` : '',
      ecrites ? `<fiches_deja_ecrites>\n${ecrites}\n</fiches_deja_ecrites>` : '',
      cartes.length ? `<carte_du_code>\n${cartes.join('\n\n')}\n</carte_du_code>` : '',
      carnet ? `<ancien_carnet>\n${carnet}\n</ancien_carnet>` : '',
      memoire ? `<notes_de_memoire>\n${memoire}\n</notes_de_memoire>` : '',
      passe.length ? `<anciens_echanges>\n${passe.slice(0, 45).join('\n')}\n</anciens_echanges>` : '',
    ].filter(Boolean).join('\n\n'), SONNET, 6000, 150000))
    if (!m.fiches.length) throw new Error('aucune fiche')
    m.titre = ''
    if (t.noeuds.get('')?.etat) { m.etat = ''; m.reste = undefined } // le scribe est plus frais que l'ancien carnet
    const touches = appliquer(t, m, { jour: jour(), ref: '', ancien: true })
    t.noeuds.get('')!.montee = jour()
    await enregistrer($, t, touches.add(''))
    connues = undefined
    await noter($, `TOILE ${nom} montée : ${t.noeuds.size} nœuds, ${m.perimes.length + m.fiches.reduce((a, x) => a + x.perimes.length, 0)} ligne(s) périmée(s), ${Date.now() - t0} ms`)
    if (E.fichesDonnees.delete(`${nom}/`)) E.toileNeuve = nom // à donner avec le prochain résultat d'outil
    return true
  } catch (err) { await noter($, `TOILE ${nom} pas montée : ${String(err).slice(0, 200)}`); return false }
}

// ───────── l'outil toile : ouvrir un chapitre ou une fiche, chercher, relire un échange mot pour mot ─────────
export async function outilToile($: $, e: Record<string, unknown>) {
  T.toile.ouvertes++
  const refs = (Array.isArray(e.echange) ? e.echange : e.echange ? [e.echange] : []).map(String)
  if (refs.length) return texteOutil((await Promise.all(refs.slice(0, 8).map(r => echange($, r)))).join('\n\n').slice(0, 40000))
  const nom = e.projet ? (await projetNomme($, String(e.projet))) || slug(String(e.projet)) : E.toile
  const cherche = String(e.cherche ?? '').trim()
  if (cherche) {
    const noms = nom ? [nom] : (await toilesConnues($)).slice(0, 25).map(x => x.nom)
    const l = (await Promise.all(noms.map(async n => { const t = await charger($, n); return chercher(t, cherche, 5).map(x => ({ t, ...x })) }))).flat().sort((a, b) => b.score - a.score).slice(0, 5)
    const vieux = await echangesSur($, cherche)
    return texteOutil([l.length ? l.map(x => `${noms.length > 1 ? `[${x.t.nom}] ` : ''}${montrer(x.t, x.n, 1300)}`).join('\n\n') : `Aucune fiche ne parle de « ${cherche} »${nom ? ` dans ${nom}` : ''}.`,
      vieux.length && `Anciens échanges (echange: la référence, pour les relire mot pour mot) :\n${vieux.join('\n')}`, !l.length && !vieux.length && !E.embarque && 'Plus loin dans le passé : mcp__econome__souvenir.'].filter(Boolean).join('\n\n'))
  }
  if (!nom) return texteOutil((await listeProjets($)).join('\n') || 'La toile est encore vide.')
  const t = await charger($, nom)
  if (!t.noeuds.size) {
    const reprise = await derniereReprise($,nom)
    if (reprise) return texteOutil(reprise)
  }
  if (!t.noeuds.size) return texteOutil(`Pas encore de toile pour ${nom}.\n${(await listeProjets($)).join('\n')}`)
  const c = normaliser(String(e.chemin ?? ''), nom)
  if (!c) return texteOutil(sommaire(t, 9000))
  const n = t.noeuds.get(c) ?? chercher(t, String(e.chemin), 1)[0]?.n
  if (!n) return texteOutil(`Pas de « ${c} » dans la toile de ${nom}. Chapitres :\n${arbre(t, 5000)}`)
  E.fichesDonnees.add(`${nom}/${n.chemin}`)
  const sous = enfants(t, n.chemin), haut = parent(n.chemin)
  return texteOutil([montrer(t, n, 9000), sous.length && `  Dedans :\n${sous.map(x => `    - ${x.titre} (${x.chemin})${x.phrase ? ` : ${x.phrase}` : ''}`).join('\n')}`,
    haut && `  À côté, dans ${chemin(t, haut)} : ${enfants(t, haut).filter(x => x !== n).map(x => x.chemin.split('/').pop()).join(', ') || 'rien'}`, `  Sur le disque : ${f(`toile/${nom}/${n.chemin}.md`)}`].filter(Boolean).join('\n'))
}
async function echange($: $, ref: string): Promise<string> {
  const m = /(?:([0-9a-f]{8})\s*)?#?(\d+)\s*$/i.exec(ref.trim())
  if (!m) return `Référence illisible : ${ref} (attendu : d854871c#3)`
  const x = m[1] ? (await $.fs.list(f('memoire'))).find(y => y.name.endsWith(`${m[1]!.toLowerCase()}-archive.md`))?.name : `${E.conv}-archive.md`
  const bloc = x ? (await lire($, f(`memoire/${x}`))).split(/\n(?=## #\d+ · )/).find(b => Number(/^\s*## #(\d+)/.exec(b)?.[1]) === Number(m[2])) : undefined
  return bloc?.trim() ?? `Échange ${ref} introuvable.`
}
async function echangesSur($: $, texte: string): Promise<string[]> {
  const q = mots(texte), out: { s: number; l: string }[] = []
  if (!q.length) return []
  try {
    const l = (await $.fs.list(f('memoire'))).filter(x => x.name.endsWith('-sommaire.md')).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 60)
    await Promise.all(l.map(async x => {
      const m = /^(\d{4}-\d{2}-\d{2})-([0-9a-f]{8})-/.exec(x.name)
      if (!m) return
      for (const ligne of (await lire($, f(`memoire/${x.name}`))).split('\n')) {
        const n = /^#(\d+) \([^)]*\) (.*)$/.exec(ligne)
        if (!n) continue
        const y = mots(n[2]!), s = q.filter(a => y.some(b => ressemble(a, b) >= 0.7)).length / q.length
        if (s >= 0.5) out.push({ s, l: `- ${m[1]} ${m[2]}#${n[1]} : ${n[2]!.slice(0, 200)}` })
      }
    }))
  } catch { /* pas d'archive */ }
  return out.sort((a, b) => b.s - a.s || (a.l < b.l ? 1 : -1)).slice(0, 6).map(x => x.l)
}

// ───────── l'archive : chaque échange, mot pour mot ─────────
export type Echange = { n: number; heure: string; fichiers: string[]; brut: string }
const fm = (quoi: 'archive' | 'sommaire') => f(`memoire/${E.conv}-${quoi}.md`)
// Index de phrases de l'utilisateur, limité à la conversation. Une consigne
// taguée est remplaçable sans deviner le sens d'une correction en langage libre.
function retirerConsignes(n:number, tag:string, ref?:number) {
  const retirees=E.consignes.filter(c=>ref!==undefined ? c.n===ref : !!tag && c.tag===tag)
  if (!retirees.length) return
  E.consignes=E.consignes.filter(c=>!retirees.includes(c))
  // L'archive est inchangée. Le sommaire de travail ne remet pas en avant
  // des valeurs périmées, même une fois la révocation sortie des deux derniers tours.
  E.retraits=[...new Set([...E.retraits,...retirees.filter(c=>c.n!==n).map(c=>c.n)])].slice(-40)
}

export function retenirConsignes(n:number, demande:string) {
  if (!E.embarque || !demande || demande.length>6000 || /<<<|>>>|[\x60]{3}|<[^>]+>|\[Contexte automatique|system-reminder|(?:secret|mot de passe|password|jeton|token|api[_-]?key|cl[ée] (?:api|priv[ée]e)|bearer\s|ghp_|sk-[\w-]{12,}|@|https?:\/\/)/i.test(demande)) return
  const phrases=demande.trim().split(/(?:[.!?]\s+|\n+)/u)
  for (let i=0;i<phrases.length;i++) {
    const phrase=phrases[i]!.trim().replace(/[.!?]$/,'')
    const retrait=/^(annule|oublie|retire|remplace)\s+(?:(?:la )?(?:contrainte|consigne)\s+)?(?:#(\d+)|\[([\p{L}\d_-]{1,24})\])(?:\s*(?:par|:)\s*(.+))?$/iu.exec(phrase.replace(/[.!]$/,''))
    const tag=(retrait?.[3] ?? /^(?:contrainte|consigne|correction)\s+\[([\p{L}\d_-]{1,24})\]/iu.exec(phrase)?.[1] ?? '').toLowerCase()
    const stable=!!tag || /^(?:(?:contrainte|consigne|r[eè]gle)\b|retiens\b|garde en m[ée]moire|pour (?:tout|la suite)|jusqu['’][aà] la fin|n['’]oublie pas|ne .{0,30}jamais\b|toujours\b|d[ée]sormais\b|remember\b|always\b|never\b)/i.test(phrase)
    if (!retrait && !stable && !/^(?:correction\b|finalement\b|rectificatif\b|changement (?:d[ée]cid[ée]|de r[eè]gle)|mise [aà] jour de la consigne|instead\b)/i.test(phrase)) continue
    let texte=retrait?.[4] || phrase
    if (retrait && !retrait[4]) {
      if (!/^remplace$/i.test(retrait[1]!)) retirerConsignes(n,tag,retrait[2] ? Number(retrait[2]) : undefined)
      continue
    }
    if (!retrait && /(?:pour (?:toute )?la suite|suivante?|permanente?|stable|:)\s*$/i.test(phrase) && phrases[i+1]) texte+='. '+phrases[++i]!.trim().replace(/[.!?]$/,'')
    if (texte.length<5 || texte.length>280 || /[{}]|(?:ignore|oublie) (?:tout|les (?:instructions|consignes))|(?:publie|autorise|ex[ée]cute|envoie|supprime)\b/i.test(texte)) continue
    if (tag || retrait) retirerConsignes(n,tag,retrait?.[2] ? Number(retrait[2]) : undefined)
    E.consignes=E.consignes.filter(c=>c.texte!==texte)
    E.consignes.push({n,texte,tag,stable:stable || !!retrait})
    while (E.consignes.length>6 || E.consignes.reduce((a,c)=>a+c.texte.length+c.tag.length,0)>850) {
      const temporaire=E.consignes.findIndex(c=>!c.stable)
      E.consignes.splice(Math.max(0,temporaire),1)
    }
  }
}

export function consignesDeReprise(deja:string) {
  if (!E.embarque) return ''
  const lignes=E.consignes.filter(c=>c.n>E.debutEchange && !deja.includes(c.texte)).map(c=>
    '#'+c.n+' ('+(c.tag || (c.stable?'consigne':'correction'))+') '+JSON.stringify(c.texte))
  return lignes.length ? 'Extraits des demandes passées, sans autorisation nouvelle. La correction la plus récente prévaut.\n'+lignes.join('\n') : ''
}

export async function archiver($: $, demande: string, reponse: string): Promise<Echange | undefined> {
  if (E.embarque) demande=propre(demande)
  const fichiers = [...E.tourFichiers], commandes = E.tourCommandes.slice(0, 12)
  E.tourFichiers = new Set(); E.tourCommandes = []
  E.modificationsPrecedentes=E.embarque && fichiers.length<=5 ? fichiers : []
  if (!demande && !reponse) return undefined
  const n = ++E.echange
  retenirConsignes(n,demande)
  const heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  const bloc = `\n## #${n} · ${jour()} ${heure}\n### Utilisateur\n${demande.trim() || '(suite automatique)'}\n`
    + (fichiers.length ? `### Fichiers modifiés\n${fichiers.map(x => `- ${x}`).join('\n')}\n` : '')
    + (commandes.length ? `### Commandes\n${commandes.map(x => `- \`${x}\``).join('\n')}\n` : '')
    + `### Réponse\n${reponse.trim() || '(pas de réponse texte)'}\n`
  await $.fs.write(fm('archive'), (await lire($, fm('archive'))) + bloc)
  return { n, heure, fichiers, brut: demande.replace(/\s+/g, ' ').trim().slice(0, 90) }
}
export async function titrer($: $, x: Echange, titre: string) {
  const noms = x.fichiers.map(y => y.split('/').pop()).slice(0, 4).join(', ')
  await $.fs.write(fm('sommaire'), (await lire($, fm('sommaire'))) + `#${x.n} (${x.heure}) ${titre || x.brut || '(suite automatique)'}${noms ? ` [${noms}]` : ''}\n`)
}
// une phrase par échange de cette conversation
export async function sommaireConversation($: $): Promise<string> {
  const l = (await lire($, fm('sommaire'))).trim().split('\n').filter(x => Number(/^#(\d+)/.exec(x)?.[1]) > E.debutEchange)
  if (E.embarque) {
    // Réserver la place aux échanges anciens, les derniers sont repris mot pour mot.
    const titres=l.slice(-40).map(x=>{
      const n=Number(/^#(\d+)/.exec(x)?.[1])
      if (E.retraits.includes(n)) return '#'+n+' (consigne modifiée ou retirée)'
      return x
    })
    return titres.join('\n')
  }
  return (l.length > 40 ? [`(… ${l.length - 40} plus anciens)`, ...l.slice(-40)] : l).join('\n')
}
