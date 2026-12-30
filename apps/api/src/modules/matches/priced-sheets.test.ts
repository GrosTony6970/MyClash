import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import type { PricedExchange } from '@myclash/rules';
import { readPricedSheets, type PriceBout } from './priced-sheets';
import { MATCH_ROW_SELECT } from './scoring.service';
import {
  ANNA,
  BEN,
  BOUT,
  LYON,
  PARIS,
  hit,
  onPiste,
  setupSheets,
  stamped,
  teamBout,
  teamCard,
  tfRules,
} from './team-scorers.fixtures';

/**
 * The priced sheets of team bouts (slice 4 plan, call 15): three reads for all the bouts, then each
 * bout scored by its own ruleset. The mocks ignore the projection, so each select is asserted.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const CARD_SELECT = 'id, match_id, score_delta, registration_id, team_id, round_number';

describe('the reads', () => {
  it('reads the bouts, their live Exchanges with the stamps, and their live cards, paged by id', async () => {
    const t = setupSheets(
      [teamBout()],
      [onPiste(1, 'red', 3, [ANNA, 1])],
      [teamCard('c1', LYON, -1)],
    );

    await t.service.pricedSheets([BOUT, BOUT]);

    // Each read takes two pages: the row, then an empty page after it.
    const twice = <T>(value: T) => [value, value];
    expect(selectsFor(t.db.from, 'matches')).toEqual(twice(MATCH_ROW_SELECT));
    expect(filtersFor(t.db.from, 'matches', 'in')).toEqual(twice(['id', [BOUT]]));
    // `select('*')`: the stamps (`red_team_slot_id`, `red_position`, …) come with the row.
    expect(selectsFor(t.db.from, 'exchanges')).toEqual(twice('*'));
    expect(filtersFor(t.db.from, 'exchanges', 'in')).toEqual(twice(['match_id', [BOUT]]));
    expect(filtersFor(t.db.from, 'exchanges', 'eq')).toEqual(twice(['voided', false]));
    expect(selectsFor(t.db.from, 'match_penalties')).toEqual(twice(CARD_SELECT));
    expect(filtersFor(t.db.from, 'match_penalties', 'in')).toEqual(twice(['match_id', [BOUT]]));
    expect(filtersFor(t.db.from, 'match_penalties', 'eq')).toEqual(twice(['voided', false]));
    for (const table of ['matches', 'exchanges', 'match_penalties'] as const) {
      // Paged by id (`readEveryRowById`): the order is the cursor's, the sequence is put back after.
      expect(filtersFor(t.db.from, table, 'order')).toEqual(twice(['id']));
      expect(filtersFor(t.db.from, table, 'limit')).toEqual(twice([READ_PAGE]));
      expect(filtersFor(t.db.from, table, 'gt')).toEqual([['id', expect.any(String)]]);
    }
  });

  it('puts each bout`s Exchanges back in sequence order, whatever order the pages gave', async () => {
    const other = teamBout({ id: 'm2' });
    // By id, the rows of the two bouts interleave and each bout's run backwards.
    const sheet = [
      { ...onPiste(2, 'red', 1, [BEN, 2]), id: 'a' },
      { ...onPiste(2, 'blue', 2, [ANNA, 1]), id: 'b', match_id: 'm2' },
      { ...onPiste(1, 'red', 3, [ANNA, 1]), id: 'c' },
      { ...onPiste(1, 'red', 4, [BEN, 2]), id: 'd', match_id: 'm2' },
    ];
    const t = setupSheets([teamBout(), other], sheet);

    const sheets = await t.service.pricedSheets([BOUT, 'm2']);

    const ids = (matchId: string) =>
      sheets.find((s) => s.matchId === matchId)?.hits.map((h) => h.id);
    expect(ids(BOUT)).toEqual(['c', 'a']);
    expect(ids('m2')).toEqual(['d', 'b']);
  });

  it.each([
    ['matches', 'the read of matches'],
    ['exchanges', 'the read of exchanges'],
    ['match_penalties', 'the read of match_penalties'],
  ])('a failed read of %s is a fault, never an empty sheet', async (table, what) => {
    quietFailedCalls();
    const t = setupSheets([teamBout()], [onPiste(1, 'red', 3, [ANNA, 1])]);
    const failed = failCall(t.db.from, { table, verb: 'select' });

    await expect(t.service.pricedSheets([BOUT])).rejects.toEqual(new OwnWordsError(lostOf(what)));
    expect(failed()).toBe(true);
  });

  it('a team bout whose team sizes did not come back is a fault, not an empty table', async () => {
    quietFailedCalls();
    const t = setupSheets([teamBout({ red_team: null })], [onPiste(1, 'red', 3, [ANNA, 1])]);

    await expect(t.service.pricedSheets([BOUT])).rejects.toBeInstanceOf(OwnWordsError);
  });

  it('an unknown bout has no sheet', async () => {
    const t = setupSheets([teamBout()], []);

    await expect(t.service.pricedSheets(['unknown'])).resolves.toEqual([]);
  });
});

describe('the sheet', () => {
  it('holds each live hit, priced by the scorer, in its round, with both stamps', async () => {
    const afterblow = { ...hit(2, 'blue', 3), type: 'afterblow', afterblow_value: 1 };
    const voided = { ...onPiste(3, 'red', 5, [ANNA, 1]), voided: true };
    const t = setupSheets(
      [teamBout()],
      [onPiste(1, 'red', 3, [ANNA, 1]), stamped(afterblow, [BEN, 2], 2), voided],
    );

    const [sheet] = await t.service.pricedSheets([BOUT]);

    expect(sheet).toMatchObject({ matchId: BOUT, redTeamId: LYON, blueTeamId: PARIS });
    expect(sheet?.hits).toEqual([
      {
        id: 'e1',
        round: 1,
        red: 3,
        blue: 0,
        redStamp: { teamSlotId: ANNA, position: 1 },
        blueStamp: { teamSlotId: null, position: 1 },
      },
      {
        id: 'e2',
        round: 1,
        red: 1,
        blue: 3,
        redStamp: { teamSlotId: BEN, position: 2 },
        blueStamp: { teamSlotId: null, position: 2 },
      },
    ]);
  });

  describe('each hit takes the price of its own Exchange, by id (review A3, M1)', () => {
    const rows = [onPiste(1, 'red', 3, [ANNA, 1]), onPiste(2, 'blue', 1, [BEN, 2])];
    /** A scorer that answers `priced` in its own order. */
    const scorer =
      (priced: PricedExchange[]): PriceBout =>
      async () => ({ match: { redSideId: LYON, blueSideId: PARIS }, priced, closedRounds: [] });

    it('whatever order the scorer gave its prices in', async () => {
      const t = setupSheets([teamBout()], rows);
      const reversed = scorer([
        { id: 'e2', red: 0, blue: 1 },
        { id: 'e1', red: 3, blue: 0 },
      ]);

      const [sheet] = await readPricedSheets(
        t.db.service as never,
        [BOUT],
        MATCH_ROW_SELECT,
        reversed,
      );

      expect(sheet?.hits.map(({ id, red, blue }) => ({ id, red, blue }))).toEqual([
        { id: 'e1', red: 3, blue: 0 },
        { id: 'e2', red: 0, blue: 1 },
      ]);
    });

    it('a live Exchange the scorer gave no price is a fault, never a hit for someone else', async () => {
      const t = setupSheets([teamBout()], rows);
      const short = scorer([{ id: 'e2', red: 0, blue: 1 }]);

      await expect(
        readPricedSheets(t.db.service as never, [BOUT], MATCH_ROW_SELECT, short),
      ).rejects.toThrow('The scorer gave no price for a live Exchange of a team bout');
    });
  });

  it('a bout of one round: one board, the bout`s, and its cards', async () => {
    const t = setupSheets(
      [teamBout({ red_score: 2, blue_score: 0 })],
      [onPiste(1, 'red', 3, [ANNA, 1])],
      [teamCard('c1', LYON, -1), teamCard('c2', 'team-elsewhere', -5)],
    );

    const [sheet] = await t.service.pricedSheets([BOUT]);

    expect(sheet?.rounds).toEqual([{ round: 1, red: 2, blue: 0, zeroed: false }]);
    expect(sheet?.roundsWon).toEqual({ red: 0, blue: 0 });
    expect(sheet?.cards).toEqual([{ round: 1, red: -1, blue: 0 }]);
  });

  it('a best-of bout: a closed round`s board is its snapshot, the open round`s the bout`s', async () => {
    const bout = teamBout({
      match_rules: tfRules(3),
      current_round: 3,
      rounds_json: [
        { round: 1, redScore: 5, blueScore: 3, winnerColor: 'red', endReason: 'first_to_points' },
        { round: 2, redScore: 0, blueScore: 0, winnerColor: null, endReason: 'max_doubles' },
      ],
      red_score: 5,
      blue_score: 4,
      red_round_wins: 2,
      blue_round_wins: 1,
    });
    const cards = [teamCard('c1', PARIS, -1, 2), teamCard('c2', LYON, -1, 3)];
    const t = setupSheets([bout], [onPiste(1, 'red', 5, [ANNA, 1], 1)], cards);

    const [sheet] = await t.service.pricedSheets([BOUT]);

    expect(sheet?.rounds).toEqual([
      { round: 1, red: 5, blue: 3, zeroed: false },
      { round: 2, red: 0, blue: 0, zeroed: true },
      { round: 3, red: 5, blue: 4, zeroed: false },
    ]);
    expect(sheet?.roundsWon).toEqual({ red: 2, blue: 1 });
    expect(sheet?.cards).toEqual([
      { round: 1, red: 0, blue: 0 },
      { round: 2, red: 0, blue: -1 },
      { round: 3, red: -1, blue: 0 },
    ]);
  });

  it('keeps the score corrections apart from the cards, and out of a round the limit wiped', async () => {
    const bout = teamBout({
      match_rules: tfRules(3),
      current_round: 2,
      rounds_json: [
        { round: 1, redScore: 0, blueScore: 0, winnerColor: null, endReason: 'max_doubles' },
      ],
    });
    const correction = (id: string, points: number, round: number) => ({
      id,
      match_id: BOUT,
      registration_id: null,
      team_id: LYON,
      points,
      round_number: round,
      voided: false,
    });
    const t = setupSheets([bout], [], [teamCard('c1', LYON, -1, 2)], undefined, undefined, [
      correction('k1', 4, 1),
      correction('k2', 2, 2),
    ]);

    const [sheet] = await t.service.pricedSheets([BOUT]);

    expect(sheet?.corrections).toEqual([
      { round: 1, red: 0, blue: 0 },
      { round: 2, red: 2, blue: 0 },
    ]);
    expect(sheet?.cards).toEqual([
      { round: 1, red: 0, blue: 0 },
      { round: 2, red: -1, blue: 0 },
    ]);
  });

  it('a single fight the doubles limit ended: its one round is zeroed', async () => {
    const t = setupSheets([teamBout({ end_reason: 'max_doubles_draw' })], []);

    const [sheet] = await t.service.pricedSheets([BOUT]);

    expect(sheet?.rounds).toEqual([{ round: 1, red: 5, blue: 4, zeroed: true }]);
  });
});
