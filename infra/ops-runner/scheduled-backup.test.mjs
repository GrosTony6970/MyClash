import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BACKUP_SCHEDULE } from './backup-core.mjs';
import { createScheduledBackup, missedBackupRecord } from './scheduled-backup.mjs';

const DAILY = { ...DEFAULT_BACKUP_SCHEDULE, frequency: 'daily', hourUtc: 3, minuteUtc: 0 };
const at = (day, hh, mm, ss = 0) => new Date(Date.UTC(2026, 9, day, hh, mm, ss));

/** A scheduler whose lock answers come from `answers`, one per attempt (the last one repeats). */
function harness(answers) {
  const attempts = [];
  const missed = [];
  const scheduler = createScheduledBackup({
    start: async (slot) => {
      attempts.push(slot.slotAt.toISOString());
      return answers[Math.min(attempts.length - 1, answers.length - 1)];
    },
    recordMissed: async (slot, now) => {
      missed.push({ runKey: slot.runKey, now: now.toISOString(), refusal: slot.refusal });
    },
  });
  return { scheduler, attempts, missed };
}

test('a free slot runs once', async () => {
  const { scheduler, attempts } = harness(['running']);
  assert.equal(await scheduler.tick(DAILY, at(30, 2, 59, 40)), 'idle');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 10)), 'running');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 40)), 'idle');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 1, 10)), 'idle');
  assert.equal(attempts.length, 1);
});

test('a busy night is retried every tick, past its minute, until it runs (ruling 217)', async () => {
  const { scheduler, attempts, missed } = harness(['busy', 'busy', 'busy', 'running']);
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 10)), 'busy');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 40)), 'busy');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 1, 10)), 'busy');
  assert.equal(await scheduler.tick(DAILY, at(30, 5, 12, 0)), 'running');
  assert.equal(await scheduler.tick(DAILY, at(30, 5, 12, 30)), 'idle');
  assert.equal(attempts.length, 4);
  // Each try, the last at 05:12, says the night was due at 03:00.
  assert.deepEqual([...new Set(attempts)], ['2026-10-30T03:00:00.000Z']);
  assert.deepEqual(missed, []);
});

test('a night still busy at the next slot is recorded as missed, and the new night is tried', async () => {
  const { scheduler, attempts, missed } = harness(['busy']);
  await scheduler.tick(DAILY, at(30, 3, 0, 10));
  await scheduler.tick(DAILY, at(31, 2, 59, 50));
  assert.deepEqual(missed, []);
  assert.equal(await scheduler.tick(DAILY, at(31, 3, 0, 10)), 'busy');
  assert.deepEqual(missed, [
    { runKey: '2026-10-30T03:00Z', now: at(31, 3, 0, 10).toISOString(), refusal: 'busy' },
  ]);
  assert.equal(attempts.length, 3, 'the new night is tried in the same tick');
  await scheduler.tick(DAILY, at(31, 3, 0, 40));
  assert.equal(missed.length, 1, 'one record per night');
});

test('the next slot is read from the schedule in force, not the one of the night', async () => {
  const { scheduler, missed } = harness(['busy']);
  await scheduler.tick(DAILY, at(30, 3, 0, 10));
  await scheduler.tick(DAILY, at(30, 5, 0, 30));
  assert.deepEqual(missed, []);
  const hourly = { ...DAILY, frequency: 'hourly' };
  await scheduler.tick(hourly, at(30, 5, 0, 40));
  assert.deepEqual(
    missed.map((entry) => entry.runKey),
    ['2026-10-30T03:00Z'],
    'hourly: the next slot after 03:00 was 04:00, already past',
  );
});

test('a schedule turned off while a night waits ends the wait as missed', async () => {
  const { scheduler, attempts, missed } = harness(['busy']);
  await scheduler.tick(DAILY, at(30, 3, 0, 10));
  assert.equal(await scheduler.tick({ ...DAILY, enabled: false }, at(30, 3, 0, 40)), 'idle');
  assert.equal(missed.length, 1);
  assert.equal(attempts.length, 1);
});

test('a night whose lock could not be written ran and failed: no retry, no missed record', async () => {
  const { scheduler, attempts, missed } = harness(['failed', 'running']);
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 10)), 'failed');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 40)), 'idle');
  await scheduler.tick(DAILY, at(31, 3, 0, 10));
  assert.deepEqual(missed, []);
  assert.equal(attempts.length, 2, 'the next night is tried as usual');
});

test('one attempt at a time: a tick during an attempt does not start another', async () => {
  let release;
  const attempts = [];
  const scheduler = createScheduledBackup({
    start: () => {
      attempts.push(1);
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    recordMissed: async () => undefined,
  });
  const first = scheduler.tick(DAILY, at(30, 3, 0, 10));
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 40)), 'in-flight');
  release('running');
  assert.equal(await first, 'running');
  assert.equal(attempts.length, 1);
});

test('a missed night is a failed scheduled backup in the history', () => {
  const record = missedBackupRecord(
    { runKey: '2026-10-30T03:00Z', slotAt: at(30, 3, 0) },
    at(31, 3, 0, 10),
  );
  assert.equal(record.kind, 'backup');
  assert.equal(record.status, 'failed');
  assert.equal(record.scheduled, true);
  assert.equal(record.code, 'scheduled_backup_missed');
  assert.equal(record.startedAt, '2026-10-30T03:00:00.000Z');
  assert.equal(record.dueAt, '2026-10-30T03:00:00.000Z');
  assert.equal(record.finishedAt, '2026-10-31T03:00:10.000Z');
  assert.match(record.error, /did not run/u);
  assert.match(record.id, /^[0-9a-f-]{36}$/u);
});

// The catch-up (2026-12-07): a deploy refused the 03:00 night, then replaced the runner at 03:04.
// The new runner reads the history at start: the night has no record, so it is pending again.
const ran = (startedAt, extra = {}) => ({
  kind: 'backup',
  status: 'success',
  scheduled: true,
  startedAt,
  ...extra,
});

test('at start, a night with no record since its slot is tried at the next tick', async () => {
  const { scheduler, attempts } = harness(['running']);
  scheduler.resume(DAILY, [ran('2026-10-29T03:00:05.000Z')], at(30, 3, 4));
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 4, 20)), 'running');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 4, 50)), 'idle');
  assert.equal(attempts.length, 1);
});

test('at start, a night that ran, failed or was recorded missed is not tried again', async () => {
  for (const record of [
    ran('2026-10-30T03:00:05.000Z'),
    ran('2026-10-30T03:20:00.000Z', { status: 'failed' }),
    missedBackupRecord({ runKey: 'k', slotAt: at(30, 3, 0) }, at(31, 3, 0)),
  ]) {
    const { scheduler, attempts } = harness(['running']);
    scheduler.resume(DAILY, [record], at(30, 9, 0));
    assert.equal(await scheduler.tick(DAILY, at(30, 9, 0, 20)), 'idle', record.startedAt);
    assert.equal(attempts.length, 0);
  }
});

test('at start, a backup started by hand does not stand for the night', async () => {
  const { scheduler, attempts } = harness(['running']);
  scheduler.resume(DAILY, [ran('2026-10-30T03:30:00.000Z', { scheduled: false })], at(30, 9, 0));
  assert.equal(await scheduler.tick(DAILY, at(30, 9, 0, 20)), 'running');
  assert.equal(attempts.length, 1);
});

test("at start in the slot's own minute, a tick in that minute runs the night once", async () => {
  const { scheduler, attempts } = harness(['running']);
  scheduler.resume(DAILY, [], at(30, 3, 0, 5));
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 10)), 'running');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 0, 40)), 'idle');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 1, 10)), 'idle');
  assert.equal(attempts.length, 1);
});

test("at start late in the slot's minute, the first tick is past it and still runs the night", async () => {
  // The timer's first tick comes 30 s after the start: 03:00:45 → 03:01:15, no longer 03:00.
  const { scheduler, attempts } = harness(['running']);
  scheduler.resume(DAILY, [], at(30, 3, 0, 45));
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 1, 15)), 'running');
  assert.equal(attempts.length, 1);
});

test('at start, a missed night is caught up though "keep the last N" was saved since', async () => {
  const saved = {
    ...DAILY,
    updatedAt: '2026-10-30T10:00:00.000Z',
    timingSince: '2026-10-01T10:00:00.000Z',
  };
  const { scheduler } = harness(['running']);
  scheduler.resume(saved, [], at(30, 12, 0));
  assert.equal(await scheduler.tick(saved, at(30, 12, 0, 20)), 'running');
});

test('at start, a slot older than the last change of the times is not caught up', async () => {
  // Ran at 03:00 under the old schedule; changed at 10:00 to 04:00; restarted at 12:00.
  const changed = { ...DAILY, hourUtc: 4, timingSince: '2026-10-30T10:00:00.000Z' };
  const { scheduler, attempts } = harness(['running']);
  scheduler.resume(changed, [ran('2026-10-30T03:00:05.000Z')], at(30, 12, 0));
  assert.equal(await scheduler.tick(changed, at(30, 12, 0, 20)), 'idle');
  assert.equal(attempts.length, 0);
});

test('at start with the schedule off, nothing is pending', async () => {
  const { scheduler, attempts } = harness(['running']);
  scheduler.resume({ ...DAILY, enabled: false }, [], at(30, 9, 0));
  assert.equal(await scheduler.tick({ ...DAILY, enabled: false }, at(30, 9, 0, 20)), 'idle');
  assert.equal(attempts.length, 0);
});

test('a night found again at start waits out a deploy, and is missed at the next slot', async () => {
  const { scheduler, attempts, missed } = harness(['deploy']);
  scheduler.resume(DAILY, [], at(30, 3, 4));
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 4, 20)), 'deploy');
  assert.equal(await scheduler.tick(DAILY, at(30, 3, 4, 50)), 'deploy');
  await scheduler.tick(DAILY, at(31, 3, 0, 10));
  assert.deepEqual(
    missed.map((m) => [m.runKey, m.refusal]),
    [['2026-10-30T03:00:00.000Z', 'deploy']],
  );
  assert.ok(attempts.length >= 3);
});

test('a missed night says its cause: a deploy, or another operation', () => {
  const slot = { runKey: 'k', slotAt: at(30, 3, 0) };
  const deploy = missedBackupRecord({ ...slot, refusal: 'deploy' }, at(31, 3, 0, 10));
  assert.equal(deploy.code, 'scheduled_backup_missed_deploy');
  assert.match(deploy.error, /deploy/u);
  const busy = missedBackupRecord({ ...slot, refusal: 'busy' }, at(31, 3, 0, 10));
  assert.equal(busy.code, 'scheduled_backup_missed');
  // A night waiting for a deploy, then for a restore: the last refusal is the cause.
  assert.equal(missedBackupRecord(slot, at(31, 3, 0, 10)).code, 'scheduled_backup_missed');
});

test('the last refusal of a waiting night is the one it is missed with', async () => {
  const { scheduler, missed } = harness(['deploy', 'busy']);
  await scheduler.tick(DAILY, at(30, 3, 0, 10));
  await scheduler.tick(DAILY, at(30, 3, 0, 40));
  await scheduler.tick(DAILY, at(31, 3, 0, 10));
  assert.equal(missed[0].refusal, 'busy');
});
