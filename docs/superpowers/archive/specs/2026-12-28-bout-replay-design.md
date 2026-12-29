# Replay and share a bout — design

Date: 2026-12-28. Status: **the operator answered its questions on 2026-12-28 and asked to build it without a second reading**
("Build it without waiting"), **built the same day**. `docs/ARCHITECTURE.md` §31 says what the code does now; the closing notes at the end say
where it differs from this text. Fourth and last piece of the track "motion and moments". The third is
`docs/superpowers/archive/specs/2026-12-28-my-event-recap-design.md`. Rulings 1950 to 1989 belong to this piece: those of the design are in
the two tables below, and those of the build, from 1972, in the closing notes.

## In plain words

Léa was 1–5 down in her semi-final, and won 7–6. On Sunday evening she opens the page of that bout. Under the score, beside
the line that shows how the bout went, there is a button: Play. She presses it. The score goes back to 0–0. Hit after hit the
line grows, the big score climbs, and the list of hits follows. After eight seconds it stands on 7–6 again.

Next to it is a second button: "Share the picture". Her phone sends one picture: "From 1–5 down to 7–6", the line of the bout, both
names, the round and the Event.

```text
 the bout's page                                        the picture
 +--------------------------------------+               +--------------------+
 |      1          –          5         |               | Léa Fontaine –     |
 |  Léa Fontaine          Marc Petit    |               | Marc Petit         |
 +--------------------------------------+               |                    |
 |  Bout flow                    1 : 5  |               | From 1–5 down      |
 |          ___                         |               | to 7–6             |
 |      ___|                            |               |        ___|‾‾      |
 |  ___|  . . . . . . . . . . . . . .   |               |  ___|‾‾            |
 |  [ Pause ]      [ Share the picture ]|               | Semi Final, …      |
 +--------------------------------------+               +--------------------+
```

## Why

The operator chose "replay and share a bout" as the fourth moment. Asked what the replay is for, he answered: **to live the bout
again and show it.** It is a souvenir, like the recap: short, with nothing to set. It is not a tool for analysis.

## How it works today

- **The public page of a bout** (`/e/[eventSlug]/match/[matchId]`) draws the board (`match-live-view.tsx`, two `ScoreNumeral`), then
  the line (`BoutFlowChart`) and the list (`MatchTimeline`) in `match-event-feed.tsx`.
- **One number joins the line and the list**: `highlight`, the `#N` of a hit. A finger or an arrow key on the line lights the
  hit in the list, and the other way round.
- **The line shows one round.** `buildBoutFlow` keeps the hits of `current_round` when the bout runs rounds (a best-of, a series of
  duels). Closed rounds are in `match.roundsJson` with their score and winner.
- **A fault of today:** the line numbers the hits of its round from 1, and the list numbers the hits of the whole bout. From the
  second round on, the line lights the wrong hit in the list.
- **A second fault of today:** a corrected hit is a new row, with the time of the correction, the last sequence and no clock
  (`replacementExchange`, `matches.service.ts:102`). The line and the list put it last, and one such row takes the clock off the
  whole line. The score is right: a sum does not depend on the order.
- **The Share button** at the top sends the page's address.
- **A page opened on a finished bout** has no live channel and no poll. A bout that ends while its page is open keeps them, and there
  a poll sets new lists each time, changed or not.
- **The recap's tools** draw a picture on the phone and share it: `lib/recap/` (`card-pen`, `text-box`, `draw-card`, `card-picture`,
  `share-picture`), `useSharePress`, `saveFile`.
- **The words**: the public site's dictionary is in every page, and 282 bytes of the limit are left. The recap keeps its words in
  a namespace that its own route loads.

## What the operator decided (2026-12-28)

| #    | Decision                                                                                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1950 | The replay is a souvenir: to live the bout again and to show it. Short, nothing to set, and a way to share beside it.                                  |
| 1951 | The big score goes back to 0 and climbs. While it plays the button says Pause.                                                                         |
| 1952 | The picture is "the story": one sentence worked out from the score, with the line under it. A bout with no story has the line and the score.           |
| 1953 | Both names are on the picture, and anybody who can open the public page can send it. (The recap's rule 1902 does not hold here: the page is a result.) |
| 1954 | A bout of several rounds, or of duels, plays every round, one after the other.                                                                         |
| 1955 | One beat for each hit, of about 0.8 seconds. A long bout goes faster and never passes 15 seconds.                                                      |

Mockups: `C:\Users\Tony\.claude\plans\motion-tools\replay-mockups\` and https://claude.ai/artifact/Y9LZPYnF8BU53JqiLiPtoH.

## Calls made by the designer (the operator may overturn each one)

| #    | Call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1956 | **Only a completed bout** has Play and the picture; the gate is the status of now, and the bout must be open to the public. A live bout's score never goes back, for anybody. A bout reopened or hidden loses both at once on a page that was opened while it was live; a page opened after the end has no live channel, and learns it at its next opening.                                                                                                                                                                                     |
| 1957 | **No Play when the lines do not end on the result**: each round's line must end on its closed score and the rounds must add up to the rounds won. A result put by hand fails this by itself. **A bout given up** (`GIVEN_UP_REASONS`) has no Play and no story, even when its line fits.                                                                                                                                                                                                                                                        |
| 1958 | **No picture of a bout nobody fought**, of a double loss, of a bout the public cannot open, or when the page could not read both names. The page's Share button sends the address, as today.                                                                                                                                                                                                                                                                                                                                                    |
| 1959 | **The story speaks of the winner's bout and never of a fault**: no word on cards, doubles, forfeits or "not one hit". When the loser has 0 there is no story: the line and the score.                                                                                                                                                                                                                                                                                                                                                           |
| 1960 | **The stories, the first that is true.** All need a winner whose score is greater than the loser's. (a) A comeback, "From 1–5 down to 7–6": the winner was behind by a third of the winning score or more, two at least; not in a bout that counts down. (b) "Won on the last hit": the last event is a hit that gave the winner points, from a level score. (c) "The lead changed 4 times", from three changes. (d) "Ahead from the first hit": the first change of score is the winner's hit, and the winner was never level or behind again. |
| 1961 | **A bout of rounds or duels tells its rounds**: "From 0–1 down to 2–1", one round behind is enough, and it says "in rounds" or "in duels". Its line is that of the last round when the winner won that round; else the scores of the rounds stand there as rows.                                                                                                                                                                                                                                                                                |
| 1962 | **The winner comes first** on the picture, in the names and in the score. When the winner has the lower or the same score, the picture also says "Winner:" and the name. In a draw it says "Draw", with the side the page draws first, and both lines have one width.                                                                                                                                                                                                                                                                           |
| 1963 | **Play stands under the line**, with the picture's button beside it. The page's own Share button stays: one sends the address, one the picture.                                                                                                                                                                                                                                                                                                                                                                                                 |
| 1964 | **During the replay** the winner's line, the status and the statistics stay. The board drops the grey of the losing side until the end, and the counter above it shows the replay's round and rounds won.                                                                                                                                                                                                                                                                                                                                       |
| 1965 | **A press on the line, a key on it, or a tap on a hit of the list stops the replay** there. A mouse that only passes over does not. Play goes on from there; at the end it starts again. A hidden tab pauses it. The page never scrolls by itself: the line's own small score follows the replay too.                                                                                                                                                                                                                                           |
| 1966 | **Between two rounds** the replay rests for a beat and a half on the rounds won so far. A bout of duels ends with one more rest on the duels won, as the page prints it.                                                                                                                                                                                                                                                                                                                                                                        |
| 1967 | **On a finished bout of rounds** one button for each round chooses which line is drawn. It serves without the replay too.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 1968 | **With reduced motion** the replay still plays: numbers change, and nothing slides. It starts only by a press.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 1969 | **The buttons, their words, the clock and the picture are one part of the page that loads late**, only for a completed bout. A live bout's page loads nothing of it.                                                                                                                                                                                                                                                                                                                                                                            |
| 1970 | **A corrected hit goes back to its place**: it takes the order and the clock of the hit it corrects, through a chain of corrections to the first one. For the line, the list, the replay, the story and the recap's line. The pad and the TV keep their order: the pad's undo takes the last line of its list. So on a corrected bout the `#N` of the public page can differ from the pad's.                                                                                                                                                    |
| 1971 | **A bout that counts down** (each side starts at the cap) plays from cap to cap, and its score falls.                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Goals

- On a finished bout, one press plays the whole bout in 15 seconds or less, and ends on the printed result.
- One press sends one picture of it.
- The line and the list agree on each hit, in every bout.
- Nothing is added to the pages that are not a bout's.

## Non-goals

- A video file, sound, a speed setting, a replay on the TV or on the scoring pad, an address that starts the replay.
- The analysis of a bout: target zones, tempo, statistics.
- A picture of a live bout. A choice of pictures or of names.

## Anti-goals — it fails if any of these is true

- Somebody takes a score of the replay for the result: the page says Pause, and the winner's line stays.
- The replay ends on another score than the page printed.
- A live bout's score moves back on anybody's screen.
- The page of a live bout loads or runs anything more than today.
- The sentence is false, or laughs at the one who lost.

## Approaches

1. **The replay moves the `highlight` that exists.** Picked. One number already joins the line and the list; the replay is a clock that
   moves it, and the board reads the same point. No second state, no second line.
2. **A film of the bout made on the server.** A file that every app shows. It is heavy, it needs a video tool, and the operator left
   video out on 2026-12-23.
3. **A separate replay page.** More room, and an address of its own. It would be a second page for one bout, and the turning point is best
   seen beside the list.

For the picture, the recap's way is kept (ruling 1905): the phone draws it.

## The design

### A corrected hit goes back to its place (1970)

- One pure function on a subpath of `@myclash/types` (the API uses types, not ui): a row with `corrected_exchange_id` takes the time,
  the sequence and the clock of the first row of its chain; when a link is missing, of the furthest row found. A row with no
  original keeps its own. `versionsOf` in `packages/ui/src/team-show/places.ts`, which follows such chains for the TV, uses it.
- Callers: the bout's page, once, before the line and the list are built; the recap's read of the hits, which must read the voided
  rows and the column too, put the hits in their place, and drop the voided rows **before** it counts anything.
- `toExchangeRow`, which makes a row from the live channel, carries the column.
- Not inside `ascendingWithNumbers` or `buildUnifiedTimeline`: the pad uses them.

### The rounds and the numbers

- `buildBoutFlow` numbers the hits of the **whole** bout, then keeps those of the round it draws. A bout of one round does not
  change. The first mark of the axis is the first number drawn, and no longer a fixed 1.
- A closed round is drawn with **its own** end reason (its snapshot's), and the page's type of a snapshot gains the reasons it lacks.
- One pure function gives the replay its steps from the page's own rows. The rounds are the union, by number, of the snapshots and the
  current round (the deciding round is already in the snapshots). A step holds the round, the hit's number, the two scores and the
  rounds won so far; rests are steps of their own.
- **Can it play?** (1956, 1957) One function answers, for the button, the story and the line of the picture: completed, public, not
  given up; two points or more; each closed round's line ends on its snapshot; the last line ends on `redScore` and `blueScore`; the
  snapshots' winners add up to the rounds won. A round whose sheet and snapshot disagree plays nothing.

### The replay

- The clock owns its position. `beat = min(800 ms, 15 s / steps)`, one timer, in one hook. The line and the list are given the
  position through the props they have; what a mouse passes over does not reach the clock while it plays.
- **The line grows**: `BoutFlowChart` gets one more optional prop, "drawn up to this hit". The axes come from the whole round, so
  nothing jumps; what comes later is drawn faint. The pad and the TV pass nothing and do not change.
- **The board** shows the step through the same `ScoreNumeral`, with an identity of its own for each round of the replay and armed from its first
  paint (a page opened on a finished bout is never armed today). A score that goes back is a new count and does not slide (1814).
- **Races.** Rows are compared by content, never by list: a poll brings new lists that say the same. When a hit, a score, the status or
  the visibility changes, the replay stops, the page shows its result, and the picture is drawn again. A correction voids the old hit before it
  writes the new one, so for a moment the line and the score disagree: Play goes away and comes back.
- **A screen reader** hears Play or Pause. The sentence under the line, a live region, is silent while it plays (one more optional prop); a
  `role="status"` of the replay says the result at the end.

### The picture

- 1080 × 1350, made by the recap's tools: paper with red ink for a story, red with white ink for the line and the score. Each name is an
  entry of its own, winner first; the sentence, or the score as large as the recap's; the line, the winner's thick; the round and the
  weapon, the Event, "MyClash". No photo. A line that never moves (a bout of doubles) is drawn flat.
- What both pieces use moves to `lib/picture/` with no copy: the pen, the text boxes, `drawCard`, the making of the files, the share. The recap
  keeps its words and its faces. A file's name and the photo become the caller's.
- The button is "Share the picture" where the browser can share a file, else "Save the picture"; it says which only once the page is awake
  in the browser, because this page is first drawn by the server. The file is ready before the press. When it cannot be made the
  button goes away.

### The late part, the words and the weight

One part of the page, loaded by `next/dynamic` and only for a completed bout, holds the buttons, the clock, the picture and the words
of a namespace `replay` (English and French, never in the shared words). The names of the rounds come from the shared words. The small
changes in `packages/ui` do weigh on every page: the public app stays under its limit of 391 KiB. The gate knows one sentence of `replay` in each language, and a
browser test watches what a live bout's page asks for.

### The documents

`docs/ARCHITECTURE.md`: a section 31 and a line in §3.4 (a sixth movement: a press that plays). `DESIGN.md`: a shared bout is a poster
too, and the replay moves only by a press. `docs/design/web-public.md`; the guide's page for Fighters, both languages. The header of
`exchange-timeline.ts` says that the numbers can differ on a corrected bout.

## How we know it works (hard rule 10)

1. In a best of 3 the hit that the line lights in round 2 is the one the list lights. Red today.
2. A hit of the first minute, corrected twice after the end, stands at its place with its clock in the list, the line, the replay and the
   recap's line, and the time axis stays. Red today. The pad's list, its undo and the TV do not change.
3. The steps of a bout of 10 hits: the start, then ten steps, the last on the printed score; with a double, a card on points, an afterblow of
   each mode, a bout that counts down.
4. A best of 3 won 2–1 plays three rounds, once each, with two rests, and ends on the board's result. A series of duels too, with its last rest.
5. No Play: a live bout, a result put by hand, a bout given up with its score kept, a round whose sheet disagrees, a bout with one point or none.
6. 10 hits take about 8 seconds; 40 hits take 15 at most.
7. While it plays the board and the counter are the step's, the button says Pause, the winner's line stays. At the end the page is as before the press.
8. A press on the line stops it there; a mouse that crosses the list does not; Play goes on from there; a hidden tab pauses; leaving leaves no timer.
9. A poll that brings the same rows does not stop it; a correction does, and shows the new result. A bout reopened or hidden loses both buttons.
10. Each story of 1960 and 1961 with a bout that has it and one that just misses it: a tie broken by a card, a lead made by a card, a winner
    on the lower score, a 7–0, a bout that counts down, the last duel lost by the winner. The first true one wins. Both languages.
11. The picture is 1080 × 1350, winner first, holds two names of 60 letters whole, and its `alt` says every word. A draw says "Draw".
12. No picture: nobody fought, a double loss, a hidden bout, a live bout, a name that could not be read.
13. The bytes sent are the bytes drawn. No share door: it is saved. The server's page and the browser's first paint agree (no hydration error).
14. A live bout's page asks for none of the late part; the public app stays under 391 KiB; the gate knows a sentence of `replay` in each language.
15. With reduced motion the replay plays and nothing slides. The accessibility suite passes; the live region is silent during the replay and the result is
    said once at the end.
16. After the tools moved, the recap draws the same calls on its canvas as before, for every card.

## Slices — one commit each

1. A corrected hit goes back to its place, on the page and in the recap.
2. The numbers and the end of each round's line; the buttons of the rounds.
3. The steps, the story and "can it play?": pure.
4. The replay on the page, in its late part.
5. The tools move to `lib/picture/`; the bout's picture and its button.
6. The documents.

## Left to the builder

- Names of files, types and keys, and the exact words in the tone of the page.
- How the round's buttons look (the shared `SegmentedTabs` if it fits), and where the rest says "1–0 in rounds".
- How the picture's code is loaded late.

## Closing notes (2026-12-28)

What the build and its reviews changed, and why. The text above is as it was before the build; where the two differ, this part is right.

| #    | Ruling                                                                                                                                                                                                                                                                                         | Commits                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 1972 | **A comeback never starts from a score that the final one cannot follow without a number going down**, nor from one below 0. Boards 0–3, 0–2, 1–2, 2–2, 3–2 say "From 0–2 down to 3–2": only a card takes the 3 back to 2, and no sentence tells a card (1959).                                | `752058f9a`              |
| 1973 | **"Ahead from the first hit" speaks of the score, not of who struck first.** An afterblow worth more than the hit counts as the winner's.                                                                                                                                                      | `27a64c9e8`, `752058f9a` |
| 1974 | **A result put by hand with the same score plays.** The replay ends on the printed score, so nothing false is shown. 1957 said that every such result fails by itself; only one with another score does.                                                                                       | `27a64c9e8`              |
| 1975 | **"The loser has 0" means 0 or less.** So a bout that counts down to its normal end has no story: its loser always ends on 0.                                                                                                                                                                  | `27a64c9e8`              |
| 1976 | **"Back to the result" while a replay stands still**, in the place of the picture's button. A replay left on Pause showed a score of the past beside "Completed", which is the first anti-goal. The row has two places and never three, so a phone keeps no empty line for it.                 | `ee0d22cdc`, `5ce6e9a62` |
| 1977 | **A late part that does not load leaves the page as it is**, without Play, and is reported. The next opening asks for it again. The error took the whole page away, with the final score.                                                                                                      | `6a90cd552`              |
| 1978 | **The bout's summary gives the Event's name.** The page did not hold it, and reading the Event there took every page of the public app over its limit.                                                                                                                                         | `5ce6e9a62`              |
| 1979 | **The final score stands under the three sentences that do not say it, and the round whose line is drawn is named**: "Round 3: 3–0". A picture with no result tells nothing.                                                                                                                   | `5ce6e9a62`              |
| 1980 | **No picture of a bout given up at 0–0**, in points, in rounds or in duels: it would only show that somebody gave up. A 0–0 of doubles keeps its picture.                                                                                                                                      | `d1c74cb6e`              |
| 1981 | **A live bout's page changes too.** It has the right numbers from round 2 on, a line wiped as its board in the pause after a round that its doubles ended, and 2,859 bytes gzip more in its own scripts. It asks for no file of the late part, and shows no button.                            | `d5d6b3398`, `e9f0c1926` |
| 1982 | **A side's name goes with its side.** After a colour swap the page and the picture never put a name on the side of the other one, not for one paint, and not when the read of the names fails. A side whose name is not read yet has none: the page says "Fighter 2", and there is no picture. | `731835036`              |
| 1983 | **"Who scored" stands under the line and Play's row**, over the list of hits. Between the board and the line it took the big score off a phone's screen while the bout played, and "Back to the result" was 1,286 px under the board with five duels. It is 326 px.                            | `c7a30b896`              |

**Where the code differs from the text:**

- **A hidden bout** (1956). A bout reopened loses both buttons at once, and a hidden one does not. The live channel says nothing of a hiding, so an open
  page keeps what was public when it was opened. A new visitor gets "not found". A member of the club whose read says "hidden" loses both.
- **A round's button** stops the replay too, at the start of that round (1965 names the line and the list).
- **The line of the last round** (1961) stands on the picture when the winner won that round and also ends ahead on it. A duel lost by a ruling keeps its own
  points, and one that nobody fought has none: the scores of the rounds stand there.
- **"Draw"** is for a level score. A bout with no stored winner and 2–1 says neither "Draw" nor "Winner".
- **During a rest** the board shows the last score of the round that ended, and the rounds won change beside it.
- **A round with no hit** has a sentence of its own, "This round has no exchanges.", in a box as high as a line.
- **A wiped line.** A bout that its doubles ended as a draw is wiped on the line too, as on its board, and what its cards cost stays. The pad's result screen and
  the TV draw with the same builder, so they changed with it.
- **A bout from 1–5 to 7–6** takes nearly nine seconds, not eight: the start has a beat too.
- **"Was it fought?"** moved to `@myclash/types/was-fought`, since the page asks it as the server does.
- **Every page of the public app** is 269 bytes gzip heavier (400,102 to 400,371), nearly all of it the shared line. The corrections after the
  whole review took 20 bytes more (400,391), so the limit went from 391 to 392 KiB, as the operator had allowed. At the merge, main had it at 450 KiB (ruling 1887).

- **Under the line** the sentence said "Lead changes: 1", for "1 lead changes". Main had corrected the same fault with a word for one and a word for none
  ("1 lead change", "no lead change"): the merge keeps those.
- **The hit that the replay stands on** has an outline in the list. Its fill alone was hard to see.

**Known and left.**

- After a colour swap the channel brings the hits one after another, each with its new colour. For that moment the list and the line can put a hit on the
  other side; the names, the score and the winner are right. In the second live check this lasted less than a tenth of a second on a phone. On a network made very
  poor it lasted 3 to 9 seconds, and a picture sent then had a wrong line.
- The logo, the team page, the members and the weapons of a side come from a second read of the server. A swap between its two reads crosses them, with the right
  names, until the page reads the summary again.
- When a live Match of two teams ends, "Who scored" and Play come in above the list of hits, which goes down by about 400 px. The board does not move.
- A page that polls, because its channel is down, does not read the names again. When a side is given to somebody else meanwhile, it says "Fighter 2" until
  the channel is back or the page is opened again.
- The share window was tried in Chromium alone, with a double. A press on a real iPhone and on a real Android phone was never tried, nor were Safari and Firefox.
- When a finished bout opens and its late file does not come, Play stands there for less than a second and does nothing. The browser's console then holds one message
  about hydration.
- On its first load, a long series can show the strip from button 1 until the page is awake.
- Between the two halves of a correction the picture is the score alone, for a moment.
- A first version that is restored beside its live correction has the same place as it. The page and the recap can then put the two in another order.
- With an earlier double in its rows and the last one late, the TV's line is wiped from the earlier one, for a moment.
- A card can make a change of the lead that "The lead changed 4 times" counts. No word names the card.
- The names of weapons and Pools are the organiser's words, so a picture in French can say "Longsword".

For later, in the code: the reasons that wipe a board are written in two places (`priced-sheets.ts` of the API, `bout-flow.ts` of `packages/ui`), and could have one owner
in `@myclash/rules`. `scripts/e2e-server-api-stub.mjs` is at 399 lines of 400, so a new bout goes in `e2e-server-api-stub-replay.mjs`.
