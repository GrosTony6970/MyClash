import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { AssignmentBoardService } from './assignment-board.service';
import { HARD_CODED_DEFAULT_SLOTS } from './staffing.service';

// The length helper has reads of its own and its own test: every bout is five minutes here.
vi.mock('../schedule/match-lengths', () => ({
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));

/**
 * The referee board of an Event with Team Longsword (Pool 1: Lyon Blades v Paris Fers at 10:00,
 * and their bracket bout at 14:00) and Open Longsword (Pool A: Anna, its bout at 10:00). Lyon are
 * Bruno and Carl on the Slots and Chloé the Reserve. Paris are Dan, and Eve whose Person has no
 * Global Person, so rule 8 cannot see every Paris Fighter: the board marks the
 * units Paris is on for the notice, and lists each seat by its side key, never a team id under
 * `registrationId`.
 */

const TEAM_SEAT = (id: string, name: string, logo: string | null = null) => ({
  registration_id: null,
  team_id: id,
  registrations: null,
  teams: { id, name, color: 'green', logo_url: logo },
});

const slot = (position: number | null, given: string, globalPersonId: string | null) => ({
  position,
  person_id: `p-${given.toLowerCase()}`,
  is_captain: false,
  retired_at: null,
  persons: { given_name: given, family_name: 'Test', global_person_id: globalPersonId },
});

const team = (id: string, name: string, slots: ReturnType<typeof slot>[]) => ({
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

const LYON = team('team-lyon', 'Lyon Blades', [
  slot(1, 'Bruno', 'g-bruno'),
  slot(2, 'Carl', 'g-carl'),
  slot(null, 'Chloe', 'g-chloe'),
]);
const PARIS_UNLINKED = team('team-paris', 'Paris Fers', [
  slot(1, 'Dan', 'g-dan'),
  slot(2, 'Eve', null),
]);
const PARIS_LINKED = team('team-paris', 'Paris Fers', [
  slot(1, 'Dan', 'g-dan'),
  slot(2, 'Eve', 'g-eve'),
]);

/** A bout as the Pool embed and the bracket read return it; the team phases on piste 1. */
const bout = (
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
const LYON_V_PARIS = { red_team_id: 'team-lyon', blue_team_id: 'team-paris' };
const ANNA_V_BEN = { red_registration_id: 'reg-anna', blue_registration_id: 'reg-ben' };

function makeService(seed: Record<string, TableSeed>) {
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

type BoardRows = {
  pools: Array<{
    id: string;
    uncheckedFighters?: true;
    members: Array<{ sideId: string; registrationId: string | null; personName: string }>;
  }>;
  fighterRegistrationIdsByPerson: Map<string, string[]>;
  personIdsByTeam: Map<string, string[]>;
};

const ANNA_SEAT = {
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

const POOLS = [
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
const BRACKET_BOUTS = [
  bout('tb-1', 'ph-team-elim', '14:00', LYON_V_PARIS),
  bout('ob-1', 'ph-open-elim', '14:00', ANNA_V_BEN),
];

/** Chloé, Lyon's Reserve, is also a referee of the Event. */
const REFEREE_TABLES: Record<string, TableSeed> = {
  event_referees: { rows: [{ event_id: 'event-1', person_id: 'g-chloe' }] },
  referee_qualifications: {
    rows: [{ event_id: 'event-1', person_id: 'g-chloe', role: 'arbitre_declarant', active: true }],
  },
  global_persons: { rows: [{ id: 'g-chloe', given_name: 'Chloe', family_name: 'Test' }] },
  referee_availability: { rows: [] },
  event_referee_tournaments: { rows: [] },
  event_referee_days: { rows: [] },
};

const seedWith = (paris: typeof PARIS_UNLINKED): Record<string, TableSeed> => ({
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

const SEED = seedWith(PARIS_UNLINKED);

const boardRows = (service: AssignmentBoardService) =>
  (service as unknown as { loadBoardRows: (id: string) => Promise<BoardRows> }).loadBoardRows(
    'event-1',
  );

describe('the referee board — a team Pool', () => {
  it('lists the teams by side key with no Registration, and marks the team Pool only', async () => {
    const { service, supabase } = makeService(SEED);

    const rows = await boardRows(service);

    const team = rows.pools.find((p) => p.id === 'pool-team');
    const open = rows.pools.find((p) => p.id === 'pool-open');
    expect(team?.uncheckedFighters).toBe(true);
    expect(open).not.toHaveProperty('uncheckedFighters');
    expect(team?.members).toEqual([
      expect.objectContaining({
        sideId: 'team-lyon',
        registrationId: null,
        personId: null,
        personName: 'Lyon Blades',
      }),
      expect.objectContaining({ sideId: 'team-paris', registrationId: null }),
    ]);
    expect(open?.members).toEqual([
      expect.objectContaining({
        sideId: 'reg-anna',
        registrationId: 'reg-anna',
        personId: 'g-anna',
      }),
    ]);
    // A team's seat names no Person: the rule-8 map holds Anna only.
    expect([...rows.fighterRegistrationIdsByPerson]).toEqual([['g-anna', ['reg-anna']]]);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'id, phase_id, name, tier, sort_order, pool_members(registration_id, team_id, registrations(id, person_id, persons(id, global_person_id, given_name, family_name, club_id, clubs(name))), teams(id, name, color, logo_url)), matches(id, phase_id, planned_duration_override_minutes, scheduled_at, lice_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, status)',
    ]);
  });

  it("gives each seat its kind, and a team's seat its colour and logo (the shared seat type)", async () => {
    const { service } = makeService(SEED);

    const rows = await boardRows(service);

    expect(rows.pools.find((p) => p.id === 'pool-team')?.members[0]).toEqual({
      sideId: 'team-lyon',
      kind: 'team',
      registrationId: null,
      personId: null,
      personName: 'Lyon Blades',
      clubLabel: null,
      colour: 'green',
      logoUrl: 'https://cdn/lyon.png',
    });
    expect(rows.pools.find((p) => p.id === 'pool-open')?.members).toEqual([
      {
        sideId: 'reg-anna',
        kind: 'individual',
        registrationId: 'reg-anna',
        personId: 'g-anna',
        personName: 'Anna Martin',
        clubLabel: null,
        colour: null,
        logoUrl: null,
      },
    ]);
  });
});

describe('the referee board — the members of a team (rule 8 by member, ruling 1106)', () => {
  it("reads the board's teams once, and maps each to its members' Global Persons", async () => {
    const { service, supabase } = makeService(SEED);

    const rows = await boardRows(service);

    // The Reserve is in; Eve, with no Global Person, is left out, never under ''.
    expect(rows.personIdsByTeam).toEqual(
      new Map([
        ['team-lyon', ['g-bruno', 'g-carl', 'g-chloe']],
        ['team-paris', ['g-dan']],
      ]),
    );
    // One read of the board's teams, paged by id: the first page, then the empty one after it.
    const ROSTER =
      'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
    expect(selectsFor(supabase.from, 'teams')).toEqual([ROSTER, ROSTER]);
    expect(filtersFor(supabase.from, 'teams', 'in')).toEqual([
      ['id', ['team-lyon', 'team-paris']],
      ['id', ['team-lyon', 'team-paris']],
    ]);
    const BRACKET =
      'id, phase_id, planned_duration_override_minutes, scheduled_at, lice_id, red_registration_id, blue_registration_id, bracket_slot_id, match_number_label, status, winner_registration_id, red_team_id, blue_team_id, winner_team_id, end_reason';
    expect(selectsFor(supabase.from, 'matches')).toEqual([BRACKET, BRACKET]);
  });

  it('marks the bracket bout of a team rule 8 cannot fully see', async () => {
    const { service } = makeService(SEED);

    const rows = await boardRows(service);

    expect(rows.pools.find((p) => p.id === 'match-tb-1')?.uncheckedFighters).toBe(true);
  });

  // Ben's Person is linked to no Global Person: nothing would stop him from refereeing his own bout.
  it('marks the bracket bout of a Fighter MyClash knows no profile of', async () => {
    const entered = (id: string, globalPersonId: string | null) => ({
      id,
      person_id: `p-${id}`,
      tournament_id: 't-open',
      status: 'registered',
      persons: { global_person_id: globalPersonId },
    });
    const { service } = makeService({
      ...seedWith(PARIS_LINKED),
      registrations: { rows: [entered('reg-anna', 'g-anna'), entered('reg-ben', null)] },
    });

    const rows = await boardRows(service);

    expect(rows.pools.filter((p) => p.uncheckedFighters).map((p) => p.id)).toContain('match-ob-1');
  });

  it('marks nothing when every team is named and linked', async () => {
    const { service } = makeService(seedWith(PARIS_LINKED));

    const rows = await boardRows(service);

    expect(rows.pools.filter((p) => p.uncheckedFighters).map((p) => p.id)).toEqual([]);
  });

  // Paris was deleted after the board read its Pool and bout: the roster read does not return it.
  it('marks the units of a team the roster read did not return, never as checked', async () => {
    const { service } = makeService({ ...seedWith(PARIS_LINKED), teams: { rows: [LYON] } });

    const rows = await boardRows(service);

    expect(rows.pools.filter((p) => p.uncheckedFighters).map((p) => p.id)).toEqual([
      'pool-team',
      'match-tb-1',
    ]);
  });

  const refusalOfChloe = async (matchId: string) => {
    const { service } = makeService(SEED);
    const error = await service
      .judgeWrite('event-1', {
        personId: 'g-chloe',
        role: 'arbitre_declarant',
        confirm: true,
        matchIds: [matchId],
      })
      .then(
        () => {
          throw new Error('expected a refusal');
        },
        (e: unknown) => e as ConflictException,
      );
    expect(error).toBeInstanceOf(ConflictException);
    return error.getResponse();
  };

  it("refuses the Reserve as referee elsewhere during her team's Pool bout: 409, fights_overlap", async () => {
    expect(await refusalOfChloe('m-a1')).toMatchObject({
      code: 'referee_impossible',
      reasons: [
        expect.objectContaining({
          code: 'fights_overlap',
          against: expect.objectContaining({ id: 'tm-1' }),
        }),
      ],
    });
  });

  it("refuses her elsewhere during her team's bracket bout: 409, fights_overlap", async () => {
    expect(await refusalOfChloe('ob-1')).toMatchObject({
      code: 'referee_impossible',
      reasons: [
        expect.objectContaining({
          code: 'fights_overlap',
          against: expect.objectContaining({ id: 'tb-1' }),
        }),
      ],
    });
  });
});

// The MCP door's notice (ruling 1126) reads the flag of the judged unit; the level is not looked at.
describe('the referee board — a judged write carries the unit flag (ruling 1126)', () => {
  type Write = { matchIds: string[] } | { poolId: string };
  const chloe = { personId: 'g-chloe', role: 'arbitre_declarant', confirm: false };
  const judged = (seed: Record<string, TableSeed>, write: Write) =>
    makeService(seed).service.judgeVerdict('event-1', { ...chloe, ...write });
  const LINKED = seedWith(PARIS_LINKED);
  it.each([
    ['a bracket bout of a team it cannot see', SEED, { matchIds: ['tb-1'] }, true],
    ['a bout of that team Pool', SEED, { matchIds: ['tm-1'] }, true],
    ['that team Pool as a whole', SEED, { poolId: 'pool-team' }, true],
    ['the bout once every team is named and linked', LINKED, { matchIds: ['tb-1'] }, false],
    ['a bout of two Fighters', SEED, { matchIds: ['m-a1'] }, false],
  ])('%s: uncheckedFighters %s', async (_label, seed, write, flag) => {
    expect((await judged(seed, write)).uncheckedFighters).toBe(flag);
  });
  it('throws when the roster read fails: never judged as checked', async () => {
    const teams = { data: null, error: { message: 'connection reset' } };
    await expect(judged({ ...SEED, teams }, { matchIds: ['tb-1'] })).rejects.toThrow();
  });
});
