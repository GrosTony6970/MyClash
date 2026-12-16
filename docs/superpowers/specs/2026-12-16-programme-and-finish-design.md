# S4 — the programme before the draw, and the Tournament that ends by itself (design)

Status: APPROVED 2026-12-16 (ruling 88), not built. Rulings 3 (2026-12-07) and 71, 72, 74 to 88
(2026-12-16) of the wizard plan; the S4 outline. Checked against `36ca60d3d`. No code before the plan is
reviewed and the operator says "go".

## The story

On Friday Marie builds Saturday's programme. Registration is still open. "Longsword Open" (Pools, then
single elimination, cap 48) has no Pool drawn yet, and "Sabre" (Pools only) neither.

She presses **Suggest**. Today she gets no block for either Tournament: Suggest counts only bouts that
exist. After S4 she gets a Pools block and a bracket block for "Longsword Open", sized for 48 Fighters
(the cap, ruling 74), and a Pools block for "Sabre", sized for its 21 registered Fighters (no cap). Each
block says **Estimated**, on her programme and on the public timetable (ruling 75), until its phase is
drawn.

On Saturday 44 Fighters come to "Longsword Open". She draws the Pools. The Pools page says: "These Pools
need 25 more minutes than their programme block", with a link to the programme (ruling 76). Nothing is
refused and no block moves; she decides.

At 14:00 the last Sabre bout ends. The Tournament ends by itself, its places appear, and the Fighters get
"results published". Today it stays "running" until the whole Event ends. At 14:30 Marie wants a
bracket of 4 for Sabre: the Format tab says "This tournament has ended. Set it back to running first."
(ruling 77).

At 11:40 the last Longsword Pool bout ends. Today the final ranking already says "decided" and shows
the Pool places as final places, although the bracket is not drawn yet. After S4 nobody is placed and
the Tournament keeps running until its bracket has a champion: the format says a bracket follows.

## Why

The format (S3) now says what a Tournament will run. Two promises of ruling 3 still wait for it: "the
programme plans before the draw" and "pools-only finishes by itself". The second also closes the gap
ruling 892 names in `tournament-completion.service.ts` ("A Tournament does not record whether a bracket
follows its pools") — it does now.

## Goals

1. Suggest reserves time for every part of the format that has no bouts yet, from an estimate.
2. A block whose part has no bouts is marked "Estimated", admin and public.
3. A draw says when its bouts no longer fit their block.
4. A Tournament ends by itself when the last part of its format is over, whatever that part is.
5. The final places appear exactly when the last part of the format is over: never before (the bug
   above). The **bouts** decide, not the status (ruling 79): the automatic end comes at that same
   moment; a status Marie changes by hand is her choice and moves no place (ended by hand early: no
   places; set back to running with the last part over: places still shown until the format changes).
6. A completed Tournament's format cannot change.

## Non-goals

- No block is resized or moved by a draw (ruling 76).
- No automatic reopen when the format changes (ruling 77): the format is locked instead.
- Generate (placing bouts into blocks) does not change.
- Replacing a referee when a bout gets its time stays red only (decision 50).

## Anti-goals (a failure even if it "works")

- Places shown, or a League scored, while a part of the format is still to fight.
- A Tournament ended while a part of its format is still to fight.
- An estimate smaller than the cap allows: too much time is the safe direction (as the Swiss estimate).
- An estimated block that looks like a real one.

## Approaches

### Who answers "is the last part of the format over?" (ruling 78)

1. **One small shared check (picked).** A leaf module reads the format, the phases and the bout statuses
   and answers the question. The final ranking and the auto-finish both ask it. No module loop: the
   completion module stays a leaf that the phases module may import.
2. The auto-finish asks the final ranking for `decided`. Rejected: the placement module imports
   `PhasesModule`, which imports `TournamentCompletionModule`, so this closes a loop (a `forwardRef` has
   hidden a wrong edge before); and it computes a whole ranking after every bout.
3. The auto-finish keeps its own rule for Pools-only and Swiss-only. Rejected: two owners drift; the
   "places before the bracket" bug is exactly that drift.

### The estimate, the mark, the warning (my calls; one sensible way each)

- **Estimate:** a pure function in `@myclash/rules` on the server-only `/scheduling` door, beside
  `computePoolSizes` and `totalMatches` (never the root barrel: it ships to every app). It turns a format
  and an entrant count into bouts per part. Suggest turns bouts into minutes with what it already uses
  (`poolBottleneckMinutes`, `computeNeededMin`, the sheet's lengths).
- **The mark:** derived when the programme is read ("this part has no bouts"), never stored, so it
  cannot go stale. Rejected: a stored flag set by Suggest and cleared by the draw (a second writer to
  keep in step; a draw by MCP or a script would leave it wrong).
- **The warning:** computed by the draw itself and sent in its answer; the page shows it. Rejected:
  the page computing it (it would need the sheet, the Lices and the bars).

## The design, part by part

### 1. The shared check (`format-progress`, API leaf module)

`lastPartOver(tournamentId): Promise<{ over: boolean; lastPart: Part; livePhaseId: string | null }>`.

The last part comes from the **format**, never from what exists:

| format                                     | last part               | over when                                                                                |
| ------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------- |
| ending `single_elim` / `double_elim`       | the bracket             | today's rule 1: no bout left, every bracket bout has a winner, no grand-final reset owed |
| ending `none`, start `swiss`/`pools-swiss` | the Swiss phase         | it exists and is finished: finalised early, or every configured round complete           |
| ending `none`, start `pools`               | pool round `poolRounds` | its phase exists, has bouts, and every bout of the Tournament is completed or voided     |

`bracketHasChampion` and `resetOwed` move here from the completion service (one owner). The Swiss
"finished" rule moves here from the placement service (`swissRanking`). A part that does not exist yet
is not over. A damaged format (`tournamentFormatOf` throws, ruling 69) reads as not over, with a log
line naming the Tournament: the bout save never fails on it, and rule 2 (the Event ends) still ends it.

### 2. The auto-finish (`TournamentCompletionService`)

- `settleAfterBout`: an open Tournament completes when `lastPartOver` says so (was: when its bracket has
  a champion). The results notice, the compare-and-set and the reopen rules stay as they are.
- Asked also when a Swiss phase is finalised early (`SwissFinaliseService.finalise`); a completed
  Tournament runs again when that is undone (`unfinalise`), like a reopened bout.
- **Set aside (ruling 80):** finalising keeps a paired, unfought round's bouts (today's behaviour). Those
  bouts — a finalised Swiss phase's bouts in rounds after `finalized.atRound` — are not "a bout left":
  `unfinishedBouts` (and so `settleAfterBout`'s reopen and `reopenUnfinishedOfEvent`) leaves them out,
  and the shared check does too. Fighting one changes no result and restarts nothing.
- **Asked after a format save (ruling 81):** a save that changes the format of an open Tournament asks
  `settleAfterBout`'s completion step; if the new last part is already over, the Tournament ends, its
  places appear and "results published" goes out, as after a last bout. The save answers normally; the
  completion's failure is logged, never fails the save (as after a bout).
- **Re-ends (ruling 79):** a Tournament set back to running by hand whose last part is over ends again at
  the next bout or format save; the results notice's one-day duplicate hold keeps it to one notice.
- Rule 2 (every open Tournament completes with its Event) does not change.
- Before, only a finished bracket ended a Tournament; now the last Pool bout can, and it may end by a
  void (a forfeit, a withdrawal, `match-auto-lock`). The plan lists every writer that ends or voids a
  bout and tests that each reaches `settleAfterBout` (a withdrawal does: `fighter-status.service.ts`).
- The header comment is rewritten: the Tournament now records what follows its Pools.

### 3. The final ranking (`TournamentPlacementService.getFinalRanking`)

- It picks its branch (bracket, Swiss, Pools) by `lastPart`, not by which phases exist.
- `decided` is true only when `lastPartOver` is over **and** the ranking has entries. So the places
  appear at the same moment the Tournament ends. Consequence: a bracket whose final is decided but whose
  bronze bout is not fought shows no places until the bronze bout ends (today it may).
- The test "pool-only tournament with every match played" uses `DEFAULT_FORMAT` (a bracket follows): it
  flips to undecided, and a new case with ending `none` stays decided.
- Every reader of `decided` (both final ranking pages, a person's page, the career, the statistics, the
  recap, League scoring) follows without change.

### 4. The format is locked while the Tournament is completed (ruling 77)

- The format save refuses a completed Tournament: 409 `tournament_completed`, EN/FR "This tournament has
  ended. Set it back to running first." Every change of a stored format goes through
  `formatColumnOfSave` (`events/tournament-format.ts`) inside the Tournament update; the refusal lives
  on that path, so the Format tab, MCP and the assistant all meet it. (A create writes a new format and
  is never completed.)
- **The race:** the last bout ends while Marie saves. The save's write is conditioned on the status it
  read not being `completed`; if the auto-finish wins, the write changes no row and the save answers the
  same 409.
- The Format tab of a completed Tournament says the sentence up front and offers no Save. It reads the
  new 409 reason before its "it exists, overwrite?" reading of a 409 (S3 lesson).

### 5. The estimate (ruling 74)

> **Corrected while planning (plan corrections 1-3, 7).** The estimate lives in the API
> (`programme/format-estimate.ts`), not in `@myclash/rules`: `@myclash/types` imports rules, so a rules
> function cannot take a `TournamentFormat`. The public timetable draws a block with no bouts from the
> programme block itself (§6). The head count: before any part is drawn, `max(cap, entrants)` when a cap
> is set (more registered than the cap counts them all), else `entrants`; once a part is drawn,
> `entrants`. The bracket is never "capped by `bracketSize`": a size below the field is refused at
> Generate, one above it adds byes, not bouts.

**Who is counted:** the Tournament's cap (`max_participants`) when it has one, else its active
Registrations (a team Tournament: its teams still in) — the count the Event overview already shows as
`entrantCount` (`events.service.ts`, "Counted against `maxParticipants`", ruling 1347). Today that count
is built inline there; it is extracted into one owner that both read, not copied.

**Per part, only for a part with no bouts** (a part with bouts is read as today):

- Pool round 1: N entrants, Pools of the format's `poolSize`, else Generate's default target (8; one
  constant shared with the DTO default). Bouts per Pool n(n−1)/2; the block lasts as long as its busiest
  piste (`poolBottleneckMinutes`).
- Pool rounds 2 and 3: the entrants of the cut before (`cuts[k].goOn`, the Lower level's number when the
  cut has levels, everyone when `goOn` is null).
- Swiss: N (or the cut after the Pools for `pools-swiss`); rounds = the phase's configured count if the
  phase exists, else `recommendedRoundCount(N)`; ⌊N/2⌋ bouts per round. (My call: ⌊N/2⌋ is the real
  count — an odd field gives one bye — and is what `estimateSwissMatchCount` computes today; its
  interface comment saying ⌈N/2⌉ is corrected in the same commit.)
- Bracket: F = the Fighters the bracket draw would take, by the same owner the Bracket page uses — not a
  second rule. `cuts` holds one entry per round but the last, so the last round's cut does not name the
  bracket: with levels, "places" sends the Upper Fighters, "seats" the Upper ones plus the Lower seats,
  "common" every one still in (`entrant-reads.ts`, `last-round-seeding.ts`, `roundTwoFighters`). Capped by
  `bracketSize` when the format has one, else the Bracket page's default. Single: F−1 bouts plus a bronze
  bout; double: 2F−1 (the reset reserved: the safe direction). The final round (gold + bronze) goes to
  the Finals block, as today.
- Draft Tournaments are estimated (the planner plans drafts on purpose; the public read hides them). A
  completed Tournament gets no estimated block: nothing of it is still to fight. (My call.)
- A Pool round prepared in advance (empty Pools, decision 34) has no bouts: estimated. A bracket prepared
  in advance (placeholder bouts, decision 36) has bouts: read as today.
- Fewer than 2 entrants and no cap: no block, and a Suggest warning with a code and the Tournament's
  name, translated by the page like `pool_round_overlaps` (a branch that fires leaves a trace).

### 6. The "Estimated" mark (ruling 75)

`ProgrammeBlock` (`@myclash/types/programme`) gains `estimated: boolean`, set by every read of the
blocks (the public `GET …/programme`, the planner's blocks): true for a competition block whose part
(Tournament, phase kind, round; a Finals block reads the bracket) has no bouts. Shown as a small chip
"Estimated" / "Estimé" on the admin programme (`schedule/programme.tsx` and the grid views), the public
schedule grid (`web-public/app/e/[eventSlug]/schedule/tournaments`) and a Fighter's own schedule
(`web-public/src/components/me/ScheduleView.tsx`). PostgREST aggregates are off and a read stops at 1000
rows: the "has bouts" read is a head count per part, or a paged read.

### 7. The warning at the draw (ruling 76)

The draws that make bouts — Generate pools (round 1), a round draw (2, 3; Upper and Lower), Generate
bracket, Generate Swiss — answer `overBlock: { minutes: number } | null`: the minutes their bouts need
(the same functions as Suggest, the same sheet) minus the minutes of the block(s) of that part (several
blocks of one part are added). No block for that part (no programme yet) is the ordinary case: null, no
line. The Pools, Bracket and Swiss pages show "These bouts need {min} more minutes than their programme
block." with a link to the programme, EN/FR. It never refuses and changes no block.

## Leftovers that ride in S4 (rulings 82 to 87)

Named during S3 or found in this design round; each its own commit.

0. **First: a report-only complexity signal (rulings 72, 87).** Beside the 50-line / 400-line limits, the
   gate output lists functions that are hard to read (nesting, branches: a cognitive-complexity score).
   It never fails a run. Built first, so S4's own code is measured by it. The tool is the plan's call: a
   score in `scripts/check-complexity.mjs`, or `eslint-plugin-sonarjs` at "warn" (a new dev dependency:
   pnpm's release-age traps apply, diff `pnpm-workspace.yaml` after the install). It joins the gate chain
   as a step that prints and never fails (a new CI gate needs four registrations).
1. **The Event overview's SWISS column (ruling 82)** shows only when a Tournament of the Event uses Swiss,
   from the same owner as the Event menu (`formatUses` / the Event list's `phaseUses`).
2. **The readiness "Phases" fix link (ruling 83)** opens the page of the format's first part: Pools,
   Swiss (`swiss`, `pools-swiss`'s Pools first), or Bracket for a bracket-only format. Its key `format` is
   renamed to what it means (no phase generated) in the same commit.
3. **A damaged format on its Tournament's pages (ruling 84).** The per-Tournament reads that 5xx today
   (phases, pool rounds, Swiss, bout completion) answer a named refusal `format_damaged` (a 409 with
   problem+json, never a scrubbed 5xx), and the Pools, Swiss, Bracket and phase pages say "This
   tournament's format is damaged. Repair it on the Format tab", with the link, EN/FR. The bout
   completion path logs and goes on (§1: a damaged format reads "not over"). The plan lists each read
   from a grep of `tournamentFormatOf` callers.
4. **Block names at display (ruling 85).** Suggest stores no name for the blocks it makes: migration
   `0323` makes `event_programme_blocks.label` nullable. Every reader (admin programme and grids, the
   public schedule grid, a Fighter's schedule, the `pool_round_overlaps` warning, MCP/assistant reads of
   the programme) names a block with no label from its type, Tournament and phase in the reader's
   language ("Pause déjeuner" / "Lunch break", "Longsword Open — Poules, tour 2"). A name Marie types is
   stored and shown as typed; clearing it returns to the display name. One owner of the display name, on
   a client-safe door.
5. **The admin dictionary (ruling 86):** not fixed here. If S4's EN/FR words push web-admin's page-load
   bundle past 525 KiB, the budget is raised in its own commit naming ruling 86.

## Constraints

- Hard rule 1: no score is stored; the shared check reads bout statuses and winners, as rule 1 did.
- Hard rule 3: no scoring pad change; the auto-finish runs on the server after a bout's result, as today.
- Hard rule 6: every new sentence and chip in EN and FR; web-admin's every-page dictionary grows (ruling
  70's budget: check `pnpm perf:bundle`).
- One migration, `0323` (the nullable block name and its `name_kind`, ruling 85: an admin bar and a
  break bar carry nothing else that tells them apart; see the plan's Task 15). The mark is derived; the 409s are in the
  API. `pnpm db:review` and the replay confirm it.
- Archive registry, RLS: no new table (the archive writes a null name as it is).

## Left to the builder

- The leaf module's name and file split (50 lines a function, 400 a file).
- Whether the "has bouts" read is one paged read or a head count per part.
- How Suggest orders an estimated block among drawn ones (today's order: Pools, Swiss, bracket, Finals).
- The chip's exact look, from `DESIGN.md` tokens (the existing warning badge is the nearest pattern).

## Acceptance (each a test; each seen red without its change)

1. The shared check, one case per row of the table above, each in "not over" and "over"; a damaged format
   reads not over and logs.
2. Final ranking: default format, Pools over, no bracket → `decided:false`; ending `none` → decided;
   Swiss then bracket, Swiss finished, no bracket → `decided:false`.
3. Auto-finish: Pools-only, last bout → completed and the results notice sent once; Pools then bracket,
   last Pool bout → still running; Swiss-only finalised early → completed; unfinalised → running; a
   set-aside Swiss bout fought after the finalise → still completed (ruling 80); the last bout ended by
   each void writer → completed; a format save from "Pools, then bracket" to "Pools only" with the Pools
   over → completed (ruling 81); a format save that leaves the last part not over → still running.
4. Suggest: a Tournament with nothing drawn, cap 48, Pool size 6 → a Pools block of the expected minutes
   and a bracket + Finals block; no cap → the registered count; a drawn part → as today. The SELECT
   strings and counts asserted (mocks ignore them).
5. The programme reads (public and planner) send `estimated` true before the draw, false after.
6. A draw over its block answers `overBlock.minutes`; no block → null; the page shows the line EN/FR.
7. The format save of a completed Tournament → 409 `tournament_completed`; the race case (status moves
   between read and write) → the same 409; the Format tab says the sentence EN/FR.
8. Leftovers: the complexity signal lists a deliberately nested function and the run still exits 0; the
   SWISS column hides with no Swiss and shows with one; the readiness link of a Swiss-only and of a
   bracket-only Tournament; each per-Tournament read of a damaged format answers `format_damaged`, never a
   5xx, and its page says the sentence EN/FR; a block Suggest makes stores a null name and every reader
   shows the display name EN and FR, a typed name shows as typed.
9. A stack walk, EN and FR: Suggest before the draw (marks), the draw (warning), the last Sabre bout
   (ended, places shown), the Format tab of the ended Tournament.
