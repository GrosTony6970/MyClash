# Motion Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five moments of the public app and the TV screens show a change with a short movement,
from one shared owner in `packages/ui`, and the entrance of windows and toasts has one owner too.

**Architecture:** One stylesheet (`packages/ui/src/motion.css`, pulled in by `theme.css`) holds
every keyframe. Four pure modules hold the logic (tick, arrivals, glide, linger); thin hooks and one
`ScoreNumeral` part use them. Moment 5 alone uses React's `<ViewTransition>`.

**Tech Stack:** React 19.3.1, Next 16.5.3, Tailwind 4, Vitest (Node; `renderToStaticMarkup`, no DOM
library in `packages/ui`), Playwright (Chromium only).

**Spec:** `docs/superpowers/specs/2026-12-25-motion-layer-design.md`. Read it first: its tables of
decisions (A to C, L, M, P) and calls (D to K, N, O, Q) are the rules; this plan does not repeat them.

## In plain words

Task 1 moves the existing window and toast animations to one shared place, makes every pulsing dot
stop for a person who asked for less motion, and adds a check that keeps it so. Task 2 writes the
four small tools. Tasks 3 to 6 make one moment move each: the score and the new Exchange, the
standings, the bracket, the live cards. Task 7 makes a tapped card grow into its page, and starts
with a throwaway proof; if the proof fails, Task 7 is dropped and nothing else changes. Task 8
updates the documents and files the design away.

## Global Constraints

- One task = one commit, on the branch `feat/motion-and-moments` in `.claude/worktrees/motion`. No
  push and no merge to `main` before the operator says so.
- Write every commit message and every script to a file, then run it (`git commit -F file`). No
  heredoc. Stage explicit paths, never `git add -A`. Check `git log --oneline -1` before staging.
- Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`. The full `myclash-gates`
  chain runs once, before the merge.
- Every user-facing string goes through i18n, in `en` and `fr` (hard rule 6).
- Hard rule 3: the pad's scoring screen changes in nothing. `tests/e2e/06-offline-sync.spec.ts`,
  `08-offline-custom-ruleset.spec.ts`, `40-offline-bout.spec.ts` and
  `tests/a11y/pad-offline-drill.spec.ts` pass at the end.
- Lengths: 140 ms (a fill), 240 ms (tick, entrance, exit), 320 ms (glide, slide, the opening of a
  page). Easing: the CSS keyword `ease-out`, never a token, never Tailwind's `--ease-out`.
- Every CSS animation rule of the motion file sits inside
  `@media (prefers-reduced-motion: no-preference)`. Every JS movement asks
  `matchMedia('(prefers-reduced-motion: reduce)')` at the moment it would start, not once at load.
- Complexity gate: 400 lines a file, 50 lines a function. `TVScoreboard.tsx` (1,035 lines,
  baselined) must not grow: re-point its baseline entry if a line moves
  (`pnpm quality:complexity`).
- No state set inside an effect (`react-hooks/set-state-in-effect`). A value "from the last paint"
  is kept with React's "adjust state during render" pattern (`useState` + a compare in render).
- No new dependency. No raw hex, no raw palette class in new code.
- Ruling rows 1801 to 1817 go into `docs/notes/quick-wins-2026-10-08.md` in Task 1, in the format
  of the rows 1760 to 1764, with the sentence "Rulings 1801 to 1899 belong to the track 'motion and
  moments' of 2026-12-25": 1801 to 1819 this piece, 1820 to 1849 the ceremony screen, 1850 to 1879
  the recap, 1880 to 1899 replay and share.

## Review Focus

Five conditions the spec implies and no moment's own test would meet. Each has its test in the task
named.

1. **A catch-up after a gap** (30 Exchanges arrive in one paint on a TV): nothing enters (call Q).
   Task 2, arrivals.
2. **"Less motion" switched on while the page is open**: the next change does not move, with no
   reload. Task 2, glide and linger; Task 3 browser test.
3. **The same id twice in one list** (a poll and a live event overlap): no throw, no loop, one row.
   Task 2, arrivals and linger.
4. **The surface goes away mid-movement** (a tap to another page while a card leaves): no timer
   fires after, no state is set on a part that is gone. Task 2, linger; Task 6.
5. **A tab that was hidden comes back** after many changes: it draws the latest picture still; the
   glide does not replay what was missed. Task 2, glide.

## File map

| File                                               | Job                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `packages/ui/src/motion.css` (new)                 | Every keyframe and motion class. Imported by `theme.css`.                                                     |
| `packages/ui/src/motion/tick.ts` (new)             | Pure: does a number tick, and which way.                                                                      |
| `packages/ui/src/motion/arrivals.ts` (new)         | Pure: which ids of a list are new since the last paint.                                                       |
| `packages/ui/src/motion/glide.ts` (new)            | Pure: the move of each child between two layouts.                                                             |
| `packages/ui/src/motion/linger.ts` (new)           | Pure: the list plus the items that just left.                                                                 |
| `packages/ui/src/motion/hooks.ts` (new)            | `useTick`, `useArrivals`, `useGlide`, `useLinger`: thin, no logic of their own.                               |
| `packages/ui/src/motion/ScoreNumeral.tsx` (new)    | The one part that prints a live score.                                                                        |
| `packages/ui/src/motion/lengths.ts` (new)          | `TICK_MS = 240`, `ENTER_MS = 240`, `LEAVE_MS = 240`, `GLIDE_MS = 320`, `FILL_MS = 140`, `CATCH_UP_LIMIT = 3`. |
| `packages/ui/src/index.ts`                         | Exports the hooks, `ScoreNumeral` and the lengths.                                                            |
| `scripts/lib/motion-rules.mjs` (new) + `.test.mjs` | The gate's four checks, pure.                                                                                 |
| `scripts/check-css-vars.mjs`                       | Calls the motion rules (same CI step, no new gate to register).                                               |
| `apps/web-admin/src/styles/globals.css`            | Loses the five moved keyframes; keeps `metric-card-enter`.                                                    |
| `apps/web-staff/src/styles/globals.css`            | The one rule of decision P.                                                                                   |
| `tests/e2e/77-motion.spec.ts` (new)                | The browser proofs of Tasks 1, 3, 4, 6, 7.                                                                    |

---

### Task 1: The shared file, the repair of D24, the gate

**Files:**

- Create: `packages/ui/src/motion.css`, `scripts/lib/motion-rules.mjs`,
  `scripts/lib/motion-rules.test.mjs`, `packages/ui/src/motion/lengths.ts`,
  `packages/ui/src/motion/lengths.test.ts`
- Modify: `packages/ui/src/theme.css` (one `@import './motion.css';` after the fonts import),
  `apps/web-admin/src/styles/globals.css:43-130`, `apps/web-staff/src/styles/globals.css`,
  `scripts/check-css-vars.mjs`, every file with an unguarded `animate-pulse`,
  `DESIGN.md` ("Layout and motion"), `docs/design/known-deviations.md` (D24),
  `docs/design/web-staff.md:80`, `docs/notes/quick-wins-2026-10-08.md`
- Test: `scripts/lib/motion-rules.test.mjs`, `tests/e2e/77-motion.spec.ts`

**Interfaces:**

- Produces, in `motion.css`: the moved classes `dialog-enter`, `dialog-card-enter`, `sheet-enter`,
  `toast-enter`, `bulk-bar-enter` (names unchanged, so `Modal`, `Toast`, `BulkActionBar` and
  `AiKeyFormDialog` are not edited); the new classes `motion-tick-up`, `motion-tick-down`,
  `motion-tick-out-up`, `motion-tick-out-down`, `motion-enter`, `motion-leave`, `motion-slide-in`,
  `motion-fill-in`; outside the media query, `.motion-ghost { display: none }` and, inside it,
  `.motion-ghost { display: revert }`.
- Produces, in `lengths.ts`: the six constants of the file map.
- Produces, in `motion-rules.mjs`:
  `motionFindings({ css, sources, appCss }): { rule: 'no-keyframe' | 'unused-keyframe' | 'unguarded-pulse' | 'app-owned-keyframe'; file: string; detail: string }[]`
  and `PULSE_EXCEPTIONS: string[]` (one entry: `apps/web-staff/src/components/MatchClock.tsx`).

- [ ] **Step 1: Write the failing tests of the gate.** In `motion-rules.test.mjs`, one test per
      rule, each on a three-line fixture: a class `motion-x` used in a `.tsx` with no
      `@keyframes` → `no-keyframe`; a keyframe no source names → `unused-keyframe`;
      `'animate-pulse'` with no `motion-safe:` in a file outside `PULSE_EXCEPTIONS` →
      `unguarded-pulse`; the same string in `MatchClock.tsx` → no finding; `motion-safe:animate-pulse`
      → no finding; `animate-spin` → no finding; an app stylesheet that defines `@keyframes
  toast-enter` → `app-owned-keyframe`. Last test: on the real repo, `motionFindings` returns
      `[]`.
- [ ] **Step 2: Run** `node --import tsx --test scripts/lib/motion-rules.test.mjs`. Expected: FAIL,
      module not found.
- [ ] **Step 3: Write `motion.css`.** Move the five keyframes and classes with their lengths
      unchanged (120, 140, 180, 180, 200 ms). Add the new ones with the lengths of
      `lengths.ts`. Tick: the new glyph comes from 0.35em below (up) or above (down) with opacity
      0 → 1; the outgoing ghost goes the same way out, `animation-fill-mode: forwards`. Enter:
      opacity 0 → 1 and 6px rise. Leave: opacity 1 → 0, `forwards`. Slide-in: from 12px left,
      opacity 0 → 1. Fill-in: `background-color` from transparent. Everything inside
      `@media (prefers-reduced-motion: no-preference)`.
- [ ] **Step 4: Write `lengths.ts` and `lengths.test.ts`.** The test reads `motion.css` and holds
      each constant equal to the length of its class (`.motion-leave` ↔ `LEAVE_MS`, and so on): one
      number, two files, one test that holds them equal.
- [ ] **Step 5: Remove the five keyframes from the organisers' app** stylesheet; keep
      `metric-card-enter` and its guard.
- [ ] **Step 6: The staff app's one rule (decision P).** In `apps/web-staff/src/styles/globals.css`:
      `.dialog-enter, .dialog-card-enter, .sheet-enter, .toast-enter, .bulk-bar-enter { animation: none; }`
      with a comment that names decision P and ruling 1816.
- [ ] **Step 7: Guard the pulses.** Every `animate-pulse` that has neither `motion-safe:` nor
      `motion-reduce:animate-none` gets the `motion-safe:` prefix, except `MatchClock.tsx`. Do not
      touch `animate-spin`. List them first with
      `grep -rnE "animate-pulse" apps packages --include=*.tsx --include=*.ts | grep -vE "motion-safe:|motion-reduce:|\.test\."`.
      A test that asserts the old class string is updated with it.
- [ ] **Step 8: Write `motionFindings` and call it from `check-css-vars.mjs`**, so
      `pnpm quality:css-vars` fails on a finding. Update that script's header comment: it now holds
      two rules of one kind.
- [ ] **Step 9: Run** `node --import tsx --test scripts/lib/motion-rules.test.mjs` and
      `pnpm quality:css-vars` and `pnpm --filter @myclash/ui test`. Expected: PASS.
- [ ] **Step 10: Prove the gate can go red.** Delete `motion-safe:` from one dot, run
      `pnpm quality:css-vars`, see it fail, `git restore` the file.
- [ ] **Step 11: Browser proof.** In `tests/e2e/77-motion.spec.ts`: open a window in the public
      app (the Share fallback or any `Modal` of a public page) and assert
      `getComputedStyle(card).animationName === 'dialog-card-enter'`; open a `Modal` of the staff
      app (the check-in desk) and assert `animationName === 'none'`; with
      `page.emulateMedia({ reducedMotion: 'reduce' })` the public one is `'none'` too.
- [ ] **Step 12: Documents.** `DESIGN.md`: the rule K, the table of shared animations (class, job,
      length), the exception H (spinners turn; the pad's clock pulses), "nothing moves until the
      first read has landed", "the answer is never late", decision P. `known-deviations.md`: D24
      closed, with what its text had wrong (two of its three pad pulses were already guarded).
      `web-staff.md:80`: the sentence matches the code. The register rows 1801 to 1817.
- [ ] **Step 13: Run** `pnpm quality:design-drift && pnpm quality:docs-drift`, then
      `gates-select.sh`. Commit: `feat(ui): motion has one owner, and a pulse stops for less motion`.

---

### Task 2: The four tools

**Files:**

- Create: `packages/ui/src/motion/{tick,arrivals,glide,linger,hooks}.ts`, a `.test.ts` beside each
  pure module, `apps/web-admin/app/admin/design-system/motion-demo.tsx`
- Modify: `packages/ui/src/index.ts`, `apps/web-admin/app/admin/design-system/page.tsx` (one
  `<Section>`), `packages/i18n/src/messages/{en,fr}/…` (the admin surface's design-system keys)

**Interfaces — produces:**

```ts
// tick.ts
export type TickDirection = 'up' | 'down';
export interface TickInput {
  identity: string;
  value: number | null;
  armed: boolean;
}
export interface TickMemory extends TickInput {
  beat: number;
  direction: TickDirection | null;
  from: number | null;
}
export function startTick(input: TickInput): TickMemory; // beat 0, direction null, from null
export function advanceTick(memory: TickMemory, input: TickInput): TickMemory; // same object when nothing changed

// arrivals.ts
export interface ArrivalInput {
  identity: string;
  ids: readonly string[];
  armed: boolean;
}
export interface ArrivalMemory {
  identity: string;
  armed: boolean;
  known: ReadonlySet<string>;
  fresh: ReadonlySet<string>;
}
export function startArrivals(input: ArrivalInput): ArrivalMemory; // fresh empty
export function advanceArrivals(memory: ArrivalMemory, input: ArrivalInput): ArrivalMemory;

// glide.ts
export interface Point {
  x: number;
  y: number;
}
export interface GlideInput {
  before: ReadonlyMap<string, Point>; // layout places after the last paint
  after: ReadonlyMap<string, Point>; // layout places now
  inFlight: ReadonlyMap<string, Point>; // the current offset of a child that is still gliding
  onSetChange: 'still' | 'survivors';
}
export function glideMoves(input: GlideInput): Map<string, Point>; // the offset each child starts from; absent = no move

// linger.ts
export interface Lingering<T> {
  item: T;
  leaving: boolean;
}
export interface LingerMemory<T> {
  armed: boolean;
  shown: readonly Lingering<T>[];
  leftAt: ReadonlyMap<string, number>;
}
export function advanceLinger<T>(
  memory: LingerMemory<T> | null,
  input: { items: readonly T[]; idOf: (item: T) => string; armed: boolean; now: number },
): LingerMemory<T>;
export function dropLeft<T>(
  memory: LingerMemory<T>,
  idOf: (item: T) => string,
  now: number,
): LingerMemory<T>; // removes what left LEAVE_MS ago

// hooks.ts
export function useTick(input: TickInput): TickMemory;
export function useArrivals(input: ArrivalInput): ReadonlySet<string>;
export function useGlide(
  container: React.RefObject<HTMLElement | null>,
  order: readonly string[],
  options: { armed: boolean; onSetChange: 'still' | 'survivors' },
): void; // children carry data-glide-id
export function useLinger<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  armed: boolean,
): readonly Lingering<T>[];
```

- [ ] **Step 1: Write the failing tests of `tick`.** `advanceTick` returns: no direction when
      `input.armed` is false; no direction on the call where `armed` goes false → true (the first
      landed read is drawn still); `'up'`, `beat + 1`, `from: 3` on 3 → 4 armed; `'down'` on 4 → 3;
      one beat on 3 → 7; no direction, same beat, when `identity` changes with the value (call N);
      no direction when either value is `null`; the same object when nothing changed.
- [ ] **Step 2: Write the failing tests of `arrivals`.** `fresh` is empty: at start; while not
      armed; on the call where `armed` turns true; when `identity` changes. `fresh` is `{c}` when
      `[a,b]` becomes `[c,a,b]` armed. `fresh` is empty when four ids arrive in one call
      (`CATCH_UP_LIMIT`, call Q; three arrive → all three fresh). An id listed twice counts once
      and does not throw. An id that was `known`, left and came back is fresh again.
- [ ] **Step 3: Write the failing tests of `glide`.** No move for a child at the same place. A
      child that went from y 0 to y 40 starts from `{x: 0, y: -40}`. A child still gliding
      (`inFlight` `{x:0,y:-10}` at layout y 40) that now sits at y 80 starts from `{x:0, y:-50}`:
      from where it is on screen (the race of moment 2). Empty `before` → no moves. Different id
      sets with `'still'` → no moves; with `'survivors'` → moves for the ids in both, none for the
      new ones. A move under half a pixel is absent.
- [ ] **Step 4: Write the failing tests of `linger`.** Not armed: `shown` is the items, nobody
      leaving. Armed, `[a,b]` → `[a]`: `shown` is `a`, then `b` leaving, in its old place.
      `dropLeft` at `now + LEAVE_MS` removes `b`; one millisecond before, it does not. `b` comes
      back while leaving: present, not leaving, listed once (the race of moment 4). More than three
      leave in one call: none lingers (call Q). The same id twice in `items`: no throw, shown once.
- [ ] **Step 5: Run** `pnpm --filter @myclash/ui test -- src/motion`. Expected: FAIL, modules not
      found.
- [ ] **Step 6: Write the four pure modules.** No React, no DOM, no clock of their own (`now` is an
      argument).
- [ ] **Step 7: Write `hooks.ts`.** `useTick` and `useArrivals`: `useState` plus a compare in
      render that calls the `advance…` function and sets state when it returns another object.
      `useLinger`: the same, plus one effect that sets a timer for `LEAVE_MS` and calls `dropLeft`;
      the timer is cleared on unmount (Review Focus 4). `useGlide`: a layout effect that reads each
      `[data-glide-id]` child's `offsetLeft`/`offsetTop`, reads the running offset of a child from
      `getComputedStyle(child).transform` before it cancels the child's animation, calls
      `glideMoves`, and plays each move with
      `child.animate([{ transform: translate(x, y) }, { transform: 'none' }], { duration: GLIDE_MS, easing: 'ease-out' })`.
      It plays nothing when not armed, when `document.hidden`, when
      `matchMedia('(prefers-reduced-motion: reduce)').matches`, or when `child.animate` is not a
      function; it still records the places, so the next change starts from the truth (Review
      Focus 2 and 5).
- [ ] **Step 8: Export** from `packages/ui/src/index.ts`. Run `pnpm --filter @myclash/ui build`
      (the apps read `dist`).
- [ ] **Step 9: The "Motion" section of `/admin/design-system`.** One specimen per class of
      `motion.css`, each with a Play button that re-mounts the specimen (a `key` that counts), and
      one line that says its job and its length, read from `lengths.ts`. Strings in `en` and `fr`.
- [ ] **Step 10: Run** `pnpm --filter @myclash/ui test`, `pnpm --filter @myclash/i18n test`,
      `gates-select.sh`. Commit: `feat(ui): the four motion tools, and their page in the design system`.

---

### Task 3: Moment 1 — the score ticks, a new Exchange enters

**Files:**

- Create: `packages/ui/src/motion/ScoreNumeral.tsx`, `ScoreNumeral.render.test.tsx`
- Modify: `packages/ui/src/components/MatchTimeline.tsx` (two new required props),
  `packages/ui/src/components/TVScoreboard.tsx:619` and `:1000`,
  `apps/web-public/app/e/[eventSlug]/match/[matchId]/match-live-view.tsx:119-144`,
  `…/match/[matchId]/match-event-feed.tsx`, `…/home/_components/LiveMatchCard.tsx`,
  `…/live/page.tsx:49-62`, `…/display/NowLiveSection.tsx:124-126`,
  `apps/web-staff/src/components/ScoringCenterControls.tsx`, `MatchResultOverlay.tsx`,
  `apps/web-admin/app/org/[slug]/events/[eventId]/live/BoardRowTimeline.tsx` (the three other
  callers of `MatchTimeline`)

**Interfaces:**

- Consumes: `useTick`, `useArrivals` (Task 2); the classes of Task 1.
- Produces:
  `ScoreNumeral({ value, identity, armed, className, style }: { value: number; identity: string; armed: boolean; className?: string; style?: React.CSSProperties })`.
  It renders `<span class="relative inline-block {className}" style>` holding the glyph
  `<span key={beat} class="inline-block motion-tick-{direction}">` and, when `from` is not null, a
  ghost `<span key={'g' + beat} aria-hidden="true" class="motion-ghost absolute inset-0 motion-tick-out-{direction}">{from}</span>`.
- Produces: `MatchTimeline` props `identity: string` and `armed: boolean`, both required (every
  surface says which it shows). A row whose id is in `useArrivals(...)` gets `motion-enter`, at
  scales `tv` and `page` only.
- The identity of a score: `` `${boutId}:${board.pill?.current ?? ''}` `` (`LiveBoard.pill` is
  `DuelPillValue | null`, `packages/types/src/screen-board.ts`).
- Who is armed when: the bout's public page, always (it is drawn fresh by the server and is never
  shown from a kept copy, ruling 1761). The TV scoreboard, always: it mounts its numerals and its
  list only once `match` is not null, and `useLiveMatch` sets the bout and its Exchanges in one
  batch; the identity is the id of the bout that was **read** (`match.id`), not the `matchId` prop.
  The Event's home, `/live` and the Event's screen: `landed` of `useLiveBoard`. The pad and the
  organisers' live board pass `armed={false}`.

- [ ] **Step 1: Write the failing render tests.** `ScoreNumeral` at first render: the markup holds
      the value, no `motion-tick-` class, no ghost. `MatchTimeline` at `page` with `armed`: no row
      has `motion-enter` at first render. `MatchTimeline` at `compact`: the string `motion-enter`
      is absent whatever the props (call E). A source test in `apps/web-staff` (the pattern of
      `pad-quiet-states.test.ts`): `ScoringCenterControls.tsx` and `MatchResultOverlay.tsx` pass
      `armed={false}`.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Write `ScoreNumeral`** and the two props of `MatchTimeline`.
- [ ] **Step 4: Replace the five score renderers.** Each keeps its own classes and colour: pass
      them through `className` and `style`. `TVScoreboard.tsx:619`: the `<p>` keeps
      `text-stage-score` and holds a `ScoreNumeral`; the file must not grow past its baseline.
      `live/page.tsx`: `TileScore` renders two `ScoreNumeral` around its dash.
- [ ] **Step 5: Pass `identity` and `armed` at the six `MatchTimeline` call sites**, by the table
      above.
- [ ] **Step 6: Run** `pnpm --filter @myclash/ui build && pnpm --filter @myclash/ui test`, the
      web-public, web-staff and web-admin tests, `pnpm typecheck`. Expected: PASS.
- [ ] **Step 7: Browser tests** in `77-motion.spec.ts`, on a seeded Event with a bout in play
      (helpers `_pad.ts`, `_pool.ts`): open the bout's public page; score one Exchange from the
      API; assert the red numeral's inner span has `animationName` `motion-tick-up` and that the
      new row of the list has `motion-enter`; void that Exchange; assert `motion-tick-down` and
      that the row is gone in the same frame (call I). Reload the page: assert no element has a
      `motion-` animation name. With `reducedMotion: 'reduce'`: after a score, `animationName` is
      `none` and the new value is in the DOM. Switch `emulateMedia` to `reduce` without a reload,
      score again: still `none` (Review Focus 2).
- [ ] **Step 8: The pad is unchanged.** Run `tests/e2e/40-offline-bout.spec.ts` and
      `tests/a11y/pad-offline-drill.spec.ts`. Expected: PASS.
- [ ] **Step 9:** `gates-select.sh`. Commit:
      `feat(public): a score ticks and a new Exchange enters, on the page and on the TV`.

---

### Task 4: Moment 2 — the standings glide

**Files:**

- Modify: `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/StandingsTable.tsx:244-300`,
  `…/StandingsView.tsx:349-430` (`OverallTable`)

**Interfaces:**

- Consumes: `useGlide(container, order, { armed, onSetChange: 'still' })`.
- Each entrant's `<tr>` gets `data-glide-id={row.entrantId}`; the second `<tr>` of an entrant (the
  open derivation line of the overall table) gets the same id with `:detail` after it and is listed
  right after its row in `order`. A cut-line row gets no id.
- Armed: `StandingsTable` adds `const [landed, setLanded] = useState(false)` set to `true` in the
  mount read's `.then`, beside `setStandings` (same batch). `StandingsView`: the same, set where
  `setOverall` is called. A read that fails does not arm.

- [ ] **Step 1: Write the failing browser test** in `77-motion.spec.ts`: a Pool of four with two
      bouts to play; open the Tournament's standings; end a bout through the API so that two
      fighters swap rank; within 100 ms of the new order being in the DOM, assert
      `row.getAnimations().length === 1` for the two rows that moved and `0` for the two that did
      not, and that the cut-line row has none. Reload: no row has an animation. Withdraw a fighter
      (the set of rows changes): no row has an animation.
- [ ] **Step 2: Run it.** Expected: FAIL, no animation.
- [ ] **Step 3: Wire `useGlide`** on the two `<tbody>` (a ref on each), with the ids above.
- [ ] **Step 4: Run it.** Expected: PASS. If Chromium does not move a `<tr>`, stop and report: the
      spec says a silent no-op in Chromium is the failure.
- [ ] **Step 5: By hand, once:** Firefox and Safari (or WebKit through Playwright, if installed on
      the machine) on the same page; write in the doc comment of `useGlide` which engines move a
      `<tr>`.
- [ ] **Step 6:** `gates-select.sh`. Commit: `feat(public): a fighter's row glides to its new rank`.

---

### Task 5: Moment 3 — the bracket

**Files:**

- Modify: `packages/ui/src/components/bracket/MatchCard.tsx:324-420` (`FighterRow`) and its props,
  `packages/ui/src/components/BracketView.tsx` (passes `armed` down),
  `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/BracketLive.tsx`, the organisers' bracket
  page, `apps/web-staff/app/lices/[liceId]/_components/BracketDisclosure.tsx`
- Test: `packages/ui/src/components/bracket/match-card-render.test.tsx`

**Interfaces:**

- Consumes: `useArrivals` only. The name's slide and the fill's fade both come from one call a
  card: `useArrivals({ identity: slotId, ids, armed })`, where `ids` holds, for each side, a
  `sideKey` and a `winnerKey`. `sideKey` is
  `` `${side}:${sideId ?? ''}` `` only when the side has a name (an empty side contributes no id),
  and `winnerKey` is `` `win:${side}` `` only when that side is the winner.
- Produces: `BracketViewProps.armed: boolean` and `MatchCardProps.armed: boolean`, both required.
  The name `<span>` gets `motion-slide-in` when its `sideKey` is fresh; the score chip gets
  `motion-fill-in` when its `winnerKey` is fresh.
- Armed: `BracketLive` — `read !== null`, with one more state so that the render in which `read`
  first lands is still (`useArrivals` already draws the call where `armed` turns true still). The
  organisers' bracket page: after its first load. `BracketDisclosure` (staff): `armed={false}`.

- [ ] **Step 1: Write the failing render tests:** a card with two names and a winner, first render,
      `armed`: the markup has neither `motion-slide-in` nor `motion-fill-in`; `armed={false}`: the
      same.
- [ ] **Step 2: Write the failing browser test** in `77-motion.spec.ts`: a single-elimination
      bracket of four; open the public bracket; end a semi-final through the API; assert the
      final's side that just got its name has `animationName` `motion-slide-in`, the semi-final's
      winner chip `motion-fill-in`, and the chip's text is the score at the first frame. Fold and
      unfold the board: no animation starts.
- [ ] **Step 3: Run both.** Expected: FAIL.
- [ ] **Step 4: Implement.** `FighterRow` takes `slide: boolean` and `fill: boolean` from
      `MatchCard`, which makes the one `useArrivals` call. `MatchCard.tsx` is 439 lines against a
      cap of 400 (baselined): the function that builds the two keys goes in a new file
      `bracket/advance-keys.ts` with its own test, and the baseline entry is re-pointed.
- [ ] **Step 5: Run** the ui build and tests, the three apps' typecheck, the browser test.
      Expected: PASS.
- [ ] **Step 6:** `gates-select.sh`. Commit:
      `feat(bracket): a winner's name slides into the next bout's card`.

---

### Task 6: Moment 4 — live cards come and go

**Files:**

- Modify: `apps/web-public/app/e/[eventSlug]/home/_components/LiveNowSection.tsx:88-99` and
  `:128-140`, `…/display/NowLiveSection.tsx:64-76`

**Interfaces:**

- Consumes: `useLinger(items, idOf, armed)`, `useArrivals`, `useGlide(…, { onSetChange: 'survivors' })`.
- The Event's home: two lists (bouts in play, next bouts), each keyed by the bout's id. The Event's
  screen: one list keyed by the piste's id (a piste that takes its next bout keeps its card, call N
  and the spec's moment 4).
- Each card's wrapper gets `data-glide-id`; `motion-enter` when its id is fresh; when
  `leaving`: `motion-leave`, `inert`, `aria-hidden="true"`.
- Armed: `landed` of `useLiveBoard`. `display/NowLiveSection.tsx` reads it too (today it takes
  `state` and `freshness` only).

- [ ] **Step 1: Write the failing browser tests** in `77-motion.spec.ts`. Event's home with one
      bout in play: start a second bout through the API → its card has `animationName`
      `motion-enter`; end the first → its card has `motion-leave` and the attribute `inert`, and
      is gone from the DOM after 400 ms; the card that stays has one running animation (the
      glide). Reload: no card animates. Event's screen: end a piste's bout and start its next one
      in the same second → the piste's card never has `motion-leave` or `motion-enter`.
      Tap away while a card leaves (click a link, then go back): no console error (Review Focus 4).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the two files. The kept-copy rule of `LiveNowSection` (`old`) is
      unchanged: in a copy the list is empty until `landed`, and the first landed read is still.
- [ ] **Step 4: Run** the browser tests and `tests/e2e/75-public-no-network.spec.ts`. Expected:
      PASS.
- [ ] **Step 5:** `gates-select.sh`. Commit: `feat(public): a live card fades in and out, and the others close the gap`.

---

### Task 7: Moment 5 — a card opens into its page

**This task starts with a proof. If the proof fails, revert the task's work, skip to Task 8, and
tell the operator which of the three questions failed and what was seen.**

**Files:**

- Create: `apps/web-public/src/components/OpensInto.tsx`,
  `apps/web-public/app/e/[eventSlug]/match/[matchId]/loading.tsx`,
  `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/loading.tsx`
- Modify: `packages/ui/src/motion.css` (the view-transition rules),
  `…/home/_components/LiveMatchCard.tsx`, `…/home/_components/TournamentCard.tsx`,
  `…/match/[matchId]/match-live-view.tsx` (the top block), `…/t/[tournamentSlug]/page.tsx` (the
  title block), the fighter directory's row and `apps/web-public/app/fighters/[slug]/page.tsx` (the
  head)

**Interfaces — produces:**

```tsx
// OpensInto.tsx — the one place that names a pair. `kind` and `id` build the name on both ends.
export function openingName(kind: 'bout' | 'tournament' | 'fighter', id: string): string; // `open-${kind}-${id}`
export function OpensInto(props: {
  kind: 'bout' | 'tournament' | 'fighter';
  id: string;
  children: React.ReactNode;
}): React.ReactElement;
// renders <ViewTransition name={openingName(kind, id)} share="motion-open" default="none" enter="none" exit="none" update="none">
```

`motion.css` gains: `::view-transition { pointer-events: none; }`;
`::view-transition-group(.motion-open) { animation-duration: 320ms; animation-timing-function: ease-out; }`;
and, in `@media (prefers-reduced-motion: reduce)`, zero length for
`::view-transition-old(*)`, `::view-transition-new(*)` and `::view-transition-group(*)`.

Read `node_modules/next/dist/docs/app/guides/view-transitions.md` before the first line of code:
the props above come from it, and it is the authority if this plan and the guide disagree.

- [ ] **Step 1: The proof (throwaway, not committed).** On a local stack with a seeded Event:
      wrap one live card and the bout page's top block; add the bout page's `loading.tsx` with a
      box of the top block's size under the same name (a client part reads the bout's id with
      `useParams()`). Answer three questions, each with a screen recording kept in the scratchpad:
      (a) does the card grow into the box, with nothing else on the two pages moving; (b) do
      `pnpm --filter web-public test -- public-worker` and `tests/e2e/75-public-no-network.spec.ts`
      and `76-sign-out-no-network.spec.ts` still pass with a `loading.tsx` this close to the page;
      (c) with the network cut after the tap, does the reader end on a readable page within the
      worker's five seconds. Also note: `BracketLive` already updates inside a Transition
      (`startTransition(() => setRead(...))`): check that a live bracket update on the
      Tournament's page starts **no** view transition of the title block (`update="none"`).
- [ ] **Step 2: Decide.** Three yes: go on. One no: `git restore` and `git clean` the task's files,
      write the finding in the spec's closing notes (Task 8), stop this task.
- [ ] **Step 3: Write the failing browser tests** in `77-motion.spec.ts`: tap a live card →
      `document.getAnimations()` holds an animation whose pseudo-element is
      `::view-transition-group(open-bout-<id>)`; the Back button → none; the bout's page opened by
      its address → none; `reducedMotion: 'reduce'` → the animation's duration is 0; a tap on a
      link of the page during the 320 ms is not lost. The same first assertion for a Tournament
      card and for a fighter's row.
- [ ] **Step 4: Implement** the three pairs with `OpensInto`, the two `loading.tsx` (each draws the
      top block's box and, under it, the spinner the page shows today, with the same `aria-busy`
      and the same i18n key), and the CSS.
- [ ] **Step 5: Run** the browser tests, the public worker's unit tests, specs 75 and 76,
      `pnpm perf:bundle` after `pnpm perf:bundle:build`. Expected: PASS.
- [ ] **Step 6:** `gates-select.sh`. Commit: `feat(public): a card opens into its page`.

---

### Task 8: Closing

**Files:**

- Modify: `docs/ARCHITECTURE.md` (a "Motion" subsection in the UI package's section: the file, the
  four tools, who is armed when, the gate), `docs/design/web-public.md`,
  `docs/design/display-kiosk.md`, `docs/design/web-admin.md` (one line each on what moves there),
  `myclash.md` (one line under "For spectators")
- Move: the spec to `docs/superpowers/archive/specs/`, with closing notes (what was built, what
  differs from the text, the fate of Task 7)
- Delete: this plan

- [ ] **Step 1: The walk.** On a seeded Event, record a short screen capture of each moment (and of
      the staff app's window that does not move), in Chromium at phone width and at 1920 × 1080
      for the TV. Check Firefox and Safari by hand for the glide. Keep the captures in the
      scratchpad and give the operator their full paths.
- [ ] **Step 2: The full chain** of the `myclash-gates` skill, once. Then the four offline tests of
      hard rule 3, `pnpm perf:bundle`, and `77-motion.spec.ts`. All green, or fixed, or reported.
- [ ] **Step 3: The documents, the move and the delete.** Commit:
      `docs(motion): what the code does now; the design is filed`.
- [ ] **Step 4: Review** of the whole branch by `code-architecture-reviewer` (CLAUDE.md's routing),
      findings fixed or reported.
- [ ] **Step 5: Ask the operator** for the merge to `main`, with the captures.
