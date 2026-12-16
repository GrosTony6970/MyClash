import {
  computePoolSizes,
  recommendedRoundCount,
  totalBracketMatches,
  totalDoubleElimMatches,
  totalMatches,
} from '@myclash/rules/scheduling';
import {
  POOL_TARGET_DEFAULT,
  type PoolRound,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { plannedBracketEntrants } from '../phases/entrant-reads';
import { plannedTiers } from '../phases/pool-rounds/round-field';
import { swissBoutCount } from './needed-minutes';
import { MAX_TOURNAMENT_CAP } from '../events/dto/events.dto';

/**
 * The bouts a format will make before any of it is drawn (S4, ruling 74), part by part: what
 * Suggest reserves time for. Bouts only; Suggest turns them into minutes with the helpers it uses
 * for drawn parts (`poolBottleneckMinutes`, `computeNeededMin`), so a part reads the same whether
 * it is estimated or drawn.
 */
export interface FormatBouts {
  /** Each pool round, its bouts per Pool (as `PoolRoundCount`). */
  poolRounds: Array<{ round: PoolRound; perPoolCounts: number[] }>;
  /** The whole Swiss phase: `⌊N/2⌋` bouts a round, the recommended number of rounds. */
  swiss: number;
  /** Every bracket bout, the final round included. */
  bracket: number;
  /** The final round's bouts (the Finals block carves them out of `bracket`). */
  finals: number;
}

const NO_BOUTS: FormatBouts = { poolRounds: [], swiss: 0, bracket: 0, finals: 0 };

/**
 * Who is counted (ruling 74, the safe direction): before any part is drawn, the cap when it is
 * larger than those registered (an organiser may add Fighters by hand above it); once a part is
 * drawn the field is known, so those registered.
 */
export function headCount(input: {
  cap: number | null;
  entrants: number;
  anyDrawn: boolean;
}): number {
  if (input.anyDrawn || input.cap === null) return input.entrants;
  // A cap stored before the DTO bound it counts as the largest one allowed.
  return Math.max(Math.min(input.cap, MAX_TOURNAMENT_CAP), input.entrants);
}

/** One level's Pools of `n` Fighters at `size` a Pool, as Generate makes them (`phases.service`). */
function poolsOf(n: number, size: number): number[] {
  if (n < 2) return [];
  const count = Math.min(Math.max(1, Math.ceil(n / size)), Math.floor(n / 2));
  return computePoolSizes(n, count).map(totalMatches);
}

/** Each pool round's Pools: its field from the cuts (`plannedTiers`), each level apart. */
function poolRoundsOf(format: TournamentFormat, n: number): FormatBouts['poolRounds'] {
  if (format.start !== 'pools' && format.start !== 'pools-swiss') return [];
  const size = format.poolSize ?? POOL_TARGET_DEFAULT;
  return Array.from({ length: format.poolRounds }, (_, i) => {
    const round = (i + 1) as PoolRound;
    const { upper, lower } = plannedTiers(format, n, round);
    return { round, perPoolCounts: [...poolsOf(upper, size), ...poolsOf(lower, size)] };
  });
}

/** The bracket's bouts for `field` entrants. Above three, a single elimination has its bronze bout. */
function bracketOf(
  format: TournamentFormat,
  field: number,
): Pick<FormatBouts, 'bracket' | 'finals'> {
  if (format.ending === 'none' || field < 2) return { bracket: 0, finals: 0 };
  if (format.ending === 'double_elim') {
    // The grand final and its reset: reserved, though the reset is fought only if owed.
    return { bracket: totalDoubleElimMatches(field, { grandFinalReset: true }), finals: 2 };
  }
  const bronze = field >= 4 ? 1 : 0;
  return { bracket: totalBracketMatches(field) + bronze, finals: 1 + bronze };
}

/**
 * The bouts of `format` for `n` entrants (`headCount`), before its draw. A size asked of the
 * bracket below the field is refused at Generate, and one above it adds byes, not bouts: the
 * bracket is sized on its field alone.
 */
export function estimateFormatBouts(format: TournamentFormat, n: number): FormatBouts {
  if (n < 2) return NO_BOUTS;
  const hasSwiss = format.start === 'swiss' || format.start === 'pools-swiss';
  const field = format.start === 'pools' ? plannedBracketEntrants(format, n) : n;
  return {
    poolRounds: poolRoundsOf(format, n),
    swiss: hasSwiss ? swissBoutCount(n, recommendedRoundCount(n)) : 0,
    ...bracketOf(format, field),
  };
}
