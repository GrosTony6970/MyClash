import { vi } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import type { ProgrammeConfigDto } from './dto/programme.dto';
import { ProgrammeService } from './programme.service';

/**
 * The world of the Suggest estimate tests (S4, ruling 74): an Event with two pistes, one
 * Longsword Tournament, ten-minute bouts, no gap and no rest unless a case says so.
 */
export const EVENT = 'event-1';

export const SINGLE = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: 6,
  bracketSize: null,
};
export const tournament = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  event_id: EVENT,
  name: id === 't-1' ? 'Longsword' : 'Sabre',
  sort_order: id === 't-1' ? 0 : 1,
  status: 'published',
  max_participants: null,
  entrant_kind: 'individual',
  format_json: SINGLE,
  ...over,
});
export const registered = (tournamentId: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    tournament_id: tournamentId,
    person_id: `p${i}`,
    status: 'registered',
  }));
export const bout = (id: string, poolId: string): SupabaseRow => ({
  id,
  red_registration_id: `${id}-red`,
  blue_registration_id: `${id}-blue`,
  red_team_id: null,
  blue_team_id: null,
  pool_id: poolId,
  match_number_label: id,
});

export function world(
  over: Record<string, { rows: SupabaseRow[] } | { data: null; error: unknown }>,
) {
  return mockSupabase({
    // Three days: room for every part.
    events: { rows: [{ id: EVENT, start_date: '2027-06-01', end_date: '2027-06-03' }] },
    lices: {
      rows: [
        { id: 'l1', event_id: EVENT },
        { id: 'l2', event_id: EVENT },
      ],
    },
    tournaments: { rows: [tournament('t-1')] },
    registrations: { rows: [] },
    phases: { rows: [] },
    pools: { rows: [] },
    matches: { rows: [] },
    bracket_slots: { rows: [] },
    swiss_entrants: { rows: [] },
    tournament_phase_venues: { rows: [] },
    ...over,
  });
}

export async function suggest(
  supabase: ReturnType<typeof world>,
  over: Partial<ProgrammeConfigDto> = {},
) {
  const programme = new ProgrammeService(
    supabase as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    programme as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return programme.suggest(
    EVENT,
    {
      dayStartTime: '08:00',
      dayEndTime: '23:00',
      dayHours: [],
      middayBreakStart: '23:30',
      middayBreakMinutes: 0,
      poolMatchDurationMinutes: 10,
      eliminationMatchDurationMinutes: 10,
      finalsMatchDurationMinutes: 10,
      swissMatchDurationMinutes: 10,
      matchGapSeconds: 0,
      minRestMinutes: 0,
      tournaments: [],
      breakBetweenSessionsMinutes: 0,
      refereeMeetingDurationMinutes: 0,
      arrivalAndGearCheckMinutes: 0,
      ...over,
    },
    'user-1',
  );
}

export const minutes = (b: ProgrammeBlock) => {
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return at(b.endTime) - at(b.startTime);
};
/** The competition blocks: phase, round, minutes. */
export const parts = (blocks: ProgrammeBlock[]) =>
  blocks
    .filter((b) => b.blockType === 'competition')
    .map((b) => [b.competitionId, b.competitionPhase, b.competitionRound, minutes(b)]);
