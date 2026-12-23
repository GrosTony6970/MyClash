# Ops dashboard slice 7: the Decisions page — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkboxes.

**Goal:** the dashboard, the morning email and the console's bell say who waits for a decision, and since when.

**Architecture:** one `WaitingWorkService` in the API reads ten lists apart; the agent door and the bell
both call it. The run's script turns the door's numbers into every sentence, so the email and the page
say the same words. The page draws; it decides nothing.

**Tech stack:** Postgres function, NestJS + supabase-js, plain Node scripts, the "Data" dashboard page.

**Spec:** `docs/superpowers/specs/2026-12-15-ops-dashboard-design.md`, "Slice 7" (rulings 1614-1620).

## Global constraints

- A list that was not read is `null` / "not read", never 0.
- Numbers and dates only leave the server: no name, reason or id.
- Late = waited **3 full days or more** (`LATE_AFTER_DAYS = 3`, 3 × 24 h), so an age written "3 days" is
  always orange. (The spec said "more than 3 days"; Task 3 corrects its words.)
- Nothing that waits is a problem: no change to the verdict, the subject, the push, the health word.
- `en` + `fr` for every console string. No private detail in a committed file.
- Page: no drawing inside a drawing, none hides itself, `textContent` only; `linkTo` for each link.

## Review focus

1. PostgREST for real: an inner join with dotted filters, and an exact count on a set-returning function,
   give the right numbers (Task 3 runs them against a real PostgREST, not a mock).
2. A slow list must not hold the round: 10 s each, all together (Task 3).
3. No super admin found must not read as "0 safety reports" (Task 5).
4. A viewer must not learn that safety reports exist (Task 4: the field is absent).
5. A run with an old `waiting.json` or none: the page and the email both say "Not read" (Tasks 6, 7).

---

### Task 1: the database function

**Files:** create `packages/db/migrations/0350_fightbook_flags_waiting.sql`,
`packages/db/test/fightbook-flags-waiting-function.test.ts`, `scripts/lib/flags-waiting-probe.mjs`; modify
`scripts/lib/rls-probe-later-checks.mjs`, the header of `scripts/db-rls-probe.mjs` (check 29),
`docs/DATABASE_REVIEW.md`.

**Produces:** `public.fightbook_flags_waiting(p_callers uuid[]) returns table (created_at timestamptz)`.

- [ ] Text test, on the shape of `platform-activity-function.test.ts`: signature, `language sql`,
      `stable`, not `security definer`, pinned search path, `service_role` only. Red, then green.
- [ ] Probe: refused to `anon` and `authenticated`; of seeded reports, only those with no `handled_at`
      shown to every caller; a report about one caller of two is absent; one on a profile merged into a
      caller's is absent; `[]` and `null` give no row; a null inside the array gives no row.

### Task 2: a League asked again starts a new wait

**Files:** modify `apps/api/src/modules/leagues/leagues.service.ts` (`requestTournamentLink`), test in
`leagues.team-link.test.ts`.

- [ ] Test: the upsert's payload holds `created_at` equal to `updated_at`; `reviewTournamentLink` with a
      group alone writes no `created_at`.

### Task 3: `WaitingWorkService`

**Files:** create `apps/api/src/modules/admin/waiting-work.service.ts` + `.test.ts`; provide and export it
in `review-queue.module.ts` and `admin.module.ts` (it needs only the global `SupabaseService`).

**Produces:**

```ts
export const LATE_AFTER_DAYS = 3;
export const WAITING_LISTS = [
  'deletions', 'exchangeEdits', 'clubs', 'leagueTournaments', 'leagueMemberships',
  'profileClaims', 'penaltyRulesets', 'scoringRulesets', 'safetyReports', 'dataFindings',
] as const;
export type WaitingListId = (typeof WAITING_LISTS)[number];
export interface WaitingList { id: WaitingListId; count: number | null; oldest: string | null; late: number | null }
/** `callers`: who must be allowed to see each safety report; empty = that list is not read. */
read(ids: readonly WaitingListId[], options: { callers: readonly string[]; lateAt?: Date }): Promise<WaitingList[]>
```

- [ ] Tests assert, per list, the table, the select string, each filter and the date column of finding 1's
      table; the rpc's name and argument; `lateAt` adds one request with `lte(date, lateAt - 3 days)`;
      `dataFindings` asks once and has no `oldest`; an error, a throw and a 10 s silence each give `null`
      beside nine good lists; no callers gives `null` with no request.
- [ ] Run it against a real Postgres + PostgREST in throwaway containers, on a seeded database, and
      compare each count with what its console service lists. Record the result in the spec.

### Task 4: the bell

**Files:** modify `notifications-summary.service.ts`, `.controller.ts`, their test, `review-queue.service.ts`
(+ test: `countPending` goes), `apps/web-admin/src/hooks/useNotificationsSummary.ts`,
`src/components/SuperAdminShell.tsx`, `admin-nav.ts`, `packages/i18n/src/messages/{en,fr}/admin.ts`,
`packages/api-client/src/generated/schema.ts`; create `src/components/NotificationBell.tsx` (moved out of the
shell, which is near its line cap) + test.

**Produces:**

```ts
export type BellSource = 'reviewQueue' | 'profileClaims' | 'rulesetSharing' | 'safetyReports'
  | 'aiFindings' | 'broadcastFailures' | 'aiScanCrashes';
export type NotificationsSummary = Partial<Record<'safetyReports', number | null>> &
  Record<Exclude<BellSource, 'safetyReports'>, number | null> & { notRead: BellSource[]; total: number };
getSummary(caller: { userId: string; role: PlatformRole }): Promise<NotificationsSummary>
```

- [ ] API tests: the sums; one failed list of five gives the partial sum and `notRead: ['reviewQueue']`;
      all five failed gives `null`; a viewer and a platform admin get no `safetyReports` key, not even in
      `notRead`; a super admin's own id is the only caller.
- [ ] Bell tests: "?" on the closed bell at total 0 with something unread; the number otherwise; a row not
      read whole; "All clear" only when all was read; the two new counts in the side menu.

### Task 5: the door

**Files:** create `apps/api/src/modules/ops-agent/agent-waiting.service.ts`, `mask-waiting.ts`, one test;
modify the controller (+ test), the module, `ops-agent.http.test.ts`, `public-routes.test.ts` (18 routes),
`route-authz.test.ts`, the generated client.

**Produces:** `GET /ops-agent/waiting` → `{ generatedAt, lateAfterDays, lists: { id, count, oldest, late }[] }`,
always ten lists, in `WAITING_LISTS` order.

- [ ] Tests: the callers are each `super_admin` row; a failed read or no row gives `safetyReports: null`
      and nine lists; the mask passes no other field; a negative or half number is `null`.

### Task 6: the run, the snapshot and the email

**Files:** create `.claude/skills/myclash-ops/dashboard-waiting.mjs`, `decisions.mjs`,
`scripts/ops-skill-decisions.test.mjs`, `scripts/lib/ops-waiting-fixture.mjs`; modify `door.mjs`,
`dashboard-snapshot.mjs`, `report-html.mjs`, `SKILL.md` (§3, §4, §5, §9), the tests that pin those lists.

**Produces:**

```js
waitingPart(answer, adminBase); // → { read: 'failed' } or { read: 'ok', generatedAt, headline, count, late,
//   rows: [{ id, label, count, days, late, who, page, href }], findings, findingsHref, empty: [label], notRead: [label] }
decisionLines(part); // → string[], the email's section
isLateLine(line); // → boolean, shared with report-html.mjs
```

- [ ] Tests: each sentence of spec G, singular and plural, "today", 1 day, 3 days late, 2 days not late;
      one list, all lists and the route not read; findings only; no findings; longest wait first.
- [ ] `node decisions.mjs <dir>` prints the lines and exits 0 in every case, a missing folder included.
- [ ] `report-html.mjs`: thirteen sections, `Decisions` after `Verdict`; a late first line is orange.

### Task 7: the page

**Files:** modify `dashboard/index.html`, `dashboard/mc.css`, `scripts/lib/ops-dashboard-page-harness.mjs`;
create `scripts/ops-skill-dashboard-decisions-page.test.mjs`.

- [ ] `#decisions` after Overview; `nav-decisions` badge (count, orange when late, "?" when nothing was
      read); the table; the findings' line; the small lines; the fixed line on safety reports; the two
      sentences of the Overview.
- [ ] Tests as the spec's Verification lists them; then a local render at 1440, 1100 and 420 px (dark) and
      1440 px (light).

### Task 8: docs, review, gates

- [ ] `ARCHITECTURE.md`, `OPS_AGENT.md`, `SECURITY_POSTURE.md`; the spec's Done line.
- [ ] Break every guard in turn: each break turns a test red.
- [ ] A fresh whole-slice review; one fix pass; delete this plan; the full gate chain and the six database
      probes; push the branch.
