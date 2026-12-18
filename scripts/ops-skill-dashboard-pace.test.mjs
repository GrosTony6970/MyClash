/**
 * The History's calcs (ops dashboard spec, slice 4, rulings 1039-1041): the 168 hourly slots, the
 * charts' series and the pace of the disk, the database and Redis. The pace is shown and never
 * changes a tone (ruling 1039). The page's script runs in jsdom through the shared harness.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CVE, ROUND, open, roundWith, snapshotOf } from './lib/ops-dashboard-page-harness.mjs';
import { WEEK, historyAnswer } from './lib/ops-history-fixture.mjs';

const withHistory = (answer, round = ROUND) =>
  snapshotOf(answer === undefined ? round : { ...round, 'health-history.json': answer });
/** A calc's rows over a snapshot, copied out of the page's realm. */
function calc(id, snapshot) {
  const { data } = open('overview', { snapshot, cve: CVE });
  return structuredClone(data(id).data);
}
const paceOf = (answer, figure = 'disk') =>
  calc('pace', withHistory(answer)).find((p) => p.figure === figure);
const disk = (fn, options = {}) => historyAnswer({ disk: fn, ...options });

describe('the pace', () => {
  it('disk rising 1.4 % a day reads its rate and its full date', () => {
    // The last hour, 2026-12-18 04:00 UTC, holds 79.785 %: 14.4 days to 100 %, 1 Jan in Paris.
    const pace = paceOf(WEEK);
    assert.equal(pace.words, '+1.4 % a day · full around 1 Jan');
    assert.equal(pace.state, 'rising');
    assert.ok(Math.abs(pace.perDay - 1.4) < 1e-9);
    assert.equal(pace.fullAt.slice(0, 10), '2027-01-01');
  });

  it('a date over a year away is left out', () => {
    assert.equal(paceOf(disk((h) => 20 + (0.2 * h) / 24)).words, '+0.2 % a day');
  });

  it('steady and falling', () => {
    assert.equal(paceOf(disk(() => 70)).words, 'steady');
    assert.equal(paceOf(disk((h) => 50 + (0.05 * h) / 24)).words, 'steady');
    assert.equal(paceOf(disk((h) => 80 - (0.5 * h) / 24)).words, 'falling');
  });

  it('a nightly sawtooth over a steady week is steady', () => {
    assert.equal(paceOf(disk((h) => 70 + (h % 24 < 3 ? 4 : 0))).words, 'steady');
  });

  it('under 24 hours of readings: not enough yet', () => {
    const pace = paceOf(historyAnswer({ days: 0.9 }));
    assert.equal(pace.words, 'pace: not enough readings yet');
    assert.equal(pace.state, 'unknown');
  });

  it('the database grows in MB, then GB, never with a date', () => {
    assert.equal(paceOf(WEEK, 'db').words, '+120 MB a day');
    const fast = historyAnswer({ tweak: (s, h) => (s.dbSizeBytes = 4e9 + (1.2e9 * h) / 24) });
    assert.equal(paceOf(fast, 'db').words, '+1.2 GB a day');
    assert.equal(paceOf(WEEK, 'db').fullAt, null);
  });

  it('Redis against its maximum, and in bytes with no maximum', () => {
    const rising = (max) =>
      historyAnswer({
        tweak: (s, h) =>
          Object.assign(s, { redisUsedBytes: 100e6 + (5.12e6 * h) / 24, redisMaxBytes: max }),
      });
    assert.match(paceOf(rising(512e6), 'redis').words, /^\+1\.0 % a day · full around /u);
    for (const max of [null, 0]) {
      const pace = paceOf(rising(max), 'redis');
      assert.equal(pace.words, '+5 MB a day');
      assert.equal(pace.fullAt, null);
    }
    // Redis unread in the last hour only: its maximum is still the last one read, as on the chart.
    const lastHourUnread = historyAnswer({
      tweak: (s, h) =>
        Object.assign(
          s,
          h >= 167
            ? { redisUsedBytes: null, redisMaxBytes: null }
            : { redisUsedBytes: 100e6 + (5.12e6 * h) / 24 },
        ),
    });
    assert.match(paceOf(lastHourUnread, 'redis').words, /^\+1\.0 % a day · full around /u);
  });

  it('a figure null all week: no pace, no NaN', () => {
    const snap = withHistory(historyAnswer({ tweak: (s) => (s.redisUsedBytes = null) }));
    const redis = calc('pace', snap).find((p) => p.figure === 'redis');
    // Not "not enough readings": there are none at all, and the chart says so.
    assert.deepEqual([redis.state, redis.words], ['none', '']);
    const chart = calc('historyCharts', snap).find((c) => c.figure === 'redis');
    assert.equal(chart.latest, '—');
    assert.equal(chart.since, '—');
    assert.equal(chart.label, 'Redis memory: no readings this week.');
    assert.doesNotMatch(JSON.stringify(calc('historyCharts', snap)), /NaN|Infinity|undefined/u);
  });

  it('history not read or missing: state none', () => {
    for (const snap of [withHistory(undefined), withHistory('x')]) {
      const rows = calc('pace', snap);
      assert.deepEqual(
        rows.map((p) => [p.figure, p.state, p.words]),
        [
          ['disk', 'none', ''],
          ['db', 'none', ''],
          ['redis', 'none', ''],
        ],
      );
    }
  });
});

describe('the History slots and charts', () => {
  it('168 slots, a gap is a slot with no reading, the status word kept', () => {
    const slots = calc('history', withHistory(WEEK));
    assert.equal(slots.length, 168);
    assert.equal(slots[0].hour, '2026-12-11T05:00:00.000Z');
    assert.equal(slots.at(-1).hour, '2026-12-18T04:00:00.000Z');
    for (const i of [100, 101, 102]) {
      assert.equal(slots[i].status, null);
      assert.equal(slots[i].readings, 0);
      assert.equal(slots[i].diskUsePct, null);
    }
    assert.equal(slots[70].status, 'warning');
    assert.equal(slots[70].queueWaiting, 412);
    const down = historyAnswer({
      tweak: (s, h) => Math.floor(h) === 5 && (s.overall = 'unavailable'),
    });
    assert.equal(calc('history', withHistory(down))[5].status, 'unavailable');
  });

  it('the week ends when the run read it: a monitor stopped two days ago leaves a trailing gap', () => {
    // The read happened 44 hours after the last reading (since = the read time − 7 days).
    const stopped = historyAnswer();
    stopped.since = new Date(Date.parse(stopped.since) + 44 * 3_600_000).toISOString();
    const slots = calc('history', withHistory(stopped));
    assert.equal(slots.length, 168);
    assert.equal(slots.at(-1).hour, '2026-12-20T00:00:00.000Z');
    assert.ok(slots.slice(-44).every((s) => s.status === null));
    const disk = calc('historyCharts', withHistory(stopped)).find((c) => c.figure === 'disk');
    assert.equal(disk.latest, '—');
    assert.equal(disk.since, '—');
  });

  it('now is the current hour, or the one before when this one has no reading yet', () => {
    // The run read at 04:00 UTC; the 04:00 hour holds no reading yet, 03:00 does.
    const late = historyAnswer({ gaps: [167] });
    const disk = calc('historyCharts', withHistory(late)).find((c) => c.figure === 'disk');
    assert.equal(disk.latest, '79.7 %');
    assert.equal(disk.since, '+1.4 % since yesterday');
  });

  it('why there is no history: missing, failed or empty', () => {
    const read = (snap) => calc('history', snap).map((r) => r.read);
    assert.deepEqual(read(withHistory(undefined)), ['failed']);
    const older = withHistory(undefined);
    delete older.history;
    assert.deepEqual(read(older), ['missing']);
    assert.deepEqual(read(withHistory({ since: null, samples: [], limits: {} })), ['empty']);
    assert.deepEqual(calc('historyCharts', older), []);
  });

  it('the charts in page order, Filling up then Load', () => {
    const charts = calc('historyCharts', withHistory(WEEK));
    assert.deepEqual(
      charts.map((c) => `${c.group}:${c.figure}`),
      [
        'filling:disk',
        'filling:db',
        'filling:redis',
        'load:conn',
        'load:waiting',
        'load:failed',
        'load:cache',
        'load:query',
      ],
    );
    assert.ok(charts.every((c) => c.values.length === 168));
  });

  it('the limit lines come from history.limits', () => {
    const limits = (answer) =>
      Object.fromEntries(
        calc('historyCharts', withHistory(answer)).map((c) => [c.figure, c.limit]),
      );
    assert.deepEqual(limits(WEEK), {
      disk: 80,
      db: null,
      redis: 384e6,
      conn: 70,
      waiting: 500,
      failed: null,
      cache: null,
      query: null,
    });
    const noDisk = historyAnswer({ limits: { ...WEEK.limits, diskWarnPct: null } });
    assert.equal(limits(noDisk).disk, null);
  });

  it('the latest value, the change since yesterday, the top and the label', () => {
    const charts = calc('historyCharts', withHistory(WEEK));
    const by = Object.fromEntries(charts.map((c) => [c.figure, c]));
    assert.equal(by.disk.latest, '79.8 %');
    assert.equal(by.disk.since, '+1.4 % since yesterday');
    assert.equal(by.disk.top, 100);
    // Jobs waiting peaks at 412 under a limit of 500: the top leaves room for the dashed line.
    assert.equal(by.waiting.top, 500);
    assert.equal(by.disk.pace, '+1.4 % a day · full around 1 Jan');
    assert.equal(by.conn.latest, '18 of 100');
    assert.equal(by.conn.since, '+0 since yesterday');
    const tiny = historyAnswer({ tweak: (s, h) => (s.longestQuerySeconds = 0.5 - h / 1e4) });
    const query = calc('historyCharts', withHistory(tiny)).find((c) => c.figure === 'query');
    assert.equal(query.since, '+0.0 s since yesterday');
    assert.equal(by.redis.latest, '210 / 512 MB');
    assert.equal(by.waiting.pace, null);
    assert.equal(
      by.disk.label,
      "Disk: now 79.8 %, the week's highest 79.8 %, +1.4 % a day · full around 1 Jan.",
    );
    assert.equal(by.cache.label, "Cache hit: now 99.8 %, the week's lowest 99.8 %.");
  });

  it('the pace never reaches a tone', () => {
    // From 20 % rising 8 % a day: 75 % at the end, the server's own words still healthy.
    const fast = historyAnswer({ disk: (h) => 20 + (8 * h) / 24 });
    const round = roundWith((r) => (r['runtime-health.json'].disk.status = 'healthy'));
    assert.equal(calc('tiles', withHistory(fast, round))[0].disk, 'ok');
    for (const id of ['tiles', 'general', 'hub']) {
      assert.deepEqual(
        calc(id, withHistory(fast, round)),
        calc(id, withHistory(undefined, round)),
        id,
      );
    }
    assert.match(paceOf(fast).words, /^\+8\.0 % a day · full around /u);
  });
});
