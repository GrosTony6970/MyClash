import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { OwnWordsError } from '../../common/log-reason';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type ChainResult,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  ANNA,
  BEN,
  DAN,
  INCOMPLETE,
  LYON,
  LYON_ORDER,
  MARC,
  NOW,
  OTHER,
  PAIR,
  PARIS_ORDER,
  SKIP,
  SLOT_GONE,
  WIRE,
  deleteRow,
  pairRows,
  refusalOf,
  setup,
} from './orders.fixtures';

/**
 * A pad declares the orders of a team Match (0301, rulings 1252-1257, 1306). The real service over
 * the real over-Event guard and the member-row check; `record_match_orders` is a double of what
 * 0301 does. Lyon is red (Anna, Ben, Dan a Reserve), Paris is blue (Marc).
 */

/** The read of a pair, written out: the constant must not drift from what is asserted here. */
const ORDERS_READ =
  'id, match_id, team_id, place, position, team_slot_id, client_uuid, recorded_at, team_slots(person_id, persons(given_name, family_name))';

const ARGUMENTS = {
  p_client_uuid: PAIR,
  p_match_id: 'm1',
  p_orders: [LYON_ORDER, PARIS_ORDER],
  p_replaces: null,
  p_skip: false,
  p_by_user_id: null,
  p_staff_account_id: 'staff-1',
};
/** The pair the double stores, read back. */
const NEW = { orders: { ...WIRE, recordedAt: '2026-12-01T10:00:00.500Z' } };
const TWICE = {
  data: null,
  error: {
    code: '23505',
    message: 'duplicate key value violates unique constraint "match_orders_place_key"',
  },
};

let warned: () => string[];

beforeEach(() => {
  warned = warningsOf('DeclaredOrders');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a new pair', () => {
  it('is written by the one function, with its whole payload, and answered by name', async () => {
    const t = setup();

    await expect(t.send()).resolves.toEqual(NEW);

    expect(t.db.rpc.mock.calls).toEqual([['record_match_orders', ARGUMENTS]]);
    expect(t.db.writes).toEqual([]);
    expect(warned()).toEqual([]);
  });

  it('names every parameter of the function, and no other', async () => {
    const t = setup();

    await t.send();

    expect(Object.keys(t.calls()[0]!).sort()).toEqual(
      lastFunctionParams('record_match_orders').sort(),
    );
  });

  it('reads the replay by its pad id, the bout, the members and the answer by its bout', async () => {
    const t = setup();

    await t.send();

    // The replay, then the answer: one page of six rows, then an empty one.
    expect(selectsFor(t.db.from, 'match_orders')).toEqual(['match_id', ORDERS_READ, ORDERS_READ]);
    expect(filtersFor(t.db.from, 'match_orders', 'eq')).toEqual([
      ['client_uuid', PAIR],
      ['voided', false],
      ['voided', false],
    ]);
    expect(filtersFor(t.db.from, 'match_orders', 'in')).toEqual([
      ['match_id', ['m1']],
      ['match_id', ['m1']],
    ]);
    expect(filtersFor(t.db.from, 'match_orders', 'order')).toEqual([['id'], ['id']]);
    expect(filtersFor(t.db.from, 'match_orders', 'gt')).toEqual([['id', 'order-new-6']]);
    expect(filtersFor(t.db.from, 'match_orders', 'limit')).toEqual([[1000], [1000]]);
    // The over-Event guard's read, then the door's own.
    expect(selectsFor(t.db.from, 'matches')).toEqual([
      'id, phase_id',
      'id, locked_at, red_team_id, blue_team_id',
    ]);
    expect(filtersFor(t.db.from, 'matches', 'eq')).toEqual([
      ['id', 'm1'],
      ['id', 'm1'],
    ]);
    expect(selectsFor(t.db.from, 'team_slots')).toEqual(['id, team_id']);
    expect(filtersFor(t.db.from, 'team_slots', 'in')).toEqual([['id', [BEN, ANNA, DAN, MARC]]]);
  });

  it('of an account keeps the account', async () => {
    const t = setup();

    await t.send({}, { userId: 'u-1', canOverrideLocked: false });

    expect(t.calls()[0]).toEqual({ ...ARGUMENTS, p_by_user_id: 'u-1', p_staff_account_id: null });
  });

  it.each(['scheduled', 'running', 'completed'])(
    'is sent to the function on a %s bout',
    async (status) => {
      // "Started" is the function's to judge, under the bout's lock (Call 5).
      const t = setup({ bout: { status } });

      await expect(t.send()).resolves.toEqual(NEW);
    },
  );

  // Ruling 1306, Call 4: a reset cancels the fight, not the plan. No tap time, no reset read.
  it('tapped before a reset and sent after it is stored, and no reset is read', async () => {
    const t = setup({ resetAt: '2026-12-01T10:00:01.000Z' });

    await expect(t.send()).resolves.toEqual(NEW);

    expect(t.calls()).toEqual([ARGUMENTS]);
    expect(queriedTables(t.db.from)).not.toContain('match_events');
  });

  it('"Enter again" names the pair it replaces, which the function voids', async () => {
    const t = setup({ rows: pairRows(OTHER, 'm1', 'old') });

    await expect(t.send({ replaces: OTHER })).resolves.toEqual(NEW);

    expect(t.calls()).toEqual([{ ...ARGUMENTS, p_replaces: OTHER }]);
    expect(t.rows.filter((row) => row['voided'])).toHaveLength(6);
  });
});

describe('a skip ("Start without orders")', () => {
  it('sends no Order, reads no member, and answers no pair', async () => {
    const t = setup();

    await expect(t.send(SKIP)).resolves.toEqual({ orders: null });

    expect(t.calls()).toEqual([{ ...ARGUMENTS, p_orders: null, p_skip: true }]);
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
  });

  it('answers the pair the bout holds', async () => {
    const t = setup({ rows: pairRows(OTHER) });

    await expect(t.send(SKIP)).resolves.toEqual({ orders: { ...WIRE, clientUuid: OTHER } });
  });

  // The pad sends every optional field as an explicit null (`web-staff/src/offline/sync.ts`).
  it('with `teams: null` is a skip, and a pair with `skip: null` is a pair', async () => {
    const t = setup();

    await expect(t.send({ teams: null, skip: true })).resolves.toEqual({ orders: null });
    await expect(t.send({ clientUuid: OTHER, skip: null })).resolves.toMatchObject({
      orders: { clientUuid: OTHER },
    });

    expect(t.calls()).toEqual([
      { ...ARGUMENTS, p_orders: null, p_skip: true },
      { ...ARGUMENTS, p_client_uuid: OTHER },
    ]);
  });
});

describe('the member’s rows (Call 8)', () => {
  it.each([
    ['of the other team', MARC],
    ['nobody knows', 'e0000000-0000-4000-8000-0000000000ff'],
  ])('a row %s is cleared and logged by ids, and the number stays', async (_, teamSlotId) => {
    const t = setup();
    const lyon = {
      teamId: LYON,
      places: [{ position: 2, teamSlotId }, ...LYON_ORDER.places.slice(1)],
    };

    await t.send({ teams: [lyon, PARIS_ORDER] });

    const cleared = {
      teamId: LYON,
      places: [{ position: 2, teamSlotId: null }, ...LYON_ORDER.places.slice(1)],
    };
    expect(t.calls()).toEqual([{ ...ARGUMENTS, p_orders: [cleared, PARIS_ORDER] }]);
    expect(warned()).toEqual([
      `Match m1: number 2 of team ${LYON} names row ${teamSlotId}, not a row of that team: cleared`,
    ]);
  });

  it('of the blue team is judged against the blue team', async () => {
    const t = setup();

    await t.send();

    expect(t.calls()[0]!['p_orders']).toEqual([LYON_ORDER, PARIS_ORDER]);
    expect(warned()).toEqual([]);
  });

  it('deleted inside the call, before the commit: checked again, cleared, and sent once more', async () => {
    const t = setup({
      answers: [
        (_rows, slots) => {
          // A roster save deletes Anna's row while the call runs: the deferred key fails at commit.
          deleteRow(slots, ANNA);
          return SLOT_GONE;
        },
      ],
    });

    await expect(t.send()).resolves.toMatchObject({ orders: { clientUuid: PAIR } });

    const annaCleared = {
      teamId: LYON,
      places: [LYON_ORDER.places[0], { position: 1, teamSlotId: null }, LYON_ORDER.places[2]],
    };
    expect(t.calls()).toEqual([ARGUMENTS, { ...ARGUMENTS, p_orders: [annaCleared, PARIS_ORDER] }]);
    expect(filtersFor(t.db.from, 'team_slots', 'in')).toHaveLength(2);
    expect(warned()).toEqual([
      `Match m1: number 1 of team ${LYON} names row ${ANNA}, not a row of that team: cleared`,
      'Match m1: the row of a place has gone or moved since the check (match_orders_team_slot_id_fkey)',
    ]);
  });

  // Lyon's Order names Dan, a Reserve, at 3. The API's check finds his row; the roster save
  // deletes it before the function reads the rows itself: the function answers `orders_incomplete`.
  it('deleted after the check, before the call: checked again, cleared, and sent once more', async () => {
    const t = setup({
      answers: [
        (_rows, slots, write) => {
          deleteRow(slots, DAN);
          return write();
        },
      ],
    });

    await expect(t.send()).resolves.toMatchObject({ orders: { clientUuid: PAIR } });

    const danCleared = {
      teamId: LYON,
      places: [...LYON_ORDER.places.slice(0, 2), { position: 3, teamSlotId: null }],
    };
    expect(t.calls()).toEqual([ARGUMENTS, { ...ARGUMENTS, p_orders: [danCleared, PARIS_ORDER] }]);
    expect(t.rows.filter((row) => row['place'] === 3 && row['team_id'] === LYON)).toMatchObject([
      { position: 3, team_slot_id: null },
    ]);
    expect(warned()).toEqual([
      `Match m1: number 3 of team ${LYON} names row ${DAN}, not a row of that team: cleared`,
      'Match m1: the row of a place has gone or moved since the check (orders_incomplete)',
    ]);
  });

  it('a pair wrong in itself: checked again, nothing cleared, one call, and the 400 stands', async () => {
    const t = setup({ answers: [INCOMPLETE] });

    const error = await refusalOf(t.send());

    expect(problemOf(error)).toMatchObject({ statusCode: 400, code: 'orders_incomplete' });
    expect(t.calls()).toEqual([ARGUMENTS]);
    expect(filtersFor(t.db.from, 'team_slots', 'in')).toHaveLength(2);
    expect(warned()).toEqual([]);
  });

  it('two calls at most: a second row gone before the second call, and the 400 stands', async () => {
    const goneBeforeTheCall =
      (id: string) => (_rows: unknown, slots: SupabaseRow[], write: () => ChainResult) => {
        deleteRow(slots, id);
        return write();
      };
    const t = setup({ answers: [goneBeforeTheCall(DAN), goneBeforeTheCall(ANNA)] });

    const error = await refusalOf(t.send());

    expect(problemOf(error)).toMatchObject({ statusCode: 400, code: 'orders_incomplete' });
    expect(t.calls()).toHaveLength(2);
    expect(t.rows).toEqual([]);
  });

  it('the same key twice is a fault: a 500, and the pad sends again', async () => {
    const t = setup({ answers: [SLOT_GONE, SLOT_GONE] });

    const error = await refusalOf(t.send());

    expect(error).toEqual(
      new OwnWordsError('the call of record_match_orders: foreign_key_violation (23503)'),
    );
    expect(problemOf(error)).toMatchObject({ statusCode: 500 });
    expect(t.calls()).toHaveLength(2);
  });
});

describe('a pair sent again', () => {
  it('is the bout’s pair, read before anything else is asked, on an Event that is over too', async () => {
    const t = setup({ rows: pairRows(), eventStatus: 'completed', bout: { locked_at: NOW } });

    await expect(t.send()).resolves.toEqual({ orders: WIRE });

    expect(queriedTables(t.db.from)).toEqual(['match_orders', 'match_orders', 'match_orders']);
    expect(t.calls()).toEqual([]);
  });

  it('voided since by "Enter again" on another tablet: the bout’s pair now', async () => {
    const rows = [
      ...pairRows(PAIR, 'm1', 'mine').map((row) => ({ ...row, voided: true })),
      ...pairRows(OTHER),
    ];
    const t = setup({ rows });

    await expect(t.send()).resolves.toEqual({ orders: { ...WIRE, clientUuid: OTHER } });
    expect(t.calls()).toEqual([]);
  });

  it('twice at once: the second meets the first’s key, and is answered with it', async () => {
    const t = setup({
      answers: [
        (rows) => {
          rows.push(...pairRows());
          return TWICE;
        },
      ],
    });

    await expect(t.send()).resolves.toEqual({ orders: WIRE });
    expect(t.calls()).toHaveLength(1);
  });

  it('answered by the function as its own pair (Call 29): a 201 with that pair', async () => {
    const t = setup({
      answers: [
        (rows) => {
          rows.push(...pairRows());
          return { data: [{ id: 'order-1' }], error: null };
        },
      ],
    });

    await expect(t.send()).resolves.toEqual({ orders: WIRE });
  });
});

describe('another tablet’s pair', () => {
  it('stored first, meanwhile: this one is refused orders_already_declared, a 409', async () => {
    const t = setup({
      answers: [
        (rows) => {
          rows.push(...pairRows(OTHER));
          return TWICE;
        },
      ],
    });

    const { statusCode, code } = problemOf(await refusalOf(t.send()));

    expect({ statusCode, code }).toEqual({ statusCode: 409, code: 'orders_already_declared' });
  });

  it('stored before: the function refuses this one, and nothing is written', async () => {
    const t = setup({ rows: pairRows(OTHER) });
    const before = structuredClone(t.rows);

    const { statusCode, code } = problemOf(await refusalOf(t.send()));

    expect({ statusCode, code }).toEqual({ statusCode: 409, code: 'orders_already_declared' });
    expect(t.rows).toEqual(before);
  });
});
