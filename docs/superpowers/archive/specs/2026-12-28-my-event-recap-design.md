# The "My Event" recap: five cards a person shares as a picture — design

Date: 2026-12-28. Status: approved by the operator on 2026-12-28 ("Yes, I approve the design"), **built the same day**.
`docs/ARCHITECTURE.md` §30 says what the code does now; the closing notes at the end say where it differs from this
text. Third piece of the track "motion and moments" (the first two: `2026-12-25-motion-layer-design.md` and
`2026-12-26-ceremony-screen-design.md`). Rulings 1900 to 1949 belong to it: those of the design are in the two tables
below, and those of the build, from 1930, in the closing notes.

## In plain words

Léa fenced all weekend. On Sunday at 19:00 she is on the train. All her Tournaments are over, so her page for the
Event has a new tab, "Recap". She swipes through five cards: her weekend, her place, her best win, her best number,
the people she met. She taps "Share" under one of them. Her phone's own share window opens with a picture, and she
sends it to her club.

On Monday at 09:00 everybody who did something at the Event gets one message: "Your recap is ready".

```text
 1 the cover         2 the places        3 the best win      4 the best number   5 the people
 +---------------+   +---------------+   +---------------+   +---------------+   +---------------+
 | Open des Deux |   | Longsword     |   | Best win      |   | Points scored |   | Across the    |
 | Rives  (photo)|   |               |   |               |   |               |   | piste         |
 |               |   |  12th         |   |  7–2          |   |  29           |   |  7            |
 | Léa           |   |  of 42        |   |  Pool 3       |   |  in seven     |   |  opponents,   |
 | Fontaine      |   |  Fighters     |   |  ___|‾‾‾|‾‾   |   |  bouts        |   |  5 first time |
 | red           |   | red           |   | paper         |   | ink           |   | red           |
 +---------------+   +---------------+   +---------------+   +---------------+   +---------------+
```

Anna did not fight. She refereed 34 bouts, and her cards say so. Tom fought in a team, and his cards name his
teammates. Paul followed two Workshops, Iris taught them. Each of them gets the cards that are true for them.

## Why

The operator asked for "a bit of waou feature". Asked what Léa should do on the train, he chose: **"She smiles and
posts it"**. The recap is a souvenir, made to be shown. Her friends see the Event, and MyClash, in the picture. It is
not a coach, and it is not a diary.

## How it works today

- **The Event's page in the personal space** (`/me/events/[eventSlug]`) has the tabs Overview, Schedule, Workshops and,
  when there are any, Photos. One list gives them to the strip and to the sidebar (`components/me/hub-tabs.ts`).
  After the Event it still shows a timetable of what is over.
- **Share sends an address only** (`lib/share-link.ts`). Nothing in the repo makes a picture to share. The one canvas of
  the public app crops a profile photo (`AvatarCropper.tsx`).
- **The photo** of a profile is served from the app's own address (`/storage/v1/...`), so a canvas may draw it and
  still give its picture back.
- **When things end.** A Tournament completes by itself when the last part of its format is over
  (`TournamentCompletionService`). An Event completes at 06:00 after its last day, on its own clock
  (`eventOpenWindow`), or by the organiser's hand.
- **Messages.** Each Tournament that completes sends "results published" to its Fighters who have an account. A referee
  or a Workshop's participant gets nothing.
- **The facts exist, each with its owner:**

| Fact                              | Owner                                                              |
| --------------------------------- | ------------------------------------------------------------------ |
| The place of a Fighter or a team  | `TournamentPlacementService.getTournamentPlacements`               |
| Who won a bout                    | `boutOutcomes` (`@myclash/rules`)                                  |
| Which team bouts a member fought  | `boutsFoughtBy` (`modules/teams/fought-bouts.ts`)                  |
| Who refereed which bout           | `refereesOfBouts` (`modules/matches/referees-of-bouts.ts`)         |
| What an Exchange is worth         | `exchangeDeltas` (`@myclash/rules`)                                |
| The line of a score               | `buildBoutFlow` (`packages/ui/src/utils/bout-flow.ts`)             |
| A board to print, duels included  | `boardOf` (`@myclash/types/screen-board`)                          |
| What a person may see of an Event | `visibleTournaments`, `readableEvents` (used by `MeEventsService`) |
| Keeping an answer some minutes    | `KeptAnswers` (`modules/presentation/kept-answers.ts`)             |

## What the operator decided (2026-12-27 and 28; 1925 and 1926 after the check against the code, 1929 during the build)

| #    | Decision                                                                                                                                                                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1900 | The recap is a souvenir to post. Every card finds something good to say.                                                                                                                            |
| 1901 | Everybody who did something at the Event gets one: Fighters, team Fighters, referees, people of the Workshops.                                                                                      |
| 1902 | A person who lost is never named. A name shows only where it costs that person nothing (a teammate, an instructor).                                                                                 |
| 1903 | The look is C, "the poster": one flat colour for each card, and a number that fills it.                                                                                                             |
| 1904 | The place is always shown, the last one too. (The designer had proposed the top half only.)                                                                                                         |
| 1905 | The phone draws the picture. What she sees is what she sends.                                                                                                                                       |
| 1906 | One message each, on Monday morning at 09:00. (The designer had proposed Sunday, when each person's part ends.)                                                                                     |
| 1907 | The recap itself is there as soon as her own part is over, on Sunday too.                                                                                                                           |
| 1908 | A Recap tab and a banner; one card shared at a time; only she can open it; nothing is stored; two Tournaments on one card; five cards at most; nothing moves by itself.                             |
| 1925 | A Fighter who withdrew hurt has a recap like everybody. A disqualified Fighter has a quiet one: no message, and no card of that place. What that person did elsewhere at the Event keeps its cards. |
| 1926 | The table has its own words: "34 bouts at the table", and "34 bouts refereed" for the others. Somebody who did both sees one total, "in the crew", with the two counts under it.                    |
| 1929 | The members of a disqualified team are treated as a disqualified Fighter is (1925). "The same as Hugo".                                                                                             |

Mockups he chose from: `C:\Users\Tony\.claude\plans\motion-tools\recap-mockups\` (look C is the reference for every
size and place on a card).

## Calls made by the designer (the operator may overturn each one)

| #    | Call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1909 | **An instructor has a recap too**: Iris taught two Workshops. The mockups forgot her; ruling 1901 includes her.                                                                                                                                                                                                                                                                                                                                                                                                         |
| 1910 | **No recap for a cover alone.** Somebody who registered and did nothing has no tab, no banner and no message.                                                                                                                                                                                                                                                                                                                                                                                                           |
| 1911 | **"Her part is over"** means: every Tournament she is in is completed; every bout she has a duty on is completed or voided, or its Tournament is completed (a Swiss phase finished early leaves bouts nobody fights); every Workshop session she follows or teaches has ended. A completed or archived Event is over for everybody. **"In" a Tournament** is a Registration that is registered or checked in, or one that has a fought bout, whatever became of it since. A place on a waiting list holds nothing back. |
| 1912 | **A Workshop counts when she was there**: a confirmed seat in a session that was not cancelled; and when an instructor or organiser ticked somebody by hand in that session (`check_in_source` `hand`), her own tick. A tick of the arrival desk proves nothing about a Sunday Workshop, so it never takes a card away. A session with no end time ends after the length of its Workshop, and with neither it ends with the Event.                                                                                      |
| 1913 | **The message is for standard Events only.** A club's weekly night has a recap and sends no message, or everybody would get one each week. A draft or test Event sends none. An Event that is already archived on Monday sends it: the last day decides, not the status.                                                                                                                                                                                                                                                |
| 1914 | **The message has its own switch,** "Your recap", on by default. It follows the rule of every notice: a push, or an email to a person with no phone alert.                                                                                                                                                                                                                                                                                                                                                              |
| 1915 | **The best win** is the win of the furthest bracket round; with none, the Pool or Swiss win with the largest margin. A win because the other Fighter gave up or was put out (`GIVEN_UP_REASONS`), before the Start or after, is never it and is in no run of wins. A result put by hand after a fought bout counts. No win: no card.                                                                                                                                                                                    |
| 1916 | **The best number** is the first of this list that is true: three wins in a row or more; else the points she scored, with the fastest hit when it came within ten seconds of the start. The fastest hit is said only of a bout whose Exchanges hold different clock times: some tables score with the clock stopped. No point scored: no card.                                                                                                                                                                          |
| 1917 | **"For the first time on MyClash"**: she may have fenced them for ten years elsewhere, so the card says where it looked. It counts opponents with a profile whom she never met in an earlier finished bout of a public Event. When one opponent has no profile, the card gives the number of opponents and leaves "for the first time" out. Numbers and clubs, no names.                                                                                                                                                |
| 1918 | **Never on a card:** a defeat, a double, a penalty card, a forfeit, a protest, a HEMA Ratings number, an email.                                                                                                                                                                                                                                                                                                                                                                                                         |
| 1919 | **The picture alone is sent,** with no address beside it: many apps drop one of the two. The Event's name and "MyClash" are printed on every card.                                                                                                                                                                                                                                                                                                                                                                      |
| 1920 | **The picture is 1080 × 1350.** It fits a feed and a chat, and a story with a margin.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 1921 | **The rankings are kept ten minutes,** as for the big screen (§29.3): on Monday at 09:00 everybody opens the recap at once. A ranking is kept when its Tournament is decided, and also when it is completed without being decided (ended by hand, or with its Event). A corrected result can show ten minutes late there; on a recap it shows at the next opening (1941).                                                                                                                                               |
| 1922 | **A part that cannot be read is left out and reported**, never guessed. When the places cannot be read the page says "This part could not load" with Try again, because a recap with no place would look like a wrong one.                                                                                                                                                                                                                                                                                              |
| 1923 | **Time at the piste** is the time from the start to the end of each bout, overlaps counted once; a bout that lasted more than two hours was left open and is not counted. Under 30 minutes in all: no card.                                                                                                                                                                                                                                                                                                             |
| 1924 | **`DESIGN.md` gets one exception in writing**: a shared card is a poster and may be all red. The page around it keeps the rule of one accent.                                                                                                                                                                                                                                                                                                                                                                           |
| 1927 | **A recap can go away and come back.** Léa's is ready on Saturday, and she then books a Sunday Workshop: the tab goes, and returns when the Workshop has ended. Nothing is stored (1908), so nothing remembers that it was shown.                                                                                                                                                                                                                                                                                       |
| 1928 | **A message that failed is sent again** at the next hour of the window. Today a failed notice keeps its place in the queue and blocks the next one.                                                                                                                                                                                                                                                                                                                                                                     |

## Goals

- Every person with a part in an Event finds, on the day their part ends, one to five true cards about it.
- One tap from a card to the phone's share window, with the picture in it.
- The picture is the card on the screen, pixel for pixel.
- Nothing is added to the weight of the other pages, but the words of the tab, the banner and the switch.

## Non-goals

- A public page or address of a recap. A preview of a link in a chat.
- A recap of a season, of a club or of an Event for its organiser.
- A choice of colours, a text of her own on a card, Event photos on a card.
- A recap for a person with no account, or for a volunteer who holds a staff code.
- Movement on a card, sound, a video. The picture of a bout (piece 4).
- Any AI.

## Anti-goals — it fails if any of these is true

- A card says something false, or something she would be ashamed of beyond her place.
- A person who lost is recognised by name on somebody else's picture.
- The text of a card leaves its frame with a long name.
- The picture comes out in Georgia because the fonts were not ready.
- The scoring slows down on Sunday evening because people read their recaps.
- A person gets two messages, or one about an Event they did nothing at.

## Approaches

Three ways were shown to the operator, for how the picture is made.

1. **The phone draws it on a canvas.** Picked (1905). One drawing serves the screen and the picture. No library, no
   work for the server, nothing at a public address. The cost: each line of text is placed by our own code.
2. **The server draws it.** The same picture on every phone, and a link could show it. It needs a library, it would
   draw hundreds of pictures while the finals run, and each picture needs a public address.
3. **A web page, and a library that photographs it.** The easiest cards to write. It weighs on the phone, and such
   libraries lose fonts on an iPhone, so the picture can differ from the screen.

## The design

### The cards

A recap is the cover and up to four more. The four are taken from this list, in this order, the first ones that are
true. So a Fighter who also refereed has her refereeing, and loses the last card.

| Order | Card             | For whom        | The number                                    | The lines                                                                                                     |
| ----- | ---------------- | --------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| –     | **Cover**        | everybody       | –                                             | Event, dates, photo or initials, name, what she did in a few words, club                                      |
| 1     | **Places**       | Fighters, teams | Her best place: "12th"                        | "of 42 Fighters"; how far she went; each other Tournament on one line. A team: its name                       |
| 2     | **Best win**     | Fighters, teams | The score, hers first: "7–2"                  | The Pool or the round, and the day; the line of the score                                                     |
| 3     | **Refereed**     | the crew        | The bouts: "34"                               | "bouts refereed", "bouts at the table", or "bouts in the crew" with the two counts (1926); on how many pistes |
| 4     | **Taught**       | instructors     | The Workshops she taught: "2"                 | Each title; how many people followed them                                                                     |
| 5     | **Workshops**    | participants    | The Workshops she followed: "2"               | Each title with its instructors                                                                               |
| 6     | **Teammates**    | team Fighters   | How many in the team: "4"                     | Each name: the Slots by number, then the Reserves; hers is always one of them                                 |
| 7     | **Best number**  | Fighters        | See 1916: "4" or "29"                         | "wins in a row", or "points in seven bouts" and the fastest hit                                               |
| 8     | **People met**   | Fighters        | Her opponents: "7"                            | How many for the first time; up to three clubs, the most met first                                            |
| 9     | **At the piste** | referees        | "5 h 10"                                      | "so that others could fight"                                                                                  |
| 10    | **The final**    | referees        | The finals and bronze bouts she refereed: "1" | Which weapon and when                                                                                         |
| 11    | **Thank you**    | the crew        | The Fighters of those bouts: "61"             | "Fighters could fight because of you"                                                                         |
| 12    | **Practice**     | participants    | The length of the sessions: "3 h 30"          | How many other people were there                                                                              |

- **Places.** One to three is a medal, and the card is gold (`gold` with ink on it, never small gold text). With two
  Tournaments the best place is the large one; equal places take the one with more entrants. Without a place (a
  Tournament that ended by hand before its last part) the card says how far she went, and with neither it is left out.
- **How far she went:** the furthest bracket round she fought in, counted from the end of the bracket (1930), by its usual name; else "In the Pools" or "In the Swiss
  rounds".
- **Best win of a team:** the team's bout, by the same rule, among those the member fought. The other team is not
  named.
- **The line of the score** is drawn by `buildBoutFlow`. The bout's rows come with the answer, with her side always
  red and no id of either. It is left out when the bout has several rounds or duels (its card shows the
  rounds or duels won), and when its last point is not the printed score (a result put by hand).
- **The table** is the system role `arbitre_table`. Every other role, one the organiser made included, is "refereed".
- **A disqualified Fighter** (1925): the places card leaves that Tournament out, with how far that person went in it. The
  other cards keep their rules.
- **Points scored** are priced by `exchangeDeltas` with the Tournament's afterblow mode and unit; voided Exchanges are left
  out. In a team Tournament there is no best number: the points are the team's.
- **A bout counts** when it is completed. A forfeit before the Start is not fought (as ruling 1740).

### What the server answers

- **`GET me/events/:eventId/recap`**, for the signed-in person only: `{ ready: false }`, or `{ ready: true, event, person,
cards }`. A card is its kind and its values (numbers, names, instants, codes), never a finished sentence: the words are
  the page's, in her language. Only what the public can see counts: a Tournament, a
  Workshop or an Event that is a draft, and a test Event, are left out, for an organiser too. An Event she has no tie to answers like an unknown one, 404.
- **`GET me/events` says, for each Event, whether a recap is ready**, for the tab and the banner. This is the cheap
  question ("did she do something, and is it over?"), asked for all her Events together and with no ranking read.
- **One module, `modules/recap/`**, with one owner for that cheap question. The tab, the recap and the message ask it,
  so that the message never opens an empty page.
- **The kept rankings** move out of `PresentationNumbersService` to a keeper in `TournamentPlacementModule`, which both
  use (nothing may import the presentation's module). It holds what 1921 says, in the memory of the one API process; the
  worker sends the message with no ranking.
- **No cycle:** `MeModule` imports the leaf that holds the cheap question, never the recap's own module. No read of
  `MeEventsService` moves.
- Nothing is written, and no table is added.

### The page

- **`/me/events/[eventSlug]/recap`**, a tab "Recap" after Overview, only while `ready` is true. The Overview shows a banner
  "Your weekend in cards" above everything else, a link to it. An Event of one day says "Your day in cards".
- The cards stand in one row that scrolls sideways and stops at each card, with dots, and arrow keys and two buttons
  on a computer. Under the row, one button acts on the card in view.
- **Each card is an `<img>`** made from the canvas, so a long press on a phone also offers to save it. Its `alt` says every
  word of the card.
- **The button:** "Share" when the browser can share a file (`navigator.canShare({ files })`), else "Save the picture". The
  picture is ready before the tap: Safari refuses a share that starts after a wait. A closed share window is no
  fault. A share that fails for another reason falls back to saving, and says so.
- Before the pictures are ready each card shows its own colour, empty. Nothing jumps.
- With no network the tab shows the usual "could not load" with Try again.

### The drawing

- One module draws a card on a canvas of 1080 × 1350: `drawCard(ctx, face, inks, fonts, portrait)`. It knows no React and no network.
- **The inks come from the tokens** (`accent`, `foreground`, `background`, `gold`), read from the root of the page and not from the
  personal space, whose accent is blue. The order is fixed: red, red, paper, ink, red; a medal is gold.
- **The fonts are asked for before the first drawing** (`document.fonts.load`, with the text itself, so that the right
  subset comes): Fraunces for the name, the number and the sentence, Geist for the rest. Only the real families are
  asked for, never the look-alike "Fallback" faces that `next/font` adds to the stack, and an empty answer counts as a
  failure. If a font does not come in five seconds the page says that the pictures could not be made, with Try again.
- **A name that Fraunces does not hold** (Cyrillic, Greek) is drawn in Geist, or in the phone's own font when Geist lacks
  it too, as on the pages.
- **Every text has a box.** It shrinks to a smallest size, then breaks in two lines, then ends with "…". One helper does
  it for all of them.
- **The photo** is cut to the circle of the mockup. An organiser's import can hold a photo of another site, and such a
  photo would lock the canvas: it is asked for with `crossOrigin`, and the initials stand there when there is none, when
  it does not load, or when its site refuses.
- **Languages.** The card is in the language of the page. French writes "1re", "12e" and « 12e sur 42 »; the sentence never
  depends on the person's gender.

### The message

- An hourly job finds the standard, public Events whose last day was yesterday on their own clock, where it is between
  09:00 and 12:00 now. The last day decides, so an Event completed, reopened or archived by hand is handled. The three
  hours let a restarted worker catch up. It sends one notice of a new kind, `recap_ready`, to each account with a recap,
  but to nobody who was disqualified in a Tournament of the Event (1925).
- Its id names the Event and the account, and a sent notice is remembered for a day, so the three hours never send it twice.
  A held notice that **failed** is sent again (1928). An organiser who moves the last day after the message may cause a second
  one; that is accepted.
- Who gets it is decided as it is queued, the bar of the public Event included: a notice dropped at the moment of sending
  would keep its id for a day.
- The words follow the two-language rule (ruling 202): the title is « Votre récap est prêt / Your recap is ready », and
  the text « Open des Deux Rives en quelques cartes, à partager. », then the same in English. It opens the recap page.
- Its switch is a new column of `notification_preferences`, `recap_ready`, true by default (one migration, the number taken
  when it lands). It joins `PREFERENCE_TOGGLE_COLUMNS`, `NotificationsService` and its DTO, the generated API schema and the
  settings page. The export and the erasure read the whole table, so nothing changes there. The new kind joins the lists
  that name every kind (`WANTED`, `CHECKS`, `KINDS`).

### Personal data

Nothing new is stored but the switch. The recap reads what the personal space and the public pages already show her. The
picture is made on her phone and leaves it by her own hand. A teammate and an instructor are named, as on the public pages;
an opponent never is. The privacy policy stays as it is (the operator, 2026-12-28).

### The weight

The public site's words are in every page, and 393 bytes of its budget are left (2026-12-27). So the recap's words are a
namespace of their own. The recap page loads it in a client module of its own, which makes a translator of these words
for the cards alone. There is no second `I18nProvider`: a nested one replaces the words above it. The namespace joins the full dictionary, which the key sweep reads, and not `surfaces/public.ts`. The drawing
code is in that route too. Only the words of the tab, the banner and the switch are shared. If they do not fit, the
operator is asked before the limit is raised.

### The documents

`docs/ARCHITECTURE.md` gets a section on the recap and a line in §11ter.2; `DESIGN.md` the exception of 1924;
`docs/design/web-public.md` the page; `myclash.md` the feature; the organiser's guide one sentence in the chapter on what
happens after the Event, in both languages if the guide has both.

## How we know it works (hard rule 10)

**The facts (API tests)**

1. A Fighter with one Tournament over and one running has no recap; when the second completes she has one.
2. A referee whose last bout is not over has none, and gets it when that bout ends. A voided bout does not hold it back, nor
   a bout left unfought in a completed Tournament. A place on a waiting list holds nothing back.
3. A completed Event gives a recap to everybody who did something, whatever is left open.
4. Somebody registered who fought nothing, refereed nothing and followed nothing has no recap, no tab and no message.
5. The place on the card is the one of the Tournament's final ranking, the last one included, for a Fighter and for a team.
6. A bracket win is chosen before a Pool win with a larger margin; a win by forfeit or by the other's black card is never
   chosen, before the Start or after it; no win gives no card.
7. The points equal the sum of `exchangeDeltas` in a deductive Tournament, a full one, and one scored by venues.
8. No answer holds the name or an id of an opponent. The test searches the whole answer.
9. A bout refereed in two roles counts once; a bout left open overnight adds no time.
10. A Workshop where others were ticked by hand and she was not is left out; one where only the desk ticked counts.
11. Five cards at most, in the order of the table, for a person who did everything.
12. A stranger's token and no token get nothing of hers; a hidden Tournament is in no card.
13. Two hundred recaps of one Event read each Tournament's ranking once, also for a Tournament completed undecided.
14. A ranking that fails to load answers an error, and is not kept.
15. A Fighter who withdrew after five bouts has a recap and the message. A disqualified one has a recap without that place,
    and no message, whatever else that person did.
16. A crew member with bouts at the table only, on the piste only, and both, reads the right words and counts.
17. "For the first time" is absent when one opponent has no profile; the fastest hit is absent when every Exchange of the
    bout has the same clock time.
18. The line of the score ends on the printed score, or is absent.

**The picture (browser tests, stubbed API)**

19. Each kind of card is drawn, in English and in French: every text stays in its box and apart from the others, and each
    ground has its own ink. No picture is compared with an approved one.
20. The picture given to the share window is 1080 × 1350 and is the one on the screen (same bytes).
21. A name of 60 letters, an Event name of 90 and a club of 60 stay inside their boxes; a Cyrillic name is drawn whole.
22. With the fonts refused, no picture is made and the page says so.
23. With no photo, a photo that fails, and a photo of another site that refuses, the initials stand in the circle and the
    picture is still made.
24. "Share" gives a file; a browser that cannot share files says "Save the picture" and saves one; a closed window shows no
    error.
25. The page passes the accessibility suite, works with the keyboard, and every card's `alt` holds its number and its name.
26. The inks of each card pass the contrast rule. The page's header reads in French on a French page.

**The message**

27. At 08:59 on the Event's clock nothing is sent; at 09:05 one notice goes to each account; at 10:05 and after a restart no
    second one goes; one that failed at 09:05 goes at 10:05. The zone tests use New York.
28. A club night, a draft and a test Event send none; an archived standard Event sends it. The switch off sends none.
29. The notice opens the recap page, in an Event whose recap is ready.

**The weight**

30. The bundle gate passes with its present limit, and a check finds no word of the recap's cards in what every page loads.

Before the merge, the operator sees the cards of an invented Event on the isolated stack, made by the real code.

## Slices — one commit each

1. The cheap question and the `ready` flag of `me/events`; the shared keeper of rankings.
2. `GET me/events/:eventId/recap`: the cards of Fighters.
3. The cards of teams, referees, instructors and participants.
4. The drawing: the module, the text boxes, the fonts, the inks, the approved pictures.
5. The page: tab, banner, row of cards, Share and Save.
6. The message: the migration, the switch, the hourly job.
7. The documents.

## Left to the builder

- The names of files, types and keys, and the exact words, in both languages, in the tone of the mockups.
- The smallest size of each text, and how the row of cards is built.
- Where the banner sits when the Overview also shows a warning.
- The order of the reads.

## Closing notes (2026-12-28)

What the build and its reviews changed, and why. These change what a person sees, and each has a number. The text
held one of them already, in one line (1931: "its card shows the rounds or duels won"); the plan had left it out.

| #    | Ruling                                                                                                                                                                                                                                                                                               | Commits                  |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 1930 | **How far a bout is, is counted from the end of the bracket**: a semi-final of 8 is further than a quarter-final of 32. It decides the best win, and how far she went.                                                                                                                               | `b6af2ef50`              |
| 1931 | **A best-of shows the rounds won** on the best win card, as a series shows the duels won, and not the points of its last round.                                                                                                                                                                      | `b71c7487a`              |
| 1932 | **The teammates are the Slots by number, then the Reserves**, who fight too. The reader is always one of them, last when they have left the team.                                                                                                                                                    | `90a9c8e38`              |
| 1933 | **A bout whose end was written again adds no time at the piste**: a result put by hand, a bout given up, a bout reopened. It still counts as a bout. A time too short is better than one too long.                                                                                                   | `b304eedcf`              |
| 1934 | **"Was there" (1912) holds for everybody counted on a Workshop card**: Iris ticks 8 of her 14 people by hand, and her card says 8.                                                                                                                                                                   | `b304eedcf`              |
| 1935 | **The tab can come or go one minute late.** The recap of an Event that ended is kept ten minutes once it is ready, so a correction that takes it away can show ten minutes late.                                                                                                                     | `5fa73852d`, `2179c965a` |
| 1936 | **A recap of which nothing can be read says "could not load"**, with Try again. It is never shown empty.                                                                                                                                                                                             | `90a9c8e38`              |
| 1937 | **The small line of the medal card is "In the crew"**: seen alone, the card could be read as a final that she fought. The instructor's card is "Teaching", because "Passed on" also means "died".                                                                                                    | `417bed368`, `86bcaccbd` |
| 1938 | **The message waits an hour when the email addresses cannot be read.** Queued with no address it would count as sent, and a person with no phone alert would be told nothing.                                                                                                                        | `c4724496b`              |
| 1939 | **A seat in a team that is out holds nothing back**, unless the person fought for that team: the rule of a withdrawn Registration.                                                                                                                                                                   | `5fa73852d`              |
| 1940 | **"For the first time on MyClash" looks at individual bouts alone.** A bout of two teams does not say who met whom.                                                                                                                                                                                  | `91269312e`, `287531d16` |
| 1941 | **A corrected result shows at the next opening of a recap.** 1921 keeps the place ten minutes, but the best win is read at each ask, so after a correction two cards contradicted each other. For a recap a ranking is kept only until a bout of its Tournament changes. The big screen still waits. | `bfd81d464`              |

**Sentences of this text that were wrong, and were corrected here when it was filed:**

- **Who sees what.** The text gave the recap the bar of `me/events`, where an organiser sees the drafts of the club. Only
  what the public can see counts, so nobody has a recap of a draft or of a test Event. No read moved out of
  `MeEventsService`.
- **No second `I18nProvider`.** The cards take a translator of their own words.
- **How far she went** had no formula. Round numbers alone put a quarter-final of 32 after a semi-final of 8 (1930).
- **The teammates** were the Slots alone, and left out a Reserve who fought (1932).
- **The words of the notice**, which have a title and a text.
- **A last day that is moved** may cause a second message. It does not always: the queue keeps a sent notice for a day.
- **Test 19** measures boxes and inks. No picture is compared with an approved one.
- **The line of the score**: the answer calls her side "red", because `buildBoutFlow` reads the two colours.

**What the text did not say, and the code decides:**

- A result put by hand can give the win to the lower score. Such a win is not the best win: "3–5" is no card to post.
- A run of wins takes no notice of a bout that somebody gave up. It adds nothing, and does not break the run.
- An instructor who hides their Workshops is not named, as on the public pages (ruling 132).
- "Thank you" counts, of a team, the people who hold a numbered Slot now.
- With two teams, the teammates are those of one team: one she is in now before one she left, then the last she fought for.
- A team of more than eight shows seven names and how many more there are. The `alt` says them all.
- A font that is refused is asked for again only by a page that is loaded again, so Try again loads the page.
- A share window that never answers lets the button go when the page is hidden and seen again.
- The dates of the cover are "12–13 December 2026": a new long range in `@myclash/time`.
- The operator allowed a higher weight limit if the shared words did not fit ("yes up to 450KB"). They fit: the limit stays 391 KiB.

**Known and left.** A phone on its side shows little of a card, because the personal space's headers and its bottom bar stay on the screen;
every tab of the Event has the same. The share window was tried in Chromium alone, with a double: Safari on an iPhone
was never tried.
