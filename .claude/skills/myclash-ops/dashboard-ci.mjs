/**
 * The dashboard's CI page (ops dashboard spec, slice 6, rulings 1610, 1611): did every check pass on
 * `main`, and on the commit production runs? The door's `ci` answer gives the steps CI reported; here
 * they are joined with the checks CI was expected to report, `CI_GATES`, read from `gates.ts` **at
 * each run's own commit**. The API holds only the list it was built with, so the console's card calls
 * a check renamed since the deploy "never reported"; this page must not.
 *
 * A check reads `passed`, `failed`, `cancelled`, `skipped`, `missing` (its job ran, or nothing
 * failed, and CI never reported it) or `not run` (its job never started, because another failed).
 * `red` counts the failed and the missing ones.
 */

const FAILED = Object.freeze({ read: 'failed' });
const GATES_FILE = 'apps/api/src/modules/admin/ci-health/gates.ts';
const COMMIT = /^[0-9a-f]{40}$/u;
const RUN_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/u;
const WORD = /^[a-z_]{1,32}$/u;
const NAME_MAX = 200;
/** Worst first: a matrix check takes the worst of its legs, as the console's card does. */
const RANK = ['failed', 'cancelled', 'skipped', 'passed'];
const NO_VERDICT = ['cancelled', 'running', 'none'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v.filter(isObject) : []);
const matching = (v, pattern) => (typeof v === 'string' && pattern.test(v) ? v : null);
const time = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
const name = (v) => (typeof v === 'string' ? v.slice(0, NAME_MAX) : '');

const STRING = String.raw`'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"`;
const ENTRY = new RegExp(
  String.raw`\{\s*job:\s*(?:${STRING}),\s*step:\s*(?:${STRING}),?\s*(matrix:\s*true)?`,
  'gu',
);
const unescaped = (v) => v.replace(/\\(.)/gu, '$1');

/**
 * `CI_GATES` out of the text of `gates.ts`, as `logServices` reads its list. Null when an entry is
 * written in a way this does not read: a list cut short would hide the very check that vanished.
 */
export function gatesOf(source) {
  const body = /export const CI_GATES\b[^=]*=\s*\[([\s\S]*?)\n\s*\] as const;/u.exec(
    source ?? '',
  )?.[1];
  if (body === undefined) return null;
  const code = body.replace(/^\s*\/\/.*$/gmu, '');
  const gates = [...code.matchAll(ENTRY)].map((m) => ({
    job: unescaped(m[1] ?? m[2]),
    step: unescaped(m[3] ?? m[4]),
    matrix: m[5] !== undefined,
  }));
  return gates.length > 0 && gates.length === (code.match(/\bjob:/gu) ?? []).length ? gates : null;
}

/**
 * The list of checks at a commit, or null. `git(args)` answers `{ status, stdout }` in the run's
 * clone; `fetchMain` runs once, when the clone does not hold a commit yet.
 */
export function gateLists(git, fetchMain) {
  const show = (sha) => git(['show', `${sha}:${GATES_FILE}`]);
  let fetched = false;
  return (sha) => {
    let shown = show(sha);
    if (shown.status !== 0 && !fetched) {
      fetched = true;
      fetchMain();
      shown = show(sha);
    }
    return shown.status === 0 ? gatesOf(shown.stdout) : null;
  };
}

/** A step's verdict. Not over, timed out or unknown is not a pass, so it reads failed. */
const verdictOf = (conclusion) =>
  ({ success: 'passed', skipped: 'skipped', cancelled: 'cancelled' })[conclusion] ?? 'failed';
const isRed = (conclusion) => ['failure', 'timed_out', 'startup_failure'].includes(conclusion);
const started = (job) => job.conclusion !== 'skipped' && list(job.steps).length > 0;

/** A matrix job runs as `<name> (<values>)`; its leg is the first value. */
const jobsOf = (gate, jobs) =>
  jobs.filter(
    (j) => name(j.name) === gate.job || (gate.matrix && name(j.name).startsWith(`${gate.job} (`)),
  );
const legOf = (gate, job) =>
  name(job.name)
    .slice(gate.job.length + 2)
    .split(/[,)]/u)[0];

/** One expected check over a run's jobs: its verdict, and the red legs of a matrix. */
function judge(gate, jobs) {
  const own = jobsOf(gate, jobs);
  const seen = own.flatMap((job) =>
    list(job.steps)
      .filter((step) => step.name === gate.step)
      .map((step) => ({ job, verdict: verdictOf(step.conclusion) })),
  );
  if (seen.length === 0) {
    const never = own.length > 0 ? !own.some(started) : jobs.some((j) => isRed(j.conclusion));
    return { verdict: never ? 'not run' : 'missing', legs: [] };
  }
  const verdict = RANK.find((word) => seen.some((s) => s.verdict === word));
  const red = seen.filter((s) => s.verdict === 'failed');
  return { verdict, legs: gate.matrix ? red.map((s) => legOf(gate, s.job)) : [] };
}

/**
 * What is red and in no list: a set-up step, or a whole job (`step: null`) that ended red with no
 * red step. Without them a red run could show no red check.
 */
function unlisted(gates, jobs) {
  const listed = (job, step) => gates.some((g) => g.step === step && jobsOf(g, [job]).length > 0);
  return jobs.flatMap((job) => {
    const red = list(job.steps).filter((step) => isRed(step.conclusion));
    const rows = red.filter((step) => !listed(job, step.name)).map((step) => name(step.name));
    if (red.length === 0 && isRed(job.conclusion)) rows.push(null);
    return rows.map((step) => ({ job: name(job.name), step, verdict: 'failed', legs: [] }));
  });
}

const runOf = (run) =>
  isObject(run)
    ? {
        sha: matching(run.sha, COMMIT),
        conclusion: matching(run.conclusion, WORD),
        startedAt: time(run.startedAt),
        endedAt: time(run.endedAt),
        url: matching(run.url, RUN_URL),
      }
    : null;

/** One half of the answer, judged: its facts for the page, and a row per check. */
function halfOf(half, listAt) {
  const run = half.read === 'ok' ? runOf(half.run) : null;
  const jobs = list(half.jobs);
  const gates = run?.sha ? listAt(run.sha) : null;
  const rows = run
    ? [...(gates ?? []).map((g) => ({ ...g, ...judge(g, jobs) })), ...unlisted(gates ?? [], jobs)]
    : [];
  const how = (...words) => rows.filter((row) => words.includes(row.verdict)).length;
  const red = how('failed', 'missing');
  return {
    rows,
    facts: {
      read: half.read === 'ok' ? 'ok' : 'failed',
      reason: matching(half.reason, WORD),
      state: run ? (run.conclusion === 'success' && red === 0 ? 'green' : 'red') : 'none',
      red,
      notRun: how('not run'),
      listRead: run ? (gates ? 'ok' : 'failed') : null,
      run,
    },
  };
}

const newerOf = (v) =>
  isObject(v)
    ? {
        count: Number.isInteger(v.count) ? v.count : 0,
        newest: ['running', 'cancelled'].includes(v.newest) ? v.newest : null,
      }
    : null;

/** Both halves' rows as one: `main`'s order, then what only production's commit has. */
function checksOf(main, production) {
  const checks = new Map();
  for (const [half, rows] of [
    ['main', main],
    ['production', production],
  ]) {
    for (const { job, step, verdict, legs } of rows) {
      const key = JSON.stringify([job, step]);
      const empty = { main: null, production: null, mainLegs: [], productionLegs: [] };
      const check = checks.get(key) ?? { job, step, ...empty };
      checks.set(key, { ...check, [half]: verdict, [`${half}Legs`]: legs });
    }
  }
  return [...checks.values()];
}

/** The snapshot's `ci`. `listAt(sha)` gives the checks expected at a commit, or null. */
export function ciPart(answer, listAt) {
  if (!isObject(answer) || !isObject(answer.main) || !isObject(answer.production)) return FAILED;
  const main = halfOf(answer.main, listAt);
  const production = halfOf(answer.production, listAt);
  const { state } = answer.production;
  return {
    read: 'ok',
    generatedAt: time(answer.generatedAt),
    main: {
      ...main.facts,
      newer: newerOf(answer.main.newer),
      lastGreen: runOf(answer.main.lastGreen),
    },
    production: {
      ...production.facts,
      commit: matching(answer.production.commit, COMMIT),
      // Without a run, why there is none: a commit nobody checked to the end is never green.
      state: production.facts.run
        ? production.facts.state
        : NO_VERDICT.includes(state)
          ? state
          : 'unknown',
    },
    checks: checksOf(main.rows, production.rows),
  };
}
