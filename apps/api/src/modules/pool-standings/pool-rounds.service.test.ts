/**
 * The ranking after a pool round (`pool-rounds.service.ts`). The story (`pool-rounds.fixtures.ts`):
 * in round 1 Anna beat Ben in Pool 1 and Chloé beat Dan in Pool 2; Anna and Chloé went on, and in
 * round 2, Pool 3, Chloé beat Anna. Every bout ended 5-2.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { roundsWorld } from './pool-rounds.fixtures';

const DRAWN = '2026-12-15T13:00:00Z';
const format = (ranking: string) => ({
  poolRounds: 2,
  cuts: [{ goOn: 2, by: 'overall' }],
  ranking,
});
const names = (rows: ReadonlyArray<{ entrantId: string }>) => rows.map((row) => row.entrantId);

describe('rankingAfter', () => {
  it('after round 2, last round only: its two Fighters, then those cut by round 1', async () => {
    const { rounds } = roundsWorld(DRAWN, format('last-round'));

    const after = await rounds.rankingAfter('t-1', 2);

    expect(names(after.rows)).toEqual(['chloe', 'anna', 'ben', 'dan']);
    expect(after.rows.map((row) => row.lastRound)).toEqual([2, 2, 1, 1]);
    // Ben and Dan lost alike: level on everything, parted by the alphabet only, and it says so.
    expect(after.rows.map((row) => row.levelWithAbove)).toEqual([false, false, false, true]);
    expect(after.roundOver).toBe(true);
    expect(after.format.ranking).toBe('last-round');
  });

  // Ben and Dan are level for 3rd. The organiser answered: Dan first (0359).
  it('level Fighters stand in the order the organiser picked, and are level no more', async () => {
    const pick = {
      tournament_id: 't-1',
      kind: 'places',
      groups: [{ registrationIds: ['dan'] }, { registrationIds: ['ben'] }],
      picked_at: DRAWN,
    };
    const { rounds, supabase } = roundsWorld(
      DRAWN,
      format('last-round'),
      false,
      true,
      false,
      'individual',
      [pick, { ...pick, tournament_id: 't-other', groups: [] }],
    );

    const after = await rounds.rankingAfter('t-1', 2);

    expect(after.rows.map((row) => [row.rank, row.entrantId, row.levelWithAbove])).toEqual([
      [1, 'chloe', false],
      [2, 'anna', false],
      [3, 'dan', false],
      [4, 'ben', false],
    ]);
    expect(names(after.commonRows)).toEqual(['chloe', 'anna', 'dan', 'ben']);
    expect(selectsFor(supabase.from, 'level_picks')).toEqual(['kind, groups']);
    // The Standings tab shows the same order.
    const table = await rounds.overallTable('t-1', 1);
    expect('rows' in table && names(table.rows)).toEqual(['anna', 'chloe', 'dan', 'ben']);
    expect('rows' in table && table.rows[0]).not.toHaveProperty('levelWithAbove');
  });

  it("a row keeps the standings' side fields", async () => {
    const { rounds } = roundsWorld(DRAWN, format('last-round'));
    const [chloe] = (await rounds.rankingAfter('t-1', 2)).rows;
    expect(chloe).toMatchObject({ entrantId: 'chloe', kind: 'individual', rank: 1 });
  });

  it('all rounds: the averages, Anna one win of two', async () => {
    const { rounds } = roundsWorld(DRAWN, format('stage-first'));
    const after = await rounds.rankingAfter('t-1', 2);
    expect(after.rows.find((row) => row.entrantId === 'anna')!.stats['W']).toBe(0.5);
  });

  it('all rounds, round 2 drawn and not started: it counts in no average, Anna one win of one', async () => {
    const { rounds, supabase } = roundsWorld(DRAWN, format('stage-first'), false, false);
    const after = await rounds.rankingAfter('t-1', 2);
    expect(after.rows.find((row) => row.entrantId === 'anna')!.stats['W']).toBe(1);
    expect(filtersFor(supabase.from, 'matches', 'in')).toContainEqual([
      'status',
      ['running', 'paused', 'completed'],
    ]);
  });

  it("each Pool of the round, best first: what 'By Pool place' reads", async () => {
    const { rounds } = roundsWorld(DRAWN, format('last-round'));
    const after = await rounds.rankingAfter('t-1', 2);
    expect(after.byPool.map((pool) => [pool.poolId, names(pool.rows)])).toEqual([
      ['pool-3', ['chloe', 'anna']],
    ]);
    const first = await rounds.rankingAfter('t-1', 1);
    expect(first.byPool.map((pool) => [pool.poolId, names(pool.rows)])).toEqual([
      ['pool-1', ['anna', 'ben']],
      ['pool-2', ['chloe', 'dan']],
    ]);
    expect(first.byPool[0]!.rows.map((row) => row.levelWithAbove)).toEqual([false, false]);
  });

  it('a round not drawn has no Pool to read', async () => {
    const { rounds } = roundsWorld(null, format('last-round'));
    expect((await rounds.rankingAfter('t-1', 2)).byPool).toEqual([]);
  });

  it('after round 1: round 1 alone, over', async () => {
    const { rounds } = roundsWorld(DRAWN, format('last-round'));
    const after = await rounds.rankingAfter('t-1', 1);
    expect(names(after.rows).sort()).toEqual(['anna', 'ben', 'chloe', 'dan']);
    expect(after.roundOver).toBe(true);
  });

  it('a round prepared and not drawn counts for nothing, and is not over', async () => {
    const { rounds } = roundsWorld(null, format('last-round'));
    const after = await rounds.rankingAfter('t-1', 2);
    expect(after.rows.every((row) => row.lastRound === 1)).toBe(true);
    expect(after.roundOver).toBe(false);
  });

  it('a round with a bout to fight is not over', async () => {
    const { rounds } = roundsWorld(DRAWN, format('last-round'), true);
    expect((await rounds.rankingAfter('t-1', 2)).roundOver).toBe(false);
  });

  // Pools of different sizes: the order over the rounds reads the number the tables lead with.
  it.each([
    ['on', { comparePerBout: true }, 'winsPerBout'],
    ['off', {}, 'W'],
  ])('ranks by the wins per bout when the switch is on: %s', async (_name, settings, key) => {
    const rules = {
      ruleset_code: 'Generic_PointsCap',
      ruleset_version: '1.0.0',
      ruleset_config: settings,
    };
    const { rounds, supabase } = roundsWorld(
      DRAWN,
      format('last-round'),
      false,
      true,
      false,
      'individual',
      [],
      rules,
    );

    const after = await rounds.rankingAfter('t-1', 2);

    expect(names(after.rows)).toEqual(['chloe', 'anna', 'ben', 'dan']);
    expect(after.rows[1]!.decidingTiebreak?.key).toBe(key);
    expect(selectsFor(supabase.from, 'tournaments')).toContain('ruleset_config');
  });

  it("reads the Tournament's format", async () => {
    const { rounds, supabase } = roundsWorld(DRAWN, format('last-round'));
    await rounds.rankingAfter('t-1', 2);
    expect(selectsFor(supabase.from, 'tournaments')).toContain('format_json');
  });
});

describe('the overall table of a round (call 4)', () => {
  it("round 2: the ranking that decides who goes on, among round 2's Fighters", async () => {
    const { rounds } = roundsWorld(DRAWN, format('stage-first'));

    const table = await rounds.overallTable('t-1', 2);

    const rows = 'rows' in table ? table.rows : [];
    expect(rows.map((row) => [row.entrantId, row.rank, row.stats['W']])).toEqual([
      ['chloe', 1, 1],
      ['anna', 2, 0.5],
    ]);
  });

  it('the round shown is round 2 once drawn', async () => {
    const { rounds } = roundsWorld(DRAWN, format('last-round'));
    const table = await rounds.overallTable('t-1', 'shown');
    expect(names('rows' in table ? table.rows : [])).toEqual(['chloe', 'anna']);
  });

  it('round 1: its own table, as before', async () => {
    const { rounds } = roundsWorld(DRAWN, format('stage-first'));
    const table = await rounds.overallTable('t-1', 1);
    const rows = 'rows' in table ? table.rows : [];
    expect(rows).toHaveLength(4);
    expect(rows[0]).not.toHaveProperty('lastRound');
  });
});

/**
 * S2 part 3, Task 5: round 2 with levels, Pool 3 Upper (Chloé beat Anna), Pool 4 Lower (Dan beat
 * Ben). By the table alone Dan, one win, would rank above Anna.
 */
describe('a round with levels', () => {
  const withTiers = (way: 'places' | 'common') => ({
    ...format('last-round'),
    cuts: [{ goOn: 2, by: 'overall', tiers: { lower: null, back: { way } } }],
  });
  const tiered = (way: 'places' | 'common' = 'places') =>
    roundsWorld(DRAWN, withTiers(way), false, true, true);

  it('ranks Upper above Lower after the round', async () => {
    const after = await tiered().rounds.rankingAfter('t-1', 2);
    expect(names(after.rows)).toEqual(['chloe', 'anna', 'dan', 'ben']);
    expect(after.rows.map((row) => row.tier)).toEqual(['upper', 'upper', 'lower', 'lower']);
  });

  it('commonRows is one table: the level ignored', async () => {
    const after = await tiered().rounds.rankingAfter('t-1', 2);
    expect(names(after.commonRows)).toEqual(['chloe', 'dan', 'anna', 'ben']);
  });

  it("byPool carries each Pool's level", async () => {
    const after = await tiered().rounds.rankingAfter('t-1', 2);
    expect(after.byPool.map((pool) => [pool.poolId, pool.tier])).toEqual([
      ['pool-3', 'upper'],
      ['pool-4', 'lower'],
    ]);
  });

  it('the overall table shows Upper first, or one common table with "common" (call 11)', async () => {
    const shown = async (way: 'places' | 'common') => {
      const table = await tiered(way).rounds.overallTable('t-1', 2);
      return 'rows' in table ? table.rows.map((row) => [row.entrantId, row.rank]) : [];
    };
    expect(await shown('places')).toEqual([
      ['chloe', 1],
      ['anna', 2],
      ['dan', 3],
      ['ben', 4],
    ]);
    expect(await shown('common')).toEqual([
      ['chloe', 1],
      ['dan', 2],
      ['anna', 3],
      ['ben', 4],
    ]);
  });

  /** The same story with teams (slice 6 part 2, ruling 1427): Chloé's team, Anna's, and so on. */
  const teams = (way: 'places' | 'common' = 'places') =>
    roundsWorld(DRAWN, withTiers(way), false, true, true, 'team');

  it('a team Tournament: Upper teams above Lower teams after the round', async () => {
    const after = await teams().rounds.rankingAfter('t-1', 2);
    expect(names(after.rows)).toEqual(['chloe', 'anna', 'dan', 'ben']);
    expect(after.rows.map((row) => row.tier)).toEqual(['upper', 'upper', 'lower', 'lower']);
  });

  it('a team Tournament: commonRows is one table, the level ignored', async () => {
    const after = await teams('common').rounds.rankingAfter('t-1', 2);
    expect(names(after.commonRows)).toEqual(['chloe', 'dan', 'anna', 'ben']);
  });

  it('a team Tournament: the overall table shows Upper teams first', async () => {
    const table = await teams().rounds.overallTable('t-1', 2);
    expect('rows' in table ? table.rows.map((row) => row.entrantId) : []).toEqual([
      'chloe',
      'anna',
      'dan',
      'ben',
    ]);
  });

  it('a format without levels reads no seat level', async () => {
    const { rounds, supabase } = roundsWorld(DRAWN, format('last-round'));
    const after = await rounds.rankingAfter('t-1', 2);
    expect(selectsFor(supabase.from, 'pool_members')).toEqual([]);
    expect(after.rows.some((row) => 'tier' in row)).toBe(false);
  });
});
