import { describe, expect, it } from 'vitest';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { BracketAdvanceService } from './bracket-advance.service';

/**
 * Who is sent on as the loser: the bout's other side, whoever its slot names. Marc won the
 * semi-final R1P1; the bronze bout takes its loser. Zoé, a reserve, can be on one of the two only:
 * a seat cut short between its two writes (`MatchForfeitsService.seatReserve`).
 */

const PHASE: SupabaseRow = {
  id: 'bracket-1',
  type: 'single_elim',
  config_json: {},
  tournaments: { entrant_kind: 'individual' },
};
const slot = (id: string, over: SupabaseRow): SupabaseRow => ({
  id,
  phase_id: 'bracket-1',
  source_a_type: 'seed',
  source_b_type: 'seed',
  source_a_ref: null,
  source_b_ref: null,
  registration_a_id: null,
  registration_b_id: null,
  team_a_id: null,
  team_b_id: null,
  ...over,
});

function setup(bout: SupabaseRow, slotA: string | null) {
  const supabase = mockSupabase({
    phases: { rows: [PHASE] },
    bracket_slots: {
      rows: [
        slot('r1p1', {
          round: 1,
          position: 1,
          registration_a_id: slotA,
          registration_b_id: 'reg-marc',
        }),
        slot('bronze', {
          round: 2,
          position: 2,
          source_a_type: 'loser_of',
          source_a_ref: 'loser of R1P1',
        }),
      ],
    },
    matches: {
      rows: [
        {
          id: 'm-r1p1',
          bracket_slot_id: 'r1p1',
          status: 'completed',
          red_team_id: null,
          blue_team_id: null,
          winner_registration_id: 'reg-marc',
          winner_team_id: null,
          ...bout,
        },
        { id: 'm-bronze', bracket_slot_id: 'bronze', status: 'scheduled' },
      ],
    },
  });
  return { supabase, service: new BracketAdvanceService(supabase as never) };
}

const FOUGHT_BY = (red: string | null) => ({
  red_registration_id: red,
  blue_registration_id: 'reg-marc',
});

describe('the loser a completed bracket bout sends on', () => {
  it.each([
    ['the slot still names Paul, who left', FOUGHT_BY('reg-zoe'), 'reg-paul', 'reg-zoe'],
    [
      'the slot names a reserve the bout does not hold',
      FOUGHT_BY('reg-paul'),
      'reg-zoe',
      'reg-paul',
    ],
    [
      'the colours were swapped',
      { red_registration_id: 'reg-marc', blue_registration_id: 'reg-zoe' },
      'reg-paul',
      'reg-zoe',
    ],
    ['the row lags its slot', FOUGHT_BY(null), 'reg-paul', 'reg-paul'],
  ])('%s', async (_, bout, slotA, loser) => {
    const { supabase, service } = setup(bout, slotA);

    await expect(service.onMatchCompleted('m-r1p1')).resolves.toBe(true);

    expect(
      writesTo(supabase, 'bracket_slots').map((write) => [scopedTo(write, 'id'), write.row]),
    ).toEqual([['bronze', { registration_a_id: loser, team_a_id: null }]]);
  });
});
