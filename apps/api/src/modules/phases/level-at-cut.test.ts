import { describe, expect, it } from 'vitest';
import type { SwissStandingsWireRow } from '@myclash/types/pool-standings';
import { LevelAtCut, swissSeatTies } from './level-at-cut';
import { seatTies } from './last-round-seeding';
import { NONE_MOVABLE } from './out-entrants';
import { seedingWorld, T } from './phases.seeding-out.fixtures';
import { slotWrites } from './phases.seeding-writes.fixtures';
import { oneRoundAfter } from './ranking-after.fixtures';

/**
 * Léa and Marc are 4th and 5th of the Pools, level on every tie-break, and the bracket has 4 seats
 * (operator, 2026-12-25): the fill stops and asks, where the alphabet gave Léa the seat.
 */
const NAMES = ['ada', 'ben', 'cleo', 'lea', 'marc', 'tom'];
const levelAfter = (level: string[], ids = NAMES) => {
  const base = oneRoundAfter(ids, [
    { poolId: 'p1', ids: ids.filter((_, i) => i % 2 === 0) },
    { poolId: 'p2', ids: ids.filter((_, i) => i % 2 === 1) },
  ]);
  const rows = base.rows.map((row) => ({ ...row, levelWithAbove: level.includes(row.entrantId) }));
  return { ...base, rows, commonRows: rows };
};
const OVERALL = { seatCount: 4, seedingMode: 'overall' as const };

describe('seatTies', () => {
  it('names who is level at the last seat, and how many go in', () => {
    expect(seatTies(levelAfter(['marc']), OVERALL, NONE_MOVABLE)).toEqual([
      expect.objectContaining({
        poolId: null,
        places: 1,
        entrantIds: ['lea', 'marc'],
        names: ['lea', 'marc'],
      }),
    ]);
  });

  it.each([
    ['level above the last seat', ['ben'], 4],
    ['level under it', ['tom'], 4],
    ['level, with a seat for everybody', ['marc'], 6],
  ])('asks nothing about Fighters %s', (_, level, seatCount) => {
    expect(seatTies(levelAfter(level), { ...OVERALL, seatCount }, NONE_MOVABLE)).toEqual([]);
  });

  // Cléo is out and gives her seat: Léa and Marc have the 3rd and the 4th.
  it('counts no seat for a Fighter who is out', () => {
    const out = { madeWith: new Set(['cleo']), outBefore: new Set<string>() };
    expect(seatTies(levelAfter(['marc']), OVERALL, out)).toEqual([]);
  });

  it('by Pool place, names the Pool whose own Fighters are level', () => {
    const base = levelAfter([]);
    const byPool = base.byPool.map((pool) => ({
      ...pool,
      // Pool 1: Ada, Cléo, Marc. Cléo and Marc are level for its 2nd place.
      rows: pool.rows.map((row) => ({ ...row, levelWithAbove: row.entrantId === 'marc' })),
    }));
    const ask = { seatCount: 4, seedingMode: 'by-pool-place' as const };
    expect(seatTies({ ...base, byPool }, ask, NONE_MOVABLE)).toEqual([
      expect.objectContaining({
        poolId: 'p1',
        poolName: 'Pool 1',
        places: 1,
        entrantIds: ['cleo', 'marc'],
      }),
    ]);
  });
});

describe('swissSeatTies', () => {
  const row = (entrantId: string, rank: number, levelWithAbove = false) =>
    ({
      entrantId,
      rank,
      levelWithAbove,
      displayName: entrantId,
      club: null,
    }) as SwissStandingsWireRow;
  // The warning listed every level pair, also one far under the cut.
  it('asks at the last seat only', () => {
    const rows = [row('a', 1), row('b', 2), row('c', 3, true), row('d', 4), row('e', 5, true)];
    expect(swissSeatTies(rows, 2).map((tie) => tie.entrantIds)).toEqual([['b', 'c']]);
    expect(swissSeatTies(rows, 3)).toEqual([]);
  });
});

describe('the fill of a bracket of 8 from a field of 12', () => {
  type World = ReturnType<typeof seedingWorld>;
  const button = ({ service }: World) =>
    service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
  /** As `maybePopulateBracket` sends it after the last bout. */
  const automatic = ({ service }: World) =>
    service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });

  // Hana is 8th and Ivan 9th. Thrown on the automatic fill too: that is what tells the organisers.
  it.each([
    ['the organiser presses', button, 'snake'],
    ['the last Pool bout ends', automatic, 'snake'],
    ['the last Swiss bout ends', automatic, 'by-swiss-rank'],
  ] as const)(
    'stops when %s, writes nothing, and says who is level',
    async (_, press, strategy) => {
      const world = seedingWorld({ size: 8, level: 'ivan', strategy });

      const refused = await press(world).then(
        () => null,
        (err: unknown) => err,
      );

      expect(refused).toBeInstanceOf(LevelAtCut);
      expect((refused as LevelAtCut).getStatus()).toBe(409);
      expect((refused as LevelAtCut).getResponse()).toMatchObject({
        code: 'level_at_cut',
        ties: [{ places: 1, entrantIds: ['hana', 'ivan'] }],
      });
      expect(slotWrites(world.db)).toEqual([]);
    },
  );

  it('fills when the level pair is not at the last seat', async () => {
    const world = seedingWorld({ size: 8, level: 'chloe' });
    await automatic(world);
    expect(slotWrites(world.db)).toHaveLength(4);
  });
});
