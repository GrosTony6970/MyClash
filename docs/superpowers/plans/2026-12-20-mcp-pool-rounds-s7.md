# Pool rounds, and the sizes of the format, from Claude — plan (slice S7)

Branch `feat/mcp-event-setup` (ruling 1050), slice S7 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md` (§2, §4 S7, §4b, §5). Rulings 1049 (every
change a draft), 1050, **1062** (this plan's choices). The pool rounds themselves are
`docs/superpowers/archive/specs/2026-12-13-pool-rounds-design.md` and ADR-023.

## In plain words

Marie's Longsword Open has two pool rounds: 40 Fighters in round 1, the best 24 go on, then a top 16. On
Friday she tells Claude "prepare round 2 in four Pools". Claude answers: Pools 6 to 9, six seats each,
nobody in them yet, so that she can give them pistes and times. She says yes.

On Saturday, round 1 ends. "Draw round 2." Claude answers that two Fighters are level for the last place,
and asks which one goes on. Marie names him. Claude then shows the 24 who go on, how the Pools are made,
and that each Fighter gets a message. She says yes, and round 2 is drawn.

If a result of round 1 is corrected between the words and the yes, the yes is refused: "ask again".

"Make the bracket": the format says a top 16, so the draft is a bracket of 16, not one of all 24.

## Code facts (read at `fe588ec0b`)

- Doors (`bout-writes/bout-writes.controller.ts` ~107, ~138), admin: `BoutWritesService.prepareRound(t,
round, dto)` (no actor) and `.drawRound(t, round, dto, userId)`. Their DTOs: `pool-rounds.dto.ts`. The
  owners (`phases/pool-rounds/prepare-round.service.ts`, `draw-round.service.ts`) ask no role: the
  controller does. `bout-writes.guard.test.ts` keeps `BoutWritesService` their one caller.
- **Prepare**: `roundContext` (409 `round_not_in_format`, `round_before_missing`, `format_damaged`),
  `plannedTiers` (how many, from those still in), `plannedTargets` (sizes; 400 `pool_size_below_two`,
  `round_has_no_tiers`), `poolsBefore` (the first Pool's number). On a prepared round it keeps the Pools that
  stay; Pools and bouts too many go, with their piste, time and referees; a prepared round 3 is renumbered.
  A drawn one: 409 `round_already_drawn`. No size given: Pools of about eight.
- **Draw**: `field()` = `rankingAfter(round − 1)`, the entrants out, `roundCut`; 409 `round_not_over`,
  `tie_at_cut` (with its `ties`: names, ids, places, part), `tie_pick_stale`. With nothing prepared it
  prepares FIRST (a write), then draws. `again` draws a drawn round anew (`drawnAt` as read; 409
  `later_round_drawn`, `round_not_drawn`); it discards fought bouts only with their count and for the
  owner. Seats changed by hand since (a reserve, a move-up) are lost. Answer: `repeatedBouts`,
  `overBlock`, `outFollowFailed`.
- Ties wait part by part (`stepField`): one pick per part read, in order (`useTiePicks.ts`).
- The draw tells each Fighter of a public Tournament (`pool-round-notice.ts`): her Pool, or her place. A
  draw again tells only those it moves. Referees are checked after it by the notes of 0311.
- `PoolRoundsService.rankingAfter(...).rows` carry `entrantId`, `displayName`, `club`-less for teams.
- `draft_bracket` sends what Claude names: with neither a count nor a size the bracket takes everybody
  still in (`countBracketEntrants`, which already counts the last round's field), and the format's
  `bracketSize` is ignored. `draft_pools` asks for a number or a size and never reads the format's
  `poolSize`; the Pools page starts from it (`format.poolSize ?? POOL_TARGET_DEFAULT`). Neither tool asks
  whether the format has that phase (`phaseNotInFormat`): a Swiss Tournament's Pools draft is saved, then
  fails after the claim as "part of it may have run".
- `draft_pools`' note and description say "no tool prepares or draws the later rounds": false after S7.
- Frame: `row-actions.ts` (`ROW_KINDS`, `RowOwners`, misfit before and after the claim).
  `readable-draft.ts` 394 lines, `DraftActionsView.tsx` 397, `draw-round.service.ts` 260 (cap 400; 50 a
  function). Last migration 0334.

## Ruling 1062 — the choices this plan makes

1. **The owner is its own pre-check.** `BoutWritesService` gets `checkPrepareRound` and `checkDrawRound`:
   the owner's every check, no write, and what it would do. The write runs the same code, so the two
   cannot disagree. No rule is copied into the draft kinds.
2. **The draft stores what the check answered**, by name and by id, and Apply asks the check again: any
   difference is "the Event changed" (the stored action is compared whole with one built now). So a
   corrected result, a withdrawal, a tie, another number of Pools or a renamed Fighter between the words
   and the yes refuses, and the draft stays open.
3. **`prepare_pool_round`** holds: the Tournament, the round, the size asked, how many entrants, each
   Pool's number and seats (and level), whether the round was prepared already and with how many Pools, and
   how many bouts that had a time or a piste go. The words say it.
4. **`draw_pool_round`** holds: the round, how the Pools are made, what is kept apart, who goes on in order
   (Upper, and Lower with levels) by name, the Pools' seats, the picks, and whether it is a new draw.
5. **A tie is the person's to decide.** The tool refuses with the tied names and how many places, and takes
   the answer as `goesOn` (names; a club when two share a name). Every tie is asked in turn; a name that is
   in no tie refuses, so "Jean goes on" is never silently ignored. Claude never picks.
6. **A drawn round is drawn again only when Claude says `again`**, and never when one of its bouts has
   started: the tool and `misfit` refuse ("do that in MyClash"), and the write sends no discard count. The
   words say that seats changed by hand go.
7. **Defaults of the draw are the page's**: balanced, those who met kept apart, clubs kept apart; for teams
   no club is kept apart, and asking for it refuses.
8. **A Tournament that is completed or archived refuses** at the tool, and is "changed" at Apply.
9. **A refusal of these kinds reaches the person only by code, in our words**: `round_not_over`,
   `round_already_drawn`, `later_round_drawn`, `scored_bouts_would_be_discarded`,
   `round_changed_meanwhile`. Every other refusal of the check at Apply means the ground moved: "changed".
10. **`pool_round_draw` is a people draft**: it holds names. Its actions cannot be edited, and the
    organiser's own data export leaves them out (ruling 1061, M7).
11. **`draft_pools` and `draft_bracket` start from the format**: with no number given, the format's Pool size
    (else 8) and its bracket size. A bracket size smaller than the field qualifies that many: "top 16"
    means the best 16. What is given wins. A phase the format has not refuses before the save, in the
    owner's words. One draft type each: `pool_round_prepare`, `pool_round_draw`, superseded per Tournament.

## Tasks (one commit each unless a task says more)

### Task 1 — the owners' checks (`phases/pool-rounds`, `bout-writes`)

- `PrepareRoundService.checkPrepare(tournamentId, round, dto)` → `{ kind, fighters, targets: [{ number,
size, tier }], was: null | { pools }, placedBoutsGone, renumbers }` or the same exceptions. `prepareRound`
  runs the same steps. `placedBoutsGone`: the bouts the plan removes (`planTierWrites`' `removeBouts` and the
  bouts of `removePools`) that have a time or a piste. `renumbers`: a later round is prepared and its
  numbers move.
- `DrawRoundService.checkDraw(tournamentId, round, dto, userId)` → `{ kind, upper, lower: [{ entrantId, name,
club }], pools: [{ number, size, tier }], drawnAt, prepared }`: `seenDrawnAt`, `assertNoLaterRoundDrawn`, the
  field, the levels against the prepared Pools (`assertPreparedForTiers`), the sizes as `drawTier` takes
  them (one owner: pull the size line out of `drawTier`), a round over, and no bout of the round started
  when `again` (the writer's `count_changed`, asked early).
- `BoutWritesService.checkPrepareRound` / `checkDrawRound` pass through; nothing else calls the services.
- Tests: check and write agree (the same fixture through both: the sizes, the numbers and the field the
  write sends are the check's) for one level, two levels, a team Tournament, a prepared round, a missing
  one; no write and no rpc in a check; each select string and filter asserted.

### Task 2 — the frame and `draft_pool_round` (prepare) — two commits

- Commit A: migration **0335** (0334's pattern; `pool_round_prepare`, `pool_round_draw`; RLS unchanged);
  `CLAUDE_DRAFT_TYPES`, `ACTION_KIND_TO_DRAFT_TYPE`, `ONLY_KIND`, `ID_FIELDS` (`tournamentId`),
  `PER_TOURNAMENT_TYPES`, `PEOPLE_TYPES` (the draw), web `DraftType`, the two EN/FR type labels; `RowOwners`
  gains `boutWrites`. Replay, probes, `db:review`.
- Commit B: kind `prepare_pool_round` (`pool-round-prepare-action.ts`) and the tool
  **`draft_pool_round_prepare(event, tournament, round, poolCount? | targetSize?, lower?)`** in a new
  `mcp/tools/pool-round-drafts.ts`; `McpToolDeps.boutWrites`. The page's line in a new component file.

### Task 3 — `draft_pool_round_draw` (kind `draw_pool_round`)

- `pool-round-draw-action.ts`, and the tool **`draft_pool_round_draw(event, tournament, round, how?,
keepMetApart?, keepClubsApart?, goesOn?, again?, poolCount? | targetSize?, lower?)`**. A size is refused on
  a round prepared already ("prepare it again first"): the draw ignores it.
- The picks: ask the check; on `tie_at_cut` take the names of `goesOn` that are in these ties for that part;
  a tie without its exact number of names refuses with every tie of that part; go on to the next part.
  Names by `sameNameKey`; two of one name in one tie need their club; teams by `common/fold.ts`.
- The words: who goes on, per level; the Pools and their seats; how; what is kept apart; who is told (a
  public Tournament only); a new draw's losses. The tool's description: after the yes, read the Pools with
  tournament_standings and look at the referees in MyClash, because somebody may now fight in a bout they
  were to referee (MyClash flags it).
- `KIND_CONFLICTS` per ruling 1062.9; `discard-refusal.ts` words each code through the Pools page's own keys
  (`organizer.pools.rounds.refusal.*`): move that map out of `_rounds/round-actions.ts` into `src/lib`, one
  owner. A refusal after the claim may leave the round prepared when nothing was: no words may say
  "nothing was changed" for it.

### Task 4 — the older phase drafts against the format

- Ruling 1062.11 in `draft-tools.ts` (302 lines: the bracket half moves to its own file first if it grows past
  the cap). `phaseNotInFormat` and a damaged format refuse before the save.
- `draft_pools`' `note` and description name the new tools. `draft_bracket`'s say what fills the bracket and
  when: read what MyClash does after the last round (`populateBracket`, the automatic fill) and say that.
- `draft_match_schedule`: a bout of a prepared round, with nobody in it, can be placed: prove it with a test
  and say it in the description (its code is in the answer of a prepared round: "Pools 6 to 9").

### Task 5 — version, docs, close

- `MCP_SERVER_VERSION` 1.17.0 (49 tools, 22 that write); the HTTP tool lists; ARCHITECTURE: new §28.5j,
  §28.5d (the two tables and calls X, Z), §26.4 (types), the pool rounds section (the checks); the design's S7
  heading "built"; this plan and every citation of it deleted.

## Decisions after the cold plan review (2026-12-20) — they override everything above

The review found 0 BLOCKER, 7 MAJOR, 13 MINOR and two bugs already live. All folded.

**Order:** group 1 = Task 1 and the live bug L2; group 2 = Tasks 2 and 3; group 3 = the live bug L1, Tasks 4
and 5. A review after each. One landing.

### Live bugs, each its own commit

- **L1** (group 3, before Task 4): with no `phaseType`, `draft_bracket` judges a double elimination format as
  single. Twelve in and a size of 16: the draft is saved, then Generate refuses after the claim. The tool reads
  the format first and asks every check with the type Generate takes from it (`bracketTypeOf`).
- **L2** (group 1): a round drawn with fewer than two Fighters in all is marked drawn with no Pool, and the next
  step never opens. The draw refuses when no Pool is left at all (409, its own code, worded EN/FR on the Pools
  page); a Lower level of 0 or 1 stays allowed.

### The owners' checks (Task 1)

- **Both checks say what is lost (M4).** One helper over the plan (`planTierWrites`) answers for a prepare and
  for a draw: `placedBoutsGone` (bouts that go and had a time or a piste), `poolsGone`, `newBoutsWithoutTime`,
  `renumbers` (a prepared later round takes new numbers). Five withdraw on Friday night and 35 placed bouts go:
  the words must say it. `roundPoolsOf` reads `scheduled_at` and `lice_id` for it: the select string asserted.
- With nothing prepared, `checkDraw` sizes each level from `checkPrepare`'s targets (those still in, which may
  differ from the ranking's field). Test a late Registration who is in no Pool of round 1.
- `drawnAt` in the check is the phase's own, never an echo of the request.
- A check sends no rpc at all: it does not ask `matchRulesetForTournament` (it stamps). Assert zero `rpc`, insert,
  update and delete.
- `tieWords` gains each tied entrant's club name (a Fighter's; a team has none) (M7). The Pools page ignores it.
- Guard: `checkPrepare` and `checkDraw` join `WRITERS` of `bout-writes.guard.test.ts`, with the `INSIDE` line the
  draw's own call needs; callers hold the service as `boutWrites` (destructured).
- Check and write agree: compare `p_writes` (sizes, names, removed bouts, seats) and `p_draw.field` with the
  check on one world; the "nothing prepared" case with the real `PrepareRoundService`.

### The two kinds (Tasks 2, 3)

- **M3 The Tournament is read by its Event first**, in both misfits: gone, another Event's, renamed or over is
  "changed", and the owner is not called. A prepare draft's actions can be edited and the owners ask no role:
  without this an edit writes in another club.
- **M2 The compare.** One builder makes the action, for the tool and for `misfit`. Both sides go through
  `JSON.parse(JSON.stringify(…))`, then a compare that ignores key order. The test gives `misfit` the stored
  action with its keys reordered and no `undefined`, and expects null; then one change per field, each
  "changed".
- **M1 A tie is answered per level:** `goesOn` for the only or the Upper level, `goesOnLower` for the Lower one,
  matched on the tie's `into`. Whoever loses an Upper tie may be in the Lower one. The picks are indexed by the
  tie's own `part`, `[]` before it, as `useTiePicks.ts`. Tests: a tie only at part 1; two ties in one part (by
  Pool place); one person in both levels' ties.
- **M7 Two of one name in a tie** need their club (`clubNameKey`, the club's name, never its abbreviation); two of
  one name in one club, or a name that cannot be shown, refuse: "pick in MyClash". Anybody who goes on and
  shares a name with another is shown with their club.
- **M6 The referees, as MyClash really does it** (ADR-016, 2026-12-13): when a name enters a bout, whoever was to
  referee it and now fights at that time is taken off the duty within seconds, the best free referee is put in,
  and the admins are told; a bout with no time is only shown in red. Read `name-arrivals.service.ts`, then say it
  in the draft's answer and on the page, not only in the description.
- **The message at the draw is part of the action:** whether the Tournament is public then
  (`isPublicTournamentEmbed`), so one published between the words and the yes is "changed".
- **`again`:** `how` and the two switches default to the stored draw's (`drawRecordOf`), so a draw again at random
  moves only those a correction moves (ruling 1436). "Started" means started, ended or forfeited: the refusal says
  so ("a bout of this round has started, ended or been forfeited").
- **Faults:** the draw's request parsed by `drawRoundSchema`, the prepare's by `prepareRoundSchema`; every id in a
  list by `isUuidShape`; the lists capped at 500; never `discardScoredResults`.
- **Words of a refusal:** `apply` rewords the owner's codes of ruling 1062.9 itself, as `DELETE_TOURNAMENT` does:
  the owner's own message ("a new draw discards them", "try again") is never passed. The page words them with new
  `organizer.aiAssistant` keys: nothing moves out of `_rounds/round-actions.ts`.
- `TOURNAMENT_DRAFT_NEXT` ends both descriptions.
- **Lists to join** beside those above: `RowActionKind`, `ROW_KINDS`, `NAMERS`, `ReadableDraftAction` (rebuild
  `packages/types` with no gate running), the exact list of `draft-emails.test.ts`, the MCP HTTP test's provider
  and tool lists, `McpModule`'s import.
- **Caps** (400 a file, 50 a function): `DraftActionsView.tsx` (398), `readable-draft.ts` (395),
  `discard-refusal.test.ts` and `apply-draft.refusals.test.ts` are nearly full: fold the kinds into an existing
  dispatch, new tests in new files. `drawRound` is at 47 lines: pull its reads out first.

### The older tools (Task 4)

- **M5 The format's bracket size applies only when neither a count nor a size is given.**
  - Single elimination: more entrants than the size: that many qualify ("top 16" = the best 16); fewer: the size
    with byes, when it is at most twice the field.
  - Double elimination: the size alone, when Generate takes it for this field (its play-ins keep their meaning).
  - A default that does not fit is left out, and `note` says so with the reason. What Claude gives explicitly
    keeps today's meaning everywhere.
- The bracket's `note`: Generate makes it empty; MyClash fills it at the end of the last Pool bout; one made after
  that bout stays empty until "Auto-populate bracket" is pressed on the Bracket page. Read
  `maybePopulateBracket` and say what is true for this Tournament.
- `draft_match_schedule` and `draft_pool_round_prepare` name `find_matches` with its `pool` as the way to read a
  prepared round's codes (a code's padding depends on the Pool's size), and the 50 placements a draft holds.

## Every task

S1's draft gate; `saveDraft`; `expectNoRawIds`, and no `@`; names through `shownName`; select strings and
filter arguments asserted; each guard falsified; EN/FR (hard rule 6), "équipes" for a team Tournament;
made-up people in fixtures (hard rule 7); `gates-select.sh` between commits; the browser suite before
landing.

## Named, not built

- A result corrected in the milliseconds between Apply's last check and the write draws the new field: the
  same window as the Pools page's.
- The bouts between people who already met, and bouts longer than their programme block, are said by the
  Pools page after the draw, not by `apply_draft`.
- Who sits in which Pool is drawn at the yes, as Generate Pools does: the draft says who goes on, not where.
- The draw's names stay in the draft's history after an erasure, as on results.

## Out of scope

Deleting a round, a reserve or a move-up from Claude, discarding fought bouts, filling the bracket from
Claude, Swiss rounds.
