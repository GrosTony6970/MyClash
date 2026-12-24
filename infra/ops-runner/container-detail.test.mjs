import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTAINER_DETAIL_PS_TIMEOUT_MS,
  CONTAINER_DETAIL_STEP_TIMEOUT_MS,
  INSPECT_TEMPLATE,
  NETWORK_TEMPLATE,
  parseBytes,
  parsePercent,
  projectDockerDisk,
  projectInspect,
  projectNetworks,
  projectPs,
  projectStats,
  readContainerDetail,
} from './container-detail.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FLAGS = ['--env-file', '/srv/myclash/.env', '-f', 'infra/docker-compose.prod.yml'];
const OK = (stdout) => ({ code: 0, stdout, stderr: '', timedOut: false });
const FAIL = { code: 1, stdout: '', stderr: 'Error: secret=abc', timedOut: false };
const lines = (...rows) => rows.map((row) => JSON.stringify(row)).join('\n');

// Shapes read from a live stack (Docker 29, Compose 5.8), 2026-12-15.
const PS = lines(
  {
    Name: 'myclash-traefik',
    Service: 'traefik',
    Networks: 'myclash,myclash-dbadmin',
    Labels: 'com.docker.compose.project.working_dir=/srv/myclash/infra',
    Command: '"/entrypoint.sh --api"',
    Publishers: [
      { URL: '0.0.0.0', TargetPort: 443, PublishedPort: 443, Protocol: 'tcp' },
      { URL: '::', TargetPort: 443, PublishedPort: 443, Protocol: 'tcp' },
      { URL: '0.0.0.0', TargetPort: 80, PublishedPort: 80, Protocol: 'tcp' },
      { URL: '', TargetPort: 8080, PublishedPort: 0, Protocol: 'tcp' },
    ],
  },
  {
    Name: 'myclash-db',
    Service: 'db',
    Networks: 'myclash',
    Publishers: [{ URL: '127.0.0.1', TargetPort: 5432, PublishedPort: 15432, Protocol: 'tcp' }],
  },
  { Name: 'myclash-worker', Service: 'worker', Networks: 'myclash', Publishers: null },
);
const STATS = lines(
  {
    Name: 'myclash-traefik',
    CPUPerc: '1.25%',
    MemUsage: '64MiB / 512MiB',
    MemPerc: '12.5%',
    NetIO: '1MB / 2MB',
    PIDs: '9',
  },
  { Name: 'myclash-db', CPUPerc: '140.50%', MemUsage: '1.5GiB / 3.81GiB' },
  { Name: 'dockhand', CPUPerc: '3.00%', MemUsage: '10MiB / 3.81GiB' },
);
const NETWORKS = lines(
  {
    name: 'myclash',
    containers: {
      a1: {
        Name: 'myclash-traefik',
        IPv4Address: '172.18.0.2/16',
        MacAddress: 'x',
        EndpointID: 'e',
      },
      b2: { Name: 'myclash-db', IPv4Address: '172.18.0.3/16' },
      c3: { Name: 'dockhand', IPv4Address: '172.18.0.9/16' },
    },
  },
  {
    name: 'myclash-dbadmin',
    containers: { a1: { Name: 'myclash-traefik', IPv4Address: '172.20.0.4/16' } },
  },
);
const INSPECT = lines(
  { name: '/myclash-traefik', restarts: 0, startedAt: '2026-12-10T07:00:01.123456789Z' },
  { name: '/myclash-db', restarts: 3, startedAt: '2026-12-15T02:14:00Z' },
  { name: '/myclash-worker', restarts: 0, startedAt: '0001-01-01T00:00:00Z' },
);
const DF = lines(
  { Type: 'Images', TotalCount: '32', Active: '17', Size: '11.45GB', Reclaimable: '4.358GB (38%)' },
  { Type: 'Build Cache', TotalCount: '790', Active: '0', Size: '23.46GB', Reclaimable: '21.42GB' },
);

/** A `run` double: answers by the Docker command, records each call. */
function fakeRun(overrides = {}) {
  const calls = [];
  const answers = {
    ps: OK(PS),
    stats: OK(STATS),
    network: OK(NETWORKS),
    inspect: OK(INSPECT),
    df: OK(DF),
    ...overrides,
  };
  const run = async (command, args, timeoutMs) => {
    calls.push({ command, args, timeoutMs });
    if (args[0] === 'compose') return answers.ps;
    if (args[0] === 'stats') return answers.stats;
    if (args[0] === 'network') return answers.network;
    if (args[0] === 'inspect') return answers.inspect;
    if (args[0] === 'system') return answers.df;
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  return { run, calls };
}

test('the inspect template names the restart count, the start time and the name, nothing else (ruling 1026)', () => {
  assert.equal(
    INSPECT_TEMPLATE,
    '{"name":{{json .Name}},"restarts":{{json .RestartCount}},"startedAt":{{json .State.StartedAt}}}',
  );
  assert.equal(NETWORK_TEMPLATE, '{"name":{{json .Name}},"containers":{{json .Containers}}}');
});

test('every docker inspect carries --format and the fixed template', async () => {
  const { run, calls } = fakeRun();
  await readContainerDetail(run, FLAGS);
  const inspects = calls.filter((call) => call.args[0] === 'inspect');
  assert.equal(inspects.length, 1);
  assert.deepEqual(inspects[0].args.slice(0, 5), [
    'inspect',
    '--type',
    'container',
    '--format',
    INSPECT_TEMPLATE,
  ]);
  assert.deepEqual(inspects[0].args.slice(5), ['myclash-db', 'myclash-traefik', 'myclash-worker']);
  const network = calls.find((call) => call.args[0] === 'network');
  assert.deepEqual(network.args, [
    'network',
    'inspect',
    '--format',
    NETWORK_TEMPLATE,
    'myclash',
    'myclash-dbadmin',
  ]);
});

// Ruling 1026. `traffic-load.mjs` reads each container's processor limit; its test pins its template.
test("two modules name Docker's inspect, and never without a fixed template", () => {
  const files = readdirSync(HERE).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
  const naming = files.filter((f) =>
    /['"]inspect['"]/u.test(readFileSync(path.join(HERE, f), 'utf8')),
  );
  assert.deepEqual(naming, ['container-detail.mjs', 'traffic-load.mjs']);
  const calls = naming.flatMap((f) =>
    [...readFileSync(path.join(HERE, f), 'utf8').matchAll(/\[[^\][]*['"]inspect['"][^\][]*/gu)].map(
      ([call]) => call,
    ),
  );
  assert.equal(calls.length, 3);
  for (const call of calls) assert.match(call, /'--format', [A-Z]+_TEMPLATE, \.\.\./u);
});

test('parseBytes reads binary and decimal units; parsePercent reads a percent', () => {
  assert.equal(parseBytes('64MiB'), 64 * 1024 ** 2);
  assert.equal(parseBytes('1.5GiB'), 1.5 * 1024 ** 3);
  assert.equal(parseBytes('221.2kB'), 221_200);
  assert.equal(parseBytes('11.45GB'), 11_450_000_000);
  assert.equal(parseBytes('0B'), 0);
  assert.equal(parseBytes('4.358GB (38%)'), 4_358_000_000);
  assert.equal(parseBytes('lots'), null);
  assert.equal(parseBytes(12), null);
  assert.equal(parsePercent('140.50%'), 140.5);
  assert.equal(parsePercent('--'), null);
});

test('projectPs keeps four fields; a published port once, loopback marked; no label or command', () => {
  const rows = projectPs(PS);
  assert.deepEqual(rows[0], {
    name: 'myclash-db',
    service: 'db',
    networks: ['myclash'],
    ports: [{ published: 15432, target: 5432, protocol: 'tcp', loopback: true }],
  });
  assert.deepEqual(rows[1].ports, [
    { published: 80, target: 80, protocol: 'tcp', loopback: false },
    { published: 443, target: 443, protocol: 'tcp', loopback: false },
  ]);
  assert.deepEqual(rows[1].networks, ['myclash', 'myclash-dbadmin']);
  assert.deepEqual(rows[2].ports, []);
  assert.doesNotMatch(JSON.stringify(rows), /working_dir|entrypoint/u);
});

test('a name off the pattern never reaches an argument list', async () => {
  const ps = lines(
    { Name: '--privileged', Service: 'x', Networks: '-x,myclash' },
    { Name: 'myclash-api', Service: 'api', Networks: 'myclash' },
  );
  const { run, calls } = fakeRun({ ps: OK(ps) });
  const answer = await readContainerDetail(run, FLAGS);
  const argv = calls.flatMap((call) => call.args);
  assert.equal(argv.includes('--privileged'), false);
  assert.equal(argv.includes('-x'), false);
  assert.deepEqual(
    answer.containers.map((c) => c.name),
    ['myclash-api'],
  );
});

test('projectStats, projectNetworks and projectInspect keep only the stack and named fields', () => {
  const names = new Set(['myclash-traefik', 'myclash-db', 'myclash-worker']);
  const stats = projectStats(STATS, names);
  assert.deepEqual(stats.get('myclash-traefik'), {
    cpuPercent: 1.25,
    memUsedBytes: 64 * 1024 ** 2,
    memLimitBytes: 512 * 1024 ** 2,
  });
  assert.equal(stats.has('dockhand'), false);
  const networks = projectNetworks(NETWORKS, names);
  assert.deepEqual(networks.get('myclash-traefik'), [
    { network: 'myclash', address: '172.18.0.2' },
    { network: 'myclash-dbadmin', address: '172.20.0.4' },
  ]);
  assert.equal(networks.has('dockhand'), false);
  const inspect = projectInspect(INSPECT, names);
  assert.deepEqual(inspect.get('myclash-db'), { restarts: 3, startedAt: '2026-12-15T02:14:00Z' });
  // Docker's zero time passes as it is: the page reads it as "never started", `null` as unread.
  assert.deepEqual(inspect.get('myclash-worker'), {
    restarts: 0,
    startedAt: '0001-01-01T00:00:00Z',
  });
  // Nanoseconds are cut to milliseconds; a time that is not Docker's shape reads null.
  assert.equal(inspect.get('myclash-traefik').startedAt, '2026-12-10T07:00:01.123Z');
  const odd = projectInspect(
    lines({ name: '/myclash-db', restarts: 1, startedAt: 'today' }),
    names,
  );
  assert.equal(odd.get('myclash-db').startedAt, null);
});

test('a df count that is missing or empty reads null, never 0', () => {
  const [row] = projectDockerDisk(lines({ Type: 'Images', TotalCount: '', Size: '1GB' }));
  assert.deepEqual([row.total, row.active], [null, null]);
});

test('an inspect that exits 1 for a container a deploy removed still reads the others', async () => {
  const gone = { code: 1, stdout: INSPECT, stderr: 'Error: No such container', timedOut: false };
  const { run } = fakeRun({ inspect: gone, network: { ...gone, stdout: NETWORKS } });
  const detail = await readContainerDetail(run, FLAGS);
  assert.equal(detail.reads.restarts, 'ok');
  assert.equal(detail.reads.networks, 'ok');
  assert.equal(detail.containers.find((c) => c.service === 'db').restarts, 3);
});

test('a second read while one runs is refused with 409, not queued', async () => {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const slow = fakeRun();
  const run = async (command, args, timeoutMs) => {
    if (args[0] === 'compose') await held;
    return slow.run(command, args, timeoutMs);
  };
  const first = readContainerDetail(run, FLAGS);
  await assert.rejects(readContainerDetail(fakeRun().run, FLAGS), {
    statusCode: 409,
    code: 'container_detail_busy',
  });
  release();
  await first;
  // The first read ended: the next one runs.
  await readContainerDetail(fakeRun().run, FLAGS);
});

test("projectDockerDisk reads each type's figures by name", () => {
  assert.deepEqual(projectDockerDisk(DF), [
    {
      type: 'Images',
      total: 32,
      active: 17,
      sizeBytes: 11_450_000_000,
      reclaimableBytes: 4_358_000_000,
    },
    {
      type: 'Build Cache',
      total: 790,
      active: 0,
      sizeBytes: 23_460_000_000,
      reclaimableBytes: 21_420_000_000,
    },
  ]);
});

test('readContainerDetail joins the four reads by container, sorted by service', async () => {
  const { run, calls } = fakeRun();
  const answer = await readContainerDetail(run, FLAGS);
  assert.deepEqual(answer.reads, { stats: 'ok', networks: 'ok', restarts: 'ok', disk: 'ok' });
  assert.deepEqual(Object.keys(answer).sort(), [
    'containers',
    'dockerDisk',
    'generatedAt',
    'reads',
  ]);
  assert.deepEqual(answer.containers[0], {
    name: 'myclash-db',
    service: 'db',
    networks: [{ network: 'myclash', address: '172.18.0.3' }],
    ports: [{ published: 15432, target: 5432, protocol: 'tcp', loopback: true }],
    cpuPercent: 140.5,
    memUsedBytes: 1.5 * 1024 ** 3,
    memLimitBytes: Math.round(3.81 * 1024 ** 3),
    restarts: 3,
    startedAt: '2026-12-15T02:14:00Z',
  });
  assert.equal(answer.containers[2].cpuPercent, null, 'a stopped container has no stats row');
  assert.equal(answer.dockerDisk.length, 2);
  assert.deepEqual(calls[0].args, ['compose', ...FLAGS, 'ps', '--all', '--format', 'json']);
  assert.equal(calls[0].timeoutMs, CONTAINER_DETAIL_PS_TIMEOUT_MS);
  assert.ok(calls.slice(1).every((call) => call.timeoutMs === CONTAINER_DETAIL_STEP_TIMEOUT_MS));
});

for (const [part, read] of [
  ['stats', 'stats'],
  ['network', 'networks'],
  ['inspect', 'restarts'],
  ['df', 'disk'],
]) {
  for (const [how, answer] of [
    ['fails', FAIL],
    ['times out', { code: 0, stdout: '', stderr: '', timedOut: true }],
    ['answers no JSON', OK('{not json')],
  ]) {
    test(`a ${part} read that ${how} marks ${read} failed and leaves the rest`, async () => {
      const { run } = fakeRun({ [part]: answer });
      const detail = await readContainerDetail(run, FLAGS);
      const expected = {
        stats: 'ok',
        networks: 'ok',
        restarts: 'ok',
        disk: 'ok',
        [read]: 'failed',
      };
      assert.deepEqual(detail.reads, expected);
      const db = detail.containers.find((c) => c.service === 'db');
      const traefik = detail.containers.find((c) => c.service === 'traefik');
      assert.equal(db.cpuPercent, read === 'stats' ? null : 140.5);
      assert.deepEqual(traefik.networks, read === 'networks' ? [] : traefik.networks);
      assert.equal(traefik.networks.length, read === 'networks' ? 0 : 2);
      assert.equal(db.restarts, read === 'restarts' ? null : 3);
      assert.equal(detail.dockerDisk, read === 'disk' ? null : detail.dockerDisk);
      assert.equal(detail.dockerDisk === null, read === 'disk');
      assert.doesNotMatch(JSON.stringify(detail), /secret/u);
    });
  }
}

test('a failed compose ps throws a fixed text, never stderr', async () => {
  const { run } = fakeRun({ ps: FAIL });
  await assert.rejects(readContainerDetail(run, FLAGS), { message: 'docker compose ps failed.' });
  const slow = fakeRun({ ps: { code: 0, stdout: '', stderr: '', timedOut: true } });
  await assert.rejects(readContainerDetail(slow.run, FLAGS), {
    message: 'docker compose ps timed out.',
  });
});
