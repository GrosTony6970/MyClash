/**
 * `buildSnapshot` of `dashboard-snapshot.mjs`: the ops run's dashboard snapshot (ops dashboard
 * spec, slice 1). It is built field by field from the round's files, as `maskBackups` is, so a
 * field the door adds later never reaches the page; a failed read is `{ read: 'failed' }`, never a
 * figure; the report's sections come from `splitSections`, so the page says what the email says.
 * The git count, the script, the page and the skill's §9 are `ops-skill-dashboard-run.test.mjs`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildSnapshot } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import { splitSections } from '../.claude/skills/myclash-ops/report-html.mjs';

const ROUND = JSON.parse(readFileSync('scripts/fixtures/ops-dashboard-round.json', 'utf8'));
const RUNNING = 'a'.repeat(40);
const DEPLOYED = 'b'.repeat(40);
const EVENT_NAME = 'Lyon Longsword Open';
const HOST_NAME = 'vps-1234abcd';
const TOPOLOGY = {
  boxes: [
    { id: 'internet', kind: 'outside', label: 'Internet', x: 0, y: 0 },
    { id: 'api', kind: 'service', label: 'API', x: 1, y: 0, hosts: ['api'], versionKey: 'api' },
    { id: 'db', kind: 'service', label: 'Database', x: 2, y: 0, versionKey: 'postgres' },
    { id: 'worker', kind: 'service', label: 'Worker', x: 1, y: 1, versionKey: 'worker' },
  ],
  links: [{ from: 'api', to: 'db', label: 'SQL' }],
};

/** A fresh copy of the healthy round's files. */
const healthyFiles = () => {
  const { about: _about, ...files } = structuredClone(ROUND);
  return files;
};

const build = (files, extra = {}) =>
  buildSnapshot(files, {
    type: 'daily',
    subject: 'MyClash ops · daily · 1 problem(s)',
    builtAt: '2026-12-15T05:10:00Z',
    behindMain: 5,
    logServices: ['api', 'worker'],
    restartable: new Set(['worker']),
    topology: TOPOLOGY,
    ...extra,
  });

describe('buildSnapshot, a healthy round', () => {
  const snap = build(healthyFiles());

  it('carries the run, its round and the report sections as splitSections reads them', () => {
    const sections = new Map(splitSections(ROUND['report.txt']).map((s) => [s.name, s.rows]));
    assert.deepEqual(snap.run, {
      type: 'daily',
      subject: 'MyClash ops · daily · 1 problem(s)',
      builtAt: '2026-12-15T05:10:00Z',
      round: { end: 'done', lines: ['200 versions 900 bytes', '200 runtime-health 1200 bytes'] },
      actions: [],
      report: 'ok',
      verdict: sections.get('Verdict'),
      problems: sections.get('Problems (wait for you)'),
      notes: sections.get('Notes'),
      doneByClaude: sections.get('Done by Claude'),
    });
    assert.deepEqual(snap.run.problems, ['worker: exited 1']);
  });

  it('carries the deploy, and commits behind main as it was given', () => {
    assert.deepEqual(snap.deploy, {
      read: 'ok',
      kind: 'deploy',
      deployedAt: '2026-12-14T20:00:00Z',
      deployedCommit: DEPLOYED,
      previousCommit: RUNNING,
      runningCommit: RUNNING,
      commitsAgree: false,
      behindMain: 5,
    });
  });

  it('carries every health figure by name, and nothing else', () => {
    assert.deepEqual(snap.health, {
      read: 'ok',
      checkedAt: '2026-12-15T05:06:01Z',
      overall: 'healthy',
      database: {
        status: 'healthy',
        connectionsInUse: 12,
        connectionsMax: 100,
        headroom: 88,
        active: 2,
        idle: 9,
        idleInTransaction: 1,
        sizeBytes: 5000,
        longestQuerySeconds: 0.4,
        cacheHitRatio: 0.99,
        uptimeSeconds: 86400,
      },
      redis: {
        status: 'healthy',
        usedMemoryBytes: 10,
        maxMemoryBytes: 100,
        keys: 7,
        connectedClients: 3,
      },
      queues: {
        status: 'healthy',
        totalWaiting: 1,
        totalFailed: 0,
        rows: [{ name: 'mail', active: 0, waiting: 1, delayed: 0, failed: 0, consumers: 1 }],
      },
      disk: { status: 'warning', sizeBytes: 100, usedBytes: 82, availBytes: 18, usePercent: 82 },
      photoStorage: { status: 'healthy', latencyMs: 40 },
      containers: { status: 'healthy', running: 3, total: 3 },
      workerPing: {
        read: 'ok',
        config: 'configured',
        checkedAt: '2026-12-15T05:05:00Z',
        lastOkAt: '2026-12-15T05:05:00Z',
        failing: false,
      },
    });
  });

  it('carries containers and versions, without the deploy group', () => {
    const [api, , worker] = snap.containers.rows;
    assert.equal(snap.containers.read, 'ok');
    assert.deepEqual(api, {
      service: 'api',
      state: 'running',
      health: 'healthy',
      exitCode: null,
      status: 'Up 3 days (healthy)',
    });
    assert.deepEqual(worker, {
      service: 'worker',
      state: 'exited',
      health: null,
      exitCode: 1,
      status: 'Exited (1)',
    });
    assert.deepEqual(snap.versions.rows, [
      { group: 'containers', key: 'api', label: 'API container', version: '1.4.0', status: 'ok' },
      {
        group: 'infrastructure',
        key: 'postgres',
        label: 'Supabase Postgres',
        version: '15.8',
        status: 'ok',
      },
    ]);
  });

  it('carries backups, certificates and the host, without its name', () => {
    assert.deepEqual(snap.backups.last, {
      timestamp: '2026-12-15T02:00:00Z',
      status: 'success',
      finishedAt: '2026-12-15T02:05:00Z',
      localAvailable: true,
      cloudAvailable: true,
    });
    assert.deepEqual([snap.backups.cloudConfigured, snap.backups.running], [true, null]);
    assert.equal(snap.backups.cloudRead, 'ok');
    assert.deepEqual(snap.certificates, {
      read: 'ok',
      minDays: 14,
      rows: [
        {
          host: 'api.myclash.fr',
          reachable: true,
          caType: 'staging',
          health: 'staging',
          daysUntilExpiry: 48,
          validTo: '2027-02-01T00:00:00Z',
        },
      ],
    });
    assert.deepEqual(snap.host, {
      read: 'ok',
      source: 'docker',
      os: 'Debian GNU/Linux 13',
      osVersion: '13',
      kernel: '6.12.0',
      architecture: 'x86_64',
      docker: '28.1.1',
      cpuCount: 8,
      memoryTotalBytes: 16000,
      diskTotalBytes: 100,
      diskUsedBytes: 82,
      diskAvailBytes: 18,
    });
  });

  it('says an Event is live and how many, never its name', () => {
    assert.deepEqual(snap.eventLive, { state: 'live', events: 1 });
  });

  it('keeps the 5 latest distinct error lines a service, each cut to 200, as text', () => {
    assert.deepEqual(snap.logs[0], {
      service: 'api',
      read: 'ok',
      errorLines: 7,
      truncated: false,
      lines: [`${EVENT_NAME} <script>alert(1)</script>`, 'e', 'd', 'c', 'x'.repeat(200)],
    });
    assert.deepEqual(snap.logs[1], { service: 'worker', read: 'failed' });
  });

  it("strips a terminal's colour codes from a log line", () => {
    const files = healthyFiles();
    files['log-api.json'].lines = [
      '\u001b[33m[Nest] 1  - \u001b[39mWARN \u001b[38;5;3m[Photo]\u001b[39m',
    ];
    assert.deepEqual(build(files).logs[0].lines, ['[Nest] 1  - WARN [Photo]']);
  });

  it('lists the inventory for the CVE page', () => {
    assert.deepEqual(snap.inventory, [
      { component: 'API container', version: '1.4.0' },
      { component: 'Supabase Postgres', version: '15.8' },
      { component: 'Debian GNU/Linux 13', version: '13' },
      { component: 'Linux kernel', version: '6.12.0' },
      { component: 'Docker', version: '28.1.1' },
    ]);
  });

  it('draws the map from the topology, each service box live', () => {
    assert.deepEqual(snap.map.links, TOPOLOGY.links);
    const [internet, api, db, worker] = snap.map.boxes;
    assert.deepEqual(internet, { id: 'internet', kind: 'outside', label: 'Internet', x: 0, y: 0 });
    assert.deepEqual(api, {
      id: 'api',
      kind: 'service',
      label: 'API',
      x: 1,
      y: 0,
      hosts: ['api'],
      state: 'running',
      health: 'healthy',
      exitCode: null,
      version: '1.4.0',
      errorLines: 7,
      certificates: [{ host: 'api.myclash.fr', daysUntilExpiry: 48 }],
      restartable: false,
      repair: null,
      detail: null,
    });
    assert.deepEqual([db.version, db.errorLines, db.certificates], ['15.8', null, []]);
    assert.deepEqual(
      [worker.state, worker.exitCode, worker.restartable, worker.errorLines],
      ['exited', 1, true, null],
    );
  });

  it('holds every field the page reads, under the name the page reads it by', () => {
    const page = readFileSync('.claude/skills/myclash-ops/dashboard/index.html', 'utf8');
    for (const path of [
      'run.verdict',
      'run.subject',
      'run.builtAt',
      'run.type',
      'run.round.end',
      'run.round.lines',
      'run.actions',
      'run.problems',
      'run.notes',
      'run.doneByClaude',
      'eventLive.state',
      'deploy.kind',
      'deploy.deployedAt',
      'deploy.deployedCommit',
      'deploy.runningCommit',
      'deploy.commitsAgree',
      'deploy.behindMain',
      'health.overall',
      'health.disk.usePercent',
      'health.disk.availBytes',
      'health.database.connectionsInUse',
      'health.database.cacheHitRatio',
      'health.redis.usedMemoryBytes',
      'health.queues.rows',
      'health.queues.totalWaiting',
      'health.photoStorage.latencyMs',
      'health.containers.running',
      'health.workerPing.lastOkAt',
      'health.workerPing.failing',
      'containers.rows',
      'versions.rows',
      'backups.last.timestamp',
      'backups.cloudConfigured',
      'certificates.rows',
      'certificates.minDays',
      'host.kernel',
      'host.diskTotalBytes',
      'host.cpuCount',
      'host.memoryTotalBytes',
      'host.docker',
      'health.disk.sizeBytes',
      'health.database.sizeBytes',
      'health.database.connectionsMax',
      'health.database.longestQuerySeconds',
      'health.redis.maxMemoryBytes',
      'health.redis.keys',
      'health.redis.connectedClients',
      'health.queues.totalFailed',
      'backups.last.cloudAvailable',
      'logs',
      'map.boxes',
      'map.links',
      'map.boxes.1.repair',
      'map.boxes.1.certificates',
      'map.boxes.1.errorLines',
      'map.boxes.1.restartable',
    ]) {
      const value = path.split('.').reduce((at, key) => at?.[key], snap);
      assert.notEqual(value, undefined, `${path} is not in the snapshot`);
      assert.ok(page.includes(path.split('.').at(-1)), `${path} is not read by the page`);
    }
  });

  it('lets no field pass that it does not name, and no Event or host name', () => {
    const built = JSON.stringify({ ...snap, run: null, logs: null });
    for (const leak of [
      'surprise',
      'backupFile',
      '/srv/',
      'secret',
      'postgres://',
      'hidden',
      'my-photos',
      'https://hc',
      'KEY=1',
      'extra',
      'myclash-api',
      'mountpoint',
      EVENT_NAME,
      HOST_NAME,
    ]) {
      assert.ok(!built.includes(leak), `${leak} passed`);
    }
  });
});

describe('buildSnapshot, failed reads', () => {
  it('an unreachable round gives a snapshot that says so, with no figure', () => {
    const snap = build(
      { 'round.txt': 'unreachable ECONNREFUSED\nend unreachable\n' },
      { behindMain: 'unknown' },
    );
    assert.deepEqual(snap.run.round, { end: 'unreachable', lines: ['unreachable ECONNREFUSED'] });
    assert.equal(snap.run.report, 'missing');
    assert.deepEqual(snap.run.problems, []);
    for (const part of ['health', 'containers', 'versions', 'backups', 'certificates', 'host']) {
      assert.deepEqual(snap[part], { read: 'failed' }, part);
    }
    assert.deepEqual(snap.deploy, { read: 'failed', behindMain: 'unknown' });
    assert.deepEqual(snap.eventLive, { state: 'unknown', events: null });
    assert.deepEqual(snap.inventory, []);
    assert.deepEqual([snap.map.boxes[1].state, snap.map.boxes[1].version], ['unknown', null]);
  });

  it('a round with no trace at all says its end is missing', () => {
    assert.deepEqual(build({}).run.round, { end: 'missing', lines: [] });
  });

  it('a metric that is unavailable keeps its status alone', () => {
    const files = healthyFiles();
    files['runtime-health.json'].redis = { status: 'unavailable', error: 'withheld' };
    assert.deepEqual(build(files).health.redis, { status: 'unavailable' });
  });

  it("a box carries this run's repair of it, read after the containers were", () => {
    const files = healthyFiles();
    files['act.txt'] = [
      '200 act restart worker',
      'after running healthy',
      'end done',
      '200 act start db',
      'after running unhealthy',
      'end done',
    ].join('\n');
    const [, api, db, worker] = build(files).map.boxes;
    assert.deepEqual(worker.repair, { action: 'restart', after: 'running healthy', healed: true });
    // Running again but unhealthy did not heal (SKILL.md §7).
    assert.deepEqual(db.repair, { action: 'start', after: 'running unhealthy', healed: false });
    assert.equal(api.repair, null);
  });

  it('a service with no container row is missing on the map', () => {
    const files = healthyFiles();
    const rows = files['containers.json'].containers;
    files['containers.json'].containers = rows.filter((c) => c.service !== 'db');
    assert.equal(build(files).map.boxes[2].state, 'missing');
  });
});
