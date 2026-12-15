/**
 * Each pool round of the format, as the Pools page reads it (`round-states.ts`). Round 1 holds 4
 * Fighters in Pool 1, one of its bouts still to fight; Eve entered late and sits in no Pool. Round 2
 * is prepared, Pool 2, its bout with no time.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import { poolRoundStates } from './round-states';

const T = 't-1';
const THREE = {
  poolRounds: 3,
  cuts: [
    { goOn: 2, by: 'overall' },
    { goOn: null, by: 'overall' },
  ],
  ranking: 'last-round',
};
const seat = (id: string) => ({ registration_id: id });

function db() {
  return mockSupabase({
    tournaments: { rows: [{ id: T, format_json: THREE, weapon: 'longsword' }] },
    phases: {
      rows: [
        { id: 'r1', tournament_id: T, type: 'pool', round: 1, drawn_at: null, config_json: {} },
        { id: 'r2', tournament_id: T, type: 'pool', round: 2, drawn_at: null, config_json: {} },
      ],
    },
    registrations: {
      rows: ['a', 'b', 'c', 'd', 'eve'].map((id) => ({
        id,
        tournament_id: T,
        status: 'registered',
      })),
    },
    pools: {
      rows: [
        {
          id: 'pool-1',
          phase_id: 'r1',
          sort_order: 0,
          pool_members: ['a', 'b', 'c', 'd'].map(seat),
          matches: [
            {
              match_number_label: 'L1-P1-M1',
              scheduled_at: '2026-12-19T09:00:00Z',
              status: 'completed',
            },
          ],
        },
        {
          id: 'pool-2',
          phase_id: 'r2',
          sort_order: 1,
          pool_members: [],
          matches: [{ match_number_label: 'L1-P2-M1', scheduled_at: null, status: 'scheduled' }],
        },
      ],
    },
    matches: {
      rows: [
        { id: 'm1', phase_id: 'r1', status: 'completed' },
        { id: 'm2', phase_id: 'r1', status: 'scheduled' },
      ],
    },
  });
}

describe('poolRoundStates', () => {
  it('round 1 drawn (its seated Fighters), round 2 prepared, round 3 missing', async () => {
    // Round 1 still has a bout to fight: no tie is read for round 2; round 3's round before is
    // not over either (the ranking after it says so).
    const notOver = async () => ({ roundOver: false }) as never;
    const states = await poolRoundStates(db().service as never, notOver, T);
    expect(states.map((s) => [s.round, s.state, s.fighters, s.pools, s.boutsLeftBefore])).toEqual([
      [1, 'drawn', 4, 1, null],
      [2, 'prepared', 2, 1, 1],
      [3, 'missing', 2, 0, 0],
    ]);
    expect(states[1]!.boutsWithoutTime).toEqual(['LSW-P2-M1']);
    expect(states[0]!.boutsWithoutTime).toEqual([]);
    expect(states.every((s) => s.ties.length === 0 && s.agrees === null)).toBe(true);
  });

  it('says which round has a bout started: round 2 not yet, so its ranking card is open', async () => {
    const supabase = db();
    const states = await poolRoundStates(
      supabase.service as never,
      async () => ({ roundOver: false }) as never,
      T,
    );
    expect(states.map((s) => s.started)).toEqual([true, false, false]);
    // The double ignores projections: a status left out of the read would read as not started.
    expect(selectsFor(supabase.from, 'pools')).toContain(
      'sort_order, pool_members(registration_id), matches(match_number_label, scheduled_at, status)',
    );
  });
});
