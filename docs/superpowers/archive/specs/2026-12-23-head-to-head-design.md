# Head-to-head: have these two fighters met before? — design

Date: 2026-12-23. Status: approved by the operator on 2026-12-23, **built on 2026-12-24**. Rulings 1740
and 1741 (`docs/notes/quick-wins-2026-10-08.md`). `docs/ARCHITECTURE.md` §11quinquies.8 says what the code
does now; the closing notes at the end say where it differs from this text.

## In plain words

Before a bout, people ask "have these two met before, and who won?". MyClash holds the answer in
each fighter's history, and shows it nowhere. A reader must open one fighter's history and look for
the other name by eye.

After this work a bout's public page has a small block:

```text
They have met 2 times
Martin 1 · Dupont 1
2025  FAL · Longsword Open        forfeit
2024  Lyon Open · Longsword       4–6  Dupont
2023  FAL · Longsword Open        7–5  Martin
```

The heading and the count hold the bouts that were fought: two here. The forfeit is listed and not
counted.

A fighter's history gains the same block for one opponent: each line has a "Meetings" button.

## Context — how it works today

- A fighter's public history is `GET /api/v1/fighters/:slug/matches`
  (`FightersService.listMatchesPaginated`, `apps/api/src/modules/fighters/fighters.service.ts`). It
  finds the fighter's entries through `registrations → persons.global_person_id`, keeps the public
  ones (`isPublicEntry`), and lists every bout that is not `scheduled`.
- Each line carries the opponent's name only (`MatchSummary.opponentName`): no link, no id.
- A line's result comes from `deriveMatchOutcome` on a completed bout: the recorded winner and the
  end reason, never the two scores. A forfeit can be won on the lower score.
- A hidden profile answers as an unknown one (ruling 174): `publicFighterIdBySlug` gives a 404, and
  `isHiddenProfile` empties a read by id.
- A bout's end reason is `forfeit`, `black_card` or `override` when a forfeit record ended it
  (`apps/api/src/modules/matches/forfeit-end-reason.ts`). A forfeit can write a score by the penalty
  ruleset's rule ("0-X loss"), so a score above zero does not prove a hit.
- A public entry (`isPublicEntry`) is one in a public Tournament of a public Event; that already
  leaves TEST Events out. The fighter's history lists those. The career statistics are narrower:
  they add `countsTowardStats`, which keeps standard Events only and so leaves CLUB Events out.
- A completed bout has four results, not three (`deriveMatchOutcome`): a win for one side, a win
  for the other, a draw, or a loss for both when the bout ended at the doubles limit
  (`end_reason = 'max_doubles'`, `packages/rules/src/match-format.ts`). One side's loss is not the
  other side's win.
- In the history, a whole line is one link to the bout's page (`MatchHistoryModal.tsx`). The
  opponent's name does nothing of its own.
- The bout's public page is built on the server
  (`apps/web-public/app/e/[eventSlug]/match/[matchId]/page.tsx`) from several reads keyed by the
  bout's id. It holds no fighter slug.
- "Head-to-head" exists today only as a Swiss tie-break. It is a different thing and is not touched.

## What the operator decided (2026-12-23)

| #        | Story                                                                                                                                   | Decision                                                                                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A (1740) | Martin won 7-5 in 2023. Dupont won 6-4 in 2024. In 2025 Dupont withdrew injured before the bout and Martin won by forfeit, with no hit. | **Fought bouts only: "Martin 1 · Dupont 1".** The forfeit is in the list, marked "forfeit", and not in the count. A bout stopped by a forfeit after it started still counts. |
| B (1741) | Martin and Dupont are club-mates. They met ten times in their club's own CLUB Events and twice in open Tournaments.                     | **"They have met 2 times": the count is from open Events, as the career statistics.** The ten club bouts are in the list, marked "club", and not in the count.               |

The numbers in brackets are the rulings, in the register.

## Goals

- On a bout's public page, a reader sees how many times the two fighters met, who won each time,
  and can open each of those bouts.
- From a fighter's history, a reader sees the same block for one opponent.
- The count never disagrees with the results the bouts' own pages show.

## Non-goals

- Team bouts, and the duels inside them.
- Statistics beyond the count (hits, average score, by weapon totals).
- The organiser's app and the pad.
- The Swiss tie-break of the same name.

## Anti-goals (a failure even if it works)

- A hidden fighter's bouts across Events shown through her opponent. That would rebuild the history
  that hiding removes (ruling 174).
- A winner read from the scores.
- A block that says "0 meetings" or an error where it should say nothing.

## Approaches

1. **One read on the server, keyed by the bout or by two fighters** (chosen). The server finds both
   fighters' entries, then the bouts where one entry is red and the other blue. One owner counts.
2. Filter one fighter's history in the browser. The history is paged (20 lines), so two fighters
   with long histories would need every page loaded, and the hidden-profile rule would run in the
   browser.
3. A stored table of pairs, kept up to date as bouts end. A second source of truth for something
   that is cheap to read (hard rule 1 in spirit: derive, do not store).

## Design

### The rule, one pure function

Input: the bouts between fighter A and fighter B. Output: the lines, and the count.

- **Which bouts are read**: completed, not voided, between one public entry of A and one public
  entry of B (`isPublicEntry`, as the fighter's history). Newest first. CLUB Events are read; TEST
  Events are not public and are not.
- **A line is "club"** when its Event does not count toward statistics (`countsTowardStats`). It is
  marked "club" and keeps its score and its result.
- **A line counts** when it is fought and is not a club line (decision B). "Counted" replaces
  "fought" in the two rules of the count and the heading below.
- **Each line**: the Event, the Tournament, the weapon, the date, the two scores as the bout's page
  shows them, the result, and the bout's public address.
- **The result of a line** is `deriveMatchOutcome`'s, asked for each side: a win of A, a win of B, a
  draw, or a double loss. The rule never turns one side's loss into the other side's win.
- **A line is "fought"** unless a forfeit record ended it (`forfeit` or `black_card`) and the bout
  never started (no `started_at`). A line that is not fought is marked "forfeit" and shows no score.
- **The count** holds the fought lines only: wins of A, wins of B, draws, double losses. Draws and
  double losses are shown only when there is one: "Martin 1 · Dupont 1 · 1 double loss". A double
  loss is a fought bout, so it is in the heading's number.
- **The heading** counts the fought lines: "They have met 2 times". With lines but none fought:
  "They have not fought each other yet", then the list. Two who fought in CLUB Events only did fight:
  for them it says "They have only fought each other in club Events".
- **Two bouts can be read wrong** (the closing notes name the second), and no column can say it: scored on a pad with no network, and given as
  a forfeit at the desk before the pad's Start arrives. That Start is refused, so `started_at` stays
  empty and the line reads "forfeit".

### The read

One service method, two doors, both public:

- by a bout: `GET /api/v1/matches/:id/head-to-head`, for the bout's page. The server finds the two
  fighters from the bout's two entries. "A" is red.
- by two fighters: `GET /api/v1/fighters/:slug/versus/:otherSlug`, for the history.

Both answer the same shape. Both answer "nothing to show" (one explicit value, not an error and not
an empty list) when:

- a side is a team, or has no entry yet;
- an entry's Person is linked to no profile;
- either profile is hidden (ruling 174), by the same check as today's (`publiclyKnownProfileIds`), or
  was merged away or erased: the two rules of a fighter's public page;
- a slug is unknown: a hidden profile must answer exactly as an unknown one;
- the two fighters are the same profile.

The bout's own Tournament must be public for the first door, by the gate the bout's other public
reads use. The select strings are asserted in the tests.

The declaration order of the fighters' routes matters (`fighters.controller.ts:121`): the new route
has three segments and does not collide; the builder checks it against the routing test.

### The bout's page

- The page asks the first door on the server, after the bout's own read (beside it, a bout that ends
  between the two would show "completed" over a count without it). A failed read hides the block and
  is logged; the page still renders.
- The answer names the two fighters itself, so the count is never under a name read at another time.
- While the page is open, the block is read once more when the bout ends, is corrected, reopened or
  voided (the pages that ask in the same instant share one answer in the API); and at once when a side
  changes. The block of the old pair never stays under a new name.
- "Nothing to show" renders nothing.
- No earlier meeting: one line, "First meeting on MyClash".
- The bout being looked at is in the list once it is completed, marked "this bout".
- Each line links to that bout's page (`boutPageHref`), with a return to this one.
- Names, weapon and dates follow the rules the page already uses. All strings in `en` and `fr`.

### The fighter's history

- `MatchSummary` gains the opponent's slug, null when the opponent is hidden or has no profile.
- In the history, a line whose opponent has a slug gains a "Meetings" button. It opens the block
  inside the history window, read from the second door, with a way back to the list.
- A button cannot sit inside a link. The line is rebuilt: the link to the bout's page and the button
  side by side. The link keeps what it does today.

### Texts

Keys in `publicApp`, `en` and `fr`. `t()` has no plurals: "They have met {count} times" needs its
own key for one meeting ("They have met once").

## My calls (the operator did not rule on these — check them)

1. "After it started" is read from the bout's start (`started_at`), not from its score: a forfeit
   can write a score by rule, so "a hit was scored" cannot be read from the score.
2. A black card that ends a bout under way counts as a fought win, like a forfeit under way.
3. A corrected result (`override`) counts by its recorded winner.
4. If either fighter hid their profile, the block is absent on both doors.
5. On a CLUB Event's own bout page the block shows like anywhere else: the count from open Events,
   the club bouts in the list.
6. With no earlier meeting, the bout's page says "First meeting on MyClash".
7. The block is on the public bout page and in the public history only. The TV screens do not show
   it.
8. Every weapon is counted together, with the weapon on each line.

## Slices

One commit each.

1. **The rule, the read by a bout, the block on the bout's page.** Tests of the rule; tests of the
   service with the select strings asserted; the page's test.
2. **The read by two fighters, the opponent's slug in the history, the "Meetings" control.**
3. **Close**: `myclash.md`, `docs/ARCHITECTURE.md` (the fighters section), the ruling row, this file
   to the archive.

## Verification

- The rule: a table of cases — the story of decision A; the story of decision B; a forfeit after the
  start; a black card under way; an override; a draw; a double loss at the doubles limit; a voided
  bout; a club bout that is also a forfeit; A as blue.
- The service: a hidden profile on either side, an unlinked Person, a team side, the same profile
  twice each answer "nothing to show".
- Each guarding test is seen red with its rule removed, then restored with `git restore`.
- The route-authz test of the API knows the two new public routes.
- Between commits `gates-select.sh`; before the push the full `myclash-gates` chain, once.

## Left to the builder

- The name of the explicit "nothing to show" value and of the two routes.
- Where the block's component lives, so that the bout's page and the history share one.
- Whether the two entries' bouts are read in one PostgREST `or(and(…),and(…))` or in two reads.

## Closing notes (2026-12-24)

What the build changed, and why. Each point was found by a review that read the code, or by a test.

- **"They have not fought each other yet" was false for two club-mates** whose only bouts were at their club.
  The heading says "They have only fought each other in club Events".
- **The block follows the page.** Read once by the server, it said 2 under the third bout, and it named the old
  opponent when a side changed. It is read again when the bout ends, is corrected, reopened or voided, and when a
  side changes.
- **A bout's end is asked for by every open page at once.** One answer is many small reads on the database pool that
  also takes the live scores. Pages that ask together share one answer, kept only while it is being read.
- **An unknown address answers "nothing to show"**, not a 404: a hidden profile must answer as an unknown one.
- **The answer names the two Fighters.** The page's own names come from another read, and red and blue can be
  swapped between the two.
- **The history said "No matches yet." when a read failed**, and a failed "Load more" skipped 20 bouts. The
  opponents' profile check would have made both more frequent, so the window says a failure now.
- **A slow answer does not hold the score**: the server page waits 3 seconds for the block, then draws itself without it.
- **What it costs**, counted on the local stack with two unclaimed profiles: about 24 database reads for one answer, about
  320 for 50 pages that ask at once (1,200 with no sharing), about 33 for one page of a history. The two-address door stays on
  the API's own limit (120 a minute) for that reason.
- For a club member on a bout hidden from the public, the block lists public bouts only, so not the bout of the page.
- On a phone the "Meetings" button stands under its line: beside it, a name had 55 px.
- **Left open.** Two bouts can be read wrong, and no column can say it: one scored on a pad with no network and
  given as a forfeit at the desk before the pad's Start arrives; and a forfeit whose bout is completed again
  through `PATCH matches/:id/status`, which no screen calls. From a listed bout, Back returns to the bout, whose
  own Back then leads to the Event home. A block whose new read failed comes back at the next change or a reload.
