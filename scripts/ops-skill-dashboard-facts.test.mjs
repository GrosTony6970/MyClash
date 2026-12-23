/**
 * The map's facts (ops dashboard slice 3b, ruling 1030): each box says what the run already read
 * about it. The boxes outside the VPS (the buckets, Docker, the ops task) and the database, Redis
 * and worker boxes take their figures from the snapshot the page already has: no new read. A part
 * whose read failed says "not read", never a figure. The map's drawing (its panel) needs d3, which
 * the harness does not load: the facts are held here through the `mapBoxes` calc and the map's
 * table, and the panel is checked in a local render.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { publicNames } from '../.claude/skills/myclash-ops/outside-view.mjs';
import {
  CVE,
  ROUND,
  SNAPSHOT,
  TOPOLOGY,
  open,
  roundWith,
  snapshotOf,
  text,
} from './lib/ops-dashboard-page-harness.mjs';

/** The `mapBoxes` rows of a snapshot, by box id, copied out of the page's realm. */
function boxes(snapshot = SNAPSHOT) {
  const { data } = open('overview', { snapshot, cve: CVE });
  const rows = JSON.parse(JSON.stringify(data('mapBoxes').data));
  return new Map(rows.map((b) => [b.id, b]));
}

/** The container-detail read of slice 3, its disk part read. */
const DETAIL = {
  reads: { stats: 'ok', networks: 'ok', restarts: 'ok', disk: 'ok' },
  containers: [],
  dockerDisk: [
    { type: 'Images', total: 32, active: 17, sizeBytes: 11e9, reclaimableBytes: 4e9 },
    { type: 'Build Cache', total: 3, active: 0, sizeBytes: 500e6, reclaimableBytes: 500e6 },
  ],
};

describe("the map's facts", () => {
  it("gives the database box the health read's figures, and keeps its container's colour", () => {
    const db = boxes().get('db');
    assert.deepEqual(db.facts, [
      ['Health check', 'healthy'],
      ['Size', '55 MB'],
      ['Connections', '12 of 100'],
      ['Longest query', '0.4 s'],
      ['Cache hits', '99 %'],
    ]);
    const sick = snapshotOf(
      roundWith((r) => (r['runtime-health.json'].database.status = 'critical')),
    );
    assert.equal(boxes(sick).get('db').tone, db.tone);
    assert.deepEqual(boxes(sick).get('db').facts[0], ['Health check', 'critical']);
  });

  it('gives Redis its memory, keys and clients, and the worker its jobs', () => {
    const round = roundWith((r) => {
      Object.assign(r['runtime-health.json'].redis, {
        usedMemoryBytes: 52_000_000,
        maxMemoryBytes: 268_435_456,
      });
    });
    const map = boxes(snapshotOf(round));
    assert.deepEqual(map.get('redis').facts, [
      ['Health check', 'healthy'],
      ['Redis memory', '52 MB of 268 MB'],
      ['Keys', 7],
      ['Clients', 3],
    ]);
    assert.deepEqual(map.get('worker').facts, [
      ['Queues', 'healthy'],
      ['Jobs waiting', 1],
      ['Jobs failed', 0],
    ]);
  });

  it('colours the photo bucket by its status, the one table of tones', () => {
    const photo = boxes().get('photo-bucket');
    assert.deepEqual(photo.facts, [
      ['Health check', 'healthy'],
      ['Answer time', '40 ms'],
    ]);
    assert.equal(photo.tone, 'ok');
    assert.equal(photo.state, 'healthy'); // the word under its name, which its colour follows
    const off = snapshotOf(
      roundWith((r) => (r['runtime-health.json'].photoStorage = { status: 'not_configured' })),
    );
    assert.equal(boxes(off).get('photo-bucket').tone, 'unknown');
    const down = snapshotOf(
      roundWith((r) => (r['runtime-health.json'].photoStorage = { status: 'unavailable' })),
    );
    assert.equal(boxes(down).get('photo-bucket').tone, 'bad');
  });

  it('gives the backup bucket the last backup, coloured by its status', () => {
    const bucket = boxes().get('backup-bucket');
    assert.deepEqual(bucket.facts, [
      ['Bucket configured', 'yes'],
      ['Last backup', 'success, 15 Dec, 03:00'],
      ['Copy in the bucket', 'yes'],
    ]);
    assert.equal(bucket.tone, 'ok');
    assert.equal(bucket.state, 'success');
    const failed = snapshotOf(roundWith((r) => (r['backups.json'].lastBackup.status = 'failed')));
    assert.equal(boxes(failed).get('backup-bucket').tone, 'bad');
    // Ruling 1031: the box is the bucket, so a success with no copy in it asks for a look.
    const noCopy = snapshotOf(
      roundWith((r) => (r['backups.json'].lastBackup.cloudAvailable = false)),
    );
    assert.equal(boxes(noCopy).get('backup-bucket').state, 'no copy');
    assert.equal(boxes(noCopy).get('backup-bucket').tone, 'warn');
    // A bucket that did not answer is not an empty one: grey and "unread", never "no copy".
    const silent = snapshotOf(
      roundWith((r) => {
        r['backups.json'].cloudRead = 'failed';
        r['backups.json'].lastBackup.cloudAvailable = null;
      }),
    );
    assert.equal(boxes(silent).get('backup-bucket').state, 'unread');
    assert.equal(boxes(silent).get('backup-bucket').tone, 'unknown');
    assert.deepEqual(boxes(silent).get('backup-bucket').facts[2], [
      'Copy in the bucket',
      'not read',
    ]);
    const unused = snapshotOf(roundWith((r) => (r['backups.json'].cloudConfigured = false)));
    assert.equal(boxes(unused).get('backup-bucket').tone, 'outside');
  });

  it('gives Docker its version and its disk, and the ops task this run', () => {
    const map = boxes();
    assert.deepEqual(map.get('docker').facts, [
      ['Version', '28.1.1'],
      ["Docker's disk", 'not read'],
    ]);
    const read = boxes(snapshotOf(roundWith((r) => (r['container-detail.json'] = DETAIL))));
    assert.deepEqual(read.get('docker').facts, [
      ['Version', '28.1.1'],
      ['Images', '11 GB, 4 GB could be freed'],
      ['Build Cache', '500 MB, 500 MB could be freed'],
    ]);
    assert.deepEqual(map.get('claude-cloud').facts, [
      ['This run', 'daily, 15 Dec, 06:10'],
      ['How its round ended', 'done'],
    ]);
    assert.deepEqual(map.get('resend').facts, []);
    const stopped = snapshotOf(
      roundWith((r) => (r['round.txt'] = r['round.txt'].replace('end done', 'end stopped'))),
    );
    assert.deepEqual(boxes(stopped).get('claude-cloud').facts[1], [
      'How its round ended',
      'stopped',
    ]);
    const failedDisk = { ...DETAIL, reads: { ...DETAIL.reads, disk: 'failed' } };
    const unread = boxes(snapshotOf(roundWith((r) => (r['container-detail.json'] = failedDisk))));
    assert.deepEqual(unread.get('docker').facts[1], ["Docker's disk", 'not read']);
  });

  it("colours healthchecks.io by the worker's ping, and keeps every other outside box outside", () => {
    assert.equal(boxes().get('healthchecks').tone, 'ok');
    const failing = snapshotOf(
      roundWith((r) => (r['runtime-health.json'].agentWatcher.state.failing = true)),
    );
    assert.equal(boxes(failing).get('healthchecks').tone, 'bad');
    for (const id of ['internet', 'docker', 'claude-cloud', 'resend']) {
      assert.equal(boxes().get(id).tone, 'outside', id);
    }
  });

  it('says "not read" for a part whose read failed, never a figure', () => {
    const round = roundWith((r) => {
      delete r['runtime-health.json'];
      delete r['backups.json'];
      delete r['host.json'];
    });
    const map = boxes(snapshotOf(round));
    assert.deepEqual(map.get('db').facts, [['Health check', 'not read']]);
    assert.deepEqual(map.get('redis').facts, [['Health check', 'not read']]);
    assert.deepEqual(map.get('worker').facts, [['Queues', 'not read']]);
    assert.deepEqual(map.get('photo-bucket').facts, [['Health check', 'not read']]);
    assert.equal(map.get('photo-bucket').tone, 'outside');
    assert.equal(map.get('photo-bucket').state, null);
    assert.deepEqual(map.get('backup-bucket').facts, [['Backups', 'not read']]);
    assert.equal(map.get('backup-bucket').tone, 'outside');
    assert.deepEqual(map.get('docker').facts, [
      ['Version', 'not read'],
      ["Docker's disk", 'not read'],
    ]);
  });

  it("puts the facts in the map's table, one line a box", () => {
    const { $ } = open('map');
    const row = $('#mc-map-table tr[data-key="db"]');
    assert.equal(
      row.cells[row.cells.length - 1].textContent,
      'Health check: healthy · Size: 55 MB · Connections: 12 of 100 · Longest query: 0.4 s · Cache hits: 99 %',
    );
    assert.equal($('#mc-map-table thead th:last-child').dataset.field, 'facts');
    const resend = $('#mc-map-table tr[data-key="resend"]');
    assert.equal(resend.cells[resend.cells.length - 1].textContent, '—');
  });
});

/**
 * The outside view as the run hands it to the builder: every public name answering 200 from
 * `ADDRESS` with a staging certificate, then `change(name)` applied to each.
 */
const ADDRESS = '203.0.113.7';
function seen(change = () => {}) {
  const names = publicNames(TOPOLOGY, 'myclash.fr').map((n) => {
    const row = {
      ...n,
      addresses: [ADDRESS],
      dns: 'ok',
      status: 200,
      ms: 320,
      staging: true,
      error: null,
      proxyStatus: null,
    };
    change(row);
    return row;
  });
  return snapshotOf(ROUND, { outside: { checkedAt: '2026-12-16T05:10:00Z', names } });
}
const refused = (row) =>
  Object.assign(row, {
    addresses: [],
    dns: 'ENOTFOUND',
    status: null,
    ms: 5,
    staging: null,
    error: 'ERR_PROXY_TUNNEL',
  });

describe('the outside view on the page', () => {
  it('shows every name answering on the Internet box and in its table', () => {
    const internet = boxes(seen()).get('internet');
    assert.equal(internet.state, 'answering');
    assert.equal(internet.tone, 'ok');
    assert.deepEqual(internet.facts, [
      ['Names answering', '8 of 8'],
      ['Addresses', ADDRESS],
      ['Certificates', 'staging (on purpose)'],
    ]);
    const { $ } = open('certificates', { snapshot: seen(), cve: CVE });
    const row = $('#mc-outside-table tr[data-key="app.myclash.fr"]');
    assert.deepEqual(
      [...row.cells].map((c) => text(c)),
      ['app.myclash.fr', ADDRESS, '200', '0.3 s', 'no, staging (on purpose)'],
    );
    assert.equal(row.cells[2].querySelector('.mc-pill.mc-ok')?.textContent, '200');
    assert.equal(
      row.cells[4].querySelector('.mc-pill.mc-info')?.textContent,
      'no, staging (on purpose)',
    );
  });

  it("reads a name the cloud's network refuses as partly checked, never a fault of the site", () => {
    const snap = seen(
      (row) => row.name === 'myclash.fr' && refused(Object.assign(row, { proxyStatus: 403 })),
    );
    const internet = boxes(snap).get('internet');
    assert.equal(internet.state, 'partly checked');
    assert.equal(internet.tone, 'info');
    assert.deepEqual(internet.facts[0], ['Names answering', '7 of 8']);
    assert.deepEqual(internet.facts.at(-1), ['The cloud may not reach', 'myclash.fr']);
    const { $ } = open('certificates', { snapshot: snap, cve: CVE });
    const row = $('#mc-outside-table tr[data-key="myclash.fr"]');
    assert.deepEqual(
      [...row.cells].map((c) => text(c)),
      ['myclash.fr', 'none (ENOTFOUND)', 'the cloud may not reach it', '—', '—'],
    );
    assert.equal(
      row.cells[2].querySelector('.mc-pill.mc-info')?.textContent,
      'the cloud may not reach it',
    );
  });

  it('fails on a name that does not answer, or answers 500 or more', () => {
    const dead = seen(
      (row) => row.name === 'app.myclash.fr' && refused(Object.assign(row, { proxyStatus: 502 })),
    );
    assert.equal(boxes(dead).get('internet').state, 'failing');
    assert.equal(boxes(dead).get('internet').tone, 'bad');
    const row = open('certificates', { snapshot: dead, cve: CVE }).$(
      '#mc-outside-table tr[data-key="app.myclash.fr"]',
    );
    assert.equal(row.cells[2].querySelector('.mc-pill.mc-bad')?.textContent, 'no answer');
    const sick = seen((row) => row.name === 'staff.myclash.fr' && (row.status = 503));
    assert.equal(boxes(sick).get('internet').tone, 'bad');
    const cert = seen(
      (row) =>
        row.name === 'api.myclash.fr' &&
        Object.assign(row, { status: null, error: 'CERT_HAS_EXPIRED' }),
    );
    assert.equal(boxes(cert).get('internet').tone, 'bad');
    const certRow = open('certificates', { snapshot: cert, cve: CVE }).$(
      '#mc-outside-table tr[data-key="api.myclash.fr"]',
    );
    assert.equal(text(certRow.cells[2]), 'failed (CERT_HAS_EXPIRED)');
  });

  it('warns when the names point at more than one address', () => {
    const split = seen(
      (row) => row.name === 'www.myclash.fr' && (row.addresses = ['198.51.100.4']),
    );
    const internet = boxes(split).get('internet');
    assert.equal(internet.state, 'warning');
    assert.equal(internet.tone, 'warn');
    assert.deepEqual(internet.facts[1], ['Addresses', `${ADDRESS}, 198.51.100.4`]);
  });

  it('gives each site box what the outside saw of its names', () => {
    const map = boxes(seen());
    assert.deepEqual(map.get('web-marketing').facts, [
      ['Seen from outside: myclash.fr', '200 in 0.3 s'],
      ['Seen from outside: www.myclash.fr', '200 in 0.3 s'],
    ]);
    assert.equal(map.get('web-marketing').tone, boxes().get('web-marketing').tone);
  });

  it('says "not checked" when the run did not call, and keeps the box outside', () => {
    const off = snapshotOf(ROUND, { outside: 'off' });
    const internet = boxes(off).get('internet');
    assert.deepEqual(internet.facts, [['Seen from outside', 'not checked']]);
    assert.equal(internet.tone, 'outside');
    assert.equal(boxes().get('internet').facts[0][1], 'not read');
    const { $ } = open('certificates', { snapshot: off, cve: CVE });
    assert.equal(text($('#mc-outside-table tbody')), 'No outside check in this run.');
  });

  it('reads an IPv4 and an IPv6 address of one server as no split', () => {
    const dual = seen((row) => row.addresses.push('2001:db8::7'));
    assert.equal(boxes(dual).get('internet').state, 'answering');
    const split6 = seen((row) =>
      row.addresses.push(row.name === 'app.myclash.fr' ? '2001:db8::8' : '2001:db8::7'),
    );
    assert.equal(boxes(split6).get('internet').state, 'warning');
  });

  it('says which certificate failed, and that none was seen when no name answered', () => {
    const expired = seen(
      (row) =>
        row.name === 'api.myclash.fr' &&
        Object.assign(row, { status: null, staging: null, error: 'CERT_HAS_EXPIRED' }),
    );
    assert.deepEqual(boxes(expired).get('internet').facts[2], [
      'Certificates',
      'failing: api.myclash.fr',
    ]);
    const down = seen((row) =>
      Object.assign(row, { status: null, staging: null, error: 'ENOTFOUND', proxyStatus: 502 }),
    );
    assert.deepEqual(boxes(down).get('internet').facts[2], ['Certificates', 'none seen']);
    const trusted = seen((row) => (row.staging = false));
    assert.deepEqual(boxes(trusted).get('internet').facts[2], ['Certificates', 'trusted']);
  });

  it('gives no word when the cloud may reach none of the names, and no "yes" for an unread issuer', () => {
    const none = seen((row) => refused(Object.assign(row, { proxyStatus: 403 })));
    assert.equal(boxes(none).get('internet').state, null);
    assert.equal(boxes(none).get('internet').tone, 'outside');
    const unread = seen((row) => row.name === 'app.myclash.fr' && (row.staging = null));
    const row = open('certificates', { snapshot: unread, cve: CVE }).$(
      '#mc-outside-table tr[data-key="app.myclash.fr"]',
    );
    assert.equal(text(row.cells[4]), '—');
  });

  it('says "not read" for a health part that failed inside a good read, and "no limit" for Redis at 0', () => {
    const round = roundWith((r) => {
      delete r['runtime-health.json'].photoStorage;
      r['runtime-health.json'].redis.maxMemoryBytes = 0;
    });
    const map = boxes(snapshotOf(round));
    assert.deepEqual(map.get('photo-bucket').facts, [['Health check', 'not read']]);
    assert.equal(map.get('photo-bucket').tone, 'outside');
    assert.match(map.get('redis').facts[1][1], / of no limit$/u);
  });
});
