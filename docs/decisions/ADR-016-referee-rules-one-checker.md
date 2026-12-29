# ADR-016 — Referee assignment rules have one checker and two levels: Impossible and Discouraged

**Date:** 2026-09-13
**Status:** Accepted

## Context

Whether a person may referee a Pool or Match is decided in several places, and they disagree.

- The auto-assign engine (`packages/rulesets/src/scheduling/referee-assigner.ts`) filters
  candidates and records one reason per empty slot, in its own words.
- The referee board (`apps/api/src/modules/referees/assignment-board.service.ts`) decides again
  for the picker, again for manual assign, again for the conflict banner, and a fourth time for
  its empty-slot warnings.
- The schedule board checks in the browser
  (`apps/web-admin/app/org/[slug]/events/[eventId]/schedule/referee-conflict-rows.ts`) with a
  second detector, `packages/rulesets/src/scheduling/conflict-check.ts`, and reads no settings.
- The reason codes exist in four independent lists, and `CandidatePicker.tsx` renders a fifth code
  that no server emits.

The detectors are already shared (`packages/types/src/referee-conflicts.ts`). What each site
decides again is the **policy**: which setting gates a rule, and whether the answer blocks, warns or
greys out.

The copies have already drifted. A referee booked in another hall at an overlapping time is greyed
out in the picker but accepted by manual assign.

Three more findings made this more than a tidy-up:

- **Hard rule 8 could be switched off.** `enforce_fighter_referee_no_overlap` is pinned to true by a
  CHECK in `packages/db/migrations/0001_init.sql`, but no evaluation site reads it. The behaviour it
  names is gated by the switches that `packages/db/migrations/0097_referee_rule_toggles.sql` added,
  and the settings endpoint accepts them
  (`apps/api/src/modules/referees/settings.controller.ts`). An organiser could untick "cannot
  referee while fighting at the same time". (The column and those switches were dropped in 0209,
  W1.4.)
- **Most doors check nothing.**
  - Manual assign and auto-assign run the rules.
  - The per-Match crew (`apps/api/src/modules/matches/matches.service.ts`), the per-Pool crew
    (`apps/api/src/modules/phases/phases.service.ts`) and the AI assistant
    (`apps/api/src/modules/organizer-ai-assistant/organizer-ai-assistant.service.ts`) run few rules
    or none.
  - The RLS write policy in `packages/db/migrations/0002_rls.sql` lets an organiser admin write
    rows directly through PostgREST.
  - The legacy `matches.referee_id` (`packages/db/migrations/0039_matches_referee_id.sql`) is still
    accepted by the API, and no check sees it.
- **Teaching a Workshop is a commitment that nothing sees.** An instructor is the same global person
  a referee is, and Workshop sessions have real times. But the engine's Workshop input is always
  empty.

ADR-015 says the six rules "are enforced identically across the four kinds". That holds for the kind
of unit. It does not hold across sites. Capacity is also not a rule about one person at all (see
below).

## Decision

**One checker answers "may this person referee this Pool or Match?", and every door asks it.**

It lives in `packages/rulesets/src/scheduling/`, next to the engine. It is pure. It receives:

- the person;
- the target;
- every commitment in the Event;
- the Event's switches, already resolved.

It does no I/O, so the API and the admin schedule board call the same code. `packages/types` keeps
only the shared shapes, so the scoring pad does not carry the logic.

Ranking candidates by rating and workload stays inside the engine. That is a different job, and it
has one caller. Rest is not ranking: it is a Discouraged rule of the checker (ADR-019).

The checker returns one of three levels, with every reason that applies.

**Impossible** — no switch and no override:

- refereeing one's own Match;
- refereeing while fighting at an overlapping time;
- refereeing another Pool or Match at an overlapping time, in any hall;
- refereeing while teaching a Workshop at an overlapping time;
- refereeing outside one's declared availability;
- refereeing a whole Pool that has two bouts at the same time on two pistes (2026-12-27). A bout
  dragged by hand does that; Generate then lays the rest of its Pool around it. Its bouts take a
  crew each, or the bout goes back. Known limit: when a name enters a bout of such a Pool and its
  crew has to go, nobody can take the place, and the organisers read that nobody is free.

A Pool, Match or Workshop session with no time cannot overlap anything until it gets a time.

**Discouraged** — each rule has one on/off switch per Event. When a rule is on, the organiser can go
ahead after confirming:

- refereeing one's own Pool at a different time;
- holding two roles in one Pool;
- refereeing while attending a Workshop at an overlapping time.

- refereeing anywhere while a Pool one fights in is running, outside one's own bouts — the
  whole-Pool span (operator, 2026-09-18, ruling 5; its own switch, ruling 21). A fighter is busy
  for their Pool's hull everywhere, refereeing included. Their own bouts overlapping stay
  Impossible. The same switch covers a Swiss phase (its whole hull) and a bracket from its first
  bout until one is out — a lost completed bout with nothing left to fight in it (operator,
  2026-11-23). A bracket is a span, never a group: out of it, one referees its later rounds as
  anybody does.
- refereeing without rest: another duty of that day within `referee_rest_min_slots` day slots
  (ADR-019; its switch is `enforce_referee_no_back_to_back`);
- refereeing past the day's bout cap, `max_bouts_per_day` (ADR-019; 0 = no cap).

**Fine** — no rule applies.

The level is the worst reason's, and every reason that applies is returned. **Reason codes have
one list**, in the checker (`REFEREE_REASON_CODES`), and every screen's words come from it by
code. A Swiss phase is a group like a Pool for the two Pool rules (it was the Swiss round until
2026-11-23). A bout of one's own group — Pool or Swiss phase — on another piste at the same time
is still two places at once (Impossible).

"Not enough referees at this time" is not a verdict on a person. It stays a warning about the whole
slate, with its own switch, and it never blocks.

### The contract at the doors

- **The picker and the Assign button give the same answer**, because they make the same call.
- **Every door that creates an assignment asks the checker.** That covers manual assign,
  auto-assign, the per-Match crew, the per-Pool crew, AI assistant apply and the MCP connector's
  apply (`apply_referee_assignment`, Claude; ARCHITECTURE §28.5c). The MCP door writes through the
  per-Match crew's own write, so the checker judges it there too.
  - An Impossible assignment is refused.
  - A Discouraged assignment returns 409 with the reasons, unless the request confirms. This follows
    `apps/api/src/modules/swiss/swiss-override.service.ts`.
  - The overridden reasons are stored on the assignment, in `conflicts_jsonb`. They are stored
    as a code and the data name it was against (a Pool name, a round code, a Workshop title),
    never an id and never a sentence. A reason stored there shows grey, "confirmed", and is no
    longer a warning; a new reason shows amber again (ruling 135). The column is not public
    (migration 0205): "attends a Workshop" names a private enrolment.
  - At the app's doors, no audit row records the overridden reasons. The MCP door writes one
    audit row per write. Its payload carries the codes of the reasons the person confirmed
    (`confirmedReasons`).
  - An Impossible refusal and a Discouraged one both answer 409, with `level` and the reasons
    in the body (ruling 22). A missing skill is not a scheduling rule and stays a 400.
  - Every door judges, then writes, and holds no lock between the two. So two writes at once, at
    two doors or twice at one door, can each pass the checker before the other lands: one
    referee on two Matches that overlap. The MCP door runs its own applies one at a time per
    Event, inside the API process (ARCHITECTURE §28.5c, "Two applies of one Event at once"). The
    app's doors do not. Named, not fixed: the full fix is the judge inside the write's
    transaction, under a Postgres advisory lock on the Event.
- **Locked** = any confirmed Pool or bout assignment in the Event; every door that writes an assignment
  answers 409 while it is locked (ADR-019). The worker's replacement of a referee who now fights is
  the one write that goes through a lock (2026-12-13, below). The lock itself refuses while a duty is
  Impossible, unless the organiser sends anyway over exactly the duties it listed (ruling 138). Deleting a bout or a Pool is not a referee
  door: its crew goes with it, locked or not (ruling 137).
- **Auto-assign never picks a Discouraged candidate.** An empty slot lists every reason, in the
  picker's words. It asks the checker for every candidate, with its own proposals counted as
  duties, over the commitments the run keeps (never the auto rows it replaces); Apply re-judges
  every proposal before it deletes anything, and a refused one is an engine bug and a 5xx (W1.3).
  It never proposes someone for a Pool or Swiss phase they fight in, even with the own-Pool rule
  switched off: the switch lets the organiser do that by hand (operator, 2026-09-26, ruling 140).
- **The schedule board's instant check calls the same checker.** The second detector retires, and
  `apps/api/src/modules/phases/conflict-check.controller.ts` answers from the checker.
- **Changes that are not assignments are allowed.** Moving a Match or Pool, programme generate,
  editing availability and editing a Workshop all go through. One of them also acts: a name that
  enters a Match takes a referee who now has to fight off the duty (2026-12-13, below).
  - A rule they break shows on the board as Impossible (red) or Discouraged (amber).
  - Confirming the referee board while anything is Impossible asks "send anyway?".

### What goes

- the switches for the Impossible rules, and the `enforce_fighter_referee_no_overlap` column;
- per-Tournament referee switches. Referee switches are per Event, and pool-generation settings are
  not touched.
- direct PostgREST writes to `referee_assignments`;
- `matches.referee_id`;
- the silent drop of a fighter from their own crew inside `persistAssignments`. The checker's
  refusal replaces it.

Scorekeeper logins are not linked to a person, so the checker cannot see a scorekeeper who also
referees. That is a known gap with its own ticket, and it is not part of this decision.

## Consequences

- **Easy:** a new rule is written once. Minute-based rest, workload caps and availability time
  windows each choose a level and land in one place instead of five.
- **Easy:** the organiser sees the same answer on every screen, and the board says why.
- **Hard:** Impossible has no escape hatch. On a short evening with no free referee, the organiser
  must change the availability or the schedule. They cannot click through. This was chosen on
  purpose for availability.
- **Hard:** a schedule move can leave the board in an impossible state. It stays visible, and
  Confirm asks before sending, but nothing prevents it.
- **Hard:** overlap is measured on the Pool windows the board derives today, which are estimates.
  An estimate that runs long can mark a workable assignment Impossible. Who owns a bout's time window
  is a separate decision, recorded in [ADR-017](ADR-017-match-owns-its-time-window.md).
- **Committed to:** no door writes a referee assignment without the checker, and no Impossible rule
  has a switch. Hard rule 8 in `CLAUDE.md` says so.
- **Committed to:** until the build lands, the code still has the old switches and doors. This ADR
  records the target, not the current state.

## Alternatives considered

- **Share the detectors only, and leave the policy at each site.** Rejected: the detectors were
  already shared, and the policy is what drifted.
- **Two levels, everything overridable.** Rejected: hard rule 8 would then be enforced nowhere.
- **Two levels, blocked or warning, with no override.** Rejected for the soft rules: a small club
  referees its poolmates every weekend.
- **Keep an overlap in another hall as a softer case.** Rejected: two halls at the same time is still
  two places at once.
- **The picker as advice, the Assign button as enforcement.** Rejected: that is today's cross-venue
  bug in general form.
- **The checker resolves Event and Tournament settings itself.** Rejected: it would become
  server-only, and the schedule board would keep its own copy.
- **One owner for eligibility and ranking.** Rejected: ranking has one caller, so exporting it would
  build an abstraction for a single caller.
- **Auto-assign picks a Discouraged candidate as a last resort.** Rejected: it would overrule a
  switch the organiser turned on.
- **Refuse schedule moves that break a rule.** Rejected: moving a whole day would bounce on one
  referee, and every scheduling path would have to call the referee checker.
- **Keep the checker in `packages/types`.** Rejected: that package ships whole to every app,
  including the scoring pad, and it would grow with every new rule.
- **Call the levels "Blocked" and "Warning".** Rejected: the picker's "blocked" list already means
  greyed out, and "warning" already names the slate notice and the engine's scoring notes. "Locked"
  is also taken: it is the board's freeze button.

## 2026-11-13 — the rule's reach for Teams

Team Tournaments put a Team on each side of a Match (ADR-022). The rule reaches them like this.

**Rule 8 protects named Fighters only.** A Fighter in a slot with no name is unknown to MyClash, so
it cannot stop them being booked as referee while they fight. The operator accepts this limit. The
Teams screen marks every slot the rule cannot protect, and the referee board shows a notice on any
Match of a team with unnamed Fighters. The limit is written into ADR-016 and into rule 8 of
`CLAUDE.md`.

Every named member of both teams is fighting for the whole team Match. The reach is the same as for
an individual Fighter today: the checker knows a person by their Global Person, so a member whose
Person is not linked to one is as invisible as an unnamed slot. Both cases get the mark and the
notice above.

**Built in slice 1c-2a.** A Reserve fights the whole team Match, like a Slot holder, so rule 8
treats them the same (ruling 1106; no setting). The referee board sees a member through their
Global Person, in Pools and in the bracket. A bracket bout carries the same notice as a Pool bout
when its team has an empty Slot or a member with no Global Person. One owner shows the notice on
every screen that assigns referees. The MCP referee tools (preview and apply) say it too, from the
board's same flag (ruling 1126, 2026-11-28). The notice blocks nothing there either.

**An instructor of a Workshop with no Global Person** is as invisible (2026-12-28). The referee board
names those who teach at a known time (`uncheckedInstructors`), and every screen that picks a referee
shows the names in the same kind of notice: the Referees page, the three referee tabs, the bouts of the
Pools page, the window of a bracket bout, and "Change a referee" on Live. The crew editor of a bracket bout shows the
notice for a Fighter with no Global Person too, not only for a team.

## 2026-11-29 — a Fighter's blocks are the person page's (ruling 1139)

The span of a block a Fighter is busy for (a Pool, a Swiss phase, a bracket) now comes from the
one owner the person page and the schedule board use (`@myclash/schedule-core`, `busy-blocks.ts`).
The checker keeps its own block ids. Three verdicts change:

- **(b) A Pool runs to the end of its programme bar.** A Pool's span ends no earlier than the end
  of a Pool-phase bar it overlaps. Under a bar that covers the whole day, every Fighter of that Pool
  is busy for the bar's length: refereeing anywhere else that day is Discouraged ("a Pool one fights
  in is running"), and auto-assign proposes none of them. The organiser can still confirm one by
  hand, or switch the rule off. A Pool crew's duty keeps the hull of its bouts.
- **(c) A draw keeps a Fighter in the bracket.** A completed bracket bout with no winner, and no
  double-loss end, does not put its Fighters out. Before, it read as a loss for both.
- **(d) A voided bout is no bout.** It leaves the span of a Pool, a Swiss phase and a bracket. A
  Fighter whose every bout of a Swiss phase or a bracket is voided is not in that block. A Fighter
  who holds a seat in a Pool and at least one bout there, every one of them voided, is still in the
  Pool with no span: refereeing her own Pool still asks to confirm, and the Pool running no longer
  holds her elsewhere, as her own page shows no span. A seat with no bout drawn yet keeps the whole
  Pool's span, as before. A voided bout is still a fight of its own, at its own time.

These change only the whole-block rule, which is Discouraged. The Impossible rules keep their
reach: a Fighter's own bout, at its own time, is still two places at once. The board reads the bars
once per read; a failed read is an error, never "no bar".

## 2026-12-13 — a name that enters a Match replaces its referee

Marie prepares Sunday's bracket on Friday and puts Paul on semi-final 1 as its referee. Paul wins his
quarter-final, so he fights in semi-final 1. Until now he stayed its referee until somebody saw the
red line. The operator decided (decisions 36, 37, 39, 42 and 43) that MyClash acts.

**What happens.** When a name enters a Match, that person loses each duty she now has to fight through:
the duty on that Match, the crew of the whole Pool it is in, and a duty anywhere in the Event at that
time, another Tournament's included. The best free referee takes the place, in the same role. The
Event's admins and owners are told. The plan may be locked or not.

- Every way in counts: a result, a corrected result, a forfeit, a bye, a bracket filled or placed by
  hand, a Swiss pairing, a reserve, a seat moved in a Pool, a Match made by hand, a member who joins a
  team. The database notes each new name (migration 0311), so no door has to remember.
- The worker does it, seconds later. No scoring pad waits for it.

**What stays as it was.**

- **Only a fight removes a referee.** Rest, availability, a Workshop, two roles, the daily cap and two
  duties at once still only show, red or amber.
- **Only a Fine person is put in.** When nobody is, the place stays empty and the message says so.
- **A duty that has started is left alone**: a half fought Pool keeps its referee, and the organisers
  are told to look.
- **A crew the organiser confirmed over "own Pool" for that Pool stays.** The own-Pool switch is not
  read: it lets an organiser choose, not a draw.
- **A crew of a Pool she was already in stays** (the operator's ruling of 2026-12-15, "leave Maya
  there"). With the own-Pool rule off, Marie puts Maya by hand on Pool 1, where Maya fights; later a
  seat added to Pool 1 writes all its Matches again, and Maya's name enters each of them. The note says
  she was already in that Pool (migration 0317), so she keeps the Pool. A name new to the Pool (a seat
  added, a draw into prepared Pools) still takes it away, and a duty on her own Match always does.
- **Nobody comes back by herself**: a corrected result puts the first referee back nowhere.

**What it does not see.**

- A Match that gets its first time after its names, or whose time changes: the clash shows in red and
  nobody is replaced. The organiser is building the programme at that moment.
- A Fighter linked to her Global Person after her name entered the Match: seen at the next new name.
- An organiser who locked over a clash ("send anyway", ruling 138) loses that referee when a seat edit
  writes the Pool's Matches again: every name of the Pool enters again.
- The race of the doors, above, stays open for this writer too: a door that writes a duty between the
  check of the swap and its commit. Two replacements at once are ordered by a lock in the database
  (migration 0312).

## 2026-12-21 — one crew, what has started, and Claude's drafts (rulings 1064 to 1072)

Slice S8 let an organiser set the referees from Claude. Its recon found that a Pool's crew was stored in two
ways that the screens read differently, so one referee could be booked, told and paid beside the one who
replaced him. The operator decided:

- **1064. A Pool's crew is one crew everywhere**, read role by role: the bout's referee, else the Pool's, else
  the piste's. Every door that gives a role on a whole Pool has one owner.
- **1065. Auto-assign leaves alone what has started.** Its referees are at work.
- **1066. Somebody who has refereed stays on the referee list**, with the duties they did: they are paid for
  them. They can be taken off the bouts to come.
- **1068. A bout that has started or ended keeps the referee it had** when he is replaced or taken off in the
  middle of a Pool. One bout can still be corrected on its own.
- **1069. The numbers about referees** (pay, statistics, career, "refereeing now", the counts of the list)
  come from one reading of the duties.
- **1070. The Swiss page lists the bouts of each round** with the referee of each role, so that a fought bout
  can be corrected there. **1071**, about the options of the Swiss page, is no referee rule.
- **1072. "Assign" on a place somebody holds on some of its bouts asks which bouts:** the empty ones, or the
  whole.

**Which duties the checker judges.** A duty is judged on the bouts its rows hold. A referee who comes in after
the first bout of a Swiss round is judged on hers, not on the whole round. A duty left on a voided bout is no
duty.

**A new door: Claude's drafts** (ARCHITECTURE §28.5k). An Impossible place is refused at the tool in the
checker's words, at Apply, and in the write. A Discouraged one is in the draft's words, and the yes confirms
exactly those reasons. The audit row is the draft's.

**A duty needs a place.** A role that no place of the Pool takes under the Staffing settings is refused at
every door that gives a role on a whole Pool: no card would show such a duty, and it would book its referee.
The doors that write one bout refuse it too (the review of slice S8, `setBoutRole`, through the bout judging that
Claude's preview of a swap asks first): the Pools and bracket pages, the assistant's `assign_referee` on a
Match, and Claude's swap, which says why in words. Taking somebody off such a role passes. The worker that
replaces a referee whose name entered a bout leaves such a place empty rather than give it to somebody new
(`takerOf` in `next-clash.ts`, review m4), stores that cause (`no_place`, migration 0341), and tells the
organisers "The place was taken out in Staffing: nobody replaces them", not that nobody is free (ruling 1075).
