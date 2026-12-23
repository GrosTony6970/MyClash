/**
 * The ops runner runs `docker compose` (restore.sh, backup.sh, its container actions) through the
 * host's Docker socket. Compose resolves the compose file's relative bind sources in the runner's
 * filesystem and hands them to the host's daemon, which reads them as host paths. So the runner
 * must see the repo at the host's own path, or every container that mounts a repo file looks
 * changed from inside it.
 *
 * Incident 2026-11-20: the runner saw the repo at /srv/myclash while the VPS keeps it elsewhere. A
 * console restore's final `up -d` re-created db, traefik and the runner itself; re-creating the
 * runner killed the restore mid-way and left the site down.
 */

/** The one value the ops runner's mount, working dir and env take; lib/compose.sh exports it. */
export const ROOT_DIR_VALUE =
  '${MYCLASH_ROOT_DIR:?set by infra/scripts/lib/compose.sh - run compose through infra/scripts}';

const trimmedLines = (text) => text.split(/\r?\n/u).map((line) => line.trim());

/**
 * @param {string} service the ops-runner service block of the prod compose file
 * @returns {string[]}
 */
export function opsRunnerMountFindings(service) {
  const lines = trimmedLines(service);
  const findings = [
    `working_dir: ${ROOT_DIR_VALUE}`,
    `MYCLASH_ROOT_DIR: ${ROOT_DIR_VALUE}`,
    `- ../:${ROOT_DIR_VALUE}`,
  ]
    .filter((expected) => lines.filter((line) => line === expected).length !== 1)
    .map((expected) => `ops-runner must have the line \`${expected}\` once`);
  if (service.includes('/srv/myclash')) {
    findings.push('ops-runner must not name /srv/myclash: it sees the repo at the host path');
  }
  return findings.map(
    (what) =>
      `${what}. Compose run inside the runner hands bind paths to the host's Docker daemon, so the ` +
      'runner mounts the repo where the host keeps it (incident 2026-11-20).',
  );
}

/** The windows on the host, each read-only (ruling 1625): what the server page is read from. */
export const HOST_WINDOWS = [
  '/run',
  '/var/log/journal',
  '/var/lib/fail2ban',
  '/var/lib/apt',
  '/var/lib/dpkg',
  '/etc/apt',
];

/**
 * The runner sees exactly the folders of `HOST_WINDOWS` of its host, under `/host`, and can change
 * none of them. `/run` is written in the long form, without the mounts inside it. One window more is
 * a decision (ruling 1625), and one that can be written to is a way into the host.
 * @param {string} service the ops-runner service block of the prod compose file
 * @returns {string[]}
 */
export function hostWindowFindings(service) {
  const lines = trimmedLines(service);
  const at = lines.indexOf('source: /run');
  const run = at < 1 ? '' : lines.slice(at - 1, at + 4).join(' | ');
  const wanted =
    '- type: bind | source: /run | target: /host/run | read_only: true | bind: { recursive: disabled }';
  const findings = run === wanted ? [] : ['the window on /run must be: ' + wanted];
  for (const folder of HOST_WINDOWS.slice(1)) {
    const line = `- ${folder}:/host${folder}:ro`;
    if (lines.filter((one) => one === line).length !== 1)
      findings.push(`the window \`${line}\` must be there once`);
  }
  // The repo, the Docker socket, and the windows: one mount more is a finding wherever it points.
  const volumes =
    /^ {4}volumes:\n((?: {5,}.*\n|\n)*)/mu.exec(service.replaceAll('\r', ''))?.[1] ?? '';
  const mounts = volumes.match(/^ {6}- /gmu)?.length ?? 0;
  if (mounts !== HOST_WINDOWS.length + 2)
    findings.push(`${mounts} mounts, not ${HOST_WINDOWS.length + 2}`);
  return findings.map((what) => `ops-runner: ${what} (ruling 1625, HOST_WINDOWS).`);
}

/**
 * A restore only stopped containers: its restart starts them again and never re-creates one. A
 * re-created ops runner ends the restore that runs inside it, whatever made the settings differ.
 * @param {string} text restore.sh
 * @returns {string[]}
 */
export function restoreRestartFindings(text) {
  const code = trimmedLines(text).filter((line) => !line.startsWith('#'));
  if (!code.some((line) => /^RESTART=\(/u.test(line))) {
    return ['infra/scripts/restore.sh must set RESTART'];
  }
  // Every `up` the restore runs: its RESTART arrays, and any direct `"${COMPOSE[@]}" up`.
  return code
    .filter((line) => /^RESTART=\(/u.test(line) || /"\$\{COMPOSE\[@\]\}"\s+up\b/u.test(line))
    .filter((line) => !/\bup -d --no-recreate\b/u.test(line))
    .map(
      (line) =>
        `infra/scripts/restore.sh: \`${line}\` must use \`up -d --no-recreate\`: the restore runs ` +
        'inside the ops runner, and re-creating the runner ends the restore (incident 2026-11-20).',
    );
}

/**
 * MYCLASH_ROOT_DIR is never a line of .env: the scripts load .env after lib/compose.sh exported
 * the value (deploy.sh, status.sh), and an empty line there would empty it.
 * @param {string} text .env.example
 * @returns {string[]}
 */
export function envExampleRootDirFindings(text) {
  return trimmedLines(text).some((line) => /^(export\s+)?MYCLASH_ROOT_DIR=/u.test(line))
    ? [
        '.env.example must not hold MYCLASH_ROOT_DIR: lib/compose.sh exports it from the folder ' +
          'the script runs in, and a later load of .env would empty it.',
      ]
    : [];
}
