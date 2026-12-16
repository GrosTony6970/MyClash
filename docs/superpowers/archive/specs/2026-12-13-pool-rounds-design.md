# Two or three pool rounds (S2, parts 2 and 3)

Status: approved by the operator on 2026-12-13. **Part 2 (S2a) is built** (2026-12-15: the rounds,
who goes on, preparing and drawing a round, the ranking, a venue and a time block per round, the
bracket after the last round; ADR-023, migrations 0313 to 0318). **Part 3 (S2b), the levels, is
built** (2026-12-16: the levels in the format and on the Pool, who goes on by levels, preparing and
drawing each level, moving a Lower Fighter up, the bracket by the way back, "Upper" and "Lower" on
every screen; ADR-023 amended, migrations 0319 to 0321), from `ce25e5cbf` to the commit that
archived this spec. Part 1, the referees and the timetable of bouts without names, is in
`2026-12-13-referees-without-names-design.md`, built on 2026-12-14.

## In plain words

Marie has 40 Fighters. On Saturday morning they fight in 4 Pools. She wants the best 24 to fight
again in new Pools on Saturday afternoon, and a bracket on Sunday. Today MyClash refuses the second
pool round.

After this slice, a Tournament has one, two or three pool rounds, then no bracket, a single
elimination or a double elimination. Marie says how many Fighters go on after each round and how they
are chosen. On Friday she can already prepare the Pools of round 2, with their pistes, times and
referees and no names in them. When round 1 is over she presses "Draw round 2" and the names go in.

Part 3 adds levels: instead of going home, the Fighters who do not go on fight in lower Pools,
for their place or for a way back up to the bracket.

Individual Tournaments only. A Tournament with one pool round works as it does today, but for the two
faults of the final ranking corrected below.

## What ships when

- **Part 2 (S2a):** the rounds, who goes on, preparing and drawing a round, the ranking, a venue and a
  time block per round, the bracket after the last round.
- **Part 3 (S2b):** the levels.

Each part has its own plan, its own review and its own push. Part 2 is complete without part 3.

## What the operator decided

Numbers are those of the wizard track's plan (2026-12-07 and 2026-12-13).

| #      | Decision                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9, 24  | After each round, a number of Fighters goes on (empty = everyone). Marie picks how: "Overall" or "By Pool place", the bracket page's two words.                                 |
| 11, 28 | At the draw she picks how the new Pools are made: balanced, or by strength. By strength, the last and weakest Pool is the short one.                                            |
| 12, 25 | The Tournament picks its ranking on three cards, each with a description: last round only; all rounds, stage first; all rounds, score first.                                    |
| 13, 14 | Three pool rounds at most. The end is nothing, a single elimination or a double elimination.                                                                                    |
| 15, 31 | One set of match rules and one number of referees per Pool for all pool rounds. Each round has its own time block, venue, referees and sheets.                                  |
| 18     | Individual Tournaments only.                                                                                                                                                    |
| 19     | Each part of the format can change until its phase is drawn.                                                                                                                    |
| 30     | The Pools go on counting: round 2 starts at Pool 5 after Pools 1 to 4.                                                                                                          |
| 33     | Fighters who already met are kept apart if possible. A box, ticked by default, never a refusal.                                                                                 |
| 34     | Round 2 can be prepared before round 1 ends.                                                                                                                                    |
| 36, 37 | The bracket can be prepared too, and a referee who has to fight is replaced: part 1.                                                                                            |
| 38     | With "all rounds", a Fighter's result is the average of her rounds, so fighting more does not move her by itself.                                                               |
| 40     | The final ranking follows the Pool standings, tie-breaks included, for every Tournament, with one round too.                                                                    |
| 41     | With no bracket, the two final ranking pages show the places when the last pool bout is finished.                                                                               |
| 45     | A tie at the last place that goes on is shown before the draw, and Marie picks.                                                                                                 |
| 46     | A Fighter who leaves after the draw, before her first bout of the round, can be replaced by the next one, in the same bouts.                                                    |
| 47     | At the draw, each Fighter with an account is told: her Pool, piste and time, or her place if she does not go on.                                                                |
| 48     | The standings show the cut while the round is fought.                                                                                                                           |
| 49     | The bracket's "By Pool place" also gives the last seats to the best of that place, not to the first Pools. This changes a part of ruling 1387.                                  |
| 10, 26 | S2b. The lower Pools are for places only, or give a way back up. The way back is a number of bracket seats for them, or one common table; Marie picks.                          |
| 27, 29 | S2b. Upper is always above lower outside the bracket. Two numbers: how many in the upper Pools, how many in the lower (empty = all the others). A level may be one single Pool. |

## Calls made here, not asked

Say so if one is wrong.

1. **Level on points in the last round:** the ruleset's own tie-breaks decide first, then the place in
   the round before. Today only the alphabet is left at that point.
2. **A Fighter who reached the bracket is above one who did not,** whatever the card. With "score
   first", a Fighter who was cut can move up in the final places, but never takes a bracket seat.
3. **A Fighter who withdrew or was disqualified** keeps her rank and does not go on. The next Fighter
   still in takes her place, as in the bracket (rulings 1364, 1365).
4. **A round is drawn when every bout of the round before is completed.** A forfeit completes its
   bout. The bracket has this gate today.
5. **A result corrected after the draw changes no Pool by itself.** The Pools page says that round 2 no
   longer agrees with the results of round 1 and offers a new draw. Once a round 2 bout was fought, the
   new draw asks for the same counted confirmation as "Generate Pools" (ruling 288).
6. **The draw waits for a click.** It has choices (balanced or by strength, who met), so the last bout
   of round 1 does not start it, unlike the bracket's fill.
7. **Swiss and several pool rounds do not mix.** A Tournament with two or three pool rounds refuses a
   Swiss phase, and one with a Swiss phase keeps one pool round.
8. **The ranking card** can change until the first bout of round 2 starts: it says what those bouts are
   worth.
9. **Pool numbers move only while nothing is drawn.** If Marie makes round 1 again with 3 Pools instead
   of 4, a prepared round 2 becomes Pools 4 to 6 and keeps its pistes, times and referees. Once round 2 is
   drawn, round 1 cannot be made again, and no Pool is added to it or removed from it.
10. **The average serves both "all rounds" cards,** so there is one way to count and one sentence to
    explain it.
11. **The bracket is not larger than the last round.** Today its limit is every Fighter still in: 40, when
    only 24 go on.
12. **A Fighter placed by hand in round 2** may be anybody still in who is not in that round yet. The page
    says "did not go on" beside her name.
13. **Prepared Pools are public,** as "to be decided", as a bracket without names is today.

## What Marie sees

### Format (the wizard's step 2 and the settings tab)

```text
 Pool rounds   ( 1 )  (•2 )  ( 3 )

 After round 1
   Fighters who go on   [ 24 ]   empty = everyone
   Chosen               (•) Overall           the best 24 of all the Pools together
                        ( ) By Pool place     every winner, then every second, and so on

 Ranking                                                             (from 2 rounds)
 ┌ Last round only ──────┐ ┌ All rounds, stage first ─┐ ┌ All rounds, score first ─┐
 │ Round 1 only decides  │ │ The average of a         │ │ The average of a         │
 │ who goes on.          │ │ Fighter's rounds. Going  │ │ Fighter's rounds. One    │
 │                       │ │ further always ranks     │ │ who was cut can finish   │
 │                       │ │ higher.                  │ │ above one who went on.   │
 └───────────────────────┘ └──────────────────────────┘ └──────────────────────────┘

 Venues    Pools, round 1 [ Hall A ]   Pools, round 2 [ Hall B ]   Bracket [ Hall A ]
```

With one round, the tab shows only what it shows today, plus the "Pool rounds" line.

### Pools page

```text
 Pools   [ Round 1 ]  [ Round 2 ]                 Configure | Matches | Standings | Referees

 Round 2 — prepared, waiting for round 1 (31 of 180 bouts left)
   24 Fighters go on · 4 Pools of 6
   Pool 5  Piste 1  13:30   to be decided ×6
   Pool 6  Piste 2  13:30   to be decided ×6
   ...
   Pools       [ 4 ]  (or a Pool size)
   New Pools   (•) Balanced   ( ) By strength
   [x] Keep apart Fighters who already met      [x] Keep clubs apart
   [ Draw round 2 ]   (closed until round 1 is over, with the reason)
```

After the draw the page says how many bouts are between Fighters who already met, when there are any.

Every other screen that lists Pools shows them under "Round 1" and "Round 2" titles when the
Tournament has more than one round: the public Tournament page, the print sheets, the schedule board's
unscheduled list, the referee screens and the pad's Pool list.

## How it works

### Data

- **The format** is one new column on the Tournament: the number of pool rounds, what happens after
  each round (how many, chosen how) and the ranking card. Empty means one round, so every Tournament
  made by the API, the assistant or a script stays as it is. One Zod schema in `@myclash/types` owns
  it. It is never part of the ruleset config, which is hashed and frozen per bout. S3 adds to it.
- **A round is a phase.** `phases` gains `round` (1 to 3) for a Pool phase, unique per Tournament and
  round. This also closes a hole of today: nothing stops two Pool phases at present.
- **Pool numbers go on.** The first Pool of round 2 takes the sort order after round 1's last one, and
  its name and the stored label of its bouts follow. Bout codes and HEMA Ratings names read that number.
- **The order of the phases.** Rounds 1 to 3 come before the Swiss phase and the bracket in every list
  and export: today both have the number 2.
- **Venue and time block per round.** The phase venues and the programme bars gain the round, and so does
  each place that finds a bar by its Tournament: the programme, the schedule board and its save, the end
  of a Pool's block that hard rule 8 reads, and a Fighter's own schedule. Today a Pools bar takes every
  Pool bout of the Tournament.

Two other ways were rejected. One Pool phase holding every round: a screen that forgot about rounds
would mix them in silence, the same Fighter twice in one table. A second, linked Tournament per round:
two entries and two League results per Fighter. With one phase per round, most
forgotten readers fail with an error.

**Not all of them.** Six places read the Pool phase and hide the error or take the first row: the final
places kept for League points and careers, "are the Pools finished?" on the bracket page (it answers
yes), the placings kept for the audit, a person's page, the public Pool list and the Swiss draw. So the
round is a required argument of the standings read: the compiler then names every caller. One function
reads "the Pool phases of a Tournament", and a test refuses any other way to read them.

### Preparing and drawing

- **Prepare** makes the round's Pools and their bouts with nobody in them. The number of Fighters is
  known: the cut, or everyone in the round before. The bouts are what carry the piste, the time and
  the referees' free-time check, so a Pool without bouts could not hold them. The bracket works this
  way today.
- **Draw** puts the Fighters in the prepared bouts. It keeps each Pool, piste, time and referee. With
  nothing prepared it prepares first.
- **One write.** The draw is one function in the database: it locks the round, checks that it is not
  drawn and that the round before is over, then writes every seat and every name, or nothing. Generate
  Pools today writes in many steps, and a failure half-way would leave half a draw.
- **The field changed since the preparation** (a late entry, two who withdrew, 20 go on instead of 24):
  the draw adds or removes seats and bouts, the last Pools first. A new bout has no time, and the page
  names it. A Pool left with fewer than two Fighters goes: it has no bout, so it would never count as
  finished.
- **Sizes** differ by one at most, the last Pools the short ones, for both ways to draw.
- **A prepared round takes no hand placement** before its draw. Today's seat edit makes a Pool's bouts
  again, without their pistes and times. After the draw a seat edit works as in round 1, inside its own
  round: today it would take the Fighter out of round 1.
- **A new draw over fought bouts** puts those bouts back first, then draws. Only the organisation's
  owner may, with the exact count, as for "Generate Pools".
- **Balanced** spreads the ranking of the round before over the Pools, the best apart. **By strength**
  fills Pool by Pool from the top. Both then exchange Fighters to part clubs and past opponents. The
  search of Generate Pools gains two costs, for a repeated pair and for a Fighter moved far from her
  rank. Without them it gives exactly today's Pools.
- **After the draw,** the referees are checked and the reminders are set (part 1).

### Who goes on, around the cut

- **By Pool place, the last seats go to the best of that place.** 14 go on from 4 Pools: three of each
  Pool, then the two best of the four fourths, by the overall ranking. Today the bracket takes the
  fourths by the number of their Pool. It moves to the same rule (decision 49), so one function serves
  the rounds and the bracket, and the same words mean the same thing.
- **A tie at the cut.** Two Fighters are level when the ruleset's tie-breaks and the earlier rounds all
  say so. The page names them and the number of places left, and "Draw round 2" stays closed until Marie
  picks. Her pick is kept with the round and in the audit log. A result corrected afterwards clears it.
  A tie elsewhere changes nobody's round, so it only shows in the standings.
- **A reserve.** Until a Fighter's first bout of the round starts, "Replace" on her seat offers the next
  Fighter in the ranking who is still in and did not go on. The new name goes into the same bouts, so
  pistes, times and referees stay. It is one write in the database, refused once one of her bouts has
  started. If she had withdrawn, the forfeits made for her in this round are closed first. The referees
  are checked and the reminders set, as at the draw.
- **The message at the draw.** "You go on: Pool 5, Piste 1, 13:30", or the place she has when the round is
  drawn. It follows the notification choices each person made. A new draw sends it again only to those
  whose Pool, piste or time changed. A hidden Tournament sends none.
- **The cut line.** The standings of a round that is being fought show a line under the last place that
  goes on, with "not final". By Pool place, each Pool shows its own sure places, and the places shared
  between Pools are marked. Without a cut there is no line.

### Ranking

One new pure owner in `@myclash/rules` takes the standings of each round and the card, and gives one
order. Who goes on, the bracket's seeds, the final places and the League points all read it. It sits
above the ruleset: scores still come from the exchanges (hard rule 1), and the TF_v1 code does not
change (hard rule 2).

| Card                    | The order                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| Last round only         | Those of the last round by its table; below them, those cut after the round before, by that round's table. |
| All rounds, stage first | The same groups; inside each, by the average of each Fighter's rounds.                                     |
| All rounds, score first | By the average of each Fighter's rounds, everybody together.                                               |

The average is taken column by column over the rounds a Fighter fought, and the ruleset's own ranking
chain then reads the averages. Adding all the bouts instead was rejected: in TF v1 the cost of double hits
grows faster than their number, so a Fighter who went on and fought exactly as well would fall by about
20% in the example given to the operator.

"By Pool place" reads the places inside the Pools of the round that ended, whatever the card.

### Faults of today that two rounds would set off

- A Tournament with no bracket counts as decided when no bout is left. After round 1 and before round 2
  is made, it would crown a winner and give League points. It must ask the format for the last round.
- Every finished Pool bout asks to fill the bracket. It must wait for the last round.
- The final ranking sorts by Pool score, then by name: the Fighters below the bracket, and those who lost
  in the same bracket round. It must take the order of the Pool standings (decision 40). Both final
  ranking pages calculate it in the browser, so the API sends them the order.
- With no bracket, both final ranking pages show nothing (decision 41).
- The public page takes the first Pool phase it finds; another read takes the last.

### Races

- **Two organisers draw at once:** the second waits for the lock, then finds a drawn round and is
  refused. Two who prepare at once: the database refuses the second phase of the same round.
- **A round 1 bout is reopened while round 2 is drawn:** the page compares the round with the ranking
  at each read, so it says that they no longer agree.
- **One organiser lowers the number of rounds while another draws:** the database refuses a round the
  format does not have, and refuses a format below the rounds that exist.

## Levels (S2b)

- After a round, Marie turns the levels on and sets two numbers: upper, and lower (empty = all the
  others). A Pool knows its level. The screens say "Upper" and "Lower" beside its name.
- Balanced or by strength applies inside each level.
- **Places only:** the bracket takes the upper level alone.
- **Way back up:** Marie picks a number of seats for the lower level, which take the last seeds, or one
  common table.
- With three rounds the same rule serves the step from round 2 to round 3: the seats are then those of
  the upper Pools.
- Outside the bracket, upper is above lower, whatever the card.

## Not in this slice

- Pool rounds for team Tournaments.
- The six format cards and the drawing (S3).
- Time blocks sized before any Pool exists, and "finished after the last pool bout" for the Event (S4).
  A prepared round has real bouts, so its block is sized as any other.
- A number of referees per round.
- More than two levels.

## Done when

Each line is a test.

1. A Tournament with one pool round gives the same standings, seeds, codes and exports as before, and the
   FAL 2026 reference still passes untouched. Its final places change only where two Fighters had the
   same Pool score.
2. 14 seats from 4 Pools take the two best fourths, for a round and for a bracket. With seats for whole
   places only, a bracket is filled as before.
3. 40 Fighters, 24 go on, then a bracket of 8: a full simulated Tournament for each card, each way to
   choose and each way to draw, with fixed results. Nobody is in two Pools of a round, every Fighter
   who went on fights, and the final places hold each Fighter once.
4. A prepared round keeps its pistes, times and referees through the draw. Two prepared Pools on two
   pistes start at the same time. A draw made to fail half-way leaves nothing written.
5. Round 1 finished and round 2 not made: no winner, no League point, no bracket filled.
6. A corrected round 1 result shows the notice and moves nobody.
7. The draw names the number of repeated bouts, and is never refused because of them.
8. The four offline tests of the pad pass; a bout of round 2 is scored with no network.
9. The database refuses a second phase for a round, a round above the format, and a format below the
   rounds that exist, with two writers at once.
10. A Fighter who fights two rounds exactly alike keeps the score of one round, in TF v1 and in a ruleset
    that counts wins first.
11. A Fighter moved by hand in round 2 keeps her seat and her bouts of round 1.
12. Pools, League, careers and the two final ranking pages give the same places, with and without a
    bracket.
13. A tie at the cut closes the draw until a pick is made, and the pick decides. The alphabet never does.
14. A reserve takes the bouts, pistes and times of the one who left. With a bout of hers started, the
    replacement is refused.
15. The draw sends one message to each person concerned, and a second draw does not send the same message
    again.
16. The cut line follows the ranking card and the way to choose, on the admin and the public standings.
17. Every new text is in English and French, and each changed screen was looked at in both.
