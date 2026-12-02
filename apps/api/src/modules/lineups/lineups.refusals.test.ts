import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, LOST, lostOf, type FailingCall } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import type { SupabaseRow } from '../../common/testing/supabase-chain';
import {
  LINEUP_SELECT,
  NANTES,
  NOW,
  SUPER_ADMIN,
  WIRE,
  refusalOf,
  setup,
  stored,
  type Setup,
} from './lineups.fixtures';

/**
 * Every answer of `POST matches/:id/lineups` that its handler gives, as a pad receives it (the 2a
 * plan, call 14): 2b's words are written over this list. The answers given before the handler are
 * held elsewhere: the 401 by `staff.service.authorize.test.ts`, the 403s by
 * `queued-score.over-event.test.ts`, `read_only_mode` by `read-only.interceptor.test.ts`, and the
 * 404 of a gone bout by `staff.service.authorize.test.ts` (`match_not_found`, for both callers).
 */

const refusedBy = (code: string, message: string) => ({ data: null, error: { code, message } });
const NOT_A_SIDE = refusedBy('23514', 'lineup_not_a_side: the team is not a side of the bout');
const BOUT_GONE = refusedBy('P0001', 'match_not_found: the bout no longer exists');
const SLOT_GONE = refusedBy(
  '23503',
  'insert or update on table "match_lineups" violates foreign key constraint "match_lineups_team_slot_id_fkey"',
);
const TWICE = refusedBy(
  '23505',
  'duplicate key value violates unique constraint "match_lineups_client_uuid_key"',
);

const answered = (statusCode: number, code: string) => ({ statusCode, code });
const LINEUP_NOT_A_SIDE = answered(400, 'lineup_not_a_side');
const MATCH_GONE = answered(400, 'match_not_found');
const DATABASE_REFUSED = answered(400, 'database_refused');

let warned: () => string[];

beforeEach(() => {
  warned = warningsOf('SlotStamps');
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

describe('refused before the write', () => {
  it.each<[string, Setup, Parameters<ReturnType<typeof setup>['send']>[0], object]>([
    ['the Event is over', { eventStatus: 'completed' }, {}, answered(409, 'event_results_frozen')],
    ['it is archived', { eventStatus: 'archived' }, {}, answered(409, 'event_results_frozen')],
    ['the bout is locked', { bout: { locked_at: NOW } }, {}, answered(400, 'match_locked')],
    ['the team is neither side', {}, { teamId: NANTES }, LINEUP_NOT_A_SIDE],
    [
      'the bout is of Fighters',
      { bout: { red_team_id: null, blue_team_id: null } },
      {},
      LINEUP_NOT_A_SIDE,
    ],
    [
      'the tap is two days old',
      {},
      { occurredAt: '2026-11-29T13:00:00Z', sentAt: '2026-12-01T13:00:00Z' },
      answered(409, 'clock_press_too_old'),
    ],
    [
      'the tap is a second over a day old',
      {},
      { occurredAt: '2026-11-30T12:59:59Z', sentAt: '2026-12-01T13:00:00Z' },
      answered(409, 'clock_press_too_old'),
    ],
    [
      'the tap is from before the last reset',
      { resetAt: '2026-12-01T09:59:56.000Z' },
      {},
      answered(409, 'scored_before_reset'),
    ],
    [
      'its id is the id of another bout’s line-up',
      { rows: [stored({ match_id: 'm2' })] },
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

  it('a tap two days old never overwrites the real later tap of its turn', async () => {
    const ben = stored({ client_uuid: 'another tap' });
    const t = setup({ rows: [ben] });

    await answerOf(t.send({ occurredAt: '2026-11-29T13:00:00Z', sentAt: '2026-12-01T13:00:00Z' }));

    expect(t.calls()).toEqual([]);
    expect(t.rows).toEqual([ben]);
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

  it('a locked bout takes the tap of a caller who may pass the lock', async () => {
    const t = setup({ bout: { locked_at: NOW } });

    await t.send({}, { userId: 'u-editor', canOverrideLocked: true });

    expect(t.calls()).toHaveLength(1);
  });

  it('an Event that is over takes the tap of a super admin alone', async () => {
    const s: Setup = { eventStatus: 'completed' };
    const [admin, editor] = [setup(s), setup(s)];

    await admin.send({}, { userId: SUPER_ADMIN, canOverrideLocked: true });
    expect(admin.calls()).toHaveLength(1);

    const sent = editor.send({}, { userId: 'u-editor', canOverrideLocked: true });
    expect(await answerOf(sent)).toEqual(answered(409, 'event_results_frozen'));
    expect(editor.calls()).toEqual([]);
  });

  // Call 2, the other half of the replay of an overwritten tap: nothing is lost, the later tap won.
  it('a replay of an overwritten tap, on a locked bout: refused, the stored row untouched', async () => {
    const ben = stored({ client_uuid: 'another tap' });
    const t = setup({ rows: [ben], bout: { locked_at: NOW } });
    const before = structuredClone(t.rows);

    expect(await answerOf(t.send())).toEqual(answered(400, 'match_locked'));

    expect(t.calls()).toEqual([]);
    expect(t.rows).toEqual(before);
  });

  it('the refusals are asked in their order: the Event, the lock, the side, the age, the reset', async () => {
    const s: Setup = {
      eventStatus: 'completed',
      bout: { locked_at: NOW, red_team_id: null },
      resetAt: NOW,
    };
    const old = { occurredAt: '2026-11-29T13:00:00Z', sentAt: '2026-12-01T13:00:00Z' };
    const codes: unknown[] = [];
    for (const { over, body } of [
      { over: {}, body: old },
      { over: { eventStatus: 'running' }, body: old },
      { over: { eventStatus: 'running', bout: { red_team_id: null } }, body: old },
      { over: { eventStatus: 'running', bout: {} }, body: old },
      { over: { eventStatus: 'running', bout: {} }, body: {} },
    ]) {
      codes.push((await answerOf(setup({ ...s, ...over }).send(body))).code);
    }

    expect(codes).toEqual([
      'event_results_frozen',
      'match_locked',
      'lineup_not_a_side',
      'clock_press_too_old',
      'scored_before_reset',
    ]);
  });
});

describe('refused by the function', () => {
  it.each<[string, Setup['answers'], object, number]>([
    ['the team left since the check', [NOT_A_SIDE], LINEUP_NOT_A_SIDE, 1],
    ['the same, on the second call', [SLOT_GONE, NOT_A_SIDE], LINEUP_NOT_A_SIDE, 2],
    ['the bout is gone', [BOUT_GONE], MATCH_GONE, 1],
    ['the same, on the second call', [SLOT_GONE, BOUT_GONE], MATCH_GONE, 2],
    ['another check', [refusedBy('23514', 'match_lineups_turn_check')], DATABASE_REFUSED, 1],
    ['another raise', [refusedBy('P0001', 'something else')], DATABASE_REFUSED, 1],
    [
      'its words under another code',
      [refusedBy('22003', NOT_A_SIDE.error.message)],
      DATABASE_REFUSED,
      1,
    ],
    [
      'the team is deleted',
      [refusedBy('23503', 'match_lineups_team_id_fkey')],
      DATABASE_REFUSED,
      1,
    ],
    ['the row of nobody, twice', [SLOT_GONE, SLOT_GONE], DATABASE_REFUSED, 2],
    ['an id taken by a row not there any more', [TWICE], DATABASE_REFUSED, 1],
  ])('%s', async (_, answers, answer, calls) => {
    const t = setup({ answers });

    expect(await answerOf(t.send())).toEqual(answer);

    expect(t.calls()).toHaveLength(calls);
    expect(t.rows).toEqual([]);
  });

  it('the same tap twice at once, the first one’s row voided: the second is answered with it', async () => {
    const t = setup({
      answers: [
        (rows) => {
          rows.push(stored({ voided: true }));
          return TWICE;
        },
      ],
    });

    await expect(t.send()).resolves.toEqual({ ...WIRE, voided: true });

    expect(t.calls()).toHaveLength(1);
  });

  it('the same id saved meanwhile for another bout is refused', async () => {
    const t = setup({
      answers: [
        (rows) => {
          rows.push(stored({ match_id: 'm2' }));
          return TWICE;
        },
      ],
    });

    expect(await answerOf(t.send())).toEqual(answered(400, 'entry_id_taken'));
  });
});

/** A 5xx is no verdict: the pad keeps the row and sends it again, with the same `clientUuid`. */
describe('a fault, then the same tap sent again', () => {
  const FAULT = answered(500, 'INTERNAL_SERVER_ERROR');
  const landed = (rows: SupabaseRow[]) => rows.push(stored());

  it.each<[string, Setup, (t: ReturnType<typeof setup>) => unknown, unknown]>([
    [
      'the connection goes after the write landed',
      {
        answers: [
          (rows) => {
            landed(rows);
            return LOST;
          },
        ],
      },
      () => undefined,
      new OwnWordsError(lostOf('the call of record_match_lineup')),
    ],
    [
      'the function answers no row, which cannot happen',
      {
        answers: [
          (rows) => {
            landed(rows);
            return { data: [], error: null };
          },
        ],
      },
      () => undefined,
      new Error('No line-up of match m1 was answered'),
    ],
    [
      'the read of the answer fails',
      {
        answers: [
          (rows) => {
            landed(rows);
            return { data: [{ id: 'lineup-1' }], error: null };
          },
        ],
      },
      (t) => failCall(t.db.from, { table: 'match_lineups', verb: 'select', nth: 2 }),
      new OwnWordsError(lostOf('the read of match_lineups')),
    ],
    [
      'the answer’s row is gone',
      {
        answers: [
          (rows) => {
            landed(rows);
            return { data: [{ id: 'lineup-gone' }], error: null };
          },
        ],
      },
      () => undefined,
      new OwnWordsError('the read of match_lineups: not_exactly_one_row (PGRST116)'),
    ],
  ])('%s: a 500, and the second send is the saved row', async (_, s, fail, thrown) => {
    const t = setup(s);
    fail(t);

    const error = await refusalOf(t.send());
    expect(error).toEqual(thrown);
    expect(problemOf(error)).toMatchObject(FAULT);

    await expect(t.send()).resolves.toEqual(WIRE);
    expect(t.calls()).toHaveLength(1);
  });

  it.each<[string, Parameters<typeof failCall>[1], unknown]>([
    [
      'the replay',
      { table: 'match_lineups', verb: 'select', columns: LINEUP_SELECT },
      new OwnWordsError(lostOf('the read of match_lineups')),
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
      'the resets',
      { table: 'match_events', verb: 'select' },
      new Error(`Could not read the resets of bout m1: ${LOST.error.message}`),
    ],
    [
      'the member’s row',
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

      await expect(t.send()).resolves.toEqual({ ...WIRE, id: 'lineup-new' });
    },
  );

  // A 400 would be a verdict, and the pad would hold a line-up the server has.
  it.each([
    ['of the replay', 1],
    ['of the answer', 2],
  ])('a read %s that the database REFUSES is a 500 too', async (_, nth) => {
    const t = setup();
    const answer = refusedBy('22P02', 'invalid input syntax for type uuid: "x"');
    failCall(t.db.from, { table: 'match_lineups', verb: 'select', nth, answer } as FailingCall);

    const error = await refusalOf(t.send());

    expect(error).toEqual(
      new OwnWordsError('the read of match_lineups: invalid_text_representation (22P02)'),
    );
    expect(problemOf(error)).toMatchObject(FAULT);
  });

  it('a saved row is never read as "not saved": the refusal below is not reached', async () => {
    const t = setup({ rows: [stored()], eventStatus: 'completed' });
    failCall(t.db.from, { table: 'match_lineups', verb: 'select' });

    expect(await answerOf(t.send())).toEqual(FAULT);
  });
});
