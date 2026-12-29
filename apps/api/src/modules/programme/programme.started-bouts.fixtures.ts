import { vi } from 'vitest';
import {
  mockSupabase,
  scopedTo,
  type RecordedWrite,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { ProgrammeService } from './programme.service';

/**
 * A bout that has started keeps its place (ADR-020): Generate lays the bouts that still wait around
 * it, and Reset leaves it where it was fought. Before, a Generate on Sunday gave Saturday's finished
 * bouts new times and pistes.
 *
 * One Tournament, up to four Pools ('a1' is of Pool A), one bar from 09:00 on the first two of three pistes. Bouts are ten
 * minutes, back to back. `press` is one Generate, its writes kept, so a second press reads them.
 */

export const EVENT = 'event-1';
const DAY = '2026-12-19';
export const NEXT_DAY = '2026-12-20';
export const at = (time: string, day = DAY) => `${day}T${time}:00.000Z`;

export const bar = (over: SupabaseRow = {}): SupabaseRow => ({
  id: 'bar-1',
  event_id: EVENT,
  day_index: 0,
  sort_order: 0,
  block_type: 'competition',
  label: 'Longsword — Pools',
  competition_id: 't-1',
  competition_phase: 'pool',
  competition_round: 1,
  workshop_id: null,
  lice_count: 2,
  start_time: '09:00',
  end_time: '10:00',
  generated_at: null,
  ...over,
});

export const lunch = bar({
  id: 'lunch',
  sort_order: 1,
  block_type: 'break',
  label: 'Lunch',
  competition_id: null,
  competition_phase: null,
  lice_count: 0,
  start_time: '12:00',
  end_time: '13:00',
});

export const bout = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  phase_id: 'phase-1',
  red_registration_id: `${id}-red`,
  blue_registration_id: `${id}-blue`,
  red_team_id: null,
  blue_team_id: null,
  pool_id: `pool-${id[0]}`,
  match_number_label: id,
  status: 'scheduled',
  lice_id: null,
  scheduled_at: null,
  planned_duration_override_minutes: null,
  bracket_slot_id: null,
  pinned: false,
  ...over,
});

export const fought = (id: string, lice: string, time: string, over: SupabaseRow = {}) =>
  bout(id, { status: 'completed', lice_id: lice, scheduled_at: at(time), ...over });

const piste = (n: number): SupabaseRow => ({
  id: `l${n}`,
  name: `Piste ${n}`,
  sort_order: n - 1,
  venue_id: null,
  event_id: EVENT,
});

const slot = (id: string, round: number, position: number, a?: string, b?: string) => ({
  id,
  phase_id: 'phase-br',
  round,
  position,
  source_a_ref: a ?? null,
  source_b_ref: b ?? null,
});

function tables(
  bouts: SupabaseRow[],
  bars: SupabaseRow[],
  minRestMinutes: number,
  sheet: Record<string, unknown>,
) {
  const config_json = {
    ...sheet,
    poolMatchDurationMinutes: 10,
    eliminationMatchDurationMinutes: 10,
    finalsMatchDurationMinutes: 10,
    matchGapSeconds: 0,
    minRestMinutes,
  };
  return {
    event_programme_configs: { rows: [{ event_id: EVENT, config_json }] },
    event_programme_blocks: { rows: bars },
    events: { rows: [{ id: EVENT, start_date: DAY, end_date: NEXT_DAY, timezone: 'UTC' }] },
    lices: { rows: [piste(1), piste(2), piste(3)] },
    tournament_phase_venues: { rows: [] },
    tournaments: { rows: [{ id: 't-1', event_id: EVENT }] },
    phases: {
      rows: [
        { id: 'phase-1', tournament_id: 't-1', type: 'pool', round: 1 },
        { id: 'phase-br', tournament_id: 't-1', type: 'single_elim', round: 1, config_json: {} },
        { id: 'phase-sw', tournament_id: 't-1', type: 'swiss', round: 1 },
        // Another Tournament's Pools, on the same pistes.
        { id: 'phase-2', tournament_id: 't-2', type: 'pool', round: 1 },
      ],
    },
    pools: {
      rows: [
        { id: 'pool-a', phase_id: 'phase-1', sort_order: 0 },
        { id: 'pool-b', phase_id: 'phase-1', sort_order: 1 },
        { id: 'pool-c', phase_id: 'phase-1', sort_order: 2 },
        { id: 'pool-d', phase_id: 'phase-1', sort_order: 3 },
        { id: 'pool-x', phase_id: 'phase-2', sort_order: 0 },
      ],
    },
    bracket_slots: {
      rows: [
        slot('s1', 1, 1),
        slot('s2', 1, 2),
        slot('s3', 2, 1, 'winner of R1P1', 'winner of R1P2'),
      ],
    },
    matches: { rows: bouts },
  };
}

/** The bars written, each with the columns it was given. The `generated_at` stamp names no bar. */
function barWritesIn(writes: readonly RecordedWrite[]) {
  return writes
    .filter((w) => w.table === 'event_programme_blocks')
    .flatMap((w) => {
      const id = scopedTo(w, 'id');
      return id === undefined ? [] : [{ id: id as string, row: w.row as SupabaseRow }];
    });
}

/** The service, for a caller who may write. */
function writerOver(supabase: ReturnType<typeof mockSupabase>) {
  const service = new ProgrammeService(
    supabase as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    service as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return service;
}

export function world(
  bouts: SupabaseRow[],
  bars: SupabaseRow[] = [bar()],
  restMinutes = 0,
  sheet: Record<string, unknown> = {},
) {
  const rows = { bouts: bouts.map((row) => ({ ...row })), bars: bars.map((row) => ({ ...row })) };
  const supabase = mockSupabase(tables(rows.bouts, rows.bars, restMinutes, sheet), {
    programme_place_bouts: (args) => {
      const placed = args['p_rows'] as SupabaseRow[];
      for (const { id, ...place } of placed) {
        Object.assign(
          rows.bouts.find((row) => row['id'] === id)!,
          place,
        );
      }
      return { data: placed.length, error: null };
    },
  });
  const service = writerOver(supabase);

  /** One Generate. Each bout it was told to lay: "HH:MM piste", with the date when not `DAY`; "no
   *  place" for one whose place it took away. */
  async function press() {
    const before = { rpc: supabase.rpc.mock.calls.length, writes: supabase.writes.length };
    const result = await service.generate(EVENT, {}, 'user-1');
    const barWrites = barWritesIn(supabase.writes.slice(before.writes));
    for (const { id, row } of barWrites) {
      Object.assign(
        rows.bars.find((stored) => stored['id'] === id)!,
        row,
      );
    }
    const laid = supabase.rpc.mock.calls
      .slice(before.rpc)
      .flatMap(([, args]) => args!['p_rows'] as Array<Record<string, string>>)
      .map((row) => {
        if (!row['scheduled_at']) return [row['id'], 'no place'];
        const [day, time] = row['scheduled_at']!.split('T') as [string, string];
        const date = day === DAY ? '' : `${day} `;
        return [row['id'], `${date}${time.slice(0, 5)} ${row['lice_id']}`];
      });
    return { result, laid: Object.fromEntries(laid) as Record<string, string>, barWrites };
  }
  return { supabase, service, press, bars: rows.bars };
}
