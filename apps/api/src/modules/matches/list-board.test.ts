import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  copyHoldsDuels,
  duelFlagOf,
  duelFlagsOf,
  LIST_BOARD_COLUMNS,
  LIST_BOARD_ROUNDS,
  listBoardOf,
} from './list-board';

/**
 * A list row's board (slice 6 plan, calls 36, 37, 44; correction 17). Lyon Blades lead Paris
 * Rapiers 2 duels to 1 in a series of duels; the board's score fields hold the open duel's points.
 * Duels per phase: the Pools fight 4, the bracket 4, the finals 3.
 */

const DUELS = {
  matchFormat: {
    teamDuels: {
      pool: { count: 4, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    },
  },
};
/** An individual best-of-3: it has round wins too, and no duels. */
const BEST_OF_3 = { matchFormat: { bestOf: { pool: 3, bracket: 3, finals: 3 } } };

const bout = (over: Record<string, unknown> = {}) => ({
  id: 'm-1',
  red_score: 3,
  blue_score: 2,
  red_round_wins: 2,
  blue_round_wins: 1,
  current_round: 4,
  match_number_label: 'L1-P1-M01',
  match_rules: { ruleset_config: DUELS },
  phases: { type: 'pool' },
  ...over,
});

let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf('ListBoard');
});

describe('the columns', () => {
  it('names the round wins, the current duel, the label and the copy', () => {
    expect(LIST_BOARD_COLUMNS).toBe(
      'red_round_wins, blue_round_wins, current_round, match_number_label, match_rules(ruleset_config)',
    );
    expect(LIST_BOARD_ROUNDS).toBe('red_round_wins, blue_round_wins, current_round');
  });
});

describe('listBoardOf', () => {
  it('a duel bout: its duels won, the flag, the current duel and the Pool’s count', () => {
    expect(listBoardOf(bout())).toEqual({
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
      currentRound: 4,
      duelCount: 4,
    });
  });

  it('a Final counts the finals’ duels (3), not the bracket’s (4): read by its label', () => {
    const final = bout({ match_number_label: 'Final', phases: { type: 'single_elim' } });

    expect(listBoardOf(final).duelCount).toBe(3);
    expect(listBoardOf({ ...final, match_number_label: null }).duelCount).toBe(4);
  });

  // Closing review 6b, 3 M5: M comes from the plan every screen builds (`boutPlanOf`). No list
  // reads a bout with no phase today; this row is one, to tell the two plans apart.
  it('a row read with no phase counts the most duels (5), as the TV does, not the bracket’s (4)', () => {
    const teamDuels = {
      pool: { count: 3, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 5, fightAll: false },
    };
    const copy = { ruleset_config: { matchFormat: { teamDuels } } };

    expect(listBoardOf(bout({ match_rules: copy, phases: null })).duelCount).toBe(5);
    expect(listBoardOf(bout({ match_rules: copy })).duelCount).toBe(3);
  });

  it('an individual best-of-3 is no duel bout, though it has round wins (the anti-goal)', () => {
    expect(listBoardOf(bout({ match_rules: { ruleset_config: BEST_OF_3 } }))).toEqual({
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: false,
      currentRound: 4,
      duelCount: null,
    });
  });

  it('a bout of one round: no round wins, no duels', () => {
    const single = bout({
      red_round_wins: 0,
      blue_round_wins: 0,
      current_round: 1,
      match_rules: { ruleset_config: {} },
    });

    expect(listBoardOf(single)).toEqual({
      redRoundWins: 0,
      blueRoundWins: 0,
      duels: false,
      currentRound: 1,
      duelCount: null,
    });
    expect(warnings()).toEqual([]);
  });

  it('a row with no copy (a fault): no duels, and one line naming the bout', () => {
    expect(listBoardOf(bout({ match_rules: null })).duels).toBe(false);
    expect(warnings()).toEqual(['Bout m-1 holds no copy of its rules: listed with no duels']);
  });

  it('reads the copy embedded as a one-element array too', () => {
    expect(copyHoldsDuels({ id: 'm-1', match_rules: [{ ruleset_config: DUELS }] })).toBe(true);
  });
});

describe('duelFlagsOf: the copies of the admin Pool tab’s bouts', () => {
  const copies = (ids: string[]) =>
    mockSupabase({
      matches: {
        rows: ids.map((id, n) => ({
          id,
          match_rules: { ruleset_config: n % 2 === 0 ? DUELS : BEST_OF_3 },
        })),
      },
    });

  it('reads each bout’s copy by id, from `matches`, never through the view', async () => {
    const db = copies(['m-1', 'm-2']);

    const flags = await duelFlagsOf(db.service as never, ['m-1', 'm-2']);

    expect([...flags]).toEqual([
      ['m-1', true],
      ['m-2', false],
    ]);
    expect(selectsFor(db.from, 'matches')).toEqual([
      'id, match_rules(ruleset_config)',
      'id, match_rules(ruleset_config)',
    ]);
    expect(filtersFor(db.from, 'matches', 'in')).toEqual([
      ['id', ['m-1', 'm-2']],
      ['id', ['m-1', 'm-2']],
    ]);
    // Page after page by id: ordered by id, cut at READ_PAGE, the next page after the last id.
    expect(filtersFor(db.from, 'matches', 'order')).toEqual([['id'], ['id']]);
    expect(filtersFor(db.from, 'matches', 'limit')).toEqual([[READ_PAGE], [READ_PAGE]]);
    expect(filtersFor(db.from, 'matches', 'gt')).toEqual([['id', 'm-2']]);
  });

  it('one bout’s flag: a bout the read did not return has no duels, and one line names it', () => {
    const flags = new Map([['m-1', true]]);

    expect(duelFlagOf(flags, 'm-1')).toBe(true);
    expect(warnings()).toEqual([]);
    expect(duelFlagOf(flags, 'm-gone')).toBe(false);
    expect(warnings()).toEqual(['Bout m-gone: no rules copy read: listed with no duels']);
  });

  it('reads a phase of 201 bouts in two pieces: 200 ids, then 1', async () => {
    const ids = Array.from({ length: 201 }, (_, n) => `m-${String(n + 1).padStart(3, '0')}`);
    const db = copies(ids);

    const flags = await duelFlagsOf(db.service as never, ids);

    expect(flags.size).toBe(201);
    expect(flags.get('m-201')).toBe(true);
    const pieces = filtersFor(db.from, 'matches', 'in').map(([, piece]) => piece);
    expect(pieces).toEqual([ids.slice(0, 200), ids.slice(0, 200), ['m-201'], ['m-201']]);
    expect(new Set(selectsFor(db.from, 'matches'))).toEqual(
      new Set(['id, match_rules(ruleset_config)']),
    );
  });

  it('reads nothing for no bout', async () => {
    const db = copies([]);

    expect(await duelFlagsOf(db.service as never, [])).toEqual(new Map());
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('a refused page is a fault named for the read, never "no duels"', async () => {
    const db = copies(['m-1']);
    failCall(db.from, { table: 'matches', verb: 'select' });

    await expect(duelFlagsOf(db.service as never, ['m-1'])).rejects.toEqual(
      new OwnWordsError(lostOf('the read of matches')),
    );
  });
});
