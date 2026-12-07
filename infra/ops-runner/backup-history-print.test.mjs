import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_BACKUP_SCHEDULE, readBackupHistory } from './backup-core.mjs';
import { describeBackupHistory, HISTORY_SHOWN } from './backup-history-print.mjs';

const record = (i, extra = {}) => ({
  id: `op-${i}`,
  kind: 'backup',
  status: 'success',
  startedAt: `2026-12-${String(i).padStart(2, '0')}T01:00:00.000Z`,
  finishedAt: `2026-12-${String(i).padStart(2, '0')}T01:02:00.000Z`,
  scheduled: true,
  backupId: `202612${String(i).padStart(2, '0')}T010000Z`,
  source: null,
  error: null,
  code: null,
  ...extra,
});

test('a record is printed without its error text, its code kept', () => {
  const out = describeBackupHistory({
    schedule: DEFAULT_BACKUP_SCHEDULE,
    history: [record(1, { status: 'failed', error: 'pg_dump: a quoted row', code: 'dump_failed' })],
  });
  assert.equal(out.history.length, 1);
  assert.equal(out.history[0].status, 'failed');
  assert.equal(out.history[0].code, 'dump_failed');
  assert.ok(!('error' in out.history[0]));
  assert.ok(!JSON.stringify(out).includes('quoted row'));
});

test('the newest records come first, at most HISTORY_SHOWN, with the total', () => {
  const history = Array.from({ length: 20 }, (_v, i) => record(i + 1));
  const out = describeBackupHistory({ schedule: DEFAULT_BACKUP_SCHEDULE, history });
  assert.equal(out.historyTotal, 20);
  assert.equal(out.history.length, HISTORY_SHOWN);
  assert.equal(out.history[0].backupId, '20261220T010000Z');
  assert.equal(out.history.at(-1).backupId, '20261206T010000Z');
});

test('the next run is the schedule next slot, and none when the schedule is off', () => {
  const now = new Date('2026-12-07T08:00:00Z');
  const on = describeBackupHistory({ schedule: DEFAULT_BACKUP_SCHEDULE, history: [], now });
  assert.equal(new Date(on.nextRunAt).toISOString(), '2026-12-08T03:00:00.000Z');
  const off = describeBackupHistory({
    schedule: { ...DEFAULT_BACKUP_SCHEDULE, enabled: false },
    history: [],
    now,
  });
  assert.equal(off.nextRunAt, null);
});

test('readBackupHistory: a missing or torn file is no history; a list is read', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'backup-history-'));
  assert.deepEqual(await readBackupHistory(root), []);
  await mkdir(path.join(root, 'data'));
  await writeFile(path.join(root, 'data', 'backup-history.json'), '[{"id":"a"');
  assert.deepEqual(await readBackupHistory(root), []);
  await writeFile(path.join(root, 'data', 'backup-history.json'), '[{"id":"a"}]\n');
  assert.deepEqual(await readBackupHistory(root), [{ id: 'a' }]);
});
