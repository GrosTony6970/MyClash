import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { resolvePhaseBouts, resolvePoolBouts } from '../schedule/duty-windows';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { resolvePoolBlocks } from '../schedule/pool-block-ends';
import { PublicScheduleService } from './public-schedule.service';

/**
 * A member's own schedule shows her team's Matches (slice 1c-2b, calls 9 and 10).
 *
 * The story: Lyon Blades has Anna on Slot 1 and Chloé as a Reserve. Lyon beats Paris Sabres at
 * 09:00 and loses to them at 11:00. Anna also fights Jeanne alone in the Longsword Open at 10:00.
 * In the draft Tournament "Team Trial", Anna sits in "Lyon B": its bout is hidden. Paris meets Rome
 * at 08:00: not Lyon's bout. Chloé has no Registration at all. A Reserve fights the whole team
 * Match (ruling 1106), so Chloé sees Lyon's bouts as Anna does.
 */
vi.mock('../schedule/duty-windows', () => ({
  resolveDutyWindows: vi.fn(),
  resolvePoolBouts: vi.fn(),
  resolvePhaseBouts: vi.fn(),
}));
vi.mock('../schedule/match-lengths', () => ({ resolveMatchLengths: vi.fn() }));
vi.mock('../schedule/next-bout-end', () => ({ resolveNextBoutEnds: vi.fn() }));
vi.mock('../schedule/pool-block-ends', () => ({ resolvePoolBlocks: vi.fn() }));

beforeEach(() => {
  vi.mocked(resolvePoolBouts).mockResolvedValue([]);
  vi.mocked(resolvePhaseBouts).mockResolvedValue([]);
  vi.mocked(resolvePoolBlocks).mockResolvedValue(new Map());
  vi.mocked(resolveMatchLengths).mockImplementation(
    async (_db, _eventId, inputs) => new Map(inputs.map((input) => [input.id, 5])),
  );
});
afterEach(() => vi.clearAllMocks());

const LYON = 'team-lyon';
const LYON_B = 'team-lyon-b';
const PARIS = 'team-paris';
const ROME = 'team-rome';

const team = (id: string, name: string) => ({ id, name, color: null, logo_url: null });
const TEAMS: Record<string, ReturnType<typeof team>> = {
  [LYON]: team(LYON, 'Lyon Blades'),
  [LYON_B]: team(LYON_B, 'Lyon B'),
  [PARIS]: team(PARIS, 'Paris Sabres'),
  [ROME]: team(ROME, 'Rome'),
};
const phase = (name: string, status: string) => ({
  type: 'pool',
  config_json: null,
  tournaments: { id: `t-${name}`, name, scoring_config_json: null, status, weapon: null },
});

/** A bout as the read returns it: each side a Registration or a team, never both. */
function bout(
  id: string,
  at: string,
  sides: { red: [string | null, string | null]; blue: [string | null, string | null] },
  extra: Record<string, unknown> = {},
) {
  const [redReg, redTeam] = sides.red;
  const [blueReg, blueTeam] = sides.blue;
  return {
    id,
    match_number_label: id,
    status: 'scheduled',
    scheduled_at: at,
    phase_id: `phase-${id}`,
    pool_id: null,
    lice_id: null,
    planned_duration_override_minutes: null,
    red_score: 0,
    blue_score: 0,
    winner_registration_id: null,
    winner_team_id: null,
    end_reason: null,
    match_rules: { ruleset_config: {} },
    red_registration_id: redReg,
    blue_registration_id: blueReg,
    red_team_id: redTeam,
    blue_team_id: blueTeam,
    red_team: redTeam ? TEAMS[redTeam] : null,
    blue_team: blueTeam ? TEAMS[blueTeam] : null,
    pools: null,
    lices: null,
    bracket_slots: null,
    swiss_rounds: null,
    phases: phase('Team Open', 'published'),
    ...extra,
  };
}

const done = (red: number, blue: number, winnerTeam: string | null) => ({
  status: 'completed',
  red_score: red,
  blue_score: blue,
  winner_team_id: winnerTeam,
});

const BOUTS = [
  // Listed out of order on purpose: the read orders them.
  bout(
    'm-lost',
    '2027-05-22T11:00:00Z',
    { red: [null, PARIS], blue: [null, LYON] },
    done(6, 2, PARIS),
  ),
  bout(
    'm-won',
    '2027-05-22T09:00:00Z',
    { red: [null, LYON], blue: [null, PARIS] },
    done(5, 3, LYON),
  ),
  bout(
    'm-alone',
    '2027-05-22T10:00:00Z',
    { red: ['reg-jeanne', null], blue: ['reg-anna', null] },
    { phases: phase('Longsword Open', 'published') },
  ),
  bout(
    'm-trial',
    '2027-05-22T12:00:00Z',
    { red: [null, LYON_B], blue: [null, ROME] },
    { phases: phase('Team Trial', 'draft') },
  ),
  bout('m-other', '2027-05-22T08:00:00Z', { red: [null, PARIS], blue: [null, ROME] }),
];

const seat = (id: string, personId: string, teamId: string, position: number | null) => ({
  id,
  person_id: personId,
  team_id: teamId,
  tournament_id: `t-of-${teamId}`,
  position,
  retired_at: null,
  teams: { name: TEAMS[teamId]!.name },
});

function serviceFor(matches: unknown[] = BOUTS) {
  const db = mockSupabase({
    persons: {
      rows: ['p-anna', 'p-chloe', 'p-nobody'].map((id) => ({ id, global_person_id: null })),
    },
    events: { rows: [{ id: 'e-1', timezone: 'Europe/Paris' }] },
    registrations: {
      rows: [
        {
          id: 'reg-anna',
          person_id: 'p-anna',
          tournament_id: 't-Longsword Open',
          persons: { given_name: 'Anna', family_name: 'Martin', global_persons: null },
        },
        {
          id: 'reg-jeanne',
          person_id: 'p-jeanne',
          tournament_id: 't-Longsword Open',
          persons: { given_name: 'Jeanne', family_name: 'Roux', global_persons: null },
        },
      ],
    },
    team_slots: {
      rows: [
        seat('s-1', 'p-anna', LYON, 1),
        seat('s-2', 'p-chloe', LYON, null),
        seat('s-3', 'p-anna', LYON_B, 2),
      ],
    },
    matches: { rows: matches as never[] },
    // No record of who fought, and no time on a bout: the roster now (ruling 1194, "boutsFoughtBy").
    match_lineups: { rows: [] },
    exchanges: { rows: [] },
  });
  const privacy = { canSeeWorkshops: vi.fn(async () => false) };
  return {
    db,
    // `SupabaseService` holds the client as `service`, as the double does.
    service: new PublicScheduleService(db as never, privacy as never, {} as never),
  };
}

const shown = (m: {
  id: string;
  isRed: boolean;
  opponentName: string | null;
  teamName: string | null;
  outcome: string | null;
  redScore: number;
  blueScore: number;
}) => [m.id, m.teamName, m.isRed, m.opponentName, m.outcome, m.redScore, m.blueScore];

const LYON_BOUTS = [
  ['m-won', 'Lyon Blades', true, 'Paris Sabres', 'win', 5, 3],
  ['m-lost', 'Lyon Blades', false, 'Paris Sabres', 'loss', 6, 2],
];

describe("PublicScheduleService.getSchedule — a member's team Matches", () => {
  it("shows Anna's own bout and Lyon's, by time, each named by side, the draft one hidden", async () => {
    const { db, service } = serviceFor();
    const schedule = await service.getSchedule('e-1', 'p-anna', null);

    expect(schedule.matches.map(shown)).toEqual([
      LYON_BOUTS[0],
      ['m-alone', null, false, 'Jeanne Roux', null, 0, 0],
      LYON_BOUTS[1],
    ]);
    // One read, ordered by the database: by her Registration, by her teams, and by the bouts she
    // fought; after the paged read of her teams' finished bouts.
    expect(filtersFor(db.from, 'matches', 'or').at(-1)).toEqual([
      'red_registration_id.in.(reg-anna),blue_registration_id.in.(reg-anna),' +
        `red_team_id.in.(${LYON},${LYON_B}),blue_team_id.in.(${LYON},${LYON_B}),` +
        'id.in.(m-won,m-lost)',
    ]);
    expect(filtersFor(db.from, 'matches', 'order').slice(-1)).toEqual([
      ['scheduled_at', { ascending: true }],
    ]);
    const hers = selectsFor(db.from, 'matches').slice(-1);
    expect(hers.map((s) => s.replace(/\s+/g, ' ').trim())).toEqual([
      'id, match_number_label, status, scheduled_at, phase_id, pool_id, lice_id, planned_duration_override_minutes, ' +
        'red_score, blue_score, winner_registration_id, winner_team_id, end_reason, ' +
        'red_round_wins, blue_round_wins, current_round, match_rules(ruleset_config), ' +
        'red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
        'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
        'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url), ' +
        'pools ( name, tier, sort_order ), lices ( name ), bracket_slots ( round ), swiss_rounds ( round_number ), ' +
        'phases ( type, round, config_json, tournaments ( id, name, slug, scoring_config_json, status, weapon ) )',
    ]);
    // Her rows, in one read: the retired ones for who fought, the live ones her seats.
    expect(filtersFor(db.from, 'team_slots', 'in')[0]).toEqual(['person_id', ['p-anna']]);
    expect(filtersFor(db.from, 'team_slots', 'is')).toEqual([]);
    expect(new Set(selectsFor(db.from, 'team_slots')).size).toBe(1);
  });

  it('shows Chloé, a Reserve with no Registration, the same Lyon bouts as Anna', async () => {
    const { db, service } = serviceFor();
    const schedule = await service.getSchedule('e-1', 'p-chloe', null);

    expect(schedule.matches.map(shown)).toEqual(LYON_BOUTS);
    // No Registration: no clause by Registration, never an empty list.
    expect(filtersFor(db.from, 'matches', 'or').at(-1)).toEqual([
      `red_team_id.in.(${LYON}),blue_team_id.in.(${LYON}),id.in.(m-won,m-lost)`,
    ]);
  });

  it('reads no bout for a person with no Registration and no seat', async () => {
    const { db, service } = serviceFor();
    const schedule = await service.getSchedule('e-1', 'p-nobody', null);
    expect(schedule.matches).toEqual([]);
    expect(selectsFor(db.from, 'matches')).toEqual([]);
  });

  // Two empty sides are not one side: a bout with no red side and no winner is a draw for Lyon.
  it('never counts an empty side as the winner', async () => {
    const { service } = serviceFor([
      bout(
        'm-bye',
        '2027-05-22T13:00:00Z',
        { red: [null, null], blue: [null, LYON] },
        done(0, 0, null),
      ),
    ]);
    const schedule = await service.getSchedule('e-1', 'p-chloe', null);
    expect(schedule.matches.map(shown)).toEqual([
      ['m-bye', 'Lyon Blades', false, null, 'draw', 0, 0],
    ]);
  });

  // Rulings 1131/1139: a member's outcome is her team's. The bracket runs 09:00 to 18:00; Lyon
  // loses its semi-final at 11:00 with nothing left to fight, so Chloé is free from 11:05.
  it("ends a member's bracket where her team is out", async () => {
    const bracket = { ...phase('Team Open', 'published'), type: 'single_elim' };
    const inBracket = { phase_id: 'phase-b', phases: bracket };
    const span = (id: string, start: string, end: string) => ({
      id,
      poolId: null,
      phaseId: 'phase-b',
      status: 'scheduled',
      startMs: Date.parse(start),
      endMs: Date.parse(end),
      teams: { red: null, blue: null, winner: null, endReason: null },
    });
    vi.mocked(resolvePhaseBouts).mockResolvedValue([
      span('first', '2027-05-22T09:00:00Z', '2027-05-22T09:05:00Z'),
      span('final', '2027-05-22T17:55:00Z', '2027-05-22T18:00:00Z'),
    ]);
    const { service } = serviceFor([
      bout(
        'm-won',
        '2027-05-22T09:00:00Z',
        { red: [null, LYON], blue: [null, PARIS] },
        {
          ...done(5, 3, LYON),
          ...inBracket,
        },
      ),
      bout(
        'm-lost',
        '2027-05-22T11:00:00Z',
        { red: [null, PARIS], blue: [null, LYON] },
        {
          ...done(6, 2, PARIS),
          ...inBracket,
        },
      ),
    ]);

    const schedule = await service.getSchedule('e-1', 'p-chloe', null);

    expect(schedule.phaseSpans).toEqual([
      {
        phaseId: 'phase-b',
        kind: 'bracket',
        tournamentName: 'Team Open',
        startsAt: '2027-05-22T09:00:00.000Z',
        endsAt: '2027-05-22T11:05:00.000Z',
      },
    ]);
  });
});
