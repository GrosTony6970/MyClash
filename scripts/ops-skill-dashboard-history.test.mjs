/**
 * The History in the ops dashboard's snapshot (ops dashboard spec, slice 4, ruling 1028): the
 * door's `health-history` read, bucketed into UTC hours, each figure the hour's worst. A failed
 * read is `{ read: 'failed' }`; a field the door adds later never passes.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HEALTH_READS } from '../.claude/skills/myclash-ops/door.mjs';
import { historyPart } from '../.claude/skills/myclash-ops/dashboard-history.mjs';
import { readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import { ROUND, snapshotOf } from './lib/ops-dashboard-page-harness.mjs';
import { LIMITS, WEEK, historyAnswer } from './lib/ops-history-fixture.mjs';

const HOUR = 3_600_000;
const ROW_KEYS = [
  'cacheHitRatio',
  'connInUse',
  'connMax',
  'dbSizeBytes',
  'diskUsePct',
  'hour',
  'longestQuerySeconds',
  'overall',
  'queueFailed',
  'queueWaiting',
  'readings',
  'redisMaxBytes',
  'redisUsedBytes',
];

/** One hour of four readings, each from `base` with the hour's i-th change applied. */
function hourOf(changes, at = '2026-12-14T03:00:00.000Z') {
  const [base] = historyAnswer({ start: at, days: 1 / 24 }).samples;
  return {
    since: at,
    limits: LIMITS,
    samples: changes.map((change, i) => ({
      ...base,
      sampledAt: new Date(Date.parse(at) + i * 15 * 60_000).toISOString(),
      ...change,
    })),
  };
}
const oneRow = (changes) => historyPart(hourOf(changes)).hours;

describe('historyPart', () => {
  const week = historyPart(WEEK);

  it('one row per UTC hour that holds a reading, oldest first', () => {
    assert.equal(week.read, 'ok');
    assert.equal(week.hours.length, 165);
    assert.equal(week.hours[0].hour, '2026-12-11T05:00:00.000Z');
    assert.equal(week.hours.at(-1).hour, '2026-12-18T04:00:00.000Z');
    for (let i = 1; i < week.hours.length; i++) {
      assert.ok(Date.parse(week.hours[i].hour) > Date.parse(week.hours[i - 1].hour));
    }
    assert.ok(week.hours.every((r) => r.readings === 4));
    assert.equal(week.since, WEEK.since);
    assert.deepEqual(week.limits, LIMITS);
  });

  it('a gap hour has no row', () => {
    const start = Date.parse('2026-12-11T05:00:00.000Z');
    const hours = new Set(week.hours.map((r) => r.hour));
    for (const gap of [100, 101, 102]) {
      assert.ok(!hours.has(new Date(start + gap * HOUR).toISOString()), `hour ${gap}`);
    }
    assert.ok(hours.has(new Date(start + 103 * HOUR).toISOString()));
  });

  it("each figure keeps the hour's worst, cache hit its lowest", () => {
    const [row] = oneRow([
      { diskUsePct: 60, cacheHitRatio: 0.99, longestQuerySeconds: 0.1, queueWaiting: 4 },
      { diskUsePct: 61, cacheHitRatio: 0.95, longestQuerySeconds: 3, queueWaiting: 9 },
      { diskUsePct: 62, cacheHitRatio: 0.99, longestQuerySeconds: 0.2, queueWaiting: 1 },
      { diskUsePct: 61, cacheHitRatio: 0.99, longestQuerySeconds: 0.1, queueWaiting: 0 },
    ]);
    assert.deepEqual(
      [row.diskUsePct, row.cacheHitRatio, row.longestQuerySeconds, row.queueWaiting],
      [62, 0.95, 3, 9],
    );
  });

  it("the two ceilings take the hour's last reading", () => {
    const [row] = oneRow([{ connMax: 100 }, { connMax: 100 }, { connMax: 120 }, { connMax: 100 }]);
    assert.equal(row.connMax, 100);
    const [late] = oneRow([{ redisMaxBytes: 1 }, { redisMaxBytes: 2 }, { redisMaxBytes: null }]);
    assert.equal(late.redisMaxBytes, 2);
  });

  it("the hour's status is the worst, in the server's order", () => {
    const worst = (words) => oneRow(words.map((overall) => ({ overall })))[0].overall;
    assert.equal(worst(['healthy', 'unavailable', 'warning']), 'warning');
    assert.equal(worst(['unavailable', 'healthy']), 'unavailable');
    assert.equal(worst(['warning', 'critical', 'healthy']), 'critical');
    assert.equal(worst(['healthy', 'healthy']), 'healthy');
  });

  it('a figure null in every reading of the hour is null', () => {
    const [row] = oneRow([{ redisUsedBytes: null }, { redisUsedBytes: null }]);
    assert.equal(row.redisUsedBytes, null);
    const [some] = oneRow([{ redisUsedBytes: null }, { redisUsedBytes: 5 }]);
    assert.equal(some.redisUsedBytes, 5);
  });

  it('two Paris 02:00 hours across the October change stay two rows', () => {
    // 2026-10-25: 02:10 Paris summer time is 00:10 UTC; an hour later 02:10 winter time, 01:10 UTC.
    const answer = hourOf([{}, {}], '2026-10-25T00:10:00.000Z');
    answer.samples[1].sampledAt = '2026-10-25T01:10:00.000Z';
    assert.deepEqual(
      historyPart(answer).hours.map((r) => r.hour),
      ['2026-10-25T00:00:00.000Z', '2026-10-25T01:00:00.000Z'],
    );
  });

  it('a missing or unreadable answer is { read: failed }', () => {
    for (const answer of [undefined, null, 'x', {}, { samples: 'x' }]) {
      assert.deepEqual(historyPart(answer), { read: 'failed' });
    }
  });

  it('a field the door adds does not pass; a bad number or status is cleaned again', () => {
    const answer = hourOf([{ extra: 1, diskUsePct: '61', overall: 'exploded', connInUse: -2 }]);
    answer.limits = { ...LIMITS, recipientEmails: ['someone@example.test'], diskWarnPct: 'x' };
    answer.extra = 'x';
    const part = historyPart(answer);
    const [row] = part.hours;
    assert.deepEqual(Object.keys(row).sort(), ROW_KEYS.sort());
    assert.equal(row.diskUsePct, null);
    assert.equal(row.connInUse, null);
    assert.equal(row.overall, 'unavailable');
    assert.deepEqual(Object.keys(part.limits).sort(), Object.keys(LIMITS).sort());
    assert.equal(part.limits.diskWarnPct, null);
    assert.deepEqual(Object.keys(part).sort(), ['hours', 'limits', 'read', 'since']);
  });

  it('a reading with no time is left out', () => {
    const answer = hourOf([{}, { sampledAt: null }, { sampledAt: 'today' }]);
    assert.equal(historyPart(answer).hours[0].readings, 1);
  });
});

describe('the History in the run', () => {
  it('buildSnapshot carries it as history', () => {
    const snap = snapshotOf({ ...ROUND, 'health-history.json': WEEK });
    assert.equal(snap.history.read, 'ok');
    assert.equal(snap.history.hours.length, 165);
    assert.deepEqual(snapshotOf(ROUND).history, { read: 'failed' });
  });

  it("readRunFiles reads the round's health-history.json", () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'history-files-'));
    writeFileSync(path.join(dir, 'health-history.json'), JSON.stringify(WEEK));
    assert.deepEqual(readRunFiles(dir)['health-history.json'], WEEK);
  });

  it('the round reads health-history after container-detail', () => {
    assert.equal(HEALTH_READS[HEALTH_READS.indexOf('container-detail') + 1], 'health-history');
  });

  it('SKILL.md names the read, and a failed one as a note', () => {
    const skill = readFileSync('.claude/skills/myclash-ops/SKILL.md', 'utf8');
    assert.ok(skill.includes("`health-history` (the monitor's readings of the last 7 days"));
    assert.ok(
      skill.includes(
        'A non-2xx on `backups`, `tls`, `host`, `events/live`, `container-detail`, `health-history`, `backup-history`, `activity`, `ci`, `waiting`, `server`, `traffic` or a log read',
      ),
    );
  });
});
