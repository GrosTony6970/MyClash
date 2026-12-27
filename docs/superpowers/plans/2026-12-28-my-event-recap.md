# My Event Recap Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everybody who did something at an Event finds up to five true cards about it in their personal space, and
sends one as a picture that their phone drew.

**Architecture:** One leaf module answers the cheap question "what did this person do here, and is it over?" for the tab,
the page and the Monday message. One API route answers the cards as values, never as sentences. The public app turns
values into words, draws each card once on a canvas, shows that picture and shares that same file.

**Tech Stack:** PostgreSQL 17 (one plain SQL migration), NestJS 11 + Fastify, BullMQ, React 19.3, Next 16.5, Canvas 2D,
Web Share, Vitest, Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-28-my-event-recap-design.md`. Read it first: its two tables of rulings (1900 to 1928) are the rules, its table of cards is the content, and this plan does not repeat them. The look is the mockup
`C:\Users\Tony\.claude\plans\motion-tools\recap-mockups\index.html`, look C ("The poster"): its sizes and places, never
its code.

## In plain words

Task 1 teaches the server one question: what did this person do at this Event, and is it over? Task 2 answers the cards of
a Fighter: the place, the best win, the best number, the people met. Task 3 adds the cards of teams, referees, the table,
instructors and people of the Workshops. Task 4 draws a card as a picture and proves that no name leaves its frame.
Task 5 adds the tab, the banner and the Share button: from there the feature can be used. Task 6 sends the message on
Monday morning, with its switch. Task 7 updates the documents and shows the operator real cards.

After each task everything that exists today works as before. If the work stops after Task 4, nobody sees a half-made
feature.

## Global Constraints

- One task = one commit, on `feat/motion-and-moments` in `.claude/worktrees/motion`. No push and no merge before the
  operator says so. Never `git clean -fdx`: `.superpowers/sdd/2026-12-26-ceremony-screen/` must stay.
- Scripts and commit messages go through a file (`git commit -F file`). No heredoc. Stage explicit paths.
  `git log --oneline -1` before staging. Never touch the stash. Stop only processes that you started, by their id: ports
  3000 to 3004 are shared by other sessions.
- Before Task 1: `git fetch`; if `origin/main` moved, compare the migration numbers, then `git rebase origin/main`,
  `pnpm install`, `pnpm turbo run build --filter="./packages/*"`. After every edit of a package, build it before a
  consumer's typecheck or test: the apps read `dist`. Never two turbo builds side by side.
- Between commits: `gates-par.sh` of `C:\Users\Tony\.claude\plans\motion-tools\` (or `gates-select.sh`). The full chain
  runs once, before the merge. Run a gate directly, never through turbo's cache.
- **Hard rule 1.** Points are priced by `exchangeDeltas`, results by `boutOutcomes`, places by
  `TournamentPlacementService`. No second copy of any of them. Nothing computed is stored.
- **Hard rule 6.** Every string in `en` and `fr`. The words of the cards and of the recap page are the new namespace
  `recap`; it never enters `packages/i18n/src/surfaces/public.ts`. Shared words are only: the tab, the two banner
  sentences, the label of the switch. `t()` has no plurals: write the singular and the plural as two keys.
- **Weight.** The public app has 393 bytes gzip left (`391 * 1024`). `pnpm perf:bundle:build`, then `pnpm perf:bundle`, at the end
  of Tasks 5 and 6. Over the limit: stop and tell the operator. Never raise it.
- **Only what the public can see counts**: a Tournament that `isPublicTournamentEmbed` keeps, a Workshop that
  `isWorkshopNews` keeps, an Event that `isPublicEvent` keeps. Nobody, an organiser included, has a recap of a draft or of
  a test Event.
- **Exact values.** Picture 1080 × 1350. At most 5 cards, the cover included. A run of wins from 3. Fastest hit up to
  10 000 ms. Time at the piste from 30 minutes in all, a bout over 2 hours not counted. Rankings kept 10 minutes. The
  message between 09:00 and 12:00 on the Event's clock, the day after its last day. Fonts waited for 5 seconds.
- **No name and no id of an opponent** leaves the server (rulings 1902, 1917). The spec's test 8 searches the whole answer.
- Mocks ignore `.select()` columns and `.rpc()` arguments: assert the select string.
- A read that can pass 1,000 ids goes through `readEveryRowOfListOrFault`; a failed read is a fault, never "nothing".
- A guard's test goes red without the guard: remove it, watch, restore with `git restore`.
- **Complexity gate:** 400 lines a file, 50 a function. `me-events.service.ts`, `notification-scheduler.worker.ts`,
  `workers.module.ts` and `notifications.service.ts` are over or near it: they take a call, no logic. After each edit of a
  baselined file run `pnpm quality:complexity` and re-point by a targeted merge.
- Tokens only. A canvas reads its inks from the tokens; no hex in the code.
- No real person in a fixture. Use Léa Fontaine, Tom Mercier, Anna Roussel, Paul Girard, Iris Morel, Zoé Lambert, and the
  Event "Open des Deux Rives".
- User-facing texts and code comments use the nouns of `docs/HIERARCHY.md`. "Bout" is the word of the cards for a Match.

## Review Focus

Five conditions that the spec implies and that no task would meet by itself. Each has its test in the task named.

1. **A win with the lower or the equal score** (an `override`, a bout won on a tiebreak). "Best win 3–5" would look like a
   mistake. Such a bout is never the best win. Task 2.
2. **The same person has two Registrations in one Event** (longsword and sabre) and meets the same opponent in both. The
   opponent counts once, and the run of wins follows the clock, not the Tournament. Task 2.
3. **She leaves the page, or signs out, while the pictures are being drawn.** No error, no picture of her on the next
   person's screen, and every object URL is given back. Task 5.
4. **A phone turned on its side, and a card swiped while "Share" is pressed.** The button shares the card that was in view when
   it was pressed. Task 5.
5. **An unknown zone, and one Event that fails.** The message job reads the zone as the default one, warns, and still serves the
   Events after a failed one. Task 6.

## Where this plan differs from the spec

- **Visibility.** The spec moves the private reads of `MeEventsService` to a shared leaf. With "only what the public can see
  counts" no such move is needed: `isPublicTournamentEmbed` and `isWorkshopNews` are pure. An organiser loses a recap of a
  draft, which ruling 1908 ("only she can open it") does not ask for. Task 7 corrects the sentence in the design.
- **"Compared with an approved picture" (test 19).** This repo has no screenshot test, and Windows and CI draw letters
  with different edges. So the drawing answers the list of boxes it placed. The tests check the boxes, the inks at known
  points, and that nothing is outside the frame. The operator approves the pictures themselves on a contact sheet (Task 7).
- **A disqualified Fighter's cover** says what the other covers say, with no word on the disqualification.
- **No nested provider.** The page translates the cards with a translator of its own (Task 5). The spec's goal stays: the words
  of the cards load on this route alone.
- **Ruling 1929 (the designer's):** the members of a disqualified **team** are treated as a disqualified Fighter is (1925).

## File map

| File                                                                                    | Job                                                             | Task |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---- |
| `packages/types/src/recap.ts` (subpath `./recap`)                                       | the shape of the answer, shared by the API and the page         | 1    |
| `apps/api/src/modules/recap/recap-parts.ts`                                             | pure: from rows to "did / over / disqualified"                  | 1    |
| `apps/api/src/modules/recap/recap-parts.service.ts`, `recap-parts.module.ts`            | its reads; a leaf that imports `SupabaseModule` alone           | 1    |
| `apps/api/src/modules/me/me-event-recap.ts`                                             | `withRecapReady`, beside `withOwnPhotos`                        | 1    |
| `apps/api/src/common/kept-answers.ts`                                                   | `KeptAnswers`, moved from `modules/presentation/`               | 2    |
| `apps/api/src/modules/tournament-placement/kept-placements.service.ts`                  | the rankings kept ten minutes, for the big screen and the recap | 2    |
| `apps/api/src/modules/recap/recap.module.ts`, `recap.controller.ts`, `recap.service.ts` | the route and its reads                                         | 2    |
| `apps/api/src/modules/recap/cards-fighter.ts`                                           | pure: places, best win, best number, people met                 | 2    |
| `apps/api/src/modules/recap/pick-cards.ts`                                              | pure: the order of the spec's table, four at most               | 2    |
| `apps/api/src/modules/recap/cards-team.ts`, `cards-crew.ts`, `cards-workshop.ts`        | pure: the other cards                                           | 3    |
| `packages/i18n/src/messages/{en,fr}/recap.ts`                                           | the words of the cards and of the page                          | 4    |
| `apps/web-public/src/lib/recap/card-face.ts`                                            | from a card's values to its words, in one language              | 4    |
| `apps/web-public/src/lib/recap/text-box.ts`                                             | a text that shrinks, breaks, then ends with "…"                 | 4    |
| `apps/web-public/src/lib/recap/draw-card.ts`                                            | one card on a canvas; answers the boxes it placed               | 4    |
| `apps/web-public/src/lib/recap/card-picture.ts`                                         | fonts, inks, photo, canvas, file                                | 4    |
| `apps/web-public/app/me/events/[eventSlug]/recap/{layout.ts,page.tsx}`                  | the route                                                       | 5    |
| `apps/web-public/src/components/me/recap/{RecapCards,RecapBanner}.tsx`, `use-recap.ts`  | the row of cards, the banner, the read                          | 5    |
| `apps/web-public/src/lib/recap/share-picture.ts`                                        | Share or Save                                                   | 5    |
| `packages/db/migrations/0361_recap_notice_switch.sql`                                   | `notification_preferences.recap_ready`                          | 6    |
| `apps/api/src/workers/recap-ready.worker.ts`                                            | the hourly job                                                  | 6    |

---

### Task 1: What a person did at an Event, and is it over

**Files:**

- Create: `packages/types/src/recap.ts`; add the subpath `./recap` to `packages/types/package.json` and the name to the list in
  `packages/types/scripts/check-root-barrel.mjs`
- Create: `apps/api/src/modules/recap/{recap-parts.ts,recap-parts.test.ts,recap-parts.service.ts,recap-parts.service.test.ts,recap-parts.module.ts}`
- Create: `apps/api/src/modules/me/me-event-recap.ts`, `me-event-recap.test.ts`
- Modify: `apps/api/src/modules/me/me.controller.ts:59-69` (wrap the answer), `me.module.ts` (import the leaf)

**Interfaces — produces:**

```ts
// recap-parts.ts
export interface RecapPerson {
  eventId: string;
  userId: string;
  /** The claimed `persons` row of the Event; null for a referee or instructor with a profile alone. */
  personId: string | null;
  globalPersonId: string | null;
}
export interface RecapPart {
  did: { fought: boolean; refereed: boolean; followed: boolean; taught: boolean };
  over: boolean;
  disqualified: boolean;
}
export const isReady = (part: RecapPart | undefined): boolean; // over, and one of `did`
export const partKey = (person: Pick<RecapPerson, 'eventId' | 'userId'>): string;

// recap-parts.service.ts
class RecapPartsService {
  /** For the tab, the page and the message: one owner of the question. */
  partsOf(people: readonly RecapPerson[], now: Date): Promise<Map<string, RecapPart>>;
  /** Her rows in these Events, from her account. */
  peopleOfUser(userId: string, eventIds: readonly string[]): Promise<RecapPerson[]>;
  /** Every account that may have a part in one Event (Task 6). */
  peopleOfEvent(eventId: string): Promise<RecapPerson[]>;
}
// me-event-recap.ts
export function withRecapReady<E extends MyEvent>(parts: RecapPartsService, events: E[], userId: string, now: Date):
  Promise<(E & { recapReady: boolean })[]>;
```

`packages/types/src/recap.ts` holds the answer of Task 2 (see its block). Write the whole file in this task, types only.

**The reads.** Each goes through `readEveryRowOfListOrFault`, which refuses a row with no `id`. Assert each select string.
A double answers a row cut to the columns that the select names (write one helper, `onlySelected`, in the test's
fixtures), so that a forgotten column goes red. Step 5b holds each select against the schema of the migrations.

- Events: `id, status, start_date, end_date, timezone, event_kind`.
- Entries: `registrations` by `person_id`: `id, person_id, status, tournaments(id, status, events(id, status, event_kind))`.
- Their bouts: `matches` by the entries, status `completed`:
  `id, red_registration_id, blue_registration_id, started_at, end_reason`. Fought = not (`started_at` null and
  `GIVEN_UP_REASONS` holds the reason), as `boutsWonIn` counts.
- Teams: `boutsFoughtBy(db, personIds)` says which bouts are hers. It counts a forfeit and holds no Start, so read those
  bouts by id (`id, started_at, end_reason, red_team_id, blue_team_id`) and apply the same "fought". Read
  `teams(id, out_status, tournaments(id, status, events(id, status, event_kind)))`: `out_status` `disqualified` makes each
  of its members disqualified there (ruling 1929).
- Duties: `referee_assignments.person_id` holds a **profile's** id, so the key is `globalPersonId`. `refereesOfBouts` gets an
  optional `eventIds` that narrows its first read, or one user's question would read a whole career. Asked by
  `person_id` with `eventIds` for one user, by `event_id` when all the people are of one Event. `boutsBy` selects
  `id, pool_id, lice_id, status, started_at, end_reason, phases(tournaments(id, status, events(id, status, event_kind)))`
  with **no** status filter.
- Followed: `workshop_enrollments` by `user_id` (it holds a `persons.id`), status `confirmed`:
  `id, user_id, workshop_session_id, checked_in_at, check_in_source, workshop_sessions(id, starts_at, ends_at, status, workshops(id, status, duration_minutes, events(id, status, event_kind)))`;
  then, by `workshop_session_id`, the rows with `check_in_source` `hand` and a `checked_in_at`: `id, workshop_session_id`.
- Taught: `workshop_instructors` by `global_person_id`. It reaches the sessions through the Workshop:
  `id, global_person_id, workshops(id, status, duration_minutes, events(id, status, event_kind), workshop_sessions(id, starts_at, ends_at, status))`.

**What it costs `GET me/events`**, which the sidebar and each page of the personal space read:

- only Events whose first day has come are asked;
- the part of a `completed` or `archived` Event is kept 10 minutes in memory, by account and Event;
- a read that fails is reported (`reportDatabaseFault`) and gives `recapReady: false`. The list itself never fails because of
  the recap: a missing tab is better than an empty personal space.

**What "over" means** (1911, 1912): the Event is `completed` or `archived`; or all of these hold: each Tournament of an entry
with status `registered` or `checked_in`, or with a fought bout, or of a live seat, is `completed`; each bout of a duty is
`completed` or `voided`, or its Tournament is `completed`; each session followed or taught, not `cancelled`, has ended at
`now`. A session ends at `ends_at`, else `starts_at` + `duration_minutes`, else at `eventOpenWindow(event).closesAt`.
A person with a waiting-list entry, a waitlisted seat or a refused one is held back by none of them.

- [ ] **Step 1: Write the failing tests of the pure part** (`recap-parts.test.ts`), one `it` for each line:

| Case                                                                            | Expected                              |
| ------------------------------------------------------------------------------- | ------------------------------------- |
| one Tournament `completed`, one `running`, both fought                          | `over: false`; both completed: `true` |
| a `waitlist` entry in a running Tournament beside a completed one               | `over: true`                          |
| a `withdrawn` entry with five fought bouts, Tournament completed                | `fought: true`, `disqualified: false` |
| a `withdrawn` entry with a fought bout, Tournament running                      | `over: false`                         |
| a `disqualified` entry; a member of a team whose `out_status` is `disqualified` | `disqualified: true`                  |
| a team whose only bout was given up before its Start                            | `fought: false`                       |
| a registered entry with no fought bout, Event completed                         | every `did` false, `isReady` false    |
| a bout given up before its Start as the only bout                               | `fought: false`                       |
| a duty on a `scheduled` bout, its Tournament `running`                          | `over: false`                         |
| the same with the Tournament `completed`; and a `voided` bout in a running one  | `over: true`                          |
| a duty whose bouts are all voided or unfought                                   | `refereed: false`                     |
| a session that ends at 16:00, asked at 15:59 and 16:00                          | `false`, `true`                       |
| a session with no `ends_at`, start 14:00, length 90, asked at 15:29 and 15:30   | `false`, `true`                       |
| a session with neither, Event running                                           | `over: false`                         |
| ticks: another person `hand`, hers none                                         | `followed: false`                     |
| ticks: another person `desk`, hers none                                         | `followed: true`                      |
| a cancelled session                                                             | holds nothing back, `followed: false` |
| Event `completed` or `archived` with a running Tournament                       | `over: true`                          |
| a draft Tournament, a draft Workshop, a test Event                              | as if they did not exist              |

- [ ] **Step 2: Run them.** `pnpm --filter @myclash/api exec vitest run src/modules/recap` — FAIL, the module is missing.
- [ ] **Step 3: Write `recap-parts.ts`** until they pass: pure functions over the rows above, no Nest, no client.
- [ ] **Step 4: Write the failing tests of the service**: the select strings; a failed read of each table throws and names the
      table; `peopleOfEvent` gives one row for an account that has a roster row and a profile; a person with two duties on one bout
      appears once; 250 entries are read in pieces.
- [ ] **Step 5: Write the service and its module.** `imports: [SupabaseModule]` and nothing else, so that `MeModule` and the
      worker can both take it. Prove it: `pnpm --filter @myclash/api exec vitest run src/module-graph.test.ts`.
- [ ] **Step 5b: Hold each select against the schema:** run `apps/api/src/common/db-schema-conformance.test.ts`, which
      reads selects written out in full: write each one as one literal, never built from parts.
- [ ] **Step 6: `withRecapReady`**, test first: true for an over Event with a fought bout; false for a running one; a failed read
      gives false, is reported, and keeps the list; an Event that starts tomorrow is not asked; a completed Event asked twice in ten
      minutes is read once. **One test counts the requests** of one call for a person with three Events, two of them completed, and
      pins the number. Wire it in `MeController.events` around `withOwnPhotos`.
- [ ] **Step 7: Falsify.** Drop the `waitlist` rule, the `hand` rule and the "Tournament completed" rule of a duty one at a time:
      each turns its own test red. Restore.
- [ ] **Step 8: Gates and commit.** `pnpm openapi:emit` and `pnpm openapi:client` if the answer's schema moved.
      `feat(api): what a person did at an Event, and whether it is over (rulings 1911, 1912)`

---

### Task 2: The cards of a Fighter

**Files:**

- Move: `modules/presentation/kept-answers.ts` and its test to `apps/api/src/common/`
- Create: `modules/tournament-placement/kept-placements.service.ts` and test; provide and export it in the module
- Modify: `modules/presentation/presentation-numbers.service.ts` (use the keeper; its `rankings` field goes)
- Create: `modules/recap/{recap.module,recap.controller,recap.service,cards-fighter,pick-cards}.ts` and their tests
- Modify: `app.module.ts`; the generated API schema; `packages/types/src/presentation.ts` and its test (two functions, below)

**Interfaces — produces** (`@myclash/types/recap`):

```ts
/** The round's token (`bracketToken`, or `S3` for Swiss): the page names it with `roundLabel`. A Pool: its name. */
export interface RecapStage {
  token: string | null;
  pool: string | null;
}
export interface RecapPlace {
  tournament: string;
  weapon: string | null;
  team: string | null;
  place: number | null;
  of: number | null;
  reached: RecapStage | null;
}
/** The rows `buildBoutFlow` draws from: she is always 'red', and the other side has no id. */
export interface RecapScoreLine {
  exchanges: {
    sequence: number;
    type: 'clean' | 'afterblow' | 'double' | 'no_exchange';
    occurredAt: string;
    clockTimeMs: number | null;
    scoringSide: 'red' | 'blue' | null;
    scoreDelta: number | null;
    defenderDelta: number | null;
  }[];
  penalties: { sequence: number; occurredAt: string; side: 'red' | 'blue'; scoreDelta: number }[];
  matchFormat: MatchFormatConfig;
  phaseType: PhaseType;
  endReason: string | null;
}
export type RecapCard =
  | { kind: 'places'; best: RecapPlace; others: RecapPlace[] }
  | {
      kind: 'bestWin';
      weapon: string | null;
      team: string | null;
      hers: number;
      other: number;
      stage: RecapStage | null;
      at: string | null;
      line: RecapScoreLine | null;
    }
  | { kind: 'crew'; piste: number; table: number; bouts: number; pistes: number }
  | { kind: 'taught'; titles: string[]; people: number }
  | { kind: 'workshops'; workshops: { title: string; instructors: string[] }[] }
  | { kind: 'teammates'; team: string; names: string[] }
  | { kind: 'winsInARow'; wins: number; bouts: number }
  | { kind: 'points'; points: number; bouts: number; fastestMs: number | null }
  | {
      kind: 'peopleMet';
      opponents: number;
      firstTime: number | null;
      clubs: { name: string; met: number }[];
    }
  | { kind: 'timeAtPiste'; ms: number }
  | {
      kind: 'medalBouts';
      bouts: { medal: 'final' | 'third'; weapon: string | null; at: string | null }[];
    }
  | { kind: 'thankYou'; fighters: number }
  | { kind: 'practice'; ms: number; others: number };
export interface RecapDid {
  bouts: number;
  weapons: string[];
  crewBouts: number;
  followed: number;
  taught: number;
}
export type RecapAnswer =
  | { ready: false }
  | {
      ready: true;
      event: { name: string; startDate: string | null; endDate: string | null; timezone: string };
      person: {
        givenName: string;
        familyName: string;
        club: string | null;
        photoUrl: string | null;
      };
      did: RecapDid;
      cards: RecapCard[];
    }; // four at most: the cover is the page's own
```

```ts
// kept-placements.service.ts — one shared keeper, 10 minutes, 500 at most
class KeptPlacementsService {
  /** `over`: the Tournament or its Event is completed, so an undecided ranking is kept too (1921). */
  of(
    tournamentId: string,
    over: boolean,
  ): Promise<Pick<TournamentPlacements, 'byEntrantId' | 'decided'>>;
}
// pick-cards.ts
export function pickCards(cards: Partial<Record<RecapCard['kind'], RecapCard>>): RecapCard[];
```

- The keeper's key is the id with `over`, so the big screen (`over: false`) never reads a kept undecided ranking.
- Route: `GET me/events/:eventId/recap`, `ParseUUIDPipe`, the caller through `requireRequestUserId`
  (`common/auth/request-user.ts`, as `my-photos.controller.ts` does). An Event that is unknown, not public, or to which
  the caller has no tie answers `eventNotFound(eventId)`, one 404 for the three.
- `pickCards` takes the order of the spec's table: places, bestWin, crew, taught, workshops, teammates, winsInARow or
  points, peopleMet, timeAtPiste, medalBouts, thankYou, practice; the first four.
- **Bouts:** her finished, fought bouts of the Event's public individual Tournaments, in the order `started_at`, then
  `scheduled_at`, then `id`. Embed `BOUT_RULES`, `LIST_BOARD_ROUNDS`, `match_number_label`, the Pool's name, the slot's round
  and position, `phases(type, config_json)`.
- **Stage:** never `computeMatchKind`: it does not know a double elimination and calls the winners' final "final". The token comes
  from `bracketToken` with `roundCodeShapeFromConfig(config_json)`, or `S<n>`. Two functions join `presentedStageOf` in
  `packages/types/src/presentation.ts`, over the same `BoutPlace`:
  - `medalBoutOf(place): 'final' | 'third' | null`: null unless `presentedStageOf` is `finals`; `third` for `isBronzeBout` and for the
    last losers' round of a second chance for gold; else `final`.
  - `boutDepth(place): number`, "how far": a final 1000, a bout for third place 999, a play-in 0, round `r` of a single elimination or of
    the winners' side `r`, losers' round `k` `1 + k / 2` (the losers of winners' round `r` enter losers' round `2(r - 1)`).
- **Best win:** won by `boutOutcomes`, `GIVEN_UP_REASONS` does not hold its reason, and her number on
  `boardOf({ ...row, ...listBoardOf(row) })` is **greater** than the other's. Bracket first, by `boutDepth`; else the largest margin;
  equal: the later one. `listBoardOf` reads the `match_rules` that `BOUT_RULES` embeds: never embed it twice.
- **Run of wins:** over all her bouts of the Event by the clock. A bout ended by a given-up reason is stepped over: it
  neither adds nor breaks. A draw or a loss breaks.
- **Points:** `exchangeDeltas(row, afterblowModeOf(rules), unit)` with the bout's own copy (`boutRulesOf`), her side, voided rows
  out. The unit is what the scorer reads, as `MatchesService.getBoutPricing` does: `scoredRuleset` for `boutEngineOf(row)`, then
  `scoredMatchFormat(rules.rulesetConfig, ruleset)`. `RecapModule` imports `RulesetResolverModule`. **Fastest hit:** the least
  `clock_time_ms` of a row where she struck and gained, 10 000 at most, in a bout whose live rows hold two clock times or more.
- **People met:** distinct opponents by profile, else by `persons.id`. `firstTime` is null when one has no profile or when
  it is 0. It counts those absent from her finished bouts in public Events that began earlier.
- **The line:** null when the bout runs rounds or duels (`runsRounds` of its plan). `scoreDelta` and `defenderDelta` are the values
  of `exchangeDeltas`, already netted: `buildBoutFlow` does no afterblow arithmetic. `matchFormat` is the `scoredMatchFormat` above.
  A bout she fought as blue is turned round here, so that she is `red`. The page drops a line whose last point is not the printed
  score (Task 4).

- [ ] **Step 1: The keeper, test first.** One read for two hundred asks at once; a decided ranking read again after 10 minutes
      and not before; an undecided one kept with `over: true` and read again with `over: false`; a failed read thrown and not kept.
      Then move `PresentationNumbersService` to it: its own tests stay green with no change of an assertion.
- [ ] **Step 2: Write the failing tests of `cards-fighter.ts`**, with these cases:

| Case                                                                                    | Expected                                                |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| place 42 of 42                                                                          | on the card                                             |
| longsword 12 of 42 and sabre 3 of 9                                                     | `best` is sabre, `others` holds longsword               |
| 5 of 9 and 5 of 42                                                                      | `best` is the one of 42                                 |
| undecided, she fought in the quarter-final                                              | `place: null`, `reached.token: 'QF'`                    |
| disqualified in the longsword, 4th in the sabre                                         | longsword absent; disqualified in her only one: no card |
| semi-final won 5–4 and a Pool bout won 7–0                                              | the semi-final                                          |
| second chance for gold, 3 and 4 rounds: won WBF and GF; won LB4 and WBSF                | `GF`; `LB4`                                             |
| second chance for bronze: won WBF and the last losers' round                            | `WBF`                                                   |
| a deductive bout with a penalty on points; a reverse-score bout; one she fought as blue | a line whose last point is the printed score            |
| the largest margin is a forfeit after the Start, another is a black card                | neither                                                 |
| an `override` win at 3–5; a win at 4–4                                                  | neither, and no card when they are alone                |
| duels won 2–1 with points 3–5 in the last duel                                          | `hers: 2, other: 1, line: null`                         |
| wins across two Tournaments, W W (forfeit) W by the clock                               | `winsInARow` 3                                          |
| the same three with a draw between                                                      | `points`                                                |
| deductive 3 against 1; full 3 against 1; venues with a 3-point button                   | 2; 3; 1                                                 |
| a voided hit                                                                            | not counted                                             |
| hits at 4 000 and 9 000 ms; all hits at 1 000 ms; the first at 10 001 ms                | `fastestMs` 4000; null; null                            |
| the same opponent in two Tournaments                                                    | `opponents` counts one                                  |
| one opponent without a profile; none met for the first time                             | `firstTime: null`                                       |
| four clubs                                                                              | three, the most met first, then by name                 |

- [ ] **Step 3: Write `cards-fighter.ts` and `pick-cards.ts`** until they pass. `pickCards` has one test with every kind given.
- [ ] **Step 4: The service and the route, tests first:** the select strings; `{ ready: false }` for a part that is not
      over; the 404 for an unknown Event, a draft, a test Event and a stranger, with the same body; 401 with no login; the places' read
      that fails answers a 5xx; any other card's read that fails leaves its card out and is reported (`reportDatabaseFault`).
- [ ] **Step 5: The spec's test 8.** An opponent "Marc Petit" with ids that start with `0pp0`: `JSON.stringify(answer)` holds
      neither his names nor `0pp0`. Falsify: spread one raw row into the answer, watch it go red.
- [ ] **Step 6:** `route-authz.test.ts` passes with its three pins unchanged (0, 19, 0).
- [ ] **Step 7: Gates and commit.** `feat(api): the recap of a Fighter's Event (rulings 1900 to 1904, 1915 to 1917)`

---

### Task 3: The cards of teams, the crew, instructors and participants

**Files:** Create `modules/recap/{cards-team,cards-crew,cards-workshop}.ts` and tests. Modify `recap.service.ts`.

**Interfaces — consumes:** Task 2's `RecapCard`, `pickCards`, `KeptPlacementsService`, and the reads of `RecapPartsService`.

- **Team:** `places` with `team` set, by the team's id; `bestWin` among the bouts that `boutsFoughtBy` gives her, on
  `boardOf`; `teammates`: the numbered Slots that hold a Person now, in the order of the Slots, herself included. No
  best number and no people met. A person in an individual and a team Tournament has one `places` and one `bestWin`, by the same rules over both.
- **Crew:** from `refereesOfBouts`, her rows, bouts `completed` and fought. `table` = bouts where her role is `arbitre_table`,
  `piste` = bouts with any other role or none, `bouts` = distinct bouts, `pistes` = distinct `lice_id`.
- **Time at the piste:** the union of `[started_at, ended_at]` of those bouts, each 2 hours at most, 30 minutes in all at
  least.
- **Medal bouts:** those among them where `medalBoutOf` is not null.
- **Thank you:** distinct Persons of both sides: the Registration's, or the Persons in the live Slots of a team.
- **Workshops:** the sessions that Task 1 calls followed, one line for each Workshop, instructors by `display_name`.
  **Practice:** the sum of the planned lengths; `others` = distinct people with a confirmed seat in those sessions, less
  herself. No length known: no card.
- **Taught:** the Workshops she taught in a session that ran; `people` = distinct confirmed seats in them.

- [ ] **Step 1: Write the failing tests:** a duty on a whole Pool with one bout given to somebody else (that one is not
      hers); two roles on one bout (`bouts` 1); table only, piste only, both; 10:00–10:20 and 10:10–10:30 make 30 minutes; a bout of
      14 hours adds nothing; 29 minutes give no card; a team bout she sat out is not her best win; a team placed 12 of 12 has its
      place on the card; a disqualified team has none; the other team's name is nowhere in the answer; an empty Slot is not a
      teammate; the winners' final of a double elimination is no medal bout, its grand final is; a session followed by 13 others;
      a cancelled session is in no card.
- [ ] **Step 2: Run them, watch them fail. Step 3: Write the three files and wire them. Step 4: Run them, green.**
- [ ] **Step 5: The person who did everything** gets places, bestWin, crew, taught, and no more.
- [ ] **Step 6: Every person who is ready has at least one card**: a test walks every combination of `did` (one fought bout
      lost, one crew bout, one session followed, one taught) and the disqualified Fighter with one lost bout.
- [ ] **Step 7: Gates and commit.** `feat(api): the recap of teams, the crew and the Workshops (rulings 1901, 1909, 1926)`

---

### Task 4: One card, drawn as a picture

**Files:**

- Create: `packages/i18n/src/messages/{en,fr}/recap.ts`; register both in `messages/{en,fr}/index.ts` (the literal and the
  annotation). **Not** in `surfaces/public.ts`. The words of the cards only: the page's own words come with Task 5,
  or the sweep of unread keys goes red. Each key is written whole, as one literal, never built from a card's kind.
- Create: `apps/web-public/src/lib/recap/{card-face,text-box,draw-card,card-picture}.ts` and tests

**Interfaces — produces:**

```ts
// card-face.ts — pure
export interface CardFace {
  ground: 'red' | 'paper' | 'ink' | 'gold';
  kicker: string;
  big: string; // "12", "7–2", "5 h 10"; '' on the cover
  suffix: string; // "th", "e", "re"; '' otherwise
  sentence: string; // "of 42 Fighters"; on the cover the name
  detail: string; // '' when none
  rows: { left: string; right: string }[]; // four at most
  line: { hers: number[]; other: number[] } | null;
  foot: { left: string[]; right: string };
  portrait: boolean; // the cover alone
  alt: string; // every word above, in reading order
}
/** `say` holds the words of `recap`; `t` the shared ones, for the rounds (`common.round.*`). */
export function facesOf(
  answer: Extract<RecapAnswer, { ready: true }>,
  say: Translator,
  t: Translator,
  locale: Locale,
): CardFace[];
export function ordinalOf(place: number, locale: Locale): { digits: string; suffix: string };
// text-box.ts — pure, over a measure
export interface TextBox {
  x: number;
  y: number;
  width: number;
  lines: 1 | 2;
  size: number;
  least: number;
}
export function fitText(
  text: string,
  box: TextBox,
  widthOf: (text: string, size: number) => number,
): { lines: string[]; size: number };
// draw-card.ts
export interface PlacedText {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export function drawCard(
  ctx: CanvasRenderingContext2D,
  face: CardFace,
  inks: CardInks,
  faces: { display: string; body: string },
  portrait: CanvasImageSource | string,
): PlacedText[]; // a string is the initials
// card-picture.ts
export type PictureOutcome = { files: File[] } | { failed: 'fonts' | 'canvas' };
export function makePictures(
  faces: CardFace[],
  photoUrl: string | null,
  initials: string,
  signal: AbortSignal,
): Promise<PictureOutcome>;
```

- **Grounds in order:** cover red, then red, paper, ink, red. A `places` card whose best place is 1 to 3 is gold in its place,
  the others keep theirs.
- **Inks from the tokens** of `document.documentElement`: `--color-accent`, `--color-foreground`, `--color-background`, `--color-gold`,
  `--color-accent-foreground`. On gold and paper the text is `foreground` or `accent`, never white on gold.
- **Fonts:** one stack for each text: the families of `--font-display`, then those of `--font-body`, then the system font; the
  other way round for the texts in the body face. The browser then falls back letter by letter, so a Cyrillic name is
  whole. Leave out each family whose name ends with "Fallback". `await document.fonts.load(font, text)` for every size and
  both families, 5 s at most for all. An empty list for the first real family of either stack = `failed: 'fonts'`.
- **Portrait:** `crossOrigin = 'anonymous'`; a load error, 5 s of silence or a `SecurityError` gives the initials.
- **The line:** `buildBoutFlow` with `redSideId: 'hers'`, `blueSideId: 'other'`, `roundsRun: false`, and each penalty's
  `registration_id` set to one of the two. Null when the last point differs from the printed score.
- **French:** "1re place", "12e"; a time is "5 h 10" in both languages; the score has an en dash; a name is never put in
  capitals. No word depends on a person's gender.
- **Words of the mockup** (en): "of {count} Fighters", "Best win", "Points scored", "in {count} bouts", "The fastest came {seconds}
  seconds after the start.", "Refereed", "bouts refereed", "bouts at the table", "bouts in the crew", "At the piste", "so that others could
  fight", "Thank you", "Fighters could fight because of you", "Across the piste", "for the first time on MyClash".

- [ ] **Step 1: `fitText`, tests first:** a short text keeps `size`; a longer one shrinks to fit; at `least` it breaks at a space in two
      lines; still too long, the last line ends with "…"; one word of 60 letters is cut with "…" and never widens the box; the empty
      text gives no line.
- [ ] **Step 2: `ordinalOf` and `facesOf`, tests first**, in both languages: 1, 2, 3, 11, 12, 21, 22, 101; every `RecapCard` kind;
      a place of 3 is gold; `place: null` reads how far she went; one bout reads "in one bout"; the `alt` holds every other string;
      a losers' round and a Swiss round have their names. A test walks every kind and fails on `/\[[a-z]\w*(?:\.\w+)+\]/` (a missing
      key) in any string. Two tests for the line: it **is there** and ends on the printed score for a deductive bout; it is null
      when the printed score differs.
- [ ] **Step 3: `drawCard`**, over a context that records its calls: every `PlacedText` stays inside 64 px of the edge for a name
      of 60 letters, an Event name of 90, a club of 60 and four rows; two texts never overlap; the ground is painted first.
- [ ] **Step 4: `makePictures`**, with doubles: fonts that never come give `failed: 'fonts'` after 5 s (fake timers); a photo that taints
      gives initials and a file; an aborted signal makes no file.
- [ ] **Step 5: The contrast** of each ground and its inks passes 4.5 for texts under 60 px and 3 above, computed from
      `packages/ui/src/theme.css`, as `theme-ink-contrast.test.ts` does.
- [ ] **Step 6:** `pnpm --filter @myclash/i18n build`, then its tests (both languages, no orphan key).
- [ ] **Step 7: Gates and commit.** `feat(web): a card of the recap is drawn as a picture (rulings 1903, 1905, 1920)`

---

### Task 5: The tab, the page, Share

**Files:**

- Create: `app/me/events/[eventSlug]/recap/{layout.ts,page.tsx}`, `src/components/me/recap/{RecapCards.tsx,RecapBanner.tsx,use-recap.ts}`,
  `src/lib/recap/share-picture.ts` and tests; `tests/a11y/{recap-stub.ts,recap.spec.ts,recap-drawing.spec.ts}`
- Modify: `components/me/hub-tabs.ts` (`'recap'` after `overview`), `types.ts` (`recapReady?: boolean`, absent in an old kept copy),
  `app/me/events/[eventSlug]/page.tsx` (the banner), `publicApp.ts` in both languages (`tabRecap`, `recapWeekend`, `recapDay`)
- Modify: `scripts/check-bundle-budgets.mjs` and its test: an entry may name sentences that must be `absent` from the page load

**Interfaces — consumes:** `makePictures`, `facesOf`, `RecapAnswer`. **Produces:**

```ts
export type SharePictureOutcome = 'shared' | 'closed' | 'saved' | 'failed';
export function canSharePicture(file: File, doors: PictureDoors): boolean;
export function sharePicture(file: File, doors: PictureDoors): Promise<SharePictureOutcome>;
```

- The tab and the banner show while `recapReady` is true. The banner is a link: "Your weekend in cards", or "Your day in cards" when
  the first and the last day are one.
- **No second provider.** `RecapCards` makes its own translator, `createTranslator(recapWords[locale])` (`@myclash/i18n/runtime`, words
  from `@myclash/i18n/messages/{en,fr}/recap`), beside the shared `t`. So the header, `ReadFailed` and the rounds keep their words.
  Only this route imports the `recap` words. The tab's title comes from the server's full dictionary (`recap.title`): no
  shared word more.
- The row: `overflow-x-auto` with snap, one `<img>` for each file, `min(100%, 28rem)` wide. Dots, two buttons and the arrow keys from the
  `sm` width up. Before the files exist, each place shows its ground at 4:5.
- One primary button under the row: "Share", or "Save the picture" when `canSharePicture` is false. It takes the file of the card in view at
  the press. `closed` says nothing; a fault of the share window saves, and says "Saved".
- `failed: 'fonts'` or `'canvas'`, and a failed read, show `ReadFailed` with Try again. `ready: false` sends the person to the Overview.
- Every object URL is revoked when the component leaves, and drawing stops by its `AbortSignal`.

- [ ] **Step 1: `sharePicture`, tests first:** shares the same `File`; `AbortError` is `closed`; another error saves; no `canShare` saves.
- [ ] **Step 2: hub tabs, tests first:** no `recapReady` in a kept copy gives no tab; the order is overview, recap, schedule, workshops.
- [ ] **Step 3: The browser stories, written first** (`recap.spec.ts`, on `signInAsLea`; ports as in `motion-tools\browser-some.mjs`):
      the tab, the banner of two days and of one; five pictures of 1080 × 1350; the bytes given to `navigator.share` equal those of the
      `<img>`; the second card in view when the press starts is the one shared, also when the row moves during it; Save with no
      `canShare`; the keyboard; `expectNoPageIssues`; axe; the French page has a French header and French cards; no key on screen (`KEY_ON_SCREEN` of `admin-words.spec.ts`), in the
      stories of a failure too, where Try again reads as words; 390 × 844 and 844 × 390 with no sideways scroll of the page; the way out during the drawing leaves no
      console error.
- [ ] **Step 4: `recap-drawing.spec.ts`:** in the real browser, with the real fonts, the ink of each ground at (8, 8); the long names;
      a Cyrillic name; the fonts' requests refused gives the sentence and no `<img>`; a photo of another origin without CORS
      gives a picture. Falsify the last one: remove `crossOrigin`, watch it fail, restore.
- [ ] **Step 5: Build it** until the stories pass.
- [ ] **Step 6: The weight.** `absent: ['so that others could fight']` on the public app's entry, with a test where the sentence is present
      and the gate goes red. Then `pnpm perf:bundle:build`, `pnpm perf:bundle`. Write the measured number in the report.
- [ ] **Step 7: Gates and commit.** `feat(web): the recap of an Event in the personal space, shared as a picture (rulings 1905, 1907, 1908)`

---

### Task 6: The message on Monday morning

**Files:**

- Create: `packages/db/migrations/0361_recap_notice_switch.sql` (the shape of `0266`; take the next free number at the commit)
- Create: `apps/api/src/workers/recap-ready.worker.ts` and test; import `RecapPartsModule` and register the queue `recap-ready` in `workers.module.ts` (options as
  `SPAR_REQUEST_EXPIRY_QUEUE`), in `packages/types/src/runtime-health.ts`, and its label in
  `apps/web-admin/app/admin/system-versions/queue-rows.ts` with its words in both languages
- Modify: `notification-scheduler.worker.ts` (`'recap_ready'` in `ImmediateNotificationKind` and in `PREFERENCE_TOGGLE_COLUMNS`; the option
  below), `alert-visibility.ts` and `alert-still-wanted.ts` (null, "decided as it is queued"), `notice-texts.ts`, `messages/{en,fr}/notices.ts`
- Modify: `notifications.service.ts` (both selects, the patch, the mapping, the default), `dto/notifications.dto.ts`, the API schema,
  `app/me/settings/NotificationPreferences.tsx`, `publicApp.ts` in both languages (one label, no description)
- Modify the tests that name every kind or column: `notification-job-id.test.ts` (`KINDS`), `alert-still-wanted.test.ts:325`,
  `notification-switched-off.test.ts:117,168`, `notifications.service.test.ts`, `NotificationPreferences.fightbook.test.tsx`,
  `tests/a11y/profile-stub.ts`

**Interfaces — consumes:** `RecapPartsService.peopleOfEvent`, `partsOf`, `isReady` (Task 1). **Produces:**

```ts
class RecapReadyWorker {
  sweep(now?: Date): Promise<number>;
} // how many notices were asked for
sendImmediate(input, { replace, delayMs, retryFailed = false }); // retryFailed: a held job that failed is replaced (1928)
export function recapReady(event: string): NoticeEmailText;
```

- The job runs hourly at :05 UTC. Due: `isPublicEvent`, `event_kind` `standard`, and `now` in [09:00, 12:00) on the Event's
  clock (`eventZone`, `dayStartUtcIso(addDays(end_date, 1), zone, 9)` and `12`), whatever the status. Candidates are read with
  `end_date` between two days before and the day of `now` in UTC.
- To each person of the Event with `isReady(part)` and not `disqualified`: `kind: 'recap_ready'`, `entityId` the Event's id,
  `preference: 'recap_ready'`, `url: /me/events/<slug>/recap`, the address from `accountEmails`
  (`modules/notifications/account-emails.ts`), `{ retryFailed: true }`.
- One person or one Event that fails is logged, the others are served, and the job then fails, as `SparRequestExpiryWorker` does.
- Words: « Votre récap est prêt » / "Your recap is ready"; « {event} en quelques cartes, à partager. » / "{event} in a few cards, ready
  to share."

- [ ] **Step 1: Write the failing tests of `sweep`:** an Event in New York that ended on Sunday: nothing at 08:59, one notice for each
      account at 09:05, none more at 10:05 and after a new worker; nothing at 12:05; an `archived` Event sends; a club night, a test
      Event and a draft do not; the disqualified person gets none, the withdrawn one does; an account with a roster row and a profile gets
      one; the notice's `url` is the recap page of an
      Event whose recap is ready; an unknown zone is read in the default one, with its warning;
      a failed read of one Event leaves the other's notices sent and fails the job.
- [ ] **Step 2: `retryFailed`, test first**, with a queue double whose held job answers `isFailed()`: true replaces it; false keeps it;
      without the option nothing changes for the other kinds.
- [ ] **Step 3: Write them. Step 4: The migration**: `pnpm db:migrations:replay`, then `pnpm db:review`. The column reads `true` for an old row.
- [ ] **Step 5: The switch**: off sends neither a push nor an email; the settings page sends `{ recapReady: false }`.
- [ ] **Step 6: The weight** again, as in Task 5.
- [ ] **Step 7: Gates and commit.** `feat(notifications): one message when the recap of an Event is ready (rulings 1906, 1913, 1914, 1925, 1928)`

---

### Task 7: The documents, and real cards for the operator

- [ ] **Step 1:** `docs/ARCHITECTURE.md`: a new section 30 "The recap of an Event" (what counts, "over", the cards, the picture, what is
      kept, the message), a row in §11ter.2, and §29.3's sentence on who keeps the rankings. `DESIGN.md`: the exception of 1924 in
      "Do's and Don'ts". `docs/design/web-public.md`: the page. `myclash.md`: one line in what a Fighter and a referee can do.
      The guide, both languages: `for-fighters.md` and `notifications.md`.
- [ ] **Step 2:** the privacy policy (`apps/web-marketing/src/pages/{,en/}privacypolicy.astro`): read what it says of messages. If the
      new one is not covered, **stop and give the operator the sentence**: a new version shows a banner to everybody.
- [ ] **Step 3:** `docs/notes/quick-wins-2026-10-08.md`: rows 1900 to 1929, each with its commit; correct the sentence above row 1801
      (this track holds 1801 to 1849 and 1900 to 1949).
- [ ] **Step 4:** the design: the sentence on visibility, the second provider that went away, ruling 1929, "built", closing notes; move it to `docs/superpowers/archive/specs/`; delete this
      plan. Run `pnpm quality:todos`, the docs gates and `pnpm format:check`.
- [ ] **Step 5: Commit.** `docs: the recap of an Event is built (rulings 1900 to 1929)`
- [ ] **Step 6: Show it.** On the isolated stack (`motion-tools\e2e-stack\`), an invented Event with Léa, Tom, Anna, Zoé, Paul, Iris,
      Marc and Hugo. Save the real pictures in both languages, make one contact sheet beside the mockups, and give it to the
      operator in a private artifact.

## After the last task

A review of the whole branch by a fresh reader, one fix wave, one check of it. Then the handoff. The merge waits for piece 4 (the
operator, 2026-12-27: "After pieces 3 and 4").
