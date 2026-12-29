import { randomInt } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { computePoolSizes, drawRound } from '@myclash/rules/scheduling';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import type { EntrantKind } from '../../events/tournament-kind';
import {
  holdsABout,
  planTierWrites,
  type RoundPool,
  type RoundTarget,
  type RoundWrites,
} from './plan-round-writes';
import type { DrawRoundDto } from './pool-rounds.dto';

/**
 * What a draw stores with its round (`config_json.draw`), and its history line repeats. That line is
 * written in SQL (0353), so nothing masks it: ids, numbers and choices only, never a name or an address.
 */
export interface DrawRecord {
  how: DrawRoundDto['how'];
  keepMetApart: boolean;
  keepClubsApart: boolean;
  seed: number;
  field: string[];
  /** One pick per part read (S2 part 3): the order of the parts is the format's. */
  tiePicks: string[][];
  repeatedBouts: number;
  /**
   * A round with levels: who was drawn into each, as chosen (a lone Lower Fighter, who fills no
   * Pool, included). The Pools page compares who goes on now with this, never with the seats: a
   * move-up changes seats, not the draw (Task 8).
   */
  tiers?: { upper: string[]; lower: string[] };
}

type Entrant = { entrantId: string; clubId: string | null };

/** What a draw asks: its choices, who goes into each level, the pairs met, the first number. */
export interface DrawAsk {
  dto: DrawRoundDto;
  /** The round has levels: Upper and Lower are drawn apart, each into its own Pools. */
  tiered: boolean;
  upper: Entrant[];
  lower: Entrant[];
  met: Set<string> | null;
  first: number;
  /**
   * A draw again at random of a round drawn at random (ruling 1436): the stored seed, and who each
   * level drew with it; none: a new seed is drawn.
   */
  kept?: { seed: number; previous: { upper: readonly string[]; lower: readonly string[] } };
}

/**
 * One draw into the round's Pools as they stand (S2 part 2, Task 11; part 3, Task 7): each level
 * drawn on its own into its own prepared Pools (`drawRound`, balanced or by strength inside the
 * level), planned by level (`planTierWrites`). No Pool of one: a field smaller than the Pools
 * prepared fills fewer, the last go, and a level of 0 or 1 Fighter fills none. A round with levels
 * whose Lower Fighters have no Lower Pool to go into, or a round without levels prepared with Lower
 * Pools, is refused (409 `round_tiers_not_prepared`): prepare it again.
 */
export function drawInto(
  now: readonly RoundPool[],
  ask: DrawAsk,
): { writes: RoundWrites; record: DrawRecord } {
  const levels = drawnLevels(now, ask);
  const seed = ask.kept?.seed ?? randomInt(2 ** 31);
  const drawn = levels.map((level, k) =>
    drawTier(level, {
      ...ask,
      seed: seed + k,
      previous: ask.kept?.previous[level.tier === 'lower' ? 'lower' : 'upper'],
    }),
  );
  const ids = (entrants: Entrant[]) => entrants.map((e) => e.entrantId);
  const record: DrawRecord = {
    how: ask.dto.how,
    keepMetApart: ask.dto.keepMetApart,
    keepClubsApart: ask.dto.keepClubsApart,
    seed,
    field: [...ids(ask.upper), ...ids(ask.lower)],
    tiePicks: (ask.dto.tiePicks ?? []).map((pick) => [...pick]),
    repeatedBouts: drawn.reduce((n, level) => n + level.repeatedBouts, 0),
    ...(ask.tiered ? { tiers: { upper: ids(ask.upper), lower: ids(ask.lower) } } : {}),
  };
  const targets = drawn.flatMap((level) => level.targets);
  return { writes: planTierWrites(now, targets, ask.first), record };
}

/** A level of a draw: its entrants, and the sizes of the Pools they fill. */
interface DrawnLevel<E> {
  tier: PoolTier | null;
  entrants: E[];
  sizes: number[];
}

/**
 * The levels of a field into the Pools prepared, each into its own: what the draw fills and what its
 * check says (`checkDraw`). A level fills at most the Pools prepared for it, of 2 at least; a Pool
 * of 0 or 1 is dropped by `numberedPools`. Refused 409 `round_tiers_not_prepared` as above.
 */
export function drawnLevels<E>(
  prepared: ReadonlyArray<{ tier: PoolTier | null }>,
  field: { tiered: boolean; upper: E[]; lower: E[] },
): Array<DrawnLevel<E>> {
  assertPreparedForTiers(prepared, field);
  const level = (tier: PoolTier | null, entrants: E[], pools: number): DrawnLevel<E> => {
    const filled = Math.max(1, Math.min(pools, Math.floor(entrants.length / 2)));
    return { tier, entrants, sizes: computePoolSizes(entrants.length, filled) };
  };
  if (!field.tiered) return [level(null, field.upper, prepared.length)];
  const lower = prepared.filter((pool) => pool.tier === 'lower').length;
  return [level('upper', field.upper, prepared.length - lower), level('lower', field.lower, lower)];
}

/** One level drawn into its Pools. */
function drawTier(
  { tier, entrants, sizes }: DrawnLevel<Entrant>,
  ask: DrawAsk & { seed: number; previous: readonly string[] | undefined },
): { targets: RoundTarget[]; repeatedBouts: number } {
  const draw = drawRound({
    entrants,
    sizes,
    how: ask.dto.how,
    met: ask.met,
    keepClubsApart: ask.dto.keepClubsApart,
    seed: ask.seed,
    ...(ask.previous ? { previous: ask.previous } : {}),
  });
  const targets = sizes.map((size, i) => ({ size, entrantIds: draw.pools[i]!, tier }));
  return { targets, repeatedBouts: draw.repeatedBouts };
}

/**
 * Refused 409 `draw_leaves_no_pool`: the round, or its Upper level, would have no Pool. A round with
 * no bout is never over, and the step after it would never open. A Fighter alone in the Upper level
 * would be out with no word of it: after "places only" the step after takes the Upper Pools' Fighters
 * alone. A Lower level of 0 or 1 is drawn. Asked before any write, the preparing a draw does first
 * included.
 */
export function assertLeavesAPool(
  field: { tiered: boolean; upper: readonly unknown[] },
  round: PoolRound,
  kind: EntrantKind,
): void {
  if (holdsABout(field.upper.length)) return;
  const what = field.tiered ? `The Upper level of pool round ${round}` : `Pool round ${round}`;
  throw new ConflictException({
    code: 'draw_leaves_no_pool',
    message: `${what} would have no Pool: a Pool needs at least 2 ${kind === 'team' ? 'teams' : 'Fighters'}.`,
  });
}

function assertPreparedForTiers(
  prepared: ReadonlyArray<{ tier: PoolTier | null }>,
  field: { tiered: boolean; lower: readonly unknown[] },
): void {
  const hasLower = prepared.some((pool) => pool.tier === 'lower');
  const lowerUnseated = field.tiered && holdsABout(field.lower.length) && !hasLower;
  if (lowerUnseated || (!field.tiered && hasLower)) {
    throw new ConflictException({
      code: 'round_tiers_not_prepared',
      message:
        'The levels of this round changed since it was prepared: prepare the round again, then draw.',
    });
  }
}
