# Referees and timetable for bouts without names (S2, part 1)

Status: built (2026-12-14). `docs/ARCHITECTURE.md` §11quater.2 ("A name that enters a bout replaces
its referee") and §24.3 say what the code does now; ADR-016 and ADR-019 hold the rule. Parts 2 and 3
are in `../../specs/2026-12-13-pool-rounds-design.md`, not built.

## In plain words

On Friday, Marie prepares Sunday's bracket. Nobody knows yet who will fight in it. MyClash already lets
her give each bout a piste, a time and referees. Two things are wrong today.

**The referees are not checked when the names arrive.** Marie puts Paul on semi-final 1. Paul wins his
quarter-final, so he must fight in semi-final 1. He stays its referee until somebody notices the red
line on a screen. After this part, MyClash takes him off within seconds, puts in the best free referee, and
tells Marie, Paul and the new referee.

**The timetable is too long.** To MyClash, every "to be decided" Fighter is the same person, so two bouts
without names never run at the same time. "Generate programme" lays the quarter-finals one after
another, with empty pistes beside them. After this part they run side by side, and a semi-final still
waits for its two quarter-finals.

This is useful with the formats of today. The pool rounds (part 2) then use it as it is.

## What the operator decided (2026-12-13)

| #   | Decision                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 36  | The bracket can be prepared before the Pools are fought: its size, pistes, times and referees.                                                 |
| 37  | When a name arrives and that person is also the referee, she is taken off, the best free referee takes the place, and the organisers are told. |
| 39  | The same goes for a duty in another Tournament of the Event at the time she fights.                                                            |
| 42  | Every way a name can enter a bout is covered from the start, Swiss pairings and team rosters included.                                         |
| 43  | The referee who is taken off gets a message, if she had been told of the duty (the referee plan was locked).                                   |
| 44  | Order: this part first, then the pool rounds, then the levels.                                                                                 |

## Calls made here, not asked

Say so if one is wrong.

1. **Only a fight removes a referee.** She goes when she fights in the bout, in the Pool whose crew she
   is on, or anywhere at that time. A duty with another problem (no rest, outside her hours, a
   Workshop) stays and shows as today: the organiser may have chosen it on purpose.
2. **This does not read the "own Pool" switch.** The switch lets an organiser put somebody on her own
   Pool by hand. It does not let a draw do it alone. A person the organiser already confirmed over "own
   Pool" for that Pool stays.
3. **Only a fully free person is put in.** If the only people left break a soft rule, the place stays
   empty and the message says so.
4. **A locked plan does not stop it.** The new duty is then locked too, and the new referee is told.
   With an unlocked plan, nobody has been told any duty yet, so only the organisers get a message.
5. **Nobody comes back by herself.** If a corrected result takes Paul out of semi-final 1, the new
   referee keeps the place.
6. **A duty that has started is left alone,** and the organisers are told to look. Maya referees Sabre Pool
   2, which is half fought, when she is drawn into Pool 5: changing her there would also change who
   refereed the bouts already fought.

7. **A person who referees in a role is replaced in that role.** The message and the board then speak of the
   same place.

**Decided on the same day, after the plan's review:** a bout that gets its first time after its names only
shows the clash in red, as any change of time does. Marie is building the programme at that moment, and
may prefer to move the Pool.

## How it works

**The database notes each new name.** A trigger on the bouts writes a note when a side gets a Fighter or a
team it did not have, and one on the team rosters when a member joins. So every way in is covered, those
of today and those to come, and no screen or service has to remember a call:

- the bracket filled by hand, again ("Re-seed") or by the last Pool bout; a Fighter who advances by a
  result, a corrected result, a forfeit or a bye; a Fighter or team placed by hand;
- a reserve who replaces a no-show; a seat added or moved in a Pool; a bout made by hand; Pools generated;
- a Swiss round paired, or a pairing changed by hand; a team's members changed.

A colour swap brings no new name and writes no note. Nor does a bout that is not waiting to be fought.

**The worker reads the notes** every five seconds, Event by Event, as it runs the auto-lock scan today. A
note waits ten seconds first, because a Swiss round gets its times just after its names. A note that is no
longer true is dropped: Paul won, then the result was corrected, so he is not in semi-final 1. For each
person still there it finds the duties that clash with the bouts her name just entered: a duty on one of those
bouts, a crew of the whole Pool one of them is in, or any duty in the Event at the same time. A clash
with another of her bouts is not its business: the organiser may already have accepted it.

**Choosing the replacement** uses today's automatic assignment (`assignReferees`) for the one empty
place: the role's skill, then the Event's own criteria. Every other duty of the Event counts, the
automatic ones included, so nobody is booked twice. The new duty counts as an automatic one, so a later
"Auto-assign" may change it.

**The pad never waits** (hard rule 3). Its save writes the note in the same statement and nothing more. If
the check fails, the note stays and is tried again. Each try waits longer, up to ten minutes.
After the fifth the fault is reported, the organisers are told to look, and the clash shows in red on the referee screens as it does now.

**Two bouts that end together** cannot take the same free referee: one worker handles one duty at a time
and reads the Event again before each. The swap is one database function. It refuses when the duty is
gone, or when the new person got another duty since she was judged; the worker then judges again. It also stores
what it did, so a worker that stops before the messages sends them when it starts again.

**An Event restored from an archive** keeps its referees as they were: the notes its bouts wrote are
removed before its referees come in.

**Messages.** Organisers: who was taken off, why, who took the place or that it is empty; one message
for all the changes of one check, so a draw that moves three referees sends one. New referee: the message of a new duty that the
lock sends today. Referee taken off: a new message, only on a locked plan.

**Timetable.** A double elimination uses all its pistes in "Generate programme" too; today it is laid on
one. Each side without a name gets its own key, so it blocks nobody else. A rule replaces what
the shared key did by accident: a bout starts after the bouts that feed it, on whatever piste. Bouts
with names are placed exactly as today.

**"Your bout starts soon."** The reminder is set when a bout is placed, for the Fighters it has at that
moment. A bout placed on Friday has none, so its Fighters get no reminder. The worker sets it
again when names arrive.

## Documents that change

ADR-016 says that a change which is not an assignment removes nobody. ADR-019 says that no referee
changes while the plan is locked. Both get an amendment with decision 37, in the same push as the code,
and so does the header of `referee-lock.ts`. Hard rule 8 keeps its words: this makes it true in one more
case.

## Not in this part

- More than one pool round (part 2).
- Moving a bout or a Pool, editing hours or a Workshop: they still show the clash and remove nobody, as
  ADR-016 says.
- A replacement when a bout gets or changes its time (see above).
- A Fighter linked to her profile after her name entered the bout: the clash shows in red.
- A replacement for a Fighter with no linked Global Person: MyClash cannot see that she is also a
  referee. The screens already say so.

## Done when

Each line is a test.

1. For each way in of the list above: a referee who now fights there, or fights at that time in another
   Tournament, is off the duty, and a free one is on it.
2. Nobody fully free: the place is empty, and the organisers are told.
3. A duty with only a soft or an availability problem is not touched, nor one that has started, nor an own
   Pool the organiser confirmed. The organisers are told of the started one.
4. Two bouts that end at the same time never give one referee two duties at once (real database).
5. With no worker running, a bout is saved and its winner advances. The note waits, and the worker
   handles it when it starts. The four offline tests pass.
6. Locked plan: the new duty is locked, the new referee and the one taken off each get one message.
   Unlocked plan: only the organisers do.
7. Eight bouts without names on four pistes start four at a time. No semi-final starts before both of its
   quarter-finals end. Bouts that all have their names get the same timetable as before.
8. A result corrected before the worker looked takes nobody off.
9. A Fighter named after her bout was placed gets the reminder.
10. On a real database: a new side, a new member and an inserted bout each write one note; a colour swap, a
    completed bout and a cleared side write none.
