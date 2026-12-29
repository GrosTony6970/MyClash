import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor } from '../common/testing/supabase-chain';
import { buildNotificationJobId } from './notification-job-ids';
import {
  computeNotificationDelayMs,
  NotificationSchedulerService,
  NotificationSchedulerWorker,
} from './notification-scheduler.worker';
import { quietFailedCalls } from '../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

// Whether an alert is still WANTED when it fires is another question (ruling 213), held in
// alert-still-wanted.test.ts: here every alert is.
vi.mock('./alert-still-wanted', () => ({ isStillWanted: async () => true }));

function makeQueue() {
  return {
    add: vi.fn().mockResolvedValue(undefined),
    getJob: vi.fn().mockResolvedValue(null),
  };
}

function makeSupabaseFrom(rowsByTable: Record<string, unknown>) {
  return vi.fn((table: string) => {
    const result = rowsByTable[table] ?? { data: null, error: null };
    const chain = Object.assign(Promise.resolve(result), {
      select: vi.fn(),
      eq: vi.fn(),
      in: vi.fn(),
      update: vi.fn(),
      maybeSingle: vi.fn().mockResolvedValue(result),
    });
    chain.select.mockReturnValue(chain);
    chain.eq.mockReturnValue(chain);
    chain.in.mockReturnValue(chain);
    chain.update.mockReturnValue(chain);
    return chain;
  });
}

/** Every status written to a broadcast recipient, in order (the mock records each chain). */
function recipientUpdates(from: ReturnType<typeof makeSupabaseFrom>): unknown[] {
  return from.mock.calls.flatMap(([table], index) => {
    if (table !== 'event_broadcast_recipients') return [];
    const chain = from.mock.results[index]?.value as { update: ReturnType<typeof vi.fn> };
    return chain.update.mock.calls.map((call) => call[0]);
  });
}

/**
 * A duty's Matches come from the seeded double, which applies `.in()`. The decoy
 * Pool's Match is the earliest of all, and one Match of the duty's Pool is not
 * placed. The helper filters by Pool twice (the `.in()`, then per duty), so the
 * decoy shows only when both are lost; each alone is held in duty-windows.test.ts.
 */
const DUTY_MATCHES = [
  {
    id: 'm-late',
    pool_id: 'pool-1',
    phase_id: 'ph',
    scheduled_at: '2026-05-02T12:05:00.000Z',
    planned_duration_override_minutes: null,
  },
  {
    id: 'm-early',
    pool_id: 'pool-1',
    phase_id: 'ph',
    scheduled_at: '2026-05-02T12:00:00.000Z',
    planned_duration_override_minutes: null,
  },
  {
    id: 'm-unplaced',
    pool_id: 'pool-1',
    phase_id: 'ph',
    scheduled_at: null,
    planned_duration_override_minutes: null,
  },
  {
    id: 'm-decoy',
    pool_id: 'pool-decoy',
    phase_id: 'ph',
    scheduled_at: '2026-05-02T11:40:00.000Z',
    planned_duration_override_minutes: null,
  },
];

function withDutyMatches(
  local: ReturnType<typeof makeSupabaseFrom>,
  matches: Parameters<typeof mockSupabase>[0][string] = { rows: DUTY_MATCHES },
) {
  const seeded = mockSupabase({ matches });
  return vi.fn((table: string) => (table === 'matches' ? seeded.from(table) : local(table)));
}

describe('notification scheduler jobs', () => {
  it('builds stable per-user job ids for duplicate suppression', () => {
    expect(buildNotificationJobId('match_starting', 'match-1', 'user-1')).toBe(
      'notification.match_starting.match-1.user-1',
    );
  });

  it('computes delay from scheduled time and lead minutes', () => {
    const now = new Date('2026-05-02T10:00:00.000Z');
    const startsAt = '2026-05-02T10:30:00.000Z';

    expect(computeNotificationDelayMs(startsAt, 10, now)).toBe(20 * 60_000);
    expect(computeNotificationDelayMs(startsAt, 40, now)).toBe(0);
  });

  it('replaces an existing delayed job with the same id before adding the new one', async () => {
    const existingJob = { remove: vi.fn().mockResolvedValue(undefined) };
    const queue = makeQueue();
    queue.getJob.mockResolvedValue(existingJob);
    const service = new NotificationSchedulerService(
      queue as never,
      { service: { from: vi.fn() } } as never,
    );

    await service.scheduleReminder({
      kind: 'match_starting',
      entityId: 'match-1',
      userId: 'user-1',
      startsAt: '2026-05-02T10:30:00.000Z',
      leadMinutes: 10,
      title: 'Match starting soon',
      body: 'L1-P1-M1 starts soon.',
      url: '/e/fal/t/longsword',
      now: new Date('2026-05-02T10:00:00.000Z'),
    });

    expect(queue.getJob).toHaveBeenCalledWith('notification.match_starting.match-1.user-1');
    expect(existingJob.remove).toHaveBeenCalledOnce();
    expect(queue.add).toHaveBeenCalledWith(
      'send',
      expect.objectContaining({
        kind: 'match_starting',
        entityId: 'match-1',
        userId: 'user-1',
      }),
      expect.objectContaining({
        delay: 20 * 60_000,
        jobId: 'notification.match_starting.match-1.user-1',
      }),
    );
  });

  it('queues immediate event notifications with delay 0 without replacing duplicates', async () => {
    const existingJob = { remove: vi.fn().mockResolvedValue(undefined) };
    const queue = makeQueue();
    queue.getJob.mockResolvedValueOnce(null).mockResolvedValueOnce(existingJob);
    const service = new NotificationSchedulerService(
      queue as never,
      { service: { from: vi.fn() } } as never,
    );

    await service.sendImmediate({
      kind: 'assignment_changed',
      entityId: 'assignment-1',
      userId: 'user-1',
      title: 'Referee assignment updated',
      body: 'Your referee assignment changed.',
      url: '/notifications',
      email: 'user@example.com',
      emailSubject: 'Referee assignment updated',
      preference: 'schedule_changes',
    });
    await service.sendImmediate({
      kind: 'assignment_changed',
      entityId: 'assignment-1',
      userId: 'user-1',
      title: 'Referee assignment updated',
      body: 'Your referee assignment changed.',
      url: '/notifications',
      email: 'user@example.com',
      emailSubject: 'Referee assignment updated',
      preference: 'schedule_changes',
    });

    expect(existingJob.remove).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      'send',
      expect.objectContaining({
        kind: 'assignment_changed',
        entityId: 'assignment-1',
        userId: 'user-1',
        email: 'user@example.com',
      }),
      expect.objectContaining({
        delay: 0,
        jobId: 'notification.assignment_changed.assignment-1.user-1',
      }),
    );
  });

  // The Match is placed by now: a throw here would answer a saved move as an error.
  it.each([
    ['still sets the reminder when the switches were not read', 'notification_preferences', 1],
    ['leaves the reminders as they were when the Match was not read', 'matches', 0],
  ])('%s, and says so', async (_what, failing, set) => {
    const queue = makeQueue();
    const from = makeSupabaseFrom({
      matches: {
        data: [
          {
            id: 'match-1',
            match_number_label: 'L1-PA-M1',
            scheduled_at: '2026-05-02T10:30:00.000Z',
            red_registration_id: 'reg-red',
            blue_registration_id: null,
          },
        ],
        error: null,
      },
      registrations: { data: [{ id: 'reg-red', person_id: 'person-red' }], error: null },
      persons: { data: [{ id: 'person-red', claimed_by_user_id: 'user-red' }], error: null },
      [failing]: { data: null, error: { code: '57014' } },
    });
    const service = new NotificationSchedulerService(
      queue as never,
      { service: { from } } as never,
    );
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await service.scheduleMatchStarting('match-1', new Date('2026-05-02T10:00:00.000Z'));

    expect(queue.add).toHaveBeenCalledTimes(set);
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`the read of ${failing} failed`));
  });

  it('uses each user match lead preference when scheduling a changed match', async () => {
    const queue = makeQueue();
    const from = makeSupabaseFrom({
      // A row SET, not one row: the single-bout call delegates to the bulk one,
      // which reads with `.in('id', …)`.
      matches: {
        data: [
          {
            id: 'match-1',
            match_number_label: 'L1-PA-M1',
            phases: { config_json: null, tournaments: { weapon: 'longsword' } },
            pools: { sort_order: 0 },
            scheduled_at: '2026-05-02T10:30:00.000Z',
            red_registration_id: 'reg-red',
            blue_registration_id: 'reg-blue',
          },
        ],
        error: null,
      },
      registrations: {
        data: [
          { id: 'reg-red', person_id: 'person-red' },
          { id: 'reg-blue', person_id: 'person-blue' },
        ],
        error: null,
      },
      persons: {
        data: [
          { id: 'person-red', claimed_by_user_id: 'user-red' },
          { id: 'person-blue', claimed_by_user_id: 'user-blue' },
        ],
        error: null,
      },
      notification_preferences: {
        data: [
          { user_id: 'user-red', enabled: true, match_starting_minutes_before: '5' },
          { user_id: 'user-blue', enabled: true, match_starting_minutes_before: '15' },
        ],
        error: null,
      },
    });
    const service = new NotificationSchedulerService(
      queue as never,
      { service: { from } } as never,
    );

    await service.scheduleMatchStarting('match-1', new Date('2026-05-02T10:00:00.000Z'));

    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenCalledWith(
      'send',
      expect.objectContaining({
        userId: 'user-red',
        title: 'Combat imminent / Match starting soon',
        body: 'LSW-P1-M1 commence bientôt. / LSW-P1-M1 starts soon.',
      }),
      expect.objectContaining({ delay: 25 * 60_000 }),
    );
    expect(queue.add).toHaveBeenCalledWith(
      'send',
      expect.objectContaining({ userId: 'user-blue' }),
      expect.objectContaining({ delay: 15 * 60_000 }),
    );
  });

  /**
   * The bulk path reads every bout's people in one query. The risk that creates
   * is cross-talk — telling somebody their fight starts soon when it is
   * somebody else's. Two bouts here share no fighter.
   */
  it('keeps each fighter to their own bout when several are retimed together', async () => {
    const queue = makeQueue();
    const from = makeSupabaseFrom({
      matches: {
        data: [
          {
            id: 'match-1',
            match_number_label: 'M1',
            scheduled_at: '2026-05-02T10:30:00.000Z',
            red_registration_id: 'reg-a',
            blue_registration_id: null,
          },
          {
            id: 'match-2',
            match_number_label: 'M2',
            scheduled_at: '2026-05-02T11:30:00.000Z',
            red_registration_id: 'reg-b',
            blue_registration_id: null,
          },
        ],
        error: null,
      },
      registrations: {
        data: [
          { id: 'reg-a', person_id: 'person-a' },
          { id: 'reg-b', person_id: 'person-b' },
        ],
        error: null,
      },
      persons: {
        data: [
          { id: 'person-a', claimed_by_user_id: 'user-a' },
          { id: 'person-b', claimed_by_user_id: 'user-b' },
        ],
        error: null,
      },
      notification_preferences: { data: [], error: null },
    });
    const service = new NotificationSchedulerService(
      queue as never,
      { service: { from } } as never,
    );

    await service.scheduleMatchStartingMany(
      ['match-1', 'match-2'],
      new Date('2026-05-02T10:00:00.000Z'),
    );

    const jobIds = queue.add.mock.calls.map((call) => (call[2] as { jobId: string }).jobId).sort();
    expect(jobIds).toEqual([
      'notification.match_starting.match-1.user-a',
      'notification.match_starting.match-2.user-b',
    ]);
    // Three bouts would still be one read. A per-bout loop makes one each, and
    // on a regenerated block of three hundred it makes three hundred.
    expect(from.mock.calls.filter((call) => call[0] === 'matches')).toHaveLength(1);
    expect(from.mock.calls.filter((call) => call[0] === 'registrations')).toHaveLength(1);
    expect(from.mock.calls.filter((call) => call[0] === 'persons')).toHaveLength(1);
  });

  it('sets the reminder of a new side alone, when names are what changed', async () => {
    const bout = {
      id: 'semi',
      match_number_label: 'SF-M1',
      scheduled_at: '2026-05-02T10:30:00.000Z',
      red_registration_id: 'reg-anna',
      blue_registration_id: 'reg-lena',
    };
    const queue = makeQueue();
    const from = makeSupabaseFrom({
      matches: { data: [bout], error: null },
      registrations: {
        data: [
          { id: 'reg-anna', person_id: 'p-anna' },
          { id: 'reg-lena', person_id: 'p-lena' },
        ],
        error: null,
      },
      persons: {
        data: [
          { id: 'p-anna', claimed_by_user_id: 'user-anna' },
          { id: 'p-lena', claimed_by_user_id: 'user-lena' },
        ],
        error: null,
      },
      notification_preferences: { data: [], error: null },
    });
    const service = new NotificationSchedulerService(
      queue as never,
      { service: { from } } as never,
    );

    await service.scheduleMatchStartingMany(['semi'], new Date('2026-05-02T10:25:00.000Z'), {
      newSides: new Set(['semi|reg-lena']),
    });

    // Anna's rang at 10:20. Set again, its minute is past: it would ring at once.
    expect(queue.add.mock.calls.map((call) => (call[1] as { userId: string }).userId)).toEqual([
      'user-lena',
    ]);
  });

  describe('a referee duty reminder', () => {
    const tables = (assignment: Record<string, unknown>, claimed: string | null = 'user-1') =>
      makeSupabaseFrom({
        referee_assignments: {
          data: {
            id: 'assignment-1',
            person_id: 'person-1',
            pool_id: null,
            match_id: null,
            role: 'arbitre_table',
            matches: null,
            ...assignment,
          },
          error: null,
        },
        // Post-0063: scheduler resolves person_id → user_id via global_persons
        // before targeting the notification. One read for many referees: rows, keyed by profile.
        global_persons: { data: [{ id: 'person-1', claimed_by_user_id: claimed }], error: null },
        notification_preferences: {
          data: [{ user_id: 'user-1', enabled: true, referee_starting_minutes_before: '12' }],
          error: null,
        },
        referee_skills: {
          data: [{ id: 'arbitre_table', name: 'Table', color: 'purple' }],
          error: null,
        },
      });

    it("uses referee lead preferences, timed from its own Pool's earliest placed Match", async () => {
      const queue = makeQueue();
      const from = withDutyMatches(tables({ pool_id: 'pool-1' }));
      const service = new NotificationSchedulerService(
        queue as never,
        { service: { from } } as never,
      );

      await service.scheduleRefereeAssignmentStarting(
        'assignment-1',
        new Date('2026-05-02T11:30:00.000Z'),
      );

      // 12:00 is the Pool's earliest placed Match; 12 minutes' lead from 11:30.
      expect(queue.add).toHaveBeenCalledWith(
        'send',
        expect.objectContaining({
          kind: 'referee_starting',
          userId: 'user-1',
          title: 'Arbitrage imminent / Referee slot starting soon',
          body: 'Bientôt : Table. / Table starts soon.',
        }),
        expect.objectContaining({ delay: 18 * 60_000 }),
      );
      // The double ignores the projection: assert the read names no stored time.
      expect(selectsFor(from as never, 'referee_assignments')).toEqual([
        'id, person_id, pool_id, match_id, role, matches ( match_number_label, pool_id, swiss_round_id, lice_id, status, phases(config_json,tournaments(weapon,name)),pools(sort_order),bracket_slots(round),swiss_rounds(round_number) )',
      ]);
      expect(new Set(selectsFor(from as never, 'matches'))).toEqual(
        new Set([
          'id, pool_id, lice_id, phase_id, scheduled_at, planned_duration_override_minutes, status, started_at, ended_at, end_reason',
        ]),
      );
    });

    // A skill deleted since has no name: its id is not shown instead.
    it.each([
      ['no role', null],
      ['a role whose skill is gone', 'custom-camera'],
    ])('calls a duty with %s "your referee assignment", in each language', async (_, role) => {
      const queue = makeQueue();
      const from = withDutyMatches(tables({ pool_id: 'pool-1', role }));
      const service = new NotificationSchedulerService(
        queue as never,
        { service: { from } } as never,
      );

      await service.scheduleRefereeAssignmentStarting(
        'assignment-1',
        new Date('2026-05-02T11:30:00.000Z'),
      );

      expect(queue.add).toHaveBeenCalledWith(
        'send',
        expect.objectContaining({
          body: "Bientôt : votre affectation d'arbitrage. / Your referee assignment starts soon.",
        }),
        expect.anything(),
      );
    });

    it('times a duty on one Match from that Match', async () => {
      const queue = makeQueue();
      const from = withDutyMatches(tables({ match_id: 'm-late' }));
      const service = new NotificationSchedulerService(
        queue as never,
        { service: { from } } as never,
      );

      await service.scheduleRefereeAssignmentStarting(
        'assignment-1',
        new Date('2026-05-02T11:30:00.000Z'),
      );

      expect(queue.add).toHaveBeenCalledWith(
        'send',
        expect.objectContaining({ kind: 'referee_starting', userId: 'user-1' }),
        expect.objectContaining({ delay: 23 * 60_000 }),
      );
    });

    it('cancels the older reminder, and sets none, when nothing the duty covers is placed', async () => {
      const older = { remove: vi.fn().mockResolvedValue(undefined) };
      const queue = makeQueue();
      queue.getJob.mockResolvedValue(older);
      const from = withDutyMatches(tables({ match_id: 'm-unplaced' }));
      const service = new NotificationSchedulerService(
        queue as never,
        { service: { from } } as never,
      );

      await service.scheduleRefereeAssignmentStarting(
        'assignment-1',
        new Date('2026-05-02T11:30:00.000Z'),
      );

      expect(queue.add).not.toHaveBeenCalled();
      expect(older.remove).toHaveBeenCalledTimes(1);
    });

    it('reads no Match for a referee nobody can notify', async () => {
      const queue = makeQueue();
      const from = withDutyMatches(tables({ pool_id: 'pool-1' }, null));
      const service = new NotificationSchedulerService(
        queue as never,
        { service: { from } } as never,
      );

      await service.scheduleRefereeAssignmentStarting(
        'assignment-1',
        new Date('2026-05-02T11:30:00.000Z'),
      );

      expect(selectsFor(from as never, 'matches')).toEqual([]);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it('says so, and leaves the older reminder alone, when the Matches cannot be read', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const older = { remove: vi.fn().mockResolvedValue(undefined) };
      const queue = makeQueue();
      queue.getJob.mockResolvedValue(older);
      const from = withDutyMatches(tables({ pool_id: 'pool-1' }), {
        data: null,
        error: { message: 'matches exploded' },
      });
      const service = new NotificationSchedulerService(
        queue as never,
        { service: { from } } as never,
      );

      await service.scheduleRefereeAssignmentStarting(
        'assignment-1',
        new Date('2026-05-02T11:30:00.000Z'),
      );

      expect(queue.add).not.toHaveBeenCalled();
      expect(older.remove).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toContain('the read of matches: no code');
      warn.mockRestore();
    });
  });
});

describe('notification worker', () => {
  it('sends to all current subscriptions for the job user', async () => {
    const from = makeSupabaseFrom({
      push_subscriptions: {
        data: [
          {
            endpoint: 'https://push.example/1',
            p256dh_key: 'p256dh',
            auth_key: 'auth',
          },
        ],
        error: null,
      },
      notification_preferences: {
        data: { user_id: 'user-1', enabled: true },
        error: null,
      },
      // A bout of a public Tournament: the alert gate lets it ring (alert-visibility.test.ts).
      matches: {
        data: {
          phases: {
            tournaments: {
              status: 'published',
              events: { status: 'published', event_kind: 'standard' },
            },
          },
        },
        error: null,
      },
    });
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const mail = { sendNotification: vi.fn().mockResolvedValue(undefined) };
    const worker = new NotificationSchedulerWorker(
      { service: { from } } as never,
      new ConfigService({}) as never,
      sender as never,
      mail as never,
      {} as never,
    );

    await worker.process({
      id: 'job-1',
      data: {
        kind: 'match_starting',
        entityId: 'match-1',
        userId: 'user-1',
        title: 'Match starting soon',
        body: 'L1-P1-M1 starts soon.',
        url: '/e/fal/t/longsword',
      },
    } as never);

    expect(sender.send).toHaveBeenCalledWith(
      {
        endpoint: 'https://push.example/1',
        keys: { p256dh: 'p256dh', auth: 'auth' },
      },
      {
        title: 'Match starting soon',
        body: 'L1-P1-M1 starts soon.',
        url: '/e/fal/t/longsword',
      },
    );
  });

  it('falls back to email for immediate jobs when no push subscriptions exist', async () => {
    const from = makeSupabaseFrom({
      // A draft Workshop tells nobody (ruling 1866): this one is published.
      workshop_sessions: {
        data: {
          status: 'scheduled',
          workshops: { status: 'published', events: { status: 'published' } },
        },
        error: null,
      },
      push_subscriptions: {
        data: [],
        error: null,
      },
      notification_preferences: {
        data: { user_id: 'user-1', enabled: true },
        error: null,
      },
    });
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const mail = { sendNotification: vi.fn().mockResolvedValue(undefined) };
    const worker = new NotificationSchedulerWorker(
      { service: { from } } as never,
      new ConfigService({}) as never,
      sender as never,
      mail as never,
      {} as never,
    );

    await worker.process({
      id: 'job-1',
      data: {
        kind: 'waitlist_promoted',
        entityId: 'session-1',
        userId: 'user-1',
        title: 'Workshop place confirmed',
        body: 'You have been promoted from the waitlist.',
        url: '/notifications',
        email: 'user@example.com',
        emailSubject: 'Workshop place confirmed',
      },
    } as never);

    expect(sender.send).not.toHaveBeenCalled();
    expect(mail.sendNotification).toHaveBeenCalledOnce();
  });

  it('sends organizer broadcast payload severity and marks recipient delivered', async () => {
    const from = makeSupabaseFrom({
      push_subscriptions: {
        data: [{ endpoint: 'https://push.example/1', p256dh_key: 'p256dh', auth_key: 'auth' }],
        error: null,
      },
      notification_preferences: {
        data: { user_id: 'user-1', enabled: true },
        error: null,
      },
      event_broadcast_recipients: { data: { id: 'recipient-1' }, error: null },
    });
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const mail = {
      sendNotification: vi.fn().mockResolvedValue(undefined),
      sendBroadcastNotification: vi.fn().mockResolvedValue(undefined),
    };
    const worker = new NotificationSchedulerWorker(
      { service: { from } } as never,
      new ConfigService({}) as never,
      sender as never,
      mail as never,
      {} as never,
    );

    await worker.process({
      id: 'job-1',
      data: {
        kind: 'organizer_broadcast',
        entityId: 'broadcast-1',
        recipientId: 'recipient-1',
        userId: 'user-1',
        title: 'Venue change',
        body: 'Main hall closes now.',
        url: '/notifications',
        email: 'user@example.com',
        severity: 'alert',
      },
    } as never);

    expect(sender.send).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ severity: 'alert', title: 'Venue change' }),
    );
    expect(recipientUpdates(from)).toEqual([
      expect.objectContaining({ delivery_status: 'delivered', error: null }),
    ]);
  });

  // Ruling 891: with no phone and no address nothing reached the person, and the recipient was
  // still marked "delivered".
  it('marks a broadcast recipient failed when no phone rang and there is no address', async () => {
    const from = makeSupabaseFrom({
      push_subscriptions: { data: [], error: null },
      notification_preferences: { data: { user_id: 'user-1', enabled: true }, error: null },
      event_broadcast_recipients: { data: { id: 'recipient-1' }, error: null },
    });
    const mail = {
      sendNotification: vi.fn().mockResolvedValue(undefined),
      sendBroadcastNotification: vi.fn().mockResolvedValue(undefined),
    };
    const worker = new NotificationSchedulerWorker(
      { service: { from } } as never,
      new ConfigService({}) as never,
      { send: vi.fn() } as never,
      mail as never,
      {} as never,
    );

    await worker.process({
      id: 'job-1',
      data: {
        kind: 'organizer_broadcast',
        entityId: 'broadcast-1',
        recipientId: 'recipient-1',
        userId: 'user-1',
        title: 'Venue change',
        body: 'Main hall closes now.',
        url: '/notifications',
        email: null,
        severity: 'info',
      },
    } as never);

    expect(mail.sendBroadcastNotification).not.toHaveBeenCalled();
    expect(recipientUpdates(from)).toEqual([
      expect.objectContaining({ delivery_status: 'failed', delivered_at: null }),
    ]);
  });

  it('marks an email-only broadcast recipient failed when the roster row has no address', async () => {
    const from = makeSupabaseFrom({
      event_broadcast_recipients: { data: { id: 'recipient-1' }, error: null },
    });
    const worker = new NotificationSchedulerWorker(
      { service: { from } } as never,
      new ConfigService({}) as never,
      { send: vi.fn() } as never,
      { sendNotification: vi.fn(), sendBroadcastNotification: vi.fn() } as never,
      {} as never,
    );

    await worker.process({
      id: 'job-1',
      data: {
        kind: 'organizer_broadcast',
        entityId: 'broadcast-1',
        recipientId: 'recipient-1',
        userId: 'recipient-1',
        forceEmail: true,
        title: 'Pools ready',
        body: 'Check your pool now.',
        url: '/notifications',
        email: null,
        severity: 'info',
      },
    } as never);

    expect(recipientUpdates(from)).toEqual([
      expect.objectContaining({ delivery_status: 'failed' }),
    ]);
  });

  it('uses broadcast email fallback for email-only organizer recipients', async () => {
    const from = makeSupabaseFrom({
      event_broadcast_recipients: { data: { id: 'recipient-1' }, error: null },
    });
    const sender = { send: vi.fn().mockResolvedValue(undefined) };
    const mail = {
      sendNotification: vi.fn().mockResolvedValue(undefined),
      sendBroadcastNotification: vi.fn().mockResolvedValue(undefined),
    };
    const worker = new NotificationSchedulerWorker(
      { service: { from } } as never,
      new ConfigService({}) as never,
      sender as never,
      mail as never,
      {} as never,
    );

    await worker.process({
      id: 'job-1',
      data: {
        kind: 'organizer_broadcast',
        entityId: 'broadcast-1',
        recipientId: 'recipient-1',
        userId: 'recipient-1',
        forceEmail: true,
        title: 'Pools ready',
        body: 'Check your pool now.',
        url: '/notifications',
        email: 'person@example.com',
        severity: 'info',
      },
    } as never);

    expect(sender.send).not.toHaveBeenCalled();
    expect(mail.sendBroadcastNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'person@example.com',
        title: 'Pools ready',
        severity: 'info',
      }),
    );
  });
});
