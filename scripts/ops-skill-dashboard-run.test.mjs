/**
 * The ops dashboard's run side (ops dashboard spec, slice 1): `commitsBehind` (the cloud clone is
 * shallow and its `origin/main` can be stale, so main is fetched first, and anything it cannot
 * tell is `unknown`, never 0), the script itself, the page (server text is never drawn as
 * markup), and SKILL.md's §9. `buildSnapshot` is `ops-skill-dashboard.test.mjs`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { commitsBehind, readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';

const SKILL_DIR = '.claude/skills/myclash-ops';
const SCRIPT = path.resolve(`${SKILL_DIR}/dashboard-snapshot.mjs`);
const ROUND = JSON.parse(readFileSync('scripts/fixtures/ops-dashboard-round.json', 'utf8'));
const RUNNING = 'a'.repeat(40);
const MAIN = '+refs/heads/main:refs/remotes/origin/main';

/** A git that answers from a table by its first word, and records each call. */
function fakeGit(answers) {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(' '));
    return answers[args[0]] ?? { status: 0, stdout: '' };
  };
  return { git, calls };
}

describe('commitsBehind', () => {
  it('fetches main, unshallowing a shallow clone, then counts from the running commit', () => {
    const { git, calls } = fakeGit({
      'rev-parse': { status: 0, stdout: 'true\n' },
      'rev-list': { status: 0, stdout: '55\n' },
    });
    assert.equal(commitsBehind(RUNNING, git), 55);
    assert.deepEqual(calls, [
      'rev-parse --is-shallow-repository',
      `fetch --quiet --unshallow origin ${MAIN}`,
      `merge-base --is-ancestor ${RUNNING} refs/remotes/origin/main`,
      `rev-list --count ${RUNNING}..refs/remotes/origin/main`,
    ]);
  });

  it('still fetches main in a full clone, whose origin/main can be stale too', () => {
    const { git, calls } = fakeGit({
      'rev-parse': { status: 0, stdout: 'false\n' },
      'rev-list': { status: 0, stdout: '0\n' },
    });
    assert.equal(commitsBehind(RUNNING, git), 0);
    assert.equal(calls[1], `fetch --quiet origin ${MAIN}`);
  });

  it('is unknown, never 0, when it cannot tell', () => {
    const full = { status: 0, stdout: 'false\n' };
    const failed = { status: 1, stdout: '' };
    for (const [commit, answers] of [
      ['unknown', {}],
      [undefined, {}],
      [RUNNING.slice(1), {}],
      [RUNNING, { 'rev-parse': failed }],
      [RUNNING, { fetch: failed }],
      [RUNNING, { 'merge-base': failed }],
      [RUNNING, { 'rev-list': failed }],
      [RUNNING, { 'rev-list': { status: 0, stdout: '' } }],
      [RUNNING, { 'rev-list': { status: 0, stdout: '3 x\n' } }],
    ]) {
      // Every other step answers well, a count of 7 included: only the one step named fails.
      const all = { 'rev-parse': full, 'rev-list': { status: 0, stdout: '7\n' }, ...answers };
      assert.equal(commitsBehind(commit, fakeGit(all).git), 'unknown', JSON.stringify(answers));
    }
  });

  it('with every step answering well, the same table gives the count', () => {
    const all = {
      'rev-parse': { status: 0, stdout: 'false\n' },
      'rev-list': { status: 0, stdout: '7\n' },
    };
    assert.equal(commitsBehind(RUNNING, fakeGit(all).git), 7);
  });
});

describe('the script', () => {
  it('reads the folder, writes snapshot.json and prints only its size', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ops-dash-'));
    const { about: _about, ...files } = ROUND;
    for (const [name, value] of Object.entries(files)) {
      writeFileSync(
        path.join(dir, name),
        typeof value === 'string' ? value : JSON.stringify(value),
      );
    }
    writeFileSync(path.join(dir, 'host.json'), '{cut on the way');
    assert.equal(readRunFiles(dir)['host.json'], undefined);
    assert.equal(readRunFiles(dir)['round.txt'], ROUND['round.txt']);
    // Run from a folder outside any git clone: the count is unknown, and nothing is fetched. The
    // outside view is off, and the status page's id empty (a shell may hold one): a test never
    // calls production or the uptime feed.
    const run = spawnSync(process.execPath, [SCRIPT, dir, 'daily', 'MyClash ops · daily'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        MYCLASH_OUTSIDE_VIEW: 'off',
        MYCLASH_UPTIME_PAGE: '',
        HTTPS_PROXY: '',
        https_proxy: '',
      },
    });
    assert.equal(run.status, 0, run.stderr);
    const written = readFileSync(path.join(dir, 'snapshot.json'), 'utf8');
    const snap = JSON.parse(written);
    // The time the run copies into `updated.at` is the snapshot's own, to the second.
    assert.match(snap.run.builtAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u);
    assert.equal(
      run.stdout,
      `snapshot ${Buffer.byteLength(written)} bytes, built ${snap.run.builtAt}\n`,
    );
    assert.equal(snap.deploy.behindMain, 'unknown');
    assert.deepEqual(snap.outside, { read: 'off' });
    assert.deepEqual(snap.uptime, { read: 'off' });
    assert.deepEqual(snap.host, { read: 'failed' });
    assert.equal(snap.run.subject, 'MyClash ops · daily');
    // The real map and the real log services: every compose service is a box.
    assert.equal(snap.map.boxes.find((b) => b.id === 'api').version, '1.4.0');
    assert.equal(snap.logs.find((l) => l.service === 'api').errorLines, 7);
  });

  it('refuses a missing folder or run type', () => {
    assert.equal(spawnSync(process.execPath, [SCRIPT]).status, 2);
    assert.equal(spawnSync(process.execPath, [SCRIPT, path.join(tmpdir(), 'x')]).status, 2);
  });
});

describe('the page', () => {
  const page = readFileSync(`${SKILL_DIR}/dashboard/index.html`, 'utf8');

  it('opens with the one-writer line', () => {
    assert.match(page, /^<meta name="dash-one-writer">/u);
  });

  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', '.html(', 'document.write']) {
    it(`draws server text only as text: no ${sink}`, () => {
      assert.ok(!page.includes(sink));
    });
  }

  it('names no address of the operator', () => {
    assert.doesNotMatch(
      page,
      /claude\.ai\/artifact\/|claude\.ai\/code\/routines\/trig_|uptimerobot\.com\/|healthchecks\.io\/badge/u,
    );
  });
});

describe('the skill', () => {
  const skill = readFileSync(`${SKILL_DIR}/SKILL.md`, 'utf8');

  for (const text of [
    '## 9. The dashboard',
    'node .claude/skills/myclash-ops/dashboard-snapshot.mjs /tmp/myclash-ops <type> "<subject>"',
    'After the email and the push, in every run type',
    'One attempt.',
    'That is never a problem, never a push, never',
    "the dashboard builder's",
    'artifact tools write only the dashboard named in your prompt',
    '`ifVersion`: the version you read',
    'mkdir -p .ops-run && cp /tmp/myclash-ops/snapshot.json .ops-run/snapshot.json',
    'select:mcp__claude-artifacts__get_artifact,mcp__claude-artifacts__upload_asset,mcp__claude-artifacts__db_get,mcp__claude-artifacts__db_write',
    '`at`: the time after `built` in the builder',
    '- `daily`: the round (§3), the repairs (§7), the report (§5), the dashboard (§9).',
  ]) {
    it(`names ${text}`, () => {
      assert.ok(skill.includes(text));
    });
  }

  // Since 2026-12-23 the cloud has no `Artifact` nor `ArtifactData`, and its upload refuses /tmp.
  it('names no tool the cloud run no longer has', () => {
    assert.doesNotMatch(skill, /`Artifact`|ArtifactData|file_path/u);
  });

  it('the copy of the snapshot is in a folder git ignores: the repo is public', () => {
    const run = spawnSync('git', ['check-ignore', '--no-index', '-q', '.ops-run/snapshot.json']);
    assert.equal(run.status, 0);
  });

  it('names no dashboard address and no status page id: the repo is public', () => {
    assert.doesNotMatch(skill, /claude\.ai\/artifact\//u);
    assert.doesNotMatch(skill, /uptimerobot\.com\/(api\/getMonitorList\/)?[A-Za-z0-9]{6}/u);
    assert.doesNotMatch(skill, /MYCLASH_UPTIME_PAGE=[A-Za-z0-9]/u);
  });

  for (const file of [
    'dashboard-snapshot.mjs',
    'outside-view.mjs',
    'uptime-feed.mjs',
    'dashboard/topology.json',
    'dashboard/index.html',
    'dashboard/mc.css',
  ]) {
    it(`${file} is not ignored`, () => {
      const run = spawnSync('git', ['check-ignore', '--no-index', '-q', `${SKILL_DIR}/${file}`]);
      assert.equal(run.status, 1);
    });
  }
});
