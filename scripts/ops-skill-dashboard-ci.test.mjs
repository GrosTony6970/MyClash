/**
 * The CI page's part of the ops dashboard's snapshot (slice 6, rulings 1610, 1611): each run's steps
 * joined with the list of checks of its own commit.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ciPart, gateLists, gatesOf } from '../.claude/skills/myclash-ops/dashboard-ci.mjs';
import { AdminCiHealthService } from '../apps/api/src/modules/admin/ci-health.service.ts';
import { CI_GATES } from '../apps/api/src/modules/admin/ci-health/gates.ts';
import {
  API_LEG,
  GATES,
  GREEN_RUN,
  MAIN,
  PRODUCTION,
  SITE_LEG,
  ciAnswer,
  gatesSource,
  greenJobs,
  job,
  redMain,
} from './lib/ops-activity-fixture.mjs';

const GATES_FILE = 'apps/api/src/modules/admin/ci-health/gates.ts';
const same = () => GATES;
const part = (answer, listAt = same) => ciPart(answer, listAt);
const verdicts = (ci, half = 'main') =>
  Object.fromEntries(ci.checks.map((c) => [`${c.job} / ${c.step}`, c[half]]));
/** The green jobs with the one of that name replaced, or left out when `next` is null. */
const jobsWith = (name, next) =>
  greenJobs().flatMap((j) => (j.name !== name ? [j] : next ? [next] : []));

describe('the list of checks, read from gates.ts', () => {
  it('reads the real file as the API does', () => {
    const list = gatesOf(readFileSync(GATES_FILE, 'utf8'));
    assert.deepEqual(
      list,
      CI_GATES.map((gate) => ({ job: gate.job, step: gate.step, matrix: gate.matrix === true })),
    );
  });

  it('reads an apostrophe, a double quote and an entry over several lines', () => {
    const source = `export const CI_GATES = [
      { job: "Test", step: "Check the API's door" },
      {
        job: 'Test',
        step: 'Check a "word" and it\\'s end',
        matrix: true,
      },
    ] as const;`;
    assert.deepEqual(gatesOf(source), [
      { job: 'Test', step: "Check the API's door", matrix: false },
      { job: 'Test', step: 'Check a "word" and it\'s end', matrix: true },
    ]);
  });

  it('is null, never a shorter list, when an entry cannot be read', () => {
    const source = gatesSource(GATES);
    assert.equal(gatesOf(source.replace("step: 'Run tests'", 'step: STEP')), null);
    assert.equal(gatesOf('export const OTHER = [];'), null);
    assert.equal(gatesOf(gatesSource([])), null);
    assert.equal(gatesOf(null), null);
  });

  it('comes from the commit itself, and main is fetched once when the clone lacks it', () => {
    const calls = [];
    let fetched = 0;
    const git = (args) => {
      calls.push(args);
      return fetched ? { status: 0, stdout: gatesSource(GATES) } : { status: 128, stdout: '' };
    };
    const listAt = gateLists(git, () => {
      fetched += 1;
    });
    assert.equal(listAt(MAIN).length, 4);
    assert.equal(listAt(PRODUCTION).length, 4);
    assert.equal(fetched, 1);
    assert.deepEqual(calls[0], ['show', `${MAIN}:${GATES_FILE}`]);
    let tries = 0;
    const never = gateLists(
      () => ({ status: 128, stdout: '' }),
      () => (tries += 1),
    );
    assert.deepEqual([never(MAIN), never(PRODUCTION), tries], [null, null, 1]);
  });
});

describe('a verdict for each check', () => {
  it('main green, production with one red image scan, its leg named', () => {
    const ci = part(ciAnswer());
    assert.equal(ci.read, 'ok');
    assert.deepEqual(
      [ci.main.state, ci.main.red, ci.production.state, ci.production.red],
      ['green', 0, 'red', 1],
    );
    assert.deepEqual(Object.values(verdicts(ci)), ['passed', 'passed', 'passed', 'passed']);
    const scan = ci.checks.find((c) => c.step === 'Scan production image');
    assert.deepEqual(scan, {
      job: 'Image scan',
      step: 'Scan production image',
      main: 'passed',
      production: 'failed',
      mainLegs: [],
      productionLegs: ['web-marketing'],
    });
  });

  it('failed, cancelled and skipped keep their word; a run still going is not a pass', () => {
    const lint = job(
      'Lint',
      [
        ['Lint all workspaces', 'failure'],
        ['Check formatting', 'skipped'],
      ],
      'failure',
    );
    const test = job('Test', [['Run tests', 'cancelled']], 'cancelled');
    const answer = redMain(jobsWith('Lint', lint).map((j) => (j.name === 'Test' ? test : j)));
    assert.deepEqual(verdicts(part(answer)), {
      'Lint / Lint all workspaces': 'failed',
      'Lint / Check formatting': 'skipped',
      'Test / Run tests': 'cancelled',
      'Image scan / Scan production image': 'passed',
    });
    // Only a matrix check has legs to name.
    assert.deepEqual(part(answer).checks[0].mainLegs, []);
    const odd = redMain(jobsWith('Test', job('Test', [['Run tests', null]], null)));
    assert.equal(verdicts(part(odd))['Test / Run tests'], 'failed');
  });

  it('a matrix check takes its worst leg, whatever the order', () => {
    const red = job(API_LEG, [['Scan production image', 'failure']], 'failure');
    const green = job(SITE_LEG, ['Scan production image']);
    for (const legs of [
      [red, green],
      [green, red],
    ]) {
      const ci = part(
        redMain([
          job('Lint', ['Lint all workspaces', 'Check formatting']),
          job('Test', ['Run tests']),
          ...legs,
        ]),
      );
      assert.equal(verdicts(ci)['Image scan / Scan production image'], 'failed');
      assert.deepEqual(ci.checks.at(-1).mainLegs, ['api']);
    }
  });

  it('a job that only starts with the name is another job, unless the check is a matrix', () => {
    const extra = job('Lint (extra)', [['Check formatting', 'failure']], 'failure');
    const ci = part(redMain([...greenJobs(), extra]));
    assert.equal(verdicts(ci)['Lint / Check formatting'], 'passed');
    assert.equal(verdicts(ci)['Lint (extra) / Check formatting'], 'failed');
  });

  it('a run that failed is red, even when no check says which', () => {
    const { main } = part(redMain(greenJobs()));
    assert.deepEqual([main.state, main.red], ['red', 0]);
  });

  it('missing: its job ran and never reported it, or the job is gone from a green run', () => {
    const renamed = part(
      ciAnswer({ main: { jobs: jobsWith('Test', job('Test', ['Run the tests'])) } }),
    );
    assert.equal(verdicts(renamed)['Test / Run tests'], 'missing');
    // GitHub calls the run a success: the page must not.
    assert.deepEqual([renamed.main.state, renamed.main.red], ['red', 1]);
    const gone = part(ciAnswer({ main: { jobs: jobsWith('Test', null) } }));
    assert.equal(verdicts(gone)['Test / Run tests'], 'missing');
  });

  it('a failed shared build is one red row, and the checks behind it never started', () => {
    const build = job(
      'Build shared packages',
      ['Install', ['Build packages', 'failure']],
      'failure',
    );
    const answer = redMain([
      build,
      job('Lint', [], 'skipped'),
      job('Test', [], 'skipped'),
      job(API_LEG, ['Scan production image']),
    ]);
    const ci = part(answer);
    assert.deepEqual(verdicts(ci), {
      'Lint / Lint all workspaces': 'not run',
      'Lint / Check formatting': 'not run',
      'Test / Run tests': 'not run',
      'Image scan / Scan production image': 'passed',
      'Build shared packages / Build packages': 'failed',
    });
    assert.deepEqual([ci.main.red, ci.main.notRun], [1, 3]);
    // A job GitHub does not even list, in a run that failed, never started either.
    const absent = part(redMain([build]));
    assert.deepEqual([absent.main.red, absent.main.notRun], [1, 4]);
  });

  it('a run that broke before any job started: nothing ran, and nothing vanished', () => {
    // A workflow file GitHub cannot read ends the run with no job at all.
    const { main, checks } = part(redMain([]));
    assert.deepEqual([main.state, main.red, main.notRun], ['red', 0, 4]);
    assert.ok(checks.every((c) => c.main !== 'missing'));
  });

  it('a cancelled set-up job stops the rest too', () => {
    const { main } = part(
      redMain([job('Build shared packages', [['Build packages', 'cancelled']], 'cancelled')]),
    );
    assert.deepEqual([main.red, main.notRun], [0, 4]);
  });

  it('a red job with no red step still has its row', () => {
    const answer = redMain(jobsWith('Test', job('Test', ['Run tests'], 'timed_out')));
    const ci = part(answer);
    assert.deepEqual(ci.checks.at(-1), {
      job: 'Test',
      step: null,
      main: 'failed',
      production: null,
      mainLegs: [],
      productionLegs: [],
    });
    assert.equal(ci.main.red, 1);
  });

  it('judges each run by the list of its own commit', () => {
    const before = [...GATES.slice(0, 2), { job: 'Test', step: 'Run the tests' }, GATES[3]];
    const answer = ciAnswer();
    answer.production.jobs = answer.production.jobs.map((j) =>
      j.name === 'Test' ? job('Test', ['Run the tests']) : j,
    );
    const ci = part(answer, (sha) => (sha === PRODUCTION ? before : GATES));
    // A check renamed since the deploy raises no alarm, on either side.
    assert.deepEqual([ci.main.red, ci.production.red], [0, 1]);
    assert.deepEqual(
      ci.checks.filter((c) => c.job === 'Test').map((c) => [c.step, c.main, c.production]),
      [
        ['Run tests', 'passed', null],
        ['Run the tests', null, 'passed'],
      ],
    );
  });

  it('without its list, the red steps still show, and the part says so', () => {
    const answer = redMain(
      jobsWith('Test', job('Test', ['Install', ['Run tests', 'failure']], 'failure')),
    );
    const ci = part(answer, (sha) => (sha === MAIN ? null : GATES));
    assert.equal(ci.main.listRead, 'failed');
    assert.equal(ci.production.listRead, 'ok');
    assert.equal(ci.main.red, 1);
    assert.equal(verdicts(ci)['Test / Run tests'], 'failed');
    assert.equal(verdicts(ci)['Lint / Check formatting'], null);
  });

  it('agrees with the console on the same run, but for a job that never started', async () => {
    const real = CI_GATES.map((g) => ({ job: g.job, step: g.step, matrix: g.matrix === true }));
    const jobs = [...new Set(real.map((g) => g.job))].map((name, i) => {
      const steps = real.filter((g) => g.job === name).map((g) => g.step);
      if (name === 'Coverage') return job(name, [], 'skipped');
      const words = ['success', 'failure', 'skipped', 'cancelled'];
      return job(
        real.find((g) => g.job === name).matrix ? `${name} (api, x)` : name,
        // The first step of each job is left out: it never reported.
        steps.slice(1).map((s, k) => [s, words[(i + k) % 4]]),
        'failure',
      );
    });
    const client = {
      latestRun: async () => ({ data: { ...GREEN_RUN, runNumber: 1 }, rateLimitRemaining: 1 }),
      jobsForRun: async () => ({ data: jobs, rateLimitRemaining: 1 }),
      lastAllGreenRun: async () => ({ data: null, rateLimitRemaining: 1 }),
    };
    const { gates } = await new AdminCiHealthService(
      { get: () => undefined },
      () => client,
    ).collect();
    const mine = part(redMain(jobs), () => real).checks.filter((c) => c.step !== null);
    const consoleWord = { missing: 'not_reported', 'not run': 'not_reported' };
    assert.deepEqual(
      mine.slice(0, real.length).map((c) => [c.job, c.step, consoleWord[c.main] ?? c.main]),
      gates.map((g) => [g.job, g.step, g.verdict]),
    );
    assert.ok(new Set(gates.map((g) => g.verdict)).size === 5);
    assert.equal(mine.find((c) => c.job === 'Coverage').main, 'not run');
  });
});

describe('what was not checked, or not read', () => {
  it('main with no ended run is none, with what runs since', () => {
    const ci = part(
      ciAnswer({
        main: { run: null, jobs: null, lastGreen: null, newer: 'running' },
      }),
    );
    assert.deepEqual(ci.main, {
      read: 'ok',
      reason: null,
      state: 'none',
      red: 0,
      notRun: 0,
      listRead: null,
      run: null,
      newer: 'running',
      lastGreen: null,
      lastGreenRead: 'ok',
    });
  });

  it('production keeps why its commit has no verdict: never green', () => {
    for (const state of ['cancelled', 'running', 'none', 'unknown']) {
      const { production } = part(ciAnswer({ production: { state, run: null, jobs: null } }));
      assert.deepEqual([production.state, production.red, production.run], [state, 0, null]);
    }
    const odd = part(ciAnswer({ production: { state: 'marker', run: null, jobs: null } }));
    assert.equal(odd.production.state, 'unknown');
  });

  it('a half that was not read says why, and leaves the other', () => {
    const failed = { read: 'failed', reason: 'rate_limited', run: null, jobs: null };
    const ci = part(ciAnswer({ production: { ...failed, state: 'unknown' } }));
    assert.deepEqual([ci.main.state, ci.main.read], ['green', 'ok']);
    assert.deepEqual([ci.production.read, ci.production.reason], ['failed', 'rate_limited']);
    assert.ok(ci.checks.every((c) => c.production === null));
    // Whatever comes with a failed read is not a fact.
    const other = part(
      ciAnswer({ main: { ...failed, run: GREEN_RUN, newer: null, lastGreen: null } }),
    );
    assert.deepEqual(
      [other.main.read, other.main.state, other.production.red],
      ['failed', 'none', 1],
    );
  });

  it('no answer, or one of another shape, is a failed read', () => {
    for (const answer of [undefined, null, [], {}, { main: {} }, 'x']) {
      assert.deepEqual(part(answer), { read: 'failed' });
    }
  });

  it('passes no field it does not name, and no address but a run on GitHub', () => {
    const answer = ciAnswer();
    answer.marker = 'marker';
    answer.main.marker = 'marker';
    answer.main.run = { ...answer.main.run, marker: 'marker', url: 'https://example.test/marker' };
    answer.main.jobs[0].marker = 'marker';
    answer.main.newer = 'marker';
    answer.main.lastGreenRead = 'marker';
    const ci = part(answer);
    assert.ok(!JSON.stringify(ci).includes('marker'));
    assert.equal(ci.main.run.url, null);
    assert.ok(!('jobs' in ci.main));
  });
});
