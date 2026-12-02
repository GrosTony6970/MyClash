import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { filtersFor, queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { BLACK_CARD, cardOf, teamCardBout, written } from './penalties.team-card.fixtures';

/**
 * A card of a team bout records who was on the piste for the team it names (ruling 1184): the
 * member's row of the team and the number. Anna holds Slot 1 of the red team, Chloé is its Reserve,
 * Ben left it (his row is retired). Marc is of the blue team.
 */
const MEMBERS = [
  { id: 'row-anna', team_id: 'team-red', position: 1 },
  { id: 'row-chloe', team_id: 'team-red', position: null },
  { id: 'row-ben', team_id: 'team-red', position: 2, retired_at: '2026-11-24T10:00:00Z' },
  { id: 'row-marc', team_id: 'team-blue', position: 1 },
];
const YELLOW = { directCard: 'yellow', reason: 'late on guard' };
const ANNA = { stamp: { teamSlotId: 'row-anna', position: 1 } };
const NOBODY = { team_slot_id: null, position: null };
const FIGHTERS = {
  red_registration_id: 'reg-red',
  blue_registration_id: 'reg-blue',
  red_team_id: null,
  blue_team_id: null,
};

const keyGone = (key: string) => ({
  data: null,
  error: {
    code: '23503',
    message: `insert or update on table "match_penalties" violates foreign key constraint "${key}"`,
  },
});
const SEQUENCE_TAKEN = {
  data: null,
  error: {
    code: '23505',
    message:
      'duplicate key value violates unique constraint "match_penalties_match_id_sequence_key"',
  },
};

type Bout = ReturnType<typeof teamCardBout>;
const insertOf = ({ db }: Bout) => written(db, 'match_penalties', 'insert');
const whoIn = (row: Record<string, unknown>) => ({
  team_slot_id: row['team_slot_id'],
  position: row['position'],
});
const whoOf = (t: Bout) => insertOf(t).map(whoIn);
/** The stamp of every insert sent, one the database refused included. */
const sentWho = (t: Bout) =>
  filtersFor(t.db.from, 'match_penalties', 'insert').map(([row]) =>
    whoIn(row as Record<string, unknown>),
  );
const refusalOf = (sent: Promise<unknown>) =>
  sent.then(
    () => null,
    (error: unknown) => error,
  );
/** The first insert of a card that reaches here answers this; called twice, the last call first. */
const refuseInsert = (t: Bout, answer: ReturnType<typeof keyGone>) =>
  failCall(t.db.from, { table: 'match_penalties', verb: 'insert', answer });

let warned: () => string[];

beforeEach(() => {
  vi.restoreAllMocks();
  warned = warningsOf('SlotStamps');
});

describe('a card records who was on', () => {
  it('a pad of before: the row as it was, a null stamp, and no read of team_slots', async () => {
    const t = teamCardBout();

    await t.send(YELLOW);

    expect(insertOf(t)).toEqual([
      {
        client_uuid: 'card-uuid',
        match_id: 'm1',
        tournament_id: 'tournament-1',
        registration_id: null,
        team_id: 'team-red',
        ruleset_id: null,
        ruleset_entry_id: null,
        sequence: 1,
        source: 'direct',
        card: 'yellow',
        group_number: null,
        ref_number: null,
        short_name: null,
        reason: 'late on guard',
        score_delta: -1,
        causes_match_forfeit: false,
        by_user_id: null,
        staff_account_id: 'staff-1',
        occurred_at: '2026-11-25T10:00:00.000Z',
        clock_time_ms: null,
        round_number: 1,
        voided: false,
        ...NOBODY,
      },
    ]);
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
    expect(warned()).toEqual([]);
  });

  it.each<[string, object, object]>([
    ['Anna, Slot 1', ANNA, { team_slot_id: 'row-anna', position: 1 }],
    [
      'Chloé, a Reserve, as number 2',
      { stamp: { teamSlotId: 'row-chloe', position: 2 } },
      { team_slot_id: 'row-chloe', position: 2 },
    ],
    [
      'an empty Slot 3',
      { stamp: { teamSlotId: null, position: 3 } },
      { team_slot_id: null, position: 3 },
    ],
    [
      'Ben, whose row is retired',
      { stamp: { teamSlotId: 'row-ben', position: 2 } },
      { team_slot_id: 'row-ben', position: 2 },
    ],
    [
      'Marc, on the blue team’s card',
      { teamId: 'team-blue', stamp: { teamSlotId: 'row-marc', position: 1 } },
      { team_slot_id: 'row-marc', position: 1 },
    ],
    ['nobody: null', { stamp: null }, NOBODY],
  ])('%s', async (_, body, who) => {
    const t = teamCardBout({ members: MEMBERS });

    await t.send({ ...YELLOW, ...body });

    expect(whoOf(t)).toEqual([who]);
    expect(warned()).toEqual([]);
  });

  it('the row is read by its id, with its team', async () => {
    const t = teamCardBout({ members: MEMBERS });

    await t.send({ ...YELLOW, ...ANNA });

    expect(selectsFor(t.db.from, 'team_slots')).toEqual(['id, team_id']);
    expect(filtersFor(t.db.from, 'team_slots', 'in')).toEqual([['id', ['row-anna']]]);
  });
});

describe('a stamp that is wrong is cleared, and the card is saved', () => {
  it.each<[string, object, Record<string, unknown>, string]>([
    [
      'Marc on the red team’s card',
      { stamp: { teamSlotId: 'row-marc', position: 1 } },
      {},
      'red stamp is not kept as sent (row row-marc, number 1): not a row of team team-red',
    ],
    [
      'Anna on the blue team’s card',
      { teamId: 'team-blue', ...ANNA },
      {},
      'blue stamp is not kept as sent (row row-anna, number 1): not a row of team team-blue',
    ],
    [
      'the number 11',
      { stamp: { teamSlotId: 'row-anna', position: 11 } },
      {},
      'red stamp is not kept as sent (row row-anna, number 11): no number of a team',
    ],
    [
      'a Fighter’s card',
      { teamId: undefined, registrationId: 'reg-blue', ...ANNA },
      FIGHTERS,
      'blue stamp is not kept as sent (row row-anna, number 1): no team was found on that side',
    ],
  ])('%s', async (_, body, bout, why) => {
    const t = teamCardBout({ members: MEMBERS, bout });

    await expect(t.send({ ...YELLOW, ...body })).resolves.toMatchObject({ id: 'card-new' });

    expect(whoOf(t)).toEqual([NOBODY]);
    expect(warned()).toEqual([`Match m1: the ${why}`]);
  });

  it('a read of team_slots that fails is a fault, and nothing is inserted', async () => {
    const t = teamCardBout({ members: MEMBERS });
    const failed = failCall(t.db.from, { table: 'team_slots', verb: 'select' });

    expect(await refusalOf(t.send({ ...YELLOW, ...ANNA }))).toEqual(
      new OwnWordsError(lostOf('the read of team_slots')),
    );

    expect(failed()).toBe(true);
    expect(insertOf(t)).toEqual([]);
    expect(t.scoring.recomputeMatchScore).not.toHaveBeenCalled();
  });

  it('a team that is no side of the bout is refused before any read of a stamp', async () => {
    const t = teamCardBout({ members: MEMBERS });

    const refused = await refusalOf(t.send({ ...YELLOW, ...ANNA, teamId: 'team-green' }));

    expect(refused).toMatchObject({ response: { code: 'not_a_side' } });
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
    expect(warned()).toEqual([]);
  });
});

describe('a row deleted between the check and the insert', () => {
  const ANNA_GONE = keyGone('match_penalties_team_slot_id_fkey');
  const ANNA_ON = { team_slot_id: 'row-anna', position: 1 };
  const LINE =
    'Match m1: the row of a stamp was deleted (match_penalties_team_slot_id_fkey): ' +
    JSON.stringify(ANNA_ON);

  it('the card is inserted again, its stamp cleared', async () => {
    const t = teamCardBout({ members: MEMBERS });
    refuseInsert(t, ANNA_GONE);

    await expect(t.send({ ...YELLOW, ...ANNA })).resolves.toMatchObject({ id: 'card-new' });

    expect(whoOf(t)).toEqual([NOBODY]);
    expect(warned()).toEqual([LINE]);
    expect(t.scoring.recomputeMatchScore).toHaveBeenCalledOnce();
  });

  it('its number is taken meanwhile: sequence_taken, as today', async () => {
    const t = teamCardBout({ members: MEMBERS });
    refuseInsert(t, SEQUENCE_TAKEN);
    refuseInsert(t, ANNA_GONE);

    const refused = await refusalOf(t.send({ ...YELLOW, ...ANNA }));

    expect(refused).toMatchObject({ response: { code: 'sequence_taken' } });
    expect(warned()).toEqual([LINE]);
    expect(sentWho(t)).toEqual([ANNA_ON, NOBODY]);
  });

  it('another send of the card landed meanwhile: that one is the answer', async () => {
    const t = teamCardBout({ members: MEMBERS });
    refuseInsert(t, SEQUENCE_TAKEN);
    refuseInsert(t, ANNA_GONE);
    const first = { ...cardOf(), card: 'yellow' };
    failCall(t.db.from, {
      table: 'match_penalties',
      verb: 'select',
      columns: '*',
      nth: 2,
      answer: { data: first, error: null },
    });

    await expect(t.send({ ...YELLOW, ...ANNA })).resolves.toEqual(first);

    expect(sentWho(t)).toEqual([ANNA_ON, NOBODY]);
  });

  it('the key of the bout is no stamp: refused after one insert', async () => {
    const t = teamCardBout({ members: MEMBERS });
    refuseInsert(t, keyGone('match_penalties_match_id_fkey'));

    const refused = await refusalOf(t.send({ ...YELLOW, ...ANNA }));

    expect(refused).toMatchObject({ response: { code: 'database_refused' } });
    expect(insertOf(t)).toEqual([]);
  });
});

describe('a team’s black card with a stamp', () => {
  it('forfeits as it does with none', async () => {
    const plain = teamCardBout();
    const stamped = teamCardBout({ members: MEMBERS });

    await plain.send(BLACK_CARD);
    await stamped.send({ ...BLACK_CARD, ...ANNA });

    expect(whoOf(stamped)).toEqual([{ team_slot_id: 'row-anna', position: 1 }]);
    const forfeits = written(stamped.db, 'match_forfeits', 'insert');
    expect(forfeits).toHaveLength(1);
    expect(forfeits).toEqual(written(plain.db, 'match_forfeits', 'insert'));
    expect(stamped.completion.onMatchCompleted).toHaveBeenCalledOnce();
  });

  it('sent again is the saved card, and its stamp is not read', async () => {
    const t = teamCardBout({
      members: MEMBERS,
      cards: [cardOf()],
      bout: { status: 'completed', end_reason: 'black_card', winner_team_id: 'team-blue' },
    });

    await expect(t.send({ ...BLACK_CARD, ...ANNA })).resolves.toEqual(cardOf());

    expect(insertOf(t)).toEqual([]);
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
  });
});
