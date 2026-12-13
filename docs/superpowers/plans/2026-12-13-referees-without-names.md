# Referees and timetable for bouts without names — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a name enters a bout, a referee who now has to fight is replaced and told; bouts without names get a timetable that uses every piste.

**Architecture:** Two database triggers note each new name in `bout_name_arrivals`, so no writer can forget. The worker reads the notes every 5 s, asks the one checker which duties clash with the bouts the name entered, picks a free referee with the existing engine, and swaps the duty through one SQL function. The scheduler gets one key per unknown side and an explicit "waits for its feeder bouts".

**Tech Stack:** Postgres 17 (triggers, plpgsql), NestJS worker, `@myclash/rulesets` scheduling, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-referees-without-names-design.md`

## Where this stands

```text
 timetable      the notes        the judgement       the swap         told        proof
 [1]        ─►  [2]─►[3]    ─►   [4]─►[5]       ─►   [6]─►[7]    ─►   [8]─►[9] ─► [10]─►[11]
```

## Global Constraints

- Hard rule 3: no door a pad waits on awaits anything new. The only new work in its path is the trigger's one insert.
- Hard rule 8: only a fight removes a referee. Availability, Workshop, rest, cap, two roles and two duties at once never do.
- Only a person the checker calls `fine` is put in.
- Hard rule 4: the new table enables RLS and has no policy; the new functions are closed to `anon` and `authenticated` by name and granted to `service_role`.
- Every text in `en` and `fr`. French: « arbitre », « plan d'arbitrage », « piste ».
- No id in a notice, a log sentence for people, or a screen.
- Next free migration is `0311` (max on `origin/main` is `0310`); read it again before each migration.
- After a migration: replay on Postgres 17 (`C:\Users\Tony\.claude\plans\wizard-tools\db-probes.sh <out>`, Docker up).
- One task = one commit. Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`, read `summary.txt`, then commit. The full chain runs once, before the push.
- `assignment-board.service.ts` (2420 lines) and `programme.service.ts` are in the complexity ledger: new logic goes in new files; re-point the ledger only after reading the diff.

## Review Focus

1. **A seat edit remakes every bout of a Pool**, so every member's name "arrives" again. A referee the organiser confirmed over "own Pool" for that Pool must stay (Task 4).
2. **Two roles on one bout held by the same person.** Both duties go, and the second replacement is judged with the first one in place (Task 7).
3. **A referee or an organiser with no account.** The swap still happens; nobody is told, and the log says so without an id (Task 8).
4. **A half-fought Pool whose referee is drawn elsewhere.** The duty stays, because the bouts already fought were refereed by her; the organisers are told (Tasks 4 and 8).
5. **An archive restored into a live Event.** Its own bouts write notes; they must not move its referees, nor drop the notes of the Event's other Tournaments (Task 3).

---

### Task 1: Bouts without names run side by side, after the bouts that feed them

**Files:**

- Modify: `apps/api/src/modules/schedule/match-scheduler.ts:18-41, 45-90, 336-367`
- Create: `apps/api/src/modules/schedule/bracket-feeders.ts`
- Modify: `apps/api/src/modules/programme/programme.service.ts` (`loadBracketCoords` 2196, `loadBracketMatches` 2261, the two `scheduleMatches` calls 1137 and 1777)
- Modify: `docs/ARCHITECTURE.md:7404` ("Nobody fights twice at once")
- Test: `apps/api/src/modules/schedule/match-scheduler.unknown-sides.test.ts`, `apps/api/src/modules/schedule/bracket-feeders.test.ts`, and the existing programme tests

**Interfaces:**

- Produces: `schedulerSides(bout: { id: string; … })` now answers `unknown:<bout id>:red` / `unknown:<bout id>:blue` for a side with no name. `UNKNOWN_SIDE` is deleted.
- Produces: `SchedulerMatch.fedBy?: readonly string[]`, the ids of the bouts of this run whose winner or loser takes a side here.
- Produces: `feedersOf(slots: readonly FeederSlot[], shape: { type: string; config: PhaseConfig }): Map<string, string[]>` keyed by bout id, with `FeederSlot = { matchId: string; round: number; position: number; sourceARef: string | null; sourceBRef: string | null }`. It builds each slot's own ref with `buildSelfRef` (`phases/bracket-refs.ts`) and matches `winner of {ref}` / `loser of {ref}`. A ref that names no bout of the run is left out.

- [ ] **Step 1: Write the failing tests**

```ts
// match-scheduler.unknown-sides.test.ts — 10-minute bouts, no transition, start 09:00Z
it('places two nameless bouts on two pistes at the same time', () => {
  // poolAffinity 'off', two bouts with schedulerSides of null sides, two pistes
  expect(startsOf(result)).toEqual(['09:00', '09:00']);
});
it('places a semi-final after both of its quarter-finals, on whatever piste', () => {
  // 8 Fighters, bracket-branch, 4 pistes, no names; fedBy from feedersOf
  for (const semi of semis) for (const qf of semi.fedBy) expect(startOf(semi.id)).toBeGreaterThanOrEqual(endOf(qf));
  expect(quarterFinalStarts).toEqual(['09:00', '09:00', '09:00', '09:00']);
});
it.each(BRACKETS)('%s: every bout starts after the bouts that feed it, with 1 to 8 pistes', …);
// BRACKETS: singleElimBracket and doubleElimBracket of 4, 5, 8, 12, 16, 32 (play-ins included)
it('two prepared Pools on two pistes start together', …); // strict affinity, null sides
it('gives bouts that all have names the same times as before', …); // 3 Pools, and a Swiss round: inline snapshot taken on the old code
```

- [ ] **Step 2: Run them**

Run: `cd apps/api && npx vitest run src/modules/schedule/match-scheduler.unknown-sides.test.ts src/modules/schedule/bracket-feeders.test.ts`
Expected: FAIL; the first test answers `['09:00', '09:10']`, and `bracket-feeders` does not exist. The snapshot of the named bouts passes: it was taken on this code.

- [ ] **Step 3: Implement.** In the placement loop, `start` is also at least the end of every `fedBy` bout already placed in this run (keep a `Map<string, number>` of ends). `loadBracketCoords` also selects `source_a_ref, source_b_ref, phase_id`; its two callers pass `fedBy`. The phase's `type` and `config_json` come with the phases `loadBracketMatches` already reads; `loadBracketShape` returns them for the re-fan.

- [ ] **Step 4: Prove the rule carries the order.** Remove the `fedBy` line: the semi-final test and the `BRACKETS` sweep go red. Restore with `git restore`.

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
- Modify: `apps/api/src/modules/exports/archive.tables.ts` (`ARCHIVE_EXCLUDED_TABLES`), `apps/api/src/modules/exports/archive.service.ts:513`, and the subject-export list if its coverage test asks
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
  arrived_at      timestamptz not null default now(),
  -- A side that got a name, or a member who joined a team.
  constraint bout_name_arrivals_shape check (
    (match_id is not null and num_nonnulls(registration_id, team_id) = 1 and person_id is null)
    or (match_id is null and registration_id is null and team_id is not null and person_id is not null))
);
```

plus an index on `event_id` and one on each foreign key, RLS enabled, no policy.

- Trigger `note_bout_names` AFTER INSERT OR UPDATE OF the four side columns ON `matches` FOR EACH ROW WHEN (`new.status = 'scheduled'`): one row per non-null new side that is not one of the OLD sides (INSERT: every non-null side). The Event comes from phase → Tournament.
- Trigger `note_team_member` AFTER INSERT ON `team_slots` FOR EACH ROW WHEN (`new.person_id is not null`). `replace_team_members` (0304) inserts only rows it did not keep, so a saved roster with no change writes nothing.
- Both functions: `security invoker`, `search_path = public, pg_catalog`, execute revoked from `public, anon, authenticated`, granted to `service_role`. The migration reads `pg_trigger` back, as `0290` does, and ends with `notify pgrst, 'reload schema'`.

- [ ] **Step 1: Write the failing tests.** `bout-name-arrivals.test.ts` pins the RLS line, the absence of a policy, the WHEN clauses and the revokes. `archive-name-arrivals.test.ts`: a restore deletes the notes of ITS new bouts and teams after `matches` and before `referee_assignments`, by id, and never by Event (Review Focus 5).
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
  /** A bout it covers is no longer waiting to be fought (not `scheduled`, not `voided`). */
  started: boolean;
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
| anything else                                                                                      | left alone     |

- [ ] **Step 1: Write the failing tests**, one per row, plus: `fights_overlap` against a bout that is NOT an arrival → left alone; `outside_availability`, `teaches_overlap`, `referees_overlap`, `rest` → left alone; the own-Pool switch off (no `own_pool` in the verdict) and a whole-Pool crew → still `fights-in-it`; `own_pool` confirmed for this Pool → left alone, confirmed for another Pool → `fights-in-it` (Review Focus 1); `started` is carried through.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, pure, under 60 lines. **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(referees): which duties a person loses when her name enters a bout`

### Task 5: A free referee for one duty

**Files:**

- Create: `apps/api/src/modules/referees/free-referee.ts`, `apps/api/src/modules/referees/free-referee.test.ts`
- Modify: `apps/api/src/modules/referees/assignment-board.service.ts` (`existingDuties` 1115-1165, `previewFromContext` 1914-1975)

**Interfaces:**

- Produces, pure:

```ts
export interface FreeRefereeAsk {
  target: Omit<RefereeTarget, 'role'>;
  label: string;
  slot: SlotDefinition;
  candidates: readonly RefereeCandidate[];
  seatedOnUnit: ReadonlySet<string>;
  settings: AssignmentSettings;
  rules: EngineRules;
  /** Every duty of the Event on ANOTHER unit: the workload the engine balances. */
  elsewhere: readonly PriorAssignment[];
}
export function freeReferee(ask: FreeRefereeAsk): { personId: string; role: string } | null;
```

- Produces on `AssignmentBoardService`:

```ts
/** The first duty of `arrivals` to act on, judged on the Event as it is now; null when none is left. */
nextClash(eventId: string, arrivals: readonly Arrival[], handled: ReadonlySet<string>): Promise<ClashPlan | null>;
export interface ClashPlan {
  rowIds: string[]; unitName: string; cause: ClashCause;
  leaving: { personId: string; name: string };
  /** 'started': nothing is written. Null: nobody is free. */
  taking: { personId: string; name: string; role: string; dutyRowIds: string[] } | 'started' | null;
}
```

`handled` holds row ids already refused or left, so a started duty is told once and not found again.

- [ ] **Step 1: Write the failing tests for `freeReferee`:** the best rating wins; a Discouraged candidate is never taken; someone already seated on the unit in ANY role is not taken; a unit that still holds another referee in the same role is no obstacle (the engine would skip the slot if that referee were passed as a prior); duties elsewhere count in the workload and as clashes; nobody free → null.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** over `assignReferees` with one `PoolSlot` whose only slot is `ask.slot`, the candidates without `seatedOnUnit`, and `elsewhere` as the priors.
- [ ] **Step 4: Write the failing tests for `nextClash`** on the board's existing fixtures: the rows of a Swiss crew come together in `rowIds`; a Pool crew per bout gives one plan per bout; the commitments are ALL the Event's duties, the automatic ones too (a person whose only clash is an automatic duty is not taken); a fight in another Tournament finds the duty there; a half-fought Pool answers `'started'`.
- [ ] **Step 5: Implement.** `existingDuties` also collects every row id of a duty. Extract the engine's unit and candidate mapping of `previewFromContext` into two private functions both callers use; its tests stay as they are.
- [ ] **Step 6: Run** `npx vitest run src/modules/referees` → PASS. **Step 7: Commit** `feat(referees): the board finds a free referee for one duty`

### Task 6: The swap is one database function

**Files:**

- Create: `packages/db/migrations/0312_replace_referee_duty.sql`, `packages/db/test/replace-referee-duty.test.ts`
- Modify: `scripts/lib/name-arrivals-probe.mjs`

**Interfaces:**

```sql
public.replace_referee_duty(
  p_event_id uuid, p_row_ids uuid[],
  p_person_id uuid,        -- null: the place stays empty
  p_role text,
  p_seen_row_ids uuid[]    -- every duty row of p_person_id in the Event when she was judged
) returns jsonb            -- {"outcome": "done" | "gone" | "stale", "ids": [new row ids]}
```

It takes `pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id, 0))`; answers `gone` when a row of `p_row_ids` is no longer there for this Event; `stale` when the person's duty rows are not exactly `p_seen_row_ids`; else deletes the rows and inserts the same scopes for the new person, with the OLD rows' `status`, `auto_assigned = true`, `conflicts_jsonb = '[]'`. Same security posture as `0207`.

- [ ] **Step 1: Write the failing test** of the migration text (grants by name, pinned search path, the three outcomes, `status` copied).
- [ ] **Step 2: Extend the probe** on a real database: a Pool-scoped duty, three bout rows of one crew, a `confirmed` duty stays `confirmed`, `gone`, `stale`, a null person deletes; and two connections that give one person two duties at once: the second answers `stale`.
- [ ] **Step 3: Write the migration. Step 4: Run** `db-probes.sh <out>` → green. Remove the `stale` check: the two-connection case goes red. Restore.
- [ ] **Step 5: Commit** `feat(db): one function replaces the referee of a duty (migration 0312)`

### Task 7: The worker handles the notes

**Files:**

- Create: `apps/api/src/modules/referees/name-arrivals.service.ts`, `apps/api/src/modules/referees/name-arrivals.service.test.ts`
- Modify: `apps/api/src/modules/referees/referees.module.ts`, `apps/api/src/workers/worker-role.ts`, `apps/api/src/workers/worker-role.test.ts`

**Interfaces:**

- Consumes: `TimedScan` (Task 2), `bout_name_arrivals` (3), `nextClash` (5), `replace_referee_duty` (6).
- Produces: `NameArrivalsService.start(): void` and `runOnce(stopping?: () => boolean): Promise<void>`, every 5 000 ms. `export interface RefereeChange { unitName: string; cause: ClashCause; leaving: { personId: string; name: string }; taking: { name: string; newRowIds: string[] } | 'started' | null; firstRowId: string; locked: boolean }`, handed to Task 8's `tellRefereeChanges(eventId, changes)`.

One scan: read at most 500 notes, oldest first, group them by Event, and for each Event:

1. Turn the notes into arrivals. A side: its Registration's Global Person, or each named member of the team. A member: her Global Person and every `scheduled` bout of the team. Bouts no longer `scheduled` are dropped. A person with no Global Person is dropped: rule 8 cannot see her.
2. Loop: `nextClash` → `replace_referee_duty` → add the change. `gone` or `stale` → ask `nextClash` again, at most 3 times for one duty. `taking` null also writes (the place is emptied); `'started'` writes nothing and goes to `handled`.
3. Tell the changes, refresh the reminders (Task 9), delete the notes read by their ids.
4. A throw adds 1 to `attempts` of these notes and goes on with the next Event. At 5 it is reported (`captureApiException`, door `referees/name-arrivals`), the organisers are told the check failed, and the notes go.

- [ ] **Step 1: Write the failing tests:** the arguments of `.rpc('replace_referee_duty', …)` and the select strings themselves; both duties of one person on one bout go, and the second `nextClash` is asked after the first write (Review Focus 2); two arrivals of one scan never give one person two duties at one time (a board double that answers from the rows written so far); `stale` asks again and stops after 3; a failing Event does not stop the next one; the fifth failure reports, tells and deletes; notes written during the scan are not deleted; `stopping()` ends between two duties.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**; start it in `startWorkerRole` beside the auto-lock, and add it to that file's docstring and log line.
- [ ] **Step 4: Run** `npx vitest run src/modules/referees src/workers src/module-graph.test.ts src/app.module.boot.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(referees): a referee whose name enters a bout at that time is replaced`

### Task 8: The people concerned are told

**Files:**

- Create: `apps/api/src/modules/referees/referee-change-notice.ts`, `apps/api/src/modules/referees/referee-change-notice.test.ts`
- Modify: `apps/api/src/workers/notification-scheduler.worker.ts:57-108` (kinds `referee_replaced`, `referee_duty_removed`; `referee_replaced` joins `PASSES_MAIN_SWITCH`), `apps/api/src/workers/alert-still-wanted.ts`, `apps/api/src/workers/alert-visibility.ts`, `apps/api/src/modules/notifications/notice-texts/notice-texts.ts`, `packages/i18n/src/messages/{en,fr}/notices.ts`
- Modify: `apps/api/src/modules/phases/bracket-not-filled-notice.ts` and the new file: the read of an Event's admins and owners moves to one shared `apps/api/src/modules/notifications/event-admins.ts`

**Interfaces:**

- Produces: `tellRefereeChanges(d, eventId, changes: readonly RefereeChange[]): Promise<void>` and `tellArrivalCheckFailed(d, eventId): Promise<void>`. Neither throws.

| To                    | When                                   | What                                                                                                   |
| --------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Admins and owners     | always, one message per scan and Event | title « Referees changed » / « Arbitres remplacés », one line per change, 3 at most, then "and n more" |
| The new referee       | the plan is locked                     | the three calls the lock makes (`auto-assign.controller.ts:140-146`), on each new row id               |
| The referee taken off | the plan is locked                     | `referee_duty_removed`                                                                                 |

Lines, EN / FR:

- `{old} fights in {unit}: {new} referees it.` / `{old} combat dans {unit} : {new} arbitre à sa place.`
- `{old} fights at the time of {unit}: {new} referees it.` / `{old} combat à l'heure de {unit} : {new} arbitre à sa place.`
- `… Nobody is free: a place is empty.` / `… Personne n'est libre : une place est vide.`
- `{old} fights at the time of {unit}, which has started. Change the referee by hand.` / `{old} combat à l'heure de {unit}, déjà commencé. Changez l'arbitre à la main.`
- To the one taken off: `You no longer referee {unit}: you fight at that time.` / `Vous n'arbitrez plus {unit} : vous combattez à ce moment-là.`

- [ ] **Step 1: Write the failing tests:** who gets which kind, locked and not; one organiser message for three changes, with its `entityId` the first change's `firstRowId` (a second scan of the day is not dropped by the job id); no account → no send and a warning without an id (Review Focus 3); a send that fails does not stop the others; both languages in each text.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement. Step 4: Run** `npx turbo run build --filter=@myclash/i18n`, then `npx vitest run src/modules/referees src/modules/notifications src/modules/phases/bracket-not-filled-notice.test.ts src/workers` → PASS.
- [ ] **Step 5: Commit** `feat(referees): the organisers and both referees are told of a replacement`

### Task 9: The reminder of a bout placed before its Fighters were known

**Files:** modify `apps/api/src/modules/referees/name-arrivals.service.ts` and its test.

- [ ] **Step 1: Write the failing test:** a scan calls `MatchAlertRefresherService.refresh` once with the bouts of its notes that are still `scheduled`, also when no duty clashes; a refresh that throws is logged and the notes still go.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (`NotificationSchedulingModule` already exports the service to `RefereesModule`). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `fix(notifications): a Fighter named after her bout was placed gets its reminder`

### Task 10: The decision records and the architecture

**Files:** `docs/decisions/ADR-016-referee-rules-one-checker.md` ("Changes that are not assignments are allowed", "Locked"), `docs/decisions/ADR-019-referee-rest-cap-availability.md`, `apps/api/src/modules/referees/referee-lock.ts:1-21`, `docs/ARCHITECTURE.md` (§5.2 tables, the referee section near 4700-4750, the worker's jobs), the guide page on referees in `en` and `fr`.

- [ ] **Step 1:** Amend both ADRs with a dated section (2026-12-13, decisions 37, 39, 42, 43): a name that enters a bout removes a referee who has to fight, locked or not; every other later change still only shows. Say what stays: only a fight, only `fine` people, a started duty left alone, and the race left open (a door that writes a duty between the swap's check and its commit, as ADR-016 already names).
- [ ] **Step 2: Run** `pnpm quality:docs-drift`, `pnpm docs:mermaid`, `pnpm format:check` → PASS.
- [ ] **Step 3: Commit** `docs(referees): a name that enters a bout replaces its referee (ADR-016, ADR-019)`

### Task 11: Seen in the real app

**Files:** create `tests/e2e/66-referee-names-arrive.spec.ts`; modify `tests/e2e/README.md`.

The stack must run the worker (`wizard-tools/e2e-stack/up.sh`; check that its worker service starts).

- [ ] **Step 1: Write the spec**, through the API as specs 49-65 do:
  1. Generate a bracket of 8 before its Pools end, then the programme: four quarter-finals start together on four pistes.
  2. Put Fighter A as referee on semi-final 1, lock the plan, finish the Pools, win A's quarter-final. Within 30 s (`expect.poll`) A is off the duty, a free referee is on it, and it is `confirmed`.
  3. A is the only qualified referee left: the place is empty.
  4. A referees another Tournament's Pool at that time: replaced there.
  5. A reserve for a no-show, a Pool seat moved, a hand-made bout, a Swiss pairing changed, a team member added: one case each.
  6. Stop the worker, win a bout, see the winner advance, start the worker, see the duty replaced.
- [ ] **Step 2: Run** `run-one.sh` on it, then 06, 08, 40 and the pad drill (hard rule 3), and 21, 32, 49, 51 (programme, referees, team brackets), all with `--retries=0`.
- [ ] **Step 3: Look** at the schedule board and the referee board of the prepared bracket in EN and FR.
- [ ] **Step 4: Commit** `test(e2e): spec 66, a referee is replaced when a name arrives`

### Closing

- [ ] `code-architecture-reviewer` on the whole part; its fixes as their own commits.
- [ ] Spec to `docs/superpowers/archive/specs/` with its Status line; this plan deleted; `docs/superpowers/README.md`.
- [ ] The full chain once on the last commit, `git fetch`, push to `main`, CI, memory note, handoff.
