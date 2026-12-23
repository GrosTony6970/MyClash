/**
 * The door's `activity` and `ci` answers for the ops dashboard's tests (slice 6), and the list of
 * checks they are judged by. Invented figures; the shapes are the masks' own
 * (`apps/api/src/modules/ops-agent/mask-activity.ts`, `mask-ci.ts`).
 */

/** Twelve weeks, the oldest first: `weeks({ 11: 34 })` is 34 in the last 7 days and 0 before. */
export const weeks = (filled = {}) => Array.from({ length: 12 }, (_, i) => filled[i] ?? 0);

export const ACTIVITY = {
  // In time with the harness's snapshot, built 2026-12-15 05:10 UTC.
  generatedAt: '2026-12-15T05:08:00.000Z',
  since: '2026-02-01T09:00:00.000Z',
  weeks: {
    registrations: weeks({ 7: 41, 8: 66, 9: 38, 10: 12, 11: 34 }),
    accounts: weeks({ 8: 31, 11: 17 }),
    organizations: weeks({ 7: 2, 11: 1 }),
    events: weeks({ 7: 2, 11: 1 }),
    tournaments: weeks({ 7: 5, 11: 2 }),
    matches: weeks({ 9: 212, 11: 112 }),
    exchanges: weeks({ 9: 1480, 11: 760 }),
  },
  activePeople: 18,
  announcements: { recipients: 214, undelivered: 12 },
  ai: {
    platform: { costEur: 4.2, calls: 61, failedCalls: 2 },
    others: { costEur: 0.3, calls: 4, failedCalls: 0 },
  },
  totals: { organizations: 9, events: 14, tournaments: 31, accounts: 312, fighters: 1240 },
};
export const activityWith = (change) => {
  const answer = structuredClone(ACTIVITY);
  change(answer);
  return answer;
};

export const MAIN = 'a'.repeat(40);
export const PRODUCTION = 'b'.repeat(40);

/** A job whose steps are `[name, conclusion]` pairs, a bare name being a green step. */
export const job = (name, steps, conclusion = 'success') => ({
  name,
  conclusion,
  steps: steps.map((s) =>
    Array.isArray(s) ? { name: s[0], conclusion: s[1] } : { name: s, conclusion: 'success' },
  ),
});

/** A `gates.ts` with these checks, as the real file writes them. */
export const gatesSource = (gates) =>
  [
    'export interface CiGate { job: string; step: string; matrix?: true }',
    'export const CI_GATES: readonly CiGate[] = [',
    ...gates.map(
      ({ job: name, step, matrix }) =>
        `  { job: '${name}', step: '${step}'${matrix ? ', matrix: true' : ''} },`,
    ),
    '] as const;',
    "export const CI_PLUMBING_STEPS: readonly string[] = ['Install'];",
  ].join('\n');

export const GATES = [
  { job: 'Lint', step: 'Lint all workspaces' },
  { job: 'Lint', step: 'Check formatting' },
  { job: 'Test', step: 'Run tests' },
  { job: 'Image scan', step: 'Scan production image', matrix: true },
];
export const SITE_LEG = 'Image scan (web-marketing, apps/web-marketing/Dockerfile)';
export const API_LEG = 'Image scan (api, apps/api/Dockerfile)';
export const greenJobs = () => [
  job('Build shared packages', ['Install', 'Build packages']),
  job('Lint', ['Install', 'Lint all workspaces', 'Check formatting']),
  job('Test', ['Install', 'Run tests']),
  job(API_LEG, ['Scan production image']),
  job(SITE_LEG, ['Scan production image']),
];

const runOf = (sha, conclusion, day) => ({
  sha,
  conclusion,
  startedAt: `2026-12-${day}T21:16:06.000Z`,
  endedAt: `2026-12-${day}T21:39:41.000Z`,
  url: `https://github.com/owner/repo/actions/runs/${day}`,
});
export const GREEN_RUN = runOf(MAIN, 'success', 14);
const PRODUCTION_RUN = runOf(PRODUCTION, 'failure', 11);

/** `main` green, and production's commit with one red image scan, as on 2026-12-23. */
export const ciAnswer = ({ main = {}, production = {} } = {}) => ({
  generatedAt: '2026-12-15T05:08:30.000Z',
  main: {
    read: 'ok',
    reason: null,
    run: GREEN_RUN,
    jobs: greenJobs(),
    newer: null,
    lastGreen: GREEN_RUN,
    lastGreenRead: 'ok',
    ...main,
  },
  production: {
    read: 'ok',
    reason: null,
    commit: PRODUCTION,
    state: 'checked',
    run: PRODUCTION_RUN,
    jobs: greenJobs().map((j) =>
      j.name === SITE_LEG ? job(SITE_LEG, [['Scan production image', 'failure']], 'failure') : j,
    ),
    ...production,
  },
});
/** `main` red, with these jobs in place of the green ones. */
export const redMain = (jobs, extra = {}) =>
  ciAnswer({ main: { run: runOf(MAIN, 'failure', 14), jobs, ...extra } });
