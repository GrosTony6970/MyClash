import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';

/** The part of a format whose end is the Tournament's end (ruling 78). */
export type LastPart =
  { kind: 'bracket' } | { kind: 'swiss' } | { kind: 'pools'; round: PoolRound };

/**
 * The last part of `format`: the bracket when one follows (or nothing comes before it), else the
 * Swiss phase when the format has one, else its last pool round. Read from the format, never from
 * the phases that exist: a bracket not drawn yet is still the last part.
 */
export function lastPartOf(format: TournamentFormat): LastPart {
  if (format.ending !== 'none' || format.start === 'none') return { kind: 'bracket' };
  if (format.start === 'swiss' || format.start === 'pools-swiss') return { kind: 'swiss' };
  return { kind: 'pools', round: format.poolRounds };
}
