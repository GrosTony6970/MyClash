# The multi-weapon team Tournament (the armoury)

Status: built. Written 2026-12-13, approved by the operator the same day; D19-D22 added at the
plan review, 2026-12-17. Slices 1-5 are on `main` (`919221656..0cb68c564`, 2026-12-17); the plan
is deleted. The second pool round for teams (D14) is not built from this design: it gets its own
spec (rulings 1424 and 1426, 2026-12-18). Ruling 1425 changes call 16: a drawn team is named in
the organiser's language. `docs/ARCHITECTURE.md` says what the code does now.

## In plain words

Lyon AMHE runs a team Tournament where nobody knows which weapon they will hold. Teams of 3 fight a
relay: each team starts with a number of hit points, each hit takes points off the other team, the
Fighters change every 30 seconds, and the Match ends after 3 minutes or when a team reaches zero.

Before each Match the Fighters go to the **armoury**, a rack with a few weapons of each type
(4 longswords, 3 sideswords, 2 rapiers…). Each Fighter rolls a 20-sided dice: the highest number
picks first. Then each Fighter rolls for a weapon. If no weapon of that type is left on the rack,
she rolls again. She keeps that weapon for this Match only.

Today MyClash can already play the Match itself. It cannot hold the rack, roll the dice, or show
"Anna fights with a rapier in this bout". After this work:

- The organiser lists the weapons of the rack and how many of each.
- Before a set of bouts, the organiser opens the Armoury page. MyClash rolls for everyone in one
  click, or each Fighter taps the tablet and sees her dice roll, or the organiser types what the real
  dice said.
- The scorekeeper's tablet, the hall TV and the public bout page show each Fighter's weapon for that
  bout.
- The organiser can make teams of 3 from a list of people: by hand, at random, or by strength.
- Later, when the wizard track has built pool rounds, a team Tournament can have a second series of
  Pools.

The bonus cards stay on paper. MyClash gives the organiser the three corrections a card can ask for
at the armoury: roll again for one Fighter, exchange two weapons, set a weapon by hand.

## Why

The operator's club runs this format and wants to run it on MyClash, as the first user of the team
Tournaments track. The format is a spin-off of a team Tournament, so it must reuse that track and add
only the armoury.

## Goals

1. A team Tournament can be set to play the Lyon format with the settings that exist, and a test
   proves it from the first hit to the result.
2. The organiser keeps a stock of weapons per Tournament: names from MyClash's weapon list or her
   own, with a count each.
3. Before a set of Matches, MyClash orders the Fighters by an initiative roll and gives each one a
   weapon by a weapon roll, under the rack's limits. The organiser chooses each time who rolls:
   MyClash for everyone, each Fighter on the tablet, or real dice typed in.
4. A Fighter's weapon for a Match shows where the weapon per seat shows today (the tablet, the hall
   TV) and on the public bout page, for that Match only.
5. The organiser can form teams from ticked Persons: by hand, at random, or by an order she sees.
6. A team Tournament can have a second pool round, once pool rounds exist for individuals.

## Non-goals

- Bonus cards: dealing them, counting them, playing them. Outside MyClash (the operator, 2026-12-13).
- Scoring that depends on the weapon. The weapon is a label: one ruleset scores the Match
  (ruling 1317 holds; the club's rules give every weapon the same target values).
- A staff PIN tablet for the armoury. The Armoury page is in the admin app, on the organiser's login.
  A PIN job can come later.
- The dice on the hall TV or the public pages. They show the weapons once given, not the rolls.
- A Team draw that obeys the Team rules by itself. It makes the teams and marks the faulty ones (D15).
- A stock shared between Tournaments or Events. One stock per Tournament; a "copy from a past
  Tournament" button can come later.
- Fighters signing up alone for a team Tournament. The organiser ticks the people.
- Working with no network at the armoury. The scoring tablet stays fully offline; the Armoury page
  needs the server.

## Anti-goals

- **The armoury never stops a bout.** A bout with no weapon given starts and is scored as today. The
  tablet shows no weapon line, and that is all.
- **A Tournament with no armoury does not change.** Its tablet, TV and public payloads stay the same
  bytes: the new field is absent when no weapon was given, as `seatWeaponsField` does today.
- **No second reader of "this Fighter's weapon".** The tablet and the TV ask one function, which
  answers the Match's weapon, else the seat's label.
- **No stored count of the rack.** What is left on the rack is always worked out from the stock and
  the weapons given in the call. A counter would drift on the first correction.
- **The dice are not code that runs input** (hard rule 5). A stock is names and counts. No formula,
  no face table typed by the organiser.
- **No offline loss.** Nothing here touches the scoring queue, the clock or the kept bout's shape
  beyond one optional field read through a total reader.

## Words

To add to `docs/HIERARCHY.md` in the slice that first uses each one.

| Term             | What it is                                                                                                                        | Example                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **Armoury**      | The stock of weapons of one team Tournament: weapon types, each with a count. A Tournament has it or not.                         | "4 longswords, 3 sideswords"         |
| **Rack**         | What is left of the Armoury during one Armoury call: the stock less the weapons given in that call.                               | "1 rapier left"                      |
| **Armoury call** | One visit to the armoury: a set of Matches whose Fighters roll together, in one queue, from the full rack.                        | "Call 1: bout 1 of Pools A, B and C" |
| **Initiative**   | A Fighter's roll of a 20-sided dice in an Armoury call. The highest picks first.                                                  | "Anna, 17"                           |
| **Weapon roll**  | A Fighter's roll for a weapon type. One face per type of the Armoury. A type with none left on the rack is rolled again.          | "Rapier: none left. Again: sabre."   |
| **Match weapon** | The weapon a Slot number of a team holds for one Match. A label only. It takes the place of the Weapon per number for that Match. | "Lyon A, number 2: rapier"           |
| **Team draw**    | Forming teams of N from Persons the organiser ticked: at random or by rating. Not the Pool draw, which puts teams into Pools.     | "18 people, 6 teams of 3"            |

FR, for the screens: « Armurerie », « Râtelier », « Passage à l'armurerie », « Initiative »,
« Tirage de l'arme », « Arme du combat », « Tirage des équipes ».

"Call" is chosen because "round" is the best-of word, "pool round" is the wizard track's word, and
"draw" already means the Pool draw and a level bout.

## What the operator decided

From the club's rules (2026-12-13) and the two question rounds of the same day. The number in
brackets is the ruling's number in the register (`docs/notes/quick-wins-2026-10-08.md`): rulings
1402 to 1423, in the team track's block 1401-1499 (ruling 1401).

| #          | Decision                                                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 (1402)  | Teams of 3. The Match is a relay: each team starts with X hit points; a hit takes points off the other team; zero loses; turns of 30 seconds; 3 minutes at most; at time, the team with more points left wins.                         |
| D2 (1403)  | Target values are those of the general rules. Afterblow counts in full.                                                                                                                                                                |
| D3 (1404)  | The weapons are given first. Then each team sets its Order (1-2-3), which stays for the Match.                                                                                                                                         |
| D4 (1405)  | Weapons are drawn again before every Match against a new team. A Fighter keeps hers for the whole Match. No exchange between team-mates, but for a bonus card.                                                                         |
| D5 (1406)  | The Armoury takes MyClash's weapon list and lets the organiser add her own weapons. The organiser sets the count of each type.                                                                                                         |
| D6 (1407)  | Initiative: a 20-sided dice, highest first. Fighters on the same number roll again between them, and MyClash shows each roll.                                                                                                          |
| D7 (1408)  | Weapon roll: **one face per weapon type**, whatever its count. A type with none left on the rack is rolled again.                                                                                                                      |
| D8 (1409)  | MyClash can roll, and it can record. When it rolls, the organiser picks: one click for every Fighter, or each Fighter taps the tablet and sees a short dice animation.                                                                 |
| D9 (1410)  | The roll is made on the server, **one roll per press**. "Roll for everyone" is the same roll repeated by the server.                                                                                                                   |
| D10 (1411) | An Armoury call holds the Matches the organiser ticks. MyClash pre-ticks the next unfought Match of each Pool. All the Fighters of the call are in one queue. Every call starts from the full stock: the weapons came back in between. |
| D11 (1412) | The Armoury page is in the admin app, on the organiser's login. The organiser stays beside the tablet.                                                                                                                                 |
| D12 (1413) | Bonus cards (0 to X per Fighter, often 2 or 3) are handled outside MyClash. Nothing to build for them now.                                                                                                                             |
| D13 (1414) | Teams of 3 are made by hand, at random or by seed. The organiser ticks the people.                                                                                                                                                     |
| D14 (1415) | The second pool round for team Tournaments is the last slice of this plan. It starts when the wizard track's pool rounds (part 2) are on `main`.                                                                                       |
| D15 (1416) | A Team draw makes every team, also one that breaks a Team rule. That team carries the mark a faulty team shows today; the organiser moves a Fighter or presses "Accept as it is".                                                      |
| D16 (1417) | "By seed" is an order the organiser sees and can change: the ticked list starts sorted by the HEMA rating of a weapon she picks, she can drag anyone, and MyClash deals the order shown.                                               |
| D17 (1418) | The public bout page shows each Fighter's weapon for that bout, in the armoury slice. It is a new public display: no weapon shows there today.                                                                                         |
| D18 (1419) | A team starts with 100 hit points or fewer. Today's limit stays.                                                                                                                                                                       |
| D19 (1420) | "Roll again" puts the Fighter's weapon back on the rack first: she rolls from the rack as it is now, her own weapon included (2026-12-17).                                                                                             |
| D20 (1421) | The Armoury switch shows on the Team rules tab from the stock's slice, before the Armoury page exists (2026-12-17).                                                                                                                    |
| D21 (1422) | The Armoury can be switched off after a call: the screens stop showing the Match weapons, the rows stay, and switching it on again shows them (2026-12-17).                                                                            |
| D22 (1423) | A Fighter's initiative can be fixed (a typo, 14 typed for 17): the organiser corrects one face; the history keeps both, and the queue re-sorts. Weapons already given stay (2026-12-17).                                               |

## My calls (not asked — say so if one is wrong)

1. **A Match weapon belongs to a Slot number, not to a Person.** "Lyon A, number 2, this Match:
   rapier". Anna holds number 2, so the screens say "Anna: rapier". A Reserve who comes on as number 2
   takes that weapon, as with the weapon per seat today (rulings 1180, 1282). It also lets a team with
   no names roll: the queue then reads "Lyon A, number 2".
2. **Every Slot number of both teams rolls**, an empty Slot too. Reserves do not roll.
3. **A Tournament has an Armoury or a weapon per seat, not both.** Switching the Armoury on is
   refused while a weapon per seat is set, and the other way round. One sentence on the Team rules tab
   says so.
4. **No setting for "who rolls".** The Armoury page offers the three ways at every call ("Roll for
   everyone", "Fighter by Fighter", "Type the dice") and they mix inside one call: type two Fighters,
   roll the rest. The operator said "can be configurable"; the choice on the page is that
   configuration, and no stored setting can be wrong on the day.
5. **Corrections, for the bonus cards and for mistakes.** Three buttons per Fighter, at any time,
   also once the Match runs: "Roll again" (a new weapon roll from the rack as it is now), "Exchange"
   (two Fighters of the call swap weapons) and "Set by hand" (any weapon of the Armoury). Each
   correction keeps the old row, marked replaced, with who did it and when.
6. **A typed result is checked, never refused.** If the organiser types a third rapier when the rack
   had two, the page says "more rapiers than the rack holds" and keeps it. The organiser saw the
   table; MyClash did not.
7. **A stock smaller than the queue is said before the call starts**: "18 Fighters, 13 weapons". The
   call still starts. A Fighter who comes when the rack is empty gets no roll and no weapon; the
   organiser sets one by hand or raises the stock.
8. **Typing can skip the initiative.** With real dice the queue already happened at the table, so
   the organiser may type the weapons alone.
9. **A Match is in one live call at most.** A Match with an unknown side (a bracket seat not filled)
   cannot be ticked. A Match that has started cannot join a new call; its weapons can only be
   corrected. Starting a new call for a Match that already has weapons asks first, then replaces
   them.
10. **A Match whose pair of teams changes loses its Match weapons, both sides'.** When a bracket seat
    is filled again with another team, the team that stays meets a new team, and D4 says weapons are
    drawn again against a new team. So the weapons of both sides are voided, as both sides' line-ups
    and Orders are today (the trigger of migration 0300 fires on a change of either team column and
    voids every row of the bout). The Match can then be ticked in a new call; the old call keeps its
    history. **A team taken out keeps its Match weapons**: its unfought Matches are forfeited, their
    team columns do not change, no line-up is voided today, and a label on a forfeited bout harms
    nothing. A roster change inside a team changes nothing either: the weapon is the number's.
11. **Own weapons are names of that Tournament.** "Sidesword + rotella" typed by the organiser is
    stored with the Armoury. It does not enter the shared weapon list, which stays the super admin's.
    A name from the shared list is stored in the list's spelling. Two rows of one Armoury cannot have
    the same name (case and spaces ignored).
12. **Limits.** At most 20 weapon types per Armoury, 1 to 99 of each, a name of 1 to 60 characters.
13. **Match weapons are public with the Match**, as the weapon per seat is: a row names a team and a
    number, no person. The queue and the roll history are for the organiser only. The stock is a
    column of the Tournament, so the public API can read it with the Tournament, as it reads the
    team rules; no public page shows it.
14. **The Armoury page reads again after each press and when the tab is shown again.** No realtime
    channel in the first version: one tablet is the ordinary case, and the server refuses a press
    that is behind (see the races).
15. **The order shown is the order dealt** (it carries D16). "By order": person 1 goes to team 1,
    person 2 to team 2, and back again in a snake, so the teams are level. The weapon list is pre-set
    to the Tournament's weapon when it has one. The ratings are read from the HEMA Ratings snapshot at
    that moment: a ticked person is in no team yet, so no frozen rating exists for her
    (`members-check.ts` freezes a rating only for a named member under a rating rule). People with no
    rating come last, in name order, and the organiser drags them. With no weapon picked, or when the
    snapshot cannot be read, the page says so in one sentence and the list is in name order; nothing
    becomes a random deal in silence. "At random" shuffles the ticked people and ignores the order.
16. **A Team draw makes new teams only, all or none.** Names "Team 1" to "Team N", renamed by hand
    after. A Person already in a team of this Tournament cannot be ticked. People left over (20
    people, teams of 3: 2 left) are the last of the order shown; they stay out and the page names
    them. No Team draw once the Pools are drawn. The roster's writer takes one existing team
    (`replace_team_members`, migration 0291), so the draw needs one new database function that
    writes every team and its members in one transaction. It leaves each drawn team as a hand-made
    team saved today would be: the same history rows (0298) and, under a rating rule, the same frozen
    ratings (0304). It does not ask the 409 of a rule that breaks (D15): the findings show after, on
    the Teams page, through the reader that marks a faulty team today.
17. **Slice 1 builds no preset.** It proves by an end-to-end spec that today's settings play the
    Lyon format, and fixes what the spec finds. If nothing is missing, the slice is the spec and one
    page of the organiser guide.

## Approaches

### How the dice are rolled (the operator picked A)

- **A. The server rolls, one roll per press.** Each press asks for one roll; the server picks the
  face, reads the rack, saves the roll and answers. "Roll for everyone" loops on the server. One
  place decides. Two tablets cannot give the same last weapon. A reload shows where the call stands.
  The animation plays the saved roll. It needs the network at the armoury. **Picked** (D9).
- **B. The server draws everything, the taps reveal.** Simple to build, but the results sit in the
  database before anyone sees them, and one "roll again" means a new draw for everyone behind that
  Fighter.
- **C. The tablet rolls and sends the result like a typed one.** Works on a bad network. But the
  rack rule would live in the browser and on the server, and two tablets could disagree.

### Where a Match weapon lives (my call 1)

- **A. One row per Match, team and Slot number**, read through the function that reads the weapon
  per seat today. The tablet's lists and the TV corner already show a label by the number fought as
  (`numberFor`), so they gain a per-Match source and nothing else. **Picked.**
- **B. One row per Match and Person.** Closer to "Anna rolled", but a Reserve and a team with no
  names need special cases, and every reader that goes by number today would need a second path.
- **C. Rewrite the Tournament's weapon per seat before each Match.** No new table, but there is one
  list per Tournament: two Matches at the same time would overwrite each other.

### How a call's Matches are chosen (the operator picked A)

- **A. The organiser ticks; MyClash pre-ticks the next unfought Match of each Pool.** **Picked**
  (D10).
- **B. Fixed: bout N of every Pool.** Nothing to tick, but a late Pool or a bracket round has no
  answer.
- **C. By the timetable.** Needs every bout scheduled before the armoury can be used.

## Design

### What already plays the Match (to prove in slice 1)

| The club's rule                          | Today's setting                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| Teams of 3                               | A team Tournament, team size 3 (Team rules)                                        |
| X hit points, zero loses                 | `scoringDirection: 'reverse_zero_loses'` with `pointCap` X (at most 100, slice 3a) |
| 3 minutes at most, more points left wins | The time limit, 180 seconds; the lead under a countdown board (`COUNTDOWN_RULES`)  |
| Turns of 30 seconds, both teams change   | The swap rule: together, every 30 seconds (`teamSwap`, `@myclash/types/team-swap`) |
| Order 1-2-3 set before, then fixed       | The Order (`match_orders`), blind or not                                           |
| Afterblow in full                        | `afterblowMode: 'full'`                                                            |
| Target values of the general rules       | The Tournament's ruleset                                                           |
| Pools, then a bracket                    | Pools and single elimination for teams (slices 1b, 1c)                             |

The spec of slice 1 sets these on a team Tournament and plays one Match to each of its three ends:
a team at zero, time up with a lead, time up level. What "level at time" does is the Tournament's
own level rule (a draw in a Pool, extra time or sudden death in a bracket): the club's text does not
say, so nothing new is built for it.

### The Armoury (the stock)

A switch and a list on the Team rules tab of a team Tournament, under the weapon per seat block it
excludes:

```text
 Armoury                                                         [ on ]
 Each Fighter rolls for a weapon before a bout.

 Weapon                         Count
 [ Longsword              v ]   [ 4 ]   x
 [ Sidesword              v ]   [ 3 ]   x
 [ Rapier                 v ]   [ 2 ]   x
 [ Sidesword + rotella      ]   [ 2 ]   x     your own weapon
 + Add a weapon                                 5 types, 13 weapons
```

The name field proposes MyClash's weapon list and takes any other text. An individual Tournament
has no Armoury: the save is refused, as a weapon per seat is, and a switch to individual empties it
(`tournament-kind.ts`). The stock can change at any time. During a call, the rack follows the stock
of that moment.

### An Armoury call

A new page of the admin app, reached from the team Tournament's menu: **Armoury**.

Step 1, which bouts:

```text
 Armoury · Team Multi-weapon                        New call

 Bouts of this call                                   3 bouts, 18 Fighters, 13 weapons on the rack
 [x] Pool A · bout 1    Lyon A      -  Dijon B        18 Fighters, 13 weapons: 5 will have none.
 [x] Pool B · bout 1    Paris C     -  Grenoble D
 [x] Pool C · bout 1    Annecy E    -  Nice F
 [ ] Pool A · bout 2    Lyon A      -  Paris G
                                                      [ Start the call ]
```

Step 2, the initiative; step 3, the weapons. One page, a queue that fills:

```text
 Call 1 · Initiative                 [ Roll for everyone ]  [ Fighter by Fighter ]  [ Type the dice ]

  #   Fighter              Team       Initiative        Weapon
  1   Anna (2)             Lyon A     19                Rapier
  2   Yann (1)             Dijon B    17                Longsword
  3   Ben (3)              Lyon A     14 · again 11     Rapier: none left · again: Sidesword
  4   Chloé (1)            Paris C    14 · again 6      …                [ Roll ]
  5   Number 3             Nice F     12
  …
                                                        Rack: Longsword 3 · Sidesword 2 · Rapier 0 …
```

- "Roll for everyone" rolls what is left of the current step for the whole queue.
- "Fighter by Fighter" opens the full-screen view: one large name, one large button "Roll", the dice
  turns for about a second and stops on the saved face. The initiative goes in team order; the
  weapons go in queue order. "Next" brings the next Fighter.
- "Type the dice" turns the two columns into fields.
- Each row has the three corrections of call 5 once it holds a weapon.
- The call is closed by "Done". A closed call still shows, and its Fighters can still be corrected.

A weapon roll has as many faces as the Armoury has types, each type one face (D7). A face whose type
is at zero on the rack is saved as "none left" and the server rolls again in the same press, so one
press always ends on a weapon while the rack holds one. The page shows every face of the press in
order. When the rack is empty, the Fighter gets no roll (call 7).

Tied Fighters: after everyone's first initiative roll, each group on one number rolls again inside
the group, until all differ; the queue orders by the first roll, then the second, and so on (D6).

### Where the weapon shows

The Match weapon takes the place of the weapon per seat for that Match, through one reader: given
the Match's weapons and the Tournament's seat list, the label of a team's number is the Match
weapon, else the seat label, else none.

- The scorekeeper's tablet: "Who starts?", the Order dialog, the fighter lists (the places that show
  the seat label today). The weapons ride the bout's kept copy; a bout kept before the call shows no
  weapon until the tablet reads again. Never a refusal.
- The hall TV: the corner line of the Fighter on the piste.
- The public bout page: each Fighter's weapon for that bout (D17). New: nothing in the public app
  reads a weapon label today, so this is a new field on the public bout read and a new line on the
  page. With an Armoury off, the page stays as it is (the weapon per seat does not come with it).
- The Armoury page itself, for the organiser. The admin's Teams page stays as it is: it has no Match.
- The Order dialog matters most: D3 says a team sets its Order knowing its weapons.

### Team draw

On the admin's Teams page of a team Tournament, beside "New team":

```text
 Draw teams
 Tick the people, 3 per team.                         18 ticked → 6 teams of 3
 ( ) At random     (•) By order     Sort by rating in [ Longsword v ]

  1  [x] Anna Martin        Lyon AMHE      1640    ::
  2  [x] Yann Petit         Dijon          1580    ::
  …
 17  [x] Ben Roux           Lyon AMHE      —       ::      drag to change the order
                                                           [ Draw ]
```

The list is the Persons of the Event not yet in a team of this Tournament. The team size is the
Tournament's. The draw writes every team and its members in one transaction (call 16), so the team
rules and rule 8 see them as any hand-made team. A drawn team that breaks a Team rule is made and
marked (D15).

### Pool rounds for teams (last slice, waits)

The wizard track's design (`docs/superpowers/archive/specs/2026-12-13-pool-rounds-design.md`, on
`main` since migrations 0313-0322) gives one to three pool rounds to individual Tournaments only (its
decision 18, enforced by `tournaments_team_format` in 0322). This slice lifts that for teams. It
gets its own short design after slice 5 (the operator, 2026-12-17), because what it has to change
is whatever part 2 built: who goes on by side key, the draw of round 2 for teams (by seed, by rating
or random, as the team Pool draw), and the ranking cards read by team. Nothing of it is planned in
detail here.

Until then the multi-weapon Tournament runs as Pools then a single elimination bracket.

### Data (the constraints; the exact tables are the builder's)

- **The stock**: an ordered list of (name, count) in one column of the Tournament, read with the
  Tournament's row under its read rule (a stock names no person), as the weapon per seat is.
- **Calls**: a call belongs to one Tournament, has a start, an end, and its Matches. One live call
  per Match at most, held by the database.
- **Rolls**: an append-only history per call: which team and number, initiative or weapon, the face,
  how many faces, what it gave (a number; a weapon; "none left"), typed or rolled, by whom, in what
  order. Closed to the public.
- **Match weapons**: the weapon in force per (Match, team, Slot number): one live row at most, held
  by a unique index; a replaced row stays, marked. Public with a public Tournament's Match, as
  `match_orders` is read (migration 0301). Not in the realtime publication in the first version.
- Every new table has RLS on (hard rule 4); no web role writes; the archive registry takes each new
  table (the archive coverage guard forces it).
- The rack is never stored: stock of now, less the live Match weapons of the call's Matches.

### One owner for each new behaviour

| Behaviour                                      | Owner                                                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| What a face gives under the rack               | The database function that writes the roll: the rack must be read under the lock on the call's row             |
| The rack as shown, the queue order             | Pure functions in a shared package, on a subpath of its own (`@myclash/types/armoury`)                         |
| Picking a face                                 | The server only (`crypto.randomInt`); no seed is kept, the saved rolls are the record                          |
| Writing a roll, a typed result or a correction | One database function per call, under a lock on the call's row                                                 |
| "This number's weapon in this Match"           | One reader beside `seatWeaponOf` (`@myclash/types/seat-weapons`), used by the API, the tablet and the TV       |
| An Armoury name's spelling                     | `catalogWeaponNames` for a name of the shared list; the stored text for an own name                            |
| Forming teams                                  | One new database function, all teams or none; the deal is the snake of `snakeSeed`, the shuffle `mulberry32`'s |

### Races named

1. **Two presses for the same roll** (two tablets, or a double tap). Every press carries the step it
   believes it is at (the count of rolls it has seen) and its own id. The database function locks the
   call, refuses a press that is behind with "the call has moved, read again", and answers a repeated
   id with the roll it already saved.
2. **The stock changes during a call.** The rack is worked out at each press from the stock of that
   moment. A count lowered under what is already given shows as a negative rack line in red; nothing
   is taken back.
3. **The pair of teams of a Match changes after the call** (a bracket seat filled again): both
   sides' Match weapons are voided in the transaction that changes the team column, as the line-ups
   are (call 10). A team taken out changes no team column and voids nothing.
4. **The tablet kept the bout before the call.** It shows no weapon, or the old one after a
   correction, until its next read. A label only; the scorer's writes do not depend on it.
5. **A correction while the Match runs.** Allowed (a card can be played at a pause). The TV and the
   tablet follow at their next read.

### Access

The Armoury page and its routes are for the organiser roles that can edit the Tournament today
(the same guard as the Teams page). A read-only member reads the page and cannot press. Every
handler reaches a named refuser (the API-wide route authz test).

## Slices

Each slice gets its own plan and review, and its own push to `main`.

```text
 1 the Match plays ──┐
                     ├──> 3 the call, one click ──> 4 Fighter by Fighter, typed dice
 2 the stock ────────┘
 5 team draw            (on its own, any time)
 6 pool rounds for teams (waits for the wizard track's part 2 on main)
```

1. **The Match plays.** The end-to-end spec of the Lyon format on today's settings, its three ends,
   and the fixes it asks for. The organiser guide's page.
2. **The stock.** The words, the Armoury switch and list on the Team rules tab, own weapon names,
   the either-or with the weapon per seat.
3. **The call, one click.** The Armoury page: ticking the bouts, the initiative with its ties, the
   weapon rolls, "Roll for everyone", the three corrections, "Done". The Match weapon on the tablet,
   the TV and the public bout page through the one reader. The voiding when the pair of teams of a
   Match changes.
4. **Fighter by Fighter, and typed dice.** The full-screen view with the dice animation, and the
   typed mode with its warnings.
5. **Team draw.** Tick, at random or by the order shown (sorted by a weapon's rating, changed by
   drag), the left-over list, the faulty teams marked.
6. **Pool rounds for teams.** Its own design first.

## Acceptance (each is a test)

- Slice 1: a browser spec plays a team Match under the eight settings to each of its three ends; the
  result on the server is the stored winner.
- Slice 2: a save with a duplicate name, a count of 0 or 100, a 21st type, or an Armoury on an
  individual Tournament is refused with a worded reason, EN and FR; the Armoury and a weapon per seat
  together are refused both ways.
- Slice 3, the face rule, on a real Postgres: for every rack up to a small size and every face, the
  result is a weapon of a type still on the rack, or "none left". The pure functions: the queue of
  any set of rolls with ties is a total order that agrees with each roll in turn.
- Slice 3, the database on a real Postgres: two presses at the same step give one roll; a repeated
  id gives the same roll; the last weapon of the rack cannot be given twice; one Match cannot be in
  two live calls.
- Slice 3, the payloads: a Tournament with no Armoury sends the same bytes as before on the bout
  summary and the TV payload (the base's counts and shapes pinned as literals); with a Match weapon,
  the tablet and the TV show it for that Match and the seat label for no other.
- Slice 3: the offline specs (06, 08, 40 and the offline drill) stay green.
- Slice 4: the animation ends on the saved face (the test reads the saved roll, then the screen); a
  typed weapon over the rack is kept and warned; a fixed initiative re-sorts the queue and both
  rolls stay in the history (D22).
- Slice 5: 18 ticked give 6 teams of 3 with each person once; 20 give 6 teams and the last 2 of the
  order left over; "by order" deals the order shown in a snake (a fixture where the snake and a
  straight deal give different teams); a dragged person lands in the team her new place gives; a
  drawn team that breaks a Team rule is made and shows the mark; a failure in the middle of the write
  leaves no team; a person already in a team cannot be drawn; a snapshot that cannot be read gives
  the sentence and a list in name order.
- Slice 3, the public page: the public bout read carries the Match weapons of a Tournament with an
  Armoury and no new field without one.
- Every test that guards a fix is seen red first.

## Critical files

- `packages/types/src/seat-weapons.ts` — the one reader of a number's label; the Match weapon joins it.
- `packages/types/src/team-swap.ts`, `packages/rules/src/match-format.ts` — the relay and the
  countdown board the format plays on. Read, not changed, unless slice 1's spec finds a fault.
- `apps/api/src/modules/matches/match-summaries.ts`, `apps/api/src/modules/staff/staff.service.ts` —
  the tablet's bout summary and the TV payload that send `seatWeapons` today.
- `apps/api/src/modules/events/seat-weapons.ts`, `tournament-kind.ts`,
  `apps/api/src/modules/fighters/weapon-catalog.util.ts` — the save of labels, the kind's refusals,
  the shared weapon list.
- `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/[tournamentId]/settings/_components/TeamRulesTab.tsx`
  and `SeatWeaponsBlock.tsx` — where the stock goes.
- `apps/web-admin/app/org/[slug]/events/[eventId]/teams/_components/TeamsPanel.tsx` — the Teams page.
- `apps/web-staff/src/lib/bout-read.ts`, `fighter-picker.ts`, `components/MatchView.tsx` — the
  tablet's readers of the label.
- `packages/ui/src/team-show/lines.tsx` — the TV lines.
- `apps/api/src/modules/phases/team-pool-draw.ts` — the random and by-rating order to reuse.
- `packages/db/migrations/0301_match_orders.sql`, `0300`, `0307_seat_weapons.sql` — the patterns for a
  per-Match team table, the voiding on a re-fill, and the label column.

## Left to the builder

- The exact tables, columns and function names, within the constraints above.
- Where the pure functions live (`@myclash/types` subpath or `@myclash/rules`), by the bundle rules:
  nothing new on a root barrel.
- The look of the dice animation, inside DESIGN.md and with reduced motion respected (a number that
  appears, no turning dice).
- Whether the Armoury page is one route with steps or two.
- The words of every sentence on screen, EN and FR.

## Open, for the slice plans

- Slice 1 may find that a countdown board with a 30-second swap needs nothing, or a fix. The plan of
  slice 1 is written after a first run of the spec.
- Slice 6 has no design yet (see above).
