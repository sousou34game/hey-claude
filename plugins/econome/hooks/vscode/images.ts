// Copies allégées des images, pour la petite fenêtre seulement (Claude lit l'image d'origine).
import { BORD_MAX, E, PIXELS_MAX, f, type $ } from '../etat.ts'

// ───────── images allégées ─────────
export type Vue = { w: number; h: number; nw: number; nh: number; out: string }
let reducteur = ''
export async function outilReduire($: $) {
  if (reducteur && (await $.fs.exists(reducteur))) return reducteur
  const cs = `${$.plugin.root}/hooks/reduire.cs`
  const st = await $.fs.stat(cs)
  const exe = `${E.base}/outils-internes/reduire-${st.size}-${Math.round(st.mtimeMs)}.exe`
  if (!(await $.fs.exists(exe))) {
    await $.fs.write(`${E.base}/outils-internes/.garder`, '')
    const NET = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319'
    const r = await $.process.run([`${NET}/csc.exe`, '-nologo', '-optimize', '-platform:x64', `-out:${exe.replace(/\//g, '\\')}`, '-r:System.Drawing.dll', cs.replace(/\//g, '\\')], { timeoutMs: 120000 })
    if (r.exitCode !== 0) throw new Error(`compilation de reduire.exe : ${(r.stdout + r.stderr).trim().slice(0, 400)}`)
  }
  return (reducteur = exe)
}
export async function reduireImage($: $, chemin: string): Promise<Vue | undefined> {
  try {
    const exe = await outilReduire($)
    const r = await $.process.run([exe, chemin.replace(/\//g, '\\'), f('vues').replace(/\//g, '\\'), String(PIXELS_MAX), String(BORD_MAX)], { timeoutMs: 20000 })
    const j = JSON.parse(r.stdout.trim().split(/\r?\n/).pop() ?? '') as Partial<Vue> & { ok?: boolean }
    return j.ok && j.out ? (j as Vue) : undefined
  } catch (err) {
    $.ui.log(`econome: image non réduite (${err})`, { to: 'debug' })
    return undefined
  }
}
