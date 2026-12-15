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
