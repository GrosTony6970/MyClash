/**
 * The CI page and its count in the menu (ops dashboard spec, slice 6, rulings 1610, 1611), through
 * the shared harness: is `main` green, and what is he about to replace?
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GATES,
  PRODUCTION,
  SITE_LEG,
  ciAnswer,
  greenJobs,
  job,
  redMain,
} from './lib/ops-activity-fixture.mjs';
import { ALL_ON, badge, calm, toneClassOf } from './lib/ops-dashboard-overview-fixture.mjs';
import { CVE, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';

const page = (answer = ciAnswer(), { hash = 'ci', ...options } = {}) => {
  const round = calm();
  if (answer) round['ci.json'] = answer;
  const snapshot = snapshotOf(round, { ...ALL_ON, ...options });
  return open(hash, { snapshot, cve: CVE });
};
const cellEls = (p) => [...p.document.querySelectorAll('#mc-ci-cells .mc-cell')];
const cells = (p) =>
  cellEls(p).map((c) => [text(c.querySelector('.mc-big')), text(c.querySelector('.mc-cell-text'))]);
const lead = (p) => text(p.$('#ci [data-draw="ci-lead"]'));
const note = (p) => text(p.$('#ci [data-draw="ci-note"]'));
const rows = (p, id) =>
  [...p.document.querySelectorAll(`#${id} tbody tr`)].map((tr) => [...tr.cells].map(text));
const menu = (p) => p.$('#mc-nav a[href="#ci"] .mc-badge');
const failedJob = (name, step) => job(name, [[step, 'failure']], 'failure');
const swapped = (...jobs) => [
  ...greenJobs().filter((j) => !jobs.some((k) => k.name === j.name)),
  ...jobs,
];
const allGreen = () => {
  const answer = ciAnswer();
  answer.production = { ...answer.production, run: answer.main.run, jobs: greenJobs() };
  return answer;
};

describe('the CI page', () => {
  it('main green, one red check on what production runs, three commits waiting', () => {
    const p = page();
    assert.equal(lead(p), 'main is green.');
    assert.deepEqual(cells(p), [
      ['Green', '14 Dec, 22:39 · aaaaaaa'],
      ['1 red check', '11 Dec, 22:39 · bbbbbbb'],
      ['3 commits', 'Between production and main'],
      ['14 Dec, 22:39', 'aaaaaaa'],
    ]);
    // Red on main is his to fix; red on what already runs is a fact, in orange.
    assert.deepEqual(cellEls(p).map(toneClassOf), ['ok', 'warn', null, null]);
    assert.deepEqual(rows(p, 'mc-ci-look'), [
      ['Scan production image', 'Image scan', 'passed', 'failed: web-marketing'],
    ]);
    assert.equal(rows(p, 'mc-ci-table').length, 4);
    const pills = [...p.document.querySelectorAll('#mc-ci-look .mc-pill')].map(
      (el) => el.className,
    );
    assert.deepEqual(pills, ['mc-pill mc-ok', 'mc-pill mc-bad']);
    assert.equal(note(p), '');
    assert.deepEqual(p.errors, []);
  });

  it('both green: nothing to look at', () => {
    const p = page(allGreen(), { behindMain: 0 });
    assert.deepEqual(rows(p, 'mc-ci-look'), [
      ['Nothing to look at: every check passed, on main and on what production runs.'],
    ]);
    assert.deepEqual(cells(p)[2], ['None', 'Production runs the newest commit of main']);
    assert.deepEqual(cellEls(p).map(toneClassOf).slice(0, 2), ['ok', 'ok']);
  });

  it('main red: counted, and the worst first', () => {
    const lint = job('Lint', [
      ['Lint all workspaces', 'skipped'],
      ['Check formatting', 'cancelled'],
    ]);
    const p = page(
      redMain(
        swapped(
          lint,
          job('Test', ['Something else']),
          failedJob(SITE_LEG, 'Scan production image'),
        ),
      ),
    );
    assert.equal(lead(p), 'main has 2 red checks.');
    assert.deepEqual(cells(p)[0], ['2 red checks', '14 Dec, 22:39 · aaaaaaa']);
    assert.equal(toneClassOf(cellEls(p)[0]), 'bad');
    assert.deepEqual(
      rows(p, 'mc-ci-look').map((r) => [r[0], r[2]]),
      [
        ['Scan production image', 'failed: web-marketing'],
        ['Run tests', 'never reported'],
        ['Check formatting', 'cancelled'],
        ['Lint all workspaces', 'skipped'],
      ],
    );
    const one = page(redMain(swapped(failedJob('Test', 'Run tests'))));
    assert.equal(lead(one), 'main has 1 red check.');
  });

  it('a red run that names no check is still red', () => {
    const p = page(redMain(greenJobs()));
    assert.equal(lead(p), 'main is red.');
    assert.equal(cells(p)[0][0], 'Red');
    // Production's own red check is the only row; with none at all, the page must not say "passed".
    const alone = allGreen();
    alone.main.run = { ...alone.main.run, conclusion: 'failure' };
    assert.deepEqual(rows(page(alone), 'mc-ci-look'), [
      ['No check says what went wrong: open the run on GitHub.'],
    ]);
    const other = allGreen();
    other.production.run = { ...other.production.run, conclusion: 'failure' };
    assert.deepEqual(rows(page(other), 'mc-ci-look'), [
      ['No check says what went wrong: open the run on GitHub.'],
    ]);
    assert.equal(toneClassOf(cellEls(p)[0]), 'bad');
    assert.equal(text(menu(p)), '1');
  });

  it('a failed shared build: one red check, and one line for those that never started', () => {
    const p = page(
      redMain([
        failedJob('Build shared packages', 'Build packages'),
        job('Lint', [], 'skipped'),
        job('Test', [], 'skipped'),
      ]),
    );
    assert.equal(lead(p), 'main has 1 red check.');
    assert.equal(rows(p, 'mc-ci-look').filter((r) => r[2] !== '—').length, 2);
    assert.equal(rows(p, 'mc-ci-look')[0][0], 'Build packages');
    assert.equal(note(p), '4 checks of main never started.');
    assert.equal(text(menu(p)), '1');
    const single = page(
      redMain([
        failedJob('Build shared packages', 'Build packages'),
        ...greenJobs().slice(1, 2),
        ...greenJobs().slice(3),
      ]),
    );
    assert.equal(note(single), '1 check of main never started.');
  });

  it('a whole job that ended red has its row', () => {
    const p = page(redMain(swapped(job('Test', ['Run tests'], 'failure'))));
    assert.deepEqual(rows(p, 'mc-ci-look')[0].slice(0, 3), ['The whole job', 'Test', 'failed']);
  });

  it('says what a newer commit is waiting for', () => {
    const newer = (newest) => lead(page(ciAnswer({ main: { newer: newest } })));
    assert.equal(newer('running'), 'main is green. A newer commit is still being checked.');
    assert.equal(newer('cancelled'), 'main is green. The check of a newer commit was cancelled.');
  });

  it('a commit that was never checked to the end is never green', () => {
    const production = (state) =>
      cells(page(ciAnswer({ production: { state, run: null, jobs: null } })))[1];
    assert.deepEqual(production('cancelled'), [
      'Not fully checked',
      'Its check was cancelled before the end · bbbbbbb',
    ]);
    assert.deepEqual(production('running'), ['Being checked', 'bbbbbbb']);
    assert.deepEqual(production('none'), ['Never checked', 'CI has no run of it · bbbbbbb']);
    const unknown = page(
      ciAnswer({ production: { state: 'unknown', commit: null, run: null, jobs: null } }),
    );
    assert.deepEqual(cells(unknown)[1], [
      'not read',
      'Production did not say which commit it runs',
    ]);
    assert.equal(toneClassOf(cellEls(unknown)[1]), null);
  });

  it('main with no run that ended', () => {
    const p = page(
      ciAnswer({
        main: { run: null, jobs: null, lastGreen: null, newer: 'running' },
      }),
    );
    assert.equal(lead(p), 'main has no finished check yet. A newer commit is still being checked.');
    assert.deepEqual(
      [cells(p)[0][0], cells(p)[3]],
      ['No finished check', ['None', 'No green run was found']],
    );
    assert.equal(text(menu(p)), '');
  });

  for (const [reason, words] of [
    ['timeout', 'GitHub did not answer in time'],
    ['rate_limited', "GitHub's limit for this hour was reached"],
    ['refused', 'GitHub refused the read'],
    ['unreachable', 'GitHub could not be reached'],
  ]) {
    it(`a half that was not read says why: ${reason}`, () => {
      const failed = { read: 'failed', reason, run: null, jobs: null };
      const main = { ...failed, newer: null, lastGreen: null, lastGreenRead: 'failed' };
      const p = page(ciAnswer({ main }));
      assert.equal(lead(p), 'main could not be read.');
      assert.deepEqual(
        [cells(p)[0], cells(p)[3]],
        [
          ['not read', words],
          ['not read', words],
        ],
      );
      assert.deepEqual([cells(p)[1][0], text(menu(p))], ['1 red check', '']);
      const other = page(ciAnswer({ production: { ...failed, state: 'unknown' } }));
      assert.deepEqual(cells(other)[1], ['not read', words]);
      assert.deepEqual(rows(other, 'mc-ci-look'), [['No red check in what was read.']]);
    });
  }

  it('a last green run that was not read is not "none"', () => {
    const p = page(redMain(greenJobs(), { lastGreen: null, lastGreenRead: 'failed' }));
    assert.deepEqual(cells(p)[3], ['not read', 'GitHub gave no answer']);
    assert.equal(cells(p)[0][0], 'Red');
  });

  it('without the list of checks, says that a missing one cannot be seen', () => {
    const p = page(ciAnswer(), { checksAt: (sha) => (sha === PRODUCTION ? GATES : null) });
    assert.equal(
      note(p),
      'The list of checks of main could not be read: a check that vanished cannot be seen.',
    );
    const green = page(allGreen(), { checksAt: () => null });
    assert.deepEqual(rows(green, 'mc-ci-look'), [['No red check in what was read.']]);
  });

  it('commits waiting that could not be counted are not read', () => {
    assert.deepEqual(cells(page(ciAnswer(), { behindMain: 'unknown' }))[2], [
      'not read',
      'Between production and main',
    ]);
    assert.equal(cells(page(ciAnswer(), { behindMain: 1 }))[2][0], '1 commit');
  });

  it('links to both runs, on GitHub only', () => {
    const links = (p) =>
      [...p.document.querySelectorAll('#ci [data-draw="ci-links"] a')].map((a) => [
        text(a),
        a.href,
        a.rel,
      ]);
    assert.deepEqual(links(page()), [
      [
        "main's run on GitHub",
        'https://github.com/owner/repo/actions/runs/14',
        'noopener noreferrer',
      ],
      [
        "production's run on GitHub",
        'https://github.com/owner/repo/actions/runs/11',
        'noopener noreferrer',
      ],
    ]);
    assert.deepEqual(
      links(page(ciAnswer({ production: { state: 'none', run: null, jobs: null } }))).length,
      1,
    );
  });

  it('without an answer says which, and draws nothing', () => {
    const shown = (p) =>
      [...p.document.querySelectorAll('#ci [data-ci-when]')].filter((el) => !el.hidden).map(text);
    const failed = page(null);
    assert.deepEqual(shown(failed), [
      "Not read: the run could not read the CI runs; the round's notes say why.",
    ]);
    assert.equal(failed.$('#ci .mc-ci').hidden, true);
    const snapshot = snapshotOf(calm(), ALL_ON);
    delete snapshot.ci;
    const older = open('ci', { snapshot, cve: CVE });
    assert.deepEqual(shown(older), ['Not in this snapshot: the next run reads the CI runs.']);
    assert.deepEqual([...failed.errors, ...older.errors], []);
    assert.deepEqual([shown(page()), page().$('#ci .mc-ci').hidden], [[], false]);
  });
});

describe('a red main elsewhere (ruling 1611)', () => {
  const red = redMain(swapped(failedJob('Test', 'Run tests')));

  it('is a neutral count in the menu, and none when main is green', () => {
    const p = page(red, { hash: 'overview' });
    assert.equal(text(menu(p)), '1');
    assert.equal(menu(p).className, 'mc-badge');
    // Production's own red check is on the page, not in the menu.
    assert.equal(text(menu(page(ciAnswer(), { hash: 'overview' }))), '');
  });

  it('changes no word and no colour of the Overview', () => {
    assert.deepEqual(
      badge(page(red, { hash: 'overview' })),
      badge(page(allGreen(), { hash: 'overview' })),
    );
  });
});
