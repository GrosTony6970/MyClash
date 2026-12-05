import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, LOST, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  LYON_ORDER,
  NANTES,
  NOW,
  PARIS_ORDER,
  SKIP,
  SUPER_ADMIN,
  WIRE,
  pairRows,
  refusalOf,
  setup,
  type Setup,
} from './orders.fixtures';

/**
 * Every answer of `POST matches/:id/orders` that its handler gives, as a pad receives it: T8's
 * words are written over this list. The answers given before the handler are held where the
 * line-up's are (`lineups.refusals.test.ts`'s header names them).
 */

const refusedBy = (code: string, message: string) => ({ data: null, error: { code, message } });

const answered = (statusCode: number, code: string) => ({ statusCode, code });
const NOT_A_SIDE = answered(400, 'orders_not_a_side');
const MATCH_GONE = answered(400, 'match_not_found');
const DATABASE_REFUSED = answered(400, 'database_refused');
const FAULT = answered(500, 'INTERNAL_SERVER_ERROR');

let warned: () => string[];

beforeEach(() => {
  warned = warningsOf('DeclaredOrders');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What the pad receives: the status and the code. */
const answerOf = async (sent: Promise<unknown>) => {
  const { statusCode, code } = problemOf(await refusalOf(sent));
  return { statusCode, code };
};

describe('refused before the call', () => {
  it.each<[string, Setup, Parameters<ReturnType<typeof setup>['send']>[0], object]>([
    ['the Event is over', { eventStatus: 'completed' }, {}, answered(409, 'event_results_frozen')],
    ['it is archived', { eventStatus: 'archived' }, {}, answered(409, 'event_results_frozen')],
    ['the bout is locked', { bout: { locked_at: NOW } }, {}, answered(400, 'match_locked')],
    [
      'a team is neither side',
      {},
      { teams: [LYON_ORDER, { ...PARIS_ORDER, teamId: NANTES }] },
      NOT_A_SIDE,
    ],
    ['one team is sent twice', {}, { teams: [LYON_ORDER, LYON_ORDER] }, NOT_A_SIDE],
    [
      'the bout is of Fighters',
      { bout: { red_team_id: null, blue_team_id: null } },
      {},
      NOT_A_SIDE,
    ],
    ['the bout has one team, a skip too', { bout: { blue_team_id: null } }, SKIP, NOT_A_SIDE],
    [
      'its id is the id of another bout’s pair',
      { rows: pairRows(undefined, 'm2') },
      {},
      answered(400, 'entry_id_taken'),
    ],
    ['the bout is gone', { bout: { id: 'another bout' } }, {}, MATCH_GONE],
  ])('%s: the function is not called', async (_, s, body, answer) => {
    const t = setup(s);
    const before = structuredClone(t.rows);

    expect(await answerOf(t.send(body))).toEqual(answer);

    expect(t.calls()).toEqual([]);
    expect(t.rows).toEqual(before);
    expect(warned()).toEqual([]);
  });

  it('the bout goes between the guard’s read and the door’s: gone too', async () => {
    const t = setup();
    failCall(t.db.from, {
      table: 'matches',
      verb: 'select',
      columns: 'id, locked_at, red_team_id, blue_team_id',
      answer: { data: null, error: null },
    });

    expect(await answerOf(t.send())).toEqual(MATCH_GONE);
    expect(t.calls()).toEqual([]);
  });

  it('a locked bout takes the pair of a caller who may pass the lock', async () => {
    const t = setup({ bout: { locked_at: NOW } });

    await t.send({}, { userId: 'u-editor', canOverrideLocked: true });

    expect(t.calls()).toHaveLength(1);
  });

  it('an Event that is over takes the pair of a super admin alone', async () => {
    const s: Setup = { eventStatus: 'completed' };
    const [admin, editor] = [setup(s), setup(s)];

    await admin.send({}, { userId: SUPER_ADMIN, canOverrideLocked: true });
    expect(admin.calls()).toHaveLength(1);

    const sent = editor.send({}, { userId: 'u-editor', canOverrideLocked: true });
    expect(await answerOf(sent)).toEqual(answered(409, 'event_results_frozen'));
    expect(editor.calls()).toEqual([]);
  });

  it('the refusals are asked in their order: the Event, the lock, the sides', async () => {
    const codes: unknown[] = [];
    for (const s of [
      { eventStatus: 'completed', bout: { locked_at: NOW, red_team_id: null } },
      { bout: { locked_at: NOW, red_team_id: null } },
      { bout: { red_team_id: null } },
    ]) {
      codes.push((await answerOf(setup(s).send())).code);
    }

    expect(codes).toEqual(['event_results_frozen', 'match_locked', 'orders_not_a_side']);
  });
});

describe('refused by the function', () => {
  it.each<[string, Setup['answers'], object]>([
    [
      'another pair is live',
      [refusedBy('P0001', 'orders_already_declared: the orders of this bout are already declared')],
      answered(409, 'orders_already_declared'),
    ],
    [
      'the bout has started',
      [refusedBy('P0001', 'orders_bout_started: the bout has started; its orders stay')],
      answered(409, 'orders_bout_started'),
    ],
    [
      'the teams left since the check',
      [refusedBy('23514', 'orders_not_a_side: the bout has not two teams')],
      NOT_A_SIDE,
    ],
    [
      'a team’s order is not whole',
      [refusedBy('23514', "orders_incomplete: a team's order is not each of its numbers once")],
      answered(400, 'orders_incomplete'),
    ],
    [
      'the bout is gone',
      [refusedBy('P0001', 'match_not_found: the bout no longer exists')],
      MATCH_GONE,
    ],
    ['another check', [refusedBy('23514', 'match_orders_place_check')], DATABASE_REFUSED],
    ['another raise', [refusedBy('P0001', 'something else')], DATABASE_REFUSED],
    [
      'its words under another code',
      [refusedBy('22003', 'orders_incomplete: a team')],
      DATABASE_REFUSED,
    ],
    ['the team is deleted', [refusedBy('23503', 'match_orders_team_id_fkey')], DATABASE_REFUSED],
  ])('%s', async (_, answers, answer) => {
    const t = setup({ answers });

    expect(await answerOf(t.send())).toEqual(answer);

    expect(t.calls()).toHaveLength(1);
    expect(t.rows).toEqual([]);
  });
});

/** A 5xx is no verdict: the pad keeps the pair and sends it again, with the same `clientUuid`. */
describe('a fault, then the same pair sent again', () => {
  it('the connection goes after the write landed: a 500, and the second send is the pair', async () => {
    const t = setup({
      answers: [
        (rows) => {
          rows.push(...pairRows());
          return LOST;
        },
      ],
    });

    const error = await refusalOf(t.send());
    expect(error).toEqual(new OwnWordsError(lostOf('the call of record_match_orders')));
    expect(problemOf(error)).toMatchObject(FAULT);

    await expect(t.send()).resolves.toEqual({ orders: WIRE });
    expect(t.calls()).toHaveLength(1);
  });

  it.each<[string, Parameters<typeof failCall>[1], unknown]>([
    [
      'the replay',
      { table: 'match_orders', verb: 'select', columns: 'match_id' },
      new OwnWordsError(lostOf('the read of match_orders')),
    ],
    [
      'the Event',
      { table: 'events', verb: 'select' },
      new OwnWordsError(lostOf('the read of events')),
    ],
    [
      'the bout',
      { table: 'matches', verb: 'select', nth: 2 },
      new OwnWordsError(lostOf('the read of matches')),
    ],
    [
      'the members’ rows',
      { table: 'team_slots', verb: 'select' },
      new OwnWordsError(lostOf('the read of team_slots')),
    ],
  ])(
    'the read of %s fails: a 500, nothing written, the second send is taken',
    async (_, call, thrown) => {
      const t = setup();
      const failed = failCall(t.db.from, call);

      const error = await refusalOf(t.send());
      expect(error).toEqual(thrown);
      expect(problemOf(error)).toMatchObject(FAULT);
      expect(failed()).toBe(true);
      expect(t.calls()).toEqual([]);

      await expect(t.send()).resolves.toMatchObject({ orders: { clientUuid: expect.any(String) } });
    },
  );

  it('the read of the answer fails after the write: a 500, and the second send is the pair', async () => {
    const t = setup();
    failCall(t.db.from, {
      table: 'match_orders',
      verb: 'select',
      columns:
        'id, match_id, team_id, place, position, team_slot_id, client_uuid, recorded_at, team_slots(person_id, persons(given_name, family_name))',
    });

    const error = await refusalOf(t.send());
    expect(error).toEqual(new OwnWordsError(lostOf('the read of match_orders')));
    expect(problemOf(error)).toMatchObject(FAULT);
    expect(t.calls()).toHaveLength(1);

    await expect(t.send()).resolves.toMatchObject({ orders: { clientUuid: expect.any(String) } });
    expect(t.calls()).toHaveLength(1);
  });

  // A 400 would be a verdict, and the pad would hold a pair the server has.
  it.each([
    ['of the replay', 'match_id'],
    [
      'of the answer',
      'id, match_id, team_id, place, position, team_slot_id, client_uuid, recorded_at, team_slots(person_id, persons(given_name, family_name))',
    ],
  ])('a read %s that the database REFUSES is a 500 too', async (_, columns) => {
    const t = setup();
    const answer = refusedBy('22P02', 'invalid input syntax for type uuid: "x"');
    failCall(t.db.from, { table: 'match_orders', verb: 'select', columns, answer } as FailingCall);

    const error = await refusalOf(t.send());

    expect(error).toEqual(
      new OwnWordsError('the read of match_orders: invalid_text_representation (22P02)'),
    );
    expect(problemOf(error)).toMatchObject(FAULT);
  });

  it('a stored pair is never read as "not stored": the refusal below is not reached', async () => {
    const t = setup({ rows: pairRows(), eventStatus: 'completed' });
    failCall(t.db.from, { table: 'match_orders', verb: 'select', columns: 'match_id' });

    expect(await answerOf(t.send())).toEqual(FAULT);
  });
});
