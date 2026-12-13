# Referees and timetable for bouts without names — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a name enters a bout, a referee who now has to fight is replaced and told; bouts without names get a timetable that uses every piste.

**Architecture:** Two database triggers note each new name in `bout_name_arrivals`, so no writer can forget. The worker reads the notes every 5 s, keeps those that are still true, asks the one checker which duties clash with the bouts the name entered, picks a free referee with the existing engine, and swaps the duty through one SQL function. The swap stores what it did in the same transaction, so a failure after it never leaves anybody untold. The scheduler gets one key per unknown side and an explicit "waits for its feeder bouts".

**Tech Stack:** Postgres 17 (triggers, plpgsql), NestJS worker, `@myclash/rulesets` scheduling, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-referees-without-names-design.md`

## Where this stands

```text
 timetable      the notes        the judgement       the swap         told        proof
 [1]        ─►  [2]─►[3]    ─►   [4]─►[5]─►[6]  ─►   [7]─►[8]    ─►   [9]─►[10] ─► [11]─►[12]
```

## Global Constraints

- Hard rule 3: no door a pad waits on awaits anything new. The only new work in its path is the trigger's one insert.
- Hard rule 8: only a fight removes a referee. Availability, Workshop, rest, cap, two roles and two duties at once never do.
- Only a person the checker calls `fine` is put in.
- Only a NAME starts a replacement. A bout that gets or changes its time shows the clash in red, as today (operator, 2026-12-13).
- Hard rule 4: the new tables enable RLS, have no policy, and are revoked by name from `anon` and `authenticated`; the new functions are closed to `anon` and `authenticated` by name and granted to `service_role`.
- Every text in `en` and `fr`. French: « arbitre », « plan d'arbitrage », « piste ».
- No id in a notice, a log sentence for people, or a screen.
- Next free migration is `0311` (max on `origin/main` is `0310`); read it again before each migration.
- After a migration: replay on Postgres 17 (`C:\Users\Tony\.claude\plans\wizard-tools\db-probes.sh <out>`, Docker up).
- One task = one commit. Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`, read `summary.txt`, then commit. The full chain runs once, before the push.
- `assignment-board.service.ts` (2420 lines) and `programme.service.ts` are in the complexity ledger: new logic goes in new files; re-point the ledger only after reading the diff.

## Review Focus

1. **A name that entered a bout and left it again** before the worker read the note (a corrected result, a reserve put back, a member removed). The note is no longer true: her duty stays (Task 8).
2. **A seat edit remakes every bout of a Pool**, so every member's name "arrives" again. A referee the organiser confirmed over "own Pool" for that Pool must stay (Task 4).
3. **The worker stops between a swap and its messages.** The next scan finds no clash any more, yet everybody must be told, once (Tasks 7 to 9).
4. **A referee or an organiser with no account.** The swap still happens; nobody is told, and the log says so without an id (Task 9).
5. **An archive restored into a live Event.** Its own bouts write notes; they must not move its referees, nor drop the notes of the Event's other Tournaments (Task 3).

---

### Task 1: Bouts without names run side by side, after the bouts that feed them

**Files:**

- Modify: `apps/api/src/modules/schedule/match-scheduler.ts:18-41, 45-90, 336-367`
- Create: `apps/api/src/modules/schedule/bracket-feeders.ts`
- Modify: `apps/api/src/modules/programme/programme.service.ts` (`BracketMatchRow` 136, `loadBracketCoords` 2196, `loadBracketMatches` 2261, the two `scheduleMatches` calls 1137 and 1777)
- Modify: `docs/ARCHITECTURE.md:7404` ("Nobody fights twice at once")
- Test: `apps/api/src/modules/schedule/match-scheduler.unknown-sides.test.ts`, `apps/api/src/modules/schedule/bracket-feeders.test.ts`, the existing programme tests, and `match-scheduler.test.ts:677-702`, which pins the shared key and must say the new one

**Interfaces:**

- Produces: `schedulerSides(bout: { id: string; … })` now answers `unknown:<bout id>:red` / `unknown:<bout id>:blue` for a side with no name. `UNKNOWN_SIDE` is deleted.
- Produces: `SchedulerMatch.fedBy?: readonly string[]`, the ids of the bouts of this run whose winner or loser takes a side here.
- Produces: `feedersOf(slots: readonly FeederSlot[], shape: { type: string; config: PhaseConfig }): Map<string, string[]>` keyed by bout id, with `FeederSlot = { matchId: string; round: number; position: number; sourceARef: string | null; sourceBRef: string | null }`. It builds each slot's own ref with `buildSelfRef` (`phases/bracket-refs.ts`) and matches `winner of {ref}` / `loser of {ref}`. A ref that names no bout of the run is left out.
- Produces: "Generate programme" hands `wbRounds` and `lbRounds` to the scheduler, as the re-fan does. Without them a double elimination is grouped as a single one and runs on one piste.
- Changes: with `bracket-branch`, the bouts of all units are placed in round order (then unit, then position), each on its own unit's piste. A play-in can sit in a later unit than the bout it feeds (12 Fighters, 4 pistes: `R1P1` waits for `R0P4`), and unit by unit it would be placed too late to wait for. The order on one piste does not change.

- [ ] **Step 1: Write the failing tests**

```ts
// match-scheduler.unknown-sides.test.ts — 10-minute bouts, no transition, start 09:00Z
it('places two nameless bouts on two pistes at the same time', () => {
  // poolAffinity 'off', two bouts with schedulerSides of null sides, two pistes
  expect(startsOf(result)).toEqual(['09:00', '09:00']);
});
it('places a semi-final after both of its quarter-finals, on whatever piste', () => {
  // 8 Fighters, bracket-branch, 4 pistes, no names. Quarter-final 1 lasts 30 minutes and piste 2 is
  // busy until 09:20: with equal lengths and free pistes the order holds by accident.
  for (const semi of semis) for (const qf of semi.fedBy) expect(startOf(semi.id)).toBeGreaterThanOrEqual(endOf(qf));
});
it.each(BRACKETS)('%s: every bout starts after the bouts that feed it, with 1 to 8 pistes', …);
// BRACKETS: singleElimBracket and doubleElimBracket of 4, 5, 8, 12, 16, 32 (play-ins included), each with
// lengths 5 + (index × 7 % 25) minutes, and with piste 2 busy for 60 minutes
it('lays the first round of 16 nameless Fighters four at a time on four pistes', …);
it('two prepared Pools on two pistes start together', …); // strict affinity, null sides
it('gives bouts that all have names the same times as before', …); // 3 Pools, and a Swiss round: inline snapshot taken on the old code
```

And through `ProgrammeService.generate`: a double elimination of 8 on 4 pistes uses 4 pistes; the select strings of `bracket_slots` and `phases` hold the new columns.

- [ ] **Step 2: Run them**

Run: `cd apps/api && npx vitest run src/modules/schedule/match-scheduler.unknown-sides.test.ts src/modules/schedule/bracket-feeders.test.ts`
Expected: FAIL; the first test answers `['09:00', '09:10']`, and `bracket-feeders` does not exist. The snapshot of the named bouts passes: it was taken on this code.

- [ ] **Step 3: Implement.** In the placement loop, `start` is also at least the end of every `fedBy` bout of this run (a `Map<string, number>` of ends). `loadBracketCoords` also selects `source_a_ref, source_b_ref`; `loadBracketMatches` also selects `config_json` of its phases; `loadBracketShape` also returns the phase's type and config for the re-fan.

- [ ] **Step 4: Prove each rule carries the order.** Remove the `fedBy` line: the semi-final test and the sweep go red. Restore with `git restore`. Place unit by unit again: the 12-Fighter case of the sweep goes red. Restore.

- [ ] **Step 5: Run** `npx vitest run src/modules/schedule src/modules/programme` → PASS, then `npx tsc --noEmit -p .` → no output.

- [ ] **Step 6: Commit** `fix(schedule): bouts without names run side by side, each after the bouts that feed it`

### Task 2: One owner for a timed scan

**Files:**

- Create: `apps/api/src/common/timed-scan.ts`, `apps/api/src/common/timed-scan.test.ts`
- Modify: `apps/api/src/modules/matches/match-auto-lock.service.ts:36-130`

**Interfaces:**

- Produces:

```ts
export interface TimedScanOptions {
  name: string;
  everyMs: number;
  stopWaitMs?: number;
  logger: Pick<Logger, 'log' | 'warn'>;
}
export class TimedScan {
  constructor(options: TimedScanOptions, run: (stopping: () => boolean) => Promise<unknown>);
  start(): void;
  /** onModuleDestroy: no new scan, and `stopping()` answers true. */
  stop(): void;
  /** beforeApplicationShutdown: waits for the scan in flight, at most `stopWaitMs` (30 000) after `stop`. */
  settled(): Promise<void>;
}
```

- [ ] **Step 1: Write the failing tests** (fake timers): one scan at a time and a skipped tick warns with its seconds; a run that rejects is a warning and the next tick runs; `stop` makes `stopping()` true; `settled` resolves with the scan in flight, and after 30 s without it with a warning.
- [ ] **Step 2: Run** `npx vitest run src/common/timed-scan.test.ts` → FAIL, no such file.
- [ ] **Step 3: Move** the timer, tick and stop code of `MatchAutoLockService` there, its comments with it. The service keeps `start()`, `runOnce()`, `onModuleDestroy()` and `beforeApplicationShutdown()`, which call the scan. No behaviour changes.
- [ ] **Step 4: Run** `npx vitest run src/common/timed-scan.test.ts src/modules/matches src/workers/worker-role.test.ts` → PASS, with no edit to the auto-lock tests except an import.
- [ ] **Step 5: Commit** `refactor(api): the timed scan of the auto-lock has its own file`

### Task 3: The database notes each new name

**Files:**

- Create: `packages/db/migrations/0311_bout_name_arrivals.sql`, `packages/db/test/bout-name-arrivals.test.ts`
- Create: `scripts/lib/name-arrivals-probe.mjs`; modify `scripts/db-cascade-probe.mjs`, `scripts/README.md`
- Modify: `apps/api/src/modules/exports/archive.tables.ts` (`ARCHIVE_EXCLUDED_TABLES`), `apps/api/src/modules/exports/archive.service.ts:513`, the subject-export exclusion list (its test scans for person columns)
- Modify: `scripts/db-cascade-probe.mjs:145` (`EXPECTED_CHECKS`, and its closing sentence), `scripts/lib/rls-probe-tables.mjs` (`VERDICTS`, `API_ONLY_WRITES`, a seeded row), `docs/DATABASE_REVIEW.md`
- Test: `apps/api/src/modules/exports/archive-name-arrivals.test.ts`

**Interfaces:**

- Produces the table, read by Task 7:

```sql
create table if not exists public.bout_name_arrivals (
  id              bigint generated always as identity primary key,
  event_id        uuid not null references public.events (id) on delete cascade,
  match_id        uuid references public.matches (id) on delete cascade,
  registration_id uuid references public.registrations (id) on delete cascade,
  team_id         uuid references public.teams (id) on delete cascade,
  person_id       uuid references public.persons (id) on delete cascade,
  attempts        integer not null default 0,
  -- Not read before: a Swiss round gets its times a moment after its names, and a failed check waits
  -- longer each time.
  next_try_at     timestamptz not null default now() + interval '10 seconds',
  -- A side that got a name, or a member who joined a team.
  constraint bout_name_arrivals_shape check (
    (match_id is not null and num_nonnulls(registration_id, team_id) = 1 and person_id is null)
    or (match_id is null and registration_id is null and team_id is not null and person_id is not null))
);
```

plus an index on `next_try_at`, one on `event_id` and one on each foreign key, RLS enabled, no policy.

- Trigger `note_bout_names` AFTER INSERT OR UPDATE OF the four side columns ON `matches` FOR EACH ROW WHEN (`new.status = 'scheduled'`): one row per non-null new side that is not one of the OLD sides (INSERT: every non-null side). The Event comes from phase → Tournament.
- Trigger `note_team_member` AFTER INSERT ON `team_slots` FOR EACH ROW WHEN (`new.person_id is not null`). `replace_team_members` (0304) inserts only rows it did not keep, so a saved roster with no change writes nothing.
- Both functions: `security invoker`, `search_path = public, pg_catalog`, execute revoked from `public, anon, authenticated`, granted to `service_role`. The migration reads `pg_trigger` back, as `0290` does, and ends with `notify pgrst, 'reload schema'`.

- [ ] **Step 1: Write the failing tests.** `bout-name-arrivals.test.ts` pins the RLS line, the absence of a policy, the WHEN clauses and the revokes. `archive-name-arrivals.test.ts`: a restore deletes the notes of ITS new rows after each inserted piece of `matches` and of `team_slots`, by id, never by Event, so none is 10 s old before its referees come in (Review Focus 5).
- [ ] **Step 2: Write the probe** on the cascade probe's committed seed, in a transaction it rolls back. It asserts the number of notes after each act: a placeholder bout inserted 0; a side set 1; the other side set 1; `swap_exchange_sides`' colour swap 0; a side cleared 0; the same side written again 0; a completed bout's side set 0; an inserted bout with two names 2; a roster saved unchanged 0; a member added 1; a member moved to another seat 1 (`replace_team_members` writes her row again: she is checked again, and an own Pool confirmed by hand stays, Task 4); `anon` and `authenticated` refused on the table.
- [ ] **Step 3: Run** the two test files → FAIL, then write the migration, the registries and the restore's delete.
- [ ] **Step 4: Run** `db-probes.sh <out>` → replay `STATUS=0`, every probe green. Delete the "not one of the OLD sides" condition: the probe's colour swap goes red. Restore.
- [ ] **Step 5: Run** `npx vitest run src/modules/exports src/modules/privacy` in `apps/api`, `npx vitest run` in `packages/db`, `pnpm db:review` → PASS.
- [ ] **Step 6: Commit** `feat(db): a note is written when a name enters a bout or a team (migration 0311)`

### Task 4: Which duties a new name takes away

**Files:**

- Create: `apps/api/src/modules/referees/clashing-duties.ts`, `apps/api/src/modules/referees/clashing-duties.test.ts`

**Interfaces:**

- Consumes: `RefereeVerdict`, `RefereeTarget`, `StoredRefereeReason` (`@myclash/rulesets` scheduling).
- Produces:

```ts
/** A Global Person, and the bouts her name just entered. */
export interface Arrival {
  personId: string;
  matchIds: ReadonlySet<string>;
}
/** One existing duty: the rows it is stored in, what it covers, the checker's verdict on it. */
export interface JudgedDuty {
  rowIds: string[];
  personId: string;
  target: RefereeTarget;
  verdict: RefereeVerdict;
  stored: readonly StoredRefereeReason[];
  /** 'waiting': every live bout it covers is `scheduled`. 'over': all are completed or voided. */
  progress: 'waiting' | 'started' | 'over';
}
export type ClashCause = 'fights-in-it' | 'fights-then';
export interface ClashingDuty extends JudgedDuty {
  cause: ClashCause;
}
export function clashingDuties(
  duties: readonly JudgedDuty[],
  arrivals: readonly Arrival[],
): ClashingDuty[];
```

The rule, for a duty of a person with an arrival:

| Duty                                                                                               | Answer         |
| -------------------------------------------------------------------------------------------------- | -------------- |
| covers one of the arrived bouts, one duty per bout (`target.scope = 'match'`)                      | `fights-in-it` |
| covers one of them as the whole Pool's crew, and `stored` has no `own_pool` with that Pool's label | `fights-in-it` |
| the verdict holds `fights_overlap` against one of the arrived bouts                                | `fights-then`  |
| its `progress` is `over`, whatever the rest                                                        | left alone     |
| anything else                                                                                      | left alone     |

- [ ] **Step 1: Write the failing tests**, one per row, plus: `fights_overlap` against a bout that is NOT an arrival → left alone; `outside_availability`, `teaches_overlap`, `referees_overlap`, `rest` → left alone; the own-Pool switch off (no `own_pool` in the verdict) and a whole-Pool crew → still `fights-in-it`; `own_pool` confirmed for this Pool → left alone, confirmed for another Pool → `fights-in-it` (Review Focus 1); `progress` is carried through, and a Pool that finished early is left alone in silence.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, pure, under 60 lines. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(referees): which duties a person loses when her name enters a bout`

### Task 5: A Swiss round takes the Swiss staffing in "Auto-assign"

A fault of today, found by the review: the preview reads the Pool slots for a Swiss unit
(`assignment-board.service.ts:1929-1931`), while the board reads the Swiss ones (`slotsForKind`, :314).

**Files:** modify `apps/api/src/modules/referees/assignment-board.service.ts`; test `apps/api/src/modules/referees/assignment-board.swiss-staffing.test.ts`.

- [ ] **Step 1: Write the failing test:** Pools staffed with 1 place, Swiss with 2: the preview of a Swiss unit fills 2 and says nothing of a third. A unit whose Tournament has no staffing keeps the engine's default slots.
- [ ] **Step 2: Run** → FAIL (1 place). **Step 3: Implement** with `slotsForKind`. **Step 4: Run** `npx vitest run src/modules/referees` → PASS.
- [ ] **Step 5: Commit** `fix(referees): auto-assign staffs a Swiss round with the Swiss places, not the Pool ones`

### Task 6: A free referee for one duty

**Files:**

- Create: `apps/api/src/modules/referees/free-referee.ts`, `apps/api/src/modules/referees/free-referee.test.ts`
- Modify: `apps/api/src/modules/referees/assignment-board.service.ts` (`existingDuties` 1115-1165, `previewFromContext` 1914-1975)

**Interfaces:**

- Produces, pure:

```ts
export interface FreeRefereeAsk {
  target: Omit<RefereeTarget, 'role'>;
  label: string;
  /** The role of the one who leaves. The board shows one row per unit and role: another role would hide one. */
  role: string;
  candidates: readonly RefereeCandidate[];
  /** Who already referees a bout THIS duty covers, or is on the whole Pool's crew. */
  seated: ReadonlySet<string>;
  settings: AssignmentSettings;
  rules: EngineRules;
  /** Every duty of the Event on ANOTHER unit: the workload the engine balances. */
  elsewhere: readonly PriorAssignment[];
}
export function freeReferee(ask: FreeRefereeAsk): { personId: string } | null;
```

- Produces on `AssignmentBoardService`:

```ts
/** The first duty of `arrivals` to act on, judged on the Event as it is now; null when none is left. */
nextClash(eventId: string, arrivals: readonly Arrival[], handled: ReadonlySet<string>): Promise<ClashPlan | null>;
export interface ClashPlan {
  rowIds: string[]; unitName: string; cause: ClashCause;
  leaving: { personId: string; role: string };
  /** 'started': nothing is written. Null: nobody is free. */
  taking: { personId: string; dutyRowIds: string[] } | 'started' | null;
}
```

`handled` holds row ids already refused or left, so a started duty is told once and not found again.

- [ ] **Step 1: Write the failing tests for `freeReferee`:** the best rating wins; a Discouraged candidate is never taken; someone in `seated` is not taken, whatever her role; in a Pool staffed bout by bout, the referee of ANOTHER bout of the Pool is taken; a unit that still holds another referee in the same role is no obstacle (the engine would skip the slot if that referee were passed as a prior); only the leaving role is filled, also when the new person has a better rated one; duties elsewhere count in the workload and as clashes; nobody free → null.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** over `assignReferees` with one `PoolSlot` whose only slot allows `[ask.role]`, the candidates without `seated`, and `elsewhere` as the priors.
- [ ] **Step 4: Write the failing tests for `nextClash`** on the board's existing fixtures: the rows of a Swiss crew come together in `rowIds`; a Pool crew per bout gives one plan per bout; the commitments are ALL the Event's duties, the automatic ones too (a person whose only clash is an automatic duty is not taken); a fight in another Tournament finds the duty there; a half-fought Pool answers `'started'`; with every clash handled it answers null.
- [ ] **Step 5: Implement.** `existingDuties` also collects every row id of a duty. Extract the engine's unit and candidate mapping of `previewFromContext` into two private functions both callers use; its tests stay as they are.
- [ ] **Step 6: Run** `npx vitest run src/modules/referees` → PASS. **Step 7: Commit** `feat(referees): the board finds a free referee for one duty`

### Task 7: The swap, and what it did, in one database function

**Files:**

- Create: `packages/db/migrations/0312_replace_referee_duty.sql`, `packages/db/test/replace-referee-duty.test.ts`
- Modify: `scripts/lib/name-arrivals-probe.mjs`

**Interfaces:**

```sql
-- What a check did, and whether it was told. Ids only, no name. A told row goes after a day.
create table if not exists public.referee_duty_changes (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events (id) on delete cascade,
  leaving_person_id uuid not null,
  taking_person_id  uuid,             -- null: the place is empty, or the duty has started
  outcome           text not null check (outcome in ('replaced', 'empty', 'started')),
  cause             text not null check (cause in ('fights-in-it', 'fights-then')),
  unit_name         text not null,
  first_row_id      uuid not null,    -- the duty's row when it was judged
  new_row_ids       uuid[] not null default '{}',
  was_locked        boolean not null,
  created_at        timestamptz not null default now(),
  told_at           timestamptz,
  unique (first_row_id, outcome)      -- a started duty is stored once, however often it is found
);

public.replace_referee_duty(
  p_event_id uuid, p_row_ids uuid[],
  p_person_id uuid,        -- null: the place stays empty
  p_seen_row_ids uuid[],   -- every duty row of p_person_id in the Event when she was judged
  p_cause text, p_unit_name text
) returns text             -- 'done' | 'gone' | 'stale'
```

It takes `pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id, 0))`; answers `gone` when a row of `p_row_ids` is no longer there for this Event; `stale` when the person's duty rows are not exactly `p_seen_row_ids`. Else, in this one transaction, it deletes the rows, inserts the same scopes and roles for the new person with the OLD rows' `status`, `auto_assigned = true` and `conflicts_jsonb = '[]'`, and stores the change with its new row ids and whether the old rows were `confirmed`. Same security posture as `0207`. The table: RLS, no policy, revoked by name; in `ARCHIVE_EXCLUDED_TABLES`, the subject-export exclusions and the RLS probe's lists.

- [ ] **Step 1: Write the failing test** of the migration text (grants by name, pinned search path, the three answers, `status` copied, the change stored).
- [ ] **Step 2: Extend the probe** on a real database: a Pool-scoped duty, three bout rows of one crew, a `confirmed` duty stays `confirmed` and its change says `was_locked`, `gone`, `stale`, a null person deletes; and two connections that give one person two duties at once: the second answers `stale`.
- [ ] **Step 3: Write the migration. Step 4: Run** `db-probes.sh <out>` → green. Remove the `stale` check: the two-connection case goes red. Restore.
- [ ] **Step 5: Commit** `feat(db): one function replaces the referee of a duty and stores the change (migration 0312)`

### Task 8: The worker handles the notes

**Files:**

- Create: `apps/api/src/modules/referees/name-arrivals.service.ts`, `apps/api/src/modules/referees/name-arrivals.service.test.ts`
- Modify: `apps/api/src/modules/referees/referees.module.ts`, `apps/api/src/workers/worker-role.ts`, `apps/api/src/workers/worker-role.test.ts`

**Interfaces:**

- Consumes: `TimedScan` (Task 2), `bout_name_arrivals` (3), `nextClash` (6), `replace_referee_duty` and `referee_duty_changes` (7).
- Produces: `NameArrivalsService.start(): void` and `runOnce(stopping?: () => boolean): Promise<void>`, every 5 000 ms. It leaves the changes of an Event in `referee_duty_changes`; Task 9 tells them.

One scan: read at most 500 notes whose `next_try_at` has passed, oldest first, group them by Event, and for each Event:

1. **Keep only what is still true.** A side's note counts while its Registration or team is still a side of that bout and the bout is `scheduled`. A member's note counts while she has a live seat on the team. Then turn them into arrivals: the Registration's Global Person, or each named member of the team; for a member, every `scheduled` bout of the team. A person with no Global Person is dropped: rule 8 cannot see her.
2. **Loop:** `nextClash` → `replace_referee_duty`. `gone` or `stale` → ask `nextClash` again, at most 3 times for one duty; then the duty goes to `handled` and the Event's check counts as failed. Nobody free → the function with a null person. `'started'` → one `started` row in `referee_duty_changes` (the unique key keeps it single), and `handled`.
3. Refresh the reminders (Task 10), delete the notes read, by their ids.
4. **A failure** adds 1 to `attempts` of the notes of this Event read in this scan, moves `next_try_at` by 5 s, 30 s, 2 min, then 10 min, and goes on with the next Event. At the fifth it is reported (`captureApiException`, door `referees/name-arrivals`), the organisers are told the check failed, and the notes go.

- [ ] **Step 1: Write the failing tests:** the arguments of `.rpc('replace_referee_duty', …)` and the select strings themselves; a side that changed again before the scan → the first person keeps her duty, the second one's is judged (Review Focus 1); a member who left the team → nothing; both duties of one person on one bout go, and the second `nextClash` is asked after the first write; two arrivals of one scan never give one person two duties at one time (a board double that answers from the rows written so far); three `stale` answers end the loop, keep the notes and count one failure; a throw after the first swap leaves its change stored and its notes; a failing Event does not stop the next one, and the delays are the four above; the fifth failure reports, tells and deletes; notes written during the scan are not deleted; `stopping()` ends between two duties.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; start it in `startWorkerRole` beside the auto-lock, and add it to that file's docstring and log line.
- [ ] **Step 4: Run** `npx vitest run src/modules/referees src/workers src/module-graph.test.ts src/app.module.boot.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(referees): a referee whose name enters a bout at that time is replaced`

### Task 9: The people concerned are told

**Files:**

- Create: `apps/api/src/modules/referees/referee-change-notice.ts`, `apps/api/src/modules/referees/referee-change-notice.test.ts`
- Modify: `apps/api/src/workers/notification-scheduler.worker.ts:57-108` (kinds `referee_replaced`, `referee_duty_removed`; `referee_replaced` joins `PASSES_MAIN_SWITCH`), `apps/api/src/workers/alert-still-wanted.ts`, `apps/api/src/workers/alert-visibility.ts`, `apps/api/src/modules/notifications/notice-texts/notice-texts.ts`, `packages/i18n/src/messages/{en,fr}/notices.ts`
- Modify: `apps/api/src/modules/phases/bracket-not-filled-notice.ts` and the new file: the read of an Event's admins and owners moves to one shared `apps/api/src/modules/notifications/event-admins.ts`

**Interfaces:**

- Produces: `tellRefereeChanges(d, eventId: string): Promise<void>`: reads the Event's rows of `referee_duty_changes` with no `told_at`, reads the two names, sends, then sets `told_at`. Kept for a day, a started duty found again by a retry is not stored, so not told, twice. The scan deletes rows told more than a day ago. The scan calls it for EVERY Event with an untold change, after the notes and at its start, so a change left by a stopped worker is told at the next start. `tellArrivalCheckFailed(d, eventId, firstNoteId: string): Promise<void>`. Neither throws.
- The organisers' message has the first change's id as its subject, and the failure's message the first note's id: the Event's id would drop a second one of the same day (`notification-scheduler.worker.ts:300-312`).
- Both new kinds are `null` in `alert-still-wanted.ts` and `alert-visibility.ts`: a check that reads the duty would drop the message, because the swap deleted that row. `referee_duty_removed` is held to the lock message's bar when it is queued instead: a public Tournament (`isPublicTournamentEmbed`).

| To                    | When                                      | What                                                                                                   |
| --------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Admins and owners     | always, one message per telling and Event | title « Referees changed » / « Arbitres remplacés », one line per change, 3 at most, then "and n more" |
| The new referee       | the plan is locked                        | the three calls the lock makes (`auto-assign.controller.ts:140-146`), on each new row id               |
| The referee taken off | the plan is locked                        | `referee_duty_removed`                                                                                 |

Lines, EN / FR:

- `{old} fights in {unit}: {new} referees it.` / `{old} combat dans {unit} : {new} arbitre à sa place.`
- `{old} fights at the time of {unit}: {new} referees it.` / `{old} combat à l'heure de {unit} : {new} arbitre à sa place.`
- `… Nobody is free: a place is empty.` / `… Personne n'est libre : une place est vide.`
- `{old} fights at the time of {unit}, which has started. Change the referee by hand.` / `{old} combat à l'heure de {unit}, déjà commencé. Changez l'arbitre à la main.`
- To the one taken off: `You no longer referee {unit}: you fight at that time.` / `Vous n'arbitrez plus {unit} : vous combattez à ce moment-là.`

- [ ] **Step 1: Write the failing tests:** who gets which kind, locked and not; one organiser message for three changes, and a second one later the same day is sent too; `told_at` is set only after the sends, a started duty found again by a retry is told once, and a change stored by a worker that stopped is told once at the next scan (Review Focus 3); the message to the one taken off passes the worker's own `process()` although her duty row is gone, and is not queued for a hidden Tournament; no account → no send and a warning without an id (Review Focus 4); a send that fails does not stop the others; both languages in each text.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement. Step 4: Run** `npx turbo run build --filter=@myclash/i18n`, then `npx vitest run src/modules/referees src/modules/notifications src/modules/phases/bracket-not-filled-notice.test.ts src/workers` → PASS.
- [ ] **Step 5: Commit** `feat(referees): the organisers and both referees are told of a replacement`

### Task 10: The reminder of a bout placed before its Fighters were known

**Files:** modify `apps/api/src/modules/referees/name-arrivals.service.ts` and its test.

- [ ] **Step 1: Write the failing test:** a scan calls `MatchAlertRefresherService.refresh` once with the bouts of its notes that are still `scheduled`, also when no duty clashes; a refresh that throws is logged and the notes still go.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (`NotificationSchedulingModule` already exports the service to `RefereesModule`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `fix(notifications): a Fighter named after her bout was placed gets its reminder`

### Task 11: The decision records and the architecture

**Files:** `docs/decisions/ADR-016-referee-rules-one-checker.md` ("Changes that are not assignments are allowed", "Locked"), `docs/decisions/ADR-019-referee-rest-cap-availability.md`, `apps/api/src/modules/referees/referee-lock.ts:1-21`, `docs/ARCHITECTURE.md` (§5.2 tables, the referee section near 4700-4750, the worker's jobs), the guide page on referees in `en` and `fr`.

- [ ] **Step 1:** Amend both ADRs with a dated section (2026-12-13, decisions 37, 39, 42, 43): a name that enters a bout removes a referee who has to fight, locked or not; every other later change still only shows. Say what stays: only a fight, only `fine` people, a started duty left alone. Say the limits: a bout that gets its time later shows the clash and replaces nobody; a Fighter linked to her profile after her name entered the bout is seen on the next name only; an organiser who locked over a clash ("send anyway", ruling 138) loses that referee when a seat edit writes the Pool again. And the race left open (a door that writes a duty between the swap's check and its commit, as ADR-016 already names).
- [ ] **Step 2: Run** `pnpm quality:docs-drift`, `pnpm docs:mermaid`, `pnpm format:check` → PASS.
- [ ] **Step 3: Commit** `docs(referees): a name that enters a bout replaces its referee (ADR-016, ADR-019)`

### Task 12: Seen in the real app

**Files:** create `tests/e2e/66-referee-names-arrive.spec.ts`; modify `tests/e2e/README.md`.

The stack runs the worker (`compose.tt.override.yml`, container `myclash-wz-worker`). A note is 10 s old before it is read: every wait is an `expect.poll` of 60 s.

- [ ] **Step 1: Write the spec**, through the API as specs 49-65 do:
  1. Generate a bracket of 8 before its Pools end, then the programme: four quarter-finals start together on four pistes.
  2. Put Fighter A as referee on semi-final 1, lock the plan, finish the Pools, win A's quarter-final. A is off the duty, a free referee is on it, and it is `confirmed`.
  3. A is the only qualified referee left: the place is empty.
  4. A referees another Tournament's Pool at that time: replaced there.
  5. A reserve for a no-show, a Pool seat moved onto the Pool she has the crew of, a hand-made bout, a Swiss pairing changed, a team member added: one case each.
  6. A's quarter-final is corrected to the other Fighter at once: A keeps her duty.
  7. Stop the worker, win a bout, see the winner advance, start the worker, see the duty replaced.
- [ ] **Step 2: Run** `run-one.sh` on it, then 06, 08, 40 and the pad drill (hard rule 3), and 21, 32, 49, 51 (programme, referees, team brackets), all with `--retries=0`.
- [ ] **Step 3: Look** at the schedule board and the referee board of the prepared bracket in EN and FR.
- [ ] **Step 4: Commit** `test(e2e): spec 66, a referee is replaced when a name arrives`

### Closing

- [ ] `code-architecture-reviewer` on the whole part; its fixes as their own commits.
- [ ] Spec to `docs/superpowers/archive/specs/` with its Status line; this plan deleted; `docs/superpowers/README.md`.
- [ ] The full chain once on the last commit, `git fetch`, push to `main`, CI, memory note, handoff.

## Review record (`myclash-plan-review`)

**Pass 3 (self, after the folds, all six axes):** 1 MINOR, folded in: a started duty would have been told again at each retry, so told rows stay a day. No BLOCKER, no MAJOR.

```text
CONVERGED — 3 passes, 0 MINOR remaining
```

**Pass 1 (self):** a false claim in Task 1 ("a bracket whose first round is named keeps its times"), corrected.

**Pass 2 (cold, the agent that checked both designs):** 1 BLOCKER, 13 MAJOR, 9 MINOR, all with evidence, all folded in.

| axis          | severity | issue                                                                                            | where it went     |
| ------------- | -------- | ------------------------------------------------------------------------------------------------ | ----------------- |
| data          | BLOCKER  | a note no longer true takes a referee off                                                        | Task 8, step 1    |
| assumptions   | MAJOR    | the new referee could take another role of the unit and vanish from the board                    | Task 6, `role`    |
| assumptions   | MAJOR    | in a Pool staffed bout by bout, everybody else of the Pool was ruled out                         | Task 6, `seated`  |
| blast radius  | MAJOR    | a stop after a swap left everybody untold                                                        | Tasks 7 and 9     |
| blast radius  | MAJOR    | double elimination on one piste; a play-in placed after the bout it feeds                        | Task 1            |
| blast radius  | MAJOR    | three `stale` answers had no end; 25 s before giving up; a restore racing the scan               | Tasks 3 and 8     |
| blast radius  | MAJOR    | a finished duty told as "started"                                                                | Task 4            |
| verification  | MAJOR    | the semi-final test could not go red; the message to the one taken off was dropped when it fired | Tasks 1 and 9     |
| data          | MAJOR    | a time that comes after the name; a profile linked after the name                                | operator; Task 11 |
| prerequisites | MINOR    | the probes' lists and counts, the subject export, the old scheduler test                         | Tasks 1, 3 and 7  |
| security      | clean    |                                                                                                  |                   |
