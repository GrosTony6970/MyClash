/**
 * The Overview's colours and its general health badge (ops dashboard slice 3d, rulings 1034 and
 * 1035). Each cell's figure wears the tone of its own rule (Deploy none); the badge says healthy,
 * degraded or down from what the page already colours, the CVE watch left out. The page's script
 * runs in jsdom through the shared harness, over the fixture round changed one field at a time.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { publicNames } from '../.claude/skills/myclash-ops/outside-view.mjs';
import {
  CVE,
  ROUND,
  TOPOLOGY,
  open,
  roundWith,
  snapshotOf,
  text,
} from './lib/ops-dashboard-page-harness.mjs';
import { uptimeFeed } from './lib/ops-uptime-feed-fixture.mjs';

const SERVICES = TOPOLOGY.boxes.filter((b) => b.kind === 'service').map((b) => b.id);
/**
 * The fixture's round with nothing wrong: every service of the map running (the fixture holds three,
 * so the others read as missing), the disk healthy, no problem. The worker stays third.
 */
const calm = (change = () => {}) =>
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
    r['report.txt'] = r['report.txt'].replace('worker: exited 1', 'Nothing');
    change(r);
  });
const NO_CVE = {
  ...CVE,
  toHandle: 0,
  entries: CVE.entries.filter((e) => e.decision !== 'to handle'),
};

/** The Overview over a round (and the snapshot's options), with the CVE analysis given. */
const overview = (round = calm(), options = {}, cve = CVE) =>
  open('overview', { snapshot: snapshotOf(round, options), cve });
/** An element's tone class, or null; two at once is a fault. */
const toneClassOf = (el) => {
  const tones = ['ok', 'warn', 'bad'].filter((t) => el.classList.contains(`mc-tone-${t}`));
  assert.ok(tones.length <= 1, `two tones: ${tones}`);
  return tones[0] ?? null;
};
const toneOf = (page, id) => toneClassOf(page.$(`#${id}`));
/** The badge as a reader sees it: its word, its pill, and the words beside it not hidden. */
const badge = (page) => ({
  word: text(page.$('#mc-health .mc-pill')),
  pill: page.$('#mc-health .mc-pill')?.className,
  why: [...page.document.querySelectorAll('#mc-health .mc-health-why')]
    .filter((el) => !el.hidden && text(el))
    .map(text)
    .join(' / '),
});

/** Every public name answering 200 from one address, then `change(name)` applied to each. */
const outside = (change = () => {}) => ({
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

describe('the cells of the Overview wear their tone', () => {
  it('a calm round: every cell green but Security (1 to handle), Deploy never toned', () => {
    const page = overview();
    assert.equal(toneOf(page, 'tile-problems'), 'ok');
    assert.equal(toneOf(page, 'tile-containers'), 'ok');
    assert.equal(toneOf(page, 'tile-disk'), 'ok');
    assert.equal(toneOf(page, 'tile-db'), 'ok');
    assert.equal(toneOf(page, 'tile-backup'), 'ok');
    assert.equal(toneOf(page, 'tile-certs'), 'ok');
    assert.equal(toneOf(page, 'tile-cve'), 'bad');
    assert.equal(toneOf(page, 'tile-behind'), null);
    assert.deepEqual(page.errors, []);
  });

  it('the fixture round: a problem is orange, a crashed worker red, a disk warning orange', () => {
    const page = overview(ROUND);
    assert.equal(toneOf(page, 'tile-problems'), 'warn');
    assert.equal(toneOf(page, 'tile-containers'), 'bad');
    assert.equal(toneOf(page, 'tile-disk'), 'warn');
  });

  it('a worker the run healed is green; one starting is orange', () => {
    const crashed = (r) =>
      Object.assign(r['containers.json'].containers[2], {
        state: 'exited',
        health: null,
        exitCode: 1,
      });
    assert.equal(toneOf(overview(calm(crashed)), 'tile-containers'), 'bad');
    const healed = calm((r) => {
      crashed(r);
      r['act.txt'] = ['200 act restart worker', 'after running healthy', 'end done'].join('\n');
    });
    assert.equal(toneOf(overview(healed), 'tile-containers'), 'ok');
    const starting = calm((r) =>
      Object.assign(r['containers.json'].containers[2], { health: 'starting' }),
    );
    assert.equal(toneOf(overview(starting), 'tile-containers'), 'warn');
  });

  it("the disk by the server's own status, with a bar filled to its percentage in the same tone", () => {
    const critical = overview(calm((r) => (r['runtime-health.json'].disk.status = 'critical')));
    assert.equal(toneOf(critical, 'tile-disk'), 'bad');
    const bar = critical.$('#tile-disk .mc-meter');
    assert.equal(bar.getAttribute('aria-hidden'), 'true');
    assert.equal(toneClassOf(bar), 'bad');
    assert.equal(bar.children.length, 1);
    assert.equal(bar.firstElementChild.style.width, '82%');
    assert.equal(toneClassOf(overview().$('#tile-disk .mc-meter')), 'ok');
    // A figure past 100 fills the bar, no further; no figure leaves it empty and untoned.
    const over = overview(calm((r) => (r['runtime-health.json'].disk.usePercent = 130)));
    assert.equal(over.$('#tile-disk .mc-meter').firstElementChild.style.width, '100%');
    const unread = overview(calm((r) => delete r['runtime-health.json']));
    assert.equal(unread.$('#tile-disk .mc-meter').firstElementChild.style.width, '0%');
    assert.equal(toneClassOf(unread.$('#tile-disk .mc-meter')), null);
    // The same figure is green or red by the status alone: the limits are the server's.
    assert.equal(text(critical.$('#tile-disk .mc-big')), '82 %');
  });

  it('the database by its own status', () => {
    const page = overview(calm((r) => (r['runtime-health.json'].database.status = 'warning')));
    assert.equal(toneOf(page, 'tile-db'), 'warn');
  });

  it('the backup by its word: failed red, no copy orange, none untoned', () => {
    const failed = calm((r) => (r['backups.json'].lastBackup.status = 'failed'));
    assert.equal(toneOf(overview(failed), 'tile-backup'), 'bad');
    // The cell says what the map's bucket box says (ruling 1031), and the badge counts it.
    const noCopy = overview(calm((r) => (r['backups.json'].lastBackup.cloudAvailable = false)));
    assert.equal(toneOf(noCopy, 'tile-backup'), 'warn');
    assert.equal(text(noCopy.$('#tile-backup .mc-big')), 'no copy');
    assert.equal(badge(noCopy).why, 'the last backup: no copy');
    // With no bucket in use, a missing copy is no fault.
    const noBucket = calm((r) =>
      Object.assign(
        r['backups.json'],
        { cloudConfigured: false },
        { lastBackup: { ...r['backups.json'].lastBackup, cloudAvailable: false } },
      ),
    );
    assert.equal(toneOf(overview(noBucket), 'tile-backup'), 'ok');
    const none = calm((r) => (r['backups.json'].lastBackup = null));
    assert.equal(toneOf(overview(none), 'tile-backup'), null);
  });

  it('a certificate under its minimum is red', () => {
    const low = calm((r) => (r['tls.json'].certificates[0].daysUntilExpiry = 13));
    assert.equal(toneOf(overview(low), 'tile-certs'), 'bad');
  });

  it('Security green at 0 to handle, untoned when the analysis failed to load', () => {
    assert.equal(toneOf(overview(calm(), {}, NO_CVE), 'tile-cve'), 'ok');
    const failed = overview(calm(), {}, new Error('no cve'));
    assert.equal(toneOf(failed, 'tile-cve'), null);
    // The other cells keep their tone: the CVE analysis is drawn on its own.
    assert.equal(toneOf(failed, 'tile-disk'), 'ok');
  });
});

describe('the general health badge', () => {
  it('healthy when nothing is orange or red; a CVE to handle does not count', () => {
    const page = overview();
    assert.deepEqual(badge(page), {
      word: 'Healthy',
      pill: 'mc-pill mc-ok',
      why: 'Nothing orange or red; the CVE watch is not counted.',
    });
    assert.equal(text(page.$('#mc-health .mc-eyebrow')), 'General health');
    // It sits above the cells.
    assert.ok(page.$('#mc-health').compareDocumentPosition(page.$('#mc-tiles')) & 4);
  });

  it('down when a container is crashed, and says why', () => {
    assert.deepEqual(badge(overview(ROUND)), {
      word: 'Down',
      pill: 'mc-pill mc-bad',
      why: 'a container is crashed, unhealthy or missing',
    });
  });

  it('degraded when a read failed, never healthy; the failed cells untoned', () => {
    const files = ['runtime-health.json', 'containers.json', 'backups.json', 'tls.json'];
    const page = overview(calm((r) => files.forEach((f) => delete r[f])));
    assert.deepEqual(badge(page), {
      word: 'Degraded',
      pill: 'mc-pill mc-warn',
      why: 'not read: health, containers, backups, certificates',
    });
    for (const id of ['tile-containers', 'tile-disk', 'tile-db', 'tile-backup', 'tile-certs']) {
      assert.equal(toneOf(page, id), null, id);
    }
    const containers = overview(calm((r) => delete r['containers.json']));
    assert.equal(badge(containers).why, 'not read: containers');
    const certs = overview(calm((r) => delete r['tls.json']));
    assert.equal(badge(certs).why, 'not read: certificates');
  });

  it('down when the run could not reach the server', () => {
    for (const end of ['unreachable', 'door-down', 'key-store-down']) {
      const round = calm((r) => (r['round.txt'] = `unreachable ECONNREFUSED\nend ${end}\n`));
      const b = badge(overview(round));
      assert.equal(b.word, 'Down', end);
      assert.match(b.why, new RegExp(`the run could not reach the server \\(${end}\\)`, 'u'), end);
    }
  });

  it('degraded when the round ended otherwise than done, with no problem listed', () => {
    const round = calm((r) => (r['round.txt'] = '401 key refused\nend refused\n'));
    assert.deepEqual(badge(overview(round)), {
      word: 'Degraded',
      pill: 'mc-pill mc-warn',
      why: 'the round did not finish (refused)',
    });
  });

  it('down when a public name does not answer from outside; degraded when the names split', () => {
    const failing = overview(
      calm(),
      outside((row, i) => i === 0 && Object.assign(row, { status: 502 })),
    );
    assert.deepEqual(badge(failing), {
      word: 'Down',
      pill: 'mc-pill mc-bad',
      why: 'a public name does not answer from outside',
    });
    const split = overview(
      calm(),
      outside((row, i) => i === 0 && (row.addresses = ['203.0.113.8'])),
    );
    assert.deepEqual(badge(split), {
      word: 'Degraded',
      pill: 'mc-pill mc-warn',
      why: 'the public names point at different servers',
    });
    assert.equal(badge(overview(calm(), outside())).word, 'Healthy');
  });

  it("down when a health part is critical; the API's Containers part is the map's to judge", () => {
    const db = overview(calm((r) => (r['runtime-health.json'].database.status = 'critical')));
    assert.deepEqual(badge(db), {
      word: 'Down',
      pill: 'mc-pill mc-bad',
      why: 'Database is critical',
    });
    // Read before the repairs, the API says critical; the run healed the worker since.
    const healed = calm((r) => {
      r['runtime-health.json'].containers.status = 'critical';
      Object.assign(r['containers.json'].containers[2], {
        state: 'exited',
        health: null,
        exitCode: 1,
      });
      r['act.txt'] = ['200 act restart worker', 'after running healthy', 'end done'].join('\n');
    });
    assert.equal(badge(overview(healed)).word, 'Healthy');
  });

  it('degraded for each orange or red figure, with every reason', () => {
    const round = calm((r) => {
      r['runtime-health.json'].disk.status = 'warning';
      r['runtime-health.json'].redis.status = 'unavailable';
      r['backups.json'].lastBackup.status = 'failed';
      r['tls.json'].certificates[0].daysUntilExpiry = 13;
      r['report.txt'] = r['report.txt'].replace(
        'Problems (wait for you)\nNothing',
        'Problems (wait for you)\na\nb',
      );
      Object.assign(r['containers.json'].containers[2], { health: 'starting' });
    });
    const b = badge(overview(round));
    assert.equal(b.word, 'Degraded');
    assert.equal(b.pill, 'mc-pill mc-warn');
    assert.equal(
      b.why,
      [
        '2 problems waiting',
        'a container is starting',
        'Redis: unavailable',
        'Disk: warning',
        'a certificate is under its minimum',
        'the last backup: failed',
      ].join(' · '),
    );
  });

  it('degraded when a monitor is down on UptimeRobot, and one problem is singular', () => {
    const page = overview(calm(), { uptime: uptimeFeed() });
    assert.deepEqual(badge(page), {
      word: 'Degraded',
      pill: 'mc-pill mc-warn',
      why: '1 monitor down on UptimeRobot',
    });
    const one = calm(
      (r) =>
        (r['report.txt'] = r['report.txt'].replace(
          'Problems (wait for you)\nNothing',
          'Problems (wait for you)\na',
        )),
    );
    assert.equal(badge(overview(one)).why, '1 problem waiting');
  });

  it('says so when the snapshot could not be loaded, and when there is none', () => {
    const failed = open('overview', { snapshot: new Error('gone'), cve: CVE });
    assert.equal(badge(failed).why, 'This part could not be loaded.');
    assert.equal(badge(failed).word, undefined);
    const none = open('overview', { snapshot: null, cve: CVE });
    assert.equal(badge(none).why, 'No snapshot yet: the general health is unknown.');
    assert.equal(text(none.$('#mc-health .mc-eyebrow')), 'General health');
    assert.deepEqual(none.errors, []);
  });
});
