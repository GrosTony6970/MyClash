import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import {
  ANNA,
  BEN,
  BOUT,
  CHLOE,
  GONE,
  LYON,
  PARIS,
  SLOTS,
  TEAMS,
  ZOE,
  hit,
  onPiste,
  setupSheets,
  stamped,
  teamBout,
  teamCard,
} from './team-scorers.fixtures';
import { scorerNamesOf } from './team-scorer-names';
import { teamScorers } from './team-scorers';

/**
 * Who a row of "who scored" is (slice 4 plan, calls 7, 15; rulings 723, 1180, 1181, 1183, 1188,
 * 1249, 1282), and who the top scorer is. Lyon is red; Paris (blue) names nobody.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

/** Lyon's rows, as `[name, position, removed, scored, taken]`. */
async function lyonRows(sheet: object[], cards: object[] = [], bout = teamBout()) {
  const answer = await setupSheets([bout], sheet as never, cards as never).answer();
  return answer.red?.rows.map((r) => [r.name, r.position, r.removed, r.scored, r.taken]);
}

describe('the rows', () => {
  it('a hit with no stamp lands in "No Fighter recorded", last', async () => {
    const sheet = [stamped(hit(1, 'red', 2), null, null), onPiste(2, 'red', 3, [ANNA, 1])];

    await expect(lyonRows(sheet)).resolves.toEqual([
      ['Anna Martin', 1, false, 3, 0],
      [null, null, false, 2, 0],
    ]);
  });

  it('Chloé (a Reserve) on number 2 and Ben on number 2 are two rows', async () => {
    const sheet = [
      onPiste(1, 'red', 3, [BEN, 2]),
      onPiste(2, 'blue', 1, [CHLOE, 2]),
      onPiste(3, 'red', 2, [CHLOE, 2]),
    ];

    await expect(lyonRows(sheet)).resolves.toEqual([
      ['Ben Martin', 2, false, 3, 0],
      ['Chloé Martin', 2, false, 2, 1],
    ]);
  });

  it('a number with no named member is its own row', async () => {
    await expect(lyonRows([onPiste(1, 'red', 3, [null, 3])])).resolves.toEqual([
      [null, 3, false, 3, 0],
    ]);
  });

  it('a voided Exchange leaves', async () => {
    const voided = { ...onPiste(2, 'red', 5, [ANNA, 1]), voided: true };

    await expect(lyonRows([onPiste(1, 'red', 3, [ANNA, 1]), voided])).resolves.toEqual([
      ['Anna Martin', 1, false, 3, 0],
    ]);
  });

  it('a card is in "from cards", never in the row of whoever was on', async () => {
    const t = setupSheets(
      [teamBout()],
      [onPiste(1, 'red', 3, [ANNA, 1])],
      [teamCard('c1', LYON, -1)],
    );

    const answer = await t.answer();

    expect(answer.red?.rows.map((r) => [r.name, r.scored, r.taken])).toEqual([
      ['Anna Martin', 3, 0],
    ]);
    expect(answer.red?.fromCards).toEqual([{ round: 1, points: -1 }]);
  });

  it('the stamps are read: a sheet whose rows carry none puts every point in "No Fighter recorded"', async () => {
    // Rows as a read that left the stamp columns out would give them.
    await expect(lyonRows([hit(1, 'red', 3), hit(2, 'red', 2)])).resolves.toEqual([
      [null, null, false, 5, 0],
    ]);
  });
});

describe('the names', () => {
  it('a member who left the team keeps her name, from her stamped member row', async () => {
    await expect(lyonRows([onPiste(1, 'red', 3, [ZOE, 3])])).resolves.toEqual([
      ['Zoé Martin', 3, false, 3, 0],
    ]);
  });

  it('a force-deleted member`s row stays, removed, with no name (ruling 1181)', async () => {
    await expect(lyonRows([onPiste(1, 'red', 3, [GONE, 3])])).resolves.toEqual([
      [null, 3, true, 3, 0],
    ]);
  });

  it('a team with no named member and no member stamped has no table (ruling 723)', async () => {
    const answer = await setupSheets([teamBout()], [onPiste(1, 'blue', 3, [ANNA, 1])]).answer();

    expect(answer.blue).toBeNull();
    expect(answer.red).not.toBeNull();
  });

  it('reads the live rosters, then only the stamped member rows no roster holds', async () => {
    const sheet = [onPiste(1, 'red', 3, [ANNA, 1]), onPiste(2, 'red', 1, [ZOE, 3])];
    const t = setupSheets([teamBout()], sheet);
    const [found] = await t.service.pricedSheets([BOUT]);

    await scorerNamesOf(t.db.service as never, [found!]);

    expect(filtersFor(t.db.from, 'teams', 'in')[0]).toEqual(['id', [LYON, PARIS]]);
    expect(selectsFor(t.db.from, 'team_slots')[0]).toEqual(
      'id, person_id, persons(given_name, family_name)',
    );
    expect(filtersFor(t.db.from, 'team_slots', 'in')[0]).toEqual(['id', [ZOE]]);
    expect(filtersFor(t.db.from, 'team_slots', 'order')[0]).toEqual(['id']);
  });

  it.each([
    ['teams', 'the read of teams'],
    ['team_slots', 'the read of team_slots'],
  ])('a failed read of %s is a fault, never a table with no names', async (table, what) => {
    quietFailedCalls();
    const t = setupSheets([teamBout()], [onPiste(1, 'red', 3, [ZOE, 3])]);
    const failed = failCall(t.db.from, { table, verb: 'select' });

    await expect(t.answer()).rejects.toEqual(new OwnWordsError(lostOf(what)));
    expect(failed()).toBe(true);
  });

  it('keeps an internal key per row, for the team page`s sums (call 15): the Person, else the row', async () => {
    const sheet = [
      onPiste(1, 'red', 3, [ANNA, 1]),
      onPiste(2, 'red', 3, [CHLOE, 2]),
      onPiste(3, 'red', 3, [null, 3]),
      // A force-deleted member's row names no Person: it keeps its own key.
      onPiste(4, 'red', 3, [GONE, 3]),
      stamped(hit(5, 'red', 3), null, null),
    ];
    const t = setupSheets([teamBout()], sheet);
    const [found] = await t.service.pricedSheets([BOUT]);
    const names = await scorerNamesOf(t.db.service as never, [found!]);

    expect(teamScorers(found!, 'red', names)?.rows.map((row) => row.key)).toEqual([
      `p:person-${ANNA}`,
      `p:person-${CHLOE}`,
      'n3',
      GONE,
      'none',
    ]);
  });

  it('one Person on two member rows is one row; two namesakes are two', async () => {
    // Anna renumbered from 1 to 3 (a new row, the old one retired), and a second Anna Martin.
    const anna = SLOTS.find((slot) => slot.id === ANNA)!;
    const anna3 = { ...anna, id: 'slot-anna-3', position: 3, is_captain: false };
    const namesake = {
      ...anna,
      id: 'slot-anna-bis',
      position: 2,
      person_id: 'person-bis',
      is_captain: false,
      persons: { ...anna.persons!, global_person_id: null, global_persons: null },
    };
    const retired = { ...anna, retired_at: '2026-12-05T09:30:00Z' };
    const lyon = { ...TEAMS[0]!, team_slots: [anna3, namesake] };
    const sheet = [
      onPiste(1, 'red', 3, [ANNA, 1]),
      onPiste(2, 'red', 2, ['slot-anna-3', 3]),
      onPiste(3, 'red', 4, ['slot-anna-bis', 2]),
    ];
    const t = setupSheets([teamBout()], sheet, [], [lyon, TEAMS[1]!], [retired, anna3, namesake]);

    const answer = await t.answer();

    expect(answer.red?.rows.map((r) => [r.name, r.position, r.scored, r.fighterSlug])).toEqual([
      ['Anna Martin', 1, 5, 'anna-martin'],
      ['Anna Martin', 2, 4, null],
    ]);
  });
});

describe('the top scorer', () => {
  const topOf = async (sheet: object[], bout = teamBout()) =>
    (await setupSheets([bout], sheet as never).answer()).red?.top;

  it('"No Fighter recorded" with the most points is never the top scorer', async () => {
    const sheet = [stamped(hit(1, 'red', 9), null, null), onPiste(2, 'red', 3, [ANNA, 1])];

    await expect(topOf(sheet)).resolves.toEqual({ scored: 3, names: ['Anna Martin'] });
  });

  it('a number with no name is never the top scorer', async () => {
    const sheet = [onPiste(1, 'red', 9, [null, 3]), onPiste(2, 'red', 3, [ANNA, 1])];

    await expect(topOf(sheet)).resolves.toEqual({ scored: 3, names: ['Anna Martin'] });
  });

  it('a team that scored nothing has none', async () => {
    await expect(topOf([onPiste(1, 'blue', 3, [ANNA, 1])])).resolves.toBeNull();
  });

  it('two tied: both names; three or more: the count', async () => {
    const two = [onPiste(1, 'red', 3, [ANNA, 1]), onPiste(2, 'red', 3, [BEN, 2])];
    await expect(topOf(two)).resolves.toEqual({ scored: 3, names: ['Anna Martin', 'Ben Martin'] });

    const three = [...two, onPiste(3, 'red', 3, [CHLOE, 2])];
    await expect(topOf(three)).resolves.toEqual({ scored: 3, tied: 3 });
  });

  it('the points the head referee added are in no row, and beside the cards` (ruling 2054)', async () => {
    const sheet = [onPiste(1, 'red', 3, [ANNA, 1])];
    const given = { id: 'k-1', match_id: BOUT, points: 2, voided: false, round_number: 1 };
    const corrections = [{ ...given, registration_id: null, team_id: LYON }];
    const answer = await setupSheets([teamBout()], sheet, [], TEAMS, SLOTS, corrections).answer();

    expect(answer.red?.rows.map(({ scored }) => scored)).toEqual([3]);
    expect(answer.red?.fromCards).toEqual([{ round: 1, points: 0 }]);
    expect(answer.red?.fromCorrections).toEqual([{ round: 1, points: 2 }]);
    expect(answer.red?.top).toMatchObject({ scored: 3 });
  });

  it('a bout completed by forfeit has no hits: nothing scored, no top scorer', async () => {
    const forfeit = teamBout({ end_reason: 'forfeit', red_score: 0, blue_score: 0 });
    const answer = await setupSheets([forfeit], []).answer();

    const none = [{ round: 1, points: 0 }];
    expect(answer.red).toEqual({ rows: [], fromCards: none, fromCorrections: none, top: null });
  });
});

describe('the wire (call 18)', () => {
  it('holds exactly the listed keys: no person, no member row, no id', async () => {
    const sheet = [onPiste(1, 'red', 3, [ANNA, 1])];
    const answer = await setupSheets([teamBout()], sheet, [], TEAMS).answer();
    const keys = (value: object | null | undefined) => Object.keys(value ?? {}).sort();

    expect(keys(answer)).toEqual(['blue', 'duels', 'red', 'rounds', 'roundsWon']);
    expect(keys(answer.rounds[0])).toEqual(['blue', 'red', 'round', 'zeroed']);
    expect(keys(answer.red)).toEqual(['fromCards', 'fromCorrections', 'rows', 'top']);
    expect(keys(answer.red?.rows[0])).toEqual([
      'byRound',
      'fighterSlug',
      'name',
      'position',
      'removed',
      'scored',
      'taken',
    ]);
    expect(keys(answer.red?.rows[0]?.byRound[0])).toEqual(['round', 'scored', 'taken']);
    expect(JSON.stringify(answer)).not.toMatch(/slot-|person-|team-lyon|team-paris|e1/);
  });
});
