# S4 — the programme before the draw, and the Tournament that ends by itself — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended)
> or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax
> for tracking.

**Goal:** Suggest reserves time for every part of a format not drawn yet, marked "Estimated"; a draw says
when it outgrows its block; one shared check ends a Tournament and shows its places when the format's last
part is over; plus the five leftovers of rulings 82-87.

**Architecture:** a leaf API module `format-progress` answers "is the format's last part over?" for both
`TournamentCompletionService` and `TournamentPlacementService` (ruling 78). A pure API file
`programme/format-estimate.ts` turns a format and a head count into bouts per part; Suggest and the draws
turn bouts into minutes with today's helpers. The "Estimated" mark and the block display name are derived
at read, never stored.

**Cost on a bout save (accepted, named):** `lastPartOver` adds at most 4 small indexed reads after each
bout end (format, phases, bout statuses, Swiss rounds when the last part is Swiss), where a Tournament
without a bracket used to stop after one. It runs after the result is written, inside the existing
swallowing wrapper (`match-completion.service.ts:125-135`), so a failure never fails the save; online,
the pad's save answer waits a few more milliseconds; offline, the pad scores from its queue as today (hard
rule 3, unchanged). The live page's `drawnParts` is one read of the Event's phases.

**Tech Stack:** NestJS + Supabase (PostgREST) API, Next.js web-admin / web-public, `@myclash/types`,
`@myclash/rules/scheduling`, `@myclash/i18n` (EN/FR), Vitest, Playwright on the isolated stack.

**Spec:** `docs/superpowers/specs/2026-12-16-programme-and-finish-design.md` (approved, ruling 88). Rulings
3, 71, 72, 74-88 in the wizard plan's table.

## In plain words

- **Before the draw.** Marie presses Suggest on Friday. Each Tournament gets its Pools, Swiss and bracket
  blocks even when nothing is drawn, sized from the cap (or the registered Fighters, whichever is larger).
  Those blocks say "Estimated" on her programme and on the public timetable until their phase is drawn.
- **At the draw.** If the drawn bouts need more time than their block, the Pools / Bracket / Swiss page
  says how many minutes more, with a link to the programme. Nothing is refused, nothing moves.
- **The end.** A Tournament ends by itself when the last part of its format is over: Pools-only after
  its last Pool bout (or a void of it), Swiss-only when the Swiss phase ends or is finished early, with a
  bracket when the bracket has a champion. The places appear at that moment and not before — today a
  "Pools, then bracket" Tournament shows Pool places as final before the bracket is drawn.
- **A bout put back.** Today a bout put back to fight (a forfeit taken back, a Fighter brought back) does
  not restart an ended Tournament. Now it does, as a reopened bout already does.
- **Locked.** An ended Tournament's format cannot change: "This tournament has ended. Set it back to
  running first."
- **Leftovers.** The gate also lists hard-to-read functions (never blocks). The overview hides its SWISS
  column with no Swiss. The readiness link opens the right page. A damaged format is named on its
  Tournament's pages instead of "Could not load". Block names follow the reader's language.

## Corrections to the spec found while planning (folded into Task 7's commit; numbered as found)

1. The estimate cannot live in `@myclash/rules`: `@myclash/types` imports rules (`format-cards.ts` →
   `@myclash/rules/pad`), so rules cannot take a `TournamentFormat`. It lives in
   `apps/api/src/modules/programme/format-estimate.ts`, using rules' `totalMatches`, `totalBracketMatches`,
   `totalDoubleElimMatches`, `recommendedRoundCount`, `computePoolSizes`.
2. The public timetable draws competition blocks from bouts (`schedule-grid-data.ts:201`
   `buildScheduleBlocks`) and programme blocks only for admin/break bars (:221-238): an estimated block
   has no bouts, so it must be drawn from the programme block itself (Task 10).
3. Head count (ruling 74, safe direction): before any part of the Tournament is drawn (correction 5's
   meaning), `N = max(cap, entrants)` when a cap is set, else `entrants`; once a part is drawn,
   `N = entrants` (the field is known). `entrants` = the overview's `entrantCount` owner.
4. Bout ends that never asked the completion: a void (`matches.service.ts:294`, `'voided'` write at :346
   calls nothing) and a bout put back (`voidForfeit` `match-forfeits.service.ts:879`, `out-bouts.ts:326`
   `restoreMatchState`) — Task 4.
5. "Estimated" ends when the part is DRAWN (ruling 75's words), not when it has bouts: a prepared pool
   round already has bout rows without names (`prepare_pool_round`, 0320; `prepare-round.service.ts:17-19,
62-69`). Drawn = a Pool phase with `drawn_at` (`pool-phases.ts:17,29`); a Swiss phase that exists; a
   bracket phase that exists (a bracket prepared in advance has its real bouts and size, decision 36).
   Suggest still sizes a prepared round from its bout rows (they are the real count).
6. A Fighter's own schedule (`web-public/app/me/events/[eventSlug]/schedule/page.tsx:24,65`) shows only
   admin and break blocks: no competition block, so no "Estimated" chip there. Ruling 75 names the admin
   programme and the public timetable; the spec's mention of `ScheduleView.tsx` is dropped.
7. "Capped by `bracketSize`" (spec §5) is wrong: a size below the field is refused at Generate
   (`bracket-shape.ts:68`), so F is never capped; a size above it adds byes, not bouts.
8. The complexity signal needs no new CI step: warn findings print inside the existing "Check code
   complexity budget" step and exit 0 (spec leftover 0 said "joins the chain as a step").

## Global Constraints

- Hard rules 1, 3, 4, 6, 9, 10 (CLAUDE.md). No scoring-pad change; the four offline specs stay green.
- Every user-facing sentence in EN and FR, literal keys (`t('…')` with the literal key string).
- One commit per task; commitlint: subject ≤ 100 chars, first letter lowercase; message via `git commit -F`.
- A new function > 50 lines or a file > 400 (`wc -l`) is split in the same commit, never baselined; the
  complexity hook's note is acted on at once.
- Every new test is seen red on the old code or by a deliberate break that reaches the old behaviour
  (`falsify.mjs`), then restored with `git restore`.
- Supabase mocks ignore `.select()` columns and `.rpc()` args: assert the select string.
- Migration: exactly one, `packages/db/migrations/0323_programme_block_display_name.sql` (Task 15).
- Constants: Swiss bouts per round `⌊N/2⌋`; Generate's Pool target default `8` (one owner); complexity
  signal threshold `15`, at most `20` lines listed; web-admin page-load budget raised only in its own
  commit naming ruling 86.
- A new reader of pool phases (`type = 'pool'`) uses `poolPhasesOf` (`phases/pool-phases.ts`) or is added to
  `LIST_READERS` in `apps/api/src/pool-phase-reads.test.ts` with its reason — Tasks 2, 8, 9. Counts after
  Task 8: `programme.service.ts` 2 → 1 (only :657 moves; :2065 stays); `suggest-stats.ts` 1 only if it
  reads `from('phases')` itself (the pattern counts a line only in a file that also reads `phases`,
  `pool-phase-reads.test.ts:69-76`).
- Existing complexity-baseline entries (line-keyed, `docs/code-quality-complexity-baseline.json`) are
  re-pointed when an edit moves their lines (`baseline-audit.mjs`; "NOT A PURE SHIFT" = split). Only NEW
  long functions are never baselined.
- A task that changes an API DTO or a declared response type runs `pnpm openapi:client` and commits
  `packages/api-client/src/generated/schema.ts` with it (`quality:openapi-drift`, `ci.yml:255`). The
  generate endpoints declare no response type, so `overBlock` (Task 11) changes no client type.
- Words read by both web-admin and web-public live in the `common` namespace (`packages/i18n/src/surfaces/
public.ts:1-8` has no `organizer`; `admin.ts` has no `publicApp`); a surface test pins each new key in
  both surfaces (pattern `packages/i18n/src/index.test.ts:52-54`).
- New 409 codes: `tournament_completed`, `format_damaged`. New Suggest warning code: `too_few_entrants`.
  New draw answer field: `overBlock: { minutes: number } | null`.

## Review Focus

1. **A damaged format during Suggest** — one broken Tournament must not fail the whole Suggest: it gets no
   block and a `format_damaged` warning naming it. Test in Task 8.
2. **More registered than the cap** (an organiser added Fighters by hand) — the estimate never counts
   fewer than are registered. Test in Task 7.
3. **Suggest pressed again after round 1 is drawn** — round 1 is read from its bouts, round 2 is
   estimated from the real round-1 field through `plannedTiers`, never from the cap. Test in Task 8.
4. **The last Pool bout of a Pools-only Tournament ends by a withdrawal** (one `completeUnits` call for a
   whole Pool phase) — the Tournament still ends once, one results notice. Test in Task 4.
5. **A team Tournament** — counts teams (cap counts teams), a team format's three cards only. Test in
   Task 7.

---

### Task 1: The report-only complexity signal (rulings 72, 87)

**Files:**

- Modify: `scripts/check-complexity.mjs` (TS parser at :98-135; findings at :211-216)
- Create: `scripts/lib/cognitive-complexity.mjs` (the score; keeps the gate file under 400)
- Test: `scripts/check-complexity.test.mjs`, `scripts/lib/cognitive-complexity.test.mjs`
- Modify: `.claude/skills/myclash-gates/SKILL.md:191-201` (one line: the warn list exists, never fails)

**Interfaces:**

- Produces: `cognitiveComplexity(node: ts.FunctionLikeDeclaration, sf: ts.SourceFile): number`.

- [ ] **Step 1: Write the failing tests.** Score cases (SonarSource rules, simplified): +1 per `if`,
      `else if`, `else`, `for`/`for…of`/`for…in`/`while`/`do`, `catch`, `switch`, `?:`, each run of the same
      `&&`/`||` sequence; + nesting level for `if`/loops/`catch`/`switch`/`?:` nested inside another; a
      nested function resets nothing but adds nesting. Assert: flat function = 0; `if (a) { if (b) {} }` =
      3; `a && b && c || d` = 2. Gate case: a fixture function scoring 16 yields a `{level:'warn'}`
      finding and the run exits 0; 21 such functions → 20 lines plus one line "1 more above 15". With
      `--files a.ts b.ts`: every function above 15 in those files, uncapped, and the line/size limits still
      checked for them (so each S4 task's Step 4 can measure its own files).
- [ ] **Step 2:** `node --test scripts/lib/cognitive-complexity.test.mjs scripts/check-complexity.test.mjs` → FAIL.
- [ ] **Step 3:** Implement; in the gate, for each named function already walked, push
      `{ level: 'warn', message: 'hard to read — <path>:<line>: score N: <name>' }` when N > 15, sorted
      worst first, capped at 20 + the count line (repo run) or uncapped (`--files`). No baseline, no CI
      step change (warn findings exit 0: `scripts/lib/gate.mjs:53-55,121-123,200-203`).
- [ ] **Step 4:** Tests PASS; `pnpm quality:complexity` exits 0 and prints the list. From here on, every
      task's Step 4 also runs `node scripts/check-complexity.mjs --files <the task's changed .ts/.tsx>`;
      a new function above 15 is simplified or named in the task's report.
- [ ] **Step 5: Commit** `feat(quality): the complexity gate also lists hard-to-read functions, never failing (ruling 72)`.

### Task 2: The shared check `format-progress` (ruling 78, spec §1)

**Files:**

- Create: `apps/api/src/modules/format-progress/format-progress.module.ts` (leaf: no imports; Supabase is global)
- Create: `apps/api/src/modules/format-progress/format-progress.service.ts`
- Create: `apps/api/src/modules/format-progress/last-part.ts` (pure)
- Create: `apps/api/src/modules/format-progress/bracket-over.ts` (moved `bracketHasChampion` body + `resetOwed`
  from `tournament-completion.service.ts:124-152, 216-259`)
- Test: `format-progress.service.test.ts`, `last-part.test.ts`

**Interfaces:**

- Produces: `type LastPart = { kind: 'bracket' } | { kind: 'swiss' } | { kind: 'pools'; round: PoolRound }`;
  `lastPartOf(format: TournamentFormat): LastPart`;
  `FormatProgressService.lastPartOver(tournamentId: string): Promise<{ over: boolean; lastPart: LastPart | null; livePhaseId: string | null }>`
  (`lastPart: null` = damaged format, logged with the Tournament id);
  `FormatProgressService.setAsideBoutIds(tournamentId: string): Promise<Set<string>>` (bouts of a
  finalised Swiss phase in rounds after `finalized.atRound`, ruling 80).

- [ ] **Step 1: Failing tests.** `lastPartOf`: ending single/double → bracket; ending none + start
      swiss/pools-swiss → swiss; ending none + pools, poolRounds 2 → `{pools, round 2}`; start none →
      bracket. Service (mocked Supabase, select strings asserted): each row of spec §1's table in "not over"
      and "over"; a part not made yet → not over; default format with Pools over and no bracket → not over;
      Swiss finalised with a paired round unfought → over; a damaged `format_json` → `{over:false,
  lastPart:null}` and a logger.warn naming the id; bracket over keeps today's three conditions
      (bout left, bout with no winner, reset owed) — port the existing completion tests that cover them —
      with "bout left" also minus the set-aside ids (a bracket may follow a Swiss phase finished early,
      `phases.service.ts:255-257`): Swiss finished early with an unfought round, bracket has a champion →
      over (spec §2: "the shared check does too").
- [ ] **Step 2:** run → FAIL (module missing).
- [ ] **Step 3:** Implement. Pools over = the round's phase exists, has bouts, and no bout of the
      Tournament is outside `completed`/`voided` (minus set-aside ids). Swiss over =
      `config.finalized` set, or every configured round complete: read only `phases.config_json`
      (`parseSwissConfig`) and `swiss_rounds.status` — never `loadSwissContext`
      (`swiss-standings-loader.ts:66-111` embeds persons and throws BadRequest; this runs inside every
      bout save). Format read: `formatOrDamaged`.
- [ ] **Step 4:** PASS. `node scripts/check-complexity.mjs` clean for these files.
- [ ] **Step 5: Commit** `feat(phases): one check says when a tournament's format has its last part over (ruling 78)`.

### Task 3: The auto-finish asks the shared check (spec §2, rulings 79, 80)

**Files:**

- Modify: `apps/api/src/modules/tournament-completion/tournament-completion.service.ts` (header :14-37,
  `settleAfterBout` :52-59, `unfinishedBouts` :112-121; delete the moved code)
- Modify: `tournament-completion.module.ts` (import `FormatProgressModule`)
- Modify: `apps/api/src/modules/swiss/swiss-finalise.service.ts` (:30 `finalise`, :57 `unfinalise`), `swiss.module.ts:28-35` (imports)
- Test: `tournament-completion.service.test.ts`, `swiss-finalise.service.test.ts` (or its existing test file)

**Interfaces:**

- Consumes: Task 2's `lastPartOver`, `setAsideBoutIds`.
- Produces: unchanged public methods; `settleAfterBout` semantics: open + `lastPartOver.over` → complete.

- [ ] **Step 1: Failing tests** (spec acceptance 3): Pools-only last bout → `completed`, `resultsPublished`
      once; Pools then bracket, last Pool bout → no status write; Swiss-only `finalise` → completed;
      `unfinalise` of a completed one → `running`; a set-aside Swiss bout completed after finalise → still
      completed (no reopen); `reopenUnfinishedOfEvent` ignores set-aside bouts.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement; `finalise` calls `settleAfterBout` after its write (completes when over);
      `unfinalise` calls a new `TournamentCompletionService.reopenUnlessOver(tournamentId)` — reopens a
      completed one only when `lastPartOver` is false after the resume (resuming makes the Swiss phase
      not finished even with no bout paired — `unfinalise` pairs nothing, `swiss-finalise.service.ts:57-82`
      — but a phase finished early AFTER its last round stays over). Tests: finish at a round boundary
      before the last, resume → `running`; finish after the last round, resume → stays `completed`. Both
      wrapped
      like `match-completion.service.ts:125-135` (log, never fail the action). `swiss-finalise.service.ts`
      joins the value-import guard (`matches/di-wiring.regression.test.ts:36-40`). Rewrite the header: the
      format now records what follows the Pools; rules 1 and 2 restated.
- [ ] **Step 4:** PASS. Edit `apps/api/src/module-graph.test.ts`: :249 pins the completion module's imports
      exactly (now notification scheduling + `FormatProgressModule`); pin `FormatProgressModule` as a leaf
      (no imports); the list of modules that complete a Tournament (:246) gains `SwissModule` (Task 3)
      and `RegistrationsModule` (Task 4).
- [ ] **Step 5: Commit** `feat(phases): a tournament ends by itself when its format's last part is over (ruling 3)`.

### Task 4: Every bout end and every bout put back reaches the auto-finish

**Files:**

- Modify: `apps/api/src/modules/matches/matches.service.ts:294-347` (the `'voided'` write)
- Modify: `apps/api/src/modules/phases/match-completion.service.ts` (a public `onMatchVoided(matchId)`
  that asks only `maybeCompleteTournament`; `onBoutPutBack` (:519) also asks `maybeCompleteTournament` —
  i.e. `settleAfterBout`, NEVER `reopenForBoutUndone`: `onBoutPutBack` also receives a void that
  restored a completed result (`swiss/swiss-advance.service.ts:205-212`, `match-forfeits.service.ts:914,
1052-1057`), and `reopenForBoutUndone` reopens with no bout left and cannot skip set-aside bouts
  (`tournament-completion.service.ts:62-64`); `settleAfterBout` reopens only when a bout is left)
- Modify: `apps/api/src/modules/matches/match-forfeits.service.ts:879-965` (`voidForfeit`),
  `apps/api/src/modules/matches/out-bouts.ts:326` callers (`fighter-status.service.ts:281`,
  `teams/team-status.service.ts:247`); the paths that delete bouts — grep `.delete()` near
  `from('matches')` across line breaks (multiline), at least `registrations/assignments.service.ts:465-468`
  `deleteUnplayedBouts` (called at :448, :546): its delete returns `pool_id` only (:465-470), so it also
  returns the phase's `tournament_id` (select widened, asserted); `RegistrationsModule` imports
  `TournamentCompletionModule` (a leaf; `MatchesModule` exports no completion service,
  `matches.module.ts:53-59`) and asks `settleAfterBout` per Tournament touched, wrapped (log, never fail)
- Test: the existing tests of those services; extend `matches/di-wiring.regression.test.ts` (no second
  list) with the writers of `matches.status` to `completed`/`voided`, each asserted to reach
  `settleAfterBout`: `matches.service.ts:318` `setStatus` (completed and voided), `clock.service.ts:692`
  `completeOnEnd`, `fighter-bouts.ts:147` `completeMatch` (via `match-forfeits.service.ts:313`,
  `forfeit-side.ts:75`, `out-bouts.ts:227`), `scoring.service.ts:413, 1032`, `deleteUnplayedBouts`; and
  every `restoreMatchState` caller. The guard reads source text (`di-wiring.regression.test.ts:7-13`): it
  asserts each writer's file names `onMatchCompleted`, `onMatchVoided`, `onBoutPutBack` or
  `settleAfterBout` (behaviour is proved by the service tests in Step 1, not by the guard). A void of a
  bout already completed first reopens (`uncomplete`), then may end again: the second results notice is
  held for a day (ruling 79) — accepted, one test pins one notice. (`match-auto-lock` only locks — `matches.service.ts:1206-1226` — not a writer.)

**Interfaces:**

- Produces: `MatchCompletionService.onMatchVoided(matchId: string): Promise<void>`;
  `onBoutPutBack` additionally calls `settleAfterBout(tournamentId)` (via `maybeCompleteTournament`).

- [ ] **Step 1: Failing tests:** voiding the last unfought Pool bout of a Pools-only Tournament → it
      completes; a forfeit taken back on a bout of a completed Tournament → `running`; a Fighter brought
      back whose bout returns to scheduled in a completed Tournament → `running`; a Pools-only Pool phase
      closed by one withdrawal (`completeUnits`) → completes once, one notice (Review Focus 4); a forfeit
      take-back that RESTORES a completed result in a completed Tournament → stays `completed`; a put-back
      of a set-aside Swiss bout → stays `completed` (ruling 80); the last unfought Pool bout deleted →
      completes.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Commit** `fix(phases): a void ends a tournament and a bout put back restarts it, like any bout`.

### Task 5: The final ranking follows the format (spec §3)

**Files:**

- Modify: `apps/api/src/modules/tournament-placement/tournament-placement.service.ts:71-168`,
  `tournament-placement.module.ts` (import `FormatProgressModule`)
- Test: `tournament-placement.service.test.ts` (:169 "pool-only … every match played" flips)

**Interfaces:**

- Consumes: `lastPartOver`, asked FIRST: `lastPart: null` (damaged) → `undecided(null)` before
  `rounds.rankingAfter` (:72-75), which reads `formatOfTournament` and would throw. Then
  `decided = over && entries.length > 0`; the branch (bracket / swiss / pools) by `lastPart.kind`;
  `livePhaseId` as today. Event statistics reads every Tournament's ranking together
  (`event-stats.service.ts:264`): one damaged format must not fail it — a test there.

- [ ] **Step 1: Failing tests** (acceptance 2): `DEFAULT_FORMAT`, Pools over, no bracket → `decided:false`;
      ending `none` → decided, source pools; Swiss then bracket, Swiss finished, no bracket → false; a
      bracket final decided, bronze unfought → false; damaged → false (no throw).
- [ ] **Step 2:** FAIL (the old :169 case is the red proof). **Step 3-4.**
- [ ] **Step 5: Commit** `fix(placement): no final place before the last part of the format is over`.

### Task 6: A completed Tournament's format is locked; a format save may end it (rulings 77, 81)

**Files:**

- Modify: `apps/api/src/modules/events/tournament-format.ts:149` (`formatColumnOfSave` gains the read
  status), `events.service.ts:3394` (`updateTournament`), `:3771` (`writeTournamentSave`)
- Modify: `apps/web-admin/src/lib/named-refusal.ts:47-67` (`KIND_REFUSALS` + `tournament_completed`),
  `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/_shared/useTournamentFormat.ts:145-170`,
  `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/_components/TournamentVenuesEditor.tsx`
  (the sentence up front, no Save)
- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (one key, EN "This tournament has ended. Set it
  back to running first." / FR "Ce tournoi est terminé. Remettez-le en cours d'abord.")
- Test: `tournament-format.test.ts`, `events.service` update tests, `useTournamentFormat` test,
  `TournamentVenuesEditor` test

**Interfaces:**

- Produces: 409 `{ code: 'tournament_completed', message }` (top-level `code`, `api-exception.filter.ts:212`).
- Consumes: `TournamentCompletionService.settleAfterBout` after a save that changed the format (events
  module already imports the completion leaf).

- [ ] **Step 1: Failing tests:** a format change on a `completed` row → 409 `tournament_completed`; the
      race: read `running`, write with `.neq('status','completed')` added when the format changes (the
      test asserts that `.neq` call itself — the mocks ignore filters), zero rows → re-read; `completed` →
      the same 409, checked BEFORE today's zero-row branches (`events.service.ts:3779-3787`: the
      rules-changed 409 and the NotFound); one save sending `status: 'running'` AND a format change to a
      completed row → refused (the rule: the STORED status decides; set it back to running first, then
      change the format); a save changing "Pools, then bracket" → "Pools only" with
      the Pools over → `settleAfterBout` called and the Tournament completes; a format save whose new last
      part is not over (Pools only, a Pool bout left) → still `running`; a save not touching the format →
      no call; a kind switch on a completed Tournament (it writes `format_json = null`,
      `tournament-kind.ts:143`) is refused by the phases it has (`entrant_kind_set_before_phases`) — one
      test confirms it, no new code; the Format tab of a completed Tournament shows the sentence EN/FR and no Save; a 409
      `tournament_completed` is read before the "exists, overwrite?" reading.
- [ ] **Step 2:** FAIL. **Step 3-4.**
- [ ] **Step 5: Commit** `feat(tournaments): an ended tournament's format is locked; a format save may end it (rulings 77, 81)`.

### Task 7: The estimate (spec §5, ruling 74)

**Files:**

- Create: `apps/api/src/modules/programme/format-estimate.ts` (pure) + `format-estimate.test.ts`
- Create: `apps/api/src/modules/events/entrant-counts.ts`: the pure count `entrantCountsOf` extracted
  from `events.service.ts:1059-1083, 1204-1208` (it takes the rows `getEventDashboardStats` already reads,
  so the dashboard reads nothing twice) returning `{ entrants, waitlisted }` per Tournament (the loop it
  replaces also counts the waitlist, :1067-1076); the two reads (`getRegistrationsForTournaments` :2612,
  `getTeamsOfTeamTournaments` :2598, private today) MOVE into `entrant-counts.ts` as exported functions
  that `EventsService` calls — one copy — and `readEntrantCounts(db, tournaments)` uses them for Suggest
- Modify: `apps/api/src/modules/phases/entrant-reads.ts:161-188` (extract the not-drawn branch as exported
  pure `plannedBracketEntrants(format: TournamentFormat, stillIn: number): number`)
- Modify: `packages/types/src/tournament-format.ts` (export `POOL_TARGET_DEFAULT = 8`); use it at
  `apps/api/src/modules/phases/phases.service.ts:427` and `…/pools/page.tsx:192`
- Modify: the spec (corrections 1-3 above)

**Interfaces:**

- Produces:
  `headCount(input: { cap: number | null; entrants: number; anyDrawn: boolean }): number`;
  `estimateFormatBouts(format: TournamentFormat, n: number): FormatBouts` with
  `FormatBouts = { poolRounds: Array<{ round: PoolRound; perPoolCounts: number[] }>; swiss: number; bracket: number; finals: number }`
  (`perPoolCounts` same meaning as `PoolRoundCount`, so `poolBottleneckMinutes` takes it as is);
  `entrantCountsOf(tournaments: Array<{ id: string; entrant_kind: EntrantKind }>, registrations: Array<{ tournament_id: string; status: string }>, teams: Array<{ tournament_id: string }>): Map<string, { entrants: number; waitlisted: number }>`;
  `readEntrantCounts(db: SupabaseClient, tournaments: Array<{ id: string; entrant_kind: EntrantKind }>): Promise<Map<string, number>>`.

- [ ] **Step 1: Failing tests:** `headCount` — cap 48, 31 entrants, nothing drawn → 48; cap 20, 24
      entrants → 24 (Review Focus 2); drawn → entrants. `estimateFormatBouts` — default format, n 48, pool
      size 6 → 8 Pools of 6 (15 bouts each), bracket 47 + bronze, finals 2; pool size null → target 8;
      two rounds with a cut of 16 → round 2 Pools sized from `plannedTiers`; levels "places" → bracket F =
      Upper only (`plannedBracketEntrants`); Swiss-only n 21 → `recommendedRoundCount(21)` × 10; double
      elimination → `totalDoubleElimMatches(F, { grandFinalReset: true })`; n < 2 → all zero. Team format
      (Review Focus 5) counts teams. Bracket F: `bracketSize` 16 with F 24 → F stays 24 (a size below the
      field is refused at Generate, `bracket-shape.ts`); size null → F (the Bracket page sends no size,
      `bracket/page.tsx:305-306,780`, and `singleElimBracket` plays in, `single-elim.ts:165`); Swiss then
      bracket → F = the Swiss field. `entrantCountsOf`: the select strings and the status rule (waitlist
      apart, withdrawn/disqualified skipped). Known gap, named not fixed: the registration read it
      inherits has no paging (`events.service.ts:2612-2621`), so past 1000 rows it counts too few.
- [ ] **Step 2:** FAIL. **Step 3:** implement; `countBracketEntrants` calls `plannedBracketEntrants`.
- [ ] **Step 4:** PASS (dashboard stats tests unchanged).
- [ ] **Step 5: Commit** `feat(programme): an estimate of a format's bouts before its draw (ruling 74)`.

### Task 8: Suggest reserves the parts not drawn (spec §5)

**Files:**

- Modify: `apps/api/src/modules/programme/programme.service.ts:604-945` (`buildSuggestion`; split the
  per-Tournament stats into `programme/suggest-stats.ts` to stay under the limits); `:2149-2185`
  (`estimateSwissMatchCount` comment ⌈ → ⌊, :629-633 interface comment; its arithmetic extracted as
  `swissBoutCount(entrants: number, roundCount: number): number` and `computeNeededMin` (:188) moved, both
  into `programme/needed-minutes.ts`, for Task 11)
- Modify: `packages/types/src/programme.ts:39-42`: `ProgrammeSuggestion` gains
  `tournamentWarnings: Array<{ code: 'too_few_entrants' | 'format_damaged'; tournamentId: string; tournamentName: string }>`
  (a Tournament-level list: `BlockWarning` (:27-37) needs a `blockId`, and the page shows block warnings
  only beside their block — `programme.tsx:211, 410, 599`)
- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/schedule/programme.tsx:211` (keep the list from
  the Suggest answer) and a list rendered above the blocks after Suggest (not the Generate box :534-541)
- Modify: i18n EN/FR (two keys, with `{tournament}`)
- Test: `programme.service.test.ts` (or a new `programme.estimate.test.ts`)

**Interfaces:**

- Consumes: Task 7. A part with bouts → today's counts; a part without → the estimate's. A completed
  Tournament gets no ESTIMATED block; its parts with bouts are read as today (spec §5). The tournaments
  read (`programme.service.ts:615-620`) checks its `error` (today ignored: a failed read gave an empty
  Suggest) and its select widens to `id, name, status, max_participants, entrant_kind, format_json`. The
  phases read (:643-647) widens to `id, type, round, config_json, drawn_at`: "drawn" (correction 5) drives
  both `headCount`'s `anyDrawn` and each in-memory block's `estimated` — a prepared, undrawn round is
  sized from its bout rows yet stays `estimated: true`, in the preview and after Save alike.

- [ ] **Step 1: Failing tests** (acceptance 4): nothing drawn, cap 48, size 6 → Pools block minutes =
      `poolBottleneckMinutes(estimate)`; bracket + Finals blocks; no cap → registered; round 1 drawn, round 2
      not → round 1 from bouts, round 2 from the real field (Review Focus 3); a damaged format → no
      estimated block, a `format_damaged` warning, others still suggested (Review Focus 1); < 2 entrants,
      no cap → `too_few_entrants`; a completed Tournament → its drawn parts' blocks, no estimated one; the
      tournaments read failing → throws `databaseFailed`; the widened select strings asserted; a
      prepared, undrawn round 2 → sized from its bouts, `estimated: true`, and round 3 still from the
      planned field; the page
      shows each `tournamentWarnings` line after Suggest, EN and FR (page test).
- [ ] **Step 2:** FAIL. **Step 3-4.**
- [ ] **Step 5: Commit** `feat(programme): suggest reserves time for the parts of a format not drawn yet (ruling 74)`.

### Task 9: One block reader, and the "Estimated" flag (spec §6, ruling 75)

**Files:**

- Create: `apps/api/src/modules/programme/block-row.ts`: `blockOfRow(raw, estimated: boolean): ProgrammeBlock`
  (the name comes from the row's `tournaments(name)` embed)
  (the one owner; `programme.service.ts:2423-2441` `mapBlock` and `schedule/live-state.service.ts:299-317`
  both call it — today two copies, one keeps seconds)
- Create: `apps/api/src/modules/programme/estimated-parts.ts`: `drawnParts(db, eventId): Promise<Set<string>>`
  (key `tournamentId:phaseKind:round`; drawn per correction 5: a pool phase with `drawn_at`, a Swiss
  phase that exists, a bracket phase that exists — a Finals block reads the bracket; ONE read, no bout
  counting: `phases` has no `event_id` (`0001_init.sql:324`), so
  `.from('phases').select('id, tournament_id, type, round, drawn_at, tournaments!inner(event_id)').eq('tournaments.event_id', eventId)`
  — the test asserts that string and the filter; registered in `LIST_READERS` (it reads every type))
- Modify: `ProgrammeBlock` also gains `competitionName: string | null` (the Tournament's name), read by
  `blockOfRow` itself from `raw.tournaments?.name`: EVERY select of a block row widens from `'*'` to
  `'*, tournaments(name)'` — `programme.service.ts:317-326` (`readBlocks`), `:511, 964, 1369, 1611, 1636,
1665, 1910, 1931`, `live-state.service.ts:188` — each select string asserted in a test (else a moved,
  resized, created, renamed, saved or generated block, and the live page, come back nameless after Task 15:
  the same blink as `estimated`). So the public grid (Task 10) and every display name (Task 15) have the
  Tournament's name without bouts
- Modify: `packages/types/src/programme.ts:4-25` (`estimated: boolean`)
- Modify: every `mapBlock` caller (`programme.service.ts:325, 525, 1069, 1376, 1411, 1643, 1669, 1913,
1936`) and `schedule/live-state.service.ts:196`
- Test: `block-row.test.ts`, `estimated-parts.test.ts`, the reads' tests (acceptance 5)

Every caller of `blockOfRow` reads `drawnParts` once per call and passes the real value: `readBlocks`
(:325, so `listBlocks` and `getPlannerBlocks`), `saveBlocks`' answer (:525), Generate (:1069), and the
answers of `moveBlock` (:1376, :1411), `resizeBlock` (:1643, :1669), `createBlock` (:1913) and
`updateBlockLabel` (:1936) — they replace the planner's block, so a constant would blink the chip off
after a move; live-state (the live page may show a current block not drawn). Suggest's in-memory blocks
(`push`, :703-736) set `estimated` from the part's drawn state and `competitionName` from the tournaments
read Suggest already makes (:615-620) — a test asserts both on a Suggest answer. No caller passes a
constant.

- [ ] **Step 1: Failing tests:** public and planner reads → `estimated:true` for a competition block whose
      part is not drawn, `false` after the draw; a prepared, undrawn pool round (bouts without names) →
      still `true`; admin/break blocks → false; a moved block's answer keeps `true`; `saveBlocks`' answer
      and live-state carry the same value; live-state uses the same mapper (times trimmed: no reader needs the seconds —
      `select-programme-block.ts:67-68`, `live/page.tsx:14-16`, `live-now-banner.tsx:45`).
- [ ] **Step 2-4.**
- [ ] **Step 5: Commit** `feat(programme): a block whose part has no bouts reads as estimated (ruling 75)`.

### Task 10: The "Estimated" chip, admin and public (ruling 75)

**Files:**

- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/schedule/programme.tsx:785` row,
  `DetailedBlockBars.tsx`, `BlockGridView.tsx` (bar header)
- Modify: `apps/web-public/app/e/[eventSlug]/schedule/tournaments/_lib/schedule-grid-data.ts:221-238` (an
  estimated competition block comes from the programme block: it has no bouts, no Lice ids) and
  `_components/TournamentScheduleGrid.tsx:279-289` (today a block with no Lice draws nothing, :286-289).
  Two cases (correction 5 keeps a prepared, undrawn round estimated, and its unnamed bouts have pistes and
  times, `prepare-round.service.ts:19-20`, which the public schedule read does not filter out): (a) a
  bout-built block exists for that Tournament, phase and round (`buildScheduleBlocks`, :201) → the grid
  block gains `estimated` and shows the chip, no second block; (b) none exists → the full-width block
  below. Matching for (a): only a Pool round can reach it (a Swiss or bracket phase that exists is
  drawn). The page's `RawMatch` (`schedule-grid-data.ts:28-41`) gains `tournamentId` and `poolRound` (the
  API already sends both, `schedule-grid-match.ts:54, 60`); `RawProgrammeBlock` (:52-60) gains
  `competitionId`, `competitionPhase`, `competitionRound`, `competitionName`, `estimated`; a bout-built
  block is matched back through its `matches[].id`; `schedule-core` (`schedule-blocks.ts`) is unchanged.
  The call for (b): an estimated block spans every column, like the breaks (`GridBreak`); its name is
  `competitionName` (Task 9) through the display name (Task 15 — until then `block.label`); its colour from
  the page's Tournament list when the Tournament is there (`tournamentByName`), else none. Not a Fighter's
  own schedule (correction 6)
- Modify: i18n `common.programme.estimated` EN "Estimated" / FR "Estimé" (one key, both surfaces; the
  surface test)
- Test: the components' tests; `schedule-grid-data.test.ts`; the i18n surface test

- [ ] **Step 1: Failing tests:** each surface renders the chip for `estimated:true` and not for false; the
      public grid COMPONENT (not only the data builder) renders an estimated Pools block of a Tournament
      with no bouts, full width, with its Tournament name and the chip (today: absent); a prepared,
      undrawn round with placed bouts → ONE block, the bout-built one, with the chip (never twice).
- [ ] **Step 2-4.** Tokens only (`DESIGN.md`; the overflow badge `programme.tsx:797-801` is the pattern).
- [ ] **Step 5: Commit** `feat(schedule): an estimated block says so, on the programme and the public timetable`.

### Task 11: The warning at the draw (spec §7, ruling 76)

**Files:**

- Create: `apps/api/src/modules/programme/over-block.ts`: `overBlockMinutes(db, tournamentId: string, part: { kind: ProgrammePhase; round: number }): Promise<{ minutes: number } | null>`
  (bouts of the part → minutes with `poolBottleneckMinutes` / `computeNeededMin` (in
  `programme/needed-minutes.ts` since Task 8) and the sheet; minus the summed minutes of the
  part's blocks; ≤ 0 or no block → null). A bracket draw is measured against its bracket AND Finals
  blocks added together (Suggest carves the final round into a Finals block, `programme.service.ts:845-848`),
  bouts at their own lengths (elimination / finals). A Swiss phase: `swissBoutCount(entrants, roundCount)`
  (`⌊entrants/2⌋ × roundCount`), extracted in Task 8 from the private `estimateSwissMatchCount`
  (:2149) into `programme/needed-minutes.ts`, so no module edge is needed
- Modify: `phases.service.ts:625-631` (Generate pools answer), `pool-rounds/draw-round.service.ts:95`,
  `phases.service.ts:818` (Generate bracket: return `{ ...bracket, overBlock }`), `swiss/swiss.service.ts:53`
  (Generate Swiss: the whole phase's estimate vs its block)
- Modify: web-admin `pools/page.tsx:394`, `pools/_rounds/useRoundWrites.ts`, `bracket/page.tsx:789`,
  `swiss/_tabs/ConfigureTab.tsx:141` (one shared line component `OverBlockNotice` with the programme link)
- Modify: i18n EN "These bouts need {min} more minutes than their programme block." / FR "Ces combats
  demandent {min} minutes de plus que leur bloc du programme."
- Test: `over-block.test.ts`; each draw's answer; `OverBlockNotice.test.tsx`

- [ ] **Step 1: Failing tests** (acceptance 6): over → minutes; fits → null; no block → null; two blocks of
      one part summed; a bracket against bracket + Finals blocks; a Swiss phase against its block; the line renders EN/FR with the link; the draw is never refused.
- [ ] **Step 2-4.** The module edge: phases/swiss must not import `ProgrammeModule`; `over-block.ts` is
      a plain function over the db client (like `pool-round-counts.ts`).
- [ ] **Step 5: Commit** `feat(phases): a draw says when its bouts outgrow their programme block (ruling 76)`.

### Task 12: The SWISS column hides with no Swiss (ruling 82)

**Files:** Modify `apps/web-admin/app/org/[slug]/events/[eventId]/page.tsx:516, 529, 573-584` (read
`currentEvent?.phaseUses?.swiss` from `useOrganizerSelectedEvent()` at :143; `null` shows the column);
test the page.

- [ ] Steps: failing test (no Swiss → no header, `colSpan` 10; with Swiss → shown; `null` → shown) → FAIL →
      implement → PASS → **Commit** `fix(web-admin): the overview's SWISS column shows only when a tournament uses Swiss (ruling 82)`.

### Task 13: The readiness link opens the format's first part (ruling 83)

**Files:** Modify `apps/api/src/modules/events/event-readiness.ts:42-50` (`ReadinessCheck` gains
`firstPart?: 'pools' | 'swiss' | 'bracket'`), `:259-282` (key `format` → `phases_generated`; the check
carries `firstPart` from the Tournament's format: start `pools`/`pools-swiss` → pools, `swiss` → swiss,
`none` → bracket; a damaged format → no `firstPart`, the link opens the Format tab),
`event-readiness.ts:52-77` (`ReadinessTournamentSnapshot` gains `format_json`) and `:125-130`
(`ReadinessRows.tournaments`); the read is `getEventTournaments` (`events.service.ts:2573-2575`, shared with
the dashboard: its select widens, asserted), `events.service.ts:1277-1282` (`loadReadinessRows` copies only
four fields: it copies `format_json` too), `event-readiness-snapshot.ts:39` (builds the snapshot), the test
row builders `event-readiness-snapshot.test.ts:21`, `event-readiness.team-rules.test.ts:373`; a `null`
`format_json` is the DEFAULT format (Pools first, as `tournamentFormatOf(null)` reads it), not damaged — a
test,
`apps/web-admin/app/org/[slug]/events/[eventId]/readiness-copy.ts:105-145`, `ReadinessPanel.tsx:193`,
`PublishReadinessDialog.tsx:79,87`, `start-of-day.ts:39`; i18n key rename `organizer.readiness.check.format.*`
→ `…phases_generated.*` EN/FR; tests `readiness-copy.test.ts:84,172-174`, `event-readiness.test.ts:141-168`.

- [ ] Steps: failing tests (Swiss-only → `/swiss`, bracket-only → `/bracket`, pools → `/pools`, damaged →
      the Format tab) → FAIL →
      implement → PASS → `node scripts/check-infra-review.mjs` → **Commit**
      `fix(readiness): the phases fix link opens the format's first part (ruling 83)`.

### Task 14: A damaged format is named, never a 5xx (ruling 84)

**Files:**

- Create: `apps/api/src/modules/phases/format-damaged.ts`: `formatOrRefused(stored: unknown, tournamentId: string): TournamentFormat`
  (throws `ConflictException({ code: 'format_damaged', message })`)
- Modify: every API `tournamentFormatOf` caller → `formatOrRefused`: `phases/pool-phases.ts:114`
  (`formatOfTournament`, a wrapper), `phases.service.ts:391, 863`, `pool-rounds/round-context.ts:35`,
  `swiss/swiss.service.ts:343`, `match-completion.service.ts:632` (inside a swallowing path: logs, as
  today). The wrapper's own callers, each decided in the commit: per-Tournament reads that answer the
  409 — `cut-line.ts:28`, `round-states.ts:61`, `entrant-reads.ts:149`, `pool-rounds.service.ts:75,118`,
  `phases.service.ts:3514, 3528`; readers of MANY Tournaments that must leave the damaged one out and
  log (never fail) — `mcp/tools/draft-tools.ts:174` (check), `event-stats.service.ts:264` (via Task 5's
  placement guard); `people-context.service.ts:609-620` already catches and logs (no change). The
  web-public pool standings page reads `pool-standings`: it shows its existing error state on the 409
  (test). `exports/archive-format.ts:24` unchanged (the archive widens older formats).
- Modify: web-admin Pools / Bracket / Swiss pages: a `format_damaged` read shows `PhaseNotInFormat`'s
  `damaged` variant (exists since ruling 69) with the Format tab link, EN/FR
- Test: `format-damaged.test.ts`; `GET pool-rounds`, `bracket-entrants`, `pool-standings`, the phases
  reads of `phases.service.ts:3514, 3528`, Generate Swiss (`swiss.service.ts:343`) and Generate pools /
  bracket (`phases.service.ts:391, 863`) on a damaged format → 409 `format_damaged`, never 5xx; the pages'
  tests

- [ ] Steps: failing tests → FAIL → implement → PASS → **Commit**
      `fix(phases): a damaged format is named on its tournament's pages, never a server error (ruling 84)`.

### Task 15: Block names given at display (ruling 85)

**Files:**

- Create: `packages/db/migrations/0323_programme_block_display_name.sql`:
  `label` drops NOT NULL; `CHECK (label IS NULL OR btrim(label) <> '')`; a new nullable
  `name_kind text CHECK (name_kind IN ('registration','referee_meeting','lunch','break'))` (admin and break
  bars are all `admin`/`break` with nothing else telling them apart); `CHECK (label IS NOT NULL OR
block_type = 'competition' OR name_kind IS NOT NULL)` (every block can be named). The archive copies
  the whole row (`exports/archive.tables.ts:549-552`, no column list): nothing to register.
- Create: `packages/types/src/programme-names.ts` (client-safe subpath export in `packages/types/package.json`):
  `blockNameWords(block: Pick<ProgrammeBlock, 'blockType' | 'label' | 'nameKind' | 'competitionPhase' | 'competitionRound'>, tournamentName: string | null): { text: string } | { key: string; params: Record<string, string | number> }`
  (a stored label → `{text}`; else an i18n key + params, read with a literal-key switch so the i18n sweep
  sees every key). `ProgrammeBlock` gains `label: string | null` and `nameKind: BlockNameKind | null`.
  Pools wording (my call, no round count needed at display): round 1 → "{tournament} — Pools", round 2
  or 3 → "{tournament} — Pools, round {round}" (today Suggest says "— Pools, round 1" for round 1 of a
  two-round format, `programme.service.ts:815-817`; that one name changes). A competition block whose
  Tournament was deleted (`competition_id … ON DELETE SET NULL`, 0028:18) and has no label is named by
  its phase alone ("Pools" / "Poules") — a test.
- Modify: `programme.service.ts:703-940` (Suggest writes `label: null` and the admin/break bars' `nameKind`;
  `blockOfRow` (Task 9) maps `name_kind`); the row builder `toBlockRow` (:431)
- Modify: `dto/programme.dto.ts`: the bulk-save schema (:100-118, `.strict()`) gains
  `nameKind: z.enum([...]).nullish()` and `label: z.string().trim().min(1).nullable()`; the create schema
  (:206-212) accepts `label: null` with a `nameKind` (Undo re-creates a deleted bar with no name); the
  update-label schema (:196) accepts `null` (clearing a typed name returns to the display name)
- Modify: web-admin `schedule/programme-payload.ts:8-23` (`savedBlockOf` sends `nameKind`),
  `programme-bar-requests.ts:49-52` (`NewBarBody.label: string | null`, `nameKind`)
- Modify: every reader. The list is built in the commit by a grep over every read of a block's `.label`,
  hand-typed shapes included (a hand-written `label: string` does not follow the shared type, and JSX
  renders `null` as nothing — no compile error): at least web-admin `programme.tsx:539,554,785,847`,
  `page.tsx:139`, `grid.tsx:1570,1636`, `DetailedBlockBars.tsx`, `useProgrammeBars.ts:199,203`,
  `block-run-plans.ts:72`, `live-now-banner.tsx:27,82-85`, `referees/page.tsx:664`; web-public
  `schedule-grid-data.ts:231`, `me/…/schedule/page.tsx:73`, `e/[eventSlug]/live/page.tsx:153,210,223`; API
  messages (`programme.service.ts:1120-1399, 1523-1535, 1651, 2398-2417`, `block-move-plan.ts:177`,
  `tournament-query.tools.service.ts:120-127` type AND its select at :305, which gains `name_kind`,
  `competition_round` and the `tournaments(name)` embed) via the EN-bound module `t`
- Modify: i18n `common.programme.blockNames.*` EN/FR (lunch break, break, registration, referee meeting,
  "{tournament} — Pools", "… — Pools, round {round}", "… — Swiss", "… — Bracket", "… — Finals"); the
  surface test pins them in the admin AND public surfaces
- Modify: `packages/api-client/src/generated/schema.ts` (`pnpm openapi:client`: the save/create/update
  DTOs change)
- Create: `packages/db/test/programme-block-names.test.ts` (pattern `bars-carry-no-numbers.test.ts:1-13`:
  reads the final declared column and the CHECKs from the migrations)
- Test: `programme-names.test.ts`; Suggest → Save → read back (a lunch bar with no name keeps its
  `nameKind`; without it the CHECK would 5xx); Undo of a deleted unnamed bar; each reader renders EN and
  FR, the public live page included; `pnpm db:review`; `pnpm db:migrations:replay`, then a `pg_constraint`
  read showing the two CHECKs

Rejected: Suggest writing the admin bars' names in the Event's language (breaks ruling 85 for an
English reader of a French Event).

- [ ] Steps: failing tests → FAIL → implement → PASS → `pnpm db:review` → **Commit**
      `feat(programme): a suggested block is named in the reader's language (ruling 85)`.

### Task 16: Docs, budget, the stack walk, closing

**Files:**

- Modify: `docs/ARCHITECTURE.md` §5.2 bullet :1341-1362 (the shared check, the lock), §24 :7515-7681
  (estimate, mark, warning, display names), `docs/HIERARCHY.md` (a Tournament's end: "the last part of its
  format is over")
- Modify: guide `apps/web-marketing/src/content/guide/{en,fr}/schedule.md`, `results.md`,
  `how-myclash-works.md`; picture `05-schedule.png` re-shot (`tests/guide/screenshots.spec.ts:268-282`;
  restore every other png after `run-guide.sh`)
- Move: the spec to `docs/superpowers/archive/specs/`; delete this plan
- If `pnpm perf:bundle` is red: `scripts/check-bundle-budgets.mjs:111-119`, its own commit naming ruling 86
- Walk: `e2e-stack/walk/s4-walk.spec.ts` (never committed), EN and FR (spec acceptance 9): Suggest before
  the draw (marks, public too), the draw (warning), the last Sabre bout (ended, places), the Format tab
  of the ended Tournament, a damaged format page, the overview without Swiss
- Then: `code-architecture-reviewer` on the branch, the full `myclash-gates` chain, the stack specs
  (`run-s3-close.sh` list + 04, 20, 05, 07, and the final-ranking readers 67, 11, 15, 29, 12 — the bronze
  rule and "no places before the bracket" change `decided` there), the four offline specs, push
- Before the stack run: grep `tests/` and `scripts/lib` seeds for Tournaments made without a format that
  expect Pool places as final (a format-less Tournament is "Pools, then single elimination": no final
  places until a bracket) — give them `ending: 'none'` (S3 lesson: grep `format: {` and `poolRounds`)

- [ ] **Commit** `docs(s4): the programme before the draw and the end of a tournament, as built`.

---

## Self-review

- Spec coverage: §1 T2; §2 T3-T4; §3 T5; §4 T6; §5 T7-T8; §6 T9-T10; §7 T11; leftovers 0-5 → T1, T12, T13,
  T14, T15, T16 (budget). Acceptance 1-9 each in a task.
- Proportion: no function bodies; signatures, values, test assertions.
- Task 15 adds a column (`name_kind`) beyond the spec's "label nullable": needed to name admin bars by
  type (ruling 85); the spec's Constraints line is updated in Task 15's commit.
