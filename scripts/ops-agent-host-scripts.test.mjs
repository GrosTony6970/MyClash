/**
 * infra/ops-agent/: the scripts the ops agent's account may run through sudo in a watched SSH
 * session. `myclash-restart-ops-runner` must never restart the runner while a job of it could be
 * running: a restore killed halfway leaves the database half restored.
 *
 * Each case runs the real script with `docker` and `flock` stubbed on the PATH. The stub answers
 * from the case's settings and writes each call to a file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const posix = (p) => p.replaceAll('\\', '/');
// Git Bash on Windows: System32's bash.exe is WSL, which cannot read a Windows PATH.
const BASH = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const skip = process.platform === 'win32' && !existsSync(BASH) ? 'needs Git Bash' : false;
/** A path as the script sees it: Git Bash spells `C:/x` as `/c/x`. */
const shellPath = (p) => posix(p).replace(/^([A-Za-z]):/u, (_m, d) => `/${d.toLowerCase()}`);

const RESTART = posix(join(REPO, 'infra/ops-agent/myclash-restart-ops-runner.sh'));
const HISTORY = posix(join(REPO, 'infra/ops-agent/myclash-backup-history.sh'));

const DOCKER_STUB = `#!/usr/bin/env bash
echo "docker $*" >> "$STUB_DIR/calls"
case "$1 $2" in
  "inspect -f")
    if [[ "$3" == *Health* ]]; then
      n=$(( $(cat "$STUB_DIR/health-count") + 1 )); echo "$n" > "$STUB_DIR/health-count"
      total=$(wc -l < "$STUB_DIR/health"); (( n > total )) && n=$total
      sed -n "\${n}p" "$STUB_DIR/health"
      exit 0
    fi
    [[ "$STUB_KNOWN" == 1 ]] || { echo "Error: No such object" >&2; exit 1; }
    echo "$STUB_RUNNING $STUB_ROOT"
    ;;
  exec\\ *)
    [[ "$STUB_PROBE" == FAIL ]] && { echo "Error response from daemon" >&2; exit 1; }
    echo "a stray line"
    echo "$STUB_PROBE"
    ;;
  restart\\ *) exit "$STUB_RESTART_RC" ;;
esac
`;
const FLOCK_STUB = `#!/usr/bin/env bash
echo "flock $*" >> "$STUB_DIR/calls"
[[ "$STUB_DEPLOY_HELD" == 1 ]] && exit 1
exit 0
`;

function run(
  script,
  {
    args = [],
    known = true,
    running = 'true',
    probe = 'free',
    deployLock = false,
    deployHeld = false,
    opsLock = false,
    health = ['healthy'],
    restartRc = 0,
    rootOverride,
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'ops-agent-host-'));
  const bin = join(dir, 'bin');
  const root = join(dir, 'repo');
  mkdirSync(bin);
  mkdirSync(join(root, 'backups'), { recursive: true });
  if (deployLock) writeFileSync(join(root, '.deploy.lock'), '');
  if (opsLock) writeFileSync(join(root, 'backups', '.ops.lock'), '{}\n');
  writeFileSync(join(bin, 'docker'), DOCKER_STUB);
  writeFileSync(join(bin, 'flock'), FLOCK_STUB);
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'flock'), 0o755);
  writeFileSync(join(dir, 'health'), `${health.join('\n')}\n`);
  writeFileSync(join(dir, 'health-count'), '0');
  const env = {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    STUB_DIR: posix(dir),
    STUB_KNOWN: known ? '1' : '0',
    STUB_RUNNING: running,
    STUB_ROOT: rootOverride ?? shellPath(root),
    STUB_PROBE: probe,
    STUB_DEPLOY_HELD: deployHeld ? '1' : '0',
    STUB_RESTART_RC: String(restartRc),
    MC_HEALTH_TRIES: '3',
    MC_HEALTH_POLL_S: '0',
  };
  const out = spawnSync(BASH, [script, ...args], { env, encoding: 'utf8' });
  const callsFile = join(dir, 'calls');
  const calls = existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n') : [];
  return { status: out.status, said: `${out.stdout}${out.stderr}`, calls, root: shellPath(root) };
}

// The kill is at once (`--time 0`): the runner ignores SIGTERM, and Docker's 10 s wait only kept it
// taking new jobs. A refusal is any `docker restart` missing, whatever its flags.
const RESTART_CALL = 'docker restart --time 0 myclash-ops-runner';
const restarted = (r) => r.calls.includes(RESTART_CALL);
const anyRestart = (r) => r.calls.some((c) => c.startsWith('docker restart'));

test('a free runner is restarted, and the script waits for its healthcheck', { skip }, () => {
  const r = run(RESTART, { deployLock: true, health: ['starting', 'healthy'] });
  assert.equal(r.status, 0, r.said);
  assert.match(r.said, /after running healthy/u);
  // The repo folder from the container's working dir, the probe by its repo path in the runner as
  // deploy.sh asks it, the deploy lock without waiting and after the probe, then the kill.
  assert.deepEqual(r.calls.slice(0, 4), [
    'docker inspect -f {{.State.Running}} {{.Config.WorkingDir}} myclash-ops-runner',
    'docker exec myclash-ops-runner node infra/ops-runner/ops-lock-probe.mjs',
    `flock -n ${r.root}/.deploy.lock true`,
    RESTART_CALL,
  ]);
});

test('a repo folder that is not an absolute path refuses', { skip }, () => {
  const r = run(RESTART, { rootOverride: 'srv/myclash' });
  assert.equal(r.status, 1, r.said);
  assert.ok(!anyRestart(r), r.calls.join('\n'));
  assert.match(r.said, /refused: could not read the runner's repo folder/u);
});

test('a job that holds the ops lock refuses the restart', { skip }, () => {
  const r = run(RESTART, { probe: 'held restore 2026-12-07T01:00:00Z' });
  assert.equal(r.status, 1, r.said);
  assert.ok(!anyRestart(r), r.calls.join('\n'));
  assert.match(r.said, /refused: the runner's restore job \(since 2026-12-07T01:00:00Z\)/u);
});

test('a running deploy refuses the restart', { skip }, () => {
  const r = run(RESTART, { deployLock: true, deployHeld: true });
  assert.equal(r.status, 1, r.said);
  assert.ok(!anyRestart(r));
  assert.match(r.said, /refused: a deploy is running/u);
});

test('a deploy lock file that nobody holds does not refuse', { skip }, () => {
  const r = run(RESTART, { deployLock: true });
  assert.equal(r.status, 0, r.said);
  assert.ok(restarted(r));
});

test('a runner that does not answer, with the ops lock file there, refuses', { skip }, () => {
  const r = run(RESTART, { probe: 'unknown unreachable', opsLock: true });
  assert.equal(r.status, 1, r.said);
  assert.ok(!anyRestart(r));
  assert.match(r.said, /refused: the runner does not answer \(unknown unreachable\)/u);
});

test('a runner whose exec fails, with the ops lock file there, refuses', { skip }, () => {
  const r = run(RESTART, { probe: 'FAIL', opsLock: true });
  assert.equal(r.status, 1, r.said);
  assert.ok(!anyRestart(r));
  assert.match(r.said, /unknown exec-exit-1/u);
});

test('a runner that does not answer, with no ops lock file, is restarted', { skip }, () => {
  const r = run(RESTART, { probe: 'unknown unreachable' });
  assert.equal(r.status, 0, r.said);
  assert.ok(restarted(r));
});

test('a stopped runner is not asked, and is restarted', { skip }, () => {
  const r = run(RESTART, { running: 'false', opsLock: true });
  assert.equal(r.status, 0, r.said);
  assert.ok(!r.calls.some((c) => c.startsWith('docker exec')), r.calls.join('\n'));
  assert.ok(restarted(r));
});

test('a container Docker does not know refuses', { skip }, () => {
  const r = run(RESTART, { known: false });
  assert.equal(r.status, 1, r.said);
  assert.ok(!anyRestart(r));
});

test('an unhealthy runner after the restart exits 1 and says so', { skip }, () => {
  const r = run(RESTART, { health: ['starting', 'unhealthy'] });
  assert.equal(r.status, 1, r.said);
  assert.match(r.said, /after running unhealthy/u);
});

test('no healthcheck verdict within the tries exits 1 and says so', { skip }, () => {
  const r = run(RESTART, { health: ['starting'] });
  assert.equal(r.status, 1, r.said);
  assert.match(r.said, /after running starting \(no healthcheck verdict yet\)/u);
});

test('a failed docker restart exits 1 and says so', { skip }, () => {
  const r = run(RESTART, { restartRc: 1 });
  assert.equal(r.status, 1, r.said);
  assert.match(r.said, /after restart-failed/u);
});

test('the restart script takes no argument', { skip }, () => {
  const r = run(RESTART, { args: ['--force'] });
  assert.equal(r.status, 2, r.said);
  assert.deepEqual(r.calls, []);
});

test(
  'the history script runs the printer inside the runner, and takes no argument',
  { skip },
  () => {
    const r = run(HISTORY);
    assert.equal(r.status, 0, r.said);
    assert.deepEqual(r.calls, [
      'docker exec myclash-ops-runner node infra/ops-runner/backup-history-print.mjs',
    ]);
    assert.equal(run(HISTORY, { args: ['x'] }).status, 2);
  },
);
