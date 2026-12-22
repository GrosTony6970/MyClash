/**
 * The facts behind the dashboard's Backups page (ops dashboard spec, slice 5): what a recorded run
 * says, when the schedule last changed, whether the history could be read, and the runner's answer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  backupSetsFromArtifacts,
  DEFAULT_BACKUP_SCHEDULE,
  readBackupHistory,
  readBackupHistoryState,
  readBackupSchedule,
  writeBackupSchedule,
} from './backup-core.mjs';
import {
  BACKUP_HISTORY_LIMIT,
  backupHistoryAnswer,
  historyRecord,
} from './backup-history-answer.mjs';

const root = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'backup-answer-'));
  await mkdir(path.join(dir, 'data'));
  return dir;
};
const operation = (extra = {}) => ({
  id: 'op-1',
  kind: 'backup',
  status: 'success',
  startedAt: '2026-12-22T07:40:00.000Z',
  finishedAt: '2026-12-22T07:42:00.000Z',
  scheduled: true,
  dueAt: '2026-12-22T03:00:00.000Z',
  ...extra,
});

test('a record keeps when the night was due, and whether a bucket was in use', () => {
  const night = historyRecord(operation(), { bucketUsed: true });
  assert.equal(night.dueAt, '2026-12-22T03:00:00.000Z');
  assert.equal(night.startedAt, '2026-12-22T07:40:00.000Z');
  assert.equal(night.bucketUsed, true);
  const byHand = historyRecord(operation({ scheduled: false, dueAt: undefined }), {
    bucketUsed: false,
  });
  assert.deepEqual([byHand.dueAt, byHand.bucketUsed, byHand.scheduled], [null, false, false]);
});

test('the schedule says since when it is due at these times: "keep the last N" does not move it', async () => {
  const dir = await root();
  const file = path.join(dir, 'data', 'backup-schedule.json');
  // A file from before this field: the last save is the best it knows.
  const { timingSince: _none, ...old } = DEFAULT_BACKUP_SCHEDULE;
  await writeFile(file, JSON.stringify({ ...old, updatedAt: '2026-12-01T10:00:00.000Z' }));
  assert.equal((await readBackupSchedule(dir)).timingSince, '2026-12-01T10:00:00.000Z');

  const kept = await writeBackupSchedule(dir, { ...old, retentionCountLocal: 20 });
  assert.equal(kept.timingSince, '2026-12-01T10:00:00.000Z');
  assert.notEqual(kept.updatedAt, '2026-12-01T10:00:00.000Z');

  for (const change of [{ enabled: false }, { hourUtc: 5 }, { frequency: 'weekly' }]) {
    const before = await readBackupSchedule(dir);
    const moved = await writeBackupSchedule(dir, { ...before, ...change });
    assert.equal(moved.timingSince, moved.updatedAt, JSON.stringify(change));
  }
  // A caller cannot set it.
  const sent = await writeBackupSchedule(dir, {
    ...(await readBackupSchedule(dir)),
    timingSince: '2020-01-01T00:00:00.000Z',
  });
  assert.notEqual(sent.timingSince, '2020-01-01T00:00:00.000Z');
  assert.equal(JSON.parse(await readFile(file, 'utf8')).timingSince, sent.timingSince);
});

test('a schedule never saved, then saved for its retention alone, has no such date', async () => {
  const dir = await root();
  assert.equal((await readBackupSchedule(dir)).timingSince, null);
  await writeBackupSchedule(dir, { ...DEFAULT_BACKUP_SCHEDULE, retentionCountLocal: 7 });
  assert.equal((await readBackupSchedule(dir)).timingSince, null);
});

test('no history file, and one that cannot be read, are two answers', async () => {
  const dir = await root();
  assert.deepEqual(await readBackupHistoryState(dir), { historyRead: 'none', records: [] });
  const file = path.join(dir, 'data', 'backup-history.json');
  for (const torn of ['[{"id":"a"', '{"id":"a"}']) {
    await writeFile(file, torn);
    assert.deepEqual(await readBackupHistoryState(dir), { historyRead: 'failed', records: [] });
    assert.deepEqual(await readBackupHistory(dir), []);
  }
  await writeFile(file, '[{"id":"a"}]');
  assert.deepEqual(await readBackupHistoryState(dir), {
    historyRead: 'ok',
    records: [{ id: 'a' }],
  });
});

const artifact = (kind, timestamp, extra = {}) => ({
  kind,
  timestamp,
  filename: `${kind}-${timestamp}.marker`,
  sizeBytes: kind === 'db' ? 6 : 4,
  ...extra,
});
const answer = (extra = {}) =>
  backupHistoryAnswer({
    schedule: DEFAULT_BACKUP_SCHEDULE,
    history: [
      historyRecord(operation({ status: 'failed', error: 'marker-error: a quoted row' }), {
        bucketUsed: true,
      }),
    ],
    historyRead: 'ok',
    sets: backupSetsFromArtifacts({
      localArtifacts: [artifact('db', '20261222T074000Z'), artifact('storage', '20261222T074000Z')],
      cloudArtifacts: [artifact('db', '20261222T074000Z')],
      uploadArtifacts: [
        artifact('db', '20261101T030000Z', { uploadId: 'upload-20261101T030000Z' }),
      ],
    }),
    cloudConfigured: true,
    cloudRead: 'ok',
    now: new Date('2026-12-22T08:00:00Z'),
    ...extra,
  });

test('the answer: the schedule, the results, what each set holds, and no text of a run', () => {
  const out = answer();
  assert.equal(out.generatedAt, '2026-12-22T08:00:00.000Z');
  assert.equal(out.nextRunAt, '2026-12-23T03:00:00.000Z');
  assert.equal(out.schedule.retentionCountLocal, 14);
  assert.deepEqual(
    [out.history[0].status, out.history[0].dueAt, out.history[0].bucketUsed],
    ['failed', '2026-12-22T03:00:00.000Z', true],
  );
  // The upload is a file someone brought: no backup of this server.
  assert.deepEqual(out.sets, [
    {
      timestamp: '20261222T074000Z',
      vps: { database: true, images: true, bytes: 10 },
      bucket: { database: true, images: false, bytes: 6 },
    },
  ]);
  assert.deepEqual(
    [out.historyRead, out.historyFull, out.running, out.cloudConfigured, out.cloudRead],
    ['ok', false, null, true, 'ok'],
  );
  assert.ok(!JSON.stringify(out).includes('marker'), 'a file name or an error text passed');
});

test('it shows the whole ring, says when it is full, and a backup in progress by its start', () => {
  const history = Array.from({ length: BACKUP_HISTORY_LIMIT }, () =>
    historyRecord(operation(), { bucketUsed: true }),
  );
  const out = answer({ history, running: { startedAt: 's', logTail: ['marker-line'] } });
  assert.equal(out.history.length, 50);
  assert.equal(out.historyFull, true);
  assert.deepEqual(out.running, { startedAt: 's' });
});
