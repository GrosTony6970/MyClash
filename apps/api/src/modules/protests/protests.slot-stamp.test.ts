import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { BLUE, PAD, TEAM_BLUE, TEAM_OTHER, TEAM_RED, dto, setup } from './protests.fixtures';

/**
 * A protest of a team records who was on the piste for it (ruling 1184), as a card does: the
 * member's row of the team and the number. Anna holds Slot 1 of the red team, Chloé is its Reserve,
 * Ben left it (his row is retired). Marc is of the blue team.
 */
const MEMBERS = [
  { id: 'row-anna', team_id: TEAM_RED, position: 1 },
  { id: 'row-chloe', team_id: TEAM_RED, position: null },
  { id: 'row-ben', team_id: TEAM_RED, position: 2, retired_at: '2026-11-16T10:00:00Z' },
  { id: 'row-marc', team_id: TEAM_BLUE, position: 1 },
];
const ANNA = { stamp: { teamSlotId: 'row-anna', position: 1 } };
const NOBODY = { team_slot_id: null, position: null };

const keyGone = (key: string) => ({
  data: null,
  error: {
    code: '23503',
    message: `insert or update on table "match_protests" violates foreign key constraint "${key}"`,
  },
});
const SEQUENCE_TAKEN = {
  data: null,
  error: {
    code: '23505',
    message:
      'duplicate key value violates unique constraint "match_protests_match_id_sequence_key"',
  },
};

const whoIn = (row: Record<string, unknown>) => ({
  team_slot_id: row['team_slot_id'],
  position: row['position'],
});

/** The red team of the team bout protests, unless the body says otherwise. */
function pad(s: Parameters<typeof setup>[0] = { members: MEMBERS }, matchId = 'm-team') {
  const { db, service } = setup(s);
  const send = (over: object = {}) =>
    service.createProtest(
      matchId,
      dto({ registrationId: undefined, teamId: TEAM_RED, ...over }),
      PAD,
    );
  const inserted = () =>
    writesTo(db, 'match_protests').map((write) => write.row as Record<string, unknown>);
  const who = () => inserted().map(whoIn);
  return { db, send, inserted, who };
}
type Pad = ReturnType<typeof pad>;

const refuseInsert = (t: Pad, answer: ReturnType<typeof keyGone>) =>
  failCall(t.db.from, { table: 'match_protests', verb: 'insert', answer });
/** The stamp of every insert sent, one the database refused included. */
const sentWho = (t: Pad) =>
  filtersFor(t.db.from, 'match_protests', 'insert').map(([row]) =>
    whoIn(row as Record<string, unknown>),
  );
const refusalOf = (sent: Promise<unknown>) =>
  sent.then(
    () => null,
    (error: unknown) => error,
  );

let warned: () => string[];

beforeEach(() => {
  vi.restoreAllMocks();
  warned = warningsOf('SlotStamps');
});

describe('a protest records who was on', () => {
  it('a pad of before: the row as it was, a null stamp, and no read of team_slots', async () => {
    const t = pad({});

    await t.send();

    expect(t.inserted()).toEqual([
      {
        client_uuid: 'p-uuid-1',
        match_id: 'm-team',
        tournament_id: 'tournament-1',
        registration_id: null,
        team_id: TEAM_RED,
        sequence: 7,
        round_number: 2,
        clock_time_ms: null,
        occurred_at: '2026-11-17T10:00:00Z',
        by_user_id: null,
        staff_account_id: 'staff-1',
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
      'Marc, when the blue team protests',
      { teamId: TEAM_BLUE, stamp: { teamSlotId: 'row-marc', position: 1 } },
      { team_slot_id: 'row-marc', position: 1 },
    ],
    ['nobody: null', { stamp: null }, NOBODY],
  ])('%s', async (_, body, who) => {
    const t = pad();

    await t.send(body);

    expect(t.who()).toEqual([who]);
    expect(warned()).toEqual([]);
  });

  it('the row is read by its id, with its team', async () => {
    const t = pad();

    await t.send(ANNA);

    expect(selectsFor(t.db.from, 'team_slots')).toEqual(['id, team_id']);
    expect(filtersFor(t.db.from, 'team_slots', 'in')).toEqual([['id', ['row-anna']]]);
  });
});

describe('a stamp that is wrong is cleared, and the protest is saved', () => {
  it.each<[string, string, object, string]>([
    [
      'Marc, when the red team protests',
      'm-team',
      { stamp: { teamSlotId: 'row-marc', position: 1 } },
      `red stamp is not kept as sent (row row-marc, number 1): not a row of team ${TEAM_RED}`,
    ],
    [
      'Anna, when the blue team protests',
      'm-team',
      { teamId: TEAM_BLUE, ...ANNA },
      `blue stamp is not kept as sent (row row-anna, number 1): not a row of team ${TEAM_BLUE}`,
    ],
    [
      'the number 11',
      'm-team',
      { stamp: { teamSlotId: 'row-anna', position: 11 } },
      'red stamp is not kept as sent (row row-anna, number 11): no number of a team',
    ],
    [
      'a Fighter’s protest',
      'm1',
      { teamId: undefined, registrationId: BLUE, ...ANNA },
      'blue stamp is not kept as sent (row row-anna, number 1): no team was found on that side',
    ],
  ])('%s', async (_, matchId, body, why) => {
    const t = pad(undefined, matchId);

    await expect(t.send(body)).resolves.toMatchObject({ id: 'protest-new' });

    expect(t.who()).toEqual([NOBODY]);
    expect(warned()).toEqual([`Match ${matchId}: the ${why}`]);
  });

  it('a read of team_slots that fails is a fault, and nothing is inserted', async () => {
    const t = pad();
    const failed = failCall(t.db.from, { table: 'team_slots', verb: 'select' });

    expect(await refusalOf(t.send(ANNA))).toEqual(
      new OwnWordsError(lostOf('the read of team_slots')),
    );

    expect(failed()).toBe(true);
    expect(t.inserted()).toEqual([]);
  });

  it('a team that is no side of the bout is refused before any read of a stamp', async () => {
    const t = pad();

    const refused = await refusalOf(t.send({ ...ANNA, teamId: TEAM_OTHER }));

    expect(refused).toMatchObject({ response: { code: 'not_a_side' } });
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
    expect(warned()).toEqual([]);
  });
});

describe('a row deleted between the check and the insert', () => {
  const ANNA_GONE = keyGone('match_protests_team_slot_id_fkey');
  const ANNA_ON = { team_slot_id: 'row-anna', position: 1 };
  const LINE =
    'Match m-team: the row of a stamp was deleted (match_protests_team_slot_id_fkey): ' +
    JSON.stringify(ANNA_ON);

  it('the protest is inserted again, its stamp cleared', async () => {
    const t = pad();
    refuseInsert(t, ANNA_GONE);

    await expect(t.send(ANNA)).resolves.toMatchObject({ id: 'protest-new' });

    expect(t.who()).toEqual([NOBODY]);
    expect(warned()).toEqual([LINE]);
  });

  it('its number is taken meanwhile: sequence_taken, as today', async () => {
    const t = pad();
    refuseInsert(t, SEQUENCE_TAKEN);
    refuseInsert(t, ANNA_GONE);

    const refused = await refusalOf(t.send(ANNA));

    expect(refused).toMatchObject({ response: { code: 'sequence_taken' } });
    expect(warned()).toEqual([LINE]);
    expect(sentWho(t)).toEqual([ANNA_ON, NOBODY]);
  });

  it('another send of the protest landed meanwhile: that one is the answer', async () => {
    const t = pad();
    refuseInsert(t, SEQUENCE_TAKEN);
    refuseInsert(t, ANNA_GONE);
    const first = { id: 'protest-first', client_uuid: 'p-uuid-1', match_id: 'm-team' };
    failCall(t.db.from, {
      table: 'match_protests',
      verb: 'select',
      columns: '*',
      nth: 2,
      answer: { data: first, error: null },
    });

    await expect(t.send(ANNA)).resolves.toEqual(first);

    expect(sentWho(t)).toEqual([ANNA_ON, NOBODY]);
  });

  it('the key of the bout is no stamp: refused after one insert', async () => {
    const t = pad();
    refuseInsert(t, keyGone('match_protests_match_id_fkey'));

    const refused = await refusalOf(t.send(ANNA));

    expect(refused).toMatchObject({ response: { code: 'database_refused' } });
    expect(t.inserted()).toEqual([]);
  });
});

describe('a protest sent again', () => {
  it('is the saved one: its stamp stays, and the new one is not read', async () => {
    const saved = { id: 'protest-1', client_uuid: 'p-uuid-1', match_id: 'm-team', ...NOBODY };
    const t = pad({ members: MEMBERS, protests: { rows: [saved] } });

    await expect(t.send(ANNA)).resolves.toEqual(saved);

    expect(t.db.writes).toEqual([]);
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
  });
});
