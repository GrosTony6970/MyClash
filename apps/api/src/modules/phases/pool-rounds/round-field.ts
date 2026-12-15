import { BadRequestException } from '@nestjs/common';
import { roundPoolSizes } from '@myclash/rules/scheduling';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';

/**
 * How many Fighters a pool round holds before it is drawn (S2 part 2, Task 10): round 1, those
 * still in; a later round, the number that goes on after the round before, at most the Fighters of
 * that round. Everyone going on is the round before's number. Round 3 counts on round 2's.
 */
export function plannedFighters(
  format: TournamentFormat,
  stillIn: number,
  round: PoolRound,
): number {
  let fighters = stillIn;
  for (let after = 1; after < round; after++) {
    const goOn = format.cuts[after - 1]?.goOn ?? null;
    if (goOn !== null) fighters = Math.min(goOn, fighters);
  }
  return fighters;
}

/** Generate Pools' own default: Pools of about eight. */
const DEFAULT_TARGET_SIZE = 8;

/**
 * The sizes of a round's Pools from a number of Pools or a Pool size (one apart at most, the
 * short ones last, `roundPoolSizes`). A Pool of fewer than 2 is refused: it would hold no bout.
 */
export function roundSizes(
  fighters: number,
  ask: { poolCount?: number; targetSize?: number },
): number[] {
  const pools =
    ask.poolCount ?? Math.max(1, Math.ceil(fighters / (ask.targetSize ?? DEFAULT_TARGET_SIZE)));
  const sizes = roundPoolSizes(fighters, pools);
  if (sizes.length === 0 || Math.min(...sizes) < 2) {
    throw new BadRequestException({
      code: 'pool_size_below_two',
      message: `${fighters} Fighters in ${pools} Pools leaves a Pool with fewer than 2: no bout.`,
    });
  }
  return sizes;
}
