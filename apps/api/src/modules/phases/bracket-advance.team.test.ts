import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import {
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { BracketAdvanceService } from './bracket-advance.service';
import { GUARD_WORDS, MATCH_READ, queriesOf } from './bye-follow.fixtures';

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * A team bracket's byes and an operator's slot edit write a side by its kind: a team goes into
 * the team column, and the Registration column of that side is cleared (`seatColumns`, 0282).
 */

const PHASE: SupabaseRow = {
  id: 'bracket-1',
  type: 'single_elim',
  config_json: {},
  tournaments: { entrant_kind: 'team' },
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

/** A phase read that did not carry the Tournament's kind. */
const PHASE_WITHOUT_KIND: SupabaseRow = { id: 'bracket-1', type: 'single_elim', config_json: {} };

/** R2P1's bout, not started (`started_at` null: a missing one reads as started). */
const R2P1_BOUT: SupabaseRow = {
  id: 'm-r2p1',
  bracket_slot_id: 'r2p1',
  status: 'scheduled',
  started_at: null,
};

/**
 * Seed 1 has a bye (R1P1); R1P2 is a bout of two teams, team-2 won it; the bye of R1P3 has no
 * seed placed. R2P1 takes the winners of R1P1 and R1P2.
 */
function setup(over: { phase?: SupabaseRow; r2p1?: SupabaseRow; r2p1Bout?: SupabaseRow } = {}) {
  const supabase = mockSupabase({
    phases: { rows: [over.phase ?? PHASE] },
    bracket_slots: {
      rows: [
        slot('r1p1', { round: 1, position: 1, source_b_type: 'bye', team_a_id: 'team-1' }),
        slot('r1p2', { round: 1, position: 2, team_a_id: 'team-2', team_b_id: 'team-3' }),
        slot('r1p3', { round: 1, position: 3, source_b_type: 'bye' }),
        slot('r2p1', {
          round: 2,
          position: 1,
          source_a_type: 'winner_of',
          source_a_ref: 'winner of R1P1',
          source_b_type: 'winner_of',
          source_b_ref: 'winner of R1P2',
          ...over.r2p1,
        }),
        slot('r2p2', {
          round: 2,
          position: 2,
          source_a_type: 'winner_of',
          source_a_ref: 'winner of R1P3',
          source_b_type: 'winner_of',
          source_b_ref: 'winner of R1P4',
        }),
      ],
    },
    matches: {
      rows: [
        {
          id: 'm-r1p2',
          bracket_slot_id: 'r1p2',
          status: 'completed',
          red_registration_id: null,
          red_team_id: 'team-2',
          blue_registration_id: null,
          blue_team_id: 'team-3',
          winner_registration_id: null,
          winner_team_id: 'team-2',
        },
        over.r2p1Bout ?? R2P1_BOUT,
      ],
    },
  });
  return { supabase, service: new BracketAdvanceService(supabase as never) };
}

const slotWritesOf = (supabase: ReturnType<typeof mockSupabase>) =>
  writesTo(supabase, 'bracket_slots').map((write) => [scopedTo(write, 'id'), write.row]);
const boutWritesOf = (supabase: ReturnType<typeof mockSupabase>) =>
  writesTo(supabase, 'matches').map((write) => [scopedTo(write, 'id'), write.row]);

describe('advanceByeSlots — a team bracket', () => {
  it('advances the seeded team into the team column of the next slot', async () => {
    const { supabase, service } = setup();

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(true);

    const slotWrites = writesTo(supabase, 'bracket_slots');
    expect(slotWrites.map((write) => [scopedTo(write, 'id'), write.row])).toEqual([
      ['r2p1', { registration_a_id: null, team_a_id: 'team-1' }],
    ]);
  });

  it('reads the bye slots with both kinds of seeded side', async () => {
    const { supabase, service } = setup();

    await service.advanceByeSlots('bracket-1');

    expect(selectsFor(supabase.from, 'bracket_slots')[0]).toBe(
      'id, round, position, source_b_type, registration_a_id, team_a_id',
    );
  });

  // A fill's byes make round 2 follow the seed holder (slice 10 Call 1, bug 17(1)): the team a
  // fill seated before is replaced, and its bout follows. Base: no write, false.
  it('replaces a next side that holds the team seated before, and its bout follows', async () => {
    const { supabase, service } = setup({ r2p1: { team_a_id: 'team-earlier' } });

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(true);

    expect(slotWritesOf(supabase)).toEqual([
      ['r2p1', { registration_a_id: null, team_a_id: 'team-1' }],
    ]);
    expect(boutWritesOf(supabase)).toEqual([
      [
        'm-r2p1',
        {
          red_registration_id: null,
          red_team_id: 'team-1',
          blue_registration_id: null,
          blue_team_id: null,
        },
      ],
    ]);
    // The guard reads the round-2 bout before the slot is written, then the sync reads it.
    expect(queriesOf(supabase)).toEqual([
      'read bracket_slots',
      'read phases',
      'read bracket_slots',
      'read matches r2p1',
      'write bracket_slots r2p1',
      'read matches r2p1',
      'write matches m-r2p1',
      'read bracket_slots',
    ]);
    expect(selectsFor(supabase.from, 'matches')).toEqual([MATCH_READ, MATCH_READ]);
  });

  it('leaves the next side when its bout has started, and says why', async () => {
    const running = { ...R2P1_BOUT, status: 'running' };
    const { supabase, service } = setup({ r2p1: { team_a_id: 'team-earlier' }, r2p1Bout: running });
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(false);

    expect(slotWritesOf(supabase)).toEqual([]);
    const guard = warn.mock.calls.filter(([text]) => String(text).includes(GUARD_WORDS));
    expect(guard).toEqual([[`Slot r2p1 side a: ${GUARD_WORDS}`]]);
    expect(queriesOf(supabase).slice(2, 4)).toEqual(['read bracket_slots', 'read matches r2p1']);
  });

  // The same team again is no change: no write, and no read beyond the base's (the sync's).
  it('leaves a next side that already holds the same team as it is', async () => {
    const { supabase, service } = setup({ r2p1: { team_a_id: 'team-1' } });

    // True from the bout alone: R2P1's bout shows nobody yet, so the sync writes team-1 on it.
    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(true);

    expect(slotWritesOf(supabase)).toEqual([]);
    expect(boutWritesOf(supabase)).toEqual([
      [
        'm-r2p1',
        {
          red_registration_id: null,
          red_team_id: 'team-1',
          blue_registration_id: null,
          blue_team_id: null,
        },
      ],
    ]);
    expect(queriesOf(supabase).filter((query) => query.startsWith('read matches'))).toEqual([
      'read matches r2p1',
    ]);
  });

  // Like `matches.create-match-kind.test.ts`: a read with no kind must not pass for individual.
  // The failure reaches the populate that called (ruling 1162): its byes did not advance.
  it('writes no slot when the phase read carries no kind, and throws', async () => {
    const { supabase, service } = setup({ phase: PHASE_WITHOUT_KIND });
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(service.advanceByeSlots('bracket-1')).rejects.toThrow(
      "The Tournament's kind was not read (entrant_kind is undefined)",
    );

    expect(slotWritesOf(supabase)).toEqual([]);
  });
});

describe('onMatchCompleted — a team bracket', () => {
  it('advances the winning team into the team column of the next slot', async () => {
    const { supabase, service } = setup();

    await service.onMatchCompleted('m-r1p2');

    expect(slotWritesOf(supabase)).toEqual([
      ['r2p1', { registration_b_id: null, team_b_id: 'team-2' }],
    ]);
  });

  it('writes no slot when the phase read carries no kind', async () => {
    const { supabase, service } = setup({ phase: PHASE_WITHOUT_KIND });

    await service.onMatchCompleted('m-r1p2');

    expect(slotWritesOf(supabase)).toEqual([]);
    expect(writesTo(supabase, 'matches')).toEqual([]);
  });
});

describe('overrideSlot — a team side', () => {
  function setup() {
    const supabase = mockSupabase({
      // The slot as it stands after the write; no bout row yet, so nothing has started.
      bracket_slots: {
        rows: [
          slot('s-1', { round: 2, position: 1, source_b_type: 'winner_of', team_a_id: 'team-x' }),
        ],
      },
      matches: { rows: [] },
    });
    return { supabase, service: new BracketAdvanceService(supabase as never) };
  }

  it('writes the team into the team column, and a null side clears both columns', async () => {
    const { supabase, service } = setup();

    await service.overrideSlot('s-1', { kind: 'team', id: 'team-x' }, null);

    expect(writesTo(supabase, 'bracket_slots').map((write) => write.row)).toEqual([
      { registration_a_id: null, team_a_id: 'team-x', registration_b_id: null, team_b_id: null },
    ]);
    expect(selectsFor(supabase.from, 'bracket_slots')[0]).toBe(
      'id, registration_a_id, registration_b_id, team_a_id, team_b_id',
    );
  });

  it('leaves a side it is not sent unchanged', async () => {
    const { supabase, service } = setup();

    await service.overrideSlot('s-1', { kind: 'team', id: 'team-x' }, undefined);

    expect(writesTo(supabase, 'bracket_slots').map((write) => write.row)).toEqual([
      { registration_a_id: null, team_a_id: 'team-x' },
    ]);
  });
});
