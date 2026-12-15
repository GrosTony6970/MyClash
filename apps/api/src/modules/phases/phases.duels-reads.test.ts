import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * The organiser's lists send each bout's board fields (slice 6 plan, B10b; calls 36, 37, 43, 44;
 * corrections 17, 23): the admin bracket, the admin Pool tab (and the piste tablet's Pool list,
 * the same read) and its 30-second poll. Lyon Blades lead Paris Fers 2 duels to 1; the board
 * holds the open duel's points, 5–3. An individual best-of-3 has round wins too, and no duels.
 */

const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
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

function makeService(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(...withStampedRules(seed));
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  const hemaRatings = { resolveWeightedRatings: vi.fn(() => Promise.resolve(new Map())) };
  const service = new PhasesService(supabase as never, placement as never, hemaRatings as never);
  return { service, supabase };
}

let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf('ListBoard');
});

/** One bout of Pool 1 as the view answers it, with B10a's two columns. */
const viewBout = (id: string, label: string) => ({
  match_id: id,
  pool_id: 'pool-1',
  tournament_id: 'tournament-1',
  phase_id: 'phase-1',
  phase_type: 'pool',
  lice_id: null,
  lice_name: null,
  lice_number: null,
  red_registration_id: null,
  blue_registration_id: null,
  red_name: 'Lyon Blades',
  blue_name: 'Paris Fers',
  red_club: null,
  blue_club: null,
  red_score: 5,
  blue_score: 3,
  winner_registration_id: null,
  status: 'running',
  match_number_label: label,
  scheduled_at: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  winner_team_id: null,
  red_team_color: null,
  blue_team_color: null,
  red_round_wins: 2,
  blue_round_wins: 1,
});

const VIEW_SELECT =
  'match_id, pool_id, lice_id, lice_name, lice_number, red_registration_id, blue_registration_id, red_name, blue_name, red_club, blue_club, red_score, blue_score, winner_registration_id, status, match_number_label, scheduled_at, red_team_id, blue_team_id, winner_team_id, red_team_color, blue_team_color, red_round_wins, blue_round_wins';

function poolTab(viewRows: Record<string, unknown>[], copies: Record<string, unknown>[]) {
  return makeService({
    phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1', type: 'pool' }] },
    tournaments: { rows: [{ id: 'tournament-1', event_id: 'event-1', weapon: null, ...TF }] },
    pools: { rows: [{ id: 'pool-1', name: 'Pool 1', sort_order: 0, phase_id: 'phase-1' }] },
    referee_assignments: { rows: [] },
    vw_tournament_query_matches: { rows: viewRows },
    matches: { rows: copies },
  });
}

describe('listPoolsWithMatches: the admin Pool tab and the piste tablet’s Pool list', () => {
  it('sends the view’s round wins, snake, and each bout’s flag from its own copy', async () => {
    const { service, supabase } = poolTab(
      [viewBout('m-duel', 'L1-P1-M01'), viewBout('m-best', 'L1-P1-M02')],
      [
        { id: 'm-duel', match_rules: { ruleset_config: DUELS } },
        { id: 'm-best', match_rules: { ruleset_config: BEST_OF_3 } },
      ],
    );

    const [pool] = await service.listPoolsWithMatches('tournament-1');

    expect(pool?.matches).toMatchObject([
      {
        id: 'm-duel',
        red_score: 5,
        blue_score: 3,
        red_round_wins: 2,
        blue_round_wins: 1,
        duels: true,
      },
      // The anti-goal: a best-of has round wins, and prints its scores.
      {
        id: 'm-best',
        red_score: 5,
        blue_score: 3,
        red_round_wins: 2,
        blue_round_wins: 1,
        duels: false,
      },
    ]);
    expect(selectsFor(supabase.from, 'vw_tournament_query_matches')).toEqual([VIEW_SELECT]);
    // The copies are read from `matches` by the bouts' ids, never through the view.
    expect(selectsFor(supabase.from, 'matches')).toEqual([
      'id, match_rules(ruleset_config)',
      'id, match_rules(ruleset_config)',
    ]);
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual([
      ['id', ['m-duel', 'm-best']],
      ['id', ['m-duel', 'm-best']],
    ]);
  });

  it('reads a phase of 201 bouts’ copies in two pieces: 200 ids, then 1', async () => {
    const ids = Array.from({ length: 201 }, (_, n) => `m-${String(n + 1).padStart(3, '0')}`);
    const { service, supabase } = poolTab(
      ids.map((id, n) => viewBout(id, `L1-P1-M${String(n + 1).padStart(3, '0')}`)),
      ids.map((id) => ({ id, match_rules: { ruleset_config: DUELS } })),
    );

    const [pool] = await service.listPoolsWithMatches('tournament-1');

    expect(pool?.matches.every((m) => (m as { duels: boolean }).duels)).toBe(true);
    const pieces = filtersFor(supabase.from, 'matches', 'in').map(
      ([, piece]) => (piece as string[]).length,
    );
    expect(pieces).toEqual([200, 200, 1, 1]);
    expect(new Set(selectsFor(supabase.from, 'matches'))).toEqual(
      new Set(['id, match_rules(ruleset_config)']),
    );
  });

  it('reads no copy for a phase with no bout', async () => {
    const { service, supabase } = poolTab([], []);

    await service.listPoolsWithMatches('tournament-1');

    expect(queriedTables(supabase.from)).not.toContain('matches');
  });

  it('a bout whose copy the second read did not return: no duels, and one line naming it', async () => {
    // m-gone was deleted between the view's read and the read of the copies.
    const { service } = poolTab(
      [viewBout('m-duel', 'L1-P1-M01'), viewBout('m-gone', 'L1-P1-M02')],
      [{ id: 'm-duel', match_rules: { ruleset_config: DUELS } }],
    );

    const [pool] = await service.listPoolsWithMatches('tournament-1');

    const shown = pool?.matches as Array<{ id: string; duels: boolean }>;
    expect(shown.map((m) => [m.id, m.duels])).toEqual([
      ['m-duel', true],
      ['m-gone', false],
    ]);
    expect(warnings()).toEqual(['Bout m-gone: no rules copy read: listed with no duels']);
  });

  it('a failed read of the copies is a fault, never "no duels"', async () => {
    const { service, supabase } = poolTab([viewBout('m-duel', 'L1-P1-M01')], []);
    failCall(supabase.from, { table: 'matches', verb: 'select' });

    await expect(service.listPoolsWithMatches('tournament-1')).rejects.toEqual(
      new OwnWordsError(lostOf('the read of matches')),
    );
  });
});

describe('listMatchScores: the Pool tab’s 30-second poll', () => {
  const POLLED = {
    id: 'm-duel',
    status: 'running',
    red_score: 5,
    blue_score: 3,
    red_round_wins: 2,
    blue_round_wins: 1,
    winner_registration_id: null,
    winner_team_id: null,
    phases: { tournament_id: 'tournament-1' },
    'phases.tournament_id': 'tournament-1',
  };

  it('sends the round wins, snake, beside the scores', async () => {
    const { service, supabase } = makeService({ matches: { rows: [POLLED] } });

    expect(await service.listMatchScores('tournament-1')).toEqual([
      {
        id: 'm-duel',
        status: 'running',
        red_score: 5,
        blue_score: 3,
        red_round_wins: 2,
        blue_round_wins: 1,
        winner_registration_id: null,
        winner_team_id: null,
      },
    ]);
    expect(selectsFor(supabase.from, 'matches')).toEqual([
      'id, status, red_score, blue_score, red_round_wins, blue_round_wins, winner_registration_id, winner_team_id, phases!inner(tournament_id)',
    ]);
    expect(filtersFor(supabase.from, 'matches', 'eq')).toEqual([
      ['phases.tournament_id', 'tournament-1'],
    ]);
  });

  it('a failed read is a fault, no longer an empty list', async () => {
    const { service, supabase } = makeService({ matches: { rows: [POLLED] } });
    failCall(supabase.from, { table: 'matches', verb: 'select' });

    await expect(service.listMatchScores('tournament-1')).rejects.toEqual(
      new OwnWordsError(lostOf('the read of matches')),
    );
  });
});

describe('getTournamentBracket: the admin bracket', () => {
  const slot = (id: string, position: number) => ({
    id,
    phase_id: 'phase-b',
    round: 1,
    position,
    registration_a_id: null,
    registration_b_id: null,
    source_a_type: null,
    source_a_ref: null,
    source_b_type: null,
    source_b_ref: null,
    team_a: null,
    team_b: null,
  });
  const bracketBout = (id: string, slotId: string, over: Record<string, unknown>) => ({
    id,
    bracket_slot_id: slotId,
    status: 'running',
    red_score: 5,
    blue_score: 3,
    red_round_wins: 2,
    blue_round_wins: 1,
    current_round: 2,
    winner_registration_id: null,
    winner_team_id: null,
    lice_id: null,
    scheduled_at: null,
    match_rules: { ruleset_config: DUELS },
    phases: { type: 'single_elim' },
    ...over,
  });

  function bracket(
    slots = [slot('s-final', 1), slot('s-semi', 2), slot('s-best', 3), slot('s-empty', 4)],
    bouts = [
      bracketBout('m-final', 's-final', { match_number_label: 'Final' }),
      bracketBout('m-semi', 's-semi', { match_number_label: '1' }),
      bracketBout('m-best', 's-best', {
        match_number_label: '3',
        match_rules: { ruleset_config: BEST_OF_3 },
      }),
    ],
  ) {
    return makeService({
      phases: {
        rows: [
          { id: 'phase-b', tournament_id: 'tournament-1', type: 'single_elim', config_json: {} },
        ],
      },
      tournaments: {
        rows: [{ id: 'tournament-1', event_id: null, entrant_kind: 'team', weapon: null, ...TF }],
      },
      bracket_slots: { rows: slots },
      matches: { rows: bouts },
      registrations: { rows: [] },
    });
  }

  it('reads the bouts of 201 slots in two pieces of slot ids, page after page by id', async () => {
    const names = Array.from({ length: 201 }, (_, n) => String(n + 1).padStart(3, '0'));
    const { service, supabase } = bracket(
      names.map((name, n) => slot(`s-${name}`, n + 1)),
      names.map((name) => bracketBout(`m-${name}`, `s-${name}`, { match_number_label: name })),
    );

    const slots = (await service.getTournamentBracket('tournament-1'))!.slots;

    expect(slots.filter((s) => s.matchId !== null)).toHaveLength(201);
    const byBouts = (method: 'in' | 'order' | 'gt' | 'limit') =>
      filtersFor(supabase.from, 'matches', method);
    expect(byBouts('in').map(([column, piece]) => [column, (piece as []).length])).toEqual([
      ['bracket_slot_id', 200],
      ['bracket_slot_id', 200],
      ['bracket_slot_id', 1],
      ['bracket_slot_id', 1],
    ]);
    expect(byBouts('order')).toEqual(Array(4).fill(['id']));
    expect(byBouts('gt')).toEqual([
      ['id', 'm-200'],
      ['id', 'm-201'],
    ]);
    expect(byBouts('limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  it('reads the board columns, the label, the copy and the phase', async () => {
    const { service, supabase } = bracket();

    await service.getTournamentBracket('tournament-1');

    expect(selectsFor(supabase.from, 'matches')).toContain(
      'id, bracket_slot_id, status, red_score, blue_score, winner_registration_id, winner_team_id, lice_id, scheduled_at, ' +
        'red_round_wins, blue_round_wins, current_round, match_number_label, match_rules(ruleset_config), phases(type)',
    );
  });

  it('a Final counts the finals’ duels (3), a bracket bout 4; a best-of has no duels; scores untouched', async () => {
    const { service } = bracket();

    const slots = (await service.getTournamentBracket('tournament-1'))!.slots;

    expect(slots.map((s) => [s.matchId, s.redScore, s.blueScore, s.duels, s.duelCount])).toEqual([
      ['m-final', 5, 3, true, 3],
      ['m-semi', 5, 3, true, 4],
      ['m-best', 5, 3, false, null],
      [null, null, null, false, null],
    ]);
    expect(slots[0]).toMatchObject({ redRoundWins: 2, blueRoundWins: 1, currentRound: 2 });
    expect(slots[2]).toMatchObject({ redRoundWins: 2, blueRoundWins: 1 });
    expect(warnings()).toEqual([]);
  });
});
