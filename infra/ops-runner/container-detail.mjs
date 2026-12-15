/**
 * The ops agent's container detail (ops dashboard spec, slice 3): each container's addresses on
 * the Docker networks, its published ports, CPU, memory, restarts and start time, and Docker's
 * disk split. `server.mjs` routes `GET /container-detail` here; the API's door copies the answer
 * field by field again (`maskContainerDetail`).
 *
 * Every read is a list command but one: `docker inspect`, with a fixed template that names the
 * restart count, the start time and the name only (ruling 1026). A bare `docker inspect` prints
 * every secret of a container's environment. Names reach an argument list only after the pattern
 * below, and never through a shell.
 *
 * One read at a time, as for a log read: each starts up to five `docker` processes in a runner
 * whose 512m it shares with restores. A read meanwhile is refused (409), not queued.
 */
import { refusal } from './upload-store.mjs';

let detailReadInFlight = false;

/**
 * The only template `docker inspect` runs with (ruling 1026). A test pins it word for word.
 * `RestartCount` counts the restarts Docker made under the restart policy since the container was
 * created; a deploy creates it again.
 */
export const INSPECT_TEMPLATE =
  '{"name":{{json .Name}},"restarts":{{json .RestartCount}},"startedAt":{{json .State.StartedAt}}}';
/** A network's name and its containers (name, addresses); nothing of its options or labels. */
export const NETWORK_TEMPLATE = '{"name":{{json .Name}},"containers":{{json .Containers}}}';

/** `compose ps`, then the four reads at once: 25 s at most, under the API's 35 s (infra:review). */
export const CONTAINER_DETAIL_PS_TIMEOUT_MS = 10_000;
export const CONTAINER_DETAIL_STEP_TIMEOUT_MS = 15_000;

/** A container or network name that may go in an argument list: never an option. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;
const STARTED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/u;
const LOOPBACK = new Set(['127.0.0.1', '::1']);
const UNITS = {
  B: 1,
  kB: 1e3,
  KB: 1e3,
  MB: 1e6,
  GB: 1e9,
  TB: 1e12,
  KiB: 1024,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
};

const name = (v) => (typeof v === 'string' && NAME.test(v) ? v : null);
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
const port = (v) => (Number.isInteger(v) && v >= 1 && v <= 65535 ? v : null);
/** `docker system df` writes its counts as text: `"32"`; an empty or missing one is `null`. */
const digits = (v) => (typeof v === 'string' && /^\d{1,9}$/u.test(v) ? Number(v) : null);

/** `166.2MiB`, `4.358GB (38%)` → bytes; anything else → null. */
export function parseBytes(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d+(?:\.\d+)?)([A-Za-z]+)/u.exec(value.trim());
  const unit = match && UNITS[match[2]];
  return unit ? Math.round(Number(match[1]) * unit) : null;
}

/** `140.50%` → 140.5; anything else → null. */
export function parsePercent(value) {
  const match = typeof value === 'string' && /^(\d+(?:\.\d+)?)%$/u.exec(value.trim());
  return match ? Number(match[1]) : null;
}

/** One JSON object per line; a line that does not parse throws (the part reads failed). */
function jsonLines(stdout) {
  return String(stdout)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const row = JSON.parse(line);
      if (row === null || typeof row !== 'object') throw new Error('not an object');
      return row;
    });
}

function publishedPorts(publishers) {
  const ports = new Map();
  for (const p of Array.isArray(publishers) ? publishers : []) {
    const published = port(p?.PublishedPort);
    const target = port(p?.TargetPort);
    const protocol = p?.Protocol === 'udp' ? 'udp' : p?.Protocol === 'tcp' ? 'tcp' : null;
    if (published === null || target === null || protocol === null) continue;
    const loopback = LOOPBACK.has(p.URL);
    ports.set(`${published}/${target}/${protocol}/${loopback}`, {
      published,
      target,
      protocol,
      loopback,
    });
  }
  return [...ports.values()].sort((a, b) => a.published - b.published);
}

/** `docker compose ps --all --format json`: four fields by name; a row with a bad name is dropped. */
export function projectPs(stdout) {
  return jsonLines(stdout)
    .map((row) => ({
      name: name(row.Name),
      service: name(row.Service),
      networks: String(row.Networks ?? '')
        .split(',')
        .map((n) => name(n.trim()))
        .filter(Boolean)
        .sort(),
      ports: publishedPorts(row.Publishers),
    }))
    .filter((row) => row.name && row.service)
    .sort((a, b) => a.service.localeCompare(b.service) || a.name.localeCompare(b.name));
}

/** `docker stats --no-stream --format '{{json .}}'`: CPU and memory of the stack's containers. */
export function projectStats(stdout, names) {
  const stats = new Map();
  for (const row of jsonLines(stdout)) {
    if (!names.has(row.Name)) continue;
    const [used, limit] = String(row.MemUsage ?? '').split('/');
    stats.set(row.Name, {
      cpuPercent: parsePercent(row.CPUPerc),
      memUsedBytes: parseBytes(used),
      memLimitBytes: parseBytes(limit),
    });
  }
  return stats;
}

/** `docker network inspect --format NETWORK_TEMPLATE`: each stack container's IPv4 per network. */
export function projectNetworks(stdout, names) {
  const byContainer = new Map();
  for (const network of jsonLines(stdout)) {
    const networkName = name(network.name);
    const members =
      network.containers && typeof network.containers === 'object' ? network.containers : {};
    for (const member of Object.values(members)) {
      const address = String(member?.IPv4Address ?? '').split('/')[0];
      const octets = IPV4.exec(address);
      if (!networkName || !names.has(member?.Name) || !octets) continue;
      if (octets.slice(1).some((o) => Number(o) > 255)) continue;
      const list = byContainer.get(member.Name) ?? [];
      list.push({ network: networkName, address });
      byContainer.set(member.Name, list);
    }
  }
  for (const list of byContainer.values()) list.sort((a, b) => a.network.localeCompare(b.network));
  return byContainer;
}

/** `docker inspect --format INSPECT_TEMPLATE`: restarts and start time by name. */
export function projectInspect(stdout, names) {
  const byName = new Map();
  for (const row of jsonLines(stdout)) {
    const container = typeof row.name === 'string' ? row.name.replace(/^\//u, '') : '';
    if (!names.has(container)) continue;
    const started = typeof row.startedAt === 'string' ? row.startedAt : '';
    byName.set(container, {
      restarts: count(row.restarts),
      // Cut to milliseconds (Docker writes nanoseconds, which not every browser parses). Docker's
      // zero time (`0001-01-01T00:00:00Z`) passes as it is: the page reads it as "never started",
      // and `null` as "not read".
      startedAt: STARTED.test(started) ? started.replace(/(\.\d{3})\d*Z$/u, '$1Z') : null,
    });
  }
  return byName;
}

/** `docker system df --format '{{json .}}'`: each type's count, active, size, reclaimable. */
export function projectDockerDisk(stdout) {
  return jsonLines(stdout).map((row) => ({
    type: typeof row.Type === 'string' && /^[A-Za-z ]{1,30}$/u.test(row.Type) ? row.Type : null,
    total: digits(row.TotalCount),
    active: digits(row.Active),
    sizeBytes: parseBytes(row.Size),
    reclaimableBytes: parseBytes(row.Reclaimable),
  }));
}

/**
 * One Docker read; a timeout, a failure or output that does not parse is `null` (the part failed).
 * `partial`: `inspect` of several names exits 1 when one of them is gone (a deploy removed it
 * between `compose ps` and this read) and still prints the others; they are read, and the gone
 * one has no row (its figures `null`). Exit 1 with nothing printed is a failure.
 */
async function part(run, args, project, { partial = false } = {}) {
  try {
    const result = await run('docker', args, CONTAINER_DETAIL_STEP_TIMEOUT_MS);
    if (result.timedOut) return null;
    const some = partial && result.code === 1 && String(result.stdout).trim() !== '';
    if (result.code !== 0 && !some) return null;
    return project(result.stdout);
  } catch {
    return null;
  }
}

/** The container detail of the stack; a failed `compose ps` throws a fixed text. */
export async function readContainerDetail(run, composeFlags) {
  if (detailReadInFlight) {
    throw refusal(
      409,
      'Another container detail read is running. Try again when it ends.',
      'container_detail_busy',
    );
  }
  detailReadInFlight = true;
  try {
    return await readDetail(run, composeFlags);
  } finally {
    detailReadInFlight = false;
  }
}

/** The stack's containers (`compose ps`); a failure throws a fixed text, never stderr. */
async function readPs(run, composeFlags) {
  const ps = await run(
    'docker',
    ['compose', ...composeFlags, 'ps', '--all', '--format', 'json'],
    CONTAINER_DETAIL_PS_TIMEOUT_MS,
  );
  if (ps.timedOut) throw new Error('docker compose ps timed out.');
  if (ps.code !== 0) throw new Error('docker compose ps failed.');
  try {
    return projectPs(ps.stdout);
  } catch {
    throw new Error('docker compose ps answered a line that is not JSON.');
  }
}

/** The four Docker reads at once, each `null` when it failed. */
function readParts(run, rows) {
  const names = new Set(rows.map((row) => row.name));
  const networkNames = [...new Set(rows.flatMap((row) => row.networks))].sort();
  const none = async () => new Map();
  return Promise.all([
    part(run, ['stats', '--no-stream', '--format', '{{json .}}'], (out) =>
      projectStats(out, names),
    ),
    networkNames.length
      ? part(
          run,
          ['network', 'inspect', '--format', NETWORK_TEMPLATE, ...networkNames],
          (out) => projectNetworks(out, names),
          { partial: true },
        )
      : none(),
    names.size
      ? part(
          run,
          ['inspect', '--type', 'container', '--format', INSPECT_TEMPLATE, ...[...names].sort()],
          (out) => projectInspect(out, names),
          { partial: true },
        )
      : none(),
    part(run, ['system', 'df', '--format', '{{json .}}'], projectDockerDisk),
  ]);
}

async function readDetail(run, composeFlags) {
  const rows = await readPs(run, composeFlags);
  const [stats, networks, inspect, dockerDisk] = await readParts(run, rows);
  const read = (value) => (value === null ? 'failed' : 'ok');
  return {
    generatedAt: new Date().toISOString(),
    reads: {
      stats: read(stats),
      networks: read(networks),
      restarts: read(inspect),
      disk: read(dockerDisk),
    },
    containers: rows.map((row) => ({
      name: row.name,
      service: row.service,
      networks: networks?.get(row.name) ?? [],
      ports: row.ports,
      cpuPercent: stats?.get(row.name)?.cpuPercent ?? null,
      memUsedBytes: stats?.get(row.name)?.memUsedBytes ?? null,
      memLimitBytes: stats?.get(row.name)?.memLimitBytes ?? null,
      restarts: inspect?.get(row.name)?.restarts ?? null,
      startedAt: inspect?.get(row.name)?.startedAt ?? null,
    })),
    dockerDisk,
  };
}
