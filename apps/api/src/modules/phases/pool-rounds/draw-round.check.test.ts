/**
 * What a draw would do, asked before it (`DrawRoundService.checkDraw`; slice S7, ruling 1062). Each
 * world is checked, then drawn on the same database: who goes on, the Pools, the numbers and the
 * bouts that go are the same, and the check sends nothing. Round 1 is over, `e-01` the best.
 */
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import type { DrawRoundDto } from './pool-rounds.dto';
import {
  type CheckWorld,
  type PoolSeed,
  T,
  drawDb,
  entrantIds,
  expectNothingSent,
  nameOf,
  placedBoutsDeleted,
} from './round-checks.fixtures';

vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

const ASK: DrawRoundDto = { how: 'balanced', keepMetApart: false, keepClubsApart: false };
const DRAWN_AT = '2026-12-19T13:00:00.123456+00:00';
const AGAIN: DrawRoundDto = { ...ASK, again: { drawnAt: DRAWN_AT } };
const EVERYONE = [{ goOn: null, by: 'overall' }];
/** 8 go Upper, everyone else Lower. */
const LEVELS = [{ goOn: 8, by: 'overall', tiers: { lower: null, back: { way: 'places' } } }];

/** `count` Pools of `size` from Pool `from`, every bout placed. */
const pools = (count: number, size: number, from = 5, tier?: PoolSeed['tier']): PoolSeed[] =>
  Array.from({ length: count }, (_, i) => ({
    number: from + i,
    size,
    placed: 999,
    ...(tier ? { tier } : {}),
  }));

/**
 * The check of `dto` on `w`, then its draw: the Pools, the field and the bouts that go are compared
 * here, for every world; each test then says what its world is about.
 */
async function checkThenDraw(w: CheckWorld, dto: DrawRoundDto = ASK) {
  const world = drawDb(w);
  const check = await world.draw.checkDraw(T, 2, dto, 'u-1');
  expectNothingSent(world.db);

  const answer = await world.draw.drawRound(T, 2, dto, 'u-1');
  const writes = world.sent.writes.at(-1)!;
  const draw = world.sent.draws[0]!;
  expect(
    writes.pools.map((pool) => ({
      number: pool.sortOrder + 1,
      name: pool.name,
      size: pool.members!.length,
      tier: pool.tier,
    })),
  ).toEqual(check.pools);
  const [upper, lower] = [check.upper, check.lower].map((level) => level.map((e) => e.entrantId));
  expect(draw.field).toEqual([...upper!, ...lower!]);
  if (draw.tiers) expect(draw.tiers).toEqual({ upper, lower });
  expect(answer.fighters).toBe(check.upper.length + check.lower.length);
  expect(world.sent.seen.at(-1)).toBe(check.drawnAt);
  if (w.round2) {
    expect(writes.removePools).toHaveLength(check.poolsGone.length);
    expect(placedBoutsDeleted(world.tables, writes)).toBe(check.placedBoutsGone);
    const added = writes.pools.flatMap((pool) => pool.bouts.filter((b) => b.boutId === null));
    expect(added).toHaveLength(check.newBoutsWithoutTime);
  } else {
    expect(writes.pools.flatMap((pool) => pool.bouts)).toHaveLength(check.newBoutsWithoutTime);
  }
  return { ...world, check, writes };
}

const NO_LOSS = {
  placedBoutsGone: 0,
  poolsGone: [],
  dutiesGone: 0,
  newBoutsWithoutTime: 0,
  renumbers: false,
};

describe('a prepared round', () => {
  it('as many as it was prepared for: who goes on by name and club, nothing lost', async () => {
    const { check, db, rankingAfter } = await checkThenDraw({
      entrants: 12,
      cuts: [{ goOn: 8, by: 'overall' }],
      round2: { pools: pools(2, 4) },
    });
    expect(check).toEqual({
      kind: 'individual',
      upper: entrantIds(8).map((id) => ({
        entrantId: id,
        name: nameOf(id),
        club: `Club of ${id}`,
        nameShared: false,
      })),
      lower: [],
      pools: [
        { number: 5, name: 'Pool 5', size: 4, tier: null },
        { number: 6, name: 'Pool 6', size: 4, tier: null },
      ],
      prepared: true,
      drawnAt: null,
      ...NO_LOSS,
    });
    expect(rankingAfter.mock.calls[0]).toEqual([T, 1]);
    expect(selectsFor(db.from, 'pools')).toContain(
      'id, name, sort_order, tier, matches(id, match_number_label, scheduled_at, lice_id)',
    );
  });

  it('says whose name another of the round before has, though that one does not go on', async () => {
    const { check } = await checkThenDraw({
      entrants: 12,
      cuts: [{ goOn: 8, by: 'overall' }],
      names: { 'e-02': 'Jean Martin', 'e-11': 'MARTIN Jéan' },
      round2: { pools: pools(2, 4) },
    });
    expect(check.upper.filter((e) => e.nameShared).map((e) => e.entrantId)).toEqual(['e-02']);
  });

  it('five withdrew since: the placed bouts they leave go', async () => {
    const { check } = await checkThenDraw({
      entrants: 24,
      cuts: EVERYONE,
      out: entrantIds(5),
      round2: { pools: pools(4, 6) },
    });
    // 24 in four Pools of 6 was 60 bouts; 19 in Pools of 5, 5, 5 and 4 is 36.
    expect(check.pools.map((pool) => pool.size)).toEqual([5, 5, 5, 4]);
    expect(check).toMatchObject({ ...NO_LOSS, placedBoutsGone: 24 });
  });

  it('more Pools than the field fills: the last ones go with their bouts', async () => {
    const { check, writes } = await checkThenDraw({
      entrants: 24,
      cuts: EVERYONE,
      out: entrantIds(24).slice(5),
      round2: { pools: pools(4, 6) },
    });
    expect(check.pools.map((pool) => [pool.number, pool.size])).toEqual([
      [5, 3],
      [6, 2],
    ]);
    // Two whole Pools of 15 bouts; 12 of Pool 5's and 14 of Pool 6's.
    expect(check).toMatchObject({
      ...NO_LOSS,
      poolsGone: [
        { name: 'Pool 7', tier: null },
        { name: 'Pool 8', tier: null },
      ],
      placedBoutsGone: 56,
    });
    expect(writes.removePools).toEqual(['pool-7', 'pool-8']);
  });

  it('a renamed Pool keeps its name, and one that goes is named by it', async () => {
    const [five, six, seven] = pools(3, 4) as [PoolSeed, PoolSeed, PoolSeed];
    const { check } = await checkThenDraw({
      entrants: 12,
      cuts: EVERYONE,
      out: entrantIds(12).slice(4),
      round2: { pools: [{ ...five, name: 'Gold' }, six, { ...seven, name: 'Bronze' }] },
    });
    expect(check.pools.map((pool) => [pool.number, pool.name])).toEqual([
      [5, 'Gold'],
      [6, 'Pool 6'],
    ]);
    expect(check.poolsGone).toEqual([{ name: 'Bronze', tier: null }]);
  });

  it('fewer seats than the field: the Pools grow, with bouts that have no time', async () => {
    const { check } = await checkThenDraw({
      entrants: 24,
      cuts: EVERYONE,
      round2: { pools: pools(2, 6) },
    });
    expect(check.pools.map((pool) => pool.size)).toEqual([12, 12]);
    expect(check).toMatchObject({ ...NO_LOSS, newBoutsWithoutTime: 102 });
  });

  it('a round 3 prepared behind it: numbered again only when this round loses a Pool', async () => {
    const behind = (out: string[]): CheckWorld => ({
      entrants: 12,
      cuts: [...EVERYONE, { goOn: 4, by: 'overall' }],
      out,
      round2: { pools: pools(3, 4) },
      round3: [{ number: 8, size: 4 }],
    });
    expect((await checkThenDraw(behind([]))).check.renumbers).toBe(false);
    expect((await checkThenDraw(behind(entrantIds(7)))).check.renumbers).toBe(true);
  });
});

describe('a round with levels', () => {
  const prepared = [...pools(2, 4, 5, 'upper'), ...pools(1, 4, 7, 'lower')];

  it('each level into its own Pools, named apart', async () => {
    const { check } = await checkThenDraw({
      entrants: 12,
      cuts: LEVELS,
      round2: { pools: prepared },
    });
    expect(check.upper.map((e) => e.entrantId)).toEqual(entrantIds(8));
    expect(check.lower.map((e) => e.entrantId)).toEqual(entrantIds(12).slice(8));
    expect(check.pools).toEqual([
      { number: 5, name: 'Pool 5', size: 4, tier: 'upper' },
      { number: 6, name: 'Pool 6', size: 4, tier: 'upper' },
      { number: 7, name: 'Pool 7', size: 4, tier: 'lower' },
    ]);
    expect(check).toMatchObject(NO_LOSS);
  });

  it('one Lower alone: she is named, and the Lower Pool goes', async () => {
    const { check } = await checkThenDraw({
      entrants: 12,
      cuts: LEVELS,
      out: entrantIds(3),
      round2: { pools: prepared },
    });
    expect(check.lower.map((e) => e.entrantId)).toEqual(['e-12']);
    expect(check.pools.map((pool) => pool.tier)).toEqual(['upper', 'upper']);
    expect(check).toMatchObject({
      ...NO_LOSS,
      poolsGone: [{ name: 'Pool 7', tier: 'lower' }],
      placedBoutsGone: 6,
    });
  });
});

describe('a round with nothing prepared', () => {
  it('is sized from those still in, as its preparation is, a late Registration among them', async () => {
    // 24 ranked after round 1, 9 registered since: 33 still in make 5 Pools of about eight, which
    // the 24 of the ranking fill. Sized from the 24 alone it would be 3.
    const { check, sent } = await checkThenDraw({
      entrants: 24,
      cuts: EVERYONE,
      late: Array.from({ length: 9 }, (_, i) => `late-${i}`),
    });
    expect(sent.prepared).toHaveLength(5);
    expect(check.pools.map((pool) => [pool.number, pool.size])).toEqual([
      [5, 5],
      [6, 5],
      [7, 5],
      [8, 5],
      [9, 4],
    ]);
    expect(check).toMatchObject({ ...NO_LOSS, prepared: false, newBoutsWithoutTime: 46 });
    expect(check.drawnAt).toBeNull();
  });

  it('with levels: the sizes asked for each level', async () => {
    const { check } = await checkThenDraw(
      { entrants: 14, cuts: LEVELS },
      { ...ASK, poolCount: 2, lower: { poolCount: 1 } },
    );
    expect(check.pools).toEqual([
      { number: 5, name: 'Pool 5', size: 4, tier: 'upper' },
      { number: 6, name: 'Pool 6', size: 4, tier: 'upper' },
      { number: 7, name: 'Pool 7', size: 6, tier: 'lower' },
    ]);
  });
});

describe('a round drawn already, drawn again', () => {
  const drawn: CheckWorld = {
    entrants: 12,
    cuts: EVERYONE,
    round2: { pools: pools(2, 6), drawnAt: DRAWN_AT },
  };

  it("says the round's own time of draw, and what goes with those who left since", async () => {
    const { check, db } = await checkThenDraw({ ...drawn, out: ['e-01'] }, AGAIN);
    expect(check).toMatchObject({
      ...NO_LOSS,
      prepared: true,
      drawnAt: DRAWN_AT,
      placedBoutsGone: 5,
    });
    expect(filtersFor(db.from, 'matches', 'in')[0]).toEqual([
      'status',
      ['running', 'paused', 'completed'],
    ]);
    expect(filtersFor(db.from, 'matches', 'eq')[0]).toEqual(['phase_id', 'r2']);
  });
});

describe('a team Tournament', () => {
  it('names its teams, with no club', async () => {
    const { check, db } = await checkThenDraw({
      entrants: 8,
      kind: 'team',
      cuts: EVERYONE,
      out: ['e-08'],
      round2: { pools: pools(2, 4) },
    });
    expect(check.kind).toBe('team');
    expect(check.upper).toHaveLength(7);
    expect(check.upper[0]).toMatchObject({ entrantId: 'e-01', name: 'Entrant 01', club: null });
    expect(check).toMatchObject({ ...NO_LOSS, placedBoutsGone: 3 });
    expect(selectsFor(db.from, 'registrations')).toEqual([]);
  });

  it('with levels, nothing prepared', async () => {
    const { check } = await checkThenDraw(
      { entrants: 12, kind: 'team', cuts: LEVELS },
      { ...ASK, poolCount: 2 },
    );
    expect(check.pools.map((pool) => [pool.number, pool.size, pool.tier])).toEqual([
      [5, 4, 'upper'],
      [6, 4, 'upper'],
      [7, 4, 'lower'],
    ]);
  });
});
