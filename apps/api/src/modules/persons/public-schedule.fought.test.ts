import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { resolvePhaseBouts, resolvePoolBouts } from '../schedule/duty-windows';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { resolvePoolBlocks } from '../schedule/pool-block-ends';
import { PublicScheduleService } from './public-schedule.service';

/**
 * A member's page lists the team bouts she really fought (rulings 1182, 1189, 1194, 1198).
 *
 * The story: Lyon has Anna the whole day. Chloé fights two Lyon bouts, then David replaces her at
 * 12:00. Lyon's third bout is fought by David, the fourth is tomorrow. Paris has Marc until 12:00,
 * then Nina.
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
const PARIS = 'team-paris';
const NAMES: Record<string, string> = { [LYON]: 'Lyon Blades', [PARIS]: 'Paris Sabres' };
const team = (id: string) => ({ id, name: NAMES[id], color: null, logo_url: null });
const at = (time: string, day = 22) => `2027-05-${day}T${time}:00+00:00`;

type Row = Record<string, unknown> & { id: string };

/** A team bout of the Team Open, red against blue. */
const bout = (id: string, time: string, red: string, blue: string, over = {}): Row => ({
  id,
  match_number_label: id,
  status: 'scheduled',
  scheduled_at: at(time),
  started_at: null,
  ended_at: null,
  phase_id: 'phase-1',
  pool_id: null,
  lice_id: null,
  planned_duration_override_minutes: null,
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  end_reason: null,
  match_rules: { ruleset_config: {} },
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: red,
  blue_team_id: blue,
  red_team: team(red),
  blue_team: team(blue),
  pools: null,
  lices: null,
  bracket_slots: null,
  swiss_rounds: null,
  phases: {
    type: 'pool',
    config_json: null,
    tournaments: {
      id: 't-open',
      name: 'Team Open',
      scoring_config_json: null,
      status: 'published',
      weapon: null,
    },
  },
  ...over,
});
/** The bout ran at `time`; the winner is the red team unless it is said. */
const fought = (id: string, time: string, red: string, blue: string, winner = red, over = {}) =>
  bout(id, time, red, blue, {
    status: 'completed',
    started_at: at(time),
    ended_at: at(time),
    red_score: winner === red ? 5 : 1,
    blue_score: winner === red ? 1 : 5,
    winner_team_id: winner,
    ...over,
  });

const slot = (id: string, personId: string, teamId: string, from: string, to?: string): Row => ({
  id,
  person_id: personId,
  team_id: teamId,
  tournament_id: 't-open',
  position: 2,
  created_at: at(from),
  retired_at: to ? at(to) : null,
  teams: { name: NAMES[teamId] },
});
const SLOTS = [
  slot('s-anna', 'p-anna', LYON, '07:00'),
  slot('s-chloe', 'p-chloe', LYON, '07:00', '12:00'),
  slot('s-david', 'p-david', LYON, '12:00'),
  slot('s-marc', 'p-marc', PARIS, '07:00', '12:00'),
  slot('s-nina', 'p-nina', PARIS, '12:00'),
];
const lineup = (matchId: string, teamId: string, slotId: string, over = {}): Row => ({
  id: `l-${matchId}-${slotId}`,
  match_id: matchId,
  team_id: teamId,
  team_slot_id: slotId,
  voided: false,
  ...over,
});
const redHit = (matchId: string, slotId: string): Row => ({
  id: `x-${matchId}`,
  match_id: matchId,
  red_team_slot_id: slotId,
  red_position: 2,
  blue_team_slot_id: null,
  blue_position: null,
  voided: false,
});

interface Tables {
  bouts: Row[];
  lineups?: Row[];
  hits?: Row[];
  slots?: Row[];
  registrations?: Row[];
}

function dbWith(tables: Tables, over: Record<string, unknown> = {}) {
  return mockSupabase({
    persons: {
      rows: ['anna', 'chloe', 'david', 'marc', 'nina'].map((name) => ({
        id: `p-${name}`,
        global_person_id: null,
      })),
    },
    events: { rows: [{ id: 'e-1', timezone: 'Europe/Paris' }] },
    registrations: { rows: tables.registrations ?? [] },
    team_slots: { rows: tables.slots ?? SLOTS },
    matches: { rows: tables.bouts },
    match_lineups: { rows: tables.lineups ?? [] },
    exchanges: { rows: tables.hits ?? [] },
    ...over,
  } as never);
}
async function matchesOf(person: string, db: ReturnType<typeof dbWith>) {
  const privacy = { canSeeWorkshops: vi.fn(async () => false) };
  const service = new PublicScheduleService(db as never, privacy as never, {} as never);
  return (await service.getSchedule('e-1', `p-${person}`, null)).matches;
}
/** The bouts on each of these pages. */
async function pages(tables: Tables, ...persons: string[]) {
  const answers = [];
  for (const person of persons) {
    answers.push((await matchesOf(person, dbWith(tables))).map((m) => m.id));
  }
  return answers;
}

const DAY: Tables = {
  bouts: [
    fought('m-1', '09:00', LYON, PARIS),
    // No line-up: its one hit says who was on.
    fought('m-2', '10:00', PARIS, LYON, PARIS),
    fought('m-3', '14:00', LYON, PARIS),
    bout('m-4', '16:00', LYON, PARIS),
  ],
  lineups: [lineup('m-1', LYON, 's-chloe'), lineup('m-3', LYON, 's-david')],
  hits: [
    {
      ...redHit('m-2', 's-x'),
      red_team_slot_id: null,
      red_position: null,
      blue_team_slot_id: 's-chloe',
      blue_position: 2,
    },
  ],
};

describe("a member's page: the finished bouts she fought, and her team's next ones", () => {
  it('shows Chloé the two Lyon bouts she fought, not the third, and no next bout', async () => {
    expect(await pages(DAY, 'chloe')).toEqual([['m-1', 'm-2']]);
  });

  it('shows David his own bout and the next one, not the two Chloé fought', async () => {
    expect(await pages(DAY, 'david')).toEqual([['m-3', 'm-4']]);
  });

  it('shows Anna, on the roster all day and never on, the next bout alone (ruling 1189)', async () => {
    expect(await pages(DAY, 'anna')).toEqual([['m-4']]);
  });

  it.each(['scheduled', 'running', 'paused'])(
    "a %s bout is today's roster's, whoever its line-up names",
    async (status) => {
      const tables = {
        bouts: [bout('m-now', '13:00', LYON, PARIS, { status })],
        lineups: [lineup('m-now', LYON, 's-chloe')],
      };
      expect(await pages(tables, 'chloe', 'anna', 'david')).toEqual([[], ['m-now'], ['m-now']]);
    },
  );

  it('counts no voided line-up', async () => {
    const tables = {
      bouts: [fought('m-1', '09:00', LYON, PARIS)],
      lineups: [lineup('m-1', LYON, 's-anna'), lineup('m-1', LYON, 's-chloe', { voided: true })],
    };
    expect(await pages(tables, 'anna', 'chloe')).toEqual([['m-1'], []]);
  });

  it('shows a bout her side and result, named by the team she fought it for', async () => {
    const shown = (await matchesOf('chloe', dbWith(DAY))).map((m) => [
      m.id,
      m.teamName,
      m.isRed,
      m.opponentName,
      m.outcome,
      m.redScore,
      m.blueScore,
    ]);
    expect(shown).toEqual([
      ['m-1', 'Lyon Blades', true, 'Paris Sabres', 'win', 5, 1],
      ['m-2', 'Lyon Blades', false, 'Paris Sabres', 'loss', 5, 1],
    ]);
  });

  it('gives each bout its own side to a member who fought for Lyon, then for Paris', async () => {
    const db = dbWith({
      slots: [
        slot('s-lyon', 'p-chloe', LYON, '07:00', '12:00'),
        slot('s-paris', 'p-chloe', PARIS, '12:00'),
      ],
      bouts: [
        fought('m-lyon', '09:00', LYON, PARIS),
        fought('m-paris', '14:00', LYON, PARIS),
        bout('m-next', '16:00', LYON, PARIS),
      ],
      lineups: [lineup('m-lyon', LYON, 's-lyon'), lineup('m-paris', PARIS, 's-paris')],
    });
    const shown = (await matchesOf('chloe', db)).map((m) => [m.id, m.teamName, m.isRed, m.outcome]);
    expect(shown).toEqual([
      ['m-lyon', 'Lyon Blades', true, 'win'],
      ['m-paris', 'Paris Sabres', false, 'loss'],
      ['m-next', 'Paris Sabres', false, null],
    ]);
  });

  it('keeps her own bouts beside them, finished or not', async () => {
    const alone = (id: string, over = {}) =>
      bout(id, '11:00', LYON, PARIS, {
        red_team_id: null,
        blue_team_id: null,
        red_team: null,
        blue_team: null,
        red_registration_id: 'reg-chloe',
        ...over,
      });
    const tables = {
      ...DAY,
      bouts: [...DAY.bouts, alone('m-alone'), alone('m-alone-done', { status: 'completed' })],
      registrations: [{ id: 'reg-chloe', person_id: 'p-chloe', tournament_id: 't-x' }],
    };
    expect(await pages(tables, 'chloe')).toEqual([['m-1', 'm-2', 'm-alone', 'm-alone-done']]);
  });
});

describe("a member's page: a finished bout with no record (rulings 1194, 1198)", () => {
  it('is on the page of each member live at its time, not of one who joined after or left before', async () => {
    const tables = {
      bouts: [fought('m-am', '09:00', LYON, PARIS), fought('m-pm', '15:00', LYON, PARIS)],
    };
    expect(await pages(tables, 'anna', 'chloe', 'david', 'marc', 'nina')).toEqual([
      ['m-am', 'm-pm'],
      ['m-am'],
      ['m-pm'],
      ['m-am'],
      ['m-pm'],
    ]);
  });

  it('is judged per team: Lyon by its line-up, Paris by its roster at the time', async () => {
    const tables = {
      bouts: [fought('m-1', '09:00', LYON, PARIS)],
      lineups: [lineup('m-1', LYON, 's-chloe')],
    };
    expect(await pages(tables, 'chloe', 'anna', 'marc', 'nina')).toEqual([
      ['m-1'],
      [],
      ['m-1'],
      [],
    ]);
  });

  it('a result typed with no start: the roster when the bout was planned, not when it was typed', async () => {
    // Both results are typed at 18:00, after David replaced Chloé at 12:00.
    const tables = {
      bouts: [
        fought('m-am', '09:00', LYON, PARIS, LYON, { started_at: null, ended_at: at('18:00') }),
        fought('m-pm', '14:00', LYON, PARIS, LYON, { started_at: null, ended_at: at('18:00') }),
      ],
    };
    expect(await pages(tables, 'chloe', 'david')).toEqual([['m-am'], ['m-pm']]);
  });

  it('a forfeit with no start and no plan: the roster at its end', async () => {
    const tables = {
      bouts: [
        fought('m-am', '15:00', LYON, PARIS, LYON, {
          started_at: null,
          scheduled_at: null,
          ended_at: at('09:00'),
        }),
      ],
    };
    expect(await pages(tables, 'chloe', 'david')).toEqual([['m-am'], []]);
  });

  it('a bout of a restored archive, with no time at all: the roster now', async () => {
    const tables = {
      bouts: [
        fought('m-1', '09:00', LYON, PARIS, LYON, {
          started_at: null,
          scheduled_at: null,
          ended_at: null,
        }),
      ],
    };
    expect(await pages(tables, 'chloe', 'david', 'anna')).toEqual([[], ['m-1'], ['m-1']]);
  });
});

describe("a member's page: the reads", () => {
  it('reads her bouts in one read: by her Registrations, her live teams and the ids she fought', async () => {
    const db = dbWith({
      ...DAY,
      registrations: [{ id: 'reg-david', person_id: 'p-david', tournament_id: 't-x' }],
    });
    await matchesOf('david', db);
    // After the paged read of the finished bouts of her teams (`boutsFoughtBy`).
    const selects = selectsFor(db.from, 'matches');
    expect(selects.slice(0, -1)).toEqual(
      Array(2).fill('id, red_team_id, blue_team_id, started_at, scheduled_at, ended_at'),
    );
    expect(selects.at(-1)).toContain('winner_team_id');
    expect(filtersFor(db.from, 'matches', 'or').at(-1)).toEqual([
      'red_registration_id.in.(reg-david),blue_registration_id.in.(reg-david),' +
        `red_team_id.in.(${LYON}),blue_team_id.in.(${LYON}),id.in.(m-3)`,
    ]);
  });

  it('asks by id alone for a member who left, with no Registration', async () => {
    const db = dbWith(DAY);
    await matchesOf('chloe', db);
    expect(filtersFor(db.from, 'matches', 'or').at(-1)).toEqual(['id.in.(m-1,m-2)']);
  });

  it('asks no bout for a member who left and fought none', async () => {
    const db = dbWith({ bouts: [fought('m-3', '14:00', LYON, PARIS)] });
    expect(await matchesOf('chloe', db)).toEqual([]);
    expect(selectsFor(db.from, 'matches').some((s) => s.includes('winner_team_id'))).toBe(false);
  });

  // Ruling 1138: read as empty, her day would show free.
  it.each(['match_lineups', 'exchanges'])('throws when the read of %s fails', async (table) => {
    const db = dbWith(DAY, { [table]: { data: null, error: { message: 'boom' } } });
    await expect(matchesOf('chloe', db)).rejects.toThrow(
      'The team seats and bouts of person p-chloe could not be read: boom',
    );
  });
});
