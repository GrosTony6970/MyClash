/**
 * Was every due backup covered? (ops dashboard spec, slice 5, rulings 1601-1605): the door's
 * `backup-history` answer judged night by night, before the page draws it.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { backupNightsPart } from '../.claude/skills/myclash-ops/dashboard-backups.mjs';
import {
  DATABASE,
  NONE,
  SCHEDULE,
  at,
  backupsAnswer,
  byHand,
  missed,
  night,
  set,
} from './lib/ops-backups-fixture.mjs';

const FAILED_RUN = { status: 'failed' };
const nights = (options) => backupNightsPart(backupsAnswer(options));
/** The row of 20 December, after the changes given for that day. */
const the20th = ({ run, files, ...extra }) => {
  const options = { ...extra };
  if (run) options.runs = { 20: run };
  if (files) options.sets = { 20: files };
  const row = nights(options).due.find((r) => r.due === at(20));
  assert.ok(row, 'no row for the 20th');
  return row;
};
const brief = ({ result, vps, bucket }) => [result, vps, bucket];

describe('a night and its result', () => {
  it('ten good nights: a row each, newest first, all worked', () => {
    const part = nights();
    assert.equal(part.read, 'ok');
    assert.deepEqual(
      part.due.map((r) => r.due),
      [22, 21, 20, 19, 18, 17, 16, 15, 14, 13].map((d) => at(d)),
    );
    for (const row of part.due) assert.deepEqual(brief(row), ['worked', 'yes', 'yes'], row.due);
    assert.deepEqual(part.due[0], {
      due: at(22),
      cause: null,
      at: at(22, '03:00:12.000'),
      bytes: 6_400_000,
      result: 'worked',
      vps: 'yes',
      bucket: 'yes',
    });
    assert.equal(part.last, 'worked');
  });

  it('failed, and nothing made it good', () => {
    const row = the20th({ run: [night(20, FAILED_RUN)], files: [] });
    assert.deepEqual(brief(row), ['failed', 'no', 'no']);
    assert.equal(row.cause, 'failed');
    const half = the20th({
      run: [night(20, FAILED_RUN)],
      files: [set(20, { vps: DATABASE, bucket: NONE })],
    });
    assert.deepEqual(brief(half), ['failed', 'database only', 'no']);
  });

  it('missed: held by another job, or by a deploy', () => {
    const busy = the20th({ run: [missed(20)], files: [] });
    assert.deepEqual([...brief(busy), busy.cause], ['missed', 'no', 'no', 'busy']);
    const deploy = the20th({ run: [missed(20, 'scheduled_backup_missed_deploy')], files: [] });
    assert.deepEqual([deploy.result, deploy.cause], ['missed', 'deploy']);
  });

  it('not run when nothing was recorded', () => {
    const row = the20th({ run: [], files: [] });
    assert.deepEqual([...brief(row), row.cause], ['not run', 'no', 'no', 'not recorded']);
  });

  it('made good by another backup before the next night, whatever went wrong', () => {
    const files = [set(20, {}, '05:06:00')];
    for (const [first, cause] of [
      [[night(20, FAILED_RUN)], 'failed'],
      [[missed(20)], 'busy'],
      [[], 'not recorded'],
    ]) {
      const row = the20th({ run: [...first, byHand(20)], files });
      assert.deepEqual([...brief(row), row.cause], ['made good', 'yes', 'yes', cause]);
      assert.equal(row.at, at(20, '05:06:59.000'));
    }
    // A restore that worked is no backup.
    const restore = { ...byHand(20), kind: 'restore' };
    assert.equal(the20th({ run: [night(20, FAILED_RUN), restore], files: [] }).result, 'failed');
  });

  it('a backup by hand one second before the next night counts, one at it does not', () => {
    const failed = [night(20, FAILED_RUN)];
    const last = byHand(21, '02:59', { startedAt: at(21, '02:59:59.000') });
    const next = byHand(21, '03:00', { startedAt: at(21, '03:00:00.000') });
    const result = (extra) =>
      nights({ runs: { 20: failed, 21: [extra, night(21)] }, sets: { 20: [] } }).due.find(
        (r) => r.due === at(20),
      ).result;
    assert.notEqual(result(last), 'failed');
    assert.equal(result(next), 'failed');
  });

  it('a good night with a backup by hand after it stays worked', () => {
    const row = the20th({
      run: [night(20), byHand(20)],
      files: [set(20), set(20, {}, '05:06:00')],
    });
    assert.deepEqual([row.result, row.at], ['worked', at(20, '03:00:12.000')]);
  });

  it('a failed upload is covered on the VPS (ruling 1605), and red once the VPS lets it go', () => {
    const run = [night(20, FAILED_RUN)];
    const row = the20th({ run, files: [set(20, { bucket: NONE })] });
    assert.deepEqual([...brief(row), row.cause], ['no copy in the bucket', 'yes', 'no', 'upload']);
    const part = the20th({ run, files: [set(20, { bucket: DATABASE })] });
    assert.deepEqual(brief(part), ['no copy in the bucket', 'yes', 'database only']);
    // The oldest night here: a bucket that holds newer ones only has not let its copy go.
    const oldest = nights({
      runs: { 13: [night(13, FAILED_RUN)] },
      sets: { 13: [set(13, { bucket: NONE })] },
    });
    assert.deepEqual(brief(oldest.due.at(-1)), ['no copy in the bucket', 'yes', 'no']);
    // With no file left the record alone cannot tell it from a failed dump: red either way.
    assert.equal(the20th({ run, files: [] }).result, 'failed');
    // A record from before slice 5: its files may be a dump cut half-way.
    const old = [night(20, { ...FAILED_RUN, bucketUsed: null, dueAt: null })];
    assert.equal(the20th({ run: old, files: [set(20, { bucket: NONE })] }).result, 'failed');
  });

  it('a repair that made a whole backup wins over the failed upload before it', () => {
    const row = the20th({
      run: [night(20, FAILED_RUN), byHand(20)],
      files: [set(20, { bucket: NONE }), set(20, {}, '05:06:00')],
    });
    assert.deepEqual(brief(row), ['made good', 'yes', 'yes']);
  });
});

describe('a copy that is not there', () => {
  const without = (place, gone) =>
    Object.fromEntries(gone.map((d) => [d, [set(d, { [place]: NONE })]]));
  const words = (part, place) =>
    Object.fromEntries(part.due.map((r) => [r.due.slice(8, 10), r[place]]));

  it('the oldest ones are no longer kept, and stay worked', () => {
    const part = nights({ sets: without('vps', [13, 14, 15]) });
    const vps = words(part, 'vps');
    assert.deepEqual([vps[13], vps[15], vps[16]], ['no longer kept', 'no longer kept', 'yes']);
    assert.ok(part.due.every((r) => r.result === 'worked'));
    // Gone from both places, as "keep the last N" wants it: still no fault.
    const both = nights({ sets: { 13: [], 14: [] } });
    assert.deepEqual(brief(both.due.at(-1)), ['worked', 'no longer kept', 'no longer kept']);
  });

  it('one recent backup deleted by hand is missing, and turns no older night red', () => {
    const part = nights({ sets: { ...without('vps', [13, 14]), 20: [] }, cloudRead: 'off' });
    const of = (day) => part.due.find((r) => r.due === at(day));
    assert.deepEqual(brief(of(20)), ['no copy left', 'no', 'not used']);
    assert.deepEqual(brief(of(13)), ['worked', 'no longer kept', 'not used']);
  });

  it('missing in the bucket only: orange; in both: nothing left', () => {
    assert.deepEqual(brief(the20th({ files: [set(20, { bucket: NONE })] })), [
      'no copy in the bucket',
      'yes',
      'no',
    ]);
    assert.deepEqual(brief(the20th({ files: [] })), ['no copy left', 'no', 'no']);
    assert.deepEqual(brief(the20th({ files: [set(20, { vps: NONE })] })), ['worked', 'no', 'yes']);
  });

  it('an empty bucket holds nothing: its copies are missing, not aged out', () => {
    const part = nights({ sets: without('bucket', [13, 14, 15, 16, 17, 18, 19, 20, 21, 22]) });
    assert.ok(part.due.every((r) => r.result === 'no copy in the bucket'));
  });

  it('a bucket that was not read makes no night bad, and hides no bad one', () => {
    const none = { bucket: NONE };
    const part = nights({
      cloudRead: 'failed',
      runs: { 20: [night(20, FAILED_RUN)] },
      sets: { 19: [], 20: [], 21: [set(21, none)] },
    });
    const of = (day) => brief(part.due.find((r) => r.due === at(day)));
    assert.deepEqual(of(21), ['worked', 'yes', 'not read']);
    // Gone from the VPS: the bucket may well hold it.
    assert.deepEqual(of(19), ['worked', 'no', 'not read']);
    assert.deepEqual(of(20), ['failed', 'no', 'not read']);
    assert.equal(part.kept.bucket, null);
  });

  it('a bucket added last week changes no older night', () => {
    const before = (day) => [night(day, { bucketUsed: false })];
    const part = nights({
      runs: { 13: before(13), 14: before(14), 15: before(15) },
      sets: without('bucket', [13, 14, 15]),
    });
    assert.deepEqual(brief(part.due.at(-1)), ['worked', 'yes', 'not used']);
  });
});

describe('which nights are judged', () => {
  const dues = (part) => part.due.map((r) => r.due);

  it('a history from before slice 5: no due time, no bucket fact, no date of the schedule', () => {
    const old = { dueAt: null, bucketUsed: null };
    const runs = Object.fromEntries(
      [13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((d) => [d, [night(d, old)]]),
    );
    // One started late, held by the lock: it is still the night of 03:00.
    runs[17] = [
      night(17, { ...old, startedAt: at(17, '07:40:00.500'), finishedAt: at(17, '07:41:00.000') }),
    ];
    const part = nights({
      runs,
      sets: { 17: [set(17, {}, '07:40:00')] },
      schedule: { ...SCHEDULE, timingSince: null },
    });
    assert.equal(part.due.length, 10);
    assert.ok(
      part.due.every((r) => r.result === 'worked'),
      JSON.stringify(part.due),
    );
    assert.equal(part.schedule.since, null);
  });

  it('a night whose record is lost but whose files are there worked', () => {
    const row = the20th({ run: [], files: [set(20)] });
    assert.deepEqual(brief(row), ['worked', 'yes', 'yes']);
    // A restore's safety copy covers the night; it was not its backup.
    const restore = { ...byHand(20, '09:00'), kind: 'restore' };
    const safety = the20th({ run: [restore], files: [set(20, {}, '09:00:00')] });
    assert.deepEqual([safety.result, safety.cause], ['made good', 'not recorded']);
  });

  it('since the schedule changed, every slot; before it, what was recorded', () => {
    // Weekly until the 18th at 10:00, daily since: the 14th was due and recorded, the 15th was not.
    const part = nights({
      // The lock held the 14th until 07:40: it was due at 03:00.
      runs: {
        14: [night(14, { startedAt: at(14, '07:40:00.500') })],
        13: [],
        15: [],
        16: [],
        17: [],
        18: [],
        20: [],
      },
      sets: { 13: [], 15: [], 16: [], 17: [], 18: [], 20: [] },
      schedule: { ...SCHEDULE, timingSince: at(18, '10:00:00.000') },
    });
    assert.deepEqual(
      dues(part),
      [22, 21, 20, 19, 14].map((d) => at(d)),
    );
    assert.equal(part.due[2].result, 'not run');
    assert.equal(part.schedule.since, at(18, '10:00:00.000'));
  });

  it('while the schedule is off nothing is due: the recorded nights stay', () => {
    const off = { ...SCHEDULE, enabled: false, timingSince: at(20, '10:00:00.000') };
    const part = nights({
      runs: { 21: [], 22: [] },
      sets: { 21: [], 22: [] },
      schedule: off,
      nextRunAt: null,
    });
    assert.equal(part.due[0].due, at(20));
    assert.equal(part.due.length, 8);
    assert.deepEqual([part.schedule.enabled, part.schedule.nextRunAt], [false, null]);
  });

  it('a full history judges nothing before its first run', () => {
    const extra = { schedule: SCHEDULE };
    assert.equal(nights({ ...extra, historyFull: true }).due.at(-1).due, at(13));
    // Not full: the runner was there and recorded nothing.
    const open = nights(extra).due;
    assert.equal(open.length, 30);
    assert.equal(open.at(-1).result, 'not run');
  });

  it('no record at all, on a schedule never saved: no night to judge', () => {
    const part = nights({
      history: [],
      sets: { 13: [], 14: [], 15: [], 16: [], 17: [], 18: [], 19: [], 20: [], 21: [], 22: [] },
      historyRead: 'none',
      schedule: { ...SCHEDULE, timingSince: null },
    });
    assert.deepEqual([part.due, part.last, part.historyRead], [[], null, 'none']);
    // A record the runner cannot read: no slot reads as "not run".
    const torn = nights({ history: [], historyRead: 'failed' });
    assert.deepEqual([torn.due, torn.historyRead], [[], 'failed']);
  });

  it('weekly and hourly schedules are judged slot by slot, at most 30', () => {
    const weekly = nights({
      schedule: { ...SCHEDULE, frequency: 'weekly', dayOfWeek: 1 },
      historyFull: false,
    });
    assert.deepEqual(dues(weekly).slice(0, 2), [at(21), at(14)]);
    const hourly = nights({ schedule: { ...SCHEDULE, frequency: 'hourly' } });
    assert.equal(hourly.due.length, 30);
    assert.equal(hourly.due[0].due, at(22, '05:00:00.000'));
  });
});

describe('the night in progress', () => {
  const tonight = (extra) => nights({ runs: { 22: [] }, sets: { 22: [] }, ...extra }).due[0];

  it('not run yet, or running now', () => {
    assert.equal(tonight({}).result, 'not run yet');
    assert.equal(tonight({ running: { startedAt: at(22, '05:04:30.500') } }).result, 'running now');
  });

  it('a repair in progress on a failed night is running now', () => {
    const row = nights({
      runs: { 22: [night(22, FAILED_RUN)] },
      sets: { 22: [] },
      running: { startedAt: at(22, '05:04:30.500') },
    }).due[0];
    assert.equal(row.result, 'running now');
  });

  it('the files of a backup still uploading are not a backup with no copy', () => {
    const uploading = {
      running: { startedAt: at(22, '05:04:30.500') },
      sets: { 22: [set(22, { bucket: NONE }, '05:04:30')] },
    };
    assert.equal(tonight(uploading).result, 'running now');
  });
});

describe('the rest of the part', () => {
  it('the last recorded backup by the same table, for the Overview', () => {
    const failed = { runs: { 22: [night(22, FAILED_RUN)] } };
    assert.equal(nights({ ...failed, sets: { 22: [] } }).last, 'failed');
    assert.equal(
      nights({ ...failed, sets: { 22: [set(22, { bucket: NONE })] } }).last,
      'no copy in the bucket',
    );
    // Its own files: the failed night does not take the day's earlier backup by hand.
    const after = [night(22), byHand(22, '05:00', FAILED_RUN)];
    assert.equal(nights({ runs: { 22: after } }).last, 'failed');
  });

  it('what each place keeps, the schedule, and the clock it was read by', () => {
    const part = nights({ sets: { 13: [set(13, { vps: NONE })] } });
    assert.deepEqual(part.kept, {
      vps: { sets: 9, bytes: 57_600_000 },
      bucket: { sets: 10, bytes: 64_000_000 },
    });
    assert.deepEqual(part.schedule, {
      enabled: true,
      frequency: 'daily',
      nextRunAt: at(23),
      keepsVps: 14,
      keepsBucket: 60,
      since: at(12, '10:00:00.000'),
    });
    assert.deepEqual([part.readAt, part.cloudRead], [at(22, '05:05:00.000'), 'ok']);
  });

  it('no answer, or one it cannot read, is a failed read', () => {
    for (const bad of [
      undefined,
      {},
      backupsAnswer({ generatedAt: null }),
      backupsAnswer({ schedule: null }),
      backupsAnswer({ schedule: { ...SCHEDULE, enabled: null } }),
      backupsAnswer({ schedule: { ...SCHEDULE, hourUtc: null, frequency: 'yearly' } }),
    ]) {
      assert.deepEqual(backupNightsPart(bad), { read: 'failed' });
    }
  });

  it('lets nothing pass that it does not name', () => {
    const answer = backupsAnswer({ extra: 'marker' });
    answer.history[0].error = 'marker';
    answer.sets[0].filename = 'marker';
    assert.ok(!JSON.stringify(backupNightsPart(answer)).includes('marker'));
  });
});
