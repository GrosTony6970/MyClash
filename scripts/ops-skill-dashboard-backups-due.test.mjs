/**
 * Which backups were due, and since when the page can judge them (ops dashboard spec, slice 5): the
 * schedule's slots, its changes, a history that is old, full, empty or unreadable.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { backupNightsPart } from '../.claude/skills/myclash-ops/dashboard-backups.mjs';
import { SCHEDULE, at, backupsAnswer, byHand, night, set } from './lib/ops-backups-fixture.mjs';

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

  it('a time saved inside its own minute was not due yet', () => {
    const extra = { sets: { 22: [] }, runs: { 22: [] } };
    const saved = nights({
      ...extra,
      schedule: { ...SCHEDULE, timingSince: at(22, '03:00:45.000') },
    });
    assert.equal(saved.due[0].due, at(21));
    const before = nights({
      ...extra,
      schedule: { ...SCHEDULE, timingSince: at(22, '02:59:45.000') },
    });
    assert.equal(before.due[0].result, 'not run yet');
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
