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
 * A fill's byes make round 2 follow the seed holder (slice 10 Call 1, item 17 fault 1): the
 * Fighter twin of `bracket-advance.team.test.ts`. Seed 1 has a bye (R1P1, Anna); R1P2 is a bout
 * still to fight; the bye of R1P3 has no seed placed (a fill left seed 2 empty, Context 19). R2P1
 * takes the winners of R1P1 and R1P2, R2P2 those of R1P3 and R1P4.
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
const roundTwo = (position: number, a: string, b: string, over: SupabaseRow = {}) =>
  slot(`r2p${position}`, {
    round: 2,
    position,
    source_a_type: 'winner_of',
    source_a_ref: `winner of ${a}`,
    source_b_type: 'winner_of',
    source_b_ref: `winner of ${b}`,
    ...over,
  });
/** A round-2 slot's bout, holding what its slot holds. */
const boutOf = (row: SupabaseRow, running?: string): SupabaseRow => ({
  id: `m-${String(row['id'])}`,
  bracket_slot_id: row['id'],
  status: row['id'] === running ? 'running' : 'scheduled',
  started_at: null,
  red_registration_id: row['registration_a_id'],
  red_team_id: null,
  blue_registration_id: row['registration_b_id'],
  blue_team_id: null,
});

function setup(over: { r2p1?: SupabaseRow; r2p2?: SupabaseRow; running?: string } = {}) {
  const roundTwoSlots = [
    roundTwo(1, 'R1P1', 'R1P2', over.r2p1),
    roundTwo(2, 'R1P3', 'R1P4', over.r2p2),
  ];
  const supabase = mockSupabase({
    phases: { rows: [PHASE] },
    bracket_slots: {
      rows: [
        slot('r1p1', { round: 1, position: 1, source_b_type: 'bye', registration_a_id: 'anna' }),
        slot('r1p2', { round: 1, position: 2, registration_a_id: 'dan', registration_b_id: 'eve' }),
        slot('r1p3', { round: 1, position: 3, source_b_type: 'bye' }),
        ...roundTwoSlots,
      ],
    },
    matches: { rows: roundTwoSlots.map((row) => boutOf(row, over.running)) },
  });
  return { supabase, service: new BracketAdvanceService(supabase as never) };
}

const slotWritesOf = (supabase: ReturnType<typeof mockSupabase>) =>
  writesTo(supabase, 'bracket_slots').map((write) => [scopedTo(write, 'id'), write.row]);
const boutWritesOf = (supabase: ReturnType<typeof mockSupabase>) =>
  writesTo(supabase, 'matches').map((write) => [scopedTo(write, 'id'), write.row]);
const red = (id: string | null) => ({
  red_registration_id: id,
  red_team_id: null,
  blue_registration_id: null,
  blue_team_id: null,
});
const guardWarnings = (warn: { mock: { calls: unknown[][] } }) =>
  warn.mock.calls.filter(([text]) => String(text).includes(GUARD_WORDS));

describe('advanceByeSlots — round 2 follows the seed holder of a bye', () => {
  // Base: no write, false (advancement filled a side only while it was empty).
  it('replaces the Fighter a fill seated before, and her bout follows', async () => {
    const { supabase, service } = setup({ r2p1: { registration_a_id: 'ben' } });

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(true);

    expect(slotWritesOf(supabase)).toEqual([
      ['r2p1', { registration_a_id: 'anna', team_a_id: null }],
    ]);
    expect(boutWritesOf(supabase)).toEqual([['m-r2p1', red('anna')]]);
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

  it('leaves the side when its bout has started, and says why', async () => {
    const { supabase, service } = setup({ r2p1: { registration_a_id: 'ben' }, running: 'r2p1' });
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(false);

    expect(slotWritesOf(supabase)).toEqual([]);
    expect(guardWarnings(warn)).toEqual([[`Slot r2p1 side a: ${GUARD_WORDS}`]]);
    expect(queriesOf(supabase).slice(2, 4)).toEqual(['read bracket_slots', 'read matches r2p1']);
  });

  // The same Fighter again is no change: no write, and no read beyond the base's (the sync's).
  it('leaves a side that already holds the same Fighter as it is', async () => {
    const { supabase, service } = setup({ r2p1: { registration_a_id: 'anna' } });

    await service.advanceByeSlots('bracket-1');

    expect(slotWritesOf(supabase)).toEqual([]);
    expect(queriesOf(supabase).filter((query) => query.startsWith('read matches'))).toEqual([
      'read matches r2p1',
    ]);
  });
});

describe('advanceByeSlots — a bye whose seed the fill left empty (Context 19)', () => {
  // Base: the empty bye was skipped, Chloé stayed in round 2.
  it('clears the round-2 side it feeds, and that bout follows', async () => {
    const { supabase, service } = setup({
      r2p1: { registration_a_id: 'anna' },
      r2p2: { registration_a_id: 'chloe' },
    });

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(true);

    expect(slotWritesOf(supabase)).toEqual([
      ['r2p2', { registration_a_id: null, team_a_id: null }],
    ]);
    expect(boutWritesOf(supabase)).toEqual([
      ['m-r2p1', red('anna')],
      ['m-r2p2', red(null)],
    ]);
    expect(queriesOf(supabase).slice(-4)).toEqual([
      'read matches r2p2',
      'write bracket_slots r2p2',
      'read matches r2p2',
      'write matches m-r2p2',
    ]);
  });

  it('leaves that side when its bout has started', async () => {
    const { supabase, service } = setup({
      r2p1: { registration_a_id: 'anna' },
      r2p2: { registration_a_id: 'chloe' },
      running: 'r2p2',
    });
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(service.advanceByeSlots('bracket-1')).resolves.toBe(false);

    expect(slotWritesOf(supabase)).toEqual([]);
    expect(guardWarnings(warn)).toEqual([[`Slot r2p2 side a: ${GUARD_WORDS}`]]);
  });
});
