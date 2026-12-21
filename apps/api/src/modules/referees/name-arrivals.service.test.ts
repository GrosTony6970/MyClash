/**
 * The worker's check of the names that entered a bout: read the notes, judge, swap, forget the notes.
 * The board is a double that answers from the swaps made so far, as the real one reads the Event
 * again; what the board decides is `assignment-board.next-clash.test.ts`'s, and what the database
 * function does is `scripts/lib/referee-duty-swap-probe.mjs`'s.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { filtersFor, scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import * as sentry from '../../common/observability/sentry';
import {
  answers,
  bout,
  build,
  forgotten,
  nextClash,
  note,
  NOW,
  plan,
  startClean,
  swaps,
  upsertsOf,
} from './name-arrivals.fixtures';
import { tellArrivalCheckFailed, tellRefereeChanges } from './referee-change-notice';

// Who is told, and what, has its own test (`referee-change-notice.test.ts`).
vi.mock('./referee-change-notice', () => ({
  tellArrivalCheckFailed: vi.fn(async () => undefined),
  tellRefereeChanges: vi.fn(async () => undefined),
}));

describe('NameArrivalsService', () => {
  let warnings: () => string[];

  beforeEach(() => {
    startClean();
    vi.mocked(tellRefereeChanges).mockReset();
    vi.mocked(tellArrivalCheckFailed).mockReset();
    warnings = warningsOf('NameArrivalsService');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('swaps the duty with every argument of the function, then forgets the note', async () => {
    const { db, service } = build([note('n1')]);
    nextClash
      .mockResolvedValueOnce(plan('r1', { personId: 'maya', dutyRowIds: ['r2'] }))
      .mockResolvedValueOnce(null);

    await service.runOnce();

    expect(nextClash.mock.calls[0]![0]).toBe('e1');
    expect(nextClash.mock.calls[0]![1]).toEqual([
      { personId: 'paul', matchIds: new Set(['semi-1']), knownIn: new Set() },
    ]);
    expect(db.rpc.mock.calls).toEqual([
      [
        'replace_referee_duty',
        {
          p_event_id: 'e1',
          p_row_ids: ['r1'],
          p_person_id: 'maya',
          p_seen_row_ids: ['r2'],
          p_cause: 'fights-in-it',
          p_unit_name: 'Sabre · Semi-final 1',
          p_no_place: false,
        },
      ],
    ]);
    expect(Object.keys(swaps(db)[0]!)).toEqual(lastFunctionParams('replace_referee_duty'));
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('reads the notes whose time has come, oldest first, 500 at most', async () => {
    const { db, service } = build([
      note('n1'),
      note('later', { next_try_at: '2026-12-13T10:00:05.000Z' }),
    ]);
    nextClash.mockResolvedValue(null);
    await service.runOnce();
    expect(selectsFor(db.from, 'bout_name_arrivals')[0]).toBe(
      'id, event_id, match_id, registration_id, team_id, person_id, attempts, already_in_pool',
    );
    expect(filtersFor(db.from, 'bout_name_arrivals', 'lte')).toEqual([
      ['next_try_at', NOW.toISOString()],
    ]);
    expect(filtersFor(db.from, 'bout_name_arrivals', 'order')[0]?.[0]).toBe('next_try_at');
    expect(filtersFor(db.from, 'bout_name_arrivals', 'limit')).toEqual([[500]]);
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('asks the board for nobody whose name left the bout again: the note just goes', async () => {
    const { db, service } = build([note('n1')], { matches: [bout('semi-1', 'reg-lena')] });
    await service.runOnce();
    expect(nextClash).not.toHaveBeenCalled();
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('does not load the board for people who referee nothing in the Event', async () => {
    const { db, service } = build([note('n1')], {
      referee_assignments: [{ id: 'r9', event_id: 'e2', person_id: 'paul' }],
    });
    await service.runOnce();
    expect(nextClash).not.toHaveBeenCalled();
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('judges again after each swap: two arrivals never give one person two duties', async () => {
    const { db, service } = build([
      note('n1'),
      note('n2', { match_id: 'semi-2', registration_id: 'reg-lena' }),
    ]);
    // The board sees Maya busy once the first swap is written.
    nextClash.mockImplementation(async () => {
      const done = swaps(db);
      if (done.length === 0) return plan('r1');
      if (done.length === 1) return plan('r5', { personId: 'tom', dutyRowIds: [] });
      return null;
    });
    await service.runOnce();
    expect(swaps(db).map((args) => [args?.['p_row_ids'], args?.['p_person_id']])).toEqual([
      [['r1'], 'maya'],
      [['r5'], 'tom'],
    ]);
  });

  it('leaves the place empty when nobody is free', async () => {
    const { db, service } = build([note('n1')]);
    nextClash.mockResolvedValueOnce(plan('r1', null)).mockResolvedValueOnce(null);
    await service.runOnce();
    expect(swaps(db)[0]).toMatchObject({
      p_person_id: null,
      p_seen_row_ids: [],
      p_no_place: false,
    });
  });

  it('stores the cause when no place takes the role any more: nobody replaces them (ruling 1075)', async () => {
    const { db, service } = build([note('n1')]);
    nextClash.mockResolvedValueOnce(plan('r1', 'no_place')).mockResolvedValueOnce(null);
    await service.runOnce();
    expect(swaps(db)[0]).toMatchObject({ p_person_id: null, p_seen_row_ids: [], p_no_place: true });
  });

  it('stores a started duty once, leaves it, and does not ask about it again', async () => {
    const { db, service } = build([note('n1')]);
    nextClash.mockImplementation(async (_event, _arrivals, handled) =>
      handled.has('r1') ? null : plan('r1', 'started'),
    );
    await service.runOnce();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(upsertsOf(db).map((write) => write.row)).toEqual([
      {
        event_id: 'e1',
        leaving_person_id: 'paul',
        taking_person_id: null,
        outcome: 'started',
        cause: 'fights-in-it',
        unit_name: 'Sabre · Semi-final 1',
        first_row_id: 'r1',
        was_locked: false,
      },
    ]);
    const stored = db.from.mock.results.flatMap(({ value }) => value.upsert.mock.calls);
    expect(stored.map(([, options]) => options)).toEqual([
      { onConflict: 'first_row_id,outcome', ignoreDuplicates: true },
    ]);
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('judges again when the duty or the person moved meanwhile', async () => {
    const { db, service } = build([note('n1')]);
    answers.push('stale', 'done');
    nextClash
      .mockResolvedValueOnce(plan('r1'))
      .mockResolvedValueOnce(plan('r1', { personId: 'tom', dutyRowIds: [] }))
      .mockResolvedValueOnce(null);
    await service.runOnce();
    expect(swaps(db).map((args) => args?.['p_person_id'])).toEqual(['maya', 'tom']);
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('stops after 200 duties, keeps the notes and goes on at the next try', async () => {
    const { db, service } = build([note('n1')]);
    let n = 0;
    nextClash.mockImplementation(async () => plan(`r${(n += 1)}`));
    await service.runOnce();
    expect(db.rpc).toHaveBeenCalledTimes(200);
    expect(forgotten(db)).toEqual([]);
    expect(warnings()[0]).toContain('200 referee duties changed in one check');
  });

  it('gives a duty up after three refusals, keeps the note and counts one failure', async () => {
    const { db, service } = build([note('n1')]);
    answers.push('stale', 'gone', 'stale');
    nextClash.mockImplementation(async (_event, _arrivals, handled) =>
      handled.has('r1') ? null : plan('r1'),
    );
    await service.runOnce();
    expect(db.rpc).toHaveBeenCalledTimes(3);
    expect(forgotten(db)).toEqual([]);
    const [later] = writesTo(db, 'bout_name_arrivals');
    expect(later).toMatchObject({
      op: 'update',
      row: { attempts: 1, next_try_at: '2026-12-13T10:00:05.000Z' },
    });
    expect(warnings()).toEqual([
      'The check of the names that entered a bout failed, try 1 of 5: a referee duty changed at each of 3 tries',
    ]);
  });

  it.each([
    [0, '2026-12-13T10:00:05.000Z'],
    [1, '2026-12-13T10:00:30.000Z'],
    [2, '2026-12-13T10:02:00.000Z'],
    [3, '2026-12-13T10:10:00.000Z'],
  ])('after %i failures, a failed check waits until %s', async (attempts, next_try_at) => {
    const { db, service } = build([note('n1', { attempts })]);
    nextClash.mockRejectedValue(new Error('board down'));
    await service.runOnce();
    const [write] = writesTo(db, 'bout_name_arrivals');
    expect(write!.row).toEqual({ attempts: attempts + 1, next_try_at });
    expect(write!.filters).toContainEqual({ method: 'in', args: ['id', ['n1']] });
  });

  it('reports the fifth failure and lets the notes go', async () => {
    const report = vi.spyOn(sentry, 'captureApiException').mockImplementation(() => undefined);
    const { db, service } = build([note('n1', { attempts: 4 })]);
    const fault = new Error('board down');
    nextClash.mockRejectedValue(fault);
    await service.runOnce();
    expect(report).toHaveBeenCalledWith(fault, { door: 'referees/name-arrivals' });
    const [deps, ...told] = vi.mocked(tellArrivalCheckFailed).mock.calls[0]!;
    expect(deps).toMatchObject({ domain: 'myclash.test' });
    expect(told).toEqual(['e1', 'n1']);
    expect(forgotten(db)).toEqual(['n1']);
  });

  it('a check that fails after a swap keeps its notes: the swap is stored, the rest is tried again', async () => {
    const { db, service } = build([note('n1')]);
    nextClash.mockResolvedValueOnce(plan('r1')).mockRejectedValueOnce(new Error('board down'));
    await service.runOnce();
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(forgotten(db)).toEqual([]);
  });

  it('a failing Event does not stop the next one', async () => {
    const { db, service } = build([
      note('n1'),
      note('n2', { event_id: 'e2', match_id: 'semi-2', registration_id: 'reg-lena' }),
    ]);
    nextClash.mockImplementation(async (eventId) => {
      if (eventId === 'e1') throw new Error('board down');
      return null;
    });
    await service.runOnce();
    expect(nextClash.mock.calls.map(([eventId]) => eventId)).toEqual(['e1', 'e2']);
    expect(forgotten(db)).toEqual(['n2']);
  });

  it('a stop ends the check between two duties, and keeps the notes', async () => {
    const { db, service } = build([note('n1')]);
    nextClash.mockImplementation(async () => {
      service.onModuleDestroy();
      return plan('r1');
    });
    await service.runOnce();
    // The duty in progress is swapped; no other is asked for.
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(nextClash).toHaveBeenCalledTimes(1);
    expect(writesTo(db, 'bout_name_arrivals')).toEqual([]);
  });

  it('keeps the count of each try in the update it scopes by id, never by Event', async () => {
    const { db, service } = build([note('n1'), note('n2', { attempts: 2 })]);
    nextClash.mockRejectedValue(new Error('board down'));
    await service.runOnce();
    const writes = writesTo(db, 'bout_name_arrivals');
    expect(writes.map((write) => (write.row as { attempts: number }).attempts)).toEqual([1, 3]);
    expect(writes.map((write) => scopedTo(write, 'event_id'))).toEqual([undefined, undefined]);
  });
});
