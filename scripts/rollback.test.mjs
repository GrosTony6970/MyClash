import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as rollbackModule from './rollback.ts';

/**
 * `infra/scripts/rollback.sh` restores Postgres from a backup and runs
 * `git reset --hard`. It asks before doing either, and that prompt only works
 * over an SSH session with a TTY.
 *
 * Without one the prompt reads EOF, and the failure mode is not "it stops" —
 * it is "an unattended process decides for you, during an incident". So the
 * wrapper refuses up front, and this pins that refusal.
 *
 * Importing this module at all is only safe because rollback.ts guards its
 * `main()` call on being invoked directly.
 */

// The repo has no `"type": "module"`, so tsx transpiles .ts to CJS and named
// exports arrive under `default`. Same shape-tolerant read as deploy.test.mjs.
const { requireTty, stopUnlessRolledBack, ROLLBACK_ABORTED } =
  rollbackModule.default ?? rollbackModule;

/** Runs `fn` with stdin/stdout TTY flags forced, capturing any process.exit. */
function withTty({ stdin, stdout }, fn) {
  const origExit = process.exit;
  const origIn = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  const origOut = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  const origErr = console.error;

  let exitCode = null;
  process.exit = (code) => {
    exitCode = code;
    throw new Error('__exit__');
  };
  Object.defineProperty(process.stdin, 'isTTY', { value: stdin, configurable: true });
  Object.defineProperty(process.stdout, 'isTTY', { value: stdout, configurable: true });
  console.error = () => {};

  try {
    fn();
  } catch (e) {
    if (e.message !== '__exit__') throw e;
  } finally {
    process.exit = origExit;
    console.error = origErr;
    if (origIn) Object.defineProperty(process.stdin, 'isTTY', origIn);
    else delete process.stdin.isTTY;
    if (origOut) Object.defineProperty(process.stdout, 'isTTY', origOut);
    else delete process.stdout.isTTY;
  }
  return exitCode;
}

test('rollback refuses to run without an interactive terminal', () => {
  assert.equal(withTty({ stdin: false, stdout: false }, requireTty), 1);
  assert.equal(withTty({ stdin: true, stdout: false }, requireTty), 1);
  assert.equal(withTty({ stdin: false, stdout: true }, requireTty), 1);
});

test('rollback proceeds when both streams are a TTY', () => {
  assert.equal(withTty({ stdin: true, stdout: true }, requireTty), null);
});

test('only a rollback that ran goes on to "restored and verified"', () => {
  const tty = { stdin: true, stdout: true };
  assert.equal(
    withTty(tty, () => stopUnlessRolledBack(0)),
    null,
  );
  assert.equal(
    withTty(tty, () => stopUnlessRolledBack(ROLLBACK_ABORTED)),
    ROLLBACK_ABORTED,
  );
  assert.equal(
    withTty(tty, () => stopUnlessRolledBack(255)),
    255,
  );
});

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Git Bash on Windows: System32's bash.exe is WSL, which cannot read a Windows PATH.
const BASH = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const skip = process.platform === 'win32' && !existsSync(BASH) ? 'needs Git Bash' : false;

/** The real rollback.sh in a copy of its folder, with commands that only write their arguments down. */
function rollbackScript(answer, docker) {
  const root = mkdtempSync(join(tmpdir(), 'rollback-sh-'));
  try {
    const scripts = join(root, 'infra', 'scripts');
    mkdirSync(join(scripts, 'lib'), { recursive: true });
    copyFileSync(join(REPO, 'infra/scripts/rollback.sh'), join(scripts, 'rollback.sh'));
    for (const lib of readdirSync(join(REPO, 'infra/scripts/lib')))
      copyFileSync(join(REPO, 'infra/scripts/lib', lib), join(scripts, 'lib', lib));
    writeFileSync(join(root, '.last-deploy.json'), '{}');
    writeFileSync(join(root, '.env'), 'DOMAIN=myclash.test\nTLS_CERTS=production\n');
    mkdirSync(join(root, 'bin'));
    const fake = (name, body) =>
      writeFileSync(join(root, 'bin', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    const log = join(root, 'calls.log').replaceAll('\\', '/');
    fake('flock', 'exit 0');
    fake('jq', 'echo none');
    fake('git', `echo "git $*" >> "$CALL_LOG"`);
    fake('docker', `echo "docker $*" >> "$CALL_LOG"; ${docker}`);
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^path$/iu.test(key)),
    );
    const path = Object.entries(process.env).find(([key]) => /^path$/iu.test(key))?.[1] ?? '';
    const run = spawnSync(BASH, [join(scripts, 'rollback.sh').replaceAll('\\', '/')], {
      cwd: root,
      env: { ...env, PATH: `${join(root, 'bin')}${delimiter}${path}`, CALL_LOG: log },
      input: `${answer}\n`,
      encoding: 'utf8',
      timeout: 30_000,
    });
    return {
      status: run.status,
      output: run.stdout + run.stderr,
      calls: existsSync(log) ? readFileSync(log, 'utf8') : '',
      record: readFileSync(join(root, '.last-deploy.json'), 'utf8'),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the server script answers No with its own exit code, and touches nothing', { skip }, () => {
  const run = rollbackScript('n', 'exit 0');
  assert.equal(run.status, ROLLBACK_ABORTED, run.output);
  assert.match(run.output, /Nothing was changed/u);
  assert.doesNotMatch(run.calls, /\b(stop|down|up|build|exec|reset)\b/u);
  assert.equal(run.record, '{}');
});

// psql ends with 3 when a restore fails halfway: production is stopped then, its database empty.
test('a rollback that fails after a Yes is never read as a No', { skip }, () => {
  const run = rollbackScript('y', '[[ "$*" == *stop* ]] && exit 3; exit 0');
  assert.match(run.calls, /\bstop\b/u, run.output);
  assert.equal(run.status, 3, run.output);
  assert.notEqual(run.status, ROLLBACK_ABORTED);
});
