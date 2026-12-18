/**
 * The tie a draw waits for, and whether a drawn round still agrees (`round-states.ts`; spec
 * "Who goes on", call 5). Round 1 is over: Ann, Ben, Cleo and Dan, best first; 2 go on overall.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../../common/testing/supabase-chain';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { poolRoundStates } from './round-states';

const T = 't-1';
const TWO = { poolRounds: 2, cuts: [{ goOn: 2, by: 'overall' }], ranking: 'last-round' };
const FIELD = ['ann', 'ben', 'cleo', 'dan'];

/** The ranking after round 1, Ben and Cleo level when `level`. */
function after(level = false, order = FIELD): RankingAfter {
  const ranking = oneRoundAfter(order, [{ poolId: 'pool-1', ids: order }]);
  return {
    ...ranking,
    rows: ranking.rows.map((row) => ({
      ...row,
      levelWithAbove: level && row.entrantId === 'cleo',
    })),
  };
}

const registered = FIELD.map((id) => ({ id, tournament_id: T, status: 'registered' }));

function db(
  round2: { drawn_at: string | null; draw?: object },
  registrations = registered,
  format: unknown = TWO,
) {
  return mockSupabase({
    tournaments: {
      rows: [{ id: T, format_json: format, weapon: 'longsword', entrant_kind: 'individual' }],
    },
    phases: {
      rows: [
        { id: 'r1', tournament_id: T, type: 'pool', round: 1, drawn_at: null, config_json: {} },
        {
          id: 'r2',
          tournament_id: T,
          type: 'pool',
          round: 2,
          drawn_at: round2.drawn_at,
          config_json: round2.draw ? { draw: round2.draw } : {},
        },
      ],
    },
    registrations: { rows: registrations },
    pools: { rows: [] },
    matches: { rows: [{ id: 'm1', phase_id: 'r1', status: 'completed' }] },
  });
}

const stateOf = async (round2: { drawn_at: string | null; draw?: object }, ranking: RankingAfter) =>
  (await poolRoundStates(db(round2).service as never, async () => ranking, T))[1]!;

describe('a round not drawn', () => {
  it('names the tie at the cut that waits for a pick', async () => {
    const state = await stateOf({ drawn_at: null }, after(true));
    expect(state.ties).toEqual([
      { poolId: null, places: 1, entrantIds: ['ben', 'cleo'], into: 'upper', part: 0 },
    ]);
    expect(state.agrees).toBeNull();
  });

  it('no tie: nothing to pick', async () => {
    expect((await stateOf({ drawn_at: null }, after())).ties).toEqual([]);
  });

  // S2 part 3: Ann alone goes Upper, then one Lower: Ben and Cleo level at the Lower line.
  it('a tie at the Lower line names its line and its part', async () => {
    const tiered = {
      ...TWO,
      cuts: [{ goOn: 1, by: 'overall', tiers: { lower: 1, back: { way: 'places' } } }],
    };
    const states = await poolRoundStates(
      db({ drawn_at: null }, registered, tiered).service as never,
      async () => after(true),
      T,
    );
    expect(states[1]!.ties).toEqual([
      { poolId: null, places: 1, entrantIds: ['ben', 'cleo'], into: 'lower', part: 1 },
    ]);
  });
});

describe('a drawn round', () => {
  const drawn = (field: string[], tiePicks: string[][] = []) => ({
    drawn_at: '2026-12-19T13:00:00Z',
    draw: { field, tiePicks, repeatedBouts: 1 },
  });

  it('agrees while who goes on is who was drawn, and says its repeated bouts', async () => {
    const state = await stateOf(drawn(['ann', 'ben']), after());
    expect(state.agrees).toEqual({ agrees: true });
    expect(state.repeatedBouts).toBe(1);
  });

  it('a corrected result put Cleo above Ben: no longer agrees, and says who', async () => {
    const state = await stateOf(drawn(['ann', 'ben']), after(false, ['ann', 'cleo', 'ben', 'dan']));
    expect(state.agrees).toEqual({
      agrees: false,
      shouldBeIn: [{ entrantId: 'cleo', tier: null }],
      shouldNotBeIn: [{ entrantId: 'ben', tier: null }],
    });
  });

  // S2 part 3, Task 8: Ann goes Upper, everyone else of round 1 Lower.
  describe('with levels', () => {
    const tiered = {
      ...TWO,
      cuts: [{ goOn: 1, by: 'overall', tiers: { lower: null, back: { way: 'places' } } }],
    };
    const stateWith = async (draw: object, ranking: RankingAfter) =>
      (
        await poolRoundStates(
          db({ drawn_at: '2026-12-19T13:00:00Z', draw }, registered, tiered).service as never,
          async () => ranking,
          T,
        )
      )[1]!;
    const record = (upper: string[], lower: string[]) => ({
      field: [...upper, ...lower],
      tiePicks: [],
      repeatedBouts: 0,
      tiers: { upper, lower },
    });

    it('drawn with the levels of now: it agrees, whatever the seats say since (a move-up)', async () => {
      const state = await stateWith(record(['ann'], ['ben', 'cleo', 'dan']), after());
      expect(state.agrees).toEqual({ agrees: true });
    });

    it('a corrected result put Ben Upper: it disagrees, naming the levels', async () => {
      const state = await stateWith(
        record(['ann'], ['ben', 'cleo', 'dan']),
        after(false, ['ben', 'ann', 'cleo', 'dan']),
      );
      expect(state.agrees).toEqual({
        agrees: false,
        shouldBeIn: [
          { entrantId: 'ben', tier: 'upper' },
          { entrantId: 'ann', tier: 'lower' },
        ],
        shouldNotBeIn: [
          { entrantId: 'ann', tier: 'upper' },
          { entrantId: 'ben', tier: 'lower' },
        ],
      });
    });
  });

  it('a tie decided by the stored pick still agrees', async () => {
    const state = await stateOf(drawn(['ann', 'cleo'], [['cleo']]), after(true));
    expect(state.agrees).toEqual({ agrees: true });
  });

  it('a drawn Fighter who withdrew since counts as in: no "no longer agrees" for it', async () => {
    const benOut = registered.map((row) =>
      row.id === 'ben'
        ? { ...row, status: 'withdrawn', out_since: '2026-12-19T14:00:00Z' }
        : { ...row, out_since: null },
    );
    const out = db(drawn(['ann', 'ben']), benOut);
    const [, state] = await poolRoundStates(out.service as never, async () => after(), T);
    expect(state!.agrees).toEqual({ agrees: true });
  });
});
