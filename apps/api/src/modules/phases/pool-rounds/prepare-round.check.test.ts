/**
 * What a preparation would do, asked before it (`PrepareRoundService.checkPrepare`; slice S7, ruling
 * 1062). Each world is checked, then written: the Pools, the numbers and the bouts that go are the
 * same, and the check sends nothing. Marie's Longsword has 40 Fighters in Pools 1 to 4; 24 go on.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import {
  type CheckWorld,
  T,
  checkDb,
  entrantIds,
  expectNothingSent,
  placedBoutsDeleted,
  refusalOf,
  seatsFor,
} from './round-checks.fixtures';
import type { PrepareRoundDto } from './pool-rounds.dto';

const TWO_ROUNDS = [{ goOn: 24, by: 'overall' }];
const THREE_ROUNDS = [...TWO_ROUNDS, { goOn: 8, by: 'overall' }];
/** 8 go Upper, 8 go Lower. */
const LEVELS = [{ goOn: 8, by: 'overall', tiers: { lower: 8, back: { way: 'places' } } }];

/** Round 2 prepared as `count` Pools of `size`, from Pool 5, every bout placed. */
const pools = (count: number, size: number) =>
  Array.from({ length: count }, (_, i) => ({ number: 5 + i, size, placed: 999 }));

/** The check of `dto` on `w`, then its write on the same database. */
async function checkThenWrite(w: CheckWorld, dto: PrepareRoundDto) {
  const world = checkDb(w);
  const check = await world.prepare.checkPrepare(T, 2, dto);
  expectNothingSent(world.db);
  const written = await world.prepare.prepareRound(T, 2, dto);
  return { ...world, check, written };
}

describe('the check of a round not prepared', () => {
  it('says the Pools the write makes: 24 in Pools 5 to 8, 60 bouts with no time', async () => {
    const { check, sent, written } = await checkThenWrite(
      { entrants: 40, cuts: TWO_ROUNDS },
      { poolCount: 4 },
    );
    expect(check).toEqual({
      kind: 'individual',
      fighters: 24,
      targets: [5, 6, 7, 8].map((number) => ({
        number,
        name: `Pool ${number}`,
        size: 6,
        tier: null,
      })),
      was: null,
      placedBoutsGone: 0,
      poolsGone: [],
      dutiesGone: 0,
      newBoutsWithoutTime: 60,
      renumbers: false,
    });
    expect(written).toMatchObject({ pools: 4, fighters: 24 });
    expect(
      sent.prepared.map((pool) => ({
        number: pool.sort_order + 1,
        name: pool.name,
        size: seatsFor(pool.labels.length),
        tier: pool.tier,
      })),
    ).toEqual(check.targets);
    expect(sent.prepared.flatMap((pool) => pool.labels)).toHaveLength(check.newBoutsWithoutTime);
  });

  it('with levels: the Upper Pools, then the Lower ones, each sized on its own', async () => {
    const { check, sent } = await checkThenWrite(
      { entrants: 40, cuts: LEVELS },
      { poolCount: 2, lower: { poolCount: 1 } },
    );
    expect(check).toMatchObject({ fighters: 16, was: null });
    expect(check.targets).toEqual([
      { number: 5, name: 'Pool 5', size: 4, tier: 'upper' },
      { number: 6, name: 'Pool 6', size: 4, tier: 'upper' },
      { number: 7, name: 'Pool 7', size: 8, tier: 'lower' },
    ]);
    expect(
      sent.prepared.map((pool) => [pool.sort_order + 1, seatsFor(pool.labels.length), pool.tier]),
    ).toEqual(check.targets.map((pool) => [pool.number, pool.size, pool.tier]));
  });

  it('a team Tournament: sized from the teams still in', async () => {
    const { check, db } = await checkThenWrite(
      { entrants: 8, kind: 'team', cuts: [{ goOn: null, by: 'overall' }], out: ['e-08'] },
      { poolCount: 2 },
    );
    expect(check).toMatchObject({
      kind: 'team',
      fighters: 7,
      targets: [
        { number: 5, name: 'Pool 5', size: 4, tier: null },
        { number: 6, name: 'Pool 6', size: 3, tier: null },
      ],
    });
    expect(selectsFor(db.from, 'registrations')).toEqual([]);
    expect(filtersFor(db.from, 'teams', 'is')).toContainEqual(['out_status', null]);
  });
});

describe('the check of a round prepared already', () => {
  it('fewer Pools: the last one goes with its placed bouts, those that grow get bouts with no time', async () => {
    const { check, sent, tables } = await checkThenWrite(
      { entrants: 40, cuts: TWO_ROUNDS, round2: { pools: pools(4, 6) } },
      { poolCount: 3 },
    );
    // Pool 8 goes with its 15 bouts; Pools 5 to 7 take 8 seats: 28 bouts each, 13 more than before.
    expect(check).toMatchObject({
      was: { pools: 4 },
      poolsGone: [{ name: 'Pool 8', tier: null }],
      placedBoutsGone: 15,
      newBoutsWithoutTime: 39,
      renumbers: false,
    });
    const writes = sent.writes[0]!;
    expect(writes.pools.map((pool) => [pool.sortOrder + 1, seatsFor(pool.bouts.length)])).toEqual(
      check.targets.map((pool) => [pool.number, pool.size]),
    );
    expect(writes.removePools).toEqual(['pool-8']);
    expect(placedBoutsDeleted(tables, writes)).toBe(check.placedBoutsGone);
    const added = writes.pools.flatMap((pool) => pool.bouts.filter((b) => b.boutId === null));
    expect(added).toHaveLength(check.newBoutsWithoutTime);
  });

  it('more Pools: no Pool goes, but the bouts too many in those that stay do', async () => {
    const { check, sent, tables } = await checkThenWrite(
      { entrants: 40, cuts: TWO_ROUNDS, round2: { pools: pools(3, 8) } },
      { poolCount: 4 },
    );
    // Pools 5 to 7 fall from 28 to 15 bouts; Pool 8 is new with 15.
    expect(check).toMatchObject({
      was: { pools: 3 },
      poolsGone: [],
      placedBoutsGone: 39,
      newBoutsWithoutTime: 15,
    });
    expect(placedBoutsDeleted(tables, sent.writes[0]!)).toBe(39);
  });

  it('a bout with neither time nor piste goes without being counted as placed', async () => {
    const { check } = await checkThenWrite(
      {
        entrants: 40,
        cuts: TWO_ROUNDS,
        round2: { pools: [...pools(3, 6), { number: 8, size: 6, placed: 2 }] },
      },
      { poolCount: 3 },
    );
    // Pool 8's first bout has a time, its second a piste, its 13 others nothing.
    expect(check.placedBoutsGone).toBe(2);
  });

  it('with levels: the Upper Pool too many goes, the Lower one stays and is numbered again', async () => {
    const { check, sent } = await checkThenWrite(
      {
        entrants: 40,
        cuts: LEVELS,
        round2: {
          pools: [
            { number: 5, size: 4, tier: 'upper', placed: 999 },
            { number: 6, name: 'Silver', size: 4, tier: 'upper', placed: 999 },
            { number: 7, name: 'Gold', size: 8, tier: 'lower', placed: 999 },
          ],
        },
      },
      { poolCount: 1, lower: { poolCount: 1 } },
    );
    expect(check.targets).toEqual([
      { number: 5, name: 'Pool 5', size: 8, tier: 'upper' },
      { number: 6, name: 'Gold', size: 8, tier: 'lower' },
    ]);
    expect(check).toMatchObject({
      was: { pools: 3 },
      poolsGone: [{ name: 'Silver', tier: 'upper' }],
      placedBoutsGone: 6,
    });
    expect(sent.writes[0]!.removePools).toEqual(['pool-6']);
    expect(sent.writes[0]!.pools.map((pool) => [pool.poolId, pool.sortOrder + 1])).toEqual([
      ['pool-5', 5],
      ['pool-7', 6],
    ]);
  });
});

describe('a Pool that goes and one that takes its number', () => {
  it('Upper Pool 6 goes, Lower Pool 7 becomes Pool 6: the level tells them apart', async () => {
    const { check, sent } = await checkThenWrite(
      {
        entrants: 40,
        cuts: LEVELS,
        round2: {
          pools: [
            { number: 5, size: 4, tier: 'upper' },
            { number: 6, size: 4, tier: 'upper' },
            { number: 7, size: 8, tier: 'lower' },
          ],
        },
      },
      { poolCount: 1, lower: { poolCount: 1 } },
    );
    expect(check.poolsGone).toEqual([{ name: 'Pool 6', tier: 'upper' }]);
    expect(check.targets[1]).toEqual({ number: 6, name: 'Pool 6', size: 8, tier: 'lower' });
    expect(sent.writes[0]!.removePools).toEqual(['pool-6']);
    expect(sent.writes[0]!.pools[1]).toMatchObject({ poolId: 'pool-7', name: 'Pool 6' });
  });
});

describe('a round 3 prepared behind round 2', () => {
  const behind: CheckWorld = {
    entrants: 40,
    cuts: THREE_ROUNDS,
    round2: { pools: pools(4, 6) },
    round3: [
      { number: 9, size: 4 },
      { number: 10, size: 4 },
    ],
  };

  it('another number of Pools in round 2 numbers it again', async () => {
    const { check, db } = await checkThenWrite(behind, { poolCount: 3 });
    expect(check.renumbers).toBe(true);
    // Round 2's own Pools, then round 3's: each by its phase.
    expect(filtersFor(db.from, 'pools', 'eq').slice(0, 2)).toEqual([
      ['phase_id', 'r2'],
      ['phase_id', 'r3'],
    ]);
  });

  it('the same number of Pools leaves it as it is', async () => {
    expect((await checkThenWrite(behind, { poolCount: 4 })).check.renumbers).toBe(false);
  });
});

describe('a check refuses as its write does', () => {
  const drawnAt = '2026-12-19T13:00:00Z';
  const refusals: Array<[string, CheckWorld, PrepareRoundDto, 2 | 3]> = [
    ['round_not_in_format', { entrants: 40, cuts: TWO_ROUNDS }, {}, 3],
    ['round_before_missing', { entrants: 40, cuts: TWO_ROUNDS, noRound1: true }, {}, 2],
    ['pool_size_below_two', { entrants: 40, cuts: TWO_ROUNDS }, { poolCount: 13 }, 2],
    ['round_has_no_tiers', { entrants: 40, cuts: TWO_ROUNDS }, { lower: { poolCount: 1 } }, 2],
    [
      'round_already_drawn',
      { entrants: 40, cuts: TWO_ROUNDS, round2: { pools: pools(4, 6), drawnAt } },
      { poolCount: 4 },
      2,
    ],
  ];

  it.each(refusals)('%s', async (code, w, dto, round) => {
    const asked = checkDb(w);
    const check = await refusalOf(asked.prepare.checkPrepare(T, round, dto));
    expectNothingSent(asked.db);
    expect(check.body.code).toBe(code);
    expect(check).toEqual(await refusalOf(checkDb(w).prepare.prepareRound(T, round, dto)));
  });

  it('a withdrawal between two checks changes the answer', async () => {
    const size = async (out: string[]) =>
      (
        await checkDb({ entrants: 24, cuts: TWO_ROUNDS, out }).prepare.checkPrepare(T, 2, {
          poolCount: 4,
        })
      ).fighters;
    expect([await size([]), await size(entrantIds(5))]).toEqual([24, 19]);
  });
});
