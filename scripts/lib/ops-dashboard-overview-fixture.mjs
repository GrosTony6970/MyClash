/**
 * The ops dashboard's Overview over a round with nothing wrong, and the readers its tests share
 * (slice 3d moved here from the health test when slice 3e's hub test needed the same ones).
 */
import assert from 'node:assert/strict';
import { publicNames } from '../../.claude/skills/myclash-ops/outside-view.mjs';
import { CVE, TOPOLOGY, open, roundWith, snapshotOf, text } from './ops-dashboard-page-harness.mjs';
import { quietAnswer } from './ops-server-fixture.mjs';
import { uptimeFeed } from './ops-uptime-feed-fixture.mjs';

const SERVICES = TOPOLOGY.boxes.filter((b) => b.kind === 'service').map((b) => b.id);
/**
 * The fixture's round with nothing wrong: every service of the map running (the fixture holds three,
 * so the others read as missing), the disk healthy, no problem. The worker stays third.
 */
export const calm = (change = () => {}) =>
  roundWith((r) => {
    const order = [
      'api',
      'db',
      'worker',
      ...SERVICES.filter((s) => !['api', 'db', 'worker'].includes(s)),
    ];
    r['containers.json'].containers = order.map((service) => ({
      name: `myclash-${service}`,
      service,
      state: 'running',
      health: 'healthy',
      status: 'Up 3 days (healthy)',
      exitCode: null,
    }));
    r['runtime-health.json'].disk.status = 'healthy';
    r['server.json'] = quietAnswer();
    r['report.txt'] = r['report.txt'].replace('worker: exited 1', 'Nothing');
    change(r);
  });
export const NO_CVE = {
  ...CVE,
  toHandle: 0,
  entries: CVE.entries.filter((e) => e.decision !== 'to handle'),
};

/** The Overview over a round (and the snapshot's options), with the CVE analysis given. */
export const overview = (round = calm(), options = {}, cve = CVE) =>
  open('overview', { snapshot: snapshotOf(round, options), cve });
/** An element's tone class, or null; two at once is a fault. */
export const toneClassOf = (el) => {
  const tones = ['ok', 'warn', 'bad'].filter((t) => el.classList.contains(`mc-tone-${t}`));
  assert.ok(tones.length <= 1, `two tones: ${tones}`);
  return tones[0] ?? null;
};
export const toneOf = (page, id) => toneClassOf(page.$(`#${id}`));
/** The general health as a reader sees it: the ring's word, its tone, and the reasons not hidden. */
export const badge = (page) => ({
  word: text(page.$('#mc-health .mc-ring-word')) || undefined,
  tone: toneClassOf(page.$('#mc-health .mc-ring-word')),
  why: [...page.document.querySelectorAll('#mc-health .mc-health-why')]
    .filter((el) => !el.hidden && text(el))
    .map(text)
    .join(' / '),
});

/** Every public name answering 200 from one address, then `change(name)` applied to each. */
export const outside = (change = () => {}) => ({
  outside: {
    checkedAt: '2026-12-16T05:10:00Z',
    names: publicNames(TOPOLOGY, 'myclash.fr').map((n, i) => {
      const row = {
        ...n,
        addresses: ['203.0.113.7'],
        dns: 'ok',
        status: 200,
        ms: 320,
        staging: true,
        error: null,
        proxyStatus: null,
      };
      change(row, i);
      return row;
    }),
  },
});

/** The UptimeRobot feed with both monitors up. */
export const allUp = () => {
  const feed = uptimeFeed();
  feed.psp.monitors[1].statusClass = 'success';
  feed.statistics.counts = { up: 2, down: 0, paused: 0, total: 2 };
  return feed;
};

/** The counted cells, in the hub's order: the left column top first, then the right one. */
export const HUB = [
  'problems',
  'containers',
  'disk',
  'db',
  'backup',
  'certs',
  'internet',
  'uptime',
];
/** Every part read, both optional ones on. */
export const ALL_ON = { ...outside(), uptime: allUp() };
/** A calc's row, copied out of the page's window so `deepEqual` compares plain objects. */
export const row = (page, id) => structuredClone(page.data(id).data[0]);
/** The mockup's day: the disk warning, a backup with no copy in the bucket, Redis unavailable. */
export const mockup = () =>
  calm((r) => {
    r['runtime-health.json'].disk.status = 'warning';
    r['backups.json'].lastBackup.cloudAvailable = false;
    r['runtime-health.json'].redis.status = 'unavailable';
  });
