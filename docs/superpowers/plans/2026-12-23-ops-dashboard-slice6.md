# Ops dashboard slice 6 (Activity and CI pages) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two new dashboard pages: "is MyClash being used?" and "is `main` green, and what am I about to replace?".

**Architecture:** One database function answers every use figure. Two agent-door reads hand over facts (`activity`, `ci`), masked field by field. The run's plain Node scripts judge CI with the check list of each run's own commit, and the page draws the snapshot.

**Tech Stack:** Postgres 17 (plpgsql), NestJS, plain Node (no dependency), the dashboard's one HTML file, node:test and vitest.

**Spec:** `docs/superpowers/specs/2026-12-15-ops-dashboard-design.md`, section "Slice 6". It holds the rulings (1606-1613), the counting rules and the wording; this plan does not repeat them.

## Global Constraints

- Numbers only leave the server: no name of an organization, an Event or a person; no GitHub text.
- A figure that was not read is `null` ("not read"), never 0.
- A failed read of either file is a note; the Overview, the health word, the verdict and the email do not change.
- Plain Node in `.claude/skills/myclash-ops/` (no `node_modules` in the cloud clone). A file stays under 400 lines, a function under 50.
- The page: fixed text in the HTML, `textContent` only, no drawing inside a drawing, none that hides itself.
- Each guard is broken once and its test seen red, with the same number of tests collected.

## Review Focus

- An empty platform just after a wipe: one partial week, `since` today, all figures 0 → "Quiet", not an error, no bar drawn for the 11 older weeks.
- A run of `main` in which a shared build failed → one red row and one "never started" line, not 33 red checks.
- Production's commit was never fully checked (cancelled) → "not fully checked", never "green".
- GitHub answers, but its budget is gone half-way → `main` readable, production "not read".
- A dashboard opened before the redeploy (no `activity`, no `ci` in the snapshot) → both pages say "Not read", no page error.

---

### Task 1: The mark on what a deploy makes, and `platform_activity`

**Files:**

- Create: `packages/db/migrations/0348_platform_activity.sql` (renumber to max + 1 at the merge)
- Modify: `scripts/bootstrap-super-admin.mjs`, `scripts/create-demo-org.mjs` (+ their tests)
- Modify: `packages/db/fixtures/supabase-baseline.sql` (`auth.users.last_sign_in_at`; `auth.sessions (id, user_id, created_at, refreshed_at timestamp)`)
- Create: `scripts/lib/platform-activity-probe.mjs`, registered in `scripts/lib/rls-probe-later-checks.mjs`
- Create: `packages/db/test/platform-activity-function.test.ts`

**Interfaces — Produces:** `organizations.made_by_deploy boolean not null default false`;
`public.platform_activity(p_now timestamptz) returns jsonb`:

```json
{
  "since": "2026-12-18T21:16:06.000000+00:00",
  "weeks": {
    "registrations": [0],
    "accounts": [0],
    "organizations": [0],
    "events": [0],
    "tournaments": [0],
    "matches": [0],
    "exchanges": [0]
  },
  "activePeople": 0,
  "announcements": { "sent": 0, "failed": 0 },
  "ai": {
    "platform": { "costEur": 0, "calls": 0, "failedCalls": 0 },
    "others": { "costEur": 0, "calls": 0, "failedCalls": 0 }
  },
  "totals": { "organizations": 0, "events": 0, "tournaments": 0, "accounts": 0, "fighters": 0 }
}
```

- [ ] The probe first (`platformActivityFailures(tx)`, sentences): refused to `anon` and to a signed-in user; the seeded set of the spec's verification, each figure exact. Run on a disposable Postgres 17: red, the function is missing.
- [ ] The migration, on 0217's model (`plpgsql`, comment why). One helper array: week index = `floor((p_now - at) / interval '7 days')`, kept in 0..11 with `at <= p_now`.
- [ ] Both deploy scripts set the mark on insert and on an existing row; tests assert the SQL and its argument.
- [ ] The text test (rights, path, grants, argument). Probe green; replay green.
- [ ] `auth-probe` on production's images: created before GoTrue boots, answers after.
- [ ] Commit `feat(db): platform_activity counts the use of MyClash in one call`.

### Task 2: `GET /ops-agent/activity`

**Files:** Create `apps/api/src/modules/ops-agent/agent-activity.service.ts`, `mask-activity.ts` (+ tests); modify the controller, the module, the door's walls, the generated client.

**Interfaces — Produces:** `AgentActivityService.read(now?: Date): Promise<AgentActivityDto>`; `maskActivity(answer: unknown, now: Date): AgentActivityDto` = `generatedAt` + the shape of Task 1, each leaf `| null`, each week list `number[] | null`.

- [ ] Tests: the RPC's name and `{ p_now }` argument; a database error is a 503 with code `ACTIVITY_UNREADABLE`; an extra field never passes; 11 numbers, a negative, a text → `null`; `since` through `toISOString()` (PostgREST writes `+00:00`); a cost keeps its cents.
- [ ] Implement; walls and `pnpm openapi:emit && pnpm openapi:client`.
- [ ] Commit `feat(ops): the agent door reads the use figures`.

### Task 3: `GET /ops-agent/ci`

**Files:** Modify `admin/ci-health/github.ts`; create `ops-agent/agent-ci.service.ts`, `ops-agent/mask-ci.ts` (+ tests); controller, module, walls, client.

**Interfaces — Produces:**

- `GithubError extends Error { reason: 'timeout' | 'rate_limited' | 'refused' | 'unreachable' }`; `GithubRun` gains `status: string | null` and `updatedAt: string | null`; `GithubClient.recentRuns(branch)` (`event=push&per_page=30`), `GithubClient.runsForCommit(sha)` (`head_sha=…&event=push&per_page=10`).
- `AgentCiDto`:

```ts
interface AgentCiRunDto {
  sha: string;
  conclusion: string | null;
  startedAt: string | null;
  endedAt: string | null;
  url: string | null;
}
interface AgentCiJobDto {
  name: string;
  conclusion: string | null;
  steps: { name: string; conclusion: string | null }[];
}
interface AgentCiDto {
  generatedAt: string;
  main: {
    read: 'ok' | 'failed';
    reason: Reason | null;
    run: AgentCiRunDto | null;
    jobs: AgentCiJobDto[] | null;
    newer: { count: number; newest: 'running' | 'cancelled' | null } | null;
    lastGreen: AgentCiRunDto | null;
  };
  production: {
    read: 'ok' | 'failed';
    reason: Reason | null;
    commit: string | null;
    state: 'checked' | 'cancelled' | 'running' | 'none' | 'unknown';
    run: AgentCiRunDto | null;
    jobs: AgentCiJobDto[] | null;
  };
}
```

- [ ] Tests by the spec's list; a run's `url` kept only when it matches `https://github.com/<owner>/<repo>/actions/runs/<digits>`; when both halves are the same run, its jobs are asked for once; the console's sentences are unchanged (its own test stays green).
- [ ] Implement; walls; client. Commit `feat(ops): the agent door reads the CI runs of main and of production`.

### Task 4: The run and the snapshot

**Files:** Modify `door.mjs`, `dashboard-snapshot.mjs`, `SKILL.md`; create `dashboard-activity.mjs`, `dashboard-ci.mjs`; tests `scripts/ops-skill-dashboard-activity.test.mjs`, `scripts/ops-skill-dashboard-ci.test.mjs`; fixture `scripts/lib/ops-activity-fixture.mjs`.

**Interfaces — Produces:**

- `activityPart(answer)` → `{ read: 'ok', … }` or `{ read: 'failed' }`.
- `gatesOf(source: string): { job, step, matrix }[] | null`; `ciPart(answer, listAt: (sha) => string | null)` → `{ read, main, production, checks: { job, step, main, production }[], listRead: { main, production } }`, `main` and `production` each with `red` (failed + missing), `notRun`, and the door's run facts; a verdict is `passed | failed | cancelled | skipped | not run | missing | null` (null: that half was not read or does not list it).
- [ ] Tests by the spec's list, the equality with `AdminCiHealthService.collect()` among them.
- [ ] Implement. Commit `feat(ops): the snapshot says who uses MyClash and which checks are red`.

### Task 5: The two pages

**Files:** Modify `dashboard/index.html`, `dashboard/mc.css`; tests `scripts/ops-skill-dashboard-activity-page.test.mjs`, `scripts/ops-skill-dashboard-ci-page.test.mjs`; the page's "fields the page reads" list.

- [ ] Tests first (the spec's page list and this plan's Review Focus), then the calcs and drawings.
- [ ] Local render at 1440, 1100, 420 px (dark) and 1440 px (light); every page 0 overflow at 420 px.
- [ ] Commit `feat(ops): the Activity page and the CI page (rulings 1606-1613)`.

### Task 6: Close

- [ ] Falsify every guard; a fresh whole-slice review (`code-architecture-reviewer`); one fix pass.
- [ ] Docs (spec H), Done lines in the spec, this plan deleted. Full gate chain; read the verdict; only then push the branch.
