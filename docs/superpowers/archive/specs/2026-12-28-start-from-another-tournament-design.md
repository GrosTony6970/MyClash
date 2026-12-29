# Start a new Tournament from another one (UX U30): short spec

Status: ruled on 2026-12-28 (ruling 1886), built the same day. `apps/api/src/modules/events/start-from.ts`
owns the copy, and `tournaments/new/_wizard/StartFrom.tsx` the list.

## The story

Marie runs Longsword, Sabre and Rapier with the same format, the same bout rules and the same card
rules. Today she enters them three times. One field differs by mistake, and nobody sees it before
Saturday.

```
TODAY                                   WITH THIS
Longsword  step 1 > 2 > 3               Longsword  step 1 > 2 > 3
Sabre      step 1 > 2 > 3               Sabre      "Start from: Longsword" > name, weapon > done
Rapier     step 1 > 2 > 3               Rapier     "Start from: Longsword" > name, weapon > done
```

## What the organiser sees

1. On **New Tournament**, step 1, a list: **Start from** "Nothing" (the default), then the Tournaments
   of this Event, then those of the club's other Events, the newest first.
2. She picks Longsword. The form fills in what is copied. The name, the link name and the weapon stay
   empty: they are what makes the new Tournament another one.
3. Steps 2 and 3 open already filled. She may stop at any step, as today ("Resume setup").
4. Step 1 says in one line what came and what did not: "The format, the bout rules, the card rules and the
   staffing came from Longsword. No Fighter, no Pool and no bout did."

## What is copied

| Copied                                                     | Never copied                                        |
| ---------------------------------------------------------- | --------------------------------------------------- |
| Kind (Fighters or teams), team size, blind line-up         | Name, link name, weapon, colour, logo               |
| Caps: Fighters and waitlist                                | Registrations, teams, waitlist                      |
| Format: rounds, levels, bracket type and size              | Pools, Swiss rounds, bracket, bouts, exchanges      |
| Ruleset, its version and its values                        | Results, rankings, forfeits, cards, reviews         |
| Bout rules, scoring pad buttons, side colours, locks       | League links, instructors, referees named on duties |
| Card rules and the changes of the forfeit rules            | Status: the new one is a draft                      |
| Staffing: the referee places of each phase                 | Times, pistes and programme bars                    |
| Team rules and the weapon of each seat (a team Tournament) |                                                     |

The gear rules (armoury) are copied only when the weapon is the same: a sabre has no longsword's list.

## Rules

- **One server route does the copy**: `POST /events/:id/tournaments` takes `startFrom: <tournament id>`.
  The browser never sends the copied settings back, so a field it does not know is not lost.
- The server reads the source with the caller's own rights: a member of the club that owns it.
- A copied ruleset keeps its **version**. The page already says when a newer one exists.
- The copy is made once. A later change of Longsword does not reach Sabre.
- A new setting of a Tournament must say whether it is copied: one list in the code, and a test that fails
  for a column in neither column of the table above. Without it the copy goes stale in silence.

## Tests that prove it

1. Each copied setting is equal on the new Tournament; each "never" is empty.
2. A source of another club is refused.
3. A column of `tournaments` that the list does not name fails the test.
4. The wizard opens steps 2 and 3 filled, and says what came.

## The operator's answers

1. The list holds this Event's Tournaments, then those of the club's other Events.
2. The caps are copied.
3. The three steps open filled; the Tournament is made by the first step's Next, as before.

## As built

- The kind may be changed over the source, through the checks of a save of the source.
- Card rules the source does not name stay unnamed: the new Tournament then follows its own Event's, and
  the first step says so.
- Referee places from another Event are written as the source has them, its Event's default included
  (`start-from-staffing.ts`). A custom role of that Event becomes this Event's role of the same name.
- The venue of each phase is not copied (it belongs with the times and the pistes). Step 2 asks for it.
- The ruleset of the source is not asked for again, even when the club no longer offers that version.
- The API route is `GET /events/:id/tournament-sources`, for the club's admins.
