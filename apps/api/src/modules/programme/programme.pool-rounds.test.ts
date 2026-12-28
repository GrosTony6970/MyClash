import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import type * as MatchLengths from '../schedule/match-lengths';
import { englishName } from './block-row';
import { ProgrammeService } from './programme.service';

// The length helper has reads of its own and its own test: every bout is ten minutes.
vi.mock('../schedule/match-lengths', async (importOriginal) => ({
  ...(await importOriginal<typeof MatchLengths>()),
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 10]))),
  ),
}));

/**
 * Two pool rounds, each with its own bar (S2 part 2, migration 0314). Round 1's bar runs 09:00 to
 * 12:00 in Hall A, round 2's 13:30 to 16:00 in Hall B. Before, a Pools bar took every Pool bout of
 * the Tournament: round 1's bouts landed in round 2's bar too.
 */

const EVENT = 'event-1';
const piste = (n: number, venue: string) => ({
  id: `l${n}`,
  name: `Piste ${n}`,
  sort_order: n - 1,
  venue_id: venue,
  event_id: EVENT,
});
const bar = (id: string, round: number, start: string, end: string): SupabaseRow => ({
  id,
  event_id: EVENT,
  day_index: 0,
  sort_order: round,
  block_type: 'competition',
  label: `Longsword — Pools, round ${round}`,
  competition_id: 't-1',
  competition_phase: 'pool',
  competition_round: round,
  workshop_id: null,
  lice_count: 2,
  start_time: start,
  end_time: end,
  generated_at: null,
});
const bout = (id: string, poolId: string): SupabaseRow => ({
  id,
  status: 'scheduled',
  red_registration_id: `${id}-red`,
  blue_registration_id: `${id}-blue`,
  red_team_id: null,
  blue_team_id: null,
  pool_id: poolId,
  match_number_label: id,
});

function tables(bars: SupabaseRow[]) {
  return {
    event_programme_configs: {
      rows: [{ event_id: EVENT, config_json: { matchGapSeconds: 0, minRestMinutes: 0 } }],
    },
    event_programme_blocks: { rows: bars },
    events: { rows: [{ id: EVENT, start_date: '2026-12-19', timezone: 'UTC' }] },
    lices: { rows: [piste(1, 'v-a'), piste(2, 'v-a'), piste(3, 'v-b'), piste(4, 'v-b')] },
    tournament_phase_venues: {
      rows: [
        { tournament_id: 't-1', phase_kind: 'pool', round: 1, venue_id: 'v-a' },
        { tournament_id: 't-1', phase_kind: 'pool', round: 2, venue_id: 'v-b' },
      ],
    },
    phases: {
      rows: [
        { id: 'r1', tournament_id: 't-1', type: 'pool', round: 1 },
        { id: 'r2', tournament_id: 't-1', type: 'pool', round: 2 },
      ],
    },
    pools: {
      rows: [
        { id: 'pool-1', phase_id: 'r1', sort_order: 0 },
        { id: 'pool-5', phase_id: 'r2', sort_order: 4 },
      ],
    },
    matches: {
      rows: [
        bout('a1', 'pool-1'),
        bout('a2', 'pool-1'),
        bout('b1', 'pool-5'),
        bout('b2', 'pool-5'),
      ],
    },
  };
}

async function generate(bars: SupabaseRow[]) {
  const placed: Array<{ id: string; lice_id: string; scheduled_at: string }> = [];
  const supabase = mockSupabase(tables(bars), {
    programme_place_bouts: (args) => {
      const rows = args['p_rows'] as typeof placed;
      placed.push(...rows);
      return { data: rows.length, error: null };
    },
  });
  const service = new ProgrammeService(
    supabase as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    service as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  const result = await service.generate(EVENT, {}, 'user-1');
  return { placed, result };
}

/** Each placed bout's time (HH:MM) and piste. */
const placedOf = (
  placed: Array<{ id: string; lice_id: string; scheduled_at: string }>,
): Record<string, [string, string]> =>
  Object.fromEntries(placed.map((p) => [p.id, [p.scheduled_at.slice(11, 16), p.lice_id]]));

function service(supabase: ReturnType<typeof mockSupabase>) {
  const programme = new ProgrammeService(
    supabase as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    programme as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return programme;
}

describe('Suggest, one Pools bar per pool round', () => {
  it('proposes round 1, then round 2, each sized on its own Pools', async () => {
    const supabase = mockSupabase({
      ...tables([]),
      tournaments: {
        rows: [
          {
            id: 't-1',
            event_id: EVENT,
            name: 'Longsword',
            sort_order: 0,
            // Two pool rounds, as its phases: a bar names its round by the format's count.
            format_json: {
              start: 'pools',
              poolRounds: 2,
              cuts: [{ goOn: null, by: 'overall', tiers: null }],
              ranking: 'last-round',
              ending: 'none',
            },
          },
        ],
      },
      bracket_slots: { rows: [] },
      registrations: { rows: [] },
    });
    const { blocks } = await service(supabase).suggest(
      EVENT,
      {
        dayStartTime: '09:00',
        dayEndTime: '20:00',
        dayHours: [],
        middayBreakStart: '23:00',
        middayBreakMinutes: 0,
        poolMatchDurationMinutes: 10,
        eliminationMatchDurationMinutes: 10,
        finalsMatchDurationMinutes: 10,
        matchGapSeconds: 0,
        minRestMinutes: 0,
        tournaments: [],
        breakBetweenSessionsMinutes: 0,
        refereeMeetingDurationMinutes: 0,
        arrivalAndGearCheckMinutes: 0,
      },
      'user-1',
    );
    const pools = blocks.filter((b) => b.competitionPhase === 'pool');
    // Stored unnamed (ruling 85): each reader names it; round 1 of two says its round.
    expect(pools.map((b) => [b.label, englishName(b), b.competitionRound])).toEqual([
      [null, 'Longsword — Pools, round 1', 1],
      [null, 'Longsword — Pools, round 2', 2],
    ]);
    expect(pools[1]!.startTime >= pools[0]!.endTime).toBe(true);
    expect(
      blocks.filter((b) => b.competitionPhase !== 'pool').every((b) => b.competitionRound === 1),
    ).toBe(true);
  });
});

describe('Save keeps each bar its round', () => {
  const BAR_ID = '00000000-0000-4000-8000-000000000002';
  const sent = {
    id: BAR_ID,
    dayIndex: 0,
    sortOrder: 0,
    blockType: 'competition' as const,
    label: 'Longsword — Pools, round 2',
    competitionId: '00000000-0000-4000-8000-0000000000a1',
    competitionPhase: 'pool' as const,
    liceCount: 2,
    startTime: '13:30',
    endTime: '16:00',
  };

  function saved(over: Record<string, unknown>) {
    const supabase = mockSupabase(
      {
        event_programme_configs: { rows: [] },
        event_programme_blocks: {
          rows: [
            {
              id: BAR_ID,
              event_id: EVENT,
              competition_round: 2,
              start_time: '13:30:00',
              end_time: '16:00:00',
            },
          ],
        },
        tournaments: { rows: [{ id: sent.competitionId, event_id: EVENT }] },
        // The drawn parts, for the "estimated" mark of the answer (S4): none.
        phases: { rows: [] },
      },
      { save_programme: () => ({ data: 'saved', error: null }) },
    );
    return {
      supabase,
      save: service(supabase).saveBlocks(EVENT, { blocks: [{ ...sent, ...over }], seen: [] }, 'u'),
    };
  }

  it("a page that sends no round keeps round 2's bar on round 2", async () => {
    const { supabase, save } = saved({});
    await save;
    expect(supabase.rpc.mock.calls[0]![1]).toMatchObject({ p_bars: [{ competition_round: 2 }] });
  });

  it('a round sent is written', async () => {
    const { supabase, save } = saved({ competitionRound: 3 });
    await save;
    expect(supabase.rpc.mock.calls[0]![1]).toMatchObject({ p_bars: [{ competition_round: 3 }] });
  });

  it('a round on a bar that is not a Pools bar is refused', async () => {
    const { save } = saved({ competitionPhase: 'bracket', competitionRound: 2 });
    await expect(save).rejects.toThrow('Only a Pools block has a pool round');
  });
});

describe('Generate, one Pools bar per pool round', () => {
  it("places each round's bouts inside its own bar, at its own round's venue", async () => {
    const { placed, result } = await generate([
      bar('bar-1', 1, '09:00', '12:00'),
      bar('bar-2', 2, '13:30', '16:00'),
    ]);
    const at = placedOf(placed);
    expect(Object.keys(at).sort()).toEqual(['a1', 'a2', 'b1', 'b2']);
    for (const id of ['a1', 'a2']) {
      expect(at[id]![0] < '12:00', `${id} in round 1's bar`).toBe(true);
      expect(['l1', 'l2']).toContain(at[id]![1]);
    }
    for (const id of ['b1', 'b2']) {
      expect(at[id]![0] >= '13:30', `${id} in round 2's bar`).toBe(true);
      expect(['l3', 'l4']).toContain(at[id]![1]);
    }
    expect(result.warnings.filter((w) => w.code === 'pool_round_overlaps')).toEqual([]);
  });

  it("warns when round 2's bar starts before round 1's ends, and places the bouts anyway", async () => {
    // Generate packs a day's bars in their order: round 2's bar, put above round 1's, runs first.
    const { placed, result } = await generate([
      { ...bar('bar-2', 2, '09:00', '12:00'), sort_order: 0 },
      { ...bar('bar-1', 1, '13:30', '16:00'), sort_order: 1 },
    ]);
    expect(placed).toHaveLength(4);
    expect(result.warnings.filter((w) => w.code === 'pool_round_overlaps')).toMatchObject([
      { blockId: 'bar-2', overflowMinutes: 0 },
    ]);
  });
});
