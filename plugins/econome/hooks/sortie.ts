// Sorties de commandes (Bash, PowerShell) : 45 % des résultats d'outils mesurés.
// 1) nettoyer : bruit sans information (couleurs, barres de progression, lignes répétées, avis npm/pip)
// 2) vestiaire : une sortie encore longue est rangée dans un fichier ; le contexte garde début, erreurs, fin.

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()][A-Z0-9]/g
const BRUIT = [
  /^npm (WARN|notice) /i,
  /^\s*(added|removed|changed|audited) \d+ packages?/i,
  /^\s*\d+ packages? are looking for funding/i,
  /^\s*run `npm fund` for details/i,
  /^\s*Requirement already satisfied: /i,
  /^\s*Using cached /i,
  /^\s*Downloading .*\.(whl|tar\.gz)/i,
  /^\s*[|/\\-]\s*$/,                                   // toupie
  /^\s*\d[\d.]*\s*%\s*(\||\[?[#█▓▒░=>-]{3,})/,          // barre de progression ; il faut un % ou des blocs : « 176        <li> » est du code numéroté
  /^\s*\d[\d.]*\s*\|?[█▓▒░]{3,}/,
  /^\s*[#█▓▒░=]{8,}\s*[\d.]*\s*%?\s*$/,
  /^\s*(Receiving|Resolving|Counting|Compressing|Enumerating) objects: +\d+% /,
]

export type Nettoyage = { texte: string; avant: number }

export function nettoyer(brut: string): Nettoyage {
  const avant = brut.length
  if (!brut) return { texte: brut, avant }
  let t = brut.replace(ANSI, '')
  // \r sans \n : la ligne a été réécrite (progression) → on garde son dernier état
  t = t.split('\n').map(l => {
    const sansFin = l.endsWith('\r') ? l.slice(0, -1) : l
    const i = sansFin.lastIndexOf('\r')
    return i >= 0 ? sansFin.slice(i + 1) : sansFin
  }).join('\n')
  const lignes = t.split('\n')
  const out: string[] = []
  let prec = '', rep = 0, vides = 0
  const pousserRep = () => { if (rep > 0) out.push(`  … (ligne précédente répétée ${rep} fois de plus)`); rep = 0 }
  for (const l of lignes) {
    if (BRUIT.some(r => r.test(l))) continue
    if (!l.trim()) { if (++vides > 1) continue } else vides = 0
    if (l === prec && l.trim()) { rep++; continue }
    pousserRep()
    out.push(l)
    prec = l
  }
  pousserRep()
  return { texte: out.join('\n'), avant }
}

const ERREUR = /\b(error|erreur|err!|failed|failure|échec|exception|traceback|panic|fatal|cannot|impossible|not found|introuvable|denied|refusé|warning\b|cs\d{4}|ts\d{4})/i

// garde début + lignes d'erreur + fin ; dit où trouver le reste
export function plier(texte: string, chemin: string, tete = 40, queue = 60, maxErreurs = 30): string {
  const l = texte.split('\n')
  if (l.length <= tete + queue + 10) return texte
  const milieu = l.slice(tete, l.length - queue)
  const erreurs: string[] = []
  milieu.forEach((x, i) => { if (erreurs.length < maxErreurs && ERREUR.test(x)) erreurs.push(`${tete + i + 1}: ${x.slice(0, 300)}`) })
  return [
    ...l.slice(0, tete),
    `… [vestiaire econome : ${milieu.length} lignes du milieu rangées dans ${chemin} — Read avec offset/limit si besoin${erreurs.length ? ` ; lignes d'erreur repérées :` : ''}]`,
    ...erreurs,
    ...(erreurs.length ? ['… [fin des lignes repérées]'] : []),
    ...l.slice(l.length - queue),
  ].join('\n')
}
