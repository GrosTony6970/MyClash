# ADR-019 — Referee rest counts the day's slots, a cap counts bouts, availability has a window

**Date:** 2026-09-14
**Status:** Accepted

## Context

ADR-016 put every referee rule behind one checker with two levels, Impossible and Discouraged, and
left four rules to choose a level and a unit. The code they replace:

- **Rest** is measured in positions of a list. The engine takes the index of a Pool in the array it
  was handed and flags a candidate whose previous duty sits within `refereeRestMinSlots` positions
  of it (`packages/rulesets/src/scheduling/referee-assigner.ts:707-728`). That array is real Pools
  by sort order, then every Swiss unit, then every bracket Match
  (`apps/api/src/modules/referees/assignment-board.service.ts:1005`), never by time: adjacent
  positions can be days apart or simultaneous. It is a score penalty of 20, not a filter, so the
  best-scoring candidate is still assigned back-to-back. The setting `referee_rest_min_slots`
  (default 1) is validated as 0 to 5 on one route and 0 to 10 on another
  (`settings.controller.ts:34`, `phases.dto.ts:29`) and has no screen: it can only be set through the
  raw API.
- **`enforceDedicatedRefereeRest`** is stored, sent to the engine and read by nothing
  (`referee-assigner.ts:157` is the only occurrence in the engine). The database default is true, the
  service default is false. The two documents that describe it contradict each other: the design
  spec says rest between a person's own fight and their duty; `docs/ARCHITECTURE.md:1374` says the
  same rest applied to people who do not fight.
- **Workload** has no ceiling anywhere. The engine adds five points per duty already given in the
  same run. The board's candidate `workload` is a hard-coded zero rendered nowhere
  (`assignment-board.service.ts:1544`). The roster page shows a real count of bouts per referee from
  `countAssignmentsByReferee` (`qualifications.service.ts:936`). Three unrelated "workload" numbers
  exist.
- **Availability** is per Tournament and per whole day (`0077_referee_granular_availability.sql`),
  entered by the organiser, and a hard filter in the engine. Nothing finer than a day exists. The
  board attaches a referee's allow-lists only when rows exist, without the "all tournaments" and
  "all days" coalescing the roster applies, so a referee marked available for everything is
  filtered out of a Tournament added later.
- **The board's lock** is not a column. "Locked" means some assignment has status `confirmed`
  (`assignment-board.service.ts:1037`). Only the bulk paths check it; a single manual write deletes
  a confirmed row and inserts the new one (`:2195-2225`, `matches.service.ts:637-643`, the `0194`
  function).

## Decision

### Rest: Discouraged, counted in the day's slots

- **A slot is a distinct start time of the day's Pools and rounds**, on the Event's clock, in time
  order. Saturday's units start at 10:00, 14:00 and 16:00: three slots. Two Pools that start at the
  same minute are one slot. "Rounds" are Swiss rounds (one unit per round and piste). A bracket bout
  makes no slot and sits in none, so rest never fires for or against it (operator, 2026-09-26,
  ruling 139); the cap still counts its bouts.
- A duty is **Discouraged** when the person has another duty whose slot is within
  `referee_rest_min_slots` slots of it. With the default of 1, the 10:00 referee is Discouraged at
  14:00 and Fine at 16:00, and two hours of lunch in between change nothing. That is the operator's
  reading of rest: skip the next slot, not "N minutes".
- Rest is between two duties only. A person's own fight and a duty are not subject to rest; their
  overlap is already Impossible.
- Slots are counted within one event day, never across a night. A duty belongs to the day its first
  bout starts on. A duty with no times yet sits in no slot and counts toward no cap until it gets
  times, as ADR-016 says of overlap.
- The switch is the existing `enforceRefereeNoBackToBack`; the number is the existing
  `referee_rest_min_slots`, validated as 0 to 5 everywhere, 0 meaning off. The number gets a field on
  the referee settings screen. The engine skips Discouraged candidates, as ADR-016 says, and the
  20-point penalty goes.

### The dead switch goes

- `enforce_dedicated_referee_rest`: the column, the setting, the DTO fields and the engine field are
  deleted. Neither of its two documented meanings is a rule the operator kept.

### A cap in bouts per day: Discouraged

- The Event sets a **maximum number of bouts per person per event day**; 0 means no cap. A duty that
  would take the person past it is Discouraged, with the count in the reason. Auto-assign never
  exceeds it. Ranking keeps preferring the less loaded candidate.
- The cap's count has one owner: the bouts under the person's duties that day, two roles on one
  bout counted once — the checker's pure `boutsOnDay` (amended at build, 2026-09-26). The board's
  picker shows each candidate's bouts on the slot's day. The hard-coded zero goes.
- The roster page answers a different question and keeps its own count (operator, 2026-09-26,
  ruling 141): bouts per Tournament over the whole Event, unscheduled ones included, from the same
  duties (`referee_assignments` only; `matches.referee_id` went with 0209). "How much in total"
  and "how much that day" are two questions over one source of duties.

### Availability: a from–to window per day, Impossible outside it

- A referee's availability for a day may carry a **from–to time** on the Event's clock; the default
  is the whole day, so nobody who never touches it sees a change.
- A duty is **Impossible** unless its whole window (the hull of ADR-017) lies inside one of the
  person's windows for that day. "Available until 16:00" refuses a Pool that runs 15:30 to 16:30.
- The organiser enters it next to the day chips on the roster. There is no referee self-service, as
  today.
- The board's coalescing gap is closed: a referee marked available for all Tournaments or all days
  is available for a Tournament or a day added later.
- Amended at build (2026-09-27, W1.5, migration 0210), by rulings 145-147 and 149:
  - **Ticks only.** The two "available for all" switches go. No tick on an axis = available
    always, including a Tournament or a day added later; ticking every option is stored as none.
    The roster and the board read the same rows (`referees/referee-availability.ts`).
  - **One window per ticked day**, not several ("one of the person's windows" above): no lunch-break
    split. The default is the whole day, midnight to the next midnight. A duty crossing midnight
    is judged on its start date's window, which ends first, so it does not fit. Stored as minutes into the day on the Event's clock, and
    placed on it DST-safe; the duty's whole hull must fit, half-open.
  - **A day is a calendar date**, not a number counted from the Event's first day, so moving the
    Event keeps Sunday on Sunday. A date the Event no longer holds never matches and shows greyed on
    the roster. The write refuses a date outside the Event's dates, and a Tournament of another
    Event.
  - The capacity warning asks the same test as the checker (`isAvailableFor`, `@myclash/types`) over
    each stretch between two Pool edges, so it no longer counts a referee free after they have left.
    A stretch is not a Pool's whole run: it can still under-warn, never over-warn.
  - The last tick of a column cannot be unticked (ruling 151): "no tick" means every option, the
    opposite of what the organiser meant. They take the referee off the roster instead. Deleting a
    Tournament that was someone's only tick makes them available for every Tournament (ruling 150).

### The lock holds at every door

- A `confirmed` assignment is never replaced or deleted without unlocking the board first, but for
  the one case of 2026-12-13, below. Every
  door that writes an assignment answers "locked" with a 409, the same way every door asks the
  checker.
- **Confirm is the only sender of notifications**, but for that same case. After the board is confirmed, a Pool's time or
  piste may still move (ADR-016 allows later changes and shows them red or amber). Nothing is sent
  for that by itself; the change accumulates and the board shows the duty as changed since the last
  confirmation. Pressing Confirm again sends one message per duty whose start, piste, person or
  role changed since the previous confirmation, and nothing to the others. The operator chose this
  over re-notifying on every material change: the organiser decides when the board is final again.

## Consequences

- **Easy:** three rules land in the one checker with a level each, and the rest rule stops depending
  on the order a query returned rows.
- **Easy:** one workload number, shown where assignments are made.
- **Hard:** rest in slots means a referee who works Lice 2 all morning, Pool after Pool, is
  Discouraged for every second Pool when the number is 1. An Event that runs referees that way sets
  the number to 0.
- **Hard:** a wrong availability window refuses a referee with no override. That was chosen for
  availability in ADR-016 and stands.
- **Hard:** the lock now stops the per-Match crew editor and the Pools page on a confirmed board.
  Unlock first.
- **Committed to:** no rule reads array positions; no cap in hours; no fight-to-duty rest.

## Alternatives considered

- **Rest in minutes between hulls.** Rejected by the operator: the day is thought of in slots, and a
  two-hour lunch does not make the next slot restful.
- **Rest as a programme bar, or as the next duty on the same piste.** Rejected: bars overlap across
  Tournaments and a Pool can be dragged out of its bar; the same-piste rule would call a change of
  hall restful.
- **Rest as an engine score only.** Rejected: the picker and Assign would say nothing.
- **Rest as Impossible.** Rejected: a one-slot shortfall would block a free referee with no way
  through.
- **Rest that exempts staying on the same piste.** Rejected: rest is about the person, not the walk;
  the number decides.
- **Rest between a fight and a duty.** Rejected by the operator: duties only.
- **Keep the dead switch as the rest switch.** Rejected: that switch already exists.
- **A cap in hours per day.** Rejected: nobody plans referees in hours, and a bout count is what the
  roster already shows.
- **No cap.** Rejected: nothing stops one referee taking twelve Pools.
- **Half-day availability.** Rejected: "from 11:00" would become "afternoon only".
- **Keep whole-day availability.** Rejected: "I must leave at 16:00" could not be said.
- **The lock stops auto-assign only.** Rejected: a confirmed referee was replaced silently by a
  single click.
- **Re-notify a referee on every material change to a confirmed duty.** Rejected by the operator:
  a board under repair would send a message per drag. Confirm, pressed again, sends the changes.
- **Never re-notify.** Rejected: a referee would learn of a moved duty only from their schedule page.

## 2026-12-13 — a referee who now fights is replaced, locked or not

The lock protects a referee from a duty that changes after he was told. It cannot keep him on a piste
where he has to fight (hard rule 8). So when his name enters a Match at that time, the worker replaces
him on a locked board too (decisions 37 and 43; ADR-016 has the whole rule).

- The new duty is `confirmed`, as the old one was. The board stays locked, unless the place is left
  empty and it was the Event's only locked duty: locked means that a confirmed duty exists.
- Named, not closed: a replacement that commits in the same instant as Confirm. Confirm's one update
  does not see the new row, which stays `assigned` on the locked board: it shows there, and the next
  Confirm tells its referee.
- The new referee gets what Confirm sends for a duty. The one taken off is told that the duty is gone.
  On a board that is not locked neither is told: nobody had been told any duty.
- Rest, the cap and availability never replace anybody. They still decide who may be put in: only a
  person the checker calls Fine.

## 2026-12-21 — whom the lock tells, and over what it refuses (slice S8)

The lock has one owner (`RefereeLockService`), for the button and for Claude's draft (ARCHITECTURE
§11quater.2, "The lock", and §28.5k). What it does today, where the text above says more or less:

- **One question decides twice:** is a bout of the duty still to come? Such a duty refuses the lock when it is
  Impossible, and its referee is told. One whose last bout is running or over does neither: no button could
  change it.
- **One message per duty**, however many rows hold it: one person, one role, one Pool, Swiss round or bracket
  bout. A duty is told again when the rows that hold it are not those of its last message: it grew, it shrank,
  it was given back. A duty that only got another time or piste is not: that is less than "start, piste,
  person or role" above. Its move is told by its own message since ruling 1073, below.
- **The lock says how many duties it could not send**, and is never an error once the duties are locked. A lock
  that another one overtook tells nobody.
- **Beforehand, it says who would be told and who not:** nobody without an account, nobody for a Tournament that
  is not public (told when it is published, ruling 186), nobody with nothing still to come.
- **A referee who has refereed keeps those duties, locked or not** (rulings 1066 and 1068).

Named, not closed: the lock does not take the database lock that the doors take on the Event's duties
(migration 0312). A duty written between its check and its update is locked and its referee is not told; the
answer counts it.

## 2026-12-21 — a referee is told when the bouts move (ruling 1073)

Paul has refereed five bouts of his Pool. At 11:00 Marie moves the last five from 11:30 to 15:00. Zoé's Pool
has not started, and Marie moves it from 14:00 to 16:00. Until now Zoé got only her reminder, before 16:00,
and Paul nothing: his reminder had rung in the morning. The operator ruled that both are told.

- **Both get a message, and both the reminder** before the new time, while the plan is locked. "Re-notify on
  every material change" was rejected above because a board under repair would send a message per drag: this
  message goes once, ten minutes after the last move, as a moved Workshop's does, and says where the bouts are
  then. A move undone in between sends nothing.
- **Only a move of 15 minutes or more** of the bouts still to come, earlier or later: a ring often runs a few
  minutes late. A bout that ended is no move. The reminder of a duty under way follows the same rule
  (`schedule/duty-moves.ts`, the one owner); one that has not started follows any new start, as before.
- **One ring, not two** (the review of slice S8): when the message and the reminder are due together, for the
  same start, the message goes alone, and only once it reached the referee; under way or not, one rule. A
  message switched off, or no message at all, leaves the reminder to ring. When the reminder has its own
  minute later, both go.
- **The lock tells a move made while the plan was unlocked** (the review of slice S8), by the same message and
  rule, from what the referee was told. A duty whose rows changed gets the lock message, which names no time;
  when its start also moved by 15 minutes or more, the moved message goes too, at its own rule, and says when
  (the review of slice S8). With a smaller move, the lock message alone.
- **Confirm is no longer the only sender** for a locked duty: a retime sends this message. A change of piste,
  person or role still waits for the next lock.
- Not to the followers, not in a TEST Event, not for a draft Tournament. ARCHITECTURE §11ter.3 holds the
  rules of the queue and what is named, not closed.
