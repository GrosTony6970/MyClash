/**
 * What the worker does once the names that entered a bout are checked: it sets the reminders of those
 * bouts, and tells every change not told yet.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, writesTo } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import * as sentry from '../../common/observability/sentry';
import {
  bout,
  build,
  forgotten,
  nextClash,
  note,
  NOW,
  refresh,
  startClean,
} from './name-arrivals.fixtures';
import { tellArrivalCheckFailed, tellRefereeChanges } from './referee-change-notice';

vi.mock('./referee-change-notice', () => ({
  tellArrivalCheckFailed: vi.fn(async () => undefined),
  tellRefereeChanges: vi.fn(async () => undefined),
}));

describe('once the new names are checked, the worker', () => {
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

  describe('sets the reminders of the bouts the names entered', () => {
    // On Friday the bout was placed for nobody, so no Fighter of it had a reminder.
    const started = { ...bout('semi-2', 'reg-lena'), status: 'running' };
    const notes = () => [
      note('n1'),
      note('n2', { match_id: 'semi-2', registration_id: 'reg-lena' }),
      note('n3'),
    ];

    it('once, for those that still wait, also when nobody referees anything', async () => {
      const { db, service } = build(notes(), {
        matches: [bout('semi-1', 'reg-paul'), started],
        referee_assignments: [],
      });
      await service.runOnce();
      expect(refresh.mock.calls).toEqual([
        [
          [
            { matchId: 'semi-1', registrationId: 'reg-paul' },
            { matchId: 'semi-1', registrationId: 'reg-paul' },
          ],
        ],
      ]);
      expect(forgotten(db)).toEqual(['n1', 'n2', 'n3']);
    });

    it('a refresh that fails is logged, and the notes still go', async () => {
      refresh.mockRejectedValue(new Error('redis at 10.0.0.7'));
      const { db, service } = build([note('n1')]);
      nextClash.mockResolvedValue(null);
      await service.runOnce();
      expect(warnings()).toEqual(['The reminders of new names were not set: Error']);
      expect(forgotten(db)).toEqual(['n1']);
    });

    it('not at a try that failed, or each retry would ring again; at the last one, yes', async () => {
      vi.spyOn(sentry, 'captureApiException').mockImplementation(() => undefined);
      nextClash.mockRejectedValue(new Error('board down'));
      await build([note('n1')]).service.runOnce();
      expect(refresh).not.toHaveBeenCalled();
      await build([note('n1', { attempts: 4 })]).service.runOnce();
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  describe('tells what was changed', () => {
    const untold = (id: string, event_id: string) => ({ id, event_id, told_at: null });
    const toldEvents = () => vi.mocked(tellRefereeChanges).mock.calls.map(([, eventId]) => eventId);

    it('every Event with a change not told yet, after the notes and with no note at all', async () => {
      const left = [untold('c1', 'e1'), untold('c2', 'e1'), untold('c3', 'e7')];
      const { db, service } = build([], { referee_duty_changes: left });
      await service.runOnce();
      expect(toldEvents()).toEqual(['e1', 'e7']);
      expect(vi.mocked(tellRefereeChanges).mock.calls[0]![0]).toMatchObject({
        supabase: db,
        notifications: { the: 'notifications' },
        followNotifications: { the: 'followNotifications' },
        notificationEvents: { the: 'notificationEvents' },
        domain: 'myclash.test',
      });
      expect(filtersFor(db.from, 'referee_duty_changes', 'is')).toContainEqual(['told_at', null]);
    });

    it('also when the notes could not be read', async () => {
      const { db, service } = build([], { referee_duty_changes: [untold('c1', 'e1')] });
      const read = db.from.getMockImplementation()!;
      db.from.mockImplementation((table) => {
        if (table === 'bout_name_arrivals') throw new Error('connection reset');
        return read(table);
      });
      await expect(service.runOnce()).rejects.toThrow('connection reset');
      expect(toldEvents()).toEqual(['e1']);
    });

    it('nobody once the worker stops: the next start tells', async () => {
      const { service } = build([], { referee_duty_changes: [untold('c1', 'e1')] });
      service.onModuleDestroy();
      await service.runOnce();
      expect(toldEvents()).toEqual([]);
    });

    it('removes the changes told more than a day ago, once an hour', async () => {
      const { db, service } = build([]);
      const purges = () =>
        writesTo(db, 'referee_duty_changes').filter((write) => write.op === 'delete');
      await service.runOnce();
      await service.runOnce();
      expect(purges()).toHaveLength(1);
      expect(purges()[0]!.filters).toEqual([
        { method: 'lt', args: ['told_at', '2026-12-12T10:00:00.000Z'] },
      ]);
      vi.setSystemTime(new Date(NOW.getTime() + 3_600_000));
      await service.runOnce();
      expect(purges()).toHaveLength(2);
    });
  });
});
