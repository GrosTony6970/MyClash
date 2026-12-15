/**
 * The cut line in a pool round's standings (`cut-line.ts`; S2 part 2, Task 17). Round 1 ranked
 * Ann, Ben, Cleo and Dan, best first: Ann and Cleo in Pool 1, Ben and Dan in Pool 2. The ranking
 * card orders that ranking (`rankingAfter`, its own tests); the line reads it as the draw does.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { oneRoundAfter } from '../phases/ranking-after.fixtures';
import { cutLine } from './cut-line';

const T = 't-1';
const RANKED = ['ann', 'ben', 'cleo', 'dan'];

function world({
  rounds = 2,
  goOn = 2 as number | null,
  by = 'overall',
  out = [] as string[],
  roundOver = false,
} = {}) {
  const format = {
    poolRounds: rounds,
    cuts: rounds === 1 ? [] : Array.from({ length: rounds - 1 }, () => ({ goOn, by })),
    ranking: 'last-round',
  };
  const db = mockSupabase({
    tournaments: { rows: [{ id: T, format_json: format }] },
    registrations: {
      rows: RANKED.map((id) => ({
        id,
        tournament_id: T,
        status: out.includes(id) ? 'withdrawn' : 'registered',
        out_since: out.includes(id) ? '2026-12-19T12:00:00Z' : null,
      })),
    },
  });
  const after = {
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
      lastRank: 2,
      poolPlaces: null,
      final: false,
    });
    expect(rankingAfter.mock.calls).toEqual([[T, 1]]);
  });

  it('final once the round is over', async () => {
    const { deps } = world({ roundOver: true });
    expect(await cutLine(deps, T, 1)).toMatchObject({ final: true });
  });

  it('Ben withdrew, above the line: it moves down one', async () => {
    const { deps } = world({ out: ['ben'] });
    expect(await cutLine(deps, T, 1)).toMatchObject({ lastRank: 3 });
  });

  it('by Pool place, 2 go on from 2 Pools: each winner, the place whole', async () => {
    const { deps } = world({ by: 'by-pool-place' });
    expect(await cutLine(deps, T, 1)).toMatchObject({ poolPlaces: { whole: 1, shared: null } });
  });

  it('by Pool place, 3 go on from 2 Pools: the seconds share the last place', async () => {
    const { deps } = world({ by: 'by-pool-place', goOn: 3 });
    expect(await cutLine(deps, T, 1)).toMatchObject({ poolPlaces: { whole: 1, shared: 2 } });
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
