# "You are next" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a bout's alert follows its piste: the planned ring says when the piste is late, and "You are next" goes out when the bout before starts.

**Architecture:** one pure module holds the rules of a piste's queue, one module reads that queue. The notification worker asks them when an alert fires. A new service, `NextOnPisteService`, asks them each time a piste moves on (a bout put in play, ended or voided, a bout retimed) and queues the new message.

**Tech Stack:** NestJS 12, BullMQ, supabase-js (PostgREST), Vitest, `@myclash/i18n`, `@myclash/time`.

**Spec:** `docs/superpowers/specs/2026-12-23-you-are-next-alert-design.md`

## In plain words

Today a phone rings ten minutes before the time on the plan, whatever happens on the piste. The plan is a promise nobody keeps up to date, so people walk to a piste that is not ready, or arrive after they were called.

**Slice 1 — the planned ring looks at the piste.** Alice's bout is planned at 11:00 on Piste 2. At 10:50 her phone rings, as today. But first MyClash looks at the piste. If it is on time, she reads today's words. If at least two bouts before hers should have started already and are not over, she reads "Piste 2 is running late: 3 bouts before yours. We will tell you when you are next." If her bout is being fought or is over, her phone stays silent.

**Slice 2 — "You are next".** When the bout before Alice's starts, or ends with no start (a forfeit, a result typed by hand), she reads "You are next on Piste 2". Early if the piste is early, late if it is late. On a piste that is on time and already rang her at 10:50, she gets no second ring.

- _Lunch._ The bout before lunch starts at 11:56 and hers is at 14:00: nothing at 11:56 (ruling 1705). If the morning overran and her 13:50 ring said "we will tell you", the promise is kept (ruling 1706, 2026-12-24).
- _Skipped._ Bout 3 cannot be fought and nobody moves it on the plan. Once two later bouts have started, it no longer counts: bout 6 reads "You are next" when bout 5 starts, and nobody reads "late" because of bout 3 (ruling 1708, 2026-12-24).
- _Absent._ A Fighter marked absent at 08:00 forfeits all her bouts at once. That does not start anybody's day: the 09:00 Fighters read nothing at 08:00.
- _Moved._ She was told "next" at 10:05, then her bout goes to 15:00 or to another piste: she starts again and is rung at 14:50 (ruling 1707, 2026-12-24).

**Slice 3 — the people who follow her** get the same two messages, with her name.

**Slice 4 — the referees.** Paul referees Pool 4 on Piste 2, after Pool 3. He reads the late message at his planned minute, and "Your duty is next on Piste 2" when the last bout of Pool 3 starts. So do his followers. Once his duty has started, nothing changes for him.

**Slice 5 — the papers**: the product page, the architecture page, the archive.

What does not change: the plan on the organiser's board, the pad, the public pages, the settings screen, emails (both messages are a phone alert only).

```
item 1  [ 0 papers ]->[ 1 planned ring ]->[ 2 "next" ]->[ 3 followers ]->[ 4 referees ]->[ 5 close ]
             .                 .                .               .                .             .
                                                ^ clock.service.ts: the four offline tests
```

## Global Constraints

- "Late" = two or more bouts before hers, not over, whose planned start has passed (spec, "Words used below") by at least **3 minutes**, `PISTE_GRACE_MS`: with 5-minute bouts and a 10-minute lead the ring falls on the exact start of another bout, and an on-time piste would read as late.
- Ruling 1708: a bout that waits or is in play is **overtaken** once two bouts later in the queue have a `started_at`. It is then neither before hers, nor in play, nor next. `started_at`, because only the clock's Start writes it: a forfeit ends a bout hours early and overtakes nobody.
- The piste has begun its day = a bout before W has a `started_at`, or the first planned start of the queue has come. A forfeit alone begins nothing.
- "You are next" is **held** when W comes after a break, or when nothing is in play and W is planned more than `PISTE_BREAK_MS` from now (a forfeit at 12:30 of the 14:00 bout does not call the 14:08 one).
- A break = more than **30 minutes** between the planned starts of two neighbours; one named constant, `PISTE_BREAK_MS`.
- Ruling 1706: a held "You are next" goes only to a reader whose planned alert went as `late` for this same start.
- Ruling 1707: a sent "You are next" counts for its bout while the bout is on the piste it named and starts at most `PISTE_BREAK_MS` after the later of (the start it told, the moment it was sent).
- Both messages are a push only: no `email` on the job. They follow the main switch only: no `preference`.
- "You are next" waits **15 seconds** in the queue, `NEXT_SETTLE_MS`: a pad back from offline sends its presses one by one, and the look at fire then drops the bouts already fought.
- A failed read of the piste fails the job. It is never read as "not late".
- The step never delays or fails the pad: not awaited by `ClockService` or `MatchCompletionService`, failures logged.
- One owner for the order of a piste: `compareLiceMatchOrder`. It stays in `modules/staff/lice-matches.ts`, which imports no module and no worker.
- A bout is named by `roundCodeOrNull`, a piste by `lices.name` with nothing in front.
- Texts: `notices` keys, `fr` and `en`, each key written whole in `notice-texts/` (the i18n sweep reads literals).
- No `default:` and no fallback in a map keyed by `NotificationKind`.
- Each DB read asserts its select string and its filters. Each guarding test is seen red with its rule removed; restore from a sidecar copy, never `git restore` on an uncommitted file.
- Complexity gate: `record` (49 lines), `takePress`, `claimedUsersByMatch`, `applyMatchFollows` (50) sit at the 50-line cap: extract, do not grow. `clock.service.ts` and both schedulers hold line-keyed baseline entries: re-point them in the same commit.
- One slice = one commit. `docs/ARCHITECTURE.md` §11ter is updated in each slice.
- No migration, no route, no new setting. The pins in `route-authz.test.ts` do not move.

## Review Focus

1. **An early piste, then an organiser's small shift.** Alice was told "next" for 11:00, and the rest of the day shifts by 10 minutes: no second ring. (Task 2)
2. **A name that arrives for a bout already first in line** (a semi-final ends on Piste 1, the final waits on Piste 3): the new Fighter is told; the one who was told already is not told again. (Task 2)
3. **"You are next" dropped at its minute, then true again** (an organiser puts a bout before hers, then takes it away): the dropped message rang nobody, so it is sent. (Task 2)
4. **A follower's kept alert and a name change of the other Fighter**: a sent alert now leaves a trace in the queue, and "a job exists" no longer means "it still waits". It must not ring twice. (Task 3)
5. **A referee told "next" early, whose duty has started when his planned minute comes**: silent, and a later small retime does not call him while he works. (Task 4)

## Files

| File (under `apps/api/src/`)                                                                    | Role                                                                                                                                                                                                           | Task   |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `workers/notification-job-ids.ts` (new)                                                         | The queue's names and every job-id builder, moved to a leaf: `alert-at-piste.ts` needs the followers' ids, and importing their service would close an import cycle that leaves `@InjectQueue` with `undefined` | 1      |
| `workers/piste-queue.ts` (new)                                                                  | The pure rules: order, before, late, next in line, break                                                                                                                                                       | 1, 2   |
| `workers/read-piste-queue.ts` (new)                                                             | The two reads: a bout with its piste, a piste's queue for one day                                                                                                                                              | 1      |
| `workers/alert-at-piste.ts` (new)                                                               | What a planned alert does at its minute                                                                                                                                                                        | 1 to 4 |
| `workers/next-told.ts` (new)                                                                    | The pure memory rules: what was told, does it stand, is this reader told                                                                                                                                       | 2      |
| `workers/next-on-piste.service.ts` (new)                                                        | `NextOnPisteService`: the step                                                                                                                                                                                 | 2 to 4 |
| `workers/duty-at-piste.ts` (new)                                                                | A duty's first bout, and the duties a bout opens                                                                                                                                                               | 4      |
| `workers/notification-scheduler.worker.ts`                                                      | Kinds, job fields, the kept memory, the calls at fire time                                                                                                                                                     | 1 to 4 |
| `workers/follow-notification-scheduler.worker.ts`                                               | The kept memory, a bout's followers with the Fighter's name                                                                                                                                                    | 3, 4   |
| `workers/alert-visibility.ts`, `alert-still-wanted.ts`                                          | The four new kinds, each with the check of its planned twin                                                                                                                                                    | 2 to 4 |
| `workers/duty-alert-rings.ts`                                                                   | `DUTY_ALERT_KEPT` renamed `ALERT_KEPT`; one sentence in the header                                                                                                                                             | 1, 4   |
| `modules/matches/clock.service.ts`                                                              | Calls the step after a Start, Resume, saved press, Reopen                                                                                                                                                      | 2      |
| `modules/phases/match-completion.service.ts`                                                    | Calls the step at `onMatchCompleted` and `onMatchVoided`                                                                                                                                                       | 2      |
| `modules/matches/{out-bouts,fighter-status.service}.ts`, `modules/teams/team-status.service.ts` | A Fighter or team out ends bouts on several pistes and calls `onMatchCompleted` once per Pool: they hand every ended bout to the step                                                                          | 2      |
| `modules/notifications/match-alert-refresher.service.ts`                                        | Calls the step in `refresh` and `refreshNames`, before the alerts are set                                                                                                                                      | 2      |
| `modules/notifications/notification-scheduling.module.ts`                                       | Provides and exports `NextOnPisteService`                                                                                                                                                                      | 2      |
| `modules/notifications/notice-texts/piste-texts.ts` (new)                                       | The eight texts                                                                                                                                                                                                | 1 to 4 |

---

### Task 0: The papers of the track

**Files:** Modify `docs/notes/quick-wins-2026-10-08.md` (after line 4397), `docs/superpowers/specs/2026-12-23-you-are-next-alert-design.md`. Create this plan.

- [ ] **Step 1:** In the register, add a section "Rulings — operator, 2026-12-23 and 2026-12-24: 'You are next'" with one row for each of 1701 to 1707, and the sentence `**Rulings 1701 to 1799 belong to the track of the three features of 2026-12-23** (1701 to 1739 "You are next", 1740 to 1759 head-to-head, 1760 to 1799 the public app with no network).`
- [ ] **Step 2:** In the spec: status line "approved by the operator on 2026-12-23, being built"; the numbers 1701 to 1705 in the decisions table; two new rows F (1706) and G (1707) with their stories; section 2 step 3 and the first table of section 1 corrected to say them; "a voided bout calls no seam" removed (Task 2 closes it: `onMatchVoided` exists).
- [ ] **Step 3:** `pnpm exec prettier --check` on the three files. Commit `docs(specs): the plan of "you are next", and rulings 1701 to 1707`.

---

### Task 1: The planned alert reads its piste (the Fighter's own)

**Files:** Create `workers/piste-queue.ts`, `workers/read-piste-queue.ts`, `workers/alert-at-piste.ts`, `notice-texts/piste-texts.ts`, and tests `piste-queue.test.ts`, `read-piste-queue.test.ts`, `alert-at-piste.test.ts`, `alert-at-piste.fixtures.ts`. Modify `notification-scheduler.worker.ts` (`scheduleReminder` line 361, `ScheduledNotificationJob`, `process`), `duty-alert-rings.ts` and its readers (rename), `packages/i18n/src/messages/{en,fr}/notices.ts`, `docs/ARCHITECTURE.md`.

**Interfaces — Produces:**

```ts
// piste-queue.ts (pure)
export const PISTE_BREAK_MS = 30 * 60_000; // used from Task 2
export const PISTE_GRACE_MS = 3 * 60_000;
export interface PisteBout {
  id: string;
  status: string;
  scheduled_at: string | null;
  started_at: string | null;
  match_number_label: string | null;
}
export function overtaken(queue: readonly PisteBout[], boutId: string): boolean; // ruling 1708
export const boutWaits: (bout: Pick<PisteBout, 'status'>) => boolean; // !hasBeenFought(status, null)
export function inPisteOrder<B extends PisteBout>(bouts: readonly B[]): B[]; // compareLiceMatchOrder
export function boutsBefore<B extends PisteBout>(queue: readonly B[], boutId: string): B[]; // earlier, waits or isLiveStatus, not overtaken
export function lateBy(queue: readonly PisteBout[], boutId: string, now: Date): number; // 0 = not late, else boutsBefore().length

// read-piste-queue.ts
export interface Piste {
  id: string;
  name: string | null;
  zone: string;
}
export interface QueueRow extends PisteBout {
  red_registration_id: string | null;
  blue_registration_id: string | null;
}
export interface BoutAtPiste {
  bout: QueueRow & Record<string, unknown>;
  piste: Piste | null;
}
export async function readBoutAtPiste(
  db: SupabaseClient,
  boutId: string,
): Promise<BoutAtPiste | null>;
export async function readPisteQueue(
  db: SupabaseClient,
  piste: Piste,
  at: string,
): Promise<QueueRow[]>; // at: an instant of the day

// alert-at-piste.ts
export type AtPiste = { step: 'as_queued' } | { step: 'drop' } | { step: 'late'; text: NoticeText };
export async function boutAlertAtPiste(
  deps: { db: SupabaseClient; queue: Queue },
  job: ScheduledNotificationJob,
  now: Date,
): Promise<AtPiste>;

// on ScheduledNotificationJob: `told` also holds what a planned alert said in place of its own words.
export const TOLD_LATE = 'late';
```

`readPisteQueue` filters in SQL on `lice_id`, `status` not `voided`, and `scheduled_at` from `dayStartUtcIso(day)` (included) to the next day's (excluded), the day being `zonedDay(at, piste.zone)`; in code on `tournamentRings`. It returns piste order. The zone comes from `eventZone(lices.events.timezone)`. The next day's start is resolved on its own: a day may last 23 or 25 hours.

- [ ] **Step 1: Failing tests, the rules** (`piste-queue.test.ts`), a table with now = 10:50 and Alice's bout at 11:00:

| Queue before hers                                                     | `lateBy` |
| --------------------------------------------------------------------- | -------- |
| nothing                                                               | 0        |
| one in play, planned 10:45                                            | 0        |
| one in play planned 10:30, one waits planned 10:45                    | 2        |
| two wait, planned 10:52 and 10:56 (a 30-minute lead)                  | 0        |
| in play 10:45, waits 10:50, now 10:50:00.100                          | 0        |
| in play 10:30, waits 10:47:00 (3 minutes: passed)                     | 2        |
| in play 10:30, waits 10:47:01                                         | 0        |
| waits 10:20, two later ones completed with a start, one in play 10:45 | 0        |
| waits 10:20, one later one in play 10:30                              | 2        |
| waits 10:20 and 10:30, two later ones forfeited, no start             | 2        |
| paused 10:20, two later ones started, waits 10:45                     | 0        |
| in play 10:30, waits 10:45, waits 10:55                               | 3        |
| completed 10:30, completed 10:45                                      | 0        |
| paused 10:30, waits 10:45                                             | 2        |
| hers is not in the queue                                              | 0        |

And: two bouts at the same minute are ordered `M2` before `M10`.

- [ ] **Step 2: Failing tests, the read** (`mockSupabase` with `rows`): asserts the select strings with `selectsFor` (each embed named once), the four filters with `filtersFor`, that a bout of yesterday, of another piste, of a draft Tournament and a voided one are left out, that a New York Event at 22:00 local keeps the right day, and that a failed read throws.
- [ ] **Step 3: Failing tests, the worker** (`alert-at-piste.test.ts`, through `NotificationSchedulerWorker.process`), one per row of the spec's table:
  - in play, paused, completed: no push, answer `dropped`, log `Dropped match_starting for bout-1: in play or over`;
  - no piste; no planned time: the queued words are sent;
  - late with 3 before: body holds "Piste 2 a du retard : 3 combats avant le vôtre." and "Piste 2 is running late: 3 bouts before yours.", answer `sent`, and `updateData` was called with `told: 'late'` and every other field of the job kept;
  - on time: the queued words, and no `updateData`;
  - a failed read of the queue rejects, and no push is sent;
  - `workshop_starting` reads no piste.
- [ ] **Step 4: Failing test, the memory**: `scheduleMatchStartingMany` queues with `removeOnComplete: { age: 86_400 }`; a retime removes a completed job and adds the new one; `scheduleMatchStartingMany(ids, now, { newSides })` touches the new side's job only.
- [ ] **Step 5:** Run them: `pnpm --filter @myclash/api exec vitest run src/workers/piste-queue.test.ts src/workers/read-piste-queue.test.ts src/workers/alert-at-piste.test.ts`. Expected: FAIL (modules not found).
- [ ] **Step 6: Implement.** In `process`, the piste is asked after `reasonToDrop`. `matchLate(piste, before)` uses the keys `notices.pisteLate.*`:
  - fr: title "Votre piste a du retard", body "{piste} a du retard : {before} combats avant le vôtre. Nous vous préviendrons quand ce sera votre tour.", stand-in "Votre piste";
  - en: title "Your piste is running late", body "{piste} is running late: {before} bouts before yours. We will tell you when you are next.", stand-in "Your piste".
- [ ] **Step 7:** `toJobData` copies a fixed list: `subject` and `about` join it when Tasks 3 and 4 need them. `HeldAlert.data` gains `told`. `referee-own-alert.test.ts:373-384` asserts that a bout's alert leaves the queue: this slice reverses it on purpose. Tests that hand the worker a bout alert with `{}` as queue or a `matches` seed with no `status` get a seed that says it waits. Do not loosen an assertion.
- [ ] **Step 8:** Seen red, one at a time: `isLiveStatus` out of `boutsBefore`; `<= now` out of `lateBy`; the voided filter; the day's end; `tournamentRings`; the drop; `updateData`.
- [ ] **Step 9:** `ARCHITECTURE.md` §11ter: the "Your match starts" row and one bullet. Run `gates-select.sh`. Review. Commit `feat(api): a fighter's alert says when her piste is late, and is silent once her bout began`.

---

### Task 2: "You are next" (the Fighter's own)

**Files:** Create `workers/next-told.ts`, `workers/next-on-piste.service.ts`, tests for both, `modules/matches/clock-next-on-piste.test.ts`, `modules/notifications/next-on-piste-coverage.test.ts`. Modify the files of the table above marked 2, and `di-wiring.regression.test.ts`.

**Interfaces — Consumes:** Task 1's. **Produces:**

```ts
// piste-queue.ts
/** Null: the piste has not begun its day, or nothing waits. `held`: told only to who was promised it (1706). */
export function nextUp<B extends PisteBout>(
  queue: readonly B[],
  now: Date,
): { bout: B; held: boolean } | null;
export function inPlay<B extends PisteBout>(queue: readonly B[]): B[]; // isLiveStatus, not overtaken

// next-told.ts (pure)
export interface NextTold {
  liceId: string;
  startsAt: string;
} // `toldNext` on ScheduledNotificationJob, written as it is sent
export const TOLD_NEXT = 'next';
export function nextStands(held: HeldAlert | null | undefined, at: NextTold): boolean; // ruling 1707
export function tellsNext(
  planned: HeldAlert | null | undefined,
  at: { held: boolean; startsAt: string; now: Date },
): boolean;

// next-on-piste.service.ts
export class NextOnPisteService {
  movedOn(...matchIds: string[]): void; // starts the step, never throws, logs a failure
  async tellNextOf(matchIds: readonly string[]): Promise<void>; // ids in `inListChunks`, each piste once
}

// NotificationSchedulerService: `claimedUsersByMatch(rows, names?)` becomes public.
// Kind `match_next` in ImmediateNotificationKind. CHECKS: boutIsPublic. WANTED: holdsAFightersRow.
```

`tellsNext` reads the planned alert only if it was set for this same start (`data.startsAt`, compared as instants): a "late" for 11:00 promises nothing about a bout moved to 15:00. Then, in this order: it went as `late` → yes; `held` → no; it went as `soon` (sent, no `told`) and `now` is at most `PISTE_GRACE_MS` after `startsAt`, or it rang less than a minute ago → no; else yes.

`tellNextOf`: pistes of these bouts → for each, `readPisteQueue(piste, now)` → `nextUp` → `claimedUsersByMatch` for W and the bouts in play → for each account of W not in play there: a `match_next` that waits, or that was sent and `nextStands` → skip; `tellsNext` false → skip; else `sendImmediate({ kind: 'match_next', entityId: W.id, userId, title: '', body: '', url: '/notifications' }, { replace, delayMs: NEXT_SETTLE_MS })`, `replace` only when a finished one is held: two steps at once then add one id twice, and BullMQ keeps one.

At fire (`match_next`): read the bout, its piste and the queue of now's day. Send only if `nextUp` is this bout and `tellsNext` still holds; else drop, log `no longer next`. Before the push, `updateData({ ...job, toldNext: { liceId, startsAt } })`. A planned alert whose `match_next` stands sends nothing: `updateData({ ...job, told: 'next' })`, log `told by the piste`, answer `ALERT_SENT` (the reader was told).

- [ ] **Step 1: Failing tests, `nextUp`**: at 08:00 a forfeited bout, the first planned 09:00 → null; at 08:35 the 09:00 bout forfeited, W at 09:08 → null; at 12:30 the 14:00 bout forfeited, W at 14:08 → held; at 09:01 on a paper piste, bout 1 completed by hand → bout 2; bout 3 waits, 4 in play → 3; 4 completed and 5 in play → 6 (1708); an early piste, the bout before in play, W 45 minutes ahead → not held; none waits → null; previous planned 30 min before → no break; 31 min → break, also when the previous is completed; W is the first of the day and a later bout was played → no break.
- [ ] **Step 2: Failing tests, `next-told`**: sent for 11:00 at 10:20, bout now 11:10 same piste → stands; sent at 11:38 for 11:00, now 11:40 → stands; now 15:00 → does not; another piste → does not; dropped, failed, waiting → does not. `tellsNext`: one case per line of its order, `late` when held → yes (1706); `late` for 11:00 with the bout now at 15:00, held → no; `soon`, two minutes after the start → no, four minutes after → yes; `soon` that rang 20 seconds ago, start passed → no.
- [ ] **Step 3: Failing tests, the service**: the job asserted whole; no email and no preference on it; a Fighter in play there is skipped, then told when that bout ends; told `soon` before 11:00 is skipped, at 11:00 she is told; three Starts sent one by one, the worker running between them and time moving one second each, ring only the last one's next bout; a Fighter out with bouts on two pistes tells both; two steps at once queue one job; a bout over sends none; a forfeit and a hand result tell the next; a `match_next` that was dropped is sent again; one that stands is not; two bouts of one piste read it once; a failed read is logged and `movedOn` does not throw; no account → no job.
- [ ] **Step 4: Failing tests, at fire** (through `process`): first in line → "Vous êtes au prochain combat sur Piste 2 : LSW-P4-M01. / You are next on Piste 2: LSW-P4-M01."; no longer first, moved to 15:00, moved to a piste not begun → dropped, `no longer next`; planned alert after a standing "next" → silent, answer `sent`; after "next" and a move to 15:00 → rings (1707); moved to Piste 4 → rings.
- [ ] **Step 5: Failing tests, the doors** (`clock-next-on-piste.test.ts`): a spy for the step is called once with the bout for: Start, Resume, Start on a copy, saved Start, saved Start on a copy, saved Resume, Reopen. It is not called for Halt, End, Reset, nor when the completion won the bout. A step that throws leaves the answer to the pad unchanged. `MatchCompletionService`: called after the four side effects at completion, and at a void; `onMatchCompleted` settles while the step still runs. `MatchAlertRefresherService`: `refresh` and `refreshNames` call it before the alerts are set, best effort.
- [ ] **Step 6: The guard** (`next-on-piste-coverage.test.ts`, TypeScript AST as `match-alert-coverage.test.ts`): (a) in `clock.service.ts`, each method that calls `writeIfNotCompleted`, `writeBout`, `writeBoutInPlay`, `inPlay` or `startOnCopy`, those writers apart, holds a call of `movedOn`; the detector must find `record` and `finishSavedPress`; (b) no other API source updates `matches` with a literal `status: 'running'`.
- [ ] **Step 7:** Run all: FAIL. Implement. `ClockService` and `MatchCompletionService` take it as `@Optional() private readonly nextOnPiste?: NextOnPisteService` (never `| undefined`), imported as a value; `di-wiring.regression.test.ts` gets both, and asserts that `NotificationSchedulingModule` exports it. In `MatchAlertRefresherService` it is required: its two hand-built instances (its own test, `duty-move-notice.fixtures.ts`) take it. `notification-job-id.test.ts` lists the kinds by hand: each task adds its own. Keys `notices.matchNext.*`: titles "Votre combat est le prochain" / "You are next", stand-ins for bout and piste.
- [ ] **Step 8:** Seen red: the call out of `record`; out of `finishSavedPress`; the in-play skip; each line of `tellsNext`; each condition of `nextStands`; the second look at fire; `replace`.
- [ ] **Step 9:** The four offline tests of hard rule 3: `tests/e2e/06-offline-sync.spec.ts`, `08-offline-custom-ruleset.spec.ts`, `40-offline-bout.spec.ts`, `tests/a11y/pad-offline-drill.spec.ts`. Expected: PASS. If the local stack cannot run them, say so and read them in CI before the push to `main`.
- [ ] **Step 10:** `ARCHITECTURE.md` §11ter: a new row "You are next on your piste | immediate | main only" and its bullet. `gates-select.sh`. Review. Commit `feat(api): "You are next" when the bout before starts, whatever the plan says`.

---

### Task 3: The followers

**Files:** Modify `follow-notification-scheduler.worker.ts` (`replaceJob`, `applyMatchFollows` lines 281-284), `alert-at-piste.ts`, `next-on-piste.service.ts`, `notification-scheduler.worker.ts`, `alert-visibility.ts`, `alert-still-wanted.ts`, `piste-texts.ts`, both `notices.ts`, `ARCHITECTURE.md`. Tests beside each.

**Interfaces — Produces:**

```ts
// ScheduledNotificationJob
about?: { fighter?: string; referee?: string; role?: string | null; bout?: string | null }; // names, for words chosen as it is sent
// FollowNotificationSchedulerService
async followersOfBout(boutId: string): Promise<Array<{ userId: string; fighter: string }>>; // one per account; getMatches, getRegistrations, getClaimedMatchFollows
// Kind `follow_match_next`. CHECKS: boutIsPublic. WANTED: followsAFighter.
```

- [ ] **Step 1: Failing tests:**
  - `follow_match_starting` is kept one day, with `startsAt` and `about.fighter`; an unfollow removes one that still waits, never one that fired (the review of this slice).
  - Names door: a follower of the known Fighter whose alert was SENT is not queued again when the opponent's name comes; one whose alert waits is written again (`!hasFired(held)`).
  - At its minute, each row of Task 1's table for `follow_match_starting`; late: "Léa Martin combat plus tard que prévu : Piste 2 a du retard, 3 combats avant. Nous vous préviendrons quand ce sera son tour. / Léa Martin fights later than planned: Piste 2 is running late, 3 bouts before. We will tell you when it is their turn."
  - The step tells W's followers: "Léa Martin est au prochain combat sur Piste 2 : LSW-P4-M01. / Léa Martin is next on Piste 2: LSW-P4-M01."; also when Léa is in play there; once for an account that follows both Fighters; not for one with `notify_match_start` off, nor when the follow is gone at fire.
  - A Fighter who also follows her opponent gets her own message and the follower's, as the two planned alerts today.
  - The select string and filters of `followersOfBout`.
  - `follow-notification-scheduler.duty-retime.test.ts:83-92` asserts that a sent follower alert leaves the queue: reversed on purpose.
- [ ] **Step 2:** Run: FAIL. Implement; the planned job id of a follower is `buildFollowNotificationJobId`, of the new kind `buildNotificationJobId`. A failed read of the followers does not stop the Fighters' own messages: own first, then followers, each logged on its own.
- [ ] **Step 3:** Seen red: `hasFired` out of the names door; the switch; the kept memory.
- [ ] **Step 4:** §11ter, `gates-select.sh`, review, commit `feat(api): followers hear that a piste is late, and that their fighter is next`.

---

### Task 4: The referees and their followers

**Files:** Create `workers/duty-at-piste.ts` and its test. Modify `alert-at-piste.ts`, `next-on-piste.service.ts`, both schedulers (`about`), `alert-visibility.ts`, `alert-still-wanted.ts`, `duty-alert-rings.ts` (header), texts, `ARCHITECTURE.md`.

**Interfaces — Produces:**

```ts
// duty-at-piste.ts
export interface DutyAtPiste {
  ring: DutyRing<LockedDuty>;
  firstBoutId: string | null;
} // the earliest placed bout that waits, then the id
export async function readDutyAtPiste(
  db: SupabaseClient,
  dutyId: string,
): Promise<DutyAtPiste | null>; // lockedRowsOfDuty + readDutyStarts + ringOf
export async function dutiesOpenedBy(
  db: SupabaseClient,
  boutId: string,
): Promise<Array<{ duty: DutyGroup<LockedDuty>; ring: DutyRing<LockedDuty> }>>;
// lockedDutiesOfBouts([boutId]), grouped; kept when not under way and this bout is planned at `ring.next`

// Kinds `referee_next`, `follow_referee_next`; `subject` = dutyAlertKey, entityId = ring.row.id.
// CHECKS: dutyIsPublic. WANTED: holdsTheLockedDuty and followsTheReferee.
```

At the planned minute of `referee_starting` and `follow_referee_starting`, in this order: the "next" of this duty and reader stands for `job.startsAt` → silent, `told: 'next'`, answer `sent`; no bout of the duty waits → drop, `in play or over`; the duty is under way → as queued, as today; else the first bout's row of the table, late or as queued. The answer stays `sent` for a late message, so `toldOf` reads it as told for that start with no change to `duty-alert-rings.ts`.

What the referee was told is asked through `toldOf` (exported from `duty-alert-rings.ts`), with his lead and his `referee_duty_moved` message: a message that took the reminder's place counts as `soon` (ruling K2). `toJobData` carries `subject` and `about`: without `subject` the worker looks for the "next" of a duty under the wrong id.

- [ ] **Step 1: Failing tests** (each planned alert is queued by `scheduleRefereeAssignmentStarting` and that very job is fired; none is built by hand):
  - Pool 4 waits behind three late bouts of Pool 3: "Votre arbitrage commence plus tard que prévu (Table) : Piste 2 a du retard, 3 combats avant. … / Your duty starts later than planned (Table): Piste 2 is running late, 3 bouts before. We will tell you when it is next."; a second lock after it sets nothing for the same start.
  - The last bout of Pool 3 starts: "Votre arbitrage est le prochain sur Piste 2 : Table. / Your duty is next on Piste 2: Table."; a one-bout duty adds its code; his followers read his name.
  - Not sent: the duty is under way; it is unlocked (at the step and at fire); its first bout is another one; told `soon` before the start; after a break unless told `late`.
  - Told "next" at 9:40 for 10:00, first bout starts 9:42, planned minute 9:50: silent; then a retime of the last bout by 5 minutes sets an alert that is silent too (Review Focus 5).
  - `referee_duty_moved` and its reminder: the tests of `duty-move-notice*.test.ts` pass unchanged, and one new case has a piste in its seed (theirs have none, so the new branch never runs there). Zoé reads "now starts at 13:40" at 13:30: no "next" at 13:35.
  - A Swiss round held bout by bout on two pistes: the first bout's own piste decides.
- [ ] **Step 2:** Run: FAIL. Implement. `duty-alert-rings.ts` header gains: "'Your duty is next' (`next-on-piste.service.ts`) is another notice: it is sent as the bout before starts or ends, and sets no alert."
- [ ] **Step 3:** Seen red: the under-way check; the "next stands" check before it; the lock; the followers' check.
- [ ] **Step 4:** §11ter, `gates-select.sh`, review, commit `feat(api): a referee's duty follows its piste too, and so do his followers' alerts`.

---

### Task 5: Close

- [ ] **Step 1: By hand**, on a TEST Event with the worker beside the API (`PORT=4001 node apps/api/dist/main.js --worker`) and one phone subscribed: a piste of four bouts played late, then played early. Write down what rang and when. If the local stack is not up, say so in the report; do not claim it.
- [ ] **Step 2:** `myclash.md` (lines 79 and 133: the ring follows the piste), the state of the ruling rows in the register, the spec to `docs/superpowers/archive/specs/` with its closing notes, this plan deleted.
- [ ] **Step 3:** Full `myclash-gates` chain, once. Rebase on `origin/main`. Push `HEAD:main`. Watch CI to the end. Commit subject: `docs(specs): "you are next" is built: the spec is archived, the plan goes`.

## Named, not closed

- With two worker processes, a planned alert and "You are next" can both ring in the same minute.
- A piste run on paper whose results are typed in one go after the Pool: each typed result can call the next bout's people, already fought. The server cannot see it.
- A Reset, and a lock of the referee board, run no step. After a Start pressed by mistake at the minute of a ring, that ring is lost; the piste's next move tells her.
- A failed read fails the job and nothing retries it, as every alert today.
- A bout moved AWAY from a piste does not make that piste step: the retime seam knows where the bouts are, not where they were. The next Start or End there does.
- The first bout of a piste's day gets no "You are next": the planned ring tells it.
- A referee whose duty started early with no "next" sent (the first of the day) still hears his planned ring at work, as today.
- Team bouts: today's planned alert reaches nobody for a side that is a team (`claimedUsersByMatch` reads Registrations only). The new messages reach the same: nobody. Team bouts do count in a piste's queue. Referees of team bouts are told.
