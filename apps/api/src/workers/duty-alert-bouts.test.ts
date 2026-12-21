/**
 * The two "starting soon" of a referee duty, his own and his followers', and the bouts of the duty: the
 * two families are asked the same questions over the same rows, so that neither forgets one.
 *
 * It is 9:55. Paul referees bouts of Pool 9 at the table, one row per bout, and Nina follows him. The
 * queue holds what each test says; a removed job is gone, and an add under an id still held is ignored.
 * `rung` is the memory: the alert that rang, with the start and the bouts it was set for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../common/testing/supabase-chain';
import { ALERT_SENT, type HeldAlert } from './duty-alert-rings';
import { holdingQueue } from './follow-notification-scheduler.apply.fixtures';
import { FollowNotificationSchedulerService } from './follow-notification-scheduler.worker';
import { NotificationSchedulerService } from './notification-scheduler.worker';

const at = (hhmm: string) => `2026-05-02T${hhmm}:00.000Z`;
const NOW = new Date(at('09:55'));

interface Bout {
  id: string;
  at: string | null;
  status?: string;
}
/** A bout of Pool 9, as the reads of the bouts and as the embed of a duty give it. */
const matchRow = ({ id, at: time, status = 'scheduled' }: Bout) => ({
  id,
  pool_id: 'pool-9',
  swiss_round_id: null,
  lice_id: 'lice-1',
  phase_id: 'phase-1',
  scheduled_at: time && at(time),
  planned_duration_override_minutes: null,
  status,
  match_number_label: `L1-P9-${id}`,
  phases: { config_json: null, tournaments: { weapon: 'longsword' } },
  pools: { sort_order: 8 },
  lices: { name: 'Lice 1' },
});
/** Paul's row on one bout, or on the whole Pool. */
const duty = (id: string, bout: Bout | null): SupabaseRow => ({
  id,
  person_id: 'gp-paul',
  event_id: 'event-1',
  role: 'arbitre_table',
  status: 'confirmed',
  pool_id: bout ? null : 'pool-9',
  match_id: bout?.id ?? null,
  matches: bout && matchRow(bout),
});

const FAMILIES = ['own', 'followers'] as const;
type Family = (typeof FAMILIES)[number];

/** One family's scheduler over these bouts and rows, asked by one row, as the lock asks. */
function setup(
  family: Family,
  bouts: readonly Bout[],
  rows: readonly SupabaseRow[],
  held: Record<string, HeldAlert> = {},
) {
  const removed: string[] = [];
  const queue = holdingQueue(held, removed);
  const db = mockSupabase({
    matches: { rows: bouts.map(matchRow) },
    referee_assignments: { rows: [...rows] },
    global_persons: {
      rows: [{ id: 'gp-paul', claimed_by_user_id: 'u-paul', display_name: 'Paul Roux' }],
    },
    persons: { rows: [{ id: 'paul', global_person_id: 'gp-paul', event_id: 'event-1' }] },
    follows: {
      rows: [
        {
          followed_person_id: 'paul',
          follower_user_id: 'nina',
          notify_match_start: true,
          notify_referee_start: true,
          notify_workshop_start: true,
        },
      ],
    },
    directory_follows: { rows: [] },
    notification_preferences: { rows: [] },
    referee_skills: { rows: [{ id: 'arbitre_table', name: 'Table', color: 'purple' }] },
  });
  const own = new NotificationSchedulerService(queue as never, db as never);
  const followers = new FollowNotificationSchedulerService(queue as never, db as never);
  const ask = (now = NOW) =>
    family === 'own'
      ? own.scheduleRefereeAssignmentStarting(String(rows[0]!['id']), now)
      : followers.scheduleRefereeStarting(String(rows[0]!['id']), now);
  const waits = () =>
    [...queue.jobs.values()].filter((job) => !job.finishedOn).map((job) => job.data) as Array<{
      startsAt: string;
      body: string;
      entityId: string;
    }>;
  return { ask, waits, removed, queue };
}

const ALERT: Record<Family, string> = {
  own: 'notification.referee_starting.pool-9_arbitre_table_gp-paul.u-paul',
  followers: 'follow.referee_starting.pool-9_arbitre_table_gp-paul.nina',
};
const planOf = (bouts: readonly Bout[]) =>
  Object.fromEntries(bouts.map((bout) => [bout.id, bout.at && at(bout.at)]));
const rung = (family: Family, startsAt: string, ...bouts: Bout[]) => ({
  [ALERT[family]]: {
    finishedOn: 1,
    returnvalue: ALERT_SENT,
    data: { startsAt: at(startsAt), boutStarts: planOf(bouts) },
  },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(FAMILIES)('the bout an alert names (%s)', (family) => {
  it('is the one left, never a voided one with a lower row id', async () => {
    const voided = { id: 'M01', at: '10:00', status: 'voided' };
    const left = { id: 'M02', at: '10:20' };
    const { ask, waits } = setup(family, [voided, left], [duty('r-1', voided), duty('r-2', left)]);
    await ask();
    expect(waits()).toEqual([expect.objectContaining({ entityId: 'r-2', startsAt: at('10:20') })]);
    expect(waits()[0]!.body).toContain('LSW-P9-M02');
  });
});

/** Marc's story: he refereed bout 2 at 9:00, and it is over. Bouts 8 and 9 are at 14:00. */
describe.each(FAMILIES)('a duty under way (%s)', (family) => {
  const two = { id: 'M02', at: '09:00', status: 'completed' };
  const eight = { id: 'M08', at: '14:00' };
  const nine = { id: 'M09', at: '14:10' };
  const BOUTS = [two, eight, nine];

  it('rings before the bouts he was given since, once', async () => {
    const rows = [duty('r-9', nine), duty('r-2', two), duty('r-8', eight)];
    const { ask, waits, queue } = setup(family, BOUTS, rows, rung(family, '09:00', two));
    await ask();
    await ask();
    expect(waits()).toEqual([
      expect.objectContaining({
        entityId: 'r-8',
        startsAt: at('14:00'),
        boutStarts: planOf(BOUTS),
      }),
    ]);
    // It rang. The board is locked again after bout 8: nothing new to say of bout 9.
    const after = setup(
      family,
      [two, { ...eight, status: 'completed' }, nine],
      rows,
      rung(family, '14:00', ...BOUTS),
    );
    await after.ask(new Date(at('14:06')));
    expect(after.waits()).toEqual([]);
    expect(after.queue.jobs.get(ALERT[family])?.finishedOn).toBe(1);
    expect(queue.jobs.size).toBe(1);
  });

  it('is quiet for whoever is at work on the bouts he was called for', async () => {
    const pool = duty('p', null);
    const before = [two, { id: 'M03', at: '10:00' }];
    const known = rung(family, '09:00', ...before, { id: 'M04', at: '10:20' });
    const whole = setup(family, before, [pool], known);
    await whole.ask();
    expect(whole.waits()).toEqual([]);
    // The Pool written again bout by bout, and one of them taken from him: other rows, no new bout.
    const byBout = setup(family, before, [duty('n-3', before[1]!), duty('n-2', two)], known);
    await byBout.ask();
    expect(byBout.waits()).toEqual([]);
  });

  /** Paul's story (ruling 1073): bouts 1 to 5 are over at 11:00, and bouts 6 to 10 were at 11:30. */
  describe('whose last bouts move', () => {
    const over = { id: 'M05', at: '11:00', status: 'completed' };
    const left = (hour: string) => [6, 7].map((n) => ({ id: `M0${n}`, at: `${hour}:3${n - 6}` }));
    const knew = rung(family, '11:00', over, ...left('11'));
    const eleven = new Date(at('11:02'));

    it('rings again before the new time', async () => {
      const { ask, waits, queue } = setup(family, [over, ...left('15')], [duty('p', null)], knew);
      await ask(eleven);
      expect(waits()).toEqual([
        expect.objectContaining({
          startsAt: at('15:30'),
          boutStarts: planOf([over, ...left('15')]),
        }),
      ]);
      // 15:30 less 10 minutes, from 11:02.
      expect(queue.add.mock.calls[0]![2]).toMatchObject({ delay: (4 * 60 + 18) * 60_000 });
    });

    it('is quiet for a ring that runs ten minutes late', async () => {
      const late = [6, 7].map((n) => ({ id: `M0${n}`, at: `11:4${n - 6}` }));
      const { ask, waits } = setup(family, [over, ...late], [duty('p', null)], knew);
      await ask(eleven);
      expect(waits()).toEqual([]);
    });
  });

  it('a first lock in the middle of it rings before the next bout that waits', async () => {
    const { ask, waits } = setup(family, BOUTS, [duty('p', null)]);
    await ask();
    expect(waits()).toEqual([expect.objectContaining({ entityId: 'p', startsAt: at('14:00') })]);
  });
});

describe.each(FAMILIES)('a duty whose rows changed before its start (%s)', (family) => {
  const first = { id: 'M01', at: '10:00' };
  const second = { id: 'M02', at: '10:10' };

  it('does not ring twice for one start, though the row the alert was about is gone', async () => {
    const { ask, waits } = setup(
      family,
      [first, second],
      // The Pool's own row rang at 9:50. It is one row per bout now.
      [duty('n-1', first), duty('n-2', second)],
      rung(family, '10:00', first, second),
    );
    await ask();
    expect(waits()).toEqual([]);
  });

  it('forgets the old start when its first bout was taken from him', async () => {
    const waiting = {
      [ALERT[family]]: { data: { startsAt: at('10:00'), boutStarts: planOf([first, second]) } },
    };
    const { ask, waits } = setup(family, [first, second], [duty('n-2', second)], waiting);
    await ask();
    expect(waits()).toEqual([
      expect.objectContaining({
        entityId: 'n-2',
        startsAt: at('10:10'),
        boutStarts: planOf([second]),
      }),
    ]);
  });
});
