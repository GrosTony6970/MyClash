/**
 * The host's waiting updates (ops dashboard spec, slice 9), by this container's `apt` over the
 * host's folders, read-only. `apt list` names every package that has a newer version, a new kernel
 * and a held package included; a simulated upgrade leaves those out, and fails as soon as one
 * package is in a bad state (tried on Debian 13, 2026-12-23).
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { HOST_ROOT } from './host-machine.mjs';

export const UPDATES_TIMEOUT_MS = 10_000;
const MAX_CHARS = 1_000_000;
/** The packages of Docker's own source (`vps-bootstrap.sh` installs five of them). */
const DOCKER = /^(docker-|containerd\.io$)/u;
const LINE = /^([a-z0-9][a-z0-9+.-]*)\/(\S+) (\S+) [a-z0-9]+ \[upgradable from: [^\]\s]+\]$/u;

/**
 * `apt/stable,stable-security 3.0.4 amd64 [upgradable from: 3.0.3]` → `{ name, to, kind }`. Throws
 * on a line of another shape: a list that is not understood is not "no update".
 */
export function parseUpgradable(stdout) {
  return String(stdout)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('Listing...'))
    .map((line) => {
      const match = LINE.exec(line);
      if (!match) throw new Error('an update line of another shape');
      const [, name, suites, to] = match;
      const security = suites.split(',').some((suite) => suite.endsWith('-security'));
      return { name, to, kind: security ? 'security' : DOCKER.test(name) ? 'docker' : 'other' };
    });
}

/** apt with the host's state, its lists, its sources, and a cache of our own; no shell. */
export function aptArgs(root = HOST_ROOT) {
  const at = (...parts) => path.posix.join(root, ...parts);
  return [
    'list',
    '--upgradable',
    ...['-o', 'Debug::NoLocking=1'],
    ...['-o', `Dir::State=${at('var/lib/apt')}`],
    ...['-o', `Dir::State::status=${at('var/lib/dpkg/status')}`],
    ...['-o', `Dir::Etc=${at('etc/apt')}`],
    ...['-o', 'Dir::Cache=/tmp/host-apt-cache'],
  ];
}

const timeOf = (file) =>
  stat(file).then(
    (found) => found.mtime.toISOString(),
    () => null,
  );

/** With nothing behind a window apt answers an empty list and no error. */
async function windowsShowApt(root) {
  const at = (...parts) => path.posix.join(root, ...parts);
  const [lists, status, sources] = await Promise.all([
    readdir(at('var/lib/apt/lists')),
    stat(at('var/lib/dpkg/status')),
    readdir(at('etc/apt')),
  ]);
  return (
    lists.some((name) => /_(In)?Release$/u.test(name)) && status.size > 0 && sources.length > 0
  );
}

/**
 * `{ read: 'ok', packages, refreshedAt, installerRanAt }`, or `{ read: 'failed' }`. The two times are
 * apt's own stamps: a list's date is the mirror's, weeks old on a healthy server. Null: never run.
 */
export async function readUpdates({ run, root = HOST_ROOT }) {
  try {
    if (!(await windowsShowApt(root))) return { read: 'failed' };
    const result = await run('apt', aptArgs(root), UPDATES_TIMEOUT_MS, {
      maxChars: MAX_CHARS,
      env: { ...process.env, LC_ALL: 'C' },
    });
    if (result.code !== 0 || result.timedOut || result.capped) return { read: 'failed' };
    if (/^E:/mu.test(result.stderr)) return { read: 'failed' };
    const stamp = (name) => timeOf(path.posix.join(root, 'var/lib/apt/periodic', name));
    const [refreshedAt, installerRanAt] = await Promise.all([
      stamp('update-stamp'),
      stamp('unattended-upgrades-stamp'),
    ]);
    return { read: 'ok', packages: parseUpgradable(result.stdout), refreshedAt, installerRanAt };
  } catch {
    return { read: 'failed' };
  }
}
