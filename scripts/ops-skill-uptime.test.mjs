/**
 * The uptime feed (ops dashboard slice 3c, ruling 1032): the morning run reads the operator's
 * public UptimeRobot status page as JSON and the snapshot carries it, field by field, for the
 * dashboard's Uptime page. Every network call here is a fake: a test never calls the feed. The
 * monitors are made up; the operator's never reach the repo.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildSnapshot } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import {
  FEED_MAX_BYTES,
  feedUrl,
  readFeed,
  uptimeFeed,
} from '../.claude/skills/myclash-ops/uptime-feed.mjs';

import { feedDays as days, uptimeFeed as feed } from './lib/ops-uptime-feed-fixture.mjs';

const TOPOLOGY = JSON.parse(
  readFileSync('.claude/skills/myclash-ops/dashboard/topology.json', 'utf8'),
);
const PAGE = 'abcDEF123';
const URL_OF_PAGE = `https://stats.uptimerobot.com/api/getMonitorList/${PAGE}?page=1`;

/** A fake fetch that records its calls and answers `status` with `body`. */
function fakeFetch(status, body, calls = []) {
  const impl = async (url, options) => {
    calls.push({ url, options });
    return { status, text: async () => body };
  };
  return Object.assign(impl, { calls });
}

const build = (uptime) =>
  buildSnapshot(
    {},
    {
      type: 'daily',
      subject: 's',
      builtAt: '2026-12-17T05:06:36Z',
      behindMain: 'unknown',
      logServices: [],
      restartable: new Set(),
      topology: TOPOLOGY,
      outside: 'off',
      uptime,
    },
  ).uptime;

describe('the feed address', () => {
  it('is the status page JSON feed, first page', () => {
    assert.equal(feedUrl(PAGE), URL_OF_PAGE);
  });

  it('is null for an id that is not 6 to 20 letters and digits', () => {
    for (const bad of ['', 'abc12', 'a'.repeat(21), 'abc/../x', 'abc def1', 'abc?x=1', null, 42]) {
      assert.equal(feedUrl(bad), null, String(bad));
    }
  });
});

describe('reading the feed', () => {
  it('asks once, refuses a redirect, sends its user agent and no cookie, and has a timeout', async () => {
    const calls = [];
    const answer = await readFeed(URL_OF_PAGE, fakeFetch(200, JSON.stringify(feed()), calls));
    assert.equal(answer.status, 'ok');
    assert.equal(calls.length, 1);
    const [{ url, options }] = calls;
    assert.equal(url, URL_OF_PAGE);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(options.headers, { 'user-agent': 'myclash-ops-dashboard' });
    assert.equal(options.method ?? 'GET', 'GET');
  });

  it('is failed for an answer other than 200', async () => {
    assert.equal(await readFeed(URL_OF_PAGE, fakeFetch(404, '{}')), 'failed');
    assert.equal(await readFeed(URL_OF_PAGE, fakeFetch(302, '{}')), 'failed');
  });

  it('is failed for a body that is not JSON, or over the size limit', async () => {
    assert.equal(await readFeed(URL_OF_PAGE, fakeFetch(200, '<html>')), 'failed');
    const big = JSON.stringify({ status: 'ok', data: [], pad: 'x'.repeat(FEED_MAX_BYTES) });
    assert.equal(await readFeed(URL_OF_PAGE, fakeFetch(200, big)), 'failed');
  });

  it('is failed for a body over the limit in bytes, not in characters', async () => {
    const accents = JSON.stringify({ status: 'ok', data: [], pad: 'é'.repeat(FEED_MAX_BYTES / 2) });
    assert.ok(accents.length < FEED_MAX_BYTES);
    assert.equal(await readFeed(URL_OF_PAGE, fakeFetch(200, accents)), 'failed');
  });

  it('refuses a declared size over the limit before it reads the body', async () => {
    let read = false;
    const declared = async () => ({
      status: 200,
      headers: new Headers({ 'content-length': String(FEED_MAX_BYTES + 1) }),
      text: async () => {
        read = true;
        return '{}';
      },
    });
    assert.equal(await readFeed(URL_OF_PAGE, declared), 'failed');
    assert.equal(read, false);
  });

  it('is failed for a body that is JSON but no object: a bare word is never a marker', async () => {
    for (const body of ['"off"', '"failed"', '[]', '42', 'null']) {
      assert.equal(await readFeed(URL_OF_PAGE, fakeFetch(200, body)), 'failed', body);
    }
  });

  it('is failed for a fetch that throws (a refused redirect, a timeout), and never throws', async () => {
    const throws = async () => {
      throw new TypeError('fetch failed');
    };
    assert.equal(await readFeed(URL_OF_PAGE, throws), 'failed');
  });

  it('is failed when no answer comes before its deadline', { timeout: 1000 }, async () => {
    const never = () => new Promise(() => {});
    assert.equal(await readFeed(URL_OF_PAGE, never, 20), 'failed');
  });
});

describe("the run's feed, from its environment", () => {
  it('is off with no page id, and calls nothing', async () => {
    const calls = [];
    assert.equal(await uptimeFeed({}, fakeFetch(200, '{}', calls)), 'off');
    assert.equal(await uptimeFeed({ MYCLASH_UPTIME_PAGE: '' }, fakeFetch(200, '{}', calls)), 'off');
    assert.equal(calls.length, 0);
  });

  it('is failed for an id that is not one, and calls nothing', async () => {
    const calls = [];
    const env = { MYCLASH_UPTIME_PAGE: 'not an id' };
    assert.equal(await uptimeFeed(env, fakeFetch(200, '{}', calls)), 'failed');
    assert.equal(calls.length, 0);
  });

  it('reads the page the environment names', async () => {
    const calls = [];
    const env = { MYCLASH_UPTIME_PAGE: PAGE };
    const answer = await uptimeFeed(env, fakeFetch(200, JSON.stringify(feed()), calls));
    assert.equal(answer.data.length, 2);
    assert.equal(calls[0].url, URL_OF_PAGE);
  });
});

describe('the uptime part of the snapshot', () => {
  it('carries the counts and each monitor, field by field', () => {
    const part = build(feed());
    assert.equal(part.read, 'ok');
    assert.equal(part.checkedAt, '2026-12-17T05:06:36Z');
    assert.deepEqual(part.counts, { up: 1, down: 1, paused: 0, total: 2 });
    const [one, two] = part.monitors;
    assert.deepEqual(Object.keys(one), [
      'name',
      'type',
      'status',
      'ratio30',
      'ratio90',
      'lastDown',
      'days',
    ]);
    assert.equal(one.name, 'example-one.test');
    assert.equal(one.type, 'HTTP(s)');
    assert.equal(one.status, 'success');
    assert.equal(one.ratio30, 100);
    assert.equal(one.ratio90, 99.988);
    assert.deepEqual(one.lastDown, {
      at: '2026-10-06T04:19:20+00:00',
      seconds: 304,
      reason: 'Incident detected',
    });
    assert.equal(one.days.length, 90);
    assert.deepEqual(one.days[0], { date: '2026-09-19', ratio: 100, color: 'green' });
    assert.deepEqual(
      one.days.find((d) => d.ratio < 100),
      { date: '2026-10-06', ratio: 99.648, color: 'blue' },
    );
    assert.equal(two.status, 'danger');
    assert.equal(two.lastDown, null);
  });

  it('lets no field pass that it does not name', () => {
    const built = JSON.stringify(build(feed()));
    for (const leak of [
      'monitorId',
      '800000001',
      'private-path',
      'createdAt',
      'groupName',
      'hasIncidentComments',
      'secretField',
      'All Clear',
      'excellent',
    ]) {
      assert.ok(!built.includes(leak), `${leak} passed`);
    }
  });

  it('keeps the offset the page gives a down time', () => {
    const paris = { ...feed(), psp: { ...feed().psp, timezone: '+01:00' } };
    assert.equal(build(paris).monitors[0].lastDown.at, '2026-10-06T04:19:20+01:00');
    const odd = { ...feed(), psp: { ...feed().psp, timezone: 'Europe/Paris' } };
    assert.equal(build(odd).monitors[0].lastDown.at, null);
  });

  it('reads a ratio out of range, or not a number, as null; a bad date as null', () => {
    const f = feed();
    f.data[0]['30dRatio'].ratio = '101';
    f.data[0]['90dRatio'].ratio = 'n/a';
    f.data[0].dailyRatios[0] = { date: '19/09/2026', ratio: '-1', color: '<b>' };
    f.data[0].dailyRatios[1].date = '2026-13-05';
    const [one] = build(f).monitors;
    assert.equal(one.days[1].date, null, 'no month 13');
    assert.equal(one.ratio30, null);
    assert.equal(one.ratio90, null);
    assert.deepEqual(one.days[0], { date: null, ratio: null, color: null });
  });

  it('cuts a long name and reason, and keeps 30 monitors and 90 days at most', () => {
    const f = feed();
    f.data[0].name = 'n'.repeat(200);
    f.data[0].lastDowntime.reason = 'r'.repeat(200);
    f.data[0].dailyRatios = [...days(), ...days()].map((d, i) => ({
      ...d,
      ratio: String(i % 100),
    }));
    f.data = [...f.data, ...Array.from({ length: 40 }, () => f.data[1])];
    const part = build(f);
    assert.equal(part.monitors.length, 30);
    assert.equal(part.monitors[0].name.length, 80);
    assert.equal(part.monitors[0].lastDown.reason.length, 80);
    assert.equal(part.monitors[0].days.length, 90);
    assert.equal(part.monitors[0].days.at(-1).ratio, 79, 'the latest 90 days');
  });

  it('is failed for a feed that is not ok, has no list, or did not come', () => {
    assert.deepEqual(build({ ...feed(), status: 'fail' }), { read: 'failed' });
    assert.deepEqual(build({ status: 'ok', data: 'x' }), { read: 'failed' });
    assert.deepEqual(build('failed'), { read: 'failed' });
    assert.deepEqual(build(undefined), { read: 'failed' });
  });

  it('is off when the run was given no page', () => {
    assert.deepEqual(build('off'), { read: 'off' });
  });

  it('holds every field the page reads, under the name the page reads it by', () => {
    const page = readFileSync('.claude/skills/myclash-ops/dashboard/index.html', 'utf8');
    const part = build(feed());
    // Each path, and the exact expression the page reads it with: a bare key such as `at` is in
    // every page, so the expression is what can go red.
    for (const [path, read] of [
      ['checkedAt', 'u.checkedAt'],
      ['counts', 'u.counts'],
      ['counts.up', 'c.up'],
      ['counts.down', 'c.down'],
      ['counts.paused', 'c.paused'],
      ['counts.total', 'c.total'],
      ['monitors', 'u.monitors'],
      ['monitors.0.name', 'm.name'],
      ['monitors.0.status', 'm.status'],
      ['monitors.0.ratio30', 'm.ratio30'],
      ['monitors.0.ratio90', 'm.ratio90'],
      ['monitors.0.lastDown', 'm.lastDown'],
      ['monitors.0.lastDown.at', 'down.at'],
      ['monitors.0.lastDown.seconds', 'down.seconds'],
      ['monitors.0.lastDown.reason', 'down.reason'],
      ['monitors.0.days', 'm.days'],
      ['monitors.0.days.0.date', 'd.date'],
      ['monitors.0.days.0.ratio', 'd.ratio'],
      ['monitors.0.days.0.color', 'd.color'],
    ]) {
      const value = path.split('.').reduce((at, key) => at?.[key], part);
      assert.notEqual(value, undefined, `${path} is not in the part`);
      assert.ok(page.includes(read), `${path} is not read by the page as ${read}`);
    }
  });
});
