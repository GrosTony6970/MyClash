# The ceremony screen: the referee presents the Fighters — design

Date: 2026-12-26. Status: approved by the operator on 2026-12-26 ("Yes design approved"), **built on
2026-12-27**. `docs/ARCHITECTURE.md` §29 says what the code does now; the closing notes at the end say where
it differs from this text. Second piece of the track "motion and moments" (the first is
`2026-12-25-motion-layer-design.md`). Rulings 1822 to 1849 belong to it; the ones taken here are in the two
tables below.

## In plain words

The Longsword final is next on Piste 1. The two Fighters stand at the edge, and the referee takes the
microphone. Today the big screen shows an empty 0–0 scoreboard at that moment.

After this work, the table referee presses "Present the Fighters" on the scoring pad, and then "Next" at
the rhythm of the voice. Each press is one step on the TV:

```text
 step 1                    step 2                    step 3                    step 4
 +--------------------+    +--------------------+    +--------------------+    +--------------------+
 | [photo]  Anna      |    | Chloé      [photo] |    | [photo]    [photo] |    | [photo] VS [photo] |
 |          Verdier   |    | Marchand           |    |         VS         |    |  7/8  won    8/8   |
 |          her school|    | her school         |    |  Anna       Chloé  |    |  #112 rank   #164  |
 |          her text  |    | her text           |    |  7/8 #112   8/8 ...|    |  5   medals  3     |
 | 7/8  #112  5  68%  |    | 8/8  #164  3  61%  |    |  met 3 times: 2–1  |    |  68% rate    61%   |
 +--------------------+    +--------------------+    +--------------------+    +--------------------+
     Present                   Next: Chloé               Next: VS                  Next: comparison

 The clock starts, at any step: the scoreboard.
```

The organiser chooses, for each Tournament, which bouts can be presented. A Fighter can write one short
line about themselves in their profile. The organiser can replace it or hide it for their Event.

For a team, the screen shows the team's logo and name, and a small photo and a name for each of its
Fighters.

## Why

The operator asked for "a bit of waou feature" and wrote: "For finals, referee present the fighter, on
the screen we could have in big a picture profile, the school, some stats.... And an animated 'Vs' and
the other fighter with same info and stats". The moment is for the hall: the people in the seats learn
who fights before the most important bouts of the day.

## How it works today

- **The TVs.** Three screens draw one bout with one component, `TVScoreboard` (`packages/ui`): the piste's
  TV (`/e/[eventSlug]/lice/[liceName]/display`), the bout's TV (`/e/[eventSlug]/match/[matchId]/display`),
  both in the public app, and the organiser's popup (`/display/[matchId]`) in the organisers' app. When a
  bout ends, the piste's TV keeps the winner's card some seconds, then shows the next bout of the piste: a
  0–0 scoreboard until its clock starts.
- **How a TV learns of a change.** `useLiveMatch` listens to the bout's row (`matches`) and the rows under
  it. Any change makes it read the bout again. A bout that the public may not see is polled instead (ruling 92), because the live channel is anonymous: every 10 s on the two public TVs, every 5 s on the popup.
- **What a TV holds of a side today:** the name, the club with its logo, the photo
  (`global_persons.photo_url`), or a team's name, logo and colour. `GET matches/:id/display`,
  `StaffService.getMatchDisplayPayload`.
- **The photo** is a square of 512 × 512, framed for a circle (`AvatarCropper.tsx`). It has no "hide"
  switch.
- **The numbers exist, and none is in the TV's payload:** the career (`getCareerForFighter`), the medals
  (counted in the browser, in `FighterStatsPanel.tsx`), the HEMA Ratings per weapon
  (`HemaRatingsService`), the past meetings (`HeadToHeadService.ofBout`).
- **The pad** has a place for a control that exists only before the start: `BlindOrdersButton`, between
  the header and the scoring columns of `MatchView`.
- **The profile** has a bio of up to 2000 characters. It is far too long for a TV.

## What the operator decided (2026-12-26)

| #    | Decision                                                                                                                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1822 | The table referee drives it, step by step, from the scoring pad. "A person step by step, the referee at the table (score keeper) does it."                                                                 |
| 1823 | The organiser chooses which bouts can be presented, for each Tournament: none, the final and the bronze bout, from the semi-finals, or from the quarter-finals.                                            |
| 1824 | The screen is direction A of the mockups, then C: each Fighter alone, both around the VS, then the comparison, line by line.                                                                               |
| 1825 | A small text for each Fighter. The Fighter writes it once in the profile, and it shows with no approval. The organiser sees the texts of the Event's Fighters, and can replace or hide one for that Event. |
| 1826 | The numbers: bouts won in this Tournament, HEMA Ratings rank for its weapon, medals, win rate. And how often the two met.                                                                                  |
| 1827 | A team is presented too, in the same four steps: its logo and name, the bouts it won, and a small photo and a name for each of its Fighters. No small text.                                                |
| 1828 | The bout remembers its step, on the server. Not a message that is lost, and not a separate page.                                                                                                           |
| 1846 | After the comparison of two teams whose blind orders are revealed, the main button brings back the scoreboard, with the two orders. The table then presses Start. (2026-12-27.)                            |

This gives the pad one new control. The rule "nothing of this track touches the pad's scoring screen"
stands for the rest: the scoring columns, the clock and the scoring presses do not change.

## Calls made by the designer (the operator may overturn each one)

| #    | Call                                                                                                                                                                                                                | Why                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1829 | **The start of the clock ends the presentation, whatever the step.** A bout that is not waiting for its start has no step, for good: a reset or a forfeit taken back does not bring it back.                        | The scoreboard is the TV's first job. Nobody has to remember to close it.                                               |
| 1830 | **A press with no network is refused, and the pad says so. It is never kept for later.** With no network the control is off, with one line that says why.                                                           | A press sent late would cover the scoreboard of a bout in play. Scoring never waits for the presentation (hard rule 3). |
| 1831 | **A new Tournament starts on "Final and bronze bout".** The setting is shown only for a Tournament whose format has a bracket.                                                                                      | The button does nothing until somebody presses it, and a hidden feature is never found.                                 |
| 1832 | **Red is presented first, then blue,** on every screen. Red's photo is on the side where that TV draws red, so a screen with swapped sides stays right.                                                             | The step is one for all the TVs of the bout. The scoreboard that follows has the same sides.                            |
| 1833 | **A number that does not exist is not drawn,** and no dash takes its place. A line of the comparison needs a value on both sides. With no line at all, step 4 keeps the picture of step 3.                          | A dash beside a name, in front of the hall, reads as a fault of the Fighter. Told to the operator, no objection.        |
| 1834 | **The win rate shows from 10 counted bouts.**                                                                                                                                                                       | After two bouts, "50%" says nothing. Told to the operator, no objection.                                                |
| 1835 | **The text has 80 characters, one line of typing with no line break,** and it is on the Fighter's own step only.                                                                                                    | 120 made four lines on the mockup and pushed the numbers to the edge.                                                   |
| 1836 | **No photo: the initials, large, in the side's colour.** A team with no logo gets its initials the same way.                                                                                                        | It is what the scoreboard does.                                                                                         |
| 1837 | **Saved photos stay at 512 × 512.** The photo is drawn as a square of about 38% of the screen's width at most.                                                                                                      | The same file is in long lists on phones. Larger files would make those pages heavier.                                  |
| 1838 | **A team's past meetings count this Tournament only,** and a team has no rank, no medals and no win rate. In step 4 the two teams' Fighters stand face to face, in the order of their numbers, under the bouts won. | A Team exists in one Tournament.                                                                                        |
| 1839 | **A team's Fighters are its named members in the order of their numbers, never the declared Order,** and Reserves are not shown.                                                                                    | With the blind line-up on, the Order is secret until the reveal.                                                        |
| 1840 | **The piste's TV goes to the bout that is presented,** also when another bout is planned before it on that piste. A bout in play always comes first.                                                                | Else the table presses, and the hall sees another bout.                                                                 |
| 1841 | **No automatic step.** The screen stays where it is until a press or the start of a bout.                                                                                                                           | 1822.                                                                                                                   |
| 1843 | **One presentation on a piste at a time.** A press on one bout ends the presentation of any other bout of that piste, and so does the start of a bout there.                                                        | A forgotten presentation would come back on the TV after each bout.                                                     |
| 1844 | **If the tablet loses the network during the presentation and the table starts the bout, the TV keeps the presentation until the tablet is back.** Then the scoreboard comes, with the score.                       | The TV cannot know. Without the presentation it would show a frozen 0–0 for that whole time, as today.                  |
| 1845 | **The presentation is a written exception to two motion rules:** its lines come in one after the other, and more than three of them may enter together.                                                             | It is a scene that a person drives, not a value that changed. He saw it on the mockups.                                 |
| 1842 | **The small text is not on the public profile.** It is on the TV, in the Fighter's own form and in the organiser's list.                                                                                            | It is written for the hall. The profile has its bio.                                                                    |

## Goals

- The table referee presents a final with four presses and no training: the button says what comes next.
- The whole hall reads the name, the school and the numbers from the back row.
- Every TV of the bout shows the same step, also one that is opened late, reloaded, or back from a network
  gap.
- The scoreboard comes back alone when the clock starts.

## Non-goals

- Music, sound, confetti, video, a voice, a countdown.
- A presentation of the referees, of a Pool, or of a podium after the final.
- A designer for the screen: no choice of numbers, colours or order per Event.
- A larger photo, or a second photo for the TV.
- A ceremony with no network between the tablet and the TV.
- The text in two languages.

## Anti-goals — it fails if any of these is true

- A scoreboard is hidden while the server knows that a bout is in play (1844 is the one case left).
- A press of the presentation delays, blocks or loses a scoring press, or the Start of a bout.
- The hall reads a dash, an empty box, a broken photo or a database id.
- The screen shows something that the public pages hide: an unpublished Tournament, a secret Order, a
  Fighter with no public page.
- The TV waits, blank or half drawn, after a press.

## Approaches

1. **The bout remembers its step (picked by the operator).** One small field on the bout. The TVs already
   watch the bout. A late or reloaded TV is right at once. Cost: one column, and one more reason for the
   TVs to read the bout again.
2. **A live message from the pad to the TVs, not kept.** Nothing is stored. A TV that reloads at the wrong
   moment stays on the wrong step, and the TVs listen with no login, so the channel would need its own
   protection against a stranger.
3. **A separate page for the presentation.** The scoreboard is not touched. Somebody changes the page of
   the TV before each final and changes it back after, in front of the hall.

For the look, three directions were shown as a clickable mockup: A "One at a time", B "Two halves", C "Face
to face". He chose A, then C. The files are in the operator's own folder, outside the repo
(`motion-tools/ceremony-mockups`, `ceremony-a-then-c.html`): the reference for the arrangement and the
proportions, not for the code.

## The design

### Which bouts

One pure function in `packages/types` answers "can this bout be presented?", from the Tournament's setting
and the bout's place. The API and the pad read its answer, and nothing else decides it. A losers' bout is presented only where the table names it.

| Setting                 | Single elimination            | Double elimination, second chance for gold                                         | Double elimination, second chance for bronze                                               |
| ----------------------- | ----------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Off                     | none                          | none                                                                               | none                                                                                       |
| Final and bronze bout   | the final, the bronze bout    | the grand final, its reset, the last bout of the losers' side (its loser is third) | the winners' final (it gives gold and silver), and the bronze bout when the format has one |
| From the semi-finals    | those, and the semi-finals    | those, and the winners' final                                                      | those, and the winners' semi-finals                                                        |
| From the quarter-finals | those, and the quarter-finals | those, and the winners' semi-finals                                                | those, and the winners' quarter-finals                                                     |

A Pool bout, a Swiss bout and a bout made by hand outside the bracket are never presented. `bracketToken` (`round-code.ts`) names a round but cannot tell the two modes apart, so the function also reads the mode and its bronze switch from the phase (`secondChanceTarget`, `bronzeMatch`) and the bout's position in its round. In single elimination the bronze bout is told from the final as `extractBronzeMatch` does. The screen's title line names it ("Longsword Open · Bronze bout"): today both
read "Final".

The setting is a column of the Tournament, not a part of its rules: changing it never touches the bouts'
copies of the rules, and it can be changed during the Event. It is in the Tournament's settings, on the
Tournament tab. It is not in the creation wizard.

### The step

`matches` gets one nullable field, the step: 1 red, 2 blue, 3 both, 4 the comparison. Null is "not
presented".

- **One rule, one owner (1829):** a bout whose status is not `scheduled` holds no step. A trigger on
  `matches` clears it, because the status has many writers (the clock, a late press, a forfeit, a reset).
  A reset clears it too, since the bout was not `scheduled` before it. The same trigger clears it when a side goes
  away (2026-12-27): a corrected semi-final empties the final, then fills it, and the presentation must not come back
  with no press.
- **One presentation on a piste (1843).** The press ends the others of its piste in the same write. The trigger that clears a started bout's step clears the piste's other steps too. A bout with no piste stands alone. No unique index: moving a bout to another piste must never fail because of a step. If two are left on one piste by such a move, the TV takes the one planned first.
- **The press names the step it wants,** not "one more". Two tablets that press together land on one of the
  two steps, and a press sent twice changes nothing.
- **The door:** one new route, for the people who may score this bout (`authorizeMatchScoring`), refused on
  an over Event. It refuses a bout that cannot be presented, that has started, that is locked, or that
  still waits for a Fighter.
- **The race "press against Start":** the write carries the condition "still `scheduled`" itself. If the
  Start won, the press is refused, the pad drops the control, and nothing shows on the TV.
- **The TV's own check:** it draws a step only when the bout's status is `scheduled`. The status and the step are on one row and come in one answer, so they agree. The clock is another request, which may fail alone: as soon as the TV reads a clock that runs, it draws the scoreboard, whatever the step.
- **It is not in the audit log.** It is no part of the bout's record.
- **The piste's TV finds the presented bout (1840)** with a read of its own: today's read stops at eight bouts, and the staff app's piste list uses it too and must not change.
- **A change of the setting** to one that leaves a presented bout out ends that presentation, and no other.
- **An Event that is over** presents nothing: "Stop" is refused there, so the TV must not stay in a presentation.

### The content

One new public read, beside the bout's display payload: `GET matches/:id/presentation`. Its door is the
same as the display's: a bout the reader may not see answers as an unknown one. A bout that cannot be
presented answers "nothing to show".

It gives, for each side, only what is drawn: the name in two parts, the club and its logo, the photo, the
text, and the numbers that exist. And how often the two met.

- **Bouts won in this Tournament:** "7 / 8", the bouts won out of the bouts fought, Pools and bracket
  together. A bout given by forfeit before it started is not counted, as in the past meetings (1740). A
  Fighter with no bout fought yet has no such number.
- **HEMA Ratings rank:** for the Tournament's weapon, through the one owner that matches a weapon to its
  ratings. Only for a Fighter linked by a HEMA Ratings number, and only when there is a rank.
- **Medals:** one count, the same as the public profile shows: the podium places on MyClash and the medals
  written on the profile, all weapons. The count moves from the browser component to a shared function, so
  that the profile and the TV cannot differ.
- **Win rate:** over all the counted bouts on MyClash, as the profile's "Global" tab, from 10 bouts.
- **Past meetings:** for two Fighters, `HeadToHeadService`'s count. That service answers nothing for a team, so two teams get a count of their own: the finished bouts between them in this Tournament. Zero meetings: the line is not drawn.
- **A Fighter whose profile the public cannot open** (or a Person linked to no Global Person) has the name,
  the club, the photo that the scoreboard would show, the organiser's text for this Event if there is one,
  and the bouts won in this Tournament. Nothing else.

**When it is read.** These are many reads, so the TV asks once per bout, as soon as it holds a bout that can
be presented and has not started, and not at each press. It asks again when a side of the bout changes, and
at every start of a presentation. The photos and the logos are loaded at the same time.

**The text is never an old one** (2026-12-27, after the review of the branch). The organiser can hide it at any
moment, so the TV draws a text only from an answer that it asked for after this presentation started. Until then, or
while that read fails, the step has the name, the photo, the club and the numbers. While a step is on the screen the TV
asks for the text every 10 seconds, so a hidden or a replaced text changes with no press and no movement.

**When it is not there.** If the read fails or is late, the step is drawn at once from what the scoreboard
already holds: the name, the club, the photo. The numbers and the text come in when they land. A photo that
does not load becomes the initials.

### The TV

The presentation is drawn by the three screens in the place of the scoreboard, from one component in
`packages/ui`. It comes through a slot of `TVScoreboard`, required, on its own subpath, as `TeamShowLines`
does: the root barrel must carry none of its code.

- **Ground:** the stage. Each solo step carries a wash of the side's colour, from the photo's edge to
  nothing at the middle. Side colours come from `sideStyle` and `legibleOn`, never from a corner token.
- **Type:** names and the VS in the display face, all the rest in the body face. The new sizes are keys of
  the stage type scale, by its written rule (the cap at 1920 px, the slope cap ÷ 19.2). They also cap
  against the height, so that a short, wide window cuts nothing.
- **Fit:** the four steps fit 1920 × 1080, 1280 × 720 and 1024 × 768 with nothing cut, for a long name
  (30 characters), a long club name and a text of 80 characters. A long name gets smaller or wraps; a name
  is never cut with "…" here.
- **Title line:** the Tournament and the round, at the top of every step.
- **Teams:** steps 1 and 2 show the logo, the name with its colour dot, the bouts won, and the Fighters in
  a row: a small photo or initials, and the name. A team has at most ten: two rows of five. Step 3 shows the two logos
  and names around the VS. Step 4 is 1838's.
- **The connection chip** of the scoreboard shows here on the same terms.
- **A bout hidden from the public** (a rehearsal on a draft Event) is polled, so a press takes some seconds to show. While such a bout can be presented and waits for its start, the TVs poll at 5 s, the shortest that `livePollMs` allows. On a public Event a press shows in under a second.
- **The words in the organisers' app:** the popup's page loads no word group of its own today, so the labels of the presentation go where both apps read them, or the route map (`admin-routes.ts`) names their group.
- **Words:** in the screen's language. Everything the hall reads is large; there is no small print.

**What moves.** A step is a change, so it moves. The motion rules of `DESIGN.md` hold, but for the exception of 1845, which is written there:

- step 1 and 2: the photo comes in from its side; the name, the school, the text and the numbers rise, one
  after the other;
- step 3: the two photos travel to their places, two thin blades in the sides' colours cut in from the
  edges and meet, and the VS is struck where they meet;
- step 4: the VS and the photos move up, and the lines come one by one.

No movement is longer than 420 ms and a step has settled within 1.2 s. After that nothing moves. "Back" and
the return to the scoreboard are still. A TV that opens, is reloaded, or comes back after a gap on a step already set draws it still (1815). A TV that is on, and that the presentation takes from another bout or from the waiting card (1840), plays the step's movement: for the hall it is the start. With "less motion" every step is drawn at once. Each keyframe and class is in
`packages/ui/src/motion.css`, with its row in `DESIGN.md` and its specimen on `/admin/design-system`. No
animation library.

### The pad

One control, between the header and the scoring columns, where the blind line-up has its button. It exists
only for a bout that can be presented, is not started, is not locked and has its two sides.

- Before the first press: "Present the Fighters" ("Present the teams").
- During: the step that the TV shows ("On the screen: Anna Verdier"), "Back", the next step by its name as
  the main button ("Next: Chloé Marchand", "Next: VS", "Next: comparison"), and "Stop", which brings the
  scoreboard back.
- On the last step the main button goes away, but for one case (1846): two teams with a blind line-up whose orders are
  revealed. There it says "Next: declared orders", sends the same as "Stop", and brings back the scoreboard, which shows
  the two orders until the Start. The Start of the clock is where it always is. After the Start the place of
  the control stays, empty, until the bout ends (2026-12-27): its going moves no button under the finger.
- The new step shows when the server has taken it. A press that fails says so beside the button, and the
  step stays as it was. With no answer the pad says that the server did not answer: it does not know what the hall sees.
- With no network: the buttons are off, with "The presentation needs the network."
- The Space bar and the other keys of the pad keep their work: none of them drives the presentation.
- 44 px targets, tokens only, no movement.

The pad's read of a bout says whether it can be presented and at which step it is. A tablet that opens or reloads the bout shows the right step. A pad has no live channel, so a second tablet that was already open can show an old step until it reads the bout again; its next press may send the TV to another step, and the press after it puts that right.

### The small text

- **The Fighter** has one field in the profile form, "Text for the big screen", with a count of the
  characters left and one line that says where it is shown and that an organiser can change it.
- **The organiser** has a list on the Event's Participants page: the Fighters of the Tournaments that can be
  presented, each with the text that the TV will show, and where it comes from (the profile, or this Event).
  For each, "Change for this Event", "Hide" and "Use the profile's text". It is the Event's own: it never
  writes the profile. A Fighter with no account gets a text this way too.
- **Stored** on the Event's Person: a text of its own, or "hidden". With neither, the profile's text is
  read at that moment, so a later change by the Fighter shows, unless the organiser wrote one.
- Who may change it: the roles that may edit the Event's Persons. It is refused on an archived Event. The
  organiser's change is in the audit log.
- The text is shown as text, never as markup. Line breaks are refused, spaces at the ends are cut.

### Personal data

- The text is new personal data that the public sees. The privacy policy says it, in both languages, with
  who can read it and who can change it. Its version is bumped, so everyone is asked to accept it
  (`packages/types/src/legal.ts`). The operator was told on 2026-12-26.
- An erased account loses the profile's text, and the texts of the Events' Persons that a deletion reaches today: the ones that account claimed, and the linked ones that carry its address (`erasure-reach.ts`). The reach does not change. Another Person's text goes when the organiser removes it, or with the Person.
- The person's own export carries both. The Event archive holds the Event's text, so a restored Event shows what it showed; it is not one of the `personal` columns, which are left out of the file. A
  merge of two profiles keeps the text of the profile that is kept, or the other's when it has none.
- Both columns stay out of every other public read. No RLS rule is added (hard rule 4): the API reads them.
  The bout's step is on `matches`, which the public may already read.

### The weight

The public app has about 825 bytes left of its budget, and each of its pages carries the whole public
dictionary. So: the component is on a subpath that only the TV routes load; in the public app, the numbers reuse the labels that the profile already has; and new words for the public app are counted one by one. If the budget still
goes over, stop and ask the operator. Do not raise it.

### The documents

`ARCHITECTURE.md` (the step, the read, the text, the setting, §3.4), `DESIGN.md`, `display-kiosk.md` (the
presentation, and "What moves"), `web-staff.md` (the control), `myclash.md` (for the organiser and for the
Fighter), the organiser guide, `HIERARCHY.md` (one word: **Presentation**, "the steps on the big screen that
introduce the two sides of a bout before its start"), and the register of rulings.

## How we know it works (hard rule 10)

Each line is a test that goes red when the behaviour is removed.

- The function "can be presented" over each setting, for a bracket of 4, 8 and 16 and a double elimination in its two modes, with and without its reset and its bronze bout, with the bronze bout, a Pool bout, a Swiss bout and a play-in.
- The route: a scorekeeper of the piste may press; a stranger, a desk login and another Event's login may
  not; a started, locked, half-empty or not presentable bout is refused.
- The database: a write that starts a bout clears its step; a reset does not bring it back; a step on a
  started bout is not kept, whoever writes it.
- A press that lands after the Start changes nothing. A press on one bout ends the other presentation of the piste; so does the start of another bout there.
- The public read: a hidden bout answers as an unknown one; a Fighter with no public page has no rank, no
  medals, no rate and no profile text; no id, no email and no bio is in the answer.
- The select strings of the new reads name each column they use.
- The numbers: 0 bouts, 9 and 10 bouts, no rank, a forfeit before the start, a medal of each kind. The
  profile's medal count and the TV's come from one function.
- The text: 80 characters pass and 81 do not; a line break is refused; the organiser's text wins; "hidden"
  shows nothing; "use the profile's" brings it back; the profile itself is never changed; `<b>` is shown as
  typed.
- With a blind line-up, the answer holds the members by number and nothing of the Order.
- On the TV, in a browser: each step shows what it must; the start of the clock brings the scoreboard; a
  reload on step 2 shows step 2, still; a failed read still shows the names; a broken photo shows the
  initials; swapped sides put blue on the left and still present red first.
- Fit and contrast, in a browser: the four steps at the three sizes above, with the longest texts, for individuals and for a team of ten. Nothing is cut and nothing overlaps.
- "Less motion": no animation runs after a press.
- The piste's TV shows a presented bout before an earlier planned one, and a bout in play before both.
- The pad: with no network the control is off and Start, a hit and a card work; a refused press keeps the
  step; the control is gone at the tap on Start, before the server answers.
- The offline tests of hard rule 3 pass, on the stack too (`tests/e2e` 06, 08 and 40).
- Erasure, export, archive and merge each carry or drop the text as written above.
- `pnpm perf:bundle` passes with no budget changed.
- A walk on the isolated stack, from the pad to the three TVs, with a film of each step for the operator.

## Slices — one commit each

1. The setting, the step, the rule "started: no step", "can be presented", and the pad's route.
2. The small text: columns, the Fighter's field, the organiser's list, personal data and the policy.
3. The public read and its numbers, with the shared medal count.
4. The TV for two Fighters: the four steps, their movement, the piste's TV rule. A step is set by a test, not by hand.
5. The TV for two teams.
6. The setting on the Tournament's page, and the pad's control.
7. The documents, the films.

The organiser and the Fighter see the small text's fields from slice 2, and nothing else before slice 6: until
then nobody can press.

## Left to the builder

- The names of the columns, the routes and the components; the exact words, in English and in French.
- Where the organiser's list sits on the Participants page, as a panel or a tab.
- How the photos travel between steps 2 and 3 (`useGlide` or the browser's view transitions).
- The exact stage sizes, inside the fit rule.

## Closing notes (2026-12-27)

What the build and its reviews changed, and why:

- **A hidden text is never drawn from an old answer.** The TV reads the two sides long before the first press.
  "Hide" is the only protection of a text that nobody approves, so the text waits for an answer asked after the
  presentation started, and the TV asks again every ten seconds while a step is on the screen. A text that lands
  after the numbers can be read goes under them: nothing moves.
- **A bout that loses a side loses its step**, in the database. A corrected semi-final empties the final and fills
  it again, and the TV would have gone back to the comparison with no press. The referee presses again.
- **An Event that is over presents nothing.** "Stop" is refused there, so a TV could not have left the presentation.
- **Only a failure that passes holds the step** (no answer, 408, 429, 5xx). A refusal ends it: the public may not
  see this bout any more. The hold has no time limit, because the TV cannot know better.
- **The control's place on the pad stays, empty, until the bout ends.** "End match" stands under the clock's large
  button, and came under the finger after the Start, and again after the first halt.
- **An older read of the pad loses its step alone.** It can carry a Start that the server took.
- **After the comparison, a team bout with a revealed blind line-up has one more button** (ruling 1846, the
  operator): it brings back the scoreboard with the two orders, which the presentation had covered.
- **"This is not me" clears the profile's text.** It would have been read in a hall under the name of somebody who
  left the profile.
- **The rankings of decided Tournaments and the HEMA Ratings rank are kept ten minutes** by the API. A corrected
  result of an old Tournament can show that late in the medals and the win rate.
- **In step 4 the Slot's number stands between the names of two teams.** The lines are sorted by it, and it is not
  the secret Order. In step 3 a team shows its bouts won.
- **The piste's TV also listens to the bout it shows.** A bout moved to another piste stayed on the old piste's TV;
  that was older than this work, and a presented final made it visible.
- **"Our terms have been updated" shows on no big screen**: the new policy version of this work would have put it
  in front of the hall.
- The public app's bundle budget went from 390 to 391 KiB, with the operator's agreement.

Known and left: a job that ends an Event at night tells no TV, which learns of it at its next read; the row of the
blind line-up's "Orders" button still goes at the Start; a second tablet shows an old step until it reads the bout again.
