/**
 * The server under the containers (ops dashboard slice 9): the machine's figures, the restart flag,
 * the waiting updates, and since when each waits. The apt lines are Debian 13's own, 2026-12-23.
 */
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  cpuPercent,
  parseCpu,
  parseLoad,
  parseMemory,
  readMachine,
  readRestartFlag,
} from './host-machine.mjs';
import { recentStrangers, serverLogins, serverState } from './host-server.mjs';
import { seenPath, updateSeen } from './host-seen.mjs';
import { UPDATES_TIMEOUT_MS, aptArgs, parseUpgradable, readUpdates } from './host-updates.mjs';
import { streamLines } from './spawn-capture.mjs';

const NOW = new Date('2026-12-23T05:05:00.000Z');
const DAY = 86_400_000;
const daysAgo = (days) => new Date(NOW.getTime() - days * DAY).toISOString();
const temp = () => mkdtempSync(path.join(tmpdir(), 'server-'));

const APT = `Listing...
apt/stable,stable-security 3.0.4 amd64 [upgradable from: 3.0.3]
bash/stable 5.2.37-2+b10 amd64 [upgradable from: 5.2.36-1]
docker-ce-cli/trixie 5:29.10.2-1~debian.13~trixie amd64 [upgradable from: 5:29.9.2-1~debian.13~trixie]
containerd.io/trixie 2.4.1-1 amd64 [upgradable from: 2.4.0-1]
linux-image-cloud-amd64/stable-security 6.12.122-1 amd64 [upgradable from: 6.12.121-1]
tzdata/stable,stable-updates 2026f-0+deb13u1 all [upgradable from: 2026e-0+deb13u1]
`;

/** A host's folders as the windows show them. */
function hostRoot({ flag, stamps = {} } = {}) {
  const root = temp();
  const file = (name, text, at) => {
    const full = path.join(root, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
    if (at) utimesSync(full, new Date(at), new Date(at));
  };
  file('run/utmp', 'x');
  if (flag) file('run/reboot-required', '', flag);
  file('var/lib/apt/lists/deb.debian.org_dists_trixie_InRelease', 'x', daysAgo(32));
  file('var/lib/dpkg/status', 'Package: apt\n');
  file('etc/apt/sources.list', 'deb x');
  for (const [name, at] of Object.entries(stamps)) file(`var/lib/apt/periodic/${name}`, '', at);
  return root;
}
const answering =
  (stdout, more = {}) =>
  async () => ({ code: 0, stdout, stderr: '', timedOut: false, capped: false, ...more });

describe('the machine', () => {
  const files = {
    '/proc/loadavg': '0.52 0.40 0.31 2/301 4242\n',
    '/proc/meminfo': 'MemTotal:        8000000 kB\nMemFree: 100 kB\nMemAvailable:    2000000 kB\n',
    '/proc/uptime': '604800.51 2000.00\n',
    '/proc/cpuinfo': 'processor\t: 0\nmodel\t: x\nprocessor\t: 1\n',
  };
  const stats = [
    'cpu  100 0 50 800 50 0 0 0 9 9\ncpu0 1 1 1 1 1\n',
    'cpu  130 0 60 850 60 0 0 0 39 9\n',
  ];
  const reader = (extra = {}) => {
    const left = [...stats];
    const all = { ...files, ...extra };
    return async (file) => {
      if (file === '/proc/stat' && !('/proc/stat' in extra)) return left.shift();
      if (!(file in all)) throw new Error('ENOENT');
      return all[file];
    };
  };

  it('reads what is in use: a disk wait is not work, the disk cache is not used memory', async () => {
    const waits = [];
    const machine = await readMachine({
      read: reader(),
      sleep: async (ms) => waits.push(ms),
      now: () => NOW,
    });
    assert.deepEqual(machine, {
      load: [0.52, 0.4, 0.31],
      cpuPercent: 40,
      cpuCount: 2,
      memory: { totalBytes: 8_192_000_000, availableBytes: 2_048_000_000 },
      bootedAt: new Date(NOW.getTime() - 604_800_510).toISOString(),
    });
    assert.deepEqual(waits, [1000]);
  });

  it('a figure that cannot be read is null, and the others stay', async () => {
    const machine = await readMachine({
      read: reader({ '/proc/stat': 'nothing', '/proc/uptime': '', '/proc/loadavg': 'a b c' }),
      sleep: async () => {},
      now: () => NOW,
    });
    assert.deepEqual([machine.cpuPercent, machine.bootedAt, machine.load], [null, null, null]);
    assert.equal(machine.cpuCount, 2);
    assert.equal(parseMemory('MemTotal: 5 kB'), null);
    assert.equal(parseLoad(''), null);
    assert.equal(parseCpu('cpu 1 2'), null);
    assert.equal(cpuPercent({ busy: 1, total: 5 }, { busy: 1, total: 5 }), null);
  });
});

describe('the restart flag', () => {
  it('is there with its date, or is not', async () => {
    assert.deepEqual(await readRestartFlag({ root: hostRoot({ flag: daysAgo(9) }) }), {
      read: 'ok',
      needed: true,
      since: daysAgo(9),
    });
    assert.deepEqual(await readRestartFlag({ root: hostRoot() }), {
      read: 'ok',
      needed: false,
      since: null,
    });
  });

  it('an empty window or none is not "no restart"', async () => {
    const empty = temp();
    mkdirSync(path.join(empty, 'run'));
    assert.deepEqual(await readRestartFlag({ root: empty }), { read: 'failed' });
    assert.deepEqual(await readRestartFlag({ root: temp() }), { read: 'failed' });
  });
});

describe('the waiting updates', () => {
  it('sorts them: security, Docker’s, and the others', () => {
    assert.deepEqual(
      parseUpgradable(APT).map((one) => [one.name, one.kind]),
      [
        ['apt', 'security'],
        ['bash', 'other'],
        ['docker-ce-cli', 'docker'],
        ['containerd.io', 'docker'],
        ['linux-image-cloud-amd64', 'security'],
        ['tzdata', 'other'],
      ],
    );
    assert.deepEqual(parseUpgradable('Listing...\n\n'), []);
  });

  it('asks apt about the host’s folders, in English, and gives apt’s own stamps', async () => {
    const root = hostRoot({
      stamps: { 'update-stamp': daysAgo(4), 'unattended-upgrades-stamp': daysAgo(1) },
    });
    const calls = [];
    const answer = await readUpdates({
      root,
      run: async (...args) => (calls.push(args), answering(APT)()),
    });
    // The list on the disk is 32 days old: that is the mirror's date, and says nothing.
    assert.deepEqual(
      [answer.read, answer.packages.length, answer.refreshedAt, answer.installerRanAt],
      ['ok', 6, daysAgo(4), daysAgo(1)],
    );
    const [command, args, timeoutMs, options] = calls[0];
    assert.deepEqual([command, args, timeoutMs], ['apt', aptArgs(root), UPDATES_TIMEOUT_MS]);
    assert.equal(options.env.LC_ALL, 'C');
    for (const part of ['var/lib/apt', 'var/lib/dpkg/status', 'etc/apt'])
      assert.equal(
        args.some((arg) => arg.endsWith(`=${path.posix.join(root, part)}`)),
        true,
        part,
      );
  });

  it('a stamp that is missing is null, not today', async () => {
    const answer = await readUpdates({ root: hostRoot(), run: answering('Listing...\n') });
    assert.deepEqual(answer, {
      read: 'ok',
      packages: [],
      refreshedAt: null,
      installerRanAt: null,
    });
  });

  it('what was not read is never "no update"', async () => {
    const empty = (name) => {
      const root = hostRoot();
      rmSync(path.join(root, name), { recursive: true });
      if (!path.extname(name)) mkdirSync(path.join(root, name), { recursive: true });
      return root;
    };
    const cases = {
      'no lists': [empty('var/lib/apt/lists'), answering('Listing...\n')],
      'no sources': [empty('etc/apt'), answering('Listing...\n')],
      'no window': [temp(), answering('Listing...\n')],
      'exit code': [hostRoot(), answering(APT, { code: 100 })],
      timeout: [hostRoot(), answering(APT, { timedOut: true })],
      cut: [hostRoot(), answering(APT, { capped: true })],
      'an error with exit 0': [hostRoot(), answering(APT, { stderr: 'E: broken\n' })],
      'a line of another shape': [hostRoot(), answering('Listing...\nsomething new\n')],
      'no apt': [hostRoot(), () => Promise.reject(new Error('ENOENT'))],
    };
    for (const [name, [root, run]] of Object.entries(cases))
      assert.deepEqual(await readUpdates({ root, run }), { read: 'failed' }, name);
  });
});

describe('since when it waits', () => {
  const state = (rootDir, root, stdout, now = NOW) =>
    serverState({
      rootDir,
      root,
      run: answering(stdout),
      now,
      machine: async () => ({ bootedAt }),
    });
  const bootedAt = daysAgo(20);

  it('keeps the first day of each package by its name, and forgets what is gone', async () => {
    const rootDir = temp();
    const root = hostRoot();
    const day = (n) => new Date(NOW.getTime() + n * DAY);
    const first = await state(rootDir, root, APT);
    assert.equal(first.updates.packages[1].since, NOW.toISOString());
    assert.deepEqual([first.machine, first.generatedAt], [{ bootedAt }, NOW.toISOString()]);
    // A newer bash, no Docker any more.
    const newer = 'Listing...\nbash/stable 5.2.38-1 amd64 [upgradable from: 5.2.36-1]\n';
    const later = await state(rootDir, root, newer, day(8));
    assert.deepEqual(later.updates.packages, [
      { name: 'bash', kind: 'other', since: NOW.toISOString() },
    ]);
    const back = await state(rootDir, root, APT, day(9));
    assert.equal(back.updates.packages[2].since, day(9).toISOString());
  });

  it('the restart: the older of the flag’s date and the day it was first seen', async () => {
    const rootDir = temp();
    const first = await state(rootDir, hostRoot({ flag: daysAgo(3) }), APT);
    assert.deepEqual(first.restart, { read: 'ok', needed: true, since: daysAgo(3) });
    // A second kernel touches the flag again: the wait goes on.
    const again = await state(rootDir, hostRoot({ flag: NOW.toISOString() }), APT);
    assert.equal(again.restart.since, daysAgo(3));
    const done = await state(rootDir, hostRoot(), APT);
    assert.deepEqual(done.restart, { read: 'ok', needed: false, since: null });
    const next = await state(rootDir, hostRoot({ flag: NOW.toISOString() }), APT);
    assert.equal(next.restart.since, NOW.toISOString());
  });

  it('a restart that was done and asked for again between two reads is a new wait', async () => {
    const rootDir = temp();
    await state(rootDir, hostRoot({ flag: daysAgo(9) }), APT);
    const root = hostRoot({ flag: daysAgo(0) });
    const run = answering(APT);
    const machine = async () => ({ bootedAt: daysAgo(1) });
    const again = await serverState({ rootDir, root, run, now: NOW, machine });
    assert.equal(again.restart.since, NOW.toISOString());
  });

  it('watches the processor before apt starts', async () => {
    const order = [];
    await serverState({
      rootDir: temp(),
      root: hostRoot(),
      now: NOW,
      machine: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push('machine');
        return { bootedAt };
      },
      run: async () => (order.push('apt'), answering(APT)()),
    });
    assert.deepEqual(order, ['machine', 'apt']);
  });

  it('a read that failed forgets nothing', async () => {
    const rootDir = temp();
    await state(rootDir, hostRoot({ flag: daysAgo(3) }), APT);
    const failed = await state(rootDir, temp(), APT);
    assert.deepEqual([failed.restart, failed.updates], [{ read: 'failed' }, { read: 'failed' }]);
    const again = await state(
      rootDir,
      hostRoot({ flag: NOW.toISOString() }),
      APT,
      new Date(NOW.getTime() + DAY),
    );
    assert.deepEqual(
      [again.restart.since, again.updates.packages[0].since],
      [daysAgo(3), NOW.toISOString()],
    );
  });

  it('two reads at once lose no day; a cut file starts again; a full disk still answers', async () => {
    const rootDir = temp();
    const see = (packages, now = NOW) => updateSeen(rootDir, { restart: null, packages }, now);
    await Promise.all([see(['a']), see(['a', 'b']), see(['a', 'b'])]);
    const saved = JSON.parse(readFileSync(seenPath(rootDir), 'utf8'));
    assert.deepEqual(Object.keys(saved.packages), ['a', 'b']);
    assert.deepEqual(readdirSync(path.dirname(seenPath(rootDir))), ['server-seen.json']);

    // The second starts from what the first saved, not from what it found.
    const twice = temp();
    const at = (now) => updateSeen(twice, { restart: null, packages: ['a'] }, now);
    const [, second] = await Promise.all([at(NOW), at(new Date(NOW.getTime() + DAY))]);
    assert.equal(second.packages.get('a'), NOW.toISOString());

    writeFileSync(seenPath(rootDir), '{"packages":');
    const later = new Date(NOW.getTime() + DAY);
    assert.equal((await see(['a'], later)).packages.get('a'), later.toISOString());

    const blocked = temp();
    writeFileSync(path.join(blocked, 'data'), 'a file where the folder goes');
    const answer = await updateSeen(blocked, { restart: null, packages: ['a'] }, NOW);
    assert.equal(answer.packages.get('a'), NOW.toISOString());
  });
});

describe('the routes', () => {
  const source = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

  it('are asked by the names the runner answers to', () => {
    const server = source('infra/ops-runner/server.mjs');
    const door = 'apps/api/src/modules/ops-agent/agent-server.service.ts';
    for (const [route, caller] of [
      ['/server-state', door],
      ['/server-logins', door],
      ['/server-logins/recent', 'apps/api/src/workers/workers.module.ts'],
    ]) {
      assert.ok(server.includes(`url.pathname === '${route}'`), route);
      assert.ok(source(caller).includes(`'${route}'`), `${caller}: ${route}`);
    }
  });

  it('take the operator’s list from HOST_KNOWN_LOGINS', async () => {
    const before = process.env.HOST_KNOWN_LOGINS;
    process.env.HOST_KNOWN_LOGINS = 'a line that cannot be read';
    try {
      const stream = async () => ({ code: 1, stderr: '', timedOut: false, stopped: false });
      const options = { root: hostRoot(), now: NOW, stream };
      const week = await serverLogins(options);
      assert.deepEqual([week.listSet, week.listUnreadable], [true, 1]);
      assert.equal((await recentStrangers(options)).listSet, true);
    } finally {
      if (before === undefined) delete process.env.HOST_KNOWN_LOGINS;
      else process.env.HOST_KNOWN_LOGINS = before;
    }
  });
});

describe('streamLines', () => {
  const node = (code, onLine, ms = 10_000) =>
    streamLines(process.execPath, ['-e', code], ms, onLine);

  it('hands over every line, the last one too, with the end of the command', async () => {
    const lines = [];
    const end = await node('process.stdout.write("a\\nb\\nc"); process.exitCode = 1', (line) => {
      lines.push(line);
    });
    assert.deepEqual(
      [lines, end],
      [['a', 'b', 'c'], { code: 1, stderr: '', timedOut: false, stopped: false }],
    );
  });

  it('stops when it is told, on a command that never ends', async () => {
    const lines = [];
    const end = await node('setInterval(() => console.log("x"), 5)', (line) => {
      lines.push(line);
      return false;
    });
    assert.deepEqual([lines, end.stopped, end.timedOut], [['x'], true, false]);
  });

  it('gives up at its time, and rejects for a command that is not there or a line it cannot take', async () => {
    assert.equal((await node('setInterval(() => {}, 5)', () => {}, 200)).timedOut, true);
    await assert.rejects(streamLines('no-such-command-here', [], 1_000, () => {}));
    await assert.rejects(
      node('console.log("x")', () => {
        throw new Error('bad line');
      }),
      /bad line/u,
    );
  });
});
