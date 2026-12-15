/**
 * The standings route sends the cut line beside the table (S2 part 2, Task 17): the line of the
 * round asked, else of the round a reader is shown, by Pool or overall. Who may read is
 * `tournament-public-reads.test.ts`'s; here every reader may.
 */
import { describe, expect, it, vi } from 'vitest';
import { PoolStandingsController } from './pool-standings.controller';

vi.mock('../../common/auth/competition-visibility', () => ({
  canReadTournament: vi.fn(async () => true),
  publicReader: () => ({}),
}));

const T = '11111111-1111-4111-8111-111111111111';
const CUT = { round: 1, lastRank: 2, poolPlaces: null, final: false };

function controller() {
  const service = { getPoolStandings: vi.fn(async () => ({ pools: [] })) };
  const rounds = {
    overallTable: vi.fn(async () => ({ rows: [] })),
    cutOf: vi.fn(async () => CUT),
  };
  const route = new PoolStandingsController(
    service as never,
    {} as never,
    {} as never,
    rounds as never,
  );
  return { route, rounds };
}

describe('the standings route and its cut line', () => {
  it("overall, no round named: the table and the line of the reader's round", async () => {
    const { route, rounds } = controller();
    expect(await route.get(T, 'overall', undefined, {} as never)).toEqual({ rows: [], cut: CUT });
    expect(rounds.cutOf.mock.calls).toEqual([[T, 'shown']]);
  });

  it('by Pool, round 2 named: the line of round 2', async () => {
    const { route, rounds } = controller();
    expect(await route.get(T, 'by-pool', '2', {} as never)).toEqual({ pools: [], cut: CUT });
    expect(rounds.cutOf.mock.calls).toEqual([[T, 2]]);
  });
});
