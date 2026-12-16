/**
 * Minutes and bouts a programme block must hold, shared by Suggest and the warning at the draw
 * (S4, ruling 76): both measure a part the same way.
 */

/** Minutes `matchCount` bouts need spread over `parallelLice` pistes, each its length and gap. */
export function computeNeededMin(
  matchCount: number,
  parallelLice: number,
  durationMin: number,
  gapSec: number,
): number {
  if (matchCount === 0 || parallelLice === 0) return 0;
  return Math.ceil(matchCount / parallelLice) * (durationMin + gapSec / 60);
}

/**
 * The bouts of a whole Swiss phase: `⌊entrants/2⌋` a round (an odd field gives one bye a round),
 * times its rounds. None below two entrants or one round.
 */
export function swissBoutCount(entrants: number, roundCount: number): number {
  if (entrants < 2 || roundCount < 1) return 0;
  return roundCount * Math.floor(entrants / 2);
}
