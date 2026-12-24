# "You are next": a bout's alert follows its piste — design

Date: 2026-12-23. Status: approved by the operator on 2026-12-23, **built on 2026-12-24**. Rulings 1701 to
1709 (`docs/notes/quick-wins-2026-10-08.md`). `docs/ARCHITECTURE.md` §11ter says what the code does now; the
closing notes at the end say where it differs from this text.

## In plain words

Today a fighter's phone rings ten minutes before the time the plan gives her bout. The plan is the
only thing the alert reads. When a piste runs late, the phone rings for a bout that is 40 minutes
away. When a piste runs early, it rings after she was called. When her bout is already over, it
still rings.

After this work the alert also reads the piste:

- **On a piste that is on time, nothing changes.** One ring, at the same minute, with the same words.
- **On a late piste, the ring at the planned minute says so**: "Piste 2 is running late: 3 bouts
  before yours. We will tell you when you are next."
- **When the bout before hers starts, she reads "You are next on Piste 2".** This comes early when
  the piste is early, and late when it is late.
- **A ring about a bout that is in play or over is not sent.**

The same holds for the people who follow her, and for a referee whose duty has not started yet.

No time is guessed. The plan on the organiser's board is not changed.

## Context — how it works today

- Each bout with a planned time has one queued alert per reader, due at the planned start minus the
  reader's lead time (10 minutes unless they changed it):
  `NotificationSchedulerService.scheduleMatchStartingMany`
  (`apps/api/src/workers/notification-scheduler.worker.ts`). A follower's alert is built by
  `FollowNotificationSchedulerService` (`follow-notification-scheduler.worker.ts`), a referee's by
  `setOwnDutyAlert` and `duty-alert-rings.ts`. All of them are jobs of one queue and one worker.
- The alert moves only when a write changes the bout's time or piste. One seam owns that:
  `MatchAlertRefresherService` (`apps/api/src/modules/notifications/match-alert-refresher.service.ts`),
  guarded by `match-alert-coverage.test.ts`.
- When an alert's minute comes, the worker reads the database again (`reasonToDrop`): the bout must
  be public (`alert-visibility.ts`) and the alert must still be wanted (`alert-still-wanted.ts`).
  Neither check reads the bout's own status or its piste. The header of `alert-still-wanted.ts` says
  "A wrong TIME is not this check's business".
- Nothing tells the alerts that a bout started or ended. A bout is put in play in
  `apps/api/src/modules/matches/clock.service.ts`: a Start or a Resume (`:641`), a Start on a copy
  (`:518`), and a pad's saved press sent late, after a time with no network, whose status is passed
  in a variable (`:488-494`). A Reopen puts a completed bout back in play as `paused`
  (`reopen-match-columns.ts`). A bout can also end with no Start: a forfeit, or a result typed by
  hand (`matches.service.ts:317-355`). Those ends all pass one seam, `onMatchCompleted`.
- The planned alert of a bout or of a duty has no email today: its job carries no address
  (`toJobData`), so `sendEmailFallback` sends nothing. A reader with no phone alert set up is told
  nothing.
- The order of a piste has one owner: `compareLiceMatchOrder`
  (`apps/api/src/modules/staff/lice-matches.ts`): planned start, then the bout number, then the id.
- A sent bout alert leaves no trace: its job is removed when it completes. A sent duty alert is kept
  one day (`DUTY_ALERT_KEPT`), as the memory of what rang.
- A notice is worded in French and in English, side by side, by one module
  (`apps/api/src/modules/notifications/notice-texts/notice-texts.ts`), from the `notices` keys of
  `@myclash/i18n`.

## What the operator decided (2026-12-23; F to H on 2026-12-24, at the review of the plan)

| #   | Story                                                                                                                                                                                    | Decision                                                                                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Piste 2 runs 40 minutes late and nobody moved the plan. Alice's bout is planned at 11:00; her phone rings at 10:50; she fights at 11:40.                                                 | **The piste's order decides, not an estimated time.** "You are next on Piste 2" goes out when the bout before hers starts.                                  |
| B   | The piste is late, and the pad of Piste 2 has no network for 20 minutes: the server sees no bout start.                                                                                  | **At her planned minute she gets a ring with a late message**, never silence. Two rings for a bout on a late piste are accepted.                            |
| C   | Paul referees Pool 4 on Piste 2, after Pool 3. Pool 3 runs late.                                                                                                                         | **A referee's "your duty starts soon" follows the piste too.**                                                                                              |
| D   | An estimate of each bout's start, shown on the pages ("planned 11:00, expected about 11:40").                                                                                            | **Not built.** No guessed time, on a page or in an alert.                                                                                                   |
| E   | The last bout before lunch on Piste 2 starts at 11:56. The next one is Alice's, planned at 14:00.                                                                                        | **A planned break holds "You are next" back.** More than 30 minutes between the planned starts of two neighbours is a break; her 13:50 ring comes as today. |
| F   | Alice's 14:00 bout is the first after lunch, and the morning overran. At 13:50 she reads "Piste 2 is running late … We will tell you when you are next". E would hold that message back. | **The promise is kept**: who was told "late" gets "You are next", after a break too.                                                                        |
| G   | At 10:05 Alice reads "You are next". Then her bout goes to 15:00, or to Piste 4.                                                                                                         | **She starts again**: another piste, or more than 30 minutes later than what she was told, and her planned ring and "You are next" come again.              |
| H   | Bout 3 cannot be fought. The table fights 4, 5 and 6, and nobody moves bout 3 on the plan.                                                                                               | **It stops counting once two later bouts have started.**                                                                                                    |
| I   | Paul keeps the table on Piste 2 for eight bracket bouts in a row, each one a duty. Up to 16 rings while he sits at that table.                                                           | **Neither ring while he works on that piste.** His followers hear of each duty. (2026-12-24, at the review of slice 4.)                                     |

A to I are rulings 1701 to 1709 of `docs/notes/quick-wins-2026-10-08.md`.

## Goals

- A fighter is told she is next when the bout before hers starts, whatever the plan says.
- A ring at the planned minute never calls a fighter to a piste that is not ready for her: it says
  the piste is late.
- No ring about a bout that is in play or over.
- The same for a follower of a fighter, for a referee whose duty has not started, and for a
  follower of that referee.

## Non-goals

- An expected time (decision D).
- Any change to the plan, to the organiser's board or to its "Running late" dialog.
- Any change to the pad or to the public pages.
- A duty that is under way: its rules stand as they are (rulings 221, 1073, 1074, K2 in
  `duty-alert-rings.ts`).
- A piste's own duty (a duty row with neither Pool nor bout) and a Workshop alert: unchanged.

## Anti-goals (a failure even if it works)

- A reader who gets no ring where today she gets one. The only rings removed are those about a bout
  in play or over, and a planned ring that comes after "You are next" for the same bout.
- A Start on the pad that is slower, or that fails, because of this work.
- A message that names a wrong piste or a wrong count because it was worded when it was queued.
- A second copy of the piste's order.

## Approaches

1. **Decide when the alert fires, and send one message from the bout's start** (chosen). The planned
   alert already reads the database when its minute comes; it gains a read of its piste. The new
   message is sent from the place where a bout becomes in play. Exact, and driven by what happens.
2. A job that scans every piste each minute. Up to a minute late, reads every piste all day, and a
   developer's `pnpm dev` runs no job. It has one advantage, that it needs no seam at the Start; the
   guard test of slice 2 covers that risk instead.
3. Moving each queued alert as its piste advances. It needs a guess of how long a bout lasts, which
   decision D rules out.

## Design

### Words used below

- **The piste's queue of a bout**: the bouts on the same piste, planned on the same day of the
  Event (the Event's own time zone, `@myclash/time`), in a Tournament whose alerts ring
  (`tournamentRings`, `alert-visibility.ts`), not voided, in the order of `compareLiceMatchOrder`.
  A bout that waits in a completed Tournament is left out: nobody will fight it.
  The day and the Tournament filters are there so that a bout left unplayed yesterday, or a draft's
  bout, never makes a piste read as late.
- **Waits**: the bout's status is `scheduled`. **In play**: `running` or `paused`. **Over**: any
  other status. The builder reads the status list from the code that owns it (`isLiveStatus`,
  `hasBeenFought`), not from this file.
- **Overtaken** (decision H): two bouts later in the queue have a `started_at`. An overtaken bout is
  not before hers, not in play and not first in line. Only the clock writes `started_at`: a forfeit
  overtakes nobody.
- **Before hers**: earlier in the queue, not over and not overtaken.
- **Late**: two or more bouts before hers have a planned start that has passed by at least 3 minutes
  (with 5-minute bouts and a 10-minute lead, the ring falls on the exact start of another bout). One of them may be
  in play; two means one is overdue. Counting only bouts whose planned start has passed keeps a
  reader with a 30-minute lead on an on-time piste on today's ring.
- **First in line**: no bout that waits is before hers.
- **The piste has begun its day**: a bout before the one that waits has a `started_at`, or the first
  planned start of the queue has come. Not "a bout is over": a Fighter marked absent at 08:00 forfeits
  her bouts at once, and the 09:00 Fighters would have been called at 08:00.
- **After a break** (decision E): the bout just before hers in the queue, whatever its status, has a
  planned start more than 30 minutes before hers. The 30 minutes is one named constant.
- **Held**: after a break, or nothing is in play and her planned start is more than 30 minutes away.

These rules are one pure module with its own tests: the queue in, the answer out. One read feeds it.

### 1. The planned alert reads the piste when it fires

For `match_starting` and `follow_match_starting`, when the job's minute comes, after the two
existing checks:

| What the worker finds                                                                            | What it does                                                                         |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| The bout is in play or over                                                                      | Sends nothing. Logged: "in play or over".                                            |
| A "You are next" message for this bout and this reader was already sent, and stands (decision G) | Sends nothing. Logged: "told by the piste".                                          |
| The bout has no piste, or its queue cannot be read as a queue (no planned day)                   | Sends the alert as queued, as today.                                                 |
| The piste is late for this bout                                                                  | Sends the late message in its place, worded now: the piste's name, the count before. |
| Anything else                                                                                    | Sends the alert as queued, as today.                                                 |

- The late message is worded when it is sent, from what the worker just read, the way a moved
  Workshop's notice is (`asSentNow`). It goes the way the planned alert goes today: a push, and no
  email.
- The job remembers what it sent (`soon` or `late`) and is kept one day after it completes, like a
  duty's alert. That memory is what step 2 reads. Today the job is removed at once; the builder
  checks that `scheduleReminder` still replaces a kept job on a retime, and that the "names only"
  door (`NamesOnly`) still rings nobody twice.
- A failed read of the piste fails the job, as the other reads of `reasonToDrop` do. It is retried or
  reported; it is not read as "not late".

### 2. "You are next", when the piste moves on

A new step runs each time a piste moves on:

- after every Start, a pad's saved press too (not a Halt, a Resume or a Reopen: they make nobody next, and a
  bout has a Halt and a Resume at every hit);
- after a bout ends, at the one seam every end passes (`onMatchCompleted`): this covers a forfeit
  and a result typed by hand, on a piste that is run on paper too;
- after a bout's time or piste changes, from the retime seam (`MatchAlertRefresherService`).

It does not read which bout moved. It reads the piste as it stands, so running it once too often
sends nothing twice:

1. Read the queue of that piste for today.
2. If the piste has not begun its day, stop. If no bout waits, stop.
3. Take the first bout that waits: W. If W is held (decision E), only a reader whose planned alert
   went as `late` for this start goes on (decision F): the planned alert tells the others, as today.
4. For each reader of W's planned alert (the accounts of its Fighters, by the same reads as
   `claimedUsersByMatch`; slice 3 adds the followers, slice 4 the referees):
   - skip a Fighter who is in the bout in play on that piste (she is there);
   - skip a reader whose planned alert went as `soon` until 3 minutes after W's planned start (she
     was told the time, and the plan holds);
   - else send "You are next", once per bout and reader (the job's id: the kind, the bout, the
     account; kept one day, as `sendImmediate` does), 15 seconds later: a pad back from offline sends
     its presses one by one. A message that was dropped, that failed, or that no longer stands
     (decision G) does not stop another.
5. When the message's job runs, the worker checks it like any alert (public, still wanted), then
   reads the piste once more: W must still wait and still be first in line. Otherwise it sends
   nothing. Logged: "no longer next".

- "You are next" is a push only. No email: a mail read ten minutes later calls nobody (as ruling 746
  for "Your spar starts").
- It follows the main switch, like the planned alert. No new switch.
- It is worded when it is sent: the piste's name and the bout's code (`roundCodeOrNull`), never the
  stored label.
- The step is best effort and does not hold the pad: it runs after the write, it is not awaited by
  the answer to the pad, and a failure is logged with its reason. A missed "You are next" is
  covered by decision B: the planned ring still comes.
- A guard test goes red when one of the writes that put a bout in play has no call of the step. It
  checks each call site, not each file: the writes sit in one file, one of them passes its status
  in a variable, and a test that looks for the text `status: 'running'` would miss it.
- A void runs the step too (`onMatchVoided`), and so does each bout a Fighter or a team who goes out
  forfeits, on every piste: `onMatchCompleted` runs once per Pool there, not once per bout.

### 3. The followers

A follower of one of W's Fighters gets both messages by the same rules, worded with the Fighter's
name, as `followMatch` words today's. The follow's own switch (`notify_match_start`) decides, read
again when the message fires (`followsAFighter`). A follower is told even when the Fighter she
follows is in the bout in play.

### 4. The referees

Only for a duty that nobody has come to yet (`DutyStart.begun` is false: `underWay`, but for a bout
forfeited from afar, long before its time) on a Pool, a Swiss round or a
bracket bout. Its "bout" for the rules above is the earliest placed bout of the duty that waits, on
that bout's piste. `DutyStart.next` is that bout's time, not the bout: the builder finds the bout
from `waiting` and `boutStarts`.

- At the planned minute of `referee_starting` and `follow_referee_starting`: the same table as
  section 1. The late message names the role and the duty as `refereeStarting` does.
- At a bout's start: when the first bout that waits on the piste is the first bout of a duty that is
  not under way, its referee reads "Your duty is next on Piste 2: …", and so do his followers.
- Only while the duty is locked (ruling 220): the new messages pass the same checks as the duty's
  planned alert (`dutyIsLocked`, `holdsTheLockedDuty`).
- A late message counts as told for that start: the duty's memory (`toldOf`, `stepAfter`) reads it
  as a sent alert, so a second lock does not ring again.
- The header of `duty-alert-rings.ts` says an alert is set "never as a bout ends". It stays true: the
  new message is another notice, sent at a bout's start. The header gains one sentence that says so.

### Races, named

- **A pad that had no network sends several Starts at once.** The step reads the piste as it stands
  and the message is checked again when it fires, so a bout that is already over calls nobody, and
  the ids make each message go once.
- **The planned alert and "You are next" come due in the same minute.** The worker takes one job at
  a time: the second one sees the first in the queue and sends nothing. With two worker processes
  both can ring. That is today's limit for a duty's reminder and its moved message
  (`inPlaceOfTheReminder`); it is named here and not closed.
- **An organiser moves W to another piste while the message waits to be sent.** The check when it
  fires reads the bout's piste again; W is first in line on the new piste or the message is dropped.
  The retime seam sets the planned alert again, as today.

### New notice kinds

Four immediate kinds: the Fighter's, her follower's, the referee's, his follower's. Each is added to
every map that is keyed by kind (the visibility check, the still-wanted check, the preference it
follows), with the checks of its planned twin. No `default:` branch is added anywhere: a kind that a
map forgets must fail the build.

### Texts

French first, then English, both in the `notices` keys, both gated by the i18n tests. `t()` has no
plurals: the late message is only sent with a count of two or more, so its sentence is plural in
both languages. Drafts, for the builder to settle with the keys:

- Late, own: "La piste 2 a du retard : 3 combats avant le vôtre. Nous vous préviendrons quand vous
  serez le prochain. / Piste 2 is running late: 3 bouts before yours. We will tell you when you are
  next."
- Next, own: "Vous êtes le prochain sur la piste 2 : {bout}. / You are next on Piste 2: {bout}."
- Follower and referee: the same sentences with the Fighter's name, or the role and the duty.

## My calls (the operator did not rule on these — check them)

1. "Late" means two or more unfinished bouts before hers whose planned start has passed, not "two or
   more bouts before hers". This protects a long lead time on an on-time piste.
2. "You are next" is not sent to a reader whose normal planned ring already went while the plan
   still holds (now is before her planned start). One ring on an on-time piste, as today.
3. "You are next" is not sent to a Fighter who is fighting on that piste at that moment.
4. Both new messages are a push only, with no email, as the planned alert is today. A reader with no
   phone alert set up is told nothing, as today; this work does not add an email.
5. Followers get the same two messages.
6. A referee is concerned only before his duty starts. A duty under way keeps its rules.
7. Only bouts planned the same day, in Tournaments that are public, count in a piste's queue.
8. No new switch in the alert settings.
9. Team bouts: the new messages reach exactly the accounts today's planned alert reaches. The
   builder reads who that is and says so in the report; this work does not widen it.
10. "You are next" also goes out when the bout before ends with no Start (a forfeit, a result typed
    by hand), so a piste run on paper tells its next Fighters too.
11. A Resume and a Reopen do not run the step. (They did in the first text. They make nobody next, so the
    build left them out: a Resume comes at every hit, and each step reads the database.)

## Slices

One commit each. Each updates `docs/ARCHITECTURE.md` §11ter (the trigger table and the prose) for
what it changes.

1. **The planned alert reads its piste** (the Fighter's own): the pure rules, the read, the drop of
   a bout in play or over, the late message, the kept memory, the texts.
2. **"You are next"** (the Fighter's own): the step at a bout's start, its check when it fires, the
   guard test, the texts.
3. **The followers**: both messages.
4. **The referees and their followers**: both messages; the header of `duty-alert-rings.ts`.
5. **Close**: `myclash.md` ("Push notifications for upcoming matches…"), the ruling rows in the
   register, this file moved to the archive.

## Verification

- The rules module: a table of queues and answers, on time, late by one bout, late with a bout in
  play, early, yesterday's unplayed bout, a draft's bout, a bout with no planned time.
- The worker, for each kind: one test per row of the table in section 1, with the select strings and
  the job's text asserted (the Supabase mocks ignore both).
- The step: several Starts in one burst send one message; a bout already over sends none; a Fighter
  in play is skipped; a reader told `soon` before the planned start is skipped; the first bout after
  a break of more than 30 minutes gets none and keeps its planned ring; a forfeit and a result typed
  by hand tell the next bout.
- Each test that guards a rule is seen red with the rule removed, then restored with `git restore`.
- The guard test is seen red with the step's call removed from `clock.service.ts`.
- By hand, with the worker beside the API (`PORT=4001 node apps/api/dist/main.js --worker`): a piste
  of four bouts on a TEST Event, played late, then played early, with one phone subscribed.
- Between commits `gates-select.sh`; before the push the full `myclash-gates` chain, once.
- The pad is not changed. `clock.service.ts` is: the offline tests of hard rule 3 run before the push
  of slice 2.

## Left to the builder

- Where the rules module and the read live, so that the worker and the clock service both reach
  them with no module cycle (`compareLiceMatchOrder` may need to move to a leaf file; it keeps one
  owner).
- The exact names of the four kinds, of the keys and of the files.
- How the memory of a sent planned alert is stored on the job (`told`, or the worker's answer).

## Closing notes (2026-12-24)

What the build changed, and why. Each point was found by a review that read the code, or by a test.

- **Three rulings came from contradictions in this design.** The break rule (E) silenced the message a late ring
  had just promised (F). "Once per bout" silenced a bout moved to the afternoon (G). One skipped bout blocked
  the piste for the day (H). A fourth came from a bracket crew: up to 16 rings at one's own table (I).
- **"Over" is not "fought".** A Fighter marked absent at 08:00 forfeits all her bouts at once. Read as "the
  piste has begun", that told the 09:00 Fighters "You are next" at 08:00. The piste begins with a Start or
  with its first planned minute; `wasAttended` answers whether somebody came to a bout.
- **An on-time piste read as late.** With 5-minute bouts and a 10-minute lead the alert fires at the exact start
  of another bout: a bout counts as overdue 3 minutes after its time.
- **`onMatchCompleted` is not called once per bout.** A Fighter or a team who goes out ends bouts on several
  pistes and calls it once per Pool: every ended bout is handed to the step.
- **A ring held back must be made up for.** An alert dropped at its minute (the bout was over then, or in play by
  mistake) and whose bout waits again is replaced by "You are next", after a break too.
- **A sent alert that stays in the queue changes every reader of that queue.** The names door, a tap on a follow
  switch and a retime all took "a job is held" for "it still waits".
- **Only a Start runs the step**, not a Resume nor a Reopen (call 11).
- A team bout still alerts nobody of its teams (a non-goal since the team Tournaments); its referees are told.
- **Left open, named in `docs/ARCHITECTURE.md` §11ter**: on a late piste, the two bouts fought after a skipped
  one get no "next"; a shift of the plan by about 20 minutes or more reads as a break before the next bout. Each
  keeps its planned ring.
