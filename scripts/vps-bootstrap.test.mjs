/**
 * Two steps of infra/scripts/vps-bootstrap.sh, run with commands that only write their arguments
 * down. The script itself asks for root and a menu, so the functions are taken out of it.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = readFileSync(join(REPO, 'infra/scripts/vps-bootstrap.sh'), 'utf8');

const BASH = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const skip = process.platform === 'win32' && !existsSync(BASH) ? 'needs Git Bash' : false;

/** `name() { … }` as it is written in the script. */
function functionOf(name) {
  const start = SCRIPT.indexOf(`\n${name}() {`);
  assert.ok(start >= 0, `${name} is not in the script`);
  return SCRIPT.slice(start, SCRIPT.indexOf('\n}\n', start) + 3);
}

function run(step, fakes) {
  const said = '_hdr() { :; }; _ok() { echo "OK $*"; }; _warn() { echo "WARN $*"; }';
  // `command -v aws` must not find the one of the machine that runs the test.
  const noAws = 'command() { [[ "$2" != aws ]] && builtin command "$@"; }';
  const result = spawnSync(BASH, ['-s'], {
    input: `set -Eeuo pipefail\n${said}\n${noAws}\n${fakes}\n${step}\necho DONE\n`,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

const packages = `${functionOf('step_system_update')}${functionOf('_install_aws_cli')}step_system_update`;

test('a server with no aws-cli package goes on, and takes it from snap', { skip }, () => {
  const { status, output } = run(
    packages,
    `apt-get() { echo "apt-get $*"; [[ "$*" != *awscli* ]]; }; snap() { echo "snap $*"; }`,
  );
  assert.equal(status, 0, output);
  assert.match(output, /^snap install aws-cli --classic$/mu);
  assert.match(output, /^OK aws-cli installed/mu);
  assert.match(output, /DONE/u);
});

test('without any aws-cli the step says what will not work', { skip }, () => {
  const { status, output } = run(
    packages,
    `apt-get() { [[ "$*" != *awscli* ]]; }; snap() { return 1; }`,
  );
  assert.equal(status, 0, output);
  assert.match(output, /^WARN aws-cli NOT installed: backup\.sh and restore\.sh run by hand/mu);
});

test('a package that fails stops the step, and its message is shown', { skip }, () => {
  const { status, output } = run(
    packages,
    `apt-get() { [[ "$1" != install ]] || { echo "E: no fail2ban" >&2; return 100; }; }; snap() { :; }`,
  );
  assert.notEqual(status, 0);
  assert.match(output, /E: no fail2ban/u);
  assert.doesNotMatch(output, /DONE/u);
});

test('the firewall step keeps the rules added since the first run', { skip }, () => {
  const { status, output } = run(
    `${functionOf('step_ufw')}step_ufw`,
    `ufw() { echo "ufw $*" >&2; }`,
  );
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /reset/u);
  for (const port of ['22/tcp', '80/tcp', '443/tcp']) assert.ok(output.includes(`allow ${port}`));
  assert.match(output, /ufw --force enable/u);
});
