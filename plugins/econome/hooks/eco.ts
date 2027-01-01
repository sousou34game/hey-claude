import { mesurer } from './base.ts'
// La commande /eco : état, mesures, score.
import { E, T, VERSION, k, projetCourant, resume, slash, statsVides, thermoVide, type $, type Compteur } from './etat.ts'
import { chargerThermo, cleThermo, lancerNode, stats, statut, suivreCout } from './base.ts'
import { carteAJour, trouverProjets } from './cartes.ts'
import { reglerSon } from './vscode/sonnette.ts'
import { reglerFenetre } from './vscode/attentes.ts'
import { charger, listeProjets } from './fil.ts'
import { sommaire } from './toile.ts'

// le score vient des transcripts : temps réel par demande, étapes, attente, reproches — pas des compteurs du plugin
export async function majScore($: $) { return await lancerNode($, [`${E.scripts}/score.mjs`, 'maj', `${E.profil}/projects`, E.base, '14'], 280000) }

type Groupe = { demandes: number; travail: number; minutes: number; minutesMoy: number; parEtape: number; attente: number; seules: number; corriges: number; contexte: number; heures: number }
function tableauScore(v: Record<string, Groupe>, jours: number) {
  const noms = Object.keys(v)
  if (!noms.length) return `Aucune demande mesurée sur ${jours} jours.`
  const ligne = (titre: string, val: (g: Groupe) => string) => `${titre.padEnd(34)}${noms.map(n => val(v[n]!).padStart(12)).join('')}`
  return [
    `econome, temps réel des ${jours} derniers jours, version par version (lu dans les transcripts)`,
    `${''.padEnd(34)}${noms.map(n => n.padStart(12)).join('')}`,
    ligne('demandes (dont travail)', g => `${g.demandes} (${g.travail})`),
    ligne('minutes par demande, médiane', g => String(g.minutes)),
    ligne('minutes par demande, moyenne', g => String(g.minutesMoy)),
    ligne('secondes par étape', g => String(g.parEtape)),
    ligne("part d'attente des outils", g => `${g.attente} %`),
    ligne("étapes à un seul appel d'outil", g => `${g.seules} %`),
    ligne('réponses suivies d’un reproche', g => `${g.corriges} %`),
    ligne('contexte moyen relu par étape', g => `${g.contexte} k`),
    ligne('heures de travail', g => String(g.heures)),
    ...(noms.some(n => v[n]!.demandes < 30) ? ['Moins de 30 demandes pour une version : ses chiffres ne veulent encore rien dire.'] : []),
  ].join('\n')
}

export async function commandeEco($: $, args: string) {
  const [cmd, ...reste] = args.trim().split(/\s+/)
  if (cmd === 'on' || cmd === 'off') {
    if (E.off) return 'Session auxiliaire.'
    E.actif = cmd === 'on'
    await $.store.set('actif', E.actif)
    await statut($)
    return `econome ${E.actif ? 'activé' : 'désactivé'} (le contexte déjà envoyé reste dans cette conversation).`
  }
  if (!cmd && !E.actif) return 'Économe ' + VERSION + ' · désactivé. Pour l’activer sur ce profil, tape /eco on.'
  if (cmd === 'fond') {
    if (!E.embarque) return 'Réglage réservé à Hey Claude.'
    if (reste[0]==='on' || reste[0]==='off') {
      E.syntheses = reste[0]==='on'
      await $.store.set('syntheses',E.syntheses)
    }
    return E.syntheses ? 'Synthèses IA facultatives activées pour ce profil. Elles peuvent consommer des tokens.' : 'Synthèses IA désactivées. La reprise locale et les contrôles restent disponibles.'
  }
  if (cmd === 'reset') {
    const ancienne = await stats($)
    await suivreCout($, ancienne)
    const archive = ((await $.store.get('archive')) as string[] | undefined) ?? []
    archive.push(resume(ancienne, E.actif))
    await $.store.set('archive', archive.slice(-6))
    await $.store.set(E.mesure, statsVides())
    chargerThermo(thermoVide()); await $.store.set(cleThermo(), T)
    return `econome : mesure archivée, compteurs et thermostat à zéro.\n${archive[archive.length - 1]}`
  }
  if (cmd === 'carte') {
    const cwd = slash(await $.session.cwd())
    if (!reste.length && !E.projets.length) E.projets = await trouverProjets($, cwd)
    const cibles = reste.length ? [slash(reste.join(' '))].map(p => (/^[a-z]:|^\//i.test(p) ? p : cwd + '/' + p)) : E.projets
    const lignes: string[] = []
    for (const p of cibles) {
      try {
        const c = await carteAJour($, p, true)
        if (c) { lignes.push(`${c.nom} : ${c.lignes} lignes, ~${k(c.tokens)} tokens → ${c.chemin}`); if (!E.projets.includes(p)) E.projets.push(p) }
        else lignes.push(`${p} : aucun fichier de code`)
      } catch (err) { lignes.push(`${p} : erreur ${err}`) }
    }
    return lignes.join('\n') || 'Aucun projet trouvé.'
  }
  if (cmd === 'score') {
    try {
      await majScore($)
      const jours = Number(reste[0]) || 14
      const r = (await lancerNode($, [`${E.scripts}/score.mjs`, 'rapport', E.base, String(jours)], 60000)) as { versions?: Record<string, Groupe> }
      return tableauScore(r.versions ?? {}, jours)
    } catch (err) { return `Score impossible : ${err}` }
  }
  if (cmd === 'son') return await reglerSon($, reste[0])
  if (cmd === 'popup' || cmd === 'attentes') return await reglerFenetre($, reste[0], reste[1])
  if (cmd === 'toile' || cmd === 'carnet') return E.toile ? `${sommaire(await charger($, E.toile), 8000)}\n\nDossier : ${E.base}/toile/${E.toile}` : (await listeProjets($)).join('\n') || 'La toile est encore vide.'
  const s = await mesurer($, () => {}, true)
  const u = await $.session.usage()
  const quotas = u.rateLimits.map(r => `${r.kind === 'five_hour' ? '5 h' : r.kind === 'seven_day' ? '7 j' : r.kind} ${r.percentUsed}%`).join(' · ')
  const ligne = (n: string, c: Compteur) => `  ${n.padEnd(22)} ${String(c.tours).padStart(3)} appels · entrée ${k(c.entree)} · cache écrit ${k(c.cacheEcrit)} · cache lu ${k(c.cacheLu)} · sortie ${k(c.sortie)}`
  const d = E.decision
  const pc = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : '—')
  return [
    `econome : ${E.actif ? 'ACTIF' : 'désactivé'} · effort : ${d ? `${d.effort} (${d.raison})` : 'réglage de la session'} · modèle : ${E.modele ?? 'celui de la session'}`,
    `Quota : ${quotas || 'inconnu'} · contexte actuel ${u.context.tokens ? `${k(u.context.tokens)} tokens` : 'pas encore mesuré (il vient d’être résumé)'}`,
    `Depuis ${s.depuis} : coût estimé $${s.usd.toFixed(3)} · ${s.compactions ?? 0} rangements de la conversation`,
    `Projet : ${projetCourant() || '(dossier perso)'} · atelier : ${E.outils ? E.outils.split('\n').filter(l => l.startsWith('- ')).length + ' scripts/recettes' : 'vide'} · leçons disponibles : ${E.lecons ? E.lecons.split('\n').length : 0}`,
    ligne('petits appels de fond', s.routeur),
    ...Object.entries(s.parModele).map(([m, c]) => ligne(m, c)),
    E.embarque ? 'Économe '+VERSION+' · mémoire locale · synthèses IA '+(E.syntheses?'actives':'désactivées')+' · /eco fond on ou /eco fond off' : 'Mémoire de projet active',
    ...(E.embarque ? ['Notices courtes des outils · '+E.noticesCourtes.size] : []),
    ...(E.embarque ? ['Extraits identiques réutilisés · '+E.extraitsReutilises+'   Tableaux ciblés après Read · '+E.tableauxLus] : []),
    'Sélections locales cette session · '+E.cibles+'   Lectures de la dernière demande · '+E.lu+' caractères',
    ...(E.embarque ? ['Consignes et corrections pour /compact · '+E.consignes.length+' sur 6'] : []),
    `Thermostat depuis ${T.depuis} :`,
    `  rangements      ${k(T.compaction.ok)} faits sans modèle · ${k(T.compaction.echecs)} sans effet · −${k(T.compaction.gagne)} tokens · ${k(T.compaction.froid)} pendant une absence`,
    `  toile           ${k(T.toile.maj)} mises à jour · ${k(T.toile.echecs)} échecs · ${k(T.toile.donnees)} fiches données · ${k(T.toile.ouvertes)} ouvertes par Claude`,
    `  contrôles       ${k(T.controles.lances)} passés (~${T.controles.lances ? (T.controles.ms / T.controles.lances / 1000).toFixed(1) : 0} s) · ${k(T.controles.erreurs)} erreurs trouvées · ${k(T.controles.corrigees)} corrigées · ${k(T.controles.reveils)} réveils`,
    `  frein           seuil adaptatif · ${k(T.frein.retenues)} grosses lectures raccourcies · redemandées ${pc(T.frein.redemandees, T.frein.retenues)} · ${k(T.frein.gagne)} caractères écartés (hors coût et cache)`,
    '  sorties         '+T.vestiaire.plies+' archivées · '+T.vestiaire.rouverts+' rouvertes · caractères déjà comptés dans le frein',
    `  travail suivi   ${k(T.scripts ?? 0)} fichiers modifiés par script reconnus · ${k(T.lentes ?? 0)} commandes lentes passées en fond${E.recherches.length ? ` · ${E.recherches.length} recherche(s) en cours` : ''}`,
    `  attentes        ${k(T.attentesVues ?? 0)} longs travaux suivis · ${k(T.attentesBot ?? 0)} vérifications par le petit modèle`,
    `  loupe           ${k(T.loupe.appels)} appels · ~${k(T.loupe.gagne)} tokens gardés hors contexte · souvenirs ${k(T.souvenirs.appels)} (${k(T.souvenirs.trouves)} trouvés) · coach ${k(T.coach.notes)} remarques`,
    '/eco score [jours] : temps réel par demande, version par version · /eco toile : la mémoire du projet · /eco son [on|off|test] : la sonnette · /eco popup [on|off|test|place|images on|images off] : la fenêtre des attentes et des images regardées',
    `Cartes : ${E.projets.map(p => p.split('/').pop()).join(', ') || 'aucune'} (${E.base}/cartes)`,
    ...(((await $.store.get('archive')) as string[] | undefined) ?? []).map(a => `Mesure archivée : ${a}`),
  ].join('\n')
}
