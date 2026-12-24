/**
 * The container detail in the ops dashboard's snapshot (ops dashboard spec, slice 3): the door's
 * `container-detail` read, copied field by field into `containerDetail` and onto each service box
 * of the map. A failed read is `{ read: 'failed' }` and each box's `detail` is `null`, never a
 * figure. Its own file: `ops-skill-dashboard.test.mjs` sits near the 400-line budget.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HEALTH_READS } from '../.claude/skills/myclash-ops/door.mjs';
import { buildSnapshot, readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';

const ROUND = JSON.parse(readFileSync('scripts/fixtures/ops-dashboard-round.json', 'utf8'));
const TOPOLOGY = {
  boxes: [
    { id: 'internet', kind: 'outside', label: 'Internet', x: 0, y: 0 },
    { id: 'api', kind: 'service', label: 'API', x: 1, y: 0, hosts: ['api'], versionKey: 'api' },
    { id: 'worker', kind: 'service', label: 'Worker', x: 1, y: 1, versionKey: 'worker' },
  ],
  links: [],
};

/** What the door answers (`maskContainerDetail`), and a field it might add tomorrow. */
const DETAIL = {
  generatedAt: '2026-12-15T05:02:00.000Z',
  reads: { stats: 'ok', networks: 'ok', restarts: 'ok', disk: 'failed', surprise: 'ok' },
  containers: [
    {
      name: 'myclash-api',
      service: 'api',
      networks: [{ network: 'myclash', address: '172.18.0.5', surprise: 'x' }],
      ports: [{ published: 443, target: 443, protocol: 'tcp', loopback: false }],
      cpuPercent: 2.5,
      memUsedBytes: 200_000_000,
      memLimitBytes: 1_073_741_824,
      restarts: 4,
      startedAt: '2026-12-15T02:14:00Z',
      surprise: 'secret',
    },
  ],
  dockerDisk: [
    { type: 'Images', total: 32, active: 17, sizeBytes: 11e9, reclaimableBytes: 4e9, surprise: 1 },
  ],
};

const files = (detail) => {
  const { about: _about, ...round } = structuredClone(ROUND);
  return detail === undefined ? round : { ...round, 'container-detail.json': detail };
};
const build = (detail) =>
  buildSnapshot(files(detail), {
    type: 'daily',
    subject: 'MyClash ops · daily · all good',
    builtAt: '2026-12-15T05:10:00Z',
    behindMain: 0,
    logServices: ['api', 'worker'],
    restartable: new Set(['worker']),
    topology: TOPOLOGY,
  });

const API_DETAIL = {
  addresses: [{ network: 'myclash', address: '172.18.0.5' }],
  ports: [{ published: 443, target: 443, protocol: 'tcp', loopback: false }],
  cpuPercent: 2.5,
  memUsedBytes: 200_000_000,
  memLimitBytes: 1_073_741_824,
  restarts: 4,
  startedAt: '2026-12-15T02:14:00Z',
};

describe('buildSnapshot, the container detail', () => {
  const snap = build(DETAIL);

  it('the round reads it after the host, and its file is the read name', () => {
    assert.equal(HEALTH_READS.indexOf('container-detail'), HEALTH_READS.indexOf('host') + 1);
  });

  it('copies each container field by field, without its container name', () => {
    assert.deepEqual(snap.containerDetail, {
      read: 'ok',
      reads: { stats: 'ok', networks: 'ok', restarts: 'ok', disk: 'failed' },
      rows: [{ service: 'api', ...API_DETAIL }],
      dockerDisk: [
        { type: 'Images', total: 32, active: 17, sizeBytes: 11e9, reclaimableBytes: 4e9 },
      ],
    });
    const built = JSON.stringify(snap.containerDetail);
    assert.ok(
      !built.includes('surprise') && !built.includes('secret') && !built.includes('myclash-api'),
    );
  });

  it('puts the detail on its service box, and null on a box with no row', () => {
    const boxes = new Map(snap.map.boxes.map((box) => [box.id, box]));
    assert.deepEqual(boxes.get('api').detail, API_DETAIL);
    assert.equal(boxes.get('worker').detail, null);
    assert.equal('detail' in boxes.get('internet'), false);
  });

  it('a missing read gives no figure: the part failed, every box null', () => {
    const failed = build(undefined);
    assert.deepEqual(failed.containerDetail, { read: 'failed' });
    assert.ok(failed.map.boxes.filter((b) => b.kind === 'service').every((b) => b.detail === null));
  });

  it('an address that is not IPv4 dotted-quad, or a wrong type, reads null', () => {
    const odd = build({
      ...DETAIL,
      reads: { stats: 'maybe', networks: true },
      containers: [
        {
          service: 'api',
          networks: [{ network: 'myclash', address: 'me@example.com' }],
          cpuPercent: '2%',
          restarts: '4',
        },
      ],
      dockerDisk: 'lots',
    });
    const [row] = odd.containerDetail.rows;
    assert.deepEqual(row.addresses, [{ network: 'myclash', address: null }]);
    assert.deepEqual(
      [row.cpuPercent, row.restarts, odd.containerDetail.dockerDisk],
      [null, null, null],
    );
    // A read word other than `ok` is a failed read: its figures never show as read.
    assert.deepEqual(odd.containerDetail.reads, {
      stats: 'failed',
      networks: 'failed',
      restarts: 'failed',
      disk: 'failed',
    });
  });

  it("reads the round's container-detail.json", () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'detail-files-'));
    writeFileSync(path.join(dir, 'container-detail.json'), JSON.stringify(DETAIL));
    assert.deepEqual(readRunFiles(dir)['container-detail.json'], DETAIL);
  });

  it('holds every field the page reads, under the name the page reads it by', () => {
    const page = readFileSync('.claude/skills/myclash-ops/dashboard/index.html', 'utf8');
    for (const field of [
      'containerDetail.rows',
      'containerDetail.reads',
      'containerDetail.dockerDisk',
      'containerDetail.dockerDisk.0.reclaimableBytes',
      'map.boxes.1.detail',
      'map.boxes.1.detail.addresses',
      'map.boxes.1.detail.ports',
      'map.boxes.1.detail.cpuPercent',
      'map.boxes.1.detail.memUsedBytes',
      'map.boxes.1.detail.memLimitBytes',
      'map.boxes.1.detail.restarts',
      'map.boxes.1.detail.startedAt',
    ]) {
      const value = field.split('.').reduce((at, key) => at?.[key], snap);
      assert.notEqual(value, undefined, `${field} is not in the snapshot`);
      assert.ok(page.includes(field.split('.').at(-1)), `${field} is not read by the page`);
    }
  });

  it('SKILL.md names the read in the round, and a failed one as a note', () => {
    const skill = readFileSync('.claude/skills/myclash-ops/SKILL.md', 'utf8');
    assert.ok(skill.includes('`tls`, `host`, `container-detail` (each container'));
    assert.ok(
      skill.includes(
        'A non-2xx on `backups`, `tls`, `host`, `events/live`, `container-detail`, `health-history`, `backup-history`, `activity`, `ci`, `waiting`, `server`, `traffic` or a log read',
      ),
    );
  });
});
