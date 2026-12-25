import { describe, expect, it, vi } from 'vitest';
import { doubleElimBracket } from '@myclash/rules/scheduling';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type * as MatchLengths from '../schedule/match-lengths';
import type * as MatchScheduler from '../schedule/match-scheduler';
import { scheduleMatches } from '../schedule/match-scheduler';
import { ProgrammeService } from './programme.service';

// The length helper has reads of its own and its own test: every bout is ten minutes in a re-fan.
vi.mock('../schedule/match-lengths', async (importOriginal) => ({
  ...(await importOriginal<typeof MatchLengths>()),
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 10]))),
  ),
}));

// The real scheduler, its calls kept: one test reads what it is handed.
vi.mock('../schedule/match-scheduler', async (importOriginal) => {
  const real = await importOriginal<typeof MatchScheduler>();
  return { ...real, scheduleMatches: vi.fn(real.scheduleMatches) };
});

/**
 * Marie prepares Sunday's double elimination on Friday: eight Fighters, four pistes, no name yet.
 * Both ways to lay it ("Generate programme" and the re-fan of one group) must spread the winners'
 * bracket over the four pistes, and start each bout after the bouts that feed it.
 */

const bracket = doubleElimBracket(8);
const idOf = (slot: { round: number; position: number }) => `m-${slot.round}-${slot.position}`;

const slotRows: SupabaseRow[] = bracket.slots.map((slot) => ({
  id: `slot-${slot.round}-${slot.position}`,
  phase_id: 'phase-1',
  round: slot.round,
  position: slot.position,
  source_a_ref: slot.homeSource,
  source_b_ref: slot.awaySource,
}));

const boutRow = (id: string, extra: SupabaseRow): SupabaseRow => ({
  id,
  status: 'scheduled',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  pool_id: null,
  match_number_label: id,
  phase_id: 'phase-1',
  bracket_slot_id: null,
  planned_duration_override_minutes: null,
  lice_id: null,
  scheduled_at: null,
  phases: { tournament_id: 't-1', tournaments: { event_id: 'event-1' } },
  ...extra,
});

const bracketBouts = bracket.slots.map((slot) =>
  boutRow(idOf(slot), { bracket_slot_id: `slot-${slot.round}-${slot.position}` }),
);

const pistes = [1, 2, 3, 4].map((n) => ({
  id: `l${n}`,
  name: `Piste ${n}`,
  sort_order: n - 1,
  venue_id: null,
  event_id: 'event-1',
}));

function generateTables(bar: SupabaseRow, rest: Record<string, { rows: SupabaseRow[] }>) {
  return {
    event_programme_configs: {
      rows: [{ event_id: 'event-1', config_json: { matchGapSeconds: 0, minRestMinutes: 0 } }],
    },
    event_programme_blocks: {
      rows: [
        {
          id: 'block-1',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 0,
          block_type: 'competition',
          label: 'Longsword',
          competition_id: 't-1',
          workshop_id: null,
          start_time: '10:00',
          generated_at: null,
          ...bar,
        },
      ],
    },
    events: { rows: [{ id: 'event-1', start_date: '2026-12-13', timezone: 'UTC' }] },
    lices: { rows: pistes },
    tournament_phase_venues: { rows: [] },
    ...rest,
  };
}

async function generate(tables: ReturnType<typeof generateTables>) {
  const placed: Array<{ id: string; lice_id: string; scheduled_at: string }> = [];
  const supabase = mockSupabase(tables, {
    programme_place_bouts: (args) => {
      placed.push(...(args['p_rows'] as typeof placed));
      return { data: placed.length, error: null };
    },
  });
  const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
  const service = new ProgrammeService(supabase as never, orgs as never, {} as never);
  vi.spyOn(
    service as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  const result = await service.generate('event-1', {}, 'user-1');
  return { placed, supabase, result };
}

const bracketTables = () =>
  generateTables(
    { competition_phase: 'bracket', lice_count: 4, end_time: '18:00' },
    {
      phases: {
        rows: [
          {
            id: 'phase-1',
            tournament_id: 't-1',
            type: 'double_elim',
            config_json: { wbRounds: bracket.wbRounds, lbRounds: bracket.lbRounds },
          },
        ],
      },
      matches: { rows: bracketBouts },
      bracket_slots: { rows: slotRows },
    },
  );

const firstRound = ['m-1-1', 'm-1-2', 'm-1-3', 'm-1-4'];

describe('a double elimination without names', () => {
  it('is laid on its four pistes by "Generate programme"', async () => {
    const { placed, supabase } = await generate(bracketTables());

    const at = (id: string) => placed.find((row) => row.id === id)!;
    expect(firstRound.map((id) => at(id).lice_id)).toEqual(['l1', 'l2', 'l3', 'l4']);
    expect(new Set(firstRound.map((id) => at(id).scheduled_at)).size).toBe(1);
    // With equal lengths and free pistes the order holds by accident, so the feeders are read where
    // they are handed over.
    const handed = vi.mocked(scheduleMatches).mock.lastCall![0];
    expect(handed.find((bout) => bout.id === 'm-2-1')?.fedBy).toEqual(['m-1-1', 'm-1-2']);
    // The doubles answer whatever the projection asks for: only the strings prove the columns read.
    expect(selectsFor(supabase.from, 'bracket_slots')).toContain(
      'id, round, position, source_a_ref, source_b_ref',
    );
    expect(selectsFor(supabase.from, 'phases')).toContain('id, type, config_json');
  });

  it('is laid on its four pistes by a re-fan, each bout after the bouts that feed it', async () => {
    const supabase = mockSupabase({
      ...bracketTables(),
      // Piste 2 is busy at first: with four free pistes the order would hold by accident.
      matches: {
        rows: [
          ...bracketBouts,
          boutRow('other', { lice_id: 'l2', scheduled_at: '2026-12-13T10:00:00.000Z' }),
        ],
      },
    });
    const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
    const service = new ProgrammeService(supabase as never, {} as never, placement as never);

    const { scheduled } = await service.scheduleGroupUnchecked('event-1', {
      matchIds: bracketBouts.map((row) => row['id'] as string),
      liceIds: pistes.map((l) => l.id),
      startTime: '2026-12-13T10:00:00.000Z',
      mode: 'bracket-branch',
    });

    const clock = (id: string) =>
      scheduled.find((row) => row.matchId === id)!.scheduledAt.slice(11, 16);
    expect(firstRound.map(clock)).toEqual(['10:00', '10:10', '10:00', '10:00']);
    // The second winners' round waits for bout 2, which piste 2 held back.
    expect(clock('m-2-1')).toBe('10:20');
    expect(selectsFor(supabase.from, 'bracket_slots')).toContain(
      'id, round, position, source_a_ref, source_b_ref',
    );
    expect(selectsFor(supabase.from, 'phases')).toContain('type, config_json');
  });
});

describe('a re-fan whose bracket cannot be read', () => {
  it.each(['phases'])('fails on %s, and places nothing: the order would be lost', async (table) => {
    quietFailedCalls();
    const supabase = mockSupabase({
      ...bracketTables(),
      [table]: { data: null, error: { message: 'statement timeout' } },
    });
    const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
    const service = new ProgrammeService(supabase as never, {} as never, placement as never);
    await expect(
      service.scheduleGroupUnchecked('event-1', {
        matchIds: bracketBouts.map((row) => row['id'] as string),
        liceIds: pistes.map((l) => l.id),
        startTime: '2026-12-13T10:00:00.000Z',
        mode: 'bracket-branch',
      }),
    ).rejects.toThrow('the read of phases');
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });
});

describe('"Generate programme" says that a bar is too short', () => {
  it('reads the bout that ends last, not the last one placed', async () => {
    // Pool 1 has seven bouts on piste 1 and fills more than the bar's 30 minutes. Pool 2 has one
    // bout on piste 2 and is placed after it.
    const inPool = (pool: number, seq: number) =>
      boutRow(`p${pool}m${seq}`, {
        pool_id: `pool-${pool}`,
        status: 'scheduled',
        red_registration_id: `reg-${pool}-a`,
        blue_registration_id: `reg-${pool}-b`,
        match_number_label: `L${pool}-P${pool}-M${seq}`,
      });
    const { result } = await generate(
      generateTables(
        { competition_phase: 'pool', lice_count: 2, end_time: '10:30' },
        {
          phases: { rows: [{ id: 'phase-1', tournament_id: 't-1', type: 'pool' }] },
          pools: {
            rows: [
              { id: 'pool-1', sort_order: 0, phase_id: 'phase-1' },
              { id: 'pool-2', sort_order: 1, phase_id: 'phase-1' },
            ],
          },
          matches: { rows: [...[1, 2, 3, 4, 5, 6, 7].map((seq) => inPool(1, seq)), inPool(2, 1)] },
        },
      ),
    );
    expect(result.warnings.map((w) => w.blockId)).toEqual(['block-1']);
  });
});
