import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { resolvePhaseBouts, resolvePoolBouts } from '../schedule/duty-windows';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { resolvePoolBlocks } from '../schedule/pool-block-ends';
import { PublicScheduleService } from './public-schedule.service';

/**
 * A person's schedule sends each bout's board fields (slice 6, B10d; call 37): the round wins (a
 * duel bout's duels won) and whether the bout's own copy runs a series of duels, so her pages
 * print `boardOf`. Anna fights for Lyon Blades, on the blue side: Lyon beat Paris Fers 2 duels to
 * 1, its last duel lost 3–5 (red 5, blue 3 on the row). Her own best-of-3 against Jeanne has
 * round wins too, and no duels (the anti-goal).
 */
vi.mock('../schedule/duty-windows', () => ({
  resolveDutyWindows: vi.fn(),
  resolvePoolBouts: vi.fn(),
  resolvePhaseBouts: vi.fn(),
}));
vi.mock('../schedule/match-lengths', () => ({ resolveMatchLengths: vi.fn() }));
vi.mock('../schedule/next-bout-end', () => ({ resolveNextBoutEnds: vi.fn() }));
vi.mock('../schedule/pool-block-ends', () => ({ resolvePoolBlocks: vi.fn() }));

let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf('ListBoard');
  vi.mocked(resolvePoolBouts).mockResolvedValue([]);
  vi.mocked(resolvePhaseBouts).mockResolvedValue([]);
  vi.mocked(resolvePoolBlocks).mockResolvedValue(new Map());
  vi.mocked(resolveMatchLengths).mockImplementation(
    async (_db, _eventId, inputs) => new Map(inputs.map((input) => [input.id, 5])),
  );
});
afterEach(() => vi.clearAllMocks());

const DUELS = {
  matchFormat: {
    teamDuels: {
      pool: { count: 3, fightAll: true },
      bracket: { count: 3, fightAll: false },
      finals: { count: 3, fightAll: false },
    },
  },
};
const BEST_OF_3 = { matchFormat: { bestOf: { pool: 3, bracket: 3, finals: 3 } } };

const LYON = { id: 'team-lyon', name: 'Lyon Blades', color: null, logo_url: null };
const PARIS = { id: 'team-paris', name: 'Paris Fers', color: null, logo_url: null };

const bout = (id: string, at: string, over: Record<string, unknown>) => ({
  id,
  match_number_label: 'L1-P1-M01',
  status: 'completed',
  scheduled_at: at,
  phase_id: 'phase-1',
  pool_id: null,
  lice_id: null,
  planned_duration_override_minutes: null,
  red_score: 5,
  blue_score: 3,
  winner_registration_id: null,
  winner_team_id: null,
  end_reason: null,
  red_round_wins: 1,
  blue_round_wins: 2,
  current_round: 3,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  red_team: null,
  blue_team: null,
  pools: null,
  lices: null,
  bracket_slots: null,
  swiss_rounds: null,
  phases: {
    type: 'pool',
    config_json: null,
    tournaments: { id: 't-1', name: 'Open', scoring_config_json: null, status: 'published' },
  },
  ...over,
});

const BOUTS = [
  bout('m-team', '2027-05-22T09:00:00Z', {
    red_team_id: PARIS.id,
    blue_team_id: LYON.id,
    red_team: PARIS,
    blue_team: LYON,
    winner_team_id: LYON.id,
    match_rules: { ruleset_config: DUELS },
  }),
  bout('m-alone', '2027-05-22T10:00:00Z', {
    red_registration_id: 'reg-jeanne',
    blue_registration_id: 'reg-anna',
    winner_registration_id: 'reg-jeanne',
    match_rules: { ruleset_config: BEST_OF_3 },
  }),
];

function serviceFor() {
  const db = mockSupabase({
    persons: { rows: [{ id: 'p-anna', global_person_id: null }] },
    events: { rows: [{ id: 'e-1', timezone: 'Europe/Paris' }] },
    registrations: {
      rows: [
        { id: 'reg-anna', person_id: 'p-anna', tournament_id: 't-1', persons: null },
        {
          id: 'reg-jeanne',
          person_id: 'p-jeanne',
          tournament_id: 't-1',
          persons: { given_name: 'Jeanne', family_name: 'Roux', global_persons: null },
        },
      ],
    },
    team_slots: {
      rows: [
        {
          id: 's-1',
          person_id: 'p-anna',
          team_id: LYON.id,
          tournament_id: 't-1',
          position: 1,
          retired_at: null,
          teams: { name: LYON.name },
        },
      ],
    },
    matches: { rows: BOUTS as never[] },
    match_lineups: { rows: [] },
    exchanges: { rows: [] },
  });
  const privacy = { canSeeWorkshops: vi.fn(async () => false) };
  return { db, service: new PublicScheduleService(db as never, privacy as never, {} as never) };
}

describe("a person's schedule: each bout's board", () => {
  it('reads the round wins, the current duel and the bout’s own copy', async () => {
    const { db, service } = serviceFor();
    await service.getSchedule('e-1', 'p-anna', null);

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
  });

  it('a duel bout of her team: its duels won and the flag; its scores untouched', async () => {
    const { service } = serviceFor();
    const { matches } = await service.getSchedule('e-1', 'p-anna', null);

    expect(matches.find((m) => m.id === 'm-team')).toMatchObject({
      teamName: 'Lyon Blades',
      isRed: false,
      outcome: 'win',
      redScore: 5,
      blueScore: 3,
      redRoundWins: 1,
      blueRoundWins: 2,
      duels: true,
      currentRound: 3,
      duelCount: 3,
    });
    expect(warnings()).toEqual([]);
  });

  it('her own best-of-3 is no duel bout, though it has round wins (the anti-goal)', async () => {
    const { service } = serviceFor();
    const { matches } = await service.getSchedule('e-1', 'p-anna', null);

    expect(matches.find((m) => m.id === 'm-alone')).toMatchObject({
      teamName: null,
      redScore: 5,
      blueScore: 3,
      redRoundWins: 1,
      blueRoundWins: 2,
      duels: false,
      duelCount: null,
    });
  });
});
