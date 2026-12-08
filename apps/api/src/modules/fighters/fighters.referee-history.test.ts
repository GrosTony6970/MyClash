/**
 * The bouts of a referee's own history (`fetchMatchFightersByMatch`, the private `/me` path): each
 * side's name, score and the winning side, and since slice 6 (B10d; call 37) its round wins and
 * whether its own copy runs a series of duels, so the page prints `boardOf`. Lyon Blades beat Paris
 * Fers 2 duels to 1, its last duel 3–5. An individual best-of-3 has round wins too, and no duels.
 * A referee's history spans every Event she worked: the ids are read in pieces.
 */
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls, warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { FightersService } from './fighters.service';
import type { MatchFighters } from './referee-stats';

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

const MATCHES_SELECT =
  'id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
  'red_score, blue_score, winner_registration_id, winner_team_id, ' +
  'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
  'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url), ' +
  'red_round_wins, blue_round_wins, current_round, match_number_label, match_rules(ruleset_config), phases(type)';

/** Her history lists completed bouts only (`mapRefereeAssignments`). */
const bout = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  status: 'completed',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  red_team: null,
  blue_team: null,
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  red_round_wins: 0,
  blue_round_wins: 0,
  current_round: 1,
  match_number_label: 'L1-P1-M01',
  match_rules: { ruleset_config: {} },
  phases: { type: 'pool' },
  ...over,
});

/** The board of a one-round bout: no round won, no duels. */
const NO_ROUNDS = { redRoundWins: 0, blueRoundWins: 0, duels: false };

type Resolver = {
  fetchMatchFightersByMatch: (ids: string[]) => Promise<Map<string, MatchFighters>>;
};

function resolver(matches: SupabaseRow[], registrations: SupabaseRow[] = []) {
  const db = mockSupabase({ matches: { rows: matches }, registrations: { rows: registrations } });
  const service = new FightersService(db as never, {} as never) as unknown as Resolver;
  return { db, read: (ids: string[]) => service.fetchMatchFightersByMatch(ids) };
}

describe("a referee's history: each bout's fighters, score and board", () => {
  it('resolves red/blue fighter names per match with global display-name fallback', async () => {
    const { read } = resolver(
      [
        bout('m1', {
          red_registration_id: 'r1',
          blue_registration_id: 'r2',
          red_score: 5,
          blue_score: 3,
          winner_registration_id: 'r1',
        }),
        bout('m2', { red_registration_id: 'r3' }),
      ],
      [
        // persons embed as object → "Given Family"
        { id: 'r1', persons: { given_name: 'Anna', family_name: 'Red', global_persons: null } },
        // persons embed as array with empty name → fall back to global display_name
        {
          id: 'r2',
          persons: [
            { given_name: '', family_name: '', global_persons: { display_name: 'Blue GP' } },
          ],
        },
        { id: 'r3', persons: { given_name: 'Cara', family_name: 'Solo', global_persons: null } },
      ],
    );

    const result = await read(['m1', 'm2']);

    expect(result.get('m1')).toEqual({
      ...NO_ROUNDS,
      redName: 'Anna Red',
      blueName: 'Blue GP',
      redScore: 5,
      blueScore: 3,
      winner: 'red',
    });
    // Missing blue registration → null; red resolves normally. No
    // winner_registration_id → winner null even though the scores are equal.
    expect(result.get('m2')).toEqual({
      ...NO_ROUNDS,
      redName: 'Cara Solo',
      blueName: null,
      redScore: 0,
      blueScore: 0,
      winner: null,
    });
  });

  // Lyon Blades beat Paris Fers 2 duels to 1: a team side holds no Registration, so it was named
  // "Unknown" with no winner. Each side is now named by its team, the winner by `winner_team_id`.
  it('a team bout: each side named by its team, the winner by its team', async () => {
    const { db, read } = resolver([
      bout('m-team', {
        red_team_id: 't-lyon',
        blue_team_id: 't-paris',
        red_team: { id: 't-lyon', name: 'Lyon Blades', color: 'red', logo_url: null },
        blue_team: { id: 't-paris', name: 'Paris Fers', color: null, logo_url: null },
        red_score: 3,
        blue_score: 5,
        red_round_wins: 2,
        blue_round_wins: 1,
        current_round: 3,
        winner_team_id: 't-lyon',
        match_rules: { ruleset_config: DUELS },
      }),
    ]);

    expect((await read(['m-team'])).get('m-team')).toEqual({
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
      redName: 'Lyon Blades',
      blueName: 'Paris Fers',
      redScore: 3,
      blueScore: 5,
      winner: 'red',
    });
    // No Registration to name: the registrations are not read.
    expect(queriedTables(db.from)).not.toContain('registrations');
  });

  it('reads the winner from winner_registration_id, not from the higher score', async () => {
    // A forfeit: blue is the recorded winner while trailing 5–1.
    const { read } = resolver([
      bout('m1', {
        red_registration_id: 'r1',
        blue_registration_id: 'r2',
        red_score: 5,
        blue_score: 1,
        winner_registration_id: 'r2',
      }),
    ]);

    expect((await read(['m1'])).get('m1')).toEqual({
      ...NO_ROUNDS,
      redName: null,
      blueName: null,
      redScore: 5,
      blueScore: 1,
      winner: 'blue',
    });
  });

  it('a duel bout: its round wins and the flag of its own copy; its scores untouched', async () => {
    const warnings = warningsOf('ListBoard');
    const { db, read } = resolver([
      bout('m-duel', {
        red_score: 3,
        blue_score: 5,
        red_round_wins: 2,
        blue_round_wins: 1,
        current_round: 3,
        match_rules: { ruleset_config: DUELS },
      }),
      bout('m-best', {
        red_score: 3,
        blue_score: 5,
        red_round_wins: 2,
        blue_round_wins: 1,
        match_rules: { ruleset_config: BEST_OF_3 },
      }),
    ]);

    const result = await read(['m-duel', 'm-best']);

    expect(result.get('m-duel')).toMatchObject({
      redScore: 3,
      blueScore: 5,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
    });
    // The anti-goal: a best-of has round wins, and is no duel bout.
    expect(result.get('m-best')).toMatchObject({
      redScore: 3,
      blueScore: 5,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: false,
    });
    expect(selectsFor(db.from, 'matches')).toEqual([MATCHES_SELECT, MATCHES_SELECT]);
    expect(warnings()).toEqual([]);
  });

  it('reads 201 bouts in two pieces of ids, page after page by id', async () => {
    const ids = Array.from({ length: 201 }, (_, n) => `m-${String(n + 1).padStart(3, '0')}`);
    const { db, read } = resolver(ids.map((id) => bout(id)));

    expect((await read(ids)).size).toBe(201);

    const pieces = filtersFor(db.from, 'matches', 'in').map(([column, piece]) => [
      column,
      (piece as []).length,
    ]);
    expect(pieces).toEqual([
      ['id', 200],
      ['id', 200],
      ['id', 1],
      ['id', 1],
    ]);
    expect(filtersFor(db.from, 'matches', 'order')).toEqual(Array(4).fill(['id']));
    expect(filtersFor(db.from, 'matches', 'gt')).toEqual([
      ['id', 'm-200'],
      ['id', 'm-201'],
    ]);
    expect(filtersFor(db.from, 'matches', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  it('a failed read of the bouts is a fault, never a history of unknown bouts', async () => {
    quietFailedCalls();
    const { db, read } = resolver([bout('m1')]);
    failCall(db.from, { table: 'matches', verb: 'select' });

    await expect(read(['m1'])).rejects.toEqual(new OwnWordsError(lostOf('the read of matches')));
  });

  it('returns an empty map (and issues no query) when there are no matches', async () => {
    const { db, read } = resolver([]);

    expect((await read([])).size).toBe(0);
    expect(queriedTables(db.from)).toEqual([]);
  });
});
