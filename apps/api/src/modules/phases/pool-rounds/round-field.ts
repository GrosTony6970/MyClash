import { BadRequestException } from '@nestjs/common';
import { roundPoolSizes } from '@myclash/rules/scheduling';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';

/**
 * How many Fighters a pool round holds before it is drawn, Upper and Lower (S2 part 2, Task 10;
 * part 3, Task 6): round 1, those still in, all Upper; a later round, the number that goes on after
 * the round before (everyone: all of them), at most the Fighters it can come from, and with levels
 * the others, or the Lower number of them, in its Lower Pools. It reads the ways back as
 * `stepField` does: after a round drawn with "places only", the next Upper level comes from that
 * round's Upper Fighters alone. Without levels `lower` is 0, and `upper` part 2's number.
 */
export function plannedTiers(
  format: TournamentFormat,
  stillIn: number,
  round: PoolRound,
): { upper: number; lower: number } {
  let now = { upper: stillIn, lower: 0 };
  for (let after = 1; after < round; after++) {
    const cut = format.cuts[after - 1];
    const back = format.cuts[after - 2]?.tiers?.back ?? null;
    const fought = now.upper + now.lower;
    const from = back?.way === 'places' ? now.upper : fought;
    const upper = cut?.goOn == null ? from : Math.min(cut.goOn, from);
    const rest = fought - upper;
    const lower = !cut?.tiers
      ? 0
      : cut.tiers.lower === null
        ? rest
        : Math.min(cut.tiers.lower, rest);
    now = { upper, lower };
  }
  return now;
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
