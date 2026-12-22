import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import {
  bout,
  EVENT,
  parts,
  registered,
  SINGLE,
  suggest,
  tournament,
  world,
} from './programme.estimate.fixtures';

/**
 * C4: an Event in two halls. Generate lays a part's bouts on its phase's hall only; Suggest sizes
 * its bar on the same pistes, part by part (each pool round, Swiss, bracket, Finals).
 */
/** Two halls: Hall A has pistes 1 to 3, Hall B piste 4. */
const HALLS = [1, 2, 3, 4].map((n) => ({
  id: `l${n}`,
  event_id: EVENT,
  venue_id: n < 4 ? 'v-a' : 'v-b',
}));

/** Two pool rounds, everyone goes on, Pools of 4. */
const TWO = {
  ...SINGLE,
  poolRounds: 2,
  cuts: [{ goOn: null, by: 'overall', tiers: null }],
  poolSize: 4,
  ending: 'none',
};

describe("Suggest sizes each part on its hall's pistes (C4)", () => {
  it("sizes a part on its hall's pistes, as Generate lays it (C4)", async () => {
    // Hall A has three pistes, Hall B one. The Pools are in Hall A, the bracket in Hall B.
    const supabase = world({
      lices: { rows: HALLS },
      tournaments: { rows: [tournament('t-1', { max_participants: 24 })] },
      tournament_phase_venues: {
        rows: [
          { tournament_id: 't-1', phase_kind: 'pool', round: 1, venue_id: 'v-a' },
          { tournament_id: 't-1', phase_kind: 'bracket', round: 1, venue_id: 'v-b' },
        ],
      },
    });

    const { blocks } = await suggest(supabase);

    // 4 Pools of 15 bouts on Hall A's 3 pistes: 2 Pools on the first, 300. Bracket of 24 (32
    // slots): 22 bouts before the final round on Hall B's one piste, 220; the Finals there, 20.
    expect(parts(blocks)).toEqual([
      ['t-1', 'pool', 1, 300],
      ['t-1', 'bracket', 1, 220],
      ['t-1', 'finals', 1, 20],
    ]);
    expect(blocks.filter((b) => b.blockType === 'competition').map((b) => b.liceCount)).toEqual([
      3, 1, 1,
    ]);
    expect(selectsFor(supabase.from, 'tournament_phase_venues')).toEqual([
      'tournament_id, phase_kind, round, venue_id',
    ]);
    expect(filtersFor(supabase.from, 'tournament_phase_venues', 'in')).toEqual([
      ['tournament_id', ['t-1']],
    ]);
    expect(selectsFor(supabase.from, 'lices')).toEqual(['id, name, sort_order, venue_id']);
    expect(filtersFor(supabase.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
  });

  it("sizes a Swiss phase on its hall's pistes (C4)", async () => {
    const supabase = world({
      lices: { rows: HALLS },
      tournaments: {
        rows: [
          tournament('t-1', {
            max_participants: 8,
            format_json: { ...SINGLE, start: 'swiss', ending: 'none', poolSize: null },
          }),
        ],
      },
      tournament_phase_venues: {
        rows: [{ tournament_id: 't-1', phase_kind: 'swiss', round: 1, venue_id: 'v-b' }],
      },
    });

    const { blocks } = await suggest(supabase);

    // 8 entrants: 3 rounds of 4 bouts, on Hall B's one piste: 120. On all four pistes: 30.
    expect(parts(blocks)).toEqual([['t-1', 'swiss', 1, 120]]);
    const [swiss] = blocks.filter((b) => b.competitionPhase === 'swiss');
    expect(swiss?.liceCount).toBe(1);
  });

  it("round 2 in its own hall is sized on that hall's pistes (C4)", async () => {
    const supabase = world({
      lices: { rows: HALLS },
      tournaments: { rows: [tournament('t-1', { max_participants: 48, format_json: TWO })] },
      registrations: { rows: registered('t-1', 10) },
      phases: {
        rows: [{ id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null }],
      },
      pools: { rows: [{ id: 'pool-1', phase_id: 'r1', sort_order: 0 }] },
      matches: { rows: [bout('a1', 'pool-1'), bout('a2', 'pool-1'), bout('a3', 'pool-1')] },
      tournament_phase_venues: {
        rows: [{ tournament_id: 't-1', phase_kind: 'pool', round: 2, venue_id: 'v-b' }],
      },
    });

    const { blocks } = await suggest(supabase);

    // Round 1 has no hall: one Pool on every piste, 30. Round 2 in Hall B: 10 in Pools of 4
    // (4, 3, 3), 12 bouts on its one piste, 120. On Hall A's three it would be 60.
    expect(parts(blocks)).toEqual([
      ['t-1', 'pool', 1, 30],
      ['t-1', 'pool', 2, 120],
    ]);
  });
});
