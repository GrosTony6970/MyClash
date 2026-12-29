import type { Exchange, Match } from '../domain';
import type { ScoringUnit } from '../match-format';

export interface HitCount {
  hitsFor: number;
  hitsAgainst: number;
}

/**
 * How many times this fighter struck first, and how many times the opponent did. Each exchange
 * counts once, whatever its target is worth; a double counts for nobody. An afterblow exchange
 * counts for the one who struck first, except in venues, where an afterblow is worth nothing.
 *
 * Not `computeAggregates`' `timesHit` (TF_v1's "Hits received"): in an afterblow that one counts
 * the FIRST striker as hit, by the retaliation. Here the one struck first is.
 */
export function countHits(
  entrantId: string,
  match: Pick<Match, 'redSideId'>,
  exchanges: Exchange[],
  unit: ScoringUnit,
): HitCount {
  const mine = match.redSideId === entrantId ? 'red' : 'blue';
  const count: HitCount = { hitsFor: 0, hitsAgainst: 0 };
  for (const ex of exchanges) {
    if (ex.voided || ex.firstStrikerColor === null) continue;
    if (ex.type !== 'clean' && (ex.type !== 'afterblow' || unit === 'venues')) continue;
    if (ex.firstStrikerColor === mine) count.hitsFor += 1;
    else count.hitsAgainst += 1;
  }
  return count;
}
