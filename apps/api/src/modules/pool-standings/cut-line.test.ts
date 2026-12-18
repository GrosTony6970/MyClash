/**
 * The cut line in a pool round's standings (`cut-line.ts`; S2 part 2, Task 17). Round 1 ranked
 * Ann, Ben, Cleo and Dan, best first: Ann and Cleo in Pool 1, Ben and Dan in Pool 2. The ranking
 * card orders that ranking (`rankingAfter`, its own tests); the line reads it as the draw does.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { oneRoundAfter } from '../phases/ranking-after.fixtures';
import { cutLine } from './cut-line';
import type { RankingAfter } from './pool-rounds.service';

const T = 't-1';
const RANKED = ['ann', 'ben', 'cleo', 'dan'];

function world({
  rounds = 2,
  goOn = 2 as number | null,
  by = 'overall',
  out = [] as string[],
  roundOver = false,
  format: given = null as unknown,
  after: givenAfter = null as RankingAfter | null,
  kind = 'individual' as 'individual' | 'team',
} = {}) {
  const format = given ?? {
    poolRounds: rounds,
    cuts: rounds === 1 ? [] : Array.from({ length: rounds - 1 }, () => ({ goOn, by })),
    ranking: 'last-round',
  };
  const db = mockSupabase({
    tournaments: { rows: [{ id: T, format_json: format, entrant_kind: kind }] },
    // The same four entrants as Registrations or as teams, by the kind asked.
    [kind === 'team' ? 'teams' : 'registrations']: {
      rows: RANKED.map((id) => ({
        id,
        tournament_id: T,
        status: out.includes(id) ? 'withdrawn' : 'registered',
        out_status: out.includes(id) ? 'withdrawn' : null,
        out_since: out.includes(id) ? '2026-12-19T12:00:00Z' : null,
      })),
    },
  });
  const after = givenAfter ?? {
    ...oneRoundAfter(RANKED, [
      { poolId: 'p1', ids: ['ann', 'cleo'] },
      { poolId: 'p2', ids: ['ben', 'dan'] },
    ]),
    roundOver,
  };
  const rankingAfter = vi.fn(async () => after);
  return { deps: { db: db.service as never, rankingAfter }, rankingAfter };
}

describe('the cut line of round 1', () => {
  it('overall, 2 go on: under rank 2, not final while the round is fought', async () => {
    const { deps, rankingAfter } = world();
    expect(await cutLine(deps, T, 1)).toEqual({
      round: 1,
      final: false,
      lines: [{ into: 'next', from: 'all', lastRank: 2, poolPlaces: null }],
    });
    expect(rankingAfter.mock.calls).toEqual([[T, 1]]);
  });

  it('final once the round is over', async () => {
    const { deps } = world({ roundOver: true });
    expect(await cutLine(deps, T, 1)).toMatchObject({ final: true });
  });

  it('Ben withdrew, above the line: it moves down one', async () => {
    const { deps } = world({ out: ['ben'] });
    expect((await cutLine(deps, T, 1))?.lines[0]).toMatchObject({ lastRank: 3 });
  });

  it('a team Tournament: team Ben out, above the line: it moves down one (ruling 1427)', async () => {
    const { deps } = world({ out: ['ben'], kind: 'team' });
    expect((await cutLine(deps, T, 1))?.lines[0]).toMatchObject({ lastRank: 3 });
  });

  it('by Pool place, 2 go on from 2 Pools: each winner, the place whole', async () => {
    const { deps } = world({ by: 'by-pool-place' });
    expect((await cutLine(deps, T, 1))?.lines[0]).toMatchObject({
      poolPlaces: { whole: 1, shared: null },
    });
  });

  // Pools Ann and Ben, Cleo and Dan: the winners are ranks 1 and 3, so Ben, rank 2, is between.
  it('by Pool place, the winners not the top of the table: a line in each Pool, none overall', async () => {
    const after = {
      ...oneRoundAfter(RANKED, [
        { poolId: 'p1', ids: ['ann', 'ben'] },
        { poolId: 'p2', ids: ['cleo', 'dan'] },
      ]),
      roundOver: false,
    };
    const { deps } = world({ by: 'by-pool-place', after });
    expect((await cutLine(deps, T, 1))?.lines).toEqual([
      { into: 'next', from: 'all', lastRank: null, poolPlaces: { whole: 1, shared: null } },
    ]);
  });

  it('by Pool place, 3 go on from 2 Pools: the seconds share the last place', async () => {
    const { deps } = world({ by: 'by-pool-place', goOn: 3 });
    expect((await cutLine(deps, T, 1))?.lines[0]).toMatchObject({
      poolPlaces: { whole: 1, shared: 2 },
    });
  });

  it.each([
    ['one round', { rounds: 1 }, 1],
    ['the last round', { rounds: 2 }, 2],
    ['everyone goes on', { goOn: null }, 1],
  ] as const)('none with %s', async (_, shape, round) => {
    const { deps, rankingAfter } = world(shape);
    expect(await cutLine(deps, T, round)).toBeNull();
    expect(rankingAfter).not.toHaveBeenCalled();
  });
});

/**
 * S2 part 3, Task 11. After round 1 of 2: Ann and Ben go Upper; Lower takes the next one, or the
 * others. After round 2 of 3, drawn with levels: Upper U1-U4, Lower L1-L4 (Upper first in the table).
 */
describe('the cut lines of a round with levels', () => {
  const twoWith = (tiers: object, by = 'overall') => ({
    poolRounds: 2,
    cuts: [{ goOn: 2, by, tiers }],
    ranking: 'last-round',
  });

  it('Upper 2, Lower 1: a line under rank 2 into the Upper Pools, one under rank 3 into the Lower', async () => {
    const { deps } = world({ format: twoWith({ lower: 1, back: { way: 'places' } }) });
    expect((await cutLine(deps, T, 1))?.lines).toEqual([
      { into: 'upper', from: 'all', lastRank: 2, poolPlaces: null },
      { into: 'lower', from: 'all', lastRank: 3, poolPlaces: null },
    ]);
  });

  it('Lower empty: the Lower Pools take everyone else, so no line under them', async () => {
    const { deps } = world({ format: twoWith({ lower: null, back: { way: 'places' } }) });
    expect((await cutLine(deps, T, 1))?.lines.map((line) => line.into)).toEqual(['upper']);
  });

  it('by Pool place: the Lower line over the Fighters left gets no Pool line', async () => {
    const { deps } = world({
      format: twoWith({ lower: 1, back: { way: 'places' } }, 'by-pool-place'),
    });
    const lines = (await cutLine(deps, T, 1))?.lines ?? [];
    expect(lines.map((line) => line.poolPlaces === null)).toEqual([false, true]);
  });

  const UPPER = ['u1', 'u2', 'u3', 'u4'];
  const LOWER = ['l1', 'l2', 'l3', 'l4'];
  /** After round 2 drawn with levels; `common`: one table's order, l1 first. */
  const afterTwo = (common: string[] = [...UPPER, ...LOWER]): RankingAfter => {
    const ids = [...UPPER, ...LOWER];
    const base = oneRoundAfter(ids, [
      { poolId: 'p5', ids: UPPER },
      { poolId: 'p6', ids: LOWER },
    ]);
    const rows = base.rows.map((row) => ({
      ...row,
      lastRound: 2,
      tier: UPPER.includes(row.entrantId) ? ('upper' as const) : ('lower' as const),
    }));
    const commonRows = common.map((id, i) => ({
      ...rows.find((r) => r.entrantId === id)!,
      rank: i + 1,
    }));
    return { ...base, round: 2, rows, commonRows, roundOver: false };
  };
  const threeWith = (back: object) => ({
    poolRounds: 3,
    cuts: [
      { goOn: 4, by: 'overall', tiers: { lower: null, back } },
      { goOn: 4, by: 'overall', tiers: null },
    ],
    ranking: 'last-round',
  });

  it('round 2, seats 2: a line in the Upper block, one in the Lower block, at their shown ranks', async () => {
    const { deps } = world({ format: threeWith({ way: 'seats', seats: 2 }), after: afterTwo() });
    expect((await cutLine(deps, T, 2))?.lines).toEqual([
      { into: 'next', from: 'upper', lastRank: 2, poolPlaces: null },
      { into: 'next', from: 'lower', lastRank: 6, poolPlaces: null },
    ]);
  });

  it('round 2, one common table: one line in the common order', async () => {
    const common = ['l1', 'u1', 'u2', 'u3', 'u4', 'l2', 'l3', 'l4'];
    const { deps } = world({ format: threeWith({ way: 'common' }), after: afterTwo(common) });
    expect((await cutLine(deps, T, 2))?.lines).toEqual([
      { into: 'next', from: 'all', lastRank: 4, poolPlaces: null },
    ]);
  });
});
