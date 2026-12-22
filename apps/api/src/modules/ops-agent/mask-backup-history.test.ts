import { describe, expect, it } from 'vitest';
import { maskBackupHistory } from './mask-backup-history';

// Ops dashboard slice 5: the runner's backup history crosses the door field by field.

const SCHEDULE = {
  enabled: true,
  frequency: 'daily',
  hourUtc: 3,
  minuteUtc: 0,
  dayOfWeek: 1,
  dayOfMonth: 1,
  retentionCountLocal: 14,
  retentionCountCloud: 60,
  timingSince: '2026-12-01T10:00:00.000Z',
};
const RUN = {
  kind: 'backup',
  status: 'failed',
  scheduled: true,
  startedAt: '2026-12-22T03:00:00.000Z',
  finishedAt: '2026-12-23T03:00:00.000Z',
  dueAt: '2026-12-22T03:00:00.000Z',
  bucketUsed: true,
  code: 'scheduled_backup_missed_deploy',
};
const SET = {
  timestamp: '20261221T030002Z',
  vps: { database: true, images: true, bytes: 100 },
  bucket: { database: true, images: false, bytes: 60 },
};
const ANSWER = {
  generatedAt: '2026-12-22T05:05:00.000Z',
  schedule: SCHEDULE,
  nextRunAt: '2026-12-23T03:00:00.000Z',
  history: [RUN],
  historyFull: false,
  historyRead: 'ok',
  running: { startedAt: '2026-12-22T05:04:00.000Z' },
  cloudConfigured: true,
  cloudRead: 'ok',
  sets: [SET],
};

describe('maskBackupHistory', () => {
  it('passes every field the dashboard judges a night by', () => {
    expect(maskBackupHistory(ANSWER)).toEqual(ANSWER);
  });

  it('passes nothing it does not name: no error text, file name, path or log line', () => {
    const masked = maskBackupHistory({
      ...ANSWER,
      extra: 'marker',
      schedule: { ...SCHEDULE, timezoneLabel: 'marker', updatedAt: 'marker' },
      history: [{ ...RUN, id: 'marker', error: 'marker', backupId: 'marker', source: 'marker' }],
      running: { ...ANSWER.running, logTail: ['marker'] },
      sets: [
        { ...SET, filename: 'marker', vps: { ...SET.vps, path: '/marker' } },
        { ...SET, timestamp: 'marker' },
      ],
    });
    expect(masked).toEqual(ANSWER);
    expect(JSON.stringify(masked)).not.toContain('marker');
  });

  it('reads an odd word, number or time as null, and a run with an unknown code as having none', () => {
    const odd = maskBackupHistory({
      ...ANSWER,
      generatedAt: 'today',
      schedule: { ...SCHEDULE, frequency: 'yearly', hourUtc: 3.5, enabled: 'yes' },
      history: [{ ...RUN, kind: 'wipe', status: 'odd', code: 'pg_dump: a quoted row', dueAt: 1 }],
      historyRead: 'torn',
      cloudRead: 'slow',
      cloudConfigured: 'yes',
      running: null,
    });
    expect(odd.generatedAt).toBeNull();
    expect(odd.schedule).toMatchObject({ frequency: null, hourUtc: null, enabled: null });
    expect(odd.history[0]).toMatchObject({ kind: null, status: null, code: null, dueAt: null });
    expect([odd.historyRead, odd.cloudRead, odd.cloudConfigured, odd.running]).toEqual(
      Array(4).fill(null),
    );
    expect(maskBackupHistory({}).history).toEqual([]);
    expect(maskBackupHistory({}).schedule.enabled).toBeNull();
  });
});
