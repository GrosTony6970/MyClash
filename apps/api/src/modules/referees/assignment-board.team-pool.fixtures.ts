import { vi } from 'vitest';
import { mockSupabase, type TableSeed } from '../../common/testing/supabase-chain';
import { AssignmentBoardService } from './assignment-board.service';
import { HARD_CODED_DEFAULT_SLOTS } from './staffing.service';

/**
 * The referee board of an Event with Team Longsword (Pool 1: Lyon Blades v Paris Fers at 10:00,
 * and their bracket bout at 14:00) and Open Longsword (Pool A: Anna, its bout at 10:00). Lyon are
 * Bruno and Carl on the Slots and Chloé the Reserve. Paris are Dan, and Eve whose Person has no
 * Global Person, so rule 8 cannot see every Paris Fighter: the board marks the
 * units Paris is on for the notice, and lists each seat by its side key, never a team id under
 * `registrationId`.
 */

export const TEAM_SEAT = (id: string, name: string, logo: string | null = null) => ({
  registration_id: null,
  team_id: id,
  registrations: null,
  teams: { id, name, color: 'green', logo_url: logo },
});

export const slot = (position: number | null, given: string, globalPersonId: string | null) => ({
  position,
  person_id: `p-${given.toLowerCase()}`,
  is_captain: false,
  retired_at: null,
  persons: { given_name: given, family_name: 'Test', global_person_id: globalPersonId },
});

export const team = (id: string, name: string, slots: ReturnType<typeof slot>[]) => ({
  id,
  tournament_id: 't-team',
  name,
  slug: id,
  size: 2,
  seed: null,
  color: 'green',
  logo_url: null,
  team_slots: slots,
});

export const LYON = team('team-lyon', 'Lyon Blades', [
  slot(1, 'Bruno', 'g-bruno'),
  slot(2, 'Carl', 'g-carl'),
  slot(null, 'Chloe', 'g-chloe'),
]);
export const PARIS_UNLINKED = team('team-paris', 'Paris Fers', [
  slot(1, 'Dan', 'g-dan'),
  slot(2, 'Eve', null),
]);
export const PARIS_LINKED = team('team-paris', 'Paris Fers', [
  slot(1, 'Dan', 'g-dan'),
  slot(2, 'Eve', 'g-eve'),
]);

/** A bout as the Pool embed and the bracket read return it; the team phases on piste 1. */
export const bout = (
  id: string,
  phase: string,
  at: string,
  sides: Partial<
    Record<'red_registration_id' | 'blue_registration_id' | 'red_team_id' | 'blue_team_id', string>
  >,
) => ({
  id,
  phase_id: phase,
  planned_duration_override_minutes: null,
  scheduled_at: `2026-05-21T${at}:00.000Z`,
  lice_id: phase.startsWith('ph-team') ? 'lice-1' : 'lice-2',
  red_registration_id: null,
  blue_registration_id: null,
  bracket_slot_id: null,
  match_number_label: '1',
  status: 'scheduled',
  winner_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  winner_team_id: null,
  ...sides,
});
export const LYON_V_PARIS = { red_team_id: 'team-lyon', blue_team_id: 'team-paris' };
export const ANNA_V_BEN = { red_registration_id: 'reg-anna', blue_registration_id: 'reg-ben' };

export function makeService(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(seed);
  const settings = { getSettings: vi.fn().mockResolvedValue({}) };
  const staffing = {
    getResolvedConfigForAssignmentBoard: vi.fn().mockResolvedValue({
      pool: [...HARD_CODED_DEFAULT_SLOTS],
      bracket: [...HARD_CODED_DEFAULT_SLOTS],
      finals: [...HARD_CODED_DEFAULT_SLOTS],
      inheritsEventDefault: true,
      isHardCodedFloor: true,
    }),
  };
  const service = new AssignmentBoardService(
    supabase as never,
    settings as never,
    staffing as never,
  );
  return { service, supabase };
}

export type BoardRows = {
  pools: Array<{
    id: string;
    uncheckedFighters?: true;
    members: Array<{ sideId: string; registrationId: string | null; personName: string }>;
  }>;
  fighterRegistrationIdsByPerson: Map<string, string[]>;
  personIdsByTeam: Map<string, string[]>;
};

export const ANNA_SEAT = {
  registration_id: 'reg-anna',
  team_id: null,
  registrations: {
    id: 'reg-anna',
    person_id: 'p-anna',
    persons: {
      id: 'p-anna',
      global_person_id: 'g-anna',
      given_name: 'Anna',
      family_name: 'Martin',
      club_id: null,
      clubs: null,
    },
  },
  teams: null,
};

export const POOLS = [
  {
    id: 'pool-team',
    phase_id: 'ph-team',
    name: 'Pool 1',
    sort_order: 0,
    pool_members: [
      TEAM_SEAT('team-lyon', 'Lyon Blades', 'https://cdn/lyon.png'),
      TEAM_SEAT('team-paris', 'Paris Fers'),
    ],
    matches: [bout('tm-1', 'ph-team', '10:00', LYON_V_PARIS)],
  },
  {
    id: 'pool-open',
    phase_id: 'ph-open',
    name: 'Pool A',
    sort_order: 0,
    pool_members: [ANNA_SEAT],
    matches: [bout('m-a1', 'ph-open', '10:00', ANNA_V_BEN)],
  },
];

/** The two bracket bouts at 14:00: Lyon v Paris, and Anna v Ben on the other piste. */
export const BRACKET_BOUTS = [
  bout('tb-1', 'ph-team-elim', '14:00', LYON_V_PARIS),
  bout('ob-1', 'ph-open-elim', '14:00', ANNA_V_BEN),
];

/** Chloé, Lyon's Reserve, is also a referee of the Event. */
export const REFEREE_TABLES: Record<string, TableSeed> = {
  event_referees: { rows: [{ event_id: 'event-1', person_id: 'g-chloe' }] },
  referee_qualifications: {
    rows: [{ event_id: 'event-1', person_id: 'g-chloe', role: 'arbitre_declarant', active: true }],
  },
  global_persons: { rows: [{ id: 'g-chloe', given_name: 'Chloe', family_name: 'Test' }] },
  referee_availability: { rows: [] },
  event_referee_tournaments: { rows: [] },
  event_referee_days: { rows: [] },
};

export const seedWith = (paris: typeof PARIS_UNLINKED): Record<string, TableSeed> => ({
  events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'Europe/Paris' }] },
  event_programme_blocks: { rows: [] },
  tournaments: {
    rows: [
      { id: 't-team', event_id: 'event-1', name: 'Team Longsword', weapon: null, sort_order: 0 },
      { id: 't-open', event_id: 'event-1', name: 'Open Longsword', weapon: null, sort_order: 1 },
    ],
  },
  phases: {
    rows: [
      { id: 'ph-team', tournament_id: 't-team', type: 'pool' },
      { id: 'ph-open', tournament_id: 't-open', type: 'pool' },
      { id: 'ph-team-elim', tournament_id: 't-team', type: 'single_elim' },
      { id: 'ph-open-elim', tournament_id: 't-open', type: 'single_elim' },
    ],
  },
  pools: { rows: POOLS },
  matches: { rows: BRACKET_BOUTS },
  teams: { rows: [LYON, paris] },
  ...REFEREE_TABLES,
  registrations: { rows: [] },
  referee_assignments: { rows: [] },
  workshops: { rows: [] },
});

export const SEED = seedWith(PARIS_UNLINKED);

export const boardRows = (service: AssignmentBoardService) =>
  (service as unknown as { loadBoardRows: (id: string) => Promise<BoardRows> }).loadBoardRows(
    'event-1',
  );
