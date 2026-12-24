/**
 * How hard the server worked in the last minute (ops dashboard spec, slice 8): the processor, the
 * memory, and each container's use of the processors it may use. Every share is the average between
 * two readings of a counter that only grows, so a spike of one second is not a load.
 *
 * The containers come from Docker's socket: the list and the counters hold no secret. The limit comes
 * from `docker inspect`, with a fixed template that names it alone (ruling 1026).
 */
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { cpus } from 'node:os';
import { LOG_EXCLUDED, LOG_SERVICES } from './container-logs.mjs';
import { cpuPercent, parseCpu, parseMemory } from './host-machine.mjs';

/** The only template `docker inspect` runs with here. A test pins it word for word. */
export const LIMIT_TEMPLATE = '{"id":{{json .Id}},"nanoCpus":{{json .HostConfig.NanoCpus}}}';
const TIMEOUT_MS = 5_000;
const ID = /^[0-9a-f]{64}$/u;
const SERVICES = new Set([...LOG_SERVICES, ...LOG_EXCLUDED]);

/** One `GET` on Docker's socket, as JSON. */
export function dockerGet(path) {
  return new Promise((resolve, reject) => {
    const call = request(
      { socketPath: '/var/run/docker.sock', path, timeout: TIMEOUT_MS },
      (answer) => {
        let text = '';
        answer.setEncoding('utf8');
        answer.on('data', (chunk) => (text += chunk));
        answer.on('error', reject);
        answer.on('end', () => {
          if (answer.statusCode !== 200) return reject(new Error('docker did not answer'));
          try {
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    call.on('timeout', () => call.destroy(new Error('docker timed out')));
    call.on('error', reject);
    call.end();
  });
}

/** Our running containers: `[{ id, service }]`. Another stack on the same server is left out. */
function ours(list) {
  return list.flatMap(({ Id, Names }) => {
    const service = /^\/myclash-([a-z-]+)$/u.exec(Names?.[0] ?? '')?.[1];
    return ID.test(Id ?? '') && SERVICES.has(service) ? [{ id: Id, service }] : [];
  });
}

/** `{ at, used }` in nanoseconds, or null when the answer holds no figure. */
function usageOf(stats) {
  const at = Date.parse(stats?.read) * 1e6;
  const used = stats?.cpu_stats?.cpu_usage?.total_usage;
  return Number.isFinite(at) && Number.isFinite(used) ? { at, used } : null;
}

/** The share of its own processors a container used between two readings, or null. */
function shareOf(before, after, processors) {
  if (!before || !after || !processors || after.at <= before.at || after.used < before.used)
    return null;
  const share = (after.used - before.used) / ((after.at - before.at) * processors);
  return Math.min(100, Math.round(share * 100));
}

/** The processors each container may use, asked once per container. */
function limitsOf(run, processorCount) {
  const known = new Map();
  return async (ids) => {
    for (const id of known.keys()) if (!ids.includes(id)) known.delete(id);
    const unknown = ids.filter((id) => !known.has(id));
    if (unknown.length === 0) return known;
    const args = ['inspect', '--type', 'container', '--format', LIMIT_TEMPLATE, ...unknown];
    const { stdout } = await run('docker', args, TIMEOUT_MS);
    for (const line of String(stdout).split('\n').filter(Boolean)) {
      const { id, nanoCpus } = JSON.parse(line);
      // 0: no limit of its own, so the server's processors are.
      known.set(id, nanoCpus > 0 ? nanoCpus / 1e9 : processorCount);
    }
    return known;
  };
}

/**
 * A reader to call once a minute: `{ cpu, memory, containers }`, each null when it was not read. The
 * first call has nothing to compare with, so its processor and containers are null.
 */
export function createLoadReader({
  run,
  read = readFile,
  docker = dockerGet,
  processorCount = cpus().length,
}) {
  let host = null;
  let usage = new Map();
  const limits = limitsOf(run, processorCount);
  const text = (file) => read(file, 'utf8').catch(() => '');

  async function containersNow() {
    const rows = ours(await docker('/containers/json'));
    const [stats, processors] = await Promise.all([
      Promise.all(
        rows.map(({ id }) =>
          docker(`/containers/${id}/stats?stream=false&one-shot=true`).catch(() => null),
        ),
      ),
      limits(rows.map(({ id }) => id)),
    ]);
    const before = usage;
    usage = new Map(rows.map(({ id }, i) => [id, usageOf(stats[i])]));
    if (before.size === 0) return null;
    return rows.flatMap(({ id, service }) => {
      const percent = shareOf(before.get(id), usage.get(id), processors.get(id));
      return percent === null ? [] : [{ service, percent, processors: processors.get(id) }];
    });
  }

  return async () => {
    const [stat, meminfo, containers] = await Promise.all([
      text('/proc/stat'),
      text('/proc/meminfo'),
      containersNow().catch(() => null),
    ]);
    const before = host;
    host = parseCpu(stat);
    const memory = parseMemory(meminfo);
    return {
      cpu: cpuPercent(before, host),
      memory: memory && Math.round((1 - memory.availableBytes / memory.totalBytes) * 100),
      containers,
    };
  };
}
