# Referees from Claude — plan (slice S8)

Branch `feat/mcp-event-setup` (ruling 1050), slice S8 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md` (§2, §4 S8, §4b, §5). Rulings 1049 (every
change a draft), 1050, **1063** (this plan's choices), and three the operator made on 2026-12-21: **1064**
(a Pool's crew is one crew everywhere), **1065** (auto-assign leaves alone what has started), **1066**
(somebody who has refereed stays on the list). The rules are ADR-016 and ADR-019.

## In plain words

Friday. Marie tells Claude "Paul, Anna and Léo referee; Paul is director; Léo only on Saturday, until
16:00". Claude says what it will write, by name, and she says yes. "Now fill the referees." Claude lists
each Pool with who takes which role, and each empty place with its reason. Yes. "Put Marc as director on
Pool 3." Claude says that Marc replaces Paul there, and that Marc has no rest before it. Yes.

"Send it to them." One duty is impossible: Anna fights at that time. Claude does not lock. It says so, and
asks. Marie changes Anna, or says "send anyway". Then the referees are told.

If anything moved between the words and the yes, the yes is refused: "ask again".

## Code facts (read at `0c3448fe6`)

- **Roster** (`referees/qualifications.service.ts`): `ensureEventReferee` (admin; takes a Global Person or a
  Person of the Event; a Person with no profile: 400 that names an id), `removeEventReferee` (admin; 409
  `referee_board_locked` when locked and they hold a duty; else deletes EVERY duty, the fought ones too),
  `updateAvailability` (admin; replaces the days whole; a date outside the Event: 400), `upsert` (no role
  asked; at most 3 active roles; writing a role held already OVERWRITES its rating). `listEventReferees`:
  names, clubs, roles, days, bout counts, and ratings.
- **Pool crew, two stores.** The Referees page and auto-assign write ONE Pool-scoped row per role. The Pools
  page writes one row per bout (`setPoolRefereeRoleAssignment`, admin; 409 once a bout is scored; skips the
  bouts the person fights). The Pools page reads them merged role by role (`phases.service.ts` ~3790, a
  bout's row over the Pool's). `winningAssignmentRows` (`matches/resolve-match-referees.ts`) reads them the
  other way: one row on the bout hides the whole Pool crew. The pad, the public page, the live board and the
  swap tools use that one. Nobody takes the old Pool-scoped holder off. The Referees page shows a place of
  a Pool staffed by bouts as EMPTY (`buildBoard` maps `matchIds`, which a real Pool has not).
- `assign_referee` (the in-app draft) inserts a Pool row beside the holder it replaces.
- **Auto-assign** (`assignment-board.service.ts`): `preview` and `applyPreview` run the engine over every
  unit, the finished ones too. Apply deletes every auto row, then inserts: two calls, so a failed insert
  leaves no referee, and the delete puts every Pool and bout id in the URL (`IN_LIST_MAX` says 200). The
  engine takes the first of equal candidates, in the order the database gave (`listCandidates` and the
  Tournaments, Pools and Swiss reads have no last tie-break), so two runs may differ with nothing changed.
- **Lock** (`auto-assign.controller.ts`): the logic is in the controller. `referee_lock_impossible` lists
  each Impossible duty with a key; `confirmedDuties` sends over exactly those. Then every `assigned` row
  becomes `confirmed` and each referee is told.
- `judgeWrite` takes `{ poolId }` (the Pool's whole span) or `{ matchIds, skipOwnBouts }`.
- A duty is "waiting", "started" or "over" by `progressOf` (`referees/next-clash.ts`).
- Caps: `readable-draft.ts` 399 lines, `DraftActionsView.tsx` 397. Last migration 0335.

## Ruling 1063 — the choices this plan makes

1. **The owner is its own pre-check**, as ruling 1062: the draft stores what the owner answered, one builder
   makes the action for the tool and for Apply, and the two are compared whole through JSON.
2. **Who may be added**: somebody on the Event's people list, by their whole name. Not on it: "add them to
   the Event first" (`draft_people`). With no profile: refused by name.
3. **Claude never says or sets a rating.** A role somebody holds already is left as it is.
4. **`draft_referee_roster` adds, gives roles, sets days, or takes off.** Taking a single role away and
   ticking Tournaments stay on the Referees page. The words say the days before and after.
5. **One Pool per crew draft**, with 1 to 6 places, each person once. The next Pool after the yes.
6. **An Impossible duty refuses at the tool, in the checker's words.** A Discouraged one is in the draft's
   words, and the yes confirms exactly those reasons.
7. **Auto-assign stores the plan shown.** The owner's Apply takes it and refuses when the plan it makes now
   is another one, before it deletes anything.
8. **The lock with an Impossible duty takes two steps**, as on the page: the tool refuses and lists them;
   only `sendAnyway: true`, after her answer, drafts the lock over exactly those duties.
9. **`event_referees`** (read-only) tells Claude the list: names, clubs, roles, days, how many bouts, the
   Event's roles and dates, and whether the plan is locked.
10. The bar is the drafts' (org admin). Every one of these actions but the unlock holds names: a people draft.
11. The notice of a team MyClash cannot fully check goes with every unit that has it (ruling 1126).

## Tasks (one commit each unless a task says more)

### Group 1 — the owners

**Task 1 — one crew, role by role (1064).** `winningAssignmentRows` picks the tier per role, not once for all
roles: the bout's row, else the Pool's, else the piste's. Every caller follows. `listPoolsWithMatches` takes
it as its owner and drops its own merge. The words of §28.5c (M, M2, `holderOf`, `rowsAfterWrite`) and the
swap tools' descriptions are corrected: a swap no longer hides the other roles.

**Task 2 — a role on a whole Pool (1064).** Migration **0336**, `replace_pool_referee_role(p_event_id,
p_pool_id, p_role, p_person_id, p_own_match_ids, p_conflicts)`, one transaction, under the
`referee-duties:<event>` lock of 0312:

- the person fights in no bout of the Pool: every row of that role on the Pool and on its bouts goes, and one
  Pool-scoped row is written;
- they fight in some (`p_own_match_ids`): those bouts keep who held the role there (a Pool holder becomes a
  row on each), the Pool row goes, and the others get the person, bout by bout;
- nobody (a clear): every row of the role goes;
- it refuses when the Event holds a `confirmed` row, or a bout of the Pool has started.

`setPoolRefereeRoleAssignment` calls it; with no own bout it judges the Pool's whole span (`{ poolId }`), as
the board does. `applyManual` for a real Pool and `assign_referee` with a `poolId` call it too. The Referees
page shows a place held bout by bout: who, and on how many bouts, with the board's `unassign` clearing it.

**Task 3 — auto-assign (1065), and the same plan twice.** Three commits:

- a unit that has started or is over (`progressOf`, one owner; a unit with no bout is waiting) is out of the
  plan: its rows are kept as the manual ones are, it gets no proposal and no "empty place";
- the order: candidates, their roles, Tournaments, Pools, Swiss and bracket units end on their id;
- migration 0336 or 0337, `replace_auto_referees(p_event_id, p_unit ids, p_rows)`: the delete and the insert
  in one transaction, under the same lock; it refuses when the Event is locked or a bout of the units has
  started. `checkAutoAssign(eventId)` answers the plan; `applyPreview(eventId, { expected })` refuses 409
  `referee_plan_changed` when its own is another. The page sends none.

**Task 4 — taking somebody off (1066).** `removeEventReferee` refuses 409 `referee_has_refereed` when they
hold a duty on a bout that has started or ended, with the condition in the write. The Referees page and the
Person window word it, EN and FR. `checkRemoveReferee` answers what would go: how many duties.

**Task 5 — the lock's owner.** `RefereeLockService` (`referees/`): `checkLock`, `lock(eventId,
confirmedDuties)`, `checkUnlock`, `unlock`. The controller keeps its bar, its body and its answers.

### Group 2 — the frame, the list, the crew

**Task 6 — the frame.** First split `readable-draft.ts` (its reads to a file of their own). Then the types:
migration (the next number): `referee_roster`, `pool_crew`, `referee_auto_assign`, `referee_lock`,
`referee_unlock`. The lists of design §5, `RowOwners` (`qualifications`, `refereeBoard`, `refereeLock`,
`phases`), `PER_TOURNAMENT_TYPES` (`pool_crew`), `PEOPLE_TYPES`.

**Task 7 — `event_referees` and `draft_referee_roster`** (kind `update_referees`). `people`: 1 to 60 of
`{ name, club?, takeOff?, roles?, days? }`; `days`: `[]` for every day, else `{ date, from?, to? }`. Apply goes
person by person and reports, as the registrations do. Four roles, an unknown role, a date outside the
Event, a locked duty, a fought duty: refused at the tool, all in one answer.

**Task 8 — `draft_pool_crew`** (kind `set_pool_crew`): `event`, `tournament`, `pool`, `places: [{ role,
referee | null }]`. A role the Tournament's places do not have refuses. The words: who comes, who goes, the
warnings, the bouts left out because they fight there and who keeps them.

### Group 3 — the plan and the lock

**Task 9 — `draft_auto_assign_referees`** (kind `auto_assign_referees`). The words: each unit with its start,
each place with who takes it and who it replaces; each empty place with its reasons; how many duties made
by hand stay; how many units have started and are left alone. The same plan as now refuses: nothing to do.

**Task 10 — `draft_referee_lock(event, sendAnyway?)` and `draft_referee_unlock(event)`.** The lock's words: how
many duties and referees, who is told, how many places are empty, and with `sendAnyway` each Impossible duty.
Nothing to lock, nothing to unlock: refused. The unlock's: nobody is told, and no alert rings until the next
lock.

**Task 11 — version and docs.** `MCP_SERVER_VERSION` 1.18.0 (55 tools, 27 that write); the HTTP lists;
ARCHITECTURE: new §28.5k, §28.5c, §28.5d (tables), §26.4, §11quater.2, §5.5; ADR-016 and ADR-019 (1064 to 1066);
the design's S8 heading "built"; this plan and every citation of it deleted.

## Decisions after the cold plan review (2026-12-21) — they override everything above

The review found 0 BLOCKER, 10 MAJOR, 13 MINOR and eleven bugs already live. All folded. The operator added two
rulings: **1068** (a bout that has started or ended keeps the referee it had, when he is replaced or taken off in
the middle of a Pool) and **1069** (the referee numbers are fixed inside S8).

**Order:** group 1a = Tasks 1, 2; group 1b = Tasks 3, 4, 5, 5b; group 2 = Tasks 6 to 8; group 3 = Tasks 9 to 11. A
review after each. One landing. Migrations: 0336 (the role writes), 0337 (auto-assign), 0338 (off the list), 0339
(the draft types); re-check the numbers.

### Code facts corrected

- Auto-assign's delete spares an auto row on a bout of a REAL Pool (the worker writes such rows, 0312), and the
  engine does not count it either: that referee is free to the engine, and may be booked twice (hard rule 8).
- `assign_referee` inserts beside the holder on a single bout too.
- Event statistics, a referee's career, and "refereeing now" read bout rows only; the public Pools page reads Pool
  rows only. Neither calls `winningAssignmentRows`.

### One word for "started"

`FOUGHT_STATUSES` (running, paused, completed) is the owner, in the code and in every rpc. A voided bout is no bout.
A unit with no live bout is waiting. A forfeit completes its bout, so that bout has ended.

### Task 1 — one crew, role by role: every reader (M1, L7)

- `winningAssignmentRows` per role, and its callers, as above. Two people may hold one role in one tier: both stay.
- `getPublishedRefereesByPool` and the count beside it show a crew held bout by bout too.
- Its own commit: every read of duties that may pass 1000 rows is paged (`fetchRefereeAssignmentIndex`,
  `listPoolsWithMatches`, the referee pay's duties and bouts, the roster's counts).

### Task 2 — the writes (M2, M3, M4, M5, L1, L3, L6, L10) — in this order, one commit each

- **2a. Migration 0336**, two functions, one transaction each, under the `referee-duties:<event>` lock, refusing while
  the Event holds a `confirmed` row. Both answer a word, never raise for a refusal. Grants as 0207.
  - `write_referee_role(p_event_id, p_role, p_pool_id, p_match_ids, p_person_id, p_replaced_person_id, p_conflicts)`:
    the person takes the role on `p_match_ids`. With `p_pool_id`, and when those are all the Pool's live bouts and
    none has started: one Pool row. Else bout rows: a Pool holder of the role becomes a row on each bout that is
    not taken, with his status and reasons, and `auto_assigned = false` (left auto, a later run would delete it);
    the Pool row goes. A bout of a Pool-wide write that has started since: `changed`. The single-bout door sends no
    `p_pool_id` and may still correct a fought bout, as today. `p_replaced_person_id` null: every holder of the role
    is replaced. `p_person_id` null clears.
  - `take_off_referees(p_event_id, p_row_ids)`: what has started keeps its referee (a Pool row becomes a row on each
    started bout); the rest goes. It answers how many went and how many stayed.
  - `replace_match_referee_role` is dropped once nothing calls it.
- **2b. The three Pool-wide doors have one owner**, `setPoolRole` on the board service: one context load; the
  person's own bouts and the started ones are left out; with neither, the Pool's whole span is judged, else bout
  by bout; then the rpc. `setPoolRefereeRoleAssignment` (it keeps its refusal of a started Pool), `applyManual` for a
  real Pool, and `assign_referee` with a `poolId` call it. Nobody is ever written on her own bout, confirmed or not
  (hard rule 8, L1). `assign_referee` on a bout goes through the bout door (L6).
- **2c. The bout doors** (`setRefereeRoleAssignment`) use `write_referee_role`: clearing or giving away one bout
  splits the Pool row. `deleteAssignment`, "Clear this Pool", "Clear this round" and "Clear all" use
  `take_off_referees`; when all of it has started, 409 `referee_duty_started`. The Staffing save too.
- **2d. The Referees page**: a place shows who holds it bout by bout, with how many of the Pool's bouts ("Marc: 7 of
  10"), an incomplete place included; two places of one role show two people (L3), and Assign says whom it
  replaces (`replaces` in its body); the new refusals worded EN and FR; after "take off", what stayed is said.

### Task 3 — auto-assign (M8, M9, L2, L4)

- One predicate, `isReplaced(row)`: auto, and its unit is waiting. The commitments, the priors, the counts and the
  delete all read it. An auto row on a bout of a real Pool is one like any other: replaced when its unit waits.
- **0337** `replace_auto_referees(p_event_id, p_seen_row_ids, p_replaced_row_ids, p_rows)`: `stale` when the Event's Pool
  and bout duties are not those the plan was made on (as 0312), `changed` when a bout of a planned unit has
  started, `locked`. The owner answers 409 `referee_plan_changed`, for the page too, with its words.
- The preview shows the proposal over an auto row that Apply will replace, with who it replaces.
- What is compared at Apply is what is promised: each place with who takes it and who goes, each empty place with
  its reasons, each unit's start. Never the counts of what is left alone.

### Task 4 — off the list (M6, M7, L9, L11)

- **0338** `remove_event_referee(p_event_id, p_person_id)`: `locked`, `has_refereed`, else the duties and the list row go
  together. `hasRefereed(eventId, personId)` is one question, Pool duties read through their bouts, and the
  force-delete of a person asks it too.
- "Message all referees" reaches the people on the list, and those with a duty: no more the ones taken off.

### Task 5 — the lock (L5)

- The messages go out with `allSettled`: the answer says how many could not be told, never an error after the lock.
  A duty that is over or under way is locked and nobody is told again for it. The Impossible list marks a duty
  that is over, and such a duty never refuses the lock. The ids of the locked rows are read page by page.

### Task 5b — the referee numbers (1069, L8)

- One helper turns duties into (bout, person, role), with the per-role rule. Event statistics, the career and who
  refereed beside whom, and "refereeing now" use it. Paged by id. Tests: a Pool row counts its completed bouts; a
  bout given away counts for its own referee only; nobody is counted twice.
- The referee pay uses it as well, so the one-bout double count goes. Its totals for a Pool row do not change.

### Tasks 6 to 10

- **Lists to join:** `KIND_CONFLICTS`, `REPORT_NEXT` (`apply-draft.ts`); `REPORTING_KINDS` (`draft-report.ts`) and
  `DraftSkipReason`; `LIST_REFUSALS` (web `discard-refusal.ts`), EN and FR; web `DraftType`; `ONLY_KIND`, `ID_FIELDS`;
  `RowActionKind`; `draft-emails.test.ts`; `subject-export.drafts.test.ts`; `unchecked-fighters.ts`, so that the notice of
  ruling 1126 stands in the history too; the HTTP lists.
- Each stored person holds `personId` beside the name: ruling 1067's commit finds them by it.
- **Task 7.** `takeOff`, `roles` and `days` match the referee list first, then the Event's people. The stored roles are
  read for everybody named, on the list or not: a person added again has their old roles, and the words say so.
  Only the Event's visible roles (`listActiveEventSkills`). New days that leave a duty outside them: how many, in
  the words. Somebody added is marked as a referee on their profile: in the description.
- **Task 8.** A Pool whose places share a role refuses: "on the Referees page". A started Pool refuses, as the Pools
  page. The words name the bouts where nobody is left. One draft at a time, after the yes: in the description.
- **Task 9.** The words list only what changes, unit by unit; a unit that stays as it is is counted. More than 500
  places in the plan refuses: "on the Referees page".
- **Task 10.** Duties are counted as the board counts them, not as rows. Who is told: those with an account, once the
  Tournament is published. `sendAnyway` with nothing Impossible refuses, and the words always list the Impossible
  duties. After the yes: how many could not be told.
- A reason that appears between Apply's last check and the write is accepted unseen: named, as §28.5c.

### Named, not built (replaces the list above)

- A second lock tells again for a coming duty that did not change (ADR-019 wants only the changes).
- A person whom the Pools page accepted bout by bout, and who is busy in a gap of the Pool, is now refused for the
  whole Pool, as on the Referees page.
- A duty written between the lock's check and its update is locked unseen (ADR-019).
- Taking one role away, Tournament ticks, ratings, own roles, staffing places, rule switches: in MyClash.

## Decisions after the review of group 1a (2026-12-21) — they override everything above

Group 1a is built (`bfc12f423` to `d5c974563`). Its review: 0 BLOCKER, 2 MAJOR, 9 MINOR. Migration 0337 dropped 0207's
function, so auto-assign is **0338**, off the list **0339**, the draft types **0340**. The operator asked for two more things:

- **1070** — the referees of a fought Swiss round can be corrected on a screen: the Swiss page lists the bouts of each round,
  with the referee of each role, as the Pools page does.
- **1071** — the settings of the Swiss page say what each option does, the tie-breaks first.

**Task 2e — the fix wave of group 1a.** A Swiss or bracket duty is judged on the bouts its rows hold, not on its whole unit: a
referee who comes in after the first bout showed Impossible and refused the lock. A Swiss write refuses a bout that has
started since, in the database. A place that accepts two roles frees whom it replaces under either. The tablet's Pool header
and the public Pools page list the crew bout by bout, in the role order; "You" marks one person. A write of nothing never
answers "done". No button on a unit whose every bout has started.

**Task 2f — the options of the Swiss page (1071).** One sentence under each tie-break, chosen or not, and under each option of the
tab that has none. Two commits at most, no API.

**Task 2g — the bouts of a Swiss round (1070).** On the Referees tab: each round's bouts, with a choice of referee per role, saved by
the bout door (`setBoutRole`), which corrects a fought bout and keeps hard rule 8.

**Task 2h — "Assign" on an incomplete place asks which bouts (1072).** The operator, 2026-12-21: the window asks each time, "the 3 empty bouts" or
"the whole Pool". A referee may hold a place in the Pool he fights in, never on his own bouts, so such a place is ordinary.

**Found on the way:** the Swiss tie-breaks "Wins", "Doubles" and "Hits received" counted 0 for everybody. Fixed in its own commit.

**Task 3 also:** a role held bout by bout in a Pool is written bout by bout by auto-assign too, never as a Pool row beside bout
rows; the engine counts places (`placesOf`), not people.

**Task 5 also:** one message and one reminder per person, unit and role. A corrected Pool holds one row per bout, so its referee
would be told nine times.

**Named, not built:** `for share` on a Pool's bouts can meet the programme's own update in another order. Postgres then
ends one of the two with an error and nothing is half written.

## Decisions after the review of group 1b (2026-12-21) — they override everything above

Group 1b is built (`2242abca7` to `5c31235fb`, migrations 0338 and 0339). Its review: 0 BLOCKER, 2 MAJOR, 6 MINOR, 5 NIT.

- **The lock refuses over every Impossible duty that is not over.** A duty under way counts: Eve has refereed bout 1 of her Pool,
  and her own fight moves onto bout 4. A duty that is over never refuses.
- **Who is told at the lock:** whoever holds at least one bout that still waits. The id of the message follows the live bouts of the duty,
  so a duty that grew is told again, and one that did not change is not.
- A duty left on a voided bout counts nowhere: not for auto-assign's places either, and no message names that bout.
- The bout count of the referee list reads the same helper as the statistics and the pay (1069).
- These fixes are the first commits of group 2.

**Named, not built:** a lock and an Apply in the same instant (the lock does not take the `referee-duties:<event>` lock, ADR-019). The Referees
page can show an older read after two quick take-offs. Saving the Staffing of a very large Tournament sends a long address.

## Decisions after the review of group 2 (2026-12-21) — they override everything above

Group 2 is built (`556b04505` to `8a6cec830`, migration 0340). Its review: 0 BLOCKER, 3 MAJOR, 7 MINOR, 6 NIT.

- **One place, one referee.** Two roles asked in one draft that belong to one place of the Pool refuse, and the refusal names them.
- **A role in no place of the Pool refuses**, at the tool and again at Apply: a place taken out in Staffing meanwhile is a change.
- **A role that was taken away can be given back.** The owner (`upsert`) finds the old row and makes it active again.
- **The lock refuses while something is still to come in the duty.** A duty whose last bouts are all running or over refuses nothing: no
  button could change it.
- A duty that grew and then went back is told again: what counts is the last message sent for that duty.
- These fixes are the first commits of group 3.

**Named, not built:** a swap of two people inside one Pool shows "holds two roles", which is true only between the two writes (the tool's
description says so); a holder who changes in the instant between Apply's last check and the write is replaced unseen.

## Ruling 1073 (the operator, 2026-12-21) — a referee is told when their bouts move

Paul has refereed five bouts of his Pool, and the last five move from 11:30 to 15:00. Zoé's Pool has not started, and moves from 14:00 to
16:00. Both get a message, and both get the reminder before the new time. Only while the referee plan is locked. Only a move of 15 minutes or
more sends the message, once, ten minutes after the last move, as a Workshop's does. The reminder always follows the new time.

**Task 12**, after group 3: the reminder of a duty under way whose next bout moved, then the message, at the one seam of every retime
(`match-alert-refresher.service.ts`). Not to followers, not in a TEST Event, and not for a change of ring alone.

## Every task

S1's draft gate; `saveDraft`; `expectNoRawIds`, and no `@`; names through `shownName`, two of one name with
their club; select strings, filters and `.rpc()` arguments asserted; each guard falsified; EN/FR (hard rule 6);
made-up people (hard rule 7); hard rule 8 is the checker's at every door; nothing here judges a referee.
A migration: replay, probes, `pnpm db:review`; grants as 0207. Caps 400 / 50, no new baseline entry.

## Out of scope

S9 teams; staff logins (ruling 1048); the rule-8 lock at the app's other doors.
