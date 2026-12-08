/**
 * The public Pool list and the public bracket send each bout's board fields (slice 6 plan, B10b;
 * calls 36, 37, 44; correction 17): the round wins (a duel bout's duels won), the duel flag of the
 * bout's own copy, the current duel and the phase's count. The score fields stay the row's: a
 * screen prints `boardOf`. Lyon Blades lead Nantes Edge 2 duels to 1; the board holds the open
 * duel's points, 3–2. An individual best-of-3 has round wins too, and no duels (the anti-goal).
 *
 * These run the real EventsService over seeded tables, through the controller.
 */
import 'reflect-metadata';
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

const EVENT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const LYON = { id: 'team-lyon', name: 'Lyon Blades', color: 'teal', logo_url: null };
const NANTES = { id: 'team-nantes', name: 'Nantes Edge', color: 'amber', logo_url: null };

/** Duels per phase: the Pools fight 4, the bracket 4, the finals 3. */
const DUELS = {
  matchFormat: {
    teamDuels: {
      pool: { count: 4, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    },
  },
};
const BEST_OF_3 = { matchFormat: { bestOf: { pool: 3, bracket: 3, finals: 3 } } };

const bout = (id: string, over: Record<string, unknown>) => ({
  id,
  status: 'running',
  scheduled_at: null,
  match_number_label: 'L1-P1-M01',
  red_score: 3,
  blue_score: 2,
  red_round_wins: 2,
  blue_round_wins: 1,
  current_round: 4,
  winner_registration_id: null,
  winner_team_id: null,
  lice_id: null,
  lices: null,
  red: null,
  blue: null,
  red_team: LYON,
  blue_team: NANTES,
  ...over,
});

const tournament = (slug: string) => ({
  id: `id-${slug}`,
  event_id: EVENT,
  slug,
  name: slug,
  entrant_kind: 'team',
  status: 'running',
  weapon: 'longsword',
  ruleset_code: 'TF_v1',
  ruleset_version: '1',
  logo_url: null,
  color: null,
  scoring_config_json: null,
});

let db: ReturnType<typeof mockSupabase>;
let controller: EventsController;
let warnings: () => string[];

const bracketSlot = (name: string, n: number) => ({
  id: `slot-${name}`,
  phase_id: 'phase-bracket',
  round: 1,
  position: n + 1,
  source_a_ref: null,
  source_b_ref: null,
  registration_a_id: null,
  registration_b_id: null,
  team_a: LYON,
  team_b: NANTES,
});

const DEFAULT_SLOTS = ['final', 'semi', 'empty'].map(bracketSlot);

const DEFAULT_BOUTS = [
  bout('duel-bout', {
    pool_id: 'pool-a',
    match_rules: { ruleset_config: DUELS },
    phases: { type: 'pool' },
  }),
  bout('best-of-bout', {
    pool_id: 'pool-a',
    match_number_label: 'L1-P1-M02',
    match_rules: { ruleset_config: BEST_OF_3 },
    phases: { type: 'pool' },
  }),
  bout('copyless-bout', {
    pool_id: 'pool-a',
    match_number_label: 'L1-P1-M03',
    match_rules: null,
    phases: { type: 'pool' },
  }),
  bout('final', {
    bracket_slot_id: 'slot-final',
    match_number_label: 'Final',
    current_round: 2,
    match_rules: { ruleset_config: DUELS },
    phases: { type: 'single_elim' },
  }),
  bout('semi', {
    bracket_slot_id: 'slot-semi',
    match_number_label: '1',
    match_rules: { ruleset_config: DUELS },
    phases: { type: 'single_elim' },
  }),
];

function build(
  slotRows: object[] = DEFAULT_SLOTS,
  boutRows: object[] = DEFAULT_BOUTS,
  registrationRows: object[] = [],
) {
  db = mockSupabase({
    events: {
      rows: [
        {
          id: EVENT,
          slug: 'open',
          status: 'published',
          organization_id: 'org-a',
          event_kind: 'standard',
          timezone: 'Europe/Paris',
        },
      ],
    },
    tournaments: { rows: [tournament('pools'), tournament('bracket')] },
    custom_rulesets: { rows: [] },
    tournament_ruleset_repins: { rows: [] },
    registrations: { rows: registrationRows as never[] },
    referee_assignments: { rows: [] },
    phases: {
      rows: [
        { id: 'phase-pools', tournament_id: 'id-pools', type: 'pool', config_json: {} },
        { id: 'phase-bracket', tournament_id: 'id-bracket', type: 'single_elim', config_json: {} },
      ],
    },
    pools: {
      rows: [{ id: 'pool-a', phase_id: 'phase-pools', name: 'Pool A', sort_order: 0 }],
    },
    bracket_slots: { rows: slotRows as never[] },
    matches: { rows: boutRows as never[] },
  });
  const orgs = new OrganizationsService(db as never);
  const events = new EventsService(db as never, orgs, {} as never, { has: () => false } as never);
  controller = new EventsController(
    events,
    db as never,
    {} as never,
    {} as never,
    orgs,
    {} as never,
  );
}

beforeEach(() => {
  warnings = warningsOf('ListBoard');
  build();
});

const ANON = {
  headers: {},
  cookies: {},
  identity: { kind: 'anonymous' },
  staffSession: null,
} as never;

const poolBouts = async () =>
  (await controller.getPublicTournamentPoolsWithMatches('open', 'pools', ANON)).pools[0]!.matches;
const slots = async () =>
  (await controller.getPublicTournamentStandings('open', 'bracket', ANON)).bracketSlots;

describe('the public Pool list', () => {
  it('reads the round wins, the current duel, the copy and the phase', async () => {
    await poolBouts();

    expect(selectsFor(db.from, 'matches')).toEqual([
      'id, status, scheduled_at, match_number_label, red_score, blue_score, winner_registration_id, winner_team_id, pool_id, lice_id, ' +
        'red_round_wins, blue_round_wins, current_round, match_rules(ruleset_config), phases(type), ' +
        'red:registrations!matches_red_registration_id_fkey(id, persons(given_name, family_name, clubs(name, abbreviation))), ' +
        'blue:registrations!matches_blue_registration_id_fkey(id, persons(given_name, family_name, clubs(name, abbreviation))), ' +
        'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
        'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url), ' +
        'lices(id, name, color_hex)',
    ]);
  });

  it('a duel bout: its duels won, the flag, the duel and the Pool’s count; its scores untouched', async () => {
    const [duel] = await poolBouts();

    expect(duel).toMatchObject({
      matchId: 'duel-bout',
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
      currentRound: 4,
      duelCount: 4,
    });
  });

  it('an individual best-of-3 is no duel bout, though it has round wins (the anti-goal)', async () => {
    const [, bestOf] = await poolBouts();

    expect(bestOf).toMatchObject({
      matchId: 'best-of-bout',
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: false,
      duelCount: null,
    });
  });

  it('sends no copy of the bout’s rules: the page maps field by field', async () => {
    expect(JSON.stringify(await poolBouts())).not.toMatch(/match_rules|ruleset_config|teamDuels/);
    expect(JSON.stringify(await slots())).not.toMatch(/match_rules|ruleset_config|teamDuels/);
  });

  it('a bout with no copy (a fault): no duels, and one line naming it', async () => {
    const [, , copyless] = await poolBouts();

    expect(copyless).toMatchObject({ matchId: 'copyless-bout', duels: false, duelCount: null });
    expect(warnings()).toEqual([
      'Bout copyless-bout holds no copy of its rules: listed with no duels',
    ]);
  });
});

describe('the public bracket', () => {
  const BRACKET_BOUTS =
    'id, bracket_slot_id, status, red_score, blue_score, winner_registration_id, winner_team_id, match_number_label, lice_id, lices(name), ' +
    'red_round_wins, blue_round_wins, current_round, match_rules(ruleset_config), phases(type)';

  it('reads the round wins, the current duel, the copy and the phase', async () => {
    await slots();

    expect(selectsFor(db.from, 'matches')).toContain(BRACKET_BOUTS);
  });

  it('a Final counts the finals’ duels (3), a bracket bout the bracket’s (4); the scores untouched', async () => {
    const [final, semi] = await slots();

    expect(final).toMatchObject({
      matchId: 'final',
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
      currentRound: 2,
      duelCount: 3,
    });
    expect(semi).toMatchObject({ matchId: 'semi', duels: true, duelCount: 4 });
  });

  it('reads the bouts of 201 slots in two pieces of slot ids, page after page by id', async () => {
    const names = Array.from({ length: 201 }, (_, n) => String(n + 1).padStart(3, '0'));
    build(
      names.map(bracketSlot),
      names.map((name) =>
        bout(`m-${name}`, {
          bracket_slot_id: `slot-${name}`,
          match_number_label: name,
          match_rules: { ruleset_config: DUELS },
          phases: { type: 'single_elim' },
        }),
      ),
    );

    const all = await slots();

    expect(all.filter((slot) => slot.matchId !== null)).toHaveLength(201);
    const pieces = filtersFor(db.from, 'matches', 'in')
      .filter(([column]) => column === 'bracket_slot_id')
      .map(([, piece]) => (piece as []).length);
    expect(pieces).toEqual([200, 200, 1, 1]);
    expect(filtersFor(db.from, 'matches', 'order')).toEqual(Array(4).fill(['id']));
    expect(filtersFor(db.from, 'matches', 'gt')).toEqual([
      ['id', 'm-200'],
      ['id', 'm-201'],
    ]);
    expect(filtersFor(db.from, 'matches', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  it('a failed read of the bouts is a fault, never a bracket of unfought slots', async () => {
    const asked = failCall(db.from, { table: 'matches', verb: 'select', columns: BRACKET_BOUTS });

    await expect(slots()).rejects.toEqual(new OwnWordsError(lostOf('the read of matches')));
    expect(asked()).toBe(true);
  });

  // An individual bracket names its Fighters by a read of their Registrations: in pieces of ids,
  // page after page, a refusal a fault. Read as none, every Fighter went unnamed.
  const REGISTRATIONS = 'id, persons(given_name, family_name, clubs(name, abbreviation))';
  const fighterSlot = (name: string, n: number) => ({
    ...bracketSlot(name, n),
    registration_a_id: `r-${name}`,
    team_a: null,
    team_b: null,
  });
  const fighter = (name: string) => ({
    id: `r-${name}`,
    persons: { given_name: 'Ben', family_name: name, clubs: null },
  });

  it('names the Fighters of 201 slots from two pieces of Registration ids, page after page', async () => {
    const names = Array.from({ length: 201 }, (_, n) => String(n + 1).padStart(3, '0'));
    build(names.map(fighterSlot), [], names.map(fighter));

    const all = await slots();

    expect(all.map((slot) => slot.redFighterName)).toEqual(names.map((name) => `Ben ${name}`));
    // The bracket's own read of Registrations by id (the standings count them by status).
    const pieces = filtersFor(db.from, 'registrations', 'in')
      .filter(([column]) => column === 'id')
      .map(([column, piece]) => [column, (piece as []).length]);
    expect(pieces).toEqual([
      ['id', 200],
      ['id', 200],
      ['id', 1],
      ['id', 1],
    ]);
    // After the standings' two counts (`id`).
    expect(selectsFor(db.from, 'registrations')).toEqual([
      'id',
      'id',
      ...Array(4).fill(REGISTRATIONS),
    ]);
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([
      ['id', 'r-200'],
      ['id', 'r-201'],
    ]);
    expect(filtersFor(db.from, 'registrations', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  it('a failed read of its Fighters is a fault, never a bracket of nameless Fighters', async () => {
    build([fighterSlot('001', 0)], []);
    const asked = failCall(db.from, {
      table: 'registrations',
      verb: 'select',
      columns: REGISTRATIONS,
    });

    await expect(slots()).rejects.toEqual(new OwnWordsError(lostOf('the read of registrations')));
    expect(asked()).toBe(true);
  });

  it('a slot with no bout yet: no duels, no round wins', async () => {
    const [, , empty] = await slots();

    expect(empty).toMatchObject({
      matchId: null,
      redScore: null,
      redRoundWins: 0,
      blueRoundWins: 0,
      duels: false,
      currentRound: 1,
      duelCount: null,
    });
  });
});
