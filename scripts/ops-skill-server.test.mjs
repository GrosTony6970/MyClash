/**
 * The server in the ops run (ops dashboard slice 9, rulings 1621-1632): the snapshot's part, the
 * sentences the page and the email share, when a sign-in is a problem, and the read in the round.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  serverHeadline,
  serverLineTone,
  serverLines,
  serverPart,
} from '../.claude/skills/myclash-ops/dashboard-server.mjs';
import { readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import { HEALTH_READS } from '../.claude/skills/myclash-ops/door.mjs';
import { renderReportHtml } from '../.claude/skills/myclash-ops/report-html.mjs';
import { ROUND, snapshotOf } from './lib/ops-dashboard-page-harness.mjs';
import {
  ANN,
  MALLORY,
  daysAgo,
  hoursAgo,
  quietAnswer,
  serverAnswer,
  update,
} from './lib/ops-server-fixture.mjs';

const SKILL = readFileSync('.claude/skills/myclash-ops/SKILL.md', 'utf8').replace(/\s+/gu, ' ');
const part = (change, disk = 'healthy') => serverPart(quietAnswer(change), disk);
const packages = (list, more = {}) =>
  part((a) => Object.assign(a.state.updates, { packages: list }, more));
const todo = (got) => got.todo.map((one) => [one.what, one.days, one.late]);
const failed = { read: 'failed' };

describe('what to do on the server', () => {
  it('the mockup’s morning: a restart for 9 days is orange, Docker for 3 is not', () => {
    const got = serverPart(serverAnswer(), 'healthy');
    assert.deepEqual(todo(got), [
      ['Restart the server', 9, true],
      ['Update Docker', 3, false],
    ]);
    assert.equal(serverHeadline(got), '2 things to do on the server');
    assert.deepEqual([got.late, got.notRead, got.strangers], [true, [], []]);
    assert.deepEqual(serverLines(got), {
      problems: [],
      lines: ['Restart the server: waiting for 9 days.', 'Update Docker: waiting for 3 days.'],
    });
  });

  it('most mornings: nothing', () => {
    const got = part();
    assert.equal(serverHeadline(got), 'Nothing to do on the server');
    assert.deepEqual(serverLines(got), { problems: [], lines: ['Nothing to do.'] });
    assert.equal(got.late, false);
  });

  it('a restart or an update is orange at 7 full days, not before (ruling 1623)', () => {
    const at = (days) => [
      ...todo(part((a) => (a.state.restart = { read: 'ok', needed: true, since: daysAgo(days) }))),
      ...todo(packages([update('docker-ce', 'docker', days)])),
      ...todo(packages([update('tzdata', 'other', days)])),
    ];
    assert.deepEqual(
      at(7).map(([, days, late]) => [days, late]),
      [
        [7, true],
        [7, true],
        [7, true],
      ],
    );
    assert.deepEqual(
      at(6.99).map(([, days, late]) => [days, late]),
      [
        [6, false],
        [6, false],
        [6, false],
      ],
    );
    // A date that was not read is not a long wait.
    const undated = part((a) => (a.state.restart = { read: 'ok', needed: true, since: null }));
    assert.deepEqual(todo(undated), [['Restart the server', null, false]]);
  });

  it('a security update is orange once the installer had its turn (ruling 1630)', () => {
    const seen = (hours, ranHours) =>
      packages([{ name: 'openssl', kind: 'security', since: hoursAgo(hours) }], {
        installerRanAt: hoursAgo(ranHours),
      });
    // Published in the night, first seen now: the server installs it within the hour.
    const fresh = seen(0, 23);
    assert.deepEqual([todo(fresh), fresh.pending], [[], 1]);
    assert.equal(serverHeadline(fresh), 'Nothing to do on the server');
    assert.deepEqual(serverLines(fresh).lines, [
      'Nothing to do.',
      '1 security update will be installed by the server.',
    ]);
    // Still there after its run, or after a day.
    for (const late of [seen(23.5, 23), seen(24, 48)]) {
      assert.equal(late.pending, 0);
      assert.equal(late.todo[0].what, 'Install 1 security update');
      assert.equal(late.late, true);
    }
    assert.deepEqual(serverLines(seen(23.5, 23)).lines, [
      'Install 1 security update: waiting for less than a day.',
    ]);
  });

  it('counts the other updates in one line, by the longest wait', () => {
    const got = packages([update('bash', 'other', 2), update('tzdata', 'other', 8)]);
    assert.deepEqual(todo(got), [['Install 2 other updates', 8, true]]);
  });

  it('says when the automatic updates stopped, not from a list that looks old', () => {
    for (const stamps of [
      { refreshedAt: daysAgo(3) },
      { installerRanAt: daysAgo(3) },
      { installerRanAt: null },
    ])
      assert.deepEqual(todo(packages([], stamps)), [['Check the automatic updates', null, true]]);
    assert.deepEqual(
      todo(packages([], { refreshedAt: daysAgo(2.9), installerRanAt: daysAgo(2.9) })),
      [],
    );
  });

  it('the disk by the console’s own word, and memory under 10 %', () => {
    for (const word of ['warning', 'critical'])
      assert.deepEqual(todo(part(undefined, word)), [['Free disk space', null, true]]);
    assert.deepEqual(todo(part(undefined, undefined)), []);
    const left = (bytes) => part((a) => (a.state.machine.memoryAvailableBytes = bytes));
    assert.deepEqual(todo(left(809_000_000)), [['Free memory', null, true]]);
    assert.deepEqual([todo(left(810_000_000)), todo(left(null))], [[], []]);
  });

  it('the list of known sign-ins: not set, or not readable', () => {
    const unset = part((a) => {
      a.logins.listSet = false;
      a.logins.rows = [{ ...MALLORY, known: null }];
    });
    assert.deepEqual(serverLines(unset), {
      problems: [],
      lines: [
        'Set the list of known sign-ins: Without it nobody who signs in to the server is checked.',
      ],
    });
    const typo = part((a) => (a.logins.listUnreadable = 2));
    assert.deepEqual(serverLines(typo).lines, [
      'Correct the list of known sign-ins: 2 lines of it cannot be read.',
    ]);
  });
});

describe('what was not read', () => {
  it('is named, and is never "nothing to do"', () => {
    const got = part((a) => {
      a.state.restart = failed;
      a.state.updates = failed;
    });
    assert.equal(serverHeadline(got), 'Nothing to do in what was read');
    assert.deepEqual(serverLines(got).lines, [
      'Nothing to do in what was read.',
      'Not read: the restart, the updates.',
    ]);
    const half = part((a) => (a.state = failed));
    assert.deepEqual(half.notRead, ['the machine', 'the restart', 'the updates']);
    // The runner did not answer: that is no "you have no list".
    const noLogins = part((a) => (a.logins = { read: 'failed', listSet: false, rows: [] }));
    assert.deepEqual(
      [noLogins.notRead, noLogins.todo, noLogins.logins],
      [['the sign-ins'], [], null],
    );
  });

  it('no answer, or neither half, is a failed read', () => {
    const neither = quietAnswer((a) => Object.assign(a, { state: failed, logins: failed }));
    for (const bad of [undefined, null, 'x', [], {}, { generatedAt: 'never' }, neither]) {
      assert.deepEqual(serverPart(bad, 'healthy'), failed);
      assert.equal(serverHeadline(failed), 'Not read');
      assert.deepEqual(serverLines(failed), { problems: [], lines: ['Not read.'] });
    }
  });
});

describe('a sign-in that is not on the list', () => {
  const with_ = (...rows) => part((a) => (a.logins.rows = [...rows, ANN]));
  const WORDS = 'mallory, by password, 23 Dec, 04:05 (Paris), from 198.51.x.x.';

  it('nobody was told: a problem, in any run', () => {
    const got = with_(MALLORY);
    assert.equal(serverHeadline(got), 'A sign-in to the server is not on your list');
    assert.deepEqual(serverLines(got), {
      problems: [`A sign-in to the server is not on your list: ${WORDS}`],
      lines: ['Nothing to do.'],
    });
  });

  it('told already: a red line and no second push, but in the run it woke (ruling 1632)', () => {
    const got = with_({ ...MALLORY, told: true });
    assert.deepEqual(serverLines(got), {
      problems: [],
      lines: [`Told already, not on your list: ${WORDS}`, 'Nothing to do.'],
    });
    assert.deepEqual(serverLines(got, { woken: true }), {
      problems: [`A sign-in to the server is not on your list: ${WORDS}`],
      lines: ['Nothing to do.'],
    });
  });

  it('his own account by another key, a name that cannot be read, a date or an address missing', () => {
    const got = with_(
      { ...ANN, known: false, how: 'key', last: hoursAgo(1) },
      { ...MALLORY, account: null, last: null, from: null },
    );
    assert.equal(serverHeadline(got), 'Sign-ins to the server that are not on your list: 2');
    assert.deepEqual(serverLines(got).problems, [
      'A sign-in to the server is not on your list: ann, by a key that is not on it, 23 Dec, 05:05 (Paris), from 203.0.x.x.',
      'A sign-in to the server is not on your list: an account with an unreadable name, by password, at an unknown time, from an unknown address.',
    ]);
  });

  it('is news for 26 hours; after that it stays in the table alone', () => {
    const old = with_({ ...MALLORY, last: hoursAgo(26) });
    assert.deepEqual([old.strangers, serverLines(old).problems], [[], []]);
    assert.equal(old.logins.rows[0].known, false);
    assert.equal(with_({ ...MALLORY, last: hoursAgo(25.9) }).strangers.length, 1);
  });

  it('a run woken for a sign-in that it cannot read does not say "all good"', () => {
    const blind = part((a) => (a.logins = failed));
    for (const got of [blind, failed]) {
      assert.deepEqual(serverLines(got).problems, []);
      assert.deepEqual(serverLines(got, { woken: true }).problems, [
        'Somebody signed in to the server in a way that is not on your list, and this run could not read who.',
      ]);
    }
    // He corrected the list meanwhile: nothing to say.
    assert.deepEqual(serverLines(part(), { woken: true }).problems, []);
  });
});

describe('the email', () => {
  const run = (...args) =>
    spawnSync(process.execPath, ['.claude/skills/myclash-ops/server-lines.mjs', ...args], {
      encoding: 'utf8',
    });
  const folder = (answer, health) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'server-'));
    if (answer) writeFileSync(path.join(dir, 'server.json'), JSON.stringify(answer));
    if (health) writeFileSync(path.join(dir, 'runtime-health.json'), JSON.stringify(health));
    return dir;
  };

  it('server-lines.mjs prints the lines, and exits 3 for a problem', () => {
    const calm = run(folder(serverAnswer(), { disk: { status: 'warning' } }));
    assert.deepEqual(
      [calm.status, calm.stdout],
      [
        0,
        'Restart the server: waiting for 9 days.\nUpdate Docker: waiting for 3 days.\nFree disk space: A full disk stops the scoring.\n',
      ],
    );
    const told = folder(quietAnswer((a) => (a.logins.rows = [{ ...MALLORY, told: true }])));
    assert.equal(run(told).status, 0);
    const woken = run(told, 'sign-in');
    assert.equal(woken.status, 3);
    assert.match(woken.stdout, /^problem: A sign-in to the server is not on your list: mallory/u);
  });

  it('a missing file is "Not read.", and a problem only for a woken run', () => {
    assert.deepEqual([run(folder()).status, run(folder()).stdout], [0, 'Not read.\n']);
    assert.equal(run(folder(), 'sign-in').status, 3);
    for (const args of [[], [folder(), 'daily'], [folder(), 'sign-in', 'x']])
      assert.equal(run(...args).status, 2);
  });

  it('each line has its colour, in the Server section alone', () => {
    for (const [line, tone] of [
      ['Restart the server: waiting for 7 days.', 'warn'],
      ['Restart the server: waiting for 6 days.', null],
      ['Update Docker: waiting for 12 days.', 'warn'],
      ['Install 1 security update: waiting for less than a day.', 'warn'],
      ['Install 2 other updates: waiting for 1 day.', null],
      ['Check the automatic updates: They did not run for 3 days or more.', 'warn'],
      ['Set the list of known sign-ins: Without it nobody is checked.', 'warn'],
      ['Told already, not on your list: mallory', 'bad'],
      ['1 security update will be installed by the server.', null],
      ['Nothing to do.', null],
    ])
      assert.equal(serverLineTone(line), tone, line);
    const line = 'Restart the server: waiting for 9 days.';
    const html = (section) => renderReportHtml('s', `Verdict\nall good\n${section}\n${line}`);
    assert.match(html('Server'), new RegExp(`color:#a24b08;font-weight:bold[^>]*>${line}`, 'u'));
    assert.doesNotMatch(html('Notes'), /#a24b08/u);
    const red = renderReportHtml('s', 'Server\nTold already, not on your list: mallory');
    assert.match(red, /color:#be2121;font-weight:bold[^>]*>Told already/u);
  });
});

describe('one colour for the page and the email', () => {
  it('every line of "to do" is orange in the email when it is on the page', () => {
    const everything = (days, listSet) =>
      serverPart(
        serverAnswer((a) => {
          a.state.restart.since = daysAgo(days);
          a.state.machine.memoryAvailableBytes = 1;
          a.state.updates.packages = ['security', 'docker', 'other'].map((kind) =>
            update(`p-${kind}`, kind, days),
          );
          a.state.updates.installerRanAt = daysAgo(3);
          Object.assign(a.logins, { listSet, listUnreadable: 1 });
        }),
        'warning',
      );
    const seen = new Set();
    for (const got of [everything(2, true), everything(8, true), everything(8, false)]) {
      const { lines } = serverLines(got);
      assert.equal(got.todo.length, 8);
      got.todo.forEach((one, i) => {
        seen.add(one.id);
        assert.equal(serverLineTone(lines[i]), one.late ? 'warn' : null, lines[i]);
      });
    }
    assert.equal(seen.size, 8);
  });

  it('a check that is blind is orange too; another part not read is a plain line', () => {
    const tones = (change) => serverLines(part(change)).lines.map(serverLineTone);
    assert.deepEqual(
      tones((a) => (a.logins = failed)),
      [null, 'warn'],
    );
    assert.deepEqual(
      tones((a) => (a.state.updates = failed)),
      [null, null],
    );
    assert.deepEqual(serverLines(serverPart(null)).lines.map(serverLineTone), ['warn']);
  });
});

describe('the read in the run', () => {
  it('is a health read, saved as server.json, and becomes the snapshot’s part', () => {
    assert.equal(HEALTH_READS[HEALTH_READS.indexOf('waiting') + 1], 'server');
    const dir = mkdtempSync(path.join(tmpdir(), 'server-'));
    writeFileSync(path.join(dir, 'server.json'), JSON.stringify(serverAnswer()));
    const snapshot = snapshotOf({ ...ROUND, ...readRunFiles(dir) });
    // The fixture's round has its disk at its warning.
    assert.deepEqual(
      snapshot.server.todo.map((one) => one.id),
      ['restart', 'docker', 'disk'],
    );
    assert.equal(snapshot.server.headline, '3 things to do on the server');
    assert.deepEqual(snapshotOf({ ...ROUND, 'server.json': undefined }).server, failed);
  });

  it('SKILL.md says where each line goes, and what a run woken for a sign-in does', () => {
    assert.match(SKILL, /server-lines\.mjs \/tmp\/myclash-ops sign-in/u);
    assert.match(SKILL, /4\. \*\*Decisions\*\*.*5\. \*\*Server\*\*.*6\. \*\*Problems/u);
    assert.match(SKILL, /`problem: `/u);
    assert.match(SKILL, /`alert sign-in`/u);
    assert.match(SKILL, /`ci`, `waiting`, `server`, `traffic` or a log read/u);
  });
});
