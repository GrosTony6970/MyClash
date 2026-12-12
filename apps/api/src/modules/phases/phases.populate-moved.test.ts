import { describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  scopedTo,
  selectsFor,
  supabaseChain,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * A populate writes the whole bracket each time, and says whether that changed it (ruling 1214):
 * the forfeit door's second press answers by it. Team Longsword, a bracket of four seeded by its
 * teams: seed 1 meets seed 4, seed 3 meets seed 2.
 */

const T = 't-team';
const TOURNAMENT = {
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  entrant_kind: 'team',
  event_id: 'event-1',
  events: { organization_id: 'org-1' },
};
const BRACKET: SupabaseRow = {
  id: 'bracket-1',
  type: 'single_elim',
  config_json: {},
  tournament_id: T,
  tournaments: TOURNAMENT,
};
const slot = (position: number, a: string, b: string): SupabaseRow => ({
  id: `slot-${position}`,
  phase_id: 'bracket-1',
  round: 1,
  position,
  source_a_ref: a,
  source_b_ref: b,
});
const R1_SLOTS = [slot(1, 'seed 1', 'seed 4'), slot(2, 'seed 3', 'seed 2')];
const SLOT_1_BOUT: SupabaseRow = {
  id: 'm-1',
  bracket_slot_id: 'slot-1',
  status: 'scheduled',
  started_at: null,
};
const teamSlot = (a: string, b: string) => ({ team_a_id: a, team_b_id: b });
const teamBout = (red: string, blue: string) => ({ red_team_id: red, blue_team_id: blue });

const TEAMS = ['07', '08', '09', '10'].map((hour, i) => ({
  id: `team-${'abcd'[i]}`,
  seed: i + 1,
  created_at: `2026-11-01T${hour}:00:00.000Z`,
  tournament_id: T,
}));
/** The bracket and its bouts as a populate leaves them. */
const SLOTS: SupabaseRow[] = [
  { ...R1_SLOTS[0], ...teamSlot('team-a', 'team-d') },
  { ...R1_SLOTS[1], ...teamSlot('team-c', 'team-b') },
];
const BOUTS: SupabaseRow[] = [
  { ...SLOT_1_BOUT, ...teamBout('team-a', 'team-d') },
  { ...SLOT_1_BOUT, id: 'm-2', bracket_slot_id: 'slot-2', ...teamBout('team-c', 'team-b') },
];

function populating(slots: SupabaseRow[], bouts: SupabaseRow[], byesMoved = false) {
  const supabase = mockSupabase(
    ...withStampedRules({
      tournaments: { rows: [{ id: T, ...TOURNAMENT }] },
      audit_log: { rows: [] },
      phases: { rows: [BRACKET] },
      bracket_slots: { rows: slots },
      matches: { rows: bouts },
      teams: { rows: TEAMS },
    }),
  );
  const service = new PhasesService(supabase as never, {} as never, undefined, undefined, {
    advanceByeSlots: vi.fn(() => Promise.resolve(byesMoved)),
  } as never);
  return { supabase, service };
}

function populate(slots: SupabaseRow[], bouts: SupabaseRow[], byesMoved = false) {
  const { supabase, service } = populating(slots, bouts, byesMoved);
  return { supabase, result: service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }) };
}

describe('whether a populate moved the bracket', () => {
  it.each([
    ['nobody placed yet', R1_SLOTS, [SLOT_1_BOUT], true],
    ['the same bracket', SLOTS, BOUTS, false],
    ['a slot behind', [SLOTS[0]!, { ...SLOTS[1], team_b_id: null }], BOUTS, true],
    ['a bout behind', SLOTS, [BOUTS[0]!, { ...BOUTS[1], blue_team_id: null }], true],
    ['a bout to make', SLOTS, [BOUTS[0]!], true],
    [
      'a bout with its colours swapped',
      SLOTS,
      [BOUTS[0]!, { ...BOUTS[1], ...teamBout('team-b', 'team-c') }],
      false,
    ],
  ])('%s', async (_, slots, bouts, moved) => {
    const { supabase, result } = populate(slots, bouts);

    await expect(result).resolves.toMatchObject({ moved });

    expect(selectsFor(supabase.from, 'bracket_slots')[0]).toBe(
      'id, round, position, source_a_ref, source_b_ref, registration_a_id, registration_b_id, team_a_id, team_b_id',
    );
    expect(selectsFor(supabase.from, 'matches')).toContain(
      'id, status, started_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id',
    );
  });

  // A void, then a reseed: the voided bout keeps its slot beside the live one (0094).
  it('a voided bout beside the live one is not the slot’s bout', async () => {
    const voided = { ...BOUTS[0]!, id: 'm-void', status: 'voided', red_team_id: null };
    const behind = { ...BOUTS[0]!, blue_team_id: null };
    const { supabase, result } = populate(SLOTS, [voided, behind, BOUTS[1]!]);

    await expect(result).resolves.toMatchObject({ moved: true });

    // m-2 keeps its two teams: no write (ruling 1398).
    expect(writesTo(supabase, 'matches').map((write) => scopedTo(write, 'id'))).toEqual(['m-1']);
  });

  it('a bout made meanwhile by another populate is seated, not a refusal', async () => {
    const bouts = [BOUTS[1]!];
    const { supabase, service } = populating(SLOTS, bouts);
    const real = supabase.service.from;
    supabase.service.from = vi.fn((table: string) => {
      const chain = real(table);
      chain.insert = vi.fn(() => {
        // The other populate's row, in by the time this one is refused.
        bouts.push({ ...SLOT_1_BOUT, id: 'm-other' });
        return supabaseChain({ data: null, error: { code: '23505', message: 'duplicate key' } });
      }) as never;
      return chain;
    }) as never;

    await expect(
      service.populateBracket(T, {}, 'system', { seats: 'keep-seated' }),
    ).resolves.toMatchObject({ moved: true });

    const written = writesTo(supabase, 'matches');
    // m-2 keeps its two teams: no write (ruling 1398).
    expect(written.map((write) => scopedTo(write, 'id'))).toEqual(['m-other']);
    expect(written[0]?.row).toMatchObject(teamBout('team-a', 'team-d'));
  });

  it('the byes it advances count', async () => {
    await expect(populate(SLOTS, BOUTS, true).result).resolves.toMatchObject({ moved: true });
  });

  it('no bracket to fill', async () => {
    const supabase = mockSupabase({ phases: { rows: [] } });
    const service = new PhasesService(supabase as never, {} as never);
    const silent = { silentIfGateNotMet: true, seats: 'keep-seated' } as const;
    await expect(service.populateBracket(T, {}, 'system', silent)).resolves.toMatchObject({
      skipped: 'no_bracket',
      moved: false,
    });
  });
});
