/**
 * A referee's own "your duty starts soon" follows his duty (operator ruling 221).
 *
 * It is 9:55. Paul is locked on Pool 3, which starts at 10:00, and on the final at 14:00; his
 * alert is due 10 minutes before. Anna's duty of the morning started at 8:00, and her other one
 * has no bout placed. Zoé's profile is held by no account. The queue holds what each test says:
 * an alert that fired is kept with the start it rang for, and that record is the memory.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALERT_DROPPED, ALERT_SENT, type HeldAlert } from './duty-alert-rings';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../common/testing/supabase-chain';
import { holdingQueue } from './follow-notification-scheduler.apply.fixtures';
import { NotificationSchedulerService } from './notification-scheduler.worker';
import { quietFailedCalls } from '../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

const at = (hhmm: string) => `2026-05-02T${hhmm}:00.000Z`;
const NOW = new Date(at('09:55'));
const MINUTE = 60_000;

const bout = (id: string, poolId: string | null, scheduledAt: string | null) => ({
  id,
  pool_id: poolId,
  lice_id: null,
  phase_id: 'phase-1',
  scheduled_at: scheduledAt,
  planned_duration_override_minutes: null,
});
const duty = (id: string, profile: string, on: { pool?: string; bout?: string }) => ({
  id,
  person_id: profile,
  event_id: 'event-1',
  pool_id: on.pool ?? null,
  match_id: on.bout ?? null,
  role: 'arbitre_table',
  status: 'confirmed',
  matches: null,
});
const DUTIES = [
  duty('paul-pool-3', 'gp-paul', { pool: 'pool-3' }),
  duty('paul-final', 'gp-paul', { bout: 'final' }),
  duty('anna-morning', 'gp-anna', { bout: 'morning' }),
  duty('anna-unplaced', 'gp-anna', { bout: 'unplaced' }),
  duty('zoe-final', 'gp-zoe', { bout: 'final' }),
];
const TABLES: Record<string, TableSeed> = {
  matches: {
    rows: [
      bout('p3-1', 'pool-3', at('10:05')),
      bout('p3-2', 'pool-3', at('10:00')),
      bout('final', null, at('14:00')),
      bout('morning', null, at('08:00')),
      bout('unplaced', null, null),
    ],
  },
  referee_assignments: { rows: DUTIES },
  global_persons: {
    rows: [
      { id: 'gp-paul', claimed_by_user_id: 'u-paul' },
      { id: 'gp-anna', claimed_by_user_id: 'u-anna' },
      { id: 'gp-zoe', claimed_by_user_id: null },
    ],
  },
  notification_preferences: { rows: [] },
  referee_skills: { rows: [{ id: 'arbitre_table', name: 'Table', color: 'purple' }] },
};
const BOOM = { data: null, error: { message: 'boom' } };

/** One alert per duty: the unit, the role and the person, whatever row holds it. */
const POOL_3 = 'notification.referee_starting.pool-3_arbitre_table_gp-paul.u-paul';
const FINAL = 'notification.referee_starting.final_arbitre_table_gp-paul.u-paul';
const MORNING = 'notification.referee_starting.morning_arbitre_table_gp-anna.u-anna';
const UNPLACED = 'notification.referee_starting.unplaced_arbitre_table_gp-anna.u-anna';

const waiting = (startsAt: string): HeldAlert => ({ data: { startsAt } });
const fired = (returnvalue: unknown, startsAt: string): HeldAlert => ({
  finishedOn: 1,
  returnvalue,
  data: { startsAt },
});

function setup(held: Record<string, HeldAlert> = {}, tables: Record<string, TableSeed> = {}) {
  const removed: string[] = [];
  const queue = holdingQueue(held, removed);
  const db = mockSupabase({ ...TABLES, ...tables });
  const service = new NotificationSchedulerService(queue as never, db as never);
  /** What was added, as the queue was asked: id, delay, and how long a fired job is kept. */
  const added = () =>
    queue.add.mock.calls.map(([, , opts]) => opts as { jobId: string; delay: number });
  return { service, queue, db, removed, added };
}
const one = (id: string) => DUTIES.filter((row) => row.id === id);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the lock tells a referee of his duty', () => {
  it('sets the alert of a duty inside its lead time at once, with the start it rings for', async () => {
    const { service, queue, added } = setup();

    await service.scheduleRefereeAssignmentStarting('paul-pool-3', NOW);

    // 10:00 is the Pool's earliest placed bout; its minute, 9:50, has passed.
    expect(added()).toEqual([
      expect.objectContaining({ jobId: POOL_3, delay: 0, removeOnComplete: { age: 86_400 } }),
    ]);
    expect(queue.jobs.get(POOL_3)?.data).toMatchObject({
      kind: 'referee_starting',
      entityId: 'paul-pool-3',
      userId: 'u-paul',
      startsAt: at('10:00'),
    });
  });

  it('sets the alert of a duty still far away at its minute', async () => {
    const { service, added } = setup();

    await service.scheduleRefereeAssignmentStarting('paul-final', NOW);

    // 14:00 less 10 minutes, from 9:55.
    expect(added()).toEqual([expect.objectContaining({ jobId: FINAL, delay: 235 * MINUTE })]);
  });

  it('does nothing for a duty that is gone', async () => {
    const { service, queue } = setup();

    await service.scheduleRefereeAssignmentStarting('duty-gone', NOW);

    expect(queue.getJob).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });
});

/**
 * Zoé took over from Paul in Pool 3 after its first bout, so her crew there is one row per bout: she has
 * one duty, and her phone rings once, before the first of her bouts. Her row ids are in no order.
 */
describe('a duty held bout by bout rings once', () => {
  const row = (id: string, match: string, over: Record<string, unknown> = {}) => ({
    ...duty(id, 'gp-paul', { bout: match }),
    matches: { pool_id: 'pool-9', swiss_round_id: null, status: 'scheduled' },
    ...over,
  });
  const HERS = [row('r-3', 'p9-2'), row('r-1', 'p9-3'), row('r-2', 'p9-4')];
  const BOUTS = {
    matches: {
      rows: [
        bout('p9-1', 'pool-9', at('10:00')),
        bout('p9-2', 'pool-9', at('10:20')),
        bout('p9-3', 'pool-9', at('10:40')),
        bout('p9-4', 'pool-9', at('11:00')),
      ],
    },
    referee_assignments: {
      rows: [
        ...HERS,
        // Not of this duty: another role, another person, another Pool, and one not locked.
        row('r-role', 'p9-1', { role: 'director' }),
        row('r-anna', 'p9-1', { person_id: 'gp-anna' }),
        row('r-open', 'p9-1', { status: 'assigned' }),
      ],
    },
  };
  const HIS = 'notification.referee_starting.pool-9_arbitre_table_gp-paul.u-paul';

  it('before its earliest bout, about the row of that bout, and an older alert goes', async () => {
    const { service, queue, added, removed } = setup({ [HIS]: waiting(at('10:50')) }, BOUTS);

    await service.scheduleRefereeDutiesStarting(HERS as never, NOW);

    // 10:20 less 10 minutes, from 9:55.
    expect(added()).toEqual([expect.objectContaining({ jobId: HIS, delay: 15 * MINUTE })]);
    expect(queue.jobs.get(HIS)?.data).toMatchObject({
      entityId: 'r-3',
      startsAt: at('10:20'),
      boutStarts: { 'p9-2': at('10:20'), 'p9-3': at('10:40'), 'p9-4': at('11:00') },
    });
    expect(removed).toEqual([HIS]);
    // Three bouts: the message names none of them.
    expect(queue.jobs.get(HIS)?.data).toMatchObject({
      body: 'Bientôt : Table. / Table starts soon.',
    });
  });

  it.each(['r-1', 'r-2', 'r-3'])('whichever row the door names (%s)', async (id) => {
    const { service, db, added } = setup({}, BOUTS);

    await service.scheduleRefereeAssignmentStarting(id, NOW);

    expect(added()).toEqual([expect.objectContaining({ jobId: HIS, delay: 15 * MINUTE })]);
    expect(filtersFor(db.from, 'referee_assignments', 'eq')).toContainEqual([
      'person_id',
      'gp-paul',
    ]);
    expect(filtersFor(db.from, 'referee_assignments', 'eq')).toContainEqual([
      'status',
      'confirmed',
    ]);
  });

  it('rings no more once the hour of its next bout has passed', async () => {
    const { service, added, removed } = setup({ [HIS]: waiting(at('10:20')) }, BOUTS);
    await service.scheduleRefereeDutiesStarting(HERS as never, new Date(at('10:25')));
    expect(added()).toEqual([]);
    expect(removed).toEqual([HIS]);
  });

  it('a voided bout is not its start, and a duty of voided bouts only rings for nobody', async () => {
    const voided = (one: (typeof HERS)[number]) => ({
      ...one,
      matches: { ...one.matches, status: 'voided' },
    });
    const first = setup({}, BOUTS);
    await first.service.scheduleRefereeDutiesStarting(
      [voided(HERS[0]!), ...HERS.slice(1)] as never,
      NOW,
    );
    expect(first.queue.jobs.get(HIS)?.data).toMatchObject({ startsAt: at('10:40') });

    const none = setup({ [HIS]: waiting(at('10:20')) }, BOUTS);
    await none.service.scheduleRefereeDutiesStarting(HERS.map(voided) as never, NOW);
    expect(none.removed).toEqual([HIS]);
    expect(none.added()).toEqual([]);
  });

  it('the rest of the duty unreadable: the alert stays as it was, with a warning', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, queue, removed } = setup(
      { [HIS]: waiting(at('10:20')) },
      { ...BOUTS, matches: BOOM },
    );
    await service.scheduleRefereeAssignmentStarting('r-1', NOW);
    expect(String(warn.mock.calls.at(-1)?.[0])).toContain(
      'Referee assignment r-1: the rest of its duty is unreadable; its reminder is left as it was',
    );
    expect(removed).toEqual([]);
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('an alert that rang does not ring again for the same start (ruling 221)', () => {
  it.each<[string, unknown]>([['was sent', ALERT_SENT]])(
    'keeps the record of an alert that %s, and sets nothing',
    async (_, answer) => {
      const { service, queue, removed } = setup({ [POOL_3]: fired(answer, at('10:00')) });

      await service.scheduleRefereeDutiesStarting(one('paul-pool-3'), NOW);

      expect(queue.add).not.toHaveBeenCalled();
      expect(removed).toEqual([]);
      expect(queue.jobs.get(POOL_3)?.finishedOn).toBe(1);
    },
  );

  it.each<[string, HeldAlert]>([
    ['was dropped at its minute: an unlocked board, or a draft', fired(ALERT_DROPPED, at('10:00'))],
    ['failed at its minute: no phone was reached (ruling 237)', fired(null, at('10:00'))],
    ['rang for another start: the duty moved', fired(ALERT_SENT, at('09:58'))],
    ['still waits for an older start', waiting(at('11:00'))],
  ])('sets it again when the one held %s', async (_, held) => {
    const { service, queue, removed, added } = setup({ [POOL_3]: held });

    await service.scheduleRefereeDutiesStarting(one('paul-pool-3'), NOW);

    // Removed first: an add under an id still held is ignored.
    expect(removed).toEqual([POOL_3]);
    expect(added()).toEqual([expect.objectContaining({ jobId: POOL_3, delay: 0 })]);
    expect(queue.jobs.get(POOL_3)).toEqual({
      data: expect.objectContaining({ startsAt: at('10:00') }),
    });
  });
});

describe('a duty that rings for nobody loses the alert that waits, and keeps one that fired', () => {
  it.each<[string, string, string, Record<string, TableSeed>]>([
    ['has started', 'anna-morning', MORNING, {}],
    ['has no bout placed', 'anna-unplaced', UNPLACED, {}],
    [
      'is of an account whose main switch is off: it would ring at an old minute once back on',
      'paul-final',
      FINAL,
      { notification_preferences: { rows: [{ user_id: 'u-paul', enabled: false }] } },
    ],
  ])('a duty that %s', async (_, dutyId, jobId, tables) => {
    const waits = setup({ [jobId]: waiting(at('07:00')) }, tables);
    await waits.service.scheduleRefereeDutiesStarting(one(dutyId), NOW);
    expect(waits.removed).toEqual([jobId]);
    expect(waits.queue.add).not.toHaveBeenCalled();

    const rang = setup({ [jobId]: fired(ALERT_SENT, at('07:00')) }, tables);
    await rang.service.scheduleRefereeDutiesStarting(one(dutyId), NOW);
    expect(rang.removed).toEqual([]);
    expect(rang.queue.add).not.toHaveBeenCalled();
  });
});

describe('many duties at once: a retime of the bouts hands every locked duty they start', () => {
  it('sets each account its own alerts, reading the holders, the switches, the bouts and the roles in sets', async () => {
    const { service, db, added } = setup();

    await service.scheduleRefereeDutiesStarting(DUTIES, NOW);

    // Anna's two duties ring for nobody; Zoé has no account.
    expect(
      added()
        .map((job) => job.jobId)
        .sort(),
    ).toEqual([FINAL, POOL_3]);
    expect(queriedTables(db.from).sort()).toEqual([
      'global_persons',
      // The bouts: once by bout, once by Pool, each with the empty page after it.
      'matches',
      'matches',
      'matches',
      'matches',
      'notification_preferences',
      'referee_skills',
    ]);
    expect(selectsFor(db.from, 'global_persons')).toEqual(['id, claimed_by_user_id']);
    expect(filtersFor(db.from, 'global_persons', 'in')).toEqual([
      ['id', ['gp-paul', 'gp-anna', 'gp-zoe']],
    ]);
    expect(filtersFor(db.from, 'notification_preferences', 'in')).toEqual([
      ['user_id', ['u-paul', 'u-anna']],
    ]);
  });

  it('reads no bout, and asks the queue nothing, for a referee no account holds', async () => {
    const { service, queue, db } = setup();

    await service.scheduleRefereeDutiesStarting(one('zoe-final'), NOW);

    expect(queriedTables(db.from)).toEqual(['global_persons']);
    expect(queue.getJob).not.toHaveBeenCalled();
  });

  it.each<[string, string]>([
    [
      'global_persons',
      'Holders of 1 referee profile(s) unreadable; their reminders are left as they were: boom',
    ],
    [
      'matches',
      'Referee assignment paul-final: its Matches are unreadable; its reminder is left as it was: the read of matches: no code',
    ],
  ])('a failed read of %s is said once, and leaves the alert as it was', async (table, said) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, queue, removed } = setup({ [FINAL]: waiting(at('16:00')) }, { [table]: BOOM });

    await service.scheduleRefereeDutiesStarting(one('paul-final'), NOW);

    expect(warn.mock.calls).toEqual([[said]]);
    expect(removed).toEqual([]);
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe('a bout alert is kept too, for what it told of the piste (ruling 1702)', () => {
  it("a Fighter's bout alert that fired stays in the queue for a day", async () => {
    const { service, added } = setup();

    await service.scheduleReminder({
      kind: 'match_starting',
      entityId: 'final',
      userId: 'u-paul',
      startsAt: at('14:00'),
      leadMinutes: 10,
      title: 't',
      body: 'b',
      url: '/n',
      now: NOW,
    });

    expect(added()).toEqual([expect.objectContaining({ removeOnComplete: { age: 86_400 } })]);
  });
});
