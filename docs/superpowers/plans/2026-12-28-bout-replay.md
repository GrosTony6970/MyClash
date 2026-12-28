# Replay and Share a Bout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the page of a finished bout, one press plays the bout again hit by hit, and one press sends a picture that tells it.

**Architecture:** The page's own rows give the replay its steps, through the line's builder. A clock moves one position that the board,
the line and the list draw. The picture reuses the recap's drawing, moved to a shared folder. All of it is one part of the page that loads
late, and only for a completed bout.

**Tech Stack:** React 19.3, Next 16.5 (`next/dynamic`), Canvas 2D, Web Share, Vitest, Playwright (Chromium); NestJS for one read of Task 1.

**Spec:** `docs/superpowers/specs/2026-12-28-bout-replay-design.md`. Read it first: its two tables of rulings (1950 to 1971) are the rules,
its sections name the owners, and this plan does not repeat them. The look is the mockup
`C:\Users\Tony\.claude\plans\motion-tools\replay-mockups\index.html` ("The story", and "The line" when there is none; both names).

## In plain words

Task 1 puts a corrected hit back in its place, on the bout's page and on the recap's card. Task 2 makes the line and the list agree in a bout of
several rounds, and lets a visitor choose the round. Task 3 works out, with no screen, the steps of a replay, whether it can play, and the sentence
of the picture. Task 4 puts Play on the page. Task 5 draws the picture and adds its button. Task 6 writes the documents.

Tasks 1 and 2 repair faults of today and serve without the rest. After Task 3 nobody sees anything new.

## Global Constraints

- The rules of the machine and of the code are in the ledger's folder, `constraints.md` (handed to each agent). One task = one commit, on
  `feat/motion-and-moments`. No push, no merge.
- **Hard rule 3.** The pad's lists, its undo and its scores do not change. `ascendingWithNumbers`, `buildUnifiedTimeline` and what the scorer reads
  are not touched. After Tasks 1 and 2: `pnpm --filter @myclash/web-staff exec vitest run` whole, and the pad's browser stories
  (`browser-some.mjs <worktree> a11y/pad-`).
- **Hard rule 6.** English and French. New words are the namespace `replay` (registered in `messages/{en,fr}/index.ts`, never in
  `surfaces/public.ts`); a word lands with its reader, or the sweep of unread keys goes red. The buttons of the rounds use words that exist
  (Task 2). A key is one whole literal; singular and plural are two keys.
- **Weight.** The public app: 400,102 of 400,384 bytes. `packages/ui` ships to every page: keep its changes small. The operator allows a raise of this one limit
  up to 450 KiB, to the measured need, after the code was made as small as it can be (2026-12-28).
- **Exact values.** Beat 800 ms, 15 s in all at most, a rest of 1.5 beats. Picture 1080 × 1350. Comeback from a third of the winning score,
  two at least; three lead changes; one round in rounds.
- New optional props of `packages/ui` components change nothing for a caller that does not pass them: a test says so.
- Tokens only; the side's colours through `sideColorsFor`. Play is the one primary button; the picture's button is `outline`; the chosen round is an active `SegmentedTabs`, in the accent as everywhere.
- Tests first; a guard's test goes red without the guard. The invented names of the recap (Léa Fontaine, Marc Petit, Les Cèdres).

## Review Focus

1. **A phone that locks in the middle of a replay** and wakes ten minutes later: it stands where it stopped, on Pause. Task 4.
2. **Play pressed twice quickly; Play, then a tap on the line, then Play**: one clock, never two. Task 4.
3. **A bout of 90 events** (long doubles): 15 seconds, and no tick that fights the next one. Tasks 3 and 4.
4. **A visitor who switches the language or the theme during the replay**: it goes on, the picture is made again in the new language. Tasks 4 and 5.
5. **Two hits with the same time** (a hit and a card at one press): each is a step, in the list's order. Task 3.

## File map

| File                                                                     | Job                                                                         | Task   |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------ |
| `packages/types/src/corrected-hits.ts` (subpath `./corrected-hits`)      | the chain of a corrected hit; `inTheirPlace`                                | 1      |
| `packages/ui/src/team-show/places.ts`                                    | `versionsOf` uses it                                                        | 1      |
| `match-event-feed.tsx`, `use-match-live-channel.ts` (the bout's page)    | the rows in their place; the column on a live row                           | 1      |
| `apps/api/src/modules/recap/fighter-reads.ts`, `cards-fighter.ts`        | the recap reads voided rows, places, then drops them                        | 1      |
| `packages/ui/src/utils/bout-flow.ts`, `components/bout-flow-geometry.ts` | numbers of the whole bout; the axis' first mark; the round's own end reason | 2      |
| `match/[matchId]/bout-rounds.ts`, `round-choice.tsx`                     | the rounds that were fought, their lines; the buttons                       | 2      |
| `apps/web-public/src/lib/replay/{steps,story}.ts`                        | pure: steps, "can it play?", the sentence                                   | 3      |
| `packages/i18n/src/messages/{en,fr}/replay.ts`                           | the words                                                                   | 3 to 5 |
| `packages/ui/src/components/BoutFlowChart.tsx`                           | `drawnUpTo`, `quiet`                                                        | 4      |
| `apps/web-public/src/lib/replay/use-replay.ts`                           | the clock                                                                   | 4      |
| `match/[matchId]/finished-bout.tsx`                                      | the late part: Play, the picture's button                                   | 4, 5   |
| `apps/web-public/src/lib/picture/`                                       | pen, text boxes, `drawCard`, files, share: moved from `lib/recap/`          | 5      |
| `apps/web-public/src/lib/replay/bout-face.ts`                            | the bout's picture, as a face                                               | 5      |

---

### Task 1: A corrected hit goes back to its place

**Interfaces — produces:**

```ts
// @myclash/types/corrected-hits — small, pure, no import
export interface CorrectableRow {
  id: string;
  corrected_exchange_id?: string | null;
}
/** The chain of a row, its first version first, the row itself last. A missing link ends it. */
export function versionsOf<Row extends CorrectableRow>(
  row: Row,
  byId: ReadonlyMap<string, Row>,
): Row[];
/** Each row with the place of its first version: `placeOf` says which fields make a place. */
export function inTheirPlace<Row extends CorrectableRow, Place extends Partial<Row>>(
  rows: readonly Row[],
  placeOf: (root: Row) => Place,
): (Row & Place)[];
```

- The page: `{ occurredAt, sequence, clockTimeMs }` of the root, once, in `match-event-feed.tsx`, before `buildUnifiedTimeline` and `buildBoutFlow`; the
  same rows go to both. `toExchangeRow` carries `corrected_exchange_id`.
- The recap: `readHits` selects `voided, corrected_exchange_id` too and reads voided rows; `inTheirPlace` with `sequence, occurred_at,
clock_time_ms`; then voided rows go, before any count. The fastest hit gets its clock back with it.

- [ ] **Step 1: Tests first** for the pure part: no original; one correction; a chain of three; a missing link in the middle; a loop ends; the input is not changed.
- [ ] **Step 2: Tests first** on the page (component test of the feed): the spec's test 2, red today for the list, the line and the time axis; a live row
      (the void, then the insert) ends in its place. For the recap: the line's rows in order, points counted once, the fastest hit that was corrected.
- [ ] **Step 3: Build.** `places.ts` uses `versionsOf`; its tests do not change.
- [ ] **Step 4: Nothing moved elsewhere:** `newest-entry.test.ts`, the pad's suite and stories, the TV's suite.
- [ ] **Step 5: Falsify** (drop the call in the feed; count before dropping voided rows), gates, commit.
      `fix(web): a corrected hit keeps its place in the line and in the list (ruling 1970)`

---

### Task 2: The rounds of a finished bout

**Interfaces — produces:**

```ts
// bout-rounds.ts
export interface FoughtRound {
  round: number;
  closed: RoundSnapshot | null; // null: the round that is open, or a bout of one round
  series: BoutFlowSeries;
  endsRight: boolean; // the line ends on the round's score
  winsAfter: { red: number; blue: number }; // rounds won once it is over
}
export function foughtRounds(rows: BoutRows): FoughtRound[]; // the union, by number, of the snapshots and the current round
```

- `buildBoutFlow`: number all live rows, then filter by round; `endReason` is the round's own (the caller passes it). `boutFlowGeometry`: the
  index axis marks the first number drawn.
- **A bout ended by its doubles as a draw** (`max_doubles_draw`) has its board wiped like a double loss (`priced-sheets.ts:71`), and the line does not know
  it: it ends on the points earned. Zero the last point for both reasons; the words "double loss" stay for `max_doubles` alone. Red today, on the
  pad and the TV too.
- `bout-rounds.ts` lives in `src/lib/replay/` and takes plain rows: nothing of `src/` imports from `app/`.
- `RoundSnapshot.endReason` gains `duel_lost`, `max_doubles_draw`, `max_doubles_result_stands`.
- `round-choice.tsx`: the shared `SegmentedTabs`, on a completed bout of two rounds or more; the last one first chosen. The group is named by
  `scoring.rounds.seriesTally` or `duelsTally`, the buttons say 1, 2, 3, and the extra duel `scoring.rounds.extraDuel`, as `duel-list.tsx` does. No new word. A
  live bout keeps the open round.

- [ ] **Step 1: Tests first:** the spec's test 1 (red today); the ticks of round 2; one round unchanged (the whole existing `bout-flow.test.ts` stays as it is, but
      for cases that state the fault: name each); a round, and a whole bout, closed by its doubles as a loss and as a draw; `foughtRounds` for a best of 3 won 2–0 and
      2–1, a deciding round present in the snapshots, a drawn duel, a lost duel, an extra duel, a round with no hit, a snapshot that disagrees.
- [ ] **Step 2: Build. Step 3:** a browser story: choose round 1, touch a hit, the same hit lights in the list; the keyboard; axe.
- [ ] **Step 4:** the pad's overlay and the TV: their suites green; read `MatchResultOverlay.tsx` and `team-show/answers.ts` and say in the report what changes for them.
- [ ] **Step 5: Falsify, gates, weight, commit.** `fix(web): the line and the list agree in every round of a bout (ruling 1967)`

---

### Task 3: The steps, "can it play?", the story

**Interfaces — produces:**

```ts
// lib/replay/steps.ts
export type ReplayStep =
  | { kind: 'point'; round: number; number: number; red: number; blue: number; wins: Pair }
  | { kind: 'rest'; round: number; wins: Pair };
/** Null: this bout does not play (1956, 1957). */
export function replayStepsOf(bout: FinishedBout, rounds: readonly FoughtRound[]): ReplayStep[] | null;
export const beatOf = (steps: readonly ReplayStep[]): number; // min(800, 15000 / their weight), a rest weighs 1.5
// lib/replay/story.ts
export type Story =
  | { kind: 'comeback'; from: Pair; to: Pair; unit: 'points' | 'rounds' | 'duels' }
  | { kind: 'lastHit' } | { kind: 'leadChanges'; count: number } | { kind: 'aheadFromStart' };
export function storyOf(bout: FinishedBout, rounds: readonly FoughtRound[]): Story | null;   // winner's number first in each Pair
export function pictureOf(bout, rounds, names): { kind: 'story' | 'score'; story: Story | null; line: BoutFlowSeries | null; rows: Pair[] } | null;
```

- `FinishedBout`: status, `hiddenFromPublic`, `startedAt`, end reason, winner, scores, rounds won, format (direction, plan). A bout given up **after** its Start
  has a picture (the score alone); before it, none.
- `GIVEN_UP_REASONS` and `wasFought` move to a small subpath of `@myclash/types`, off the root (`OFF_ROOT` in `check-root-barrel.mjs`). `forfeit-end-reason.ts` re-exports them
  and keeps its `satisfies` check, so the API's callers do not change.
- No word lands in this task: `storyOf` answers kinds.

- [ ] **Step 1: Tests first**, a table for each of the spec's tests 3, 4, 5, 6 (the beat), 10 and 12, with the bouts of ruling 1960 and 1961 and their near misses.
      The builder's list of false cases: a tie broken by a card, a lead made by a card, a winner on the lower score, an afterblow where both score at the last hit, a 7–0,
      a bout that counts down, a bout given up with its score kept, the last duel lost by the winner, a draw, a bout with only doubles, two events at one time.
- [ ] **Step 2: Build, falsify each rule, gates, commit.** `feat(web): the steps and the story of a finished bout (rulings 1956 to 1962)`

---

### Task 4: Play on the page

- `BoutFlowChart`: `drawnUpTo?: number | null` (later points and marks faint, axes of the whole round), `quiet?: boolean` (no live region), and, with
  `MatchTimeline`, `onPick?: (number: number) => void`: a pointer-down or a key on the line, a click on a row of the list. Not passed, nothing changes: one test each. While it
  plays the page ignores `onHighlightChange` (a mouse that passes, a thumb that scrolls). `use-replay.ts`:

```ts
export interface Replay {
  playing: boolean;
  step: ReplayStep | null;
  play(): void;
  pause(): void;
  jumpTo(at: { round: number; number: number }): void;
  reset(): void;
}
export function useReplay(steps: ReplayStep[] | null, contentKey: string): Replay; // one timer; a new key resets; a hidden tab pauses
```

- **Who holds what.** `MatchLiveView` holds `shown: ReplayStep | null` and hands it to the board, the counter, the line and the list. The late part,
  `finished-bout.tsx`, holds the clock; it is a slot of the feed, under the line. It gets `picked` (the last press on the line or the list) and calls `onStep` **in the press
  and in the timer's callback, never in an effect**, or a frame of the old score shows.
- `next/dynamic` with its default (never `ssr: false`), rendered only when the bout is completed and public: Play is in the first page the server sends.
- `ScoreBoard` moves to its own file first (`match-live-view.tsx` has 386 lines of 400); `use-match-live-channel.ts` has 398: Task 1 adds two lines and no comment there.
- The board: `ScoreNumeral` with `identity: replay:<bout>:<round>:<run>`, armed from its first paint; `run` goes up at each restart and each jump, so a score that goes back never slides.
  The losing side keeps its ink; the winner's line stays. `SeriesCounter` and the board ask `liveBoardOf` with `status: 'running'` and the step's round, points and wins, or the duel's pill
  is lost (a completed bout has none). A bout of duels ends with a last rest on the duels won.
- Escape does nothing in a replay. Home goes to the start of the round. A button of the rounds pressed during a replay pauses it at the start of that round.
- The words of Play land here, and the gate's `absent` gets one sentence of `replay` in each language (`check-bundle-absent-words.test.mjs` pins the list).

- [ ] **Step 1: Tests first** for the hook, with fake timers: spec's tests 6, 8, 9; Review Focus 1, 2 and 3; no timer after the page is left.
- [ ] **Step 2: Browser stories first** (the page is drawn by the server, and no bout of its stub has a hit: a new `scripts/e2e-server-api-stub-replay.mjs` with a bout from 1–5 to 7–6 and a best of 3 with `rounds_json`, and its case in the stub's own test): spec's tests 7, 8, 9, 14 and 15; the board, the line and the list at one step agree; the end is
      as before the press; a best of 3; 390 × 844 with no sideways scroll; `motion-recorder.ts` for what moves; axe; French.
- [ ] **Step 3: Build. Step 4: Look at it** (pictures of the page before, during, resting and after, phone and computer, both languages) and correct it.
- [ ] **Step 5: Falsify, gates, weight, commit.** `feat(web): a finished bout plays again (rulings 1950, 1951, 1954, 1955)`

---

### Task 5: The picture of a bout

- First move the types `CardFace` and `CardWords` and the function that makes the `alt` to `lib/picture/`, or a cycle appears (`draw-card.ts` imports `card-face.ts`, which imports `card-words.ts`).
  Then `git mv` the pen, the text boxes, `drawCard` and its inks, the files and the share. `makePictures` takes the files' name and an optional portrait. The recap keeps `card-words` and
  `facesOf`. Two tests name the old paths as text (`use-pictures.test.tsx:22`, `ShareCard.test.tsx:10`): a mock of a path that nobody imports replaces nothing. Compare the count of collected
  tests before and after. Record the recap's canvas calls for every card, move, compare; only then change `drawLine` for a line that never moves (it divides by `high - low`).
- `bout-face.ts`: `boutFaceOf(picture, names, place, say, t, locale): CardFace`, winner first, "Winner:" and "Draw" as ruled, the rounds' scores as rows when there is no
  line, a flat line for a bout of doubles.
- The button in `finished-bout.tsx`: drawn after the replay's button, with `useSharePress`; its label is chosen once awake in the browser; the file is made when the button is
  first on the screen (an `IntersectionObserver`, or at once where there is none), again when the content or the language changes, never during a replay's beat. It is disabled until the file of this content and this language is there.

- [ ] **Step 1: Tests first:** spec's tests 10 (words), 11, 12, 13, 16. **Step 2: Build.**
- [ ] **Step 3: Draw the real pictures** (Task 4 of the recap has the harness: `.superpowers/sdd/2026-12-28-my-event-recap/task-4-report.md`): each story, a 7–0, a draw, rounds, duels, teams, names of 60 letters, a
      Cyrillic name, both languages; look at them beside the mockup and correct.
- [ ] **Step 4: The recap's stories stay green**, and `ShareButton`'s.
- [ ] **Step 5: Falsify, gates, weight, commit.** `feat(web): a finished bout is shared as a picture that tells it (rulings 1952, 1953)`

---

### Task 6: The documents

- [ ] ARCHITECTURE §31 and §3.4, DESIGN.md, `docs/design/web-public.md`, `myclash.md`, the guide's `for-fighters.md` in both languages; the header of `exchange-timeline.ts`; the comment of
      `recap-ready.worker.ts:16-18` (who is told is decided when queued, a switch off when sent); the comment in `match-event-feed.tsx` that says the clock's route is not public.
- [ ] The register: rows 1950 to 1971 and the build's own rulings, each with its commit; this track holds 1950 to 1989. The design moves to `archive/specs/` with its closing notes; this plan is
      deleted. `docs: a finished bout can be played again and shared (rulings 1950 to 1971)`

## After the last task

The whole review by a fresh reader and the live check on the stack, side by side; one fix wave; its check. Then the merge of the whole track, on the operator's word.
