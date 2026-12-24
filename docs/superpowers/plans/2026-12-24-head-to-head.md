# Head-to-head Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a bout's public page, and a Fighter's public history, say how many times two Fighters met and who won.

**Architecture:** one pure rule counts and orders the bouts between two profiles. One service reads them and answers one shape through two public doors (by a bout, by two Fighters). One web component draws that shape in both places.

**Tech Stack:** NestJS 12, supabase-js (PostgREST), Next.js (web-public), Vitest, Playwright, `@myclash/i18n`.

**Spec:** `docs/superpowers/specs/2026-12-23-head-to-head-design.md`

## In plain words

Before a bout, people ask "have these two met before, and who won?". Today a reader opens one Fighter's history and looks for the other name by eye.

**Slice 1: the bout's page.** Under the history of the bout, a visitor reads:

```text
They have met 2 times
Martin 1 · Dupont 1
FAL · Longsword Open          longsword · 14 Mar 2025     forfeit
Lyon Open · Longsword         longsword · 2 Jun 2024      4–6 Dupont
FAL · Longsword Open          longsword · 16 Mar 2023     7–5 Martin
```

- _Forfeit._ Dupont withdrew before the 2025 bout. It is in the list and not in the count (ruling 1740). A bout that had started, then ended by forfeit, counts.
- _Club bouts._ Ten bouts in their club's own Events are in the list, marked "club", and not in the count (ruling 1741).
- _Only club bouts._ "They have not fought each other yet" would be false for these two. The page says "They have not fought each other in an open Event yet".
- _First time._ "First meeting on MyClash".
- _The bout ends while the page is open._ The block is read again once, so it never says 2 when the bout above it is the third. It waits up to 3 seconds, so that a full hall does not ask in the same instant.
- _A side changes while the page is open_ (the semi-final gives its winner, or Durand replaces Dupont). The old block goes at once and the block of the new pair comes.
- _A hidden profile, a team, an empty side._ No block at all.
- Each line opens its bout, and Back returns here. The bout on the page has the mark "this bout" and is no link.

**Slice 2: the history.** Each line of a Fighter's history gets a "Meetings" button beside the link to the bout. It opens the same block in the same window, with a way back to the list. An opponent whose public page does not answer has no button.

**Slice 3: the papers.** The product page, the architecture page, the archive.

What does not change: the pad, the TV screens, the organiser's app, the Swiss tie-break of the same name, and what the history shows today.

```
item 4  [ 0 papers ]->[ 1 rule + bout page ]->[ 2 history ]->[ 3 close ]
```

## Global Constraints

- Two profiles, A and B. By a bout, A is red. By two Fighters, A is the first slug.
- A result is `deriveMatchOutcome`, asked for each side. Never the scores; never "the other side of a loss".
- Fought = not (`end_reason` is `forfeit` or `black_card`, and `started_at` is null). `override` counts by its recorded winner.
- One exception, named: a pad starts and scores offline, the desk records a forfeit before the pad's queue arrives, and the late Start is refused (`late-press.ts`). `started_at` stays null, so that bout reads "forfeit". No other column can say it.
- Counted = fought, and `countsTowardStats` of its Event's kind.
- The bouts read: `status = 'completed'`, both entries public (`isPublicTournamentEmbed`).
- "Nothing to show" is the value `{ shown: false }`: a team side or an empty side, an entry with no profile, the same profile twice, a profile the public may not know of (`publiclyKnownProfileIds`), a profile merged away or erased (`isReachable`, the second half of the rule of a Fighter's public page).
- An unknown slug answers `{ shown: false }` too, not a 404: a hidden profile answers as an unknown one (ruling 174), and a hidden one gives "nothing to show".
- A bout hidden from the reader, or unknown, is a 404 "Match not found" on the first door, as its other reads.
- The answer names the two Fighters itself (`global_persons.display_name`, as the history): the page's own names come from another read, and red and blue can be swapped between the two.
- No profile id and no entry id on the wire.
- The profiles' check and the entries are read side by side: the database pool is shared with live scoring.
- The block is no part of the fallback poll (`refreshLive`).
- Every DB read asserts each distinct select string and filter (a paged read always asks once more, for the empty page). A failed read is a fault (`databaseFailed`), never "no bout".
- Strings in `publicApp.headToHead`, `en` and `fr`. `t()` has no plurals: a count of one has its own key. French avoids "ils".
- UI: tokens only; marks are `StatusBadge` `surface="light"` `size="sm"`; targets are 44px high; no new accent.
- No migration. Pins of `route-authz.test.ts` do not move; `public-routes.test.ts` gains two lines.
- One slice, one commit. The complexity gate counts test files: 400 lines a file, 50 a function.

## Review Focus

1. **The bout ends, is corrected, reopened or voided, or a side changes, while the page is open**: the block follows, and never shows the old pair under new names. (Task 1, `match-head-to-head.test.tsx`)
2. **Club-mates with club bouts only**: the heading does not say they never fought. (Task 1, `HeadToHead.test.tsx`)
3. **A profile merged away or erased**: no block, and no button in a history. (Tasks 1 and 2)
4. **One of them had other opponents in the shared Tournament**: those bouts are not listed. (Task 1, service test)
5. **A reader opens Meetings for one opponent, goes back, opens another before the first answer lands**: the second opponent's block shows. (Task 2)

## Files

| File                                                                                                                                                                 | Role                                                                                                                      | Task |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---- |
| `packages/types/src/head-to-head.ts` (new), `packages/types/package.json`                                                                                            | The answer's shape, types only, on the subpath `./head-to-head`                                                           | 1    |
| `apps/api/src/modules/fighters/head-to-head.ts` (new)                                                                                                                | The pure rule: lines, order, count                                                                                        | 1    |
| `apps/api/src/modules/fighters/head-to-head.service.ts` (new)                                                                                                        | The reads: a bout's two profiles, two slugs' profiles, the bouts between                                                  | 1, 2 |
| `apps/api/src/modules/fighters/head-to-head.controller.ts` (new), `fighters.module.ts`                                                                               | The two doors                                                                                                             | 1, 2 |
| `apps/web-public/src/lib/head-to-head.ts` (new)                                                                                                                      | The two paths and the read                                                                                                | 1, 2 |
| `apps/web-public/src/components/HeadToHead.tsx` (new)                                                                                                                | The block, for both places                                                                                                | 1    |
| `head-to-head-read.ts` (new) of that folder                                                                                                                          | Which pair is on the board, what of the bout changes the answer, and the page's read                                      | 1    |
| `apps/web-public/app/e/[eventSlug]/match/[matchId]/match-head-to-head.tsx` (new)                                                                                     | The block on the bout's page, kept true while the page is open                                                            | 1    |
| `page.tsx`, `match-live-view.tsx` of that folder                                                                                                                     | The server read, and the block last on the page                                                                           | 1    |
| `apps/api/src/modules/fighters/fighters.service.ts`                                                                                                                  | `MatchSummary.opponentSlug`                                                                                               | 2    |
| `apps/web-public/app/fighters/[slug]/_components/HistoryLine.tsx`, `Meetings.tsx` (new)                                                                              | A line with its button; the block in the window                                                                           | 2    |
| `apps/web-public/app/fighters/[slug]/_components/MatchHistoryModal.tsx`                                                                                              | Shows the list or one opponent's meetings                                                                                 | 2    |
| `scripts/side-readers-ledger.json`, `packages/api-client/src/generated/schema.ts`                                                                                    | The two API files that read sides; the generated client                                                                   | 1, 2 |
| `docs/code-quality-complexity-baseline.json`, `apps/api/tsconfig.build.json`, `public-routes.test.ts`, `scripts/e2e-server-api-stub*.mjs`, `fighter-history.test.ts` | Line-keyed entries, the fixtures' exclusion, the two routes, the stub's new read, the test that reads the window's source | 1, 2 |

---

### Task 0: The papers

**Files:** Modify `docs/notes/quick-wins-2026-10-08.md` (after the table of 1701 to 1709), the spec. Create this plan.

- [ ] **Step 1:** In the register, a section "Rulings — operator, 2026-12-23: head-to-head" with rows 1740 and 1741.
- [ ] **Step 2:** In the spec: the status line ("approved by the operator on 2026-12-23, being built"), the numbers 1740 and 1741 in the decisions table, and the corrections of this plan (the only-club heading, the erased profile, the unknown slug, the read when the bout ends).
- [ ] **Step 3:** `pnpm exec prettier --check` on the three files, `pnpm quality:docs-drift`. Commit `docs(specs): the plan of head-to-head, and rulings 1740 and 1741`.

---

### Task 1: The rule, the read by a bout, the block on the bout's page

**Interfaces — Produces:**

```ts
// @myclash/types/head-to-head
export type HeadToHeadResult = 'a' | 'b' | 'draw' | 'double_loss';
export interface HeadToHeadLine {
  matchId: string;
  eventSlug: string;
  eventName: string;
  /** The Event's first day, a plain day. */
  eventDate: string;
  tournamentName: string;
  weapon: string | null;
  fought: boolean;
  club: boolean;
  /** Null on a line that is not fought. */
  scoreA: number | null;
  scoreB: number | null;
  result: HeadToHeadResult;
}
export interface HeadToHeadCount {
  meetings: number;
  winsA: number;
  winsB: number;
  draws: number;
  doubleLosses: number;
}
export interface HeadToHeadShown {
  shown: true;
  nameA: string;
  nameB: string;
  count: HeadToHeadCount;
  /** Newest first. */
  lines: HeadToHeadLine[];
}
export type HeadToHead = { shown: false } | HeadToHeadShown;

// head-to-head.ts
export interface BoutBetween {
  id: string;
  /** A's side in this bout. */
  sideOfA: 'red' | 'blue';
  bout: MatchRowOfTwo; // the `matches` columns of the read, snake_case
  tournament: TournamentOfTwo; // name, weapon, events(name, slug, start_date, event_kind)
}
export function headToHeadOf(
  bouts: readonly BoutBetween[],
): Pick<HeadToHeadShown, 'count' | 'lines'>;

// head-to-head.service.ts
class HeadToHeadService {
  ofBout(matchId: string): Promise<HeadToHead>;
}

// web-public
export function boutHeadToHeadPath(matchId: string): string;
export function readHeadToHead(apiUrl: string, path: string, init?): Promise<HeadToHead | null>;
/** The two Fighters on the board; null for a team bout and for a side not known yet: no read. */
export function pairOf(match: MatchRow): string | null;
/** What of the bout changes the answer: its result once it is over. */
export function resultOf(match: MatchRow): string;
export function HeadToHeadBlock(props: {
  answer: HeadToHeadShown;
  returnTo: string;
  thisBoutId?: string;
});
```

- [ ] **Step 1: The rule's failing test**, `head-to-head.test.ts`, one table; each row gives bouts and the expected `count` and `lines[].{fought, club, result, scoreA, scoreB}`:
  - ruling 1740's story: 7-5 A, 4-6 B, a forfeit never started → `{ meetings: 2, winsA: 1, winsB: 1, draws: 0, doubleLosses: 0 }`, three lines, the forfeit's scores null;
  - ruling 1741's story: two open bouts and ten club ones → `meetings: 2`, twelve lines, a club line keeps its score and result;
  - a forfeit with `started_at` → counted, with its score; a `black_card` with `started_at` → counted; a `black_card` never started → not fought;
  - an `override` never started, won on the lower score → counted for its recorded winner;
  - no winner → `draw`; `max_doubles` → `double_loss`, counted, no win for either;
  - a club bout that is also a forfeit → `fought: false, club: true`;
  - A as blue: the scores and the result follow A;
  - order: Event day, newest first; inside one Event by `started_at ?? scheduled_at ?? created_at`, compared as instants (`2026-03-14T09:00:00+00:00` is before `2026-03-14T09:00:00.5+00:00`).
- [ ] **Step 2:** Run `pnpm --filter @myclash/api exec vitest run src/modules/fighters/head-to-head.test.ts`: red, no module.
- [ ] **Step 3:** The types file with its `package.json` subpath (as `./public-team`), then `headToHeadOf`. Build `@myclash/types`. Green.
- [ ] **Step 4: The service's failing test**, `head-to-head.service.test.ts`, over `mockSupabase` seeded tables. Each case seeds a real past bout between the two, so "nothing to show" can go red:
  - the public case: names, count, one line; each distinct select string and filter;
  - the bouts of A against a third Fighter in the shared Tournament are not listed;
  - an entry of A in a draft Tournament, or in a TEST Event, gives no line; a `voided` and a `running` bout give no line;
  - `{ shown: false }` for: a team side, an empty side, a Person with no profile, the same profile on both sides, A hidden, B hidden, a merged profile, an erased one;
  - no bout before → `{ shown: true, count.meetings: 0, lines: [] }`;
  - an unknown bout → `NotFoundException('Match not found')`; each failed read → `OwnWordsError(lostOf(…))`;
  - `JSON.stringify(answer)` holds no profile id and no entry id.
- [ ] **Step 5: The service.** Reads, in order: the bout's two entries' ids; their Persons' `global_person_id`; the two profiles (`id, display_name` and `REACHABLE_COLUMNS`) with `publiclyKnownProfileIds`; both profiles' entries with `tournaments(name, weapon, status, events(name, slug, start_date, status, event_kind))`, kept when public and when the other profile has an entry in the same Tournament; then the completed bouts of A's kept entries through `readEveryRowOfListOrFault`, kept in memory when the other side is one of B's. Green.
- [ ] **Step 6: The door.** `head-to-head.controller.ts`, `@Public()`, `PUBLIC_LIVE_READ_THROTTLE`, `GET matches/:id/head-to-head` through `ParseUUIDPipe`, gated by `matchVisibility` as `TeamScorersController`. Test: a public bout to an anonymous reader; a draft Event's bout is `NotFoundException('Match not found')` to her and the service is not asked; a member of the club reads it. Add the route to `public-routes.test.ts`. Register controller and service in `FightersModule`. Run the DI and route-authz tests.
- [ ] **Step 7: The words**, `publicApp.headToHead` in `en` and `fr`: `met`, `metOnce`, `notFought`, `notFoughtInOpen`, `firstMeeting`, `winsLine` (`{nameA} {winsA} · {nameB} {winsB}`), `draws`, `oneDraw`, `doubleLosses`, `oneDoubleLoss`, `draw`, `doubleLoss`, `forfeit`, `club`, `thisBout`. English of the first four: "They have met {count} times", "They have met once", "They have not fought each other yet", "They have not fought each other in an open Event yet"; `firstMeeting`: "First meeting on MyClash".
- [ ] **Step 8: The block's failing test**, `HeadToHead.test.tsx` (jsdom, `I18nProvider`): each heading above by its case; draws and double losses only when there is one, one and two; a line's winner by name; "forfeit" with no score; "club" with its score; `thisBoutId` marked and no link; the other lines' `href` is `boutPageHref(eventSlug, matchId, returnTo)`; the French count of one.
- [ ] **Step 9:** `HeadToHeadBlock`, green.
- [ ] **Step 10: The bout page's failing test**, `match-head-to-head.test.tsx`: the server page asks the door with the login and hands the answer down; a failed read hands down null, logs, and the page is drawn; `{ shown: false }` draws nothing; a bout pushed `completed` asks once more and shows the new count; a score change while running asks nothing; a corrected winner on a completed bout asks again; a late first answer does not replace a later one; a failed new read hides the block; a completed bout reopened, and one voided, asks again; a side filled asks at once and shows the block; another Fighter on a side: the old block is gone before the new answer lands; the read of an ended bout waits (0 to 3 s, `Math.random`), and that of a new pair does not. The server's read starts after the bout's own answer, and asks nothing for a team bout or an empty side.
- [ ] **Step 11:** `readHeadToHead` (a 404 is a `console.warn`, any other failure a `console.error`, as `readTeamScorers`), `match-head-to-head.tsx`, the read in `page.tsx` chained after the bout's own, as `fetchScorers` (read side by side, a bout that ends between the two would show "completed" over a count without it, and that page opens no channel to heal), the block after `MatchEventFeed`. The four tests that mount `MatchLiveView` take the new prop (`live-channel-line-ups`, `match-live-view.duels`, `team-bout`, `who-scored.page`). Green.
- [ ] **Step 12:** Teach `scripts/e2e-server-api-stub.mjs` the seventh read, in a sibling file (the stub is 384 lines): `bout-1` has itself and `bout-nameless`, every other bout `{ shown: false }`. Its test: the 404 list and the answers. Browser story `tests/a11y/head-to-head.spec.ts`: the block shows on `bout-1`, axe finds nothing critical, a line leads to its bout with this page as its way back.
- [ ] **Step 13:** `pnpm openapi:client`; the reader lines of `scripts/side-readers-ledger.json` (`individual-only`: a team side answers nothing) and the `rawSideAssignments` line of `head-to-head.ts` (count 3); the complexity gate; breaks file `breaks-item4-s1.mjs`, every rule of the Global Constraints seen red; `gates-select.sh`; independent review; fix wave.
- [ ] **Step 14:** Commit `feat(public): a bout's page says how many times the two fighters met, and who won`.

---

### Task 2: The read by two Fighters, the opponent's slug, the "Meetings" button

**Interfaces — Consumes:** `HeadToHeadBlock`, `readHeadToHead`, the service's private read between two profiles.

**Interfaces — Produces:**

```ts
class HeadToHeadService {
  ofFighters(slugA: string, slugB: string): Promise<HeadToHead>;
}
interface MatchSummary {
  /** The opponent's public page; null when that page does not answer. */
  opponentSlug: string | null;
}
export function versusPath(slug: string, otherSlug: string): string; // each part encoded
```

- [ ] **Step 1: Failing tests, API.** `ofFighters`: A is the first slug, and the reverse order turns the scores round; an unknown slug, a hidden one and the same slug twice each answer exactly `{ shown: false }`; the select and the `.in('slug', …)` filter. The door `GET fighters/:slug/versus/:otherSlug`, `@Public()`, `CATALOG_READ_THROTTLE`; its line in `public-routes.test.ts`.
- [ ] **Step 2:** The method and the door. Green.
- [ ] **Step 3: Failing tests, history** (`fighters.opponent-slug.test.ts`): a public opponent has her slug; a hidden, a merged, an erased one and one with no profile have null and keep their name; the opponents' select string holds `global_person_id`, `slug` and the `REACHABLE_COLUMNS`; the profiles are asked about in one question for the page; a failed read of the opponents is a fault now, with its test (today it shows blank names).
- [ ] **Step 4:** `opponentSlug` through `withFighterSlugs`, the rows with no profile left out before it is asked (as `fighterSlugsOf`). A plain `.in('id', …)`: a page holds 100 opponents at most. The history's door takes `CATALOG_READ_THROTTLE`. Extract the opponents' read to `history-opponents.ts`: `listMatchesPaginated` is over the function cap already and may not grow. Green.
- [ ] **Step 5: The words**: `meetings` "Meetings", `meetingsWith` "Meetings with {name}" (the button's accessible name), `backToHistory`, `loadFailed`, `nothingToShow`.
- [ ] **Step 6: Failing tests, window** (`MatchHistoryModal.test.tsx`): a line with a slug has a link and a button that are siblings, never one inside the other; one with none has no button; the button shows the block, read from `versusPath`; Back shows the list again, with the pages already loaded; the focus goes to the way back, then to the same line's button (the window's focus trap moves it only when the window opens or closes); the race of Review Focus 5; a failed read says so; `{ shown: false }` says so; a line of the block returns to `/fighters/<slug>`.
- [ ] **Step 7:** `HistoryLine.tsx`, `Meetings.tsx`, the window. Green. The history's stories in `tests/a11y/league-links.spec.ts` move with the line: `history-line` stays on the row, its link is asked inside it (a row has no `href`, so the "no link" story asks for a link count of 0); `src/lib/fighter-history.test.ts` reads `HistoryLine.tsx` in place of the window; one new story opens Meetings and runs axe.
- [ ] **Step 8:** As Step 13 of Task 1, with `breaks-item4-s2.mjs`; the pinned count of `fighters.service.ts` in the ledger is counted again.
- [ ] **Step 9:** Commit `feat(public): a fighter's history shows her meetings with one opponent`.

---

### Task 3: Close

**Files:** Modify `myclash.md` (For spectators), `docs/ARCHITECTURE.md` (§11quinquies.4), `docs/design/web-public.md` (the block's marks). Move the spec to `docs/superpowers/archive/specs/`, delete this plan.

- [ ] **Step 1:** Write what the code does now, with its two doors, "nothing to show" and the two rulings. The spec gets its built status and closing notes: what differs, what is named and not fixed.
- [ ] **Step 2:** Independent review of the whole item (`code-architecture-reviewer`: the code, not a conclusion). Live check on the local stack: real API, real web-public, the two stories of rulings 1740 and 1741, and the number of queries of one answer and of one history page.
- [ ] **Step 3:** `pnpm quality:docs-drift`, prettier. Commit `docs(specs): head-to-head is built: the spec is archived, the plan goes`.
- [ ] **Step 4:** Report, handoff, memory. No push.
