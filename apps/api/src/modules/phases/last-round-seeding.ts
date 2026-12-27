import { BadRequestException } from '@nestjs/common';
import {
  stepField,
  type PoolRanking,
  type RankedEntrant,
  type SeedLayout,
} from '@myclash/rules/results';
import type { WayBack } from '@myclash/types/tournament-format';
import type { RankingAfter } from '../pool-standings/pool-rounds.service';
import { bracketTakesUpperOnly } from './entrant-reads';
import { seatByPoolPlace, seatRankingInTiers, type OutTiers } from './out-entrants';
import { isDrawn, phaseOfRound } from './pool-phases';
import { tieWords, type TieWords } from './pool-rounds/round-cut';

/**
 * What a bracket seeds from when its Tournament has Pools (S2 part 2; spec, calls 2 and 11): the
 * ranking after the format's LAST pool round (`rankingAfter(t, 'last')`). One round: round 1, as
 * before. Several: the bracket waits for the last one, and only its Fighters take a seat, whatever
 * the ranking card; a Fighter cut before it may rank above one of them under "score first".
 *
 * A last round with levels (S2 part 3, Task 10) seeds by its way back (`stepField`, the bracket's
 * seats as the next step): places only, the Upper Fighters alone; seats, the Upper Fighters then
 * the best Lower ones at the last seeds; one common table, its order. Level at the last seat, the
 * fill waits for the organiser (`seatTies`; operator, 2026-12-25), and a Fighter out is left to `seatRankingInTiers` (rulings 1364,
 * 1365): she is in the order, the tiers replace her. With seats, by a Fighter of her own level
 * (ruling 61, `seatsByLevel`).
 */

/** The way back of the levels the last round was drawn with; null without levels. */
const backOf = (after: Pick<RankingAfter, 'format' | 'round'>): WayBack | null =>
  after.format.cuts[after.round - 2]?.tiers?.back ?? null;

/** The last round as its gate reads it: each Pool's level and status, and no standings. */
type LastRound = Pick<RankingAfter, 'format' | 'phases' | 'round'> & {
  byPool: ReadonlyArray<Pick<RankingAfter['byPool'][number], 'tier' | 'status'>>;
};

/** Ids in order, ranked 1…n. */
const ranked = (ids: readonly string[]): RankedEntrant[] =>
  ids.map((entrantId, i) => ({ rank: i + 1, entrantId }));

/**
 * Whether the last round can seed: missing or not drawn is "not finished", as open Pools are. With
 * levels and places only, the bracket takes nobody from the Lower Pools, so it waits for the Upper
 * Pools alone (ruling 62); seats and one common table wait for every Pool. No Pool to seed from is
 * "no pool data", never "every Pool is done": a last round left without an Upper Pool would fill the
 * bracket with nobody.
 */
export function lastRoundGate(after: LastRound): 'ready' | 'no_pool_data' | 'not_finished' {
  const phase = phaseOfRound(after.phases, after.round);
  if (!phase || !isDrawn(phase)) return 'not_finished';
  const pools = seedingPools(after);
  if (pools.length === 0) return 'no_pool_data';
  return pools.every((pool) => pool.status === 'completed') ? 'ready' : 'not_finished';
}

/**
 * The last round's Pools the bracket seeds from: after places only, its Upper Pools alone. The
 * rule is `bracketTakesUpperOnly`'s, which Claude's bracket draft reads too: `after` is always
 * the ranking after the format's last round (`rankingAfter(t, 'last')`).
 */
function seedingPools<P extends LastRound['byPool'][number]>(after: {
  format: RankingAfter['format'];
  byPool: readonly P[];
}): P[] {
  const upperOnly = bracketTakesUpperOnly(after.format);
  return after.byPool.filter((pool) => !upperOnly || pool.tier === 'upper');
}

/**
 * Who is level at the last bracket seat, with no answer from the organiser: the fill stops there. The
 * parts are read as a pool round's draw reads them (`stepField`), the seats as the next step. An
 * entrant out who may give her seat (`movable`) is no candidate.
 */
export function seatTies(
  after: RankingAfter,
  ask: { seatCount: number; seedingMode: 'overall' | 'by-pool-place' },
  movable: OutTiers,
): TieWords[] {
  const cutBefore = after.rows.filter((row) => row.lastRound !== after.round);
  const field = stepField({
    order: after.rows,
    commonOrder: after.commonRows,
    byPool: after.byPool,
    back: backOf(after),
    next: { goOn: ask.seatCount, by: ask.seedingMode },
    out: new Set([
      ...cutBefore.map((row) => row.entrantId),
      ...movable.madeWith,
      ...movable.outBefore,
    ]),
  });
  return tieWords(after, field);
}

/** The last round's Fighters, best first, ranked 1…n among them: the overall seeds' order. */
export function lastRoundSeeds(after: RankingAfter, seatCount: number): RankedEntrant[] {
  const inRound = after.rows.filter((row) => row.lastRound === after.round);
  const back = backOf(after);
  if (back === null) return ranked(inRound.map((row) => row.entrantId));
  const field = stepField({
    order: after.rows,
    commonOrder: after.commonRows,
    byPool: after.byPool,
    back,
    next: { goOn: seatCount, by: 'overall' },
    out: new Set(after.rows.filter((row) => row.lastRound !== after.round).map((r) => r.entrantId)),
    wait: false,
  });
  const taken = new Set(field.upper);
  const left = (rows: ReadonlyArray<{ entrantId: string; lastRound: number; tier?: string }>) =>
    rows.filter((row) => row.lastRound === after.round && !taken.has(row.entrantId));
  const tail =
    back.way === 'common'
      ? left(after.commonRows)
      : left(inRound).filter((row) => back.way === 'seats' || row.tier === 'upper');
  return ranked([...field.upper, ...tail.map((row) => row.entrantId)]);
}

/**
 * The seats when the Lower Pools have bracket seats (ruling 61): each level keeps its own. A
 * Fighter out gives her seat to the next Fighter of her level; a level with nobody left gives it
 * to the other (call 4). The Upper seats are filled first, then the Lower ones, still the last
 * seeds. Each part is one `seatRankingInTiers`, so a Fighter out keeps her seat when nobody still
 * in can take it (ruling 1364), and the Lower part reads everyone the Upper part left.
 */
function seatsByLevel(
  after: RankingAfter,
  seeds: RankedEntrant[],
  movable: OutTiers,
  seatCount: number,
): RankedEntrant[] {
  const tierOf = new Map(after.rows.map((row) => [row.entrantId, row.tier]));
  const of = (tier: 'upper' | 'lower', skip: ReadonlySet<string> = new Set()) =>
    seeds.map((seed) => seed.entrantId).filter((id) => tierOf.get(id) === tier && !skip.has(id));
  const upperSeats = seeds.slice(0, seatCount).filter((s) => tierOf.get(s.entrantId) === 'upper');
  const upper = seatRankingInTiers(
    ranked([...of('upper'), ...of('lower')]),
    movable,
    upperSeats.length,
  )
    .slice(0, upperSeats.length)
    .map((row) => row.entrantId);
  const taken = new Set(upper);
  const lower = seatRankingInTiers(
    ranked([...of('lower', taken), ...of('upper', taken)]),
    movable,
    seatCount - upper.length,
  );
  return ranked([...upper, ...lower.map((row) => row.entrantId)]);
}

/**
 * Each Pool of the last round, its places 1…n in the order "By Pool place" reads (`byPool`). After
 * a round with levels and places only, its Upper Pools alone.
 */
export function lastRoundPools(after: RankingAfter): PoolRanking[] {
  return seedingPools(after).map((pool) => ({
    poolId: pool.poolId,
    rows: pool.rows.map((row, i) => ({ rank: i + 1, entrantId: row.entrantId })),
  }));
}

/**
 * Why a bracket cannot seed from a last round with levels, or null (S2 part 3, plan call 9): seats
 * for the Lower level that leave the Upper level none (`lower_seats_fill_bracket`), and seats
 * seeded by Pool place, which would place two Pool sets in one bracket
 * (`pool_place_with_lower_seats`: seed overall, the Lower seats last). 400s by code, as the fill's
 * other seeding refusals, so the bracket page words them.
 */
export function tiersSeatingRefusal(
  after: Pick<RankingAfter, 'format' | 'round'>,
  ask: { seatCount: number; seedingMode: 'overall' | 'by-pool-place' },
): BadRequestException | null {
  const back = backOf(after);
  if (back?.way !== 'seats') return null;
  if (back.seats >= ask.seatCount) {
    return new BadRequestException({
      code: 'lower_seats_fill_bracket',
      message: `${back.seats} bracket seats for the Lower Pools leave the Upper Pools none of ${ask.seatCount}.`,
    });
  }
  if (ask.seedingMode === 'by-pool-place') {
    return new BadRequestException({
      code: 'pool_place_with_lower_seats',
      message:
        'With bracket seats for the Lower Pools, the bracket seeds overall, not by Pool place.',
    });
  }
  return null;
}

/**
 * The bracket's seats from the last round: by Pool place, every place of every Pool counts
 * (rulings 1387, 1393), a place with too few seats giving them to its best overall (decision 49);
 * overall, the seeds in order. Who is out is seated by her tier (`movable`, ruling 1365).
 */
export function lastRoundSeating(
  after: RankingAfter,
  ask: { seatCount: number; seedingMode: 'overall' | 'by-pool-place'; layout: SeedLayout },
  movable: OutTiers,
): { rankings: RankedEntrant[]; placementExhaustive?: boolean } {
  const seeds = lastRoundSeeds(after, ask.seatCount);
  if (ask.seedingMode !== 'by-pool-place') {
    if (backOf(after)?.way === 'seats') {
      return { rankings: seatsByLevel(after, seeds, movable, ask.seatCount) };
    }
    return { rankings: seatRankingInTiers(seeds, movable, ask.seatCount) };
  }
  const overallRank = new Map(seeds.map((r) => [r.entrantId, r.rank]));
  return seatByPoolPlace(lastRoundPools(after), movable, ask.seatCount, ask.layout, {
    overallRank,
  });
}
