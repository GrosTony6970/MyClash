/** The load of a minute (ops dashboard slice 8): averages between two readings, never a spike. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LIMIT_TEMPLATE, createLoadReader } from './traffic-load.mjs';

const PUBLIC = 'a'.repeat(64);
const API = 'b'.repeat(64);
const STRANGER = 'c'.repeat(64);
const START = Date.parse('2026-12-19T09:00:00.000Z');

/** A server whose counters the test moves: ticks of `/proc/stat`, seconds of each container. */
function server() {
  const state = {
    busy: 100,
    idle: 900,
    available: 6_000,
    at: START,
    seconds: { [PUBLIC]: 10, [API]: 50, [STRANGER]: 5 },
    names: { [PUBLIC]: 'myclash-web-public', [API]: 'myclash-api', [STRANGER]: 'dockhand' },
    nano: { [PUBLIC]: 1e9, [API]: 0 },
    down: false,
  };
  const inspected = [];
  const files = {
    '/proc/stat': () => `cpu  ${state.busy} 0 0 ${state.idle} 0 0 0 0 0 0\ncpu0 1 1 1 1\n`,
    '/proc/meminfo': () => `MemTotal: 8000 kB\nMemAvailable: ${state.available} kB\n`,
  };
  const reader = createLoadReader({
    processorCount: 4,
    read: async (file) => files[file](),
    run: async (command, args) => {
      inspected.push([command, ...args]);
      const ids = args.slice(5);
      const lines = ids.map((id) => JSON.stringify({ id, nanoCpus: state.nano[id] }));
      return { code: 0, stdout: `${lines.join('\n')}\n` };
    },
    docker: async (path) => {
      if (state.down) throw new Error('marker-docker');
      if (path === '/containers/json')
        return Object.entries(state.names).map(([Id, name]) => ({ Id, Names: [`/${name}`] }));
      const id = /^\/containers\/([0-9a-f]{64})\/stats\?stream=false&one-shot=true$/u.exec(path)[1];
      return {
        read: new Date(state.at).toISOString(),
        cpu_stats: { cpu_usage: { total_usage: state.seconds[id] * 1e9 } },
      };
    },
  });
  const pass = (busy, idle, seconds) => {
    state.busy += busy;
    state.idle += idle;
    state.at += 60_000;
    for (const [id, more] of Object.entries(seconds)) state.seconds[id] += more;
  };
  return { state, reader, inspected, pass };
}

describe('the load of a minute', () => {
  it('has no processor the first time, then the average of the minute', async () => {
    const { reader, pass } = server();
    assert.deepEqual(await reader(), { cpu: null, memory: 25, containers: null });
    pass(90, 10, { [PUBLIC]: 57, [API]: 60 });
    assert.deepEqual(await reader(), {
      cpu: 90,
      memory: 25,
      // 57 s of the 60 its 1 processor has; 60 s of the 240 the server's 4 have.
      containers: [
        { service: 'web-public', percent: 95, processors: 1 },
        { service: 'api', percent: 25, processors: 4 },
      ],
    });
  });

  it('asks each container’s limit once, with the pinned template, and never a stranger’s', async () => {
    const { reader, inspected, pass, state } = server();
    await reader();
    pass(1, 1, {});
    await reader();
    const args = ['docker', 'inspect', '--type', 'container', '--format', LIMIT_TEMPLATE];
    assert.deepEqual(inspected, [[...args, PUBLIC, API]]);
    assert.equal(LIMIT_TEMPLATE, '{"id":{{json .Id}},"nanoCpus":{{json .HostConfig.NanoCpus}}}');
    // A deploy makes a new container: only that one is asked.
    const fresh = 'd'.repeat(64);
    delete state.names[PUBLIC];
    state.names[fresh] = 'myclash-web-public';
    state.seconds[fresh] = 1;
    state.nano[fresh] = 2e9;
    pass(1, 1, {});
    await reader();
    assert.deepEqual(inspected.slice(1), [[...args, fresh]]);
  });

  it('leaves out, for that minute, a container that restarted', async () => {
    const { reader, state, pass } = server();
    await reader();
    pass(1, 1, { [API]: 6 });
    state.seconds[PUBLIC] = 2;
    assert.deepEqual(
      (await reader()).containers.map((one) => one.service),
      ['api'],
    );
  });

  it('keeps the processor and the memory when Docker is silent', async () => {
    const { reader, state, pass } = server();
    await reader();
    state.down = true;
    state.available = 400;
    pass(50, 50, {});
    assert.deepEqual(await reader(), { cpu: 50, memory: 95, containers: null });
  });
});
