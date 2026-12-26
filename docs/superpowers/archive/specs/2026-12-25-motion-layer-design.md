# The motion layer: five moments that move — design

Date: 2026-12-25. Status: approved by the operator on 2026-12-25 ("Yes design approved"), **built on 2026-12-26**. `docs/ARCHITECTURE.md` §3.4 says what the code does now; the closing notes at the end say where it differs from this text. Rulings 1801 to 1821
(`docs/notes/quick-wins-2026-10-08.md`; the block 1801 to 1899 belongs to this track). First of four
pieces of the track "motion and moments": the motion layer, the ceremony screen, the "My Event"
recap, replay and share a bout. Each piece has its own design. This one comes first because the
three others use it.

## In plain words

Today MyClash shows a change by replacing what was there. A hit lands and the score is another
number. A bout ends and a fighter is on another line of the standings. A bracket bout ends and a
name is in the next card. Nothing tells the eye that something happened, or where.

After this work, five moments move, for a third of a second each:

```text
1. A hit lands           7  ->  the 7 slides away, the 8 slides in.
                         The new Exchange opens at the top of the list.

2. A Pool bout ends      1 Martin        1 Dupont   <- glides up
                         2 Dupont   ->   2 Martin   <- glides down
                         3 Petit         3 Petit

3. A bracket bout ends   The winner's score is stamped on the finished bout.
                         The winner's name slides into the next bout's card,
                         from the side where the line arrives.

4. A bout starts or ends On the Event's home and on the Event's screen: the new
                         card fades in, the finished one fades out (unless a new
                         card arrives in its list: ruling 1820), and the others
                         close the gap without a jump.

5. You tap a card        The card grows into the top of the page it opens:
                         a live bout, a Tournament, a fighter.
```

Three rules hold for all five:

- **The answer is never late.** The new score is on the screen at once. The movement shows where it
  came from; nobody waits for it.
- **Nothing moves when a page opens.** A page that opens is still. Only a change that happens while
  you look at it moves.
- **A person who asked their device for less motion sees none of it.** The page changes as it does
  today.

One more change is not a moment, it is a repair. A window, a side panel and a toast open with a
short animation in the organisers' app, and with none in the public app and the staff app. The same
part behaves in two ways. After this work it opens the same way in the public app and the
organisers' app, and the staff app says in writing that its windows appear at once.

The scoring screen of the pad gets none of the moments.

## Context — how it works today

- **There is no shared motion.** `packages/ui/src/theme.css` holds no `@keyframes`. Six are in
  `apps/web-admin/src/styles/globals.css` (`metric-card-enter`, `dialog-backdrop-enter`,
  `dialog-card-enter`, `toast-enter`, `bulk-bar-enter`, `sheet-enter`), with a reduced-motion guard.
- **The shared `Modal`, `Toast`, `BulkActionBar` and `AiKeyFormDialog` use those class names.** The
  public app and the staff app import `theme.css` only, so there the class names match nothing
  (`docs/design/known-deviations.md`, D24, second part).
- **33 of 47 uses of `animate-pulse` and `animate-spin` have no reduced-motion guard** (14 in the
  organisers' app, 13 in the public app, 5 in `packages/ui`, 1 in the staff app; counted on
  `c7fa7ca10`). D24, first part.
- **`DESIGN.md` allows motion** ("keep motion between 120–420ms and wrap every animation in a
  `prefers-reduced-motion` guard") and forbids tokenizing the easing: the hand-written keyframes use
  the CSS keyword `ease-out`.
- **Score.** The bout's public page draws the two scores as plain text
  (`apps/web-public/app/e/[eventSlug]/match/[matchId]/match-live-view.tsx`, two `text-6xl` spans).
  The TV scoreboard draws one `<p>` per side (`packages/ui/src/components/TVScoreboard.tsx`,
  `text-stage-score`). The live cards of the Event's home are
  `apps/web-public/app/e/[eventSlug]/home/_components/LiveMatchCard.tsx`. Two more print a score:
  the tiles of `/live` (a local `TileScore`, both numbers in one `<p>`, `live/page.tsx`) and the
  cards of the Event's screen (`display/NowLiveSection.tsx`). All five get new values from the live
  channel or its fallback poll; none knows the value it showed before.
- **A score can restart.** A running duel bout shows the points of the duel in play, and the duels
  won only once it is finished (`packages/ui/src/tv-plan.ts`): 5–3 becomes 0–0 at each new duel.
  The piste's TV keeps one `TVScoreboard` and changes only its bout (`lice-display-client.tsx`);
  the `/live` tiles and the Event's screen cards are keyed by piste. So a piste that takes its next
  bout also shows a number that restarts.
- **Every surface reads once after it opens.** The Event's screen paints "nothing running", then
  its cards arrive. The TV board starts with no Exchange and fills its list. The standings read on
  mount, because Back or a kept copy brings an old table. The Event's home hides a kept copy's live
  cards until a read lands. The bracket shows its first read over the server's slots.
- **Exchange list.** `packages/ui/src/components/MatchTimeline.tsx` draws one `<li key={ev.id}>` per
  row, newest first, in three sizes: `compact` (the pad), `tv`, `page`. On `compact` and `tv` it
  scrolls its box to the top when the count changes.
- **Standings.** `StandingsTable.tsx` (one table per Pool) and `StandingsView.tsx` (the overall
  table), both in `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/`. Each row is a
  `<Fragment key={row.entrantId}>` that holds a `<tr>`. A cut-line row lives inside the Fragment of
  the entrant it follows, and stays at its place in the table when rows cross it. In the overall
  table an entrant has a second `<tr>` when its derivation line is open. A live change triggers a
  whole new read, and the rows come back in their new order.
- **Bracket.** `packages/ui/src/components/BracketView.tsx` places each card with absolute
  coordinates at a fixed pitch; `bracket/MatchCard.tsx` draws the two sides. The public
  `BracketLive.tsx` and the organisers' bracket page both use them; the staff app's piste page does
  too (`BracketDisclosure.tsx`), but it reads once when opened, so nothing changes under it. The
  board scrolls and folds, so a bout and the bout it feeds are often not on screen together. Every
  connecting line runs from the right of a card to the left of the next
  (`BracketConnectors.tsx`); a drop to the losers' bracket, the grand-final lane and the first-round
  seeds have no line. A card is not told which bout feeds it. There is no winner's mark: the winner
  has a solid fill behind the score and a bolder name.
- **Live cards.** `home/_components/LiveNowSection.tsx` lists the bouts in play and the next ones,
  keyed by bout. `display/NowLiveSection.tsx` (the Event's screen) lists one entry per piste in
  play, keyed by piste. A card that leaves is removed from the list at once.
- **Weight.** `pnpm perf:bundle` holds a budget per app. `packages/ui` is CommonJS and does not
  tree-shake: what the root barrel exports ships to every app.

## What the operator decided (2026-12-25)

| #        | Decision                                                                                                                                                                                                                           |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A (1801) | The UI gets **a small shared motion layer**, not a new design language. `DESIGN.md` keeps the printed booklet.                                                                                                                     |
| B (1802) | **All four moments move**: score and new Exchange, standings re-rank, bracket advance, live cards come and go.                                                                                                                     |
| C (1803) | Surfaces, as offered and accepted: the public app, the TV screens, and the same shared parts where the organisers' app uses them.                                                                                                  |
| L (1812) | "You can explore other options if it does not [add] too much to the pages": a richer technique is allowed when it does not make a page heavy.                                                                                      |
| M (1813) | **A fifth moment: a card opens into its page.** A live card into the bout's page, a Tournament card into the Tournament's page, a fighter's line into the fighter's page. No fade on the other page changes (offered, not chosen). |
| P (1816) | **In the staff app, windows and toasts keep appearing at once**: the scoring screen, the check-in desk and the gear check alike. They fade in the public app and the organisers' app.                                              |

## Calls made by the designer (the operator may overturn each one)

| #        | Call                                                                                                                                                                                                                                                                                                                                                     | Why                                                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| D (1804) | **Bracket: the name slides into its new card; it does not fly across the board.**                                                                                                                                                                                                                                                                        | The two cards are often not on screen together. A flight needs both, on a board that scrolls and folds. The slide reads the same.              |
| E (1805) | **The pad's scoring screen gets none of the moments.** `MatchTimeline` at size `compact` adds no entrance.                                                                                                                                                                                                                                               | Hard rule 3. The pad is for a gloved hand under time pressure.                                                                                 |
| F (1806) | **The entrance of windows, side panels and toasts has one owner, the shared file.** The staff app switches it off as a whole (decision P), by one written rule in that app, never part by part.                                                                                                                                                          | One owner per behaviour. It is the repair of D24, not a new moment.                                                                            |
| G (1807) | **Between pages, only the three openings of decision M move.** Every other page change is as today. Moment 5 is the last slice, starts with a proof, and is dropped alone if the proof fails.                                                                                                                                                            | The no-network work (rulings 1760 to 1764) made page changes delicate.                                                                         |
| H (1808) | **A spinner keeps turning under "less motion"; a pulse stops.** A spinner says "working"; a frozen ring says "broken". One pulse keeps pulsing, as a written exception in `DESIGN.md`: the pad's clock at time-up (`MatchClock.tsx`). D24 names three pad pulses; two are guarded since (the result overlay, the shared `StatusBadge`) and stay guarded. | D24 asks for the exception to be written down. The clock's whole job at time-up is to be noticed.                                              |
| N (1814) | **A number that restarts does not tick, and a list that is replaced does not enter.** A new duel, or a piste that takes its next bout, is another thing being counted. The tick and the entrance belong to one bout and one duel.                                                                                                                        | The tick down is for an undo or a correction. 5–3 to 0–0 at a new duel is neither.                                                             |
| O (1815) | **"The page opened" ends when the surface's first read has landed**, not at first paint. Until then every change is drawn still.                                                                                                                                                                                                                         | Every surface reads once after it opens. With "first paint" as the line, every page would move as it opens, which the operator's rule forbids. |
| Q (1817) | **A catch-up is not a moment.** When more than three rows or cards arrive in one paint (a screen that comes back after a network gap), none of them enters.                                                                                                                                                                                              | Thirty rows that enter together are a wall of motion, and say nothing about which one is new.                                                  |
| I (1809) | **A row or card that leaves the Exchange list vanishes at once** (an undo, a void). Only the live cards fade out.                                                                                                                                                                                                                                        | A fade-out needs the removed row kept on screen. In a list of record, a row that is no longer true must not stay, even for 200 ms.             |
| J (1810) | **No switch**, per Event or per person, other than the device's own "less motion" setting.                                                                                                                                                                                                                                                               | Nobody asked for one.                                                                                                                          |
| K (1811) | **`DESIGN.md` gains one rule: motion shows that something changed, and never decorates.** Nothing loops, except a live dot and a spinner.                                                                                                                                                                                                                | It keeps the booklet: paper does not move by itself, but a scorer's hand does turn the number.                                                 |

## Goals

1. One owner of motion: every keyframe and every motion helper lives in `packages/ui`, and reaches
   every app that imports `theme.css` with no line to add per app.
2. The five moments, as specified below.
3. D24 closed, both parts, and a gate that keeps it closed.
4. `DESIGN.md` says the rule (K), names the shared animations and writes the exception (H).
5. `/admin/design-system` shows each moment with a button that plays it. It is the rendered
   contract, and it lets the operator judge the movement with his own eyes before the push.

## Non-goals

- Any movement between pages other than the three openings of moment 5; a fade on page changes.
- The marketing site; the pad's scoring screen.
- A flight of a name across the bracket; a fade-out in the Exchange list.
- Sound, confetti, hover effects, parallax, anything that loops.
- An animation library (the ceremony screen's design may ask the question again: a TV loads its
  page once).
- A setting.

## Anti-goals — it fails if any of these is true, even with every moment working

- A number, a rank or a name is readable later than it is today.
- Something moves when a page opens, or when a saved copy of a page is shown with no network.
- The layout shifts: a row or a card changes the size of what is around it while it moves.
- A TV screen is harder to read from the back of the hall.
- One of the four offline tests of hard rule 3 goes red.
- A page of the public app goes over its bundle budget.
- The same shared part moves in one app and not in another, outside the one written exception
  of decision P.

## Approaches

- **A. Plain CSS and three small helpers in `packages/ui` — chosen.** No dependency, no weight to
  speak of, works on a TV browser and with no network. The helpers do what CSS cannot: glide a row
  to its new place, keep a card long enough to fade out, and stay still on first paint.
- **B. React's `<ViewTransition>` (the browser's view transitions) — chosen for moment 5 only.**
  It is built into this repo's versions (Next 16.5.3, React 19.3.1; the guide is
  `node_modules/next/dist/docs/app/guides/view-transitions.md`): no flag, no weight. Not chosen for
  moments 1 to 4, for three facts of that guide: it fires only for an update made inside a
  Transition, so every live read would be rewired; one transition runs at a time for the whole
  page, so two bouts that score in the same second cut each other short; and a part that takes
  part in it cannot be tapped while it moves. It is the right tool between two pages, where one
  thing happens at a time. A browser that does not know it shows the page as today.
- **C. A library.** A small list library (`@formkit/auto-animate`, about 3 KB gzip by third-party
  figures) would replace the glide and the linger helpers. Not chosen: it moves a list that fills
  for the first time, and it gives no hold on the two races named below. A full animation library
  (Motion: 17 to 38 KB gzip by its own guide, on the pages that use it) is not chosen: nothing here
  needs a spring.

The operator left the choice to the designer ("small shared motion layer"), then allowed a richer
technique where it does not weigh on a page (decision L). The designer's first text called B
"experimental in this Next version"; that was wrong for this repo and is corrected here.

## The design

### The shared file

A motion stylesheet in `packages/ui/src/`, pulled in by `theme.css` itself, so no app can have the
tokens without the motion. It holds:

- the five entrance keyframes moved from the organisers' app (`dialog-backdrop-enter`,
  `dialog-card-enter`, `toast-enter`, `bulk-bar-enter`, `sheet-enter`) with their classes;
  `metric-card-enter` stays where it is, it has one consumer;
- the new ones: a tick up and a tick down (score), an entrance (card, Exchange row), an exit (card),
  a slide-in from the left (bracket), a stamp (the winner's score chip);
- every rule inside `@media (prefers-reduced-motion: no-preference)`: with "less motion" the rules
  do not exist, so there is nothing to forget to switch off.

Durations stay in the range `DESIGN.md` gives: 140 ms for a mark, 240 ms for a tick, an entrance and
an exit, 320 ms for a glide and a slide. The easing is the keyword `ease-out`, never a token.

### The three helpers

In `packages/ui`, each with its logic in a pure function that a test can call without a browser.

1. **"Changed since the last paint".** Gives a part the answer to "is this value different from the
   one I drew before, and in which direction?". It drives the tick and the entrances. It takes the
   identity of what is counted (the bout, and the duel in a duel bout): when the identity changes,
   the answer is no (call N).
2. **Glide.** Given a container and the ordered ids of its children: it reads each child's place
   before the change and after it, and plays the difference with the browser's `element.animate`.
   It does nothing with "less motion", in a hidden tab, or when `element.animate` is missing.
3. **Linger.** Given a list and a way to name each item: it returns the list plus the items that
   have just left, marked as leaving, for the length of the exit. It then drops them.

**All three take one more input: "armed".** A surface arms them when its first read has landed
(call O). Before that they answer "no change", "no move" and "nobody leaving". A surface with no
read of its own after it opens arms them at once. A change that arrives between the open and the
first read is drawn still: that is the price, and it is the right side to err on.

`MatchTimeline`, `BracketView` and `MatchCard` are in the root barrel and the staff app imports
them, so what they import ships to the pad whatever door is chosen. The helpers are a few hundred
bytes; the pad's budget in `pnpm perf:bundle` is the check.

### Moment 1 — score and new Exchange

- **Where:** the two big scores of the bout's public page, the scores of a live card on the Event's
  home, the tiles of `/live`, the cards of the Event's screen, the two numerals of the TV
  scoreboard (the bout's screen and the piste's screen). One shared numeral part for the five: a
  sixth renderer that prints a live score takes it too.
- **Score:** when a side's score changes while the page is shown, the numeral plays the tick: up
  when the score rises, down when it falls (an undo, a void, a correction). The numeral keeps its
  box: `tabular-nums` is already there, the box does not change width for one digit, and the tick
  moves the glyph inside a clipped box.
- **Several changes at once** (a page that catches up after a gap, 3 to 7): one tick, to the last
  value.
- **A number that restarts stays still (call N).** A running duel bout shows the points of the duel
  in play: at a new duel the number goes back to 0 with no tick. A piste that takes its next bout
  shows the new bout's score with no tick, on the piste's TV, on its `/live` tile and on its card
  of the Event's screen.
- **New Exchange:** a row that was not in the list at the last paint plays the entrance, at sizes
  `tv` and `page`. Not at `compact` (call E). A protest row and a card row are rows like the others.
  When the list becomes another bout's list (the piste's TV), no row enters.
- **A removed row** vanishes (call I).
- **The race:** an optimistic row does not exist on these surfaces; they show what the server
  sent. A poll and a live event can bring the same row twice: the row's key is its id, so the second
  arrival is not a new row and does not move.

### Moment 2 — standings re-rank

- **Where:** the Pool tables (`StandingsTable.tsx`) and the overall table (`StandingsView.tsx`).
- **What:** when a read brings the rows in a new order, each entrant's row that changed place
  glides to it; an open derivation line glides with its row. A cut-line row does not move: the line
  stays at its place and the rows cross it. The figures in the row change at once, with no tick: one
  movement per change.
- **Not when:** the table is first shown, a tab of the page is opened, the list of rows itself
  changes (a fighter added or withdrawn: the table is drawn as today).
- **The race:** a second read lands while rows glide. The glide helper measures where each row
  **is** on screen at that instant, stops the running movement and starts the new one from there. No
  row jumps back to a place it had left.
- **Table rows:** the movement is a `transform` on a `<tr>`. The browser suite has one engine,
  Chromium (`playwright.config.ts`): the builder proves the glide there. Firefox and Safari are
  checked by hand once, in the walk; an engine that does not move a `<tr>` shows no glide, and the
  doc of the helper says which. A silent no-op in Chromium is the failure the suite must catch.

### Moment 3 — bracket advance

- **Where:** `MatchCard` inside `BracketView`: the public bracket and the organisers' bracket page.
- **What:** (1) when a bout gets its winner while the board is shown, the winner's score is stamped:
  the score and its solid fill land together, from a little larger to their size. The colours do not
  fade in, because the winner's ink is made for the solid fill and could not be read on a fill at
  zero; (2) when a side of a card
  goes from empty to a name, or from one name to another (a replacement, a walkover), the name
  slides in from the left, the side every line arrives on. A side that no line feeds (a drop to the
  losers' bracket, the grand-final lane, a first-round seed) slides in the same way: the card is
  not told which bout feeds it, and one rule is simpler than three.
- **The staff app's piste page** shows the same cards and reads once: nothing moves there.
- **In the organisers' app** a seat filled by hand slides in too. It is a change, and the rule (K)
  is "a change moves".
- **Not when:** the board is first shown, the board is folded or unfolded, the viewer scrolls.

### Moment 4 — live cards come and go

- **Where:** the "live now" and "next" lists of the Event's home (`LiveNowSection.tsx`) and the
  list of the Event's screen (`display/NowLiveSection.tsx`).
- **What:** a card that was not there at the last paint plays the entrance. A card that left stays
  for the exit, cannot be clicked or focused while it leaves, is hidden from a screen reader, then
  goes. The cards around it glide to close or open the gap. A card stays for its exit only when no new
  card arrives in the same list: a card that is replaced goes at once, and the new one fades in at its
  place (ruling 1820).
- **The Event's screen is keyed by piste, the Event's home by bout.** On the Event's screen a
  card is a piste in play: it enters when the piste gets a bout in play and leaves when it has none.
  A piste that goes from one bout straight to the next keeps its card, and the card's content
  changes still (call N). On the Event's home a card is a bout: the finished bout's card leaves and
  the next one's enters.
- **The `/live` page** has one fixed tile per piste: nothing comes or goes there. Its tiles get the
  score tick of moment 1 and nothing else.
- **The race:** a bout ends and its card starts to leave; a late read says it is in play again (a
  result reopened). The card stops leaving and stays: the linger helper is keyed by the bout.

### Moment 5 — a card opens into its page

```text
Event's home                         the bout's page
+---------------------------+        +---------------------------+
| Longsword · Pool A · P2   |  tap   | Martin        4 – 3  Dupont|  <- the card's box
| Martin  4 – 3  Dupont     | -----> +---------------------------+     grew into this
+---------------------------+        | Exchanges ...             |
```

- **The three pairs:** a live card of the Event's home → the top block of the bout's page (the two
  names and the score); a Tournament card of the Event's home → the title block of the
  Tournament's page; a fighter's line of the fighter directory → the head of the fighter's page
  (photo and name). Nothing else on either page moves: the rest changes as today.
- **Forward taps only.** The Back button, a swipe back and `router.back()` never animate (Next and
  React skip them to keep the scroll place). A page opened by its address, by a full load, or from
  a kept copy with no network, does not animate.
- **How:** `<ViewTransition name=…>` from React on both ends of a pair, the name built from the
  bout, the Tournament or the fighter, with every other kind of transition set to none, so that a
  card does not fade in when its page is opened by a tap. `::view-transition` lets taps through.
  With "less motion" the lengths are zero.
- **The constraint found in the code.** Every page under `/e/[eventSlug]` shows
  `app/e/[eventSlug]/loading.tsx` first on a tap: a spinner in the middle of an empty page. The
  card would have nothing to grow into. So the bout's page and the Tournament's page each need a
  first piece that already holds the top block's box, under the same name; the card grows into that
  box and the content then fills it. The fighter's page has no loading piece above it: the old page
  stays until the new one is ready, and the pair meets directly.
- **This slice starts with a proof, and may end there.** The no-network work rests on how these
  pages arrive in pieces (`docs/superpowers/archive/specs/2026-12-23-public-app-no-network-design.md`:
  "a tap brings no page", "a tap has no time limit in Next"). Before any product code, a throwaway
  build on a local stack answers three questions: does the card grow into the first piece; do the
  public worker's tests of taps, kept pages and age still pass with a first piece closer to the
  page; does a tap that the worker fails after five seconds still end on a readable page. If one
  answer is no, the slice is dropped, moments 1 to 4 ship without it, and the operator is told why.
- **The race:** a live update lands while the card grows. A live update is not a Transition, so it
  does not start a second movement; React applies it under the running one.

### The repair of D24 and its gate

- Every `animate-pulse` gets `motion-safe:`. Every `animate-spin` stays (call H) and is listed as
  the exception. The one pad pulse of call H (`MatchClock.tsx`) is listed by file.
- The staff app switches the entrances of windows, side panels and toasts off in one place
  (decision P): one rule in that app's stylesheet, written beside the reason. A browser test proves
  both sides: a window in the public app has the entrance, the same window in the staff app has
  none.
- A gate fails when: a class of the motion file is used by a part and has no keyframe; a keyframe of
  the motion file is used by nothing; an `animate-pulse` has no `motion-safe:` and is not in the
  written exception list; an app's stylesheet defines a keyframe that a part of `packages/ui` uses.
  The builder decides whether it extends `quality:css-vars` or is a new gate (a new CI gate needs
  its four registrations).
- `docs/design/known-deviations.md`: D24 is closed with the commit that closes it.

### The documents

- `DESIGN.md`, "Layout and motion": the rule (K), the list of shared animations with their job and
  length, the exception (H), "nothing moves until the first read has landed", "the answer is never late". The line on
  the easing stays.
- `docs/design/web-public.md`, `display-kiosk.md`, `web-admin.md`, `web-staff.md`: one line each on
  what moves there.
- `/admin/design-system`: a "Motion" section, one specimen per shared animation with a Play button,
  texts in `en` and `fr`.

## How we know it works (hard rule 10)

Each line is a test that goes red when the behaviour is removed.

- A numeral shows no tick before its first read has landed, a tick up on 3 to 4, a tick down on 4 to 3, one tick on
  3 to 7.
- A new Exchange row has the entrance at `tv` and `page`, none at `compact`, none before the first read has landed,
  none when the same id arrives twice.
- A numeral whose bout changes, or whose duel changes, shows the new number with no tick; a list
  that becomes another bout's list shows no entrance (call N).
- Each helper, not armed, answers "no change", "no move", "nobody leaving", whatever it is given
  (call O).
- On the Event's screen, a piste that goes from one bout to the next keeps its card: no exit, no
  entrance.
- The glide's pure function: given places before and after, it returns the moves; none for a row
  that did not move, none on first call, none when the set of ids changed.
- The linger's pure function: an item that left is returned as leaving, then dropped; an item that
  comes back while leaving is returned as present.
- A bracket side that goes from empty to a name has the slide; before the first read has landed it has none.
- With "less motion" set in the browser, a browser test finds no running animation after a score
  change on the bout's page.
- Moment 5, in a browser test (a unit test has no view transitions): a tap on a live card starts a
  transition that holds the pair's name; the Back button starts none; a page opened by its address
  starts none; with "less motion" its length is zero.
- The gate above goes red on each of its four cases.
- The four offline tests of hard rule 3 pass; `pnpm perf:bundle` passes.
- A browser walk on a seeded Event, with a short screen recording of each moment for the operator.

## Slices — one commit each

1. **The shared file and the repair.** The motion stylesheet, the five keyframes moved, the guard
   sweep, the gate, `DESIGN.md`, D24, the register rows 1801 to 1817.
2. **The three helpers**, with their tests, and the "Motion" section of `/admin/design-system`.
3. **Moment 1**: score and new Exchange.
4. **Moment 2**: standings.
5. **Moment 3**: bracket.
6. **Moment 4**: live cards.
7. **Moment 5**: a card opens into its page. The proof first; the slice is dropped alone if the
   proof fails.
8. **Closing**: `ARCHITECTURE.md` says what the code does, this spec moves to `archive/specs/`, the
   plan is deleted.

## Left to the builder

- The names of the files, classes, keyframes and helpers, and the door they are exported through.
- Whether the gate is new or extends an existing one.
- How a part learns its previous value (a ref, a key), within the React Compiler's rules of this
  repo (the `react-hooks/set-state-in-effect` lint: no state set in an effect).
- Where `TVScoreboard.tsx` (1,035 lines, baselined) takes the tick without growing: a small numeral
  part beside it is expected.
- The exact curve of each keyframe, inside the lengths above.

## Not in this piece

The ceremony screen (the operator's words, 2026-12-25: "for finals, the referee presents the
fighter; on the screen, in big, a profile picture, the school, some stats, an animated Vs, and the
other fighter with the same"), the "My Event" recap, and replay and share a bout. Each gets its own
design after this one, in that order.

## Closing notes (2026-12-26)

All five moments are built. What the build changed, and why:

- **The one pulse of call H belongs to another part** (ruling 1818, the operator). No screen draws
  `MatchClock.tsx`. The dot of the clock that the pad shows (`StatusBadge` in `ScoringCenterControls`) keeps
  pulsing under "less motion", while the clock runs and not at time-up.
- **A number that falls to 0 is still** (ruling 1819). A round of a best-of restarts at 0–0 with nothing to say
  so, and the score of a new duel comes in a second write after its number: both would have ticked down.
  The undo of a side's only points is still too.
- **A card that is replaced goes at once** (ruling 1820). At nearly every bout start, a card would have stayed
  for its exit while a new one entered, and the page would have moved down and up again.
- **"Armed" is a read that landed, or a subscribed channel**, on the bout's page and the bracket. With a
  healthy socket the bracket reads nothing until the first change, so the first winner of a visit would
  never have moved.
- **There are four helpers, not three**: "changed since the last paint" is `useTick` for a number and
  `useArrivals` for a list.
- **Moment 5 passed its proof** on the production build with the real worker: the card grows into the box, nothing
  moves when the content comes, the stories with no network pass as before, a cut network ends on the page it
  ended on before, and a live change moves no title. Three things were learned:
  - The name of the pair is not enough. It would also play on a page opened by its address. The class is given by
    transition type, and only the three links carry the type.
  - The page itself must have no name (`:root`), or the browser takes a picture of the whole page, and
    the header is gone while the card moves.
  - React holds the content until the movement ends, so it lasts 240 ms and not 320 (ruling 1821).
- **A bug was found on the way**: a failed poll of the bout's page counted as a read that landed, so the page never
  said that it was not updating. It does now.

**Known limits.** A tap before Next has read the page ahead shows the Event's spinner first, and nothing grows. A
colour swap in the middle of a bout ticks both numbers. Two rows that cross show both names over each other for
about 80 ms. Live reads have no order guard (standings, bracket, live board, bout): an old answer that lands
late shows old data for a moment, as before, and now it moves. The browser tests run in Chromium; a glide of a
table row was checked in Firefox and in Playwright's WebKit, and no real iPhone was used.
