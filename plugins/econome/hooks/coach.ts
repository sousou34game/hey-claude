// Le coach : une remarque, une fois par tour et par sujet.
import { E, T } from './etat.ts'
import { COACH_MUET } from './design.ts'

export function coach(cle_: string, texte: string): string[] {
  if (E.design && COACH_MUET.has(cle_)) return [] // un design se regarde autant de fois qu'il faut
  if (E.coachTour.dit.has(cle_)) return []
  E.coachTour.dit.add(cle_)
  T.coach.notes++
  return [`econome (coach) : ${texte}`]
}
