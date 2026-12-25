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
- Before the first task: `pnpm install` in the worktree, then build the shared packages in the order
  the `myclash-gates` skill gives. After every edit of `packages/ui`, build it
  (`pnpm --filter @myclash/ui build`) before an app's typecheck or test: the apps read `dist`.
- Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`. The full `myclash-gates`
  chain runs once, before the merge. Run a gate directly, never through turbo's cache.
- Every user-facing string goes through i18n, in `en` and `fr` (hard rule 6).
- Hard rule 3: the pad's scoring screen changes in nothing.
- Lengths: 140 ms (the stamp), 240 ms (tick, entrance, exit), 320 ms (glide, slide, the opening of
  a page). Easing: the CSS keyword `ease-out`, never a token, never Tailwind's `--ease-out`.
- Every CSS animation rule of the motion file sits inside
  `@media (prefers-reduced-motion: no-preference)`. Every JS movement asks
  `matchMedia('(prefers-reduced-motion: reduce)')` at the moment it would start, not once at load.
- A new `motion-*` class has a keyframe of the **same name**. Each keyframe is added to
  `motion.css` in the task that first uses it, never before.
- Complexity gate: 400 lines a file, 50 lines a function. The baseline
  (`docs/code-quality-complexity-baseline.json`) is keyed by a function's start line, and these
  files are in it: `TVScoreboard.tsx`, `MatchTimeline.tsx`, `bracket/MatchCard.tsx`,
  `BracketView.tsx`, `StandingsTable.tsx`, `StandingsView.tsx`, `LiveNowSection.tsx`,
  `NowLiveSection.tsx`, `live/page.tsx`, `match-live-view.tsx`, `BracketLive.tsx`. A baselined
  function or file takes only the lines of a call and of its props; logic goes into a new file.
  After each edit of one of them run `pnpm quality:complexity` and re-point its entries the way
  the `myclash-gates` skill says (a targeted merge: `--write-baseline` on the whole repo would
  also accept what other sessions left).
- No state set inside an effect body, and no clock read in render. A value "from the last paint" is
  kept with React's "adjust state during render" pattern (`useState` + a compare in render); a time
  is stamped inside a timer's callback. `packages/ui/eslint.config.mjs` switches the `react-hooks`
  rules off, so nothing flags a breach there: the reviewer of each task checks it by reading.
- A new **required** prop: find every call site with Grep before the edit, tests included
  (`packages/ui/tsconfig.json` type-checks the tests).
- No new dependency. No raw hex, no raw palette class in new code.
- Ruling rows 1801 to 1817 go into `docs/notes/quick-wins-2026-10-08.md` in Task 1, in the format
  of the rows 1760 to 1764, with the sentence "Rulings 1801 to 1899 belong to the track 'motion and
  moments' of 2026-12-25": 1801 to 1819 this piece, 1820 to 1849 the ceremony screen, 1850 to 1879
  the recap, 1880 to 1899 replay and share.

## The two browser suites

- **The local suite** (`pnpm test:e2e`, `playwright.config.ts`, the folder `tests/a11y/`): the apps
  run on the machine, the API is answered by `page.route` (`stubPublicApi`, `tests/a11y/helpers.ts`)
  and by `scripts/e2e-server-api-stub.mjs` for the reads a server makes. Service workers are
  blocked. CI runs it on every push. **Every browser test of this plan is written here**, in
  `tests/a11y/motion-*.spec.ts`, one file a task, with the stubs of `public-pages-stub.ts` and
  `tv-stub.ts`. A live change is made by answering the page's next read with another body; with no
  realtime socket in this suite, every live surface polls. Use `page.clock` to pass the poll's
  wait (`live-blocks-freshness.spec.ts:28-36` is the pattern). `pnpm test:e2e` starts the app
  servers and runs the whole folder (`scripts/run-e2e.mjs:213` passes no file name): while a task
  is built, start the servers the way that script does and run `pnpm exec playwright test <file>`.
- **One read.** An assertion on a movement reads the DOM state and the movement in a single
  `page.evaluate`, polled with `expect.poll`: no frame passes between the two. A CSS movement is
  read as the element's computed `animation-name`; under `page.clock` the settle timer does not
  run by itself, so the class stays until the test moves the clock. That makes these reads exact.
- **The recorder.** A glide and a view transition last 320 ms of real time, which no fake clock
  holds. `tests/a11y/motion-recorder.ts` (new, Task 4; the pattern of `wake-lock-recorder.ts`) is
  an init script: it wraps `Element.prototype.animate` and `document.startViewTransition`, and
  keeps in `window.__motion` each glide (the child's `data-glide-id`, its first keyframe) and each
  view transition (the pseudo-elements of `document.getAnimations()` once it is ready). The tests
  of Tasks 4, 6 and 7 read that list. "Has one running animation (the glide)" means: the
  recorder holds one glide for that id since the read.
- **The deployed suite** (`tests/e2e/`, `playwright.e2e.config.ts`): it needs a running stack. This
  plan adds nothing to it. It is run three times, on the isolated local stack of the track before
  (`C:\Users\Tony\.claude\plans\three-features-tools\e2e-stack`: copy the folder to
  `C:\Users\Tony\.claude\plans\motion-tools\e2e-stack`, change the worktree path in `dc.sh`,
  `run-spec.sh` and its `.ts` files, then `build.sh`, `up.sh`, `run-spec.sh <specs>`,
  `down.sh --all`; never commit or copy `stack.env`): after Task 3, in Task 7's proof, and in
  Task 8. **A spec that was skipped has not passed**: read the run's count of passed tests against
  the count of tests in the files.

## Review Focus

Five conditions the spec implies and no moment's own test would meet. Each has its test in the task
named.

1. **A catch-up after a gap** (30 Exchanges arrive in one paint on a TV; eight names on a bracket):
   nothing enters (call Q). Task 2, arrivals; Task 5, one count for the whole board.
2. **"Less motion" switched on while the page is open**: the next change does not move, with no
   reload. Task 2, the hooks; Task 3, browser test.
3. **The same id twice in one list** (a poll and a live event overlap): no throw, no loop, one row.
   Task 2, arrivals and linger.
4. **The surface goes away mid-movement** (a tap to another page while a card leaves): no timer
   fires after, no state is set on a part that is gone. Task 2, the hooks; Task 6.
5. **A part hidden and shown again** (a tab of the Tournament's page, a tab of the browser): the
   movement does not play a second time, and the glide does not replay what was missed. Task 2,
   the settle of tick and arrivals, and the glide; Task 5, browser test.

## File map

| File                                               | Job                                                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `packages/ui/src/motion.css` (new)                 | Every keyframe and motion class. Imported by `theme.css`.                                                      |
| `packages/ui/src/motion/lengths.ts` (new)          | `STAMP_MS = 140`, `TICK_MS = 240`, `ENTER_MS = 240`, `LEAVE_MS = 240`, `GLIDE_MS = 320`, `CATCH_UP_LIMIT = 3`. |
| `packages/ui/src/motion/tick.ts` (new)             | Pure: does a number tick, and which way.                                                                       |
| `packages/ui/src/motion/arrivals.ts` (new)         | Pure: which ids of a list are new since the last paint.                                                        |
| `packages/ui/src/motion/glide.ts` (new)            | Pure: the move of each child between two layouts.                                                              |
| `packages/ui/src/motion/linger.ts` (new)           | Pure: the list plus the items that just left.                                                                  |
| `packages/ui/src/motion/hooks.ts` (new)            | `useTick`, `useArrivals`, `useGlide`, `useLinger`: thin, no logic of their own.                                |
| `packages/ui/src/motion/ScoreNumeral.tsx` (new)    | The one part that prints a live score (Task 3).                                                                |
| `packages/ui/src/index.ts`                         | Exports the hooks and the lengths (Task 2), `ScoreNumeral` (Task 3).                                           |
| `scripts/lib/motion-rules.mjs` (new) + `.test.mjs` | The gate's four checks, pure.                                                                                  |
| `scripts/check-css-vars.mjs`                       | Calls the motion rules (same CI step, no new gate to register).                                                |
| `apps/web-admin/src/styles/globals.css`            | Loses the five moved keyframes; keeps `metric-card-enter`.                                                     |
| `apps/web-staff/src/styles/globals.css`            | The one rule of decision P.                                                                                    |
| `tests/a11y/motion-*.spec.ts` (new)                | The browser proofs, one file a task.                                                                           |

---

### Task 1: The shared file, the repair of D24, the gate

**Files:**

- Create: `packages/ui/src/motion.css`, `scripts/lib/motion-rules.mjs`,
  `scripts/lib/motion-rules.test.mjs`, `tests/a11y/motion-windows.spec.ts` (and, if the
  fighter's page needs a read the server stub does not answer yet, that answer in
  `scripts/e2e-server-api-stub.mjs`)
- Modify: `packages/ui/src/theme.css` (one `@import './motion.css';` after the fonts import),
  `apps/web-admin/src/styles/globals.css:43-130`, `apps/web-staff/src/styles/globals.css`,
  `scripts/check-css-vars.mjs`, `scripts/check-css-vars.test.mjs`, every file with an unguarded
  `animate-pulse` and the tests that hold its class string (one is the inline snapshot
  `packages/ui/src/team-show/lines.render.test.tsx:215`), `DESIGN.md` ("Layout and motion"),
  `docs/design/known-deviations.md` (D24), `docs/design/web-staff.md:80`,
  `docs/notes/quick-wins-2026-10-08.md`

**Interfaces — produces:**

- `motion.css` holds, in this task, only the five moved classes and their keyframes: `dialog-enter`
  (keyframe `dialog-backdrop-enter`), `dialog-card-enter`, `sheet-enter`, `toast-enter`,
  `bulk-bar-enter`. Names and lengths unchanged, so `Modal`, `Toast`, `BulkActionBar` and
  `AiKeyFormDialog` are not edited.
- `motion-rules.mjs`:

```js
/** A motion class: a class selector of motion.css whose rule sets `animation` or `animation-name`. */
export function motionFindings({ motionCss, sources, appStyles }) {} // → { rule, message }[]
// sources: { path, text }[] — every .ts/.tsx under apps/ and packages/, WITHOUT tests
//   (*.test.*) and WITHOUT apps/web-admin/app/admin/design-system/
// appStyles: { path, text }[] — every app's own .css
export const PULSE_EXCEPTIONS = ['apps/web-staff/src/components/MatchClock.tsx'];
export function motionCounts({ motionCss, sources }) {} // → { keyframes, classes, pulses }
```

The four rules, each `message` naming the file and what to do:

1. `missing-keyframe`: `motion.css` names a keyframe in an `animation` it does not define.
2. `unused-class`: a motion class that no file of `sources` names.
3. `unguarded-pulse`: a source line with `animate-pulse` that has neither `motion-safe:animate-pulse`
   nor `motion-reduce:animate-none` on the same line, in a file outside `PULSE_EXCEPTIONS`.
4. `app-owned-keyframe`: a class that sets an animation in an app's stylesheet and is named by a
   file under `packages/ui/src/`.

- [ ] **Step 1: Write the failing tests of the gate** in `motion-rules.test.mjs`. One fixture of a
      few lines a case: each rule fires on its break; `motion-reduce:animate-none` beside the pulse
      → no finding; the pulse in `MatchClock.tsx` → none; `animate-spin` → none; a class named only
      by a test file or by the design-system folder → `unused-class`; `metric-card` in the
      organisers' stylesheet, named by no file of `packages/ui` → no `app-owned-keyframe`. Then on
      the real repo: `motionFindings` returns `[]`, and `motionCounts` returns `keyframes >= 5`,
      `classes >= 5`, `pulses >= 20`.
- [ ] **Step 2: Run** `node --import tsx --test scripts/lib/motion-rules.test.mjs`. Expected: FAIL,
      module not found.
- [ ] **Step 3: Write `motion.css`** with the five moved keyframes and classes, every rule inside
      `@media (prefers-reduced-motion: no-preference)`, and import it from `theme.css`. Remove the
      five from the organisers' stylesheet; keep `metric-card-enter` and its guard there.
- [ ] **Step 4: The staff app's one rule (decision P).** In `apps/web-staff/src/styles/globals.css`:
      `.dialog-enter, .dialog-card-enter, .sheet-enter, .toast-enter, .bulk-bar-enter { animation: none; }`
      with a comment that names decision P and ruling 1816.
- [ ] **Step 5: Guard the pulses.** List them:
      `grep -rnE "animate-pulse" apps packages --include=*.tsx --include=*.ts | grep -vE "motion-safe:|motion-reduce:|\.test\."`.
      Each gets the `motion-safe:` prefix, except `MatchClock.tsx`. Do not touch `animate-spin`.
      Update the tests that assert an old class string.
- [ ] **Step 6: One dead animation.** `TournamentTabs.tsx:184` carries
      `motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150`. Check the built CSS of
      the public app for a rule named `animate-in`. If there is none (no plugin defines it), delete
      the three class names and say so in the commit; if there is one, leave the line and add
      nothing.
- [ ] **Step 7: Write `motionFindings` and `motionCounts`, and call them from
      `check-css-vars.mjs`.** Its `run` adds the motion findings to `findings` as `{ message }`,
      adds the three counts to `scanned`, fails by name when `keyframes` or `pulses` is 0 (a scan
      that read nothing), and its `remedy` gains a paragraph for the motion rules. Update the
      script's header comment: it now holds two rules of one kind. In `check-css-vars.test.mjs`,
      one test: the gate's `run()` on the repo reports the motion counts in its summary.
- [ ] **Step 8: Run** the two gate test files with `node --import tsx --test` (the form
      `test:scripts` uses), then `pnpm quality:css-vars`, `pnpm --filter @myclash/ui build`,
      `pnpm --filter @myclash/ui test`. Expected: PASS.
- [ ] **Step 9: Prove each rule can go red on the repo.** With a script written to a file: delete
      `motion-safe:` from one dot → run `pnpm quality:css-vars` → it fails and prints that file's
      path (not `[object Object]`) → `git restore`. The same for: one `@keyframes` deleted from
      `motion.css`; `@keyframes toast-enter` and `.toast-enter` added to the public app's
      stylesheet. The script aborts if its search text did not match.
- [ ] **Step 10: Browser proof**, `tests/a11y/motion-windows.spec.ts`. Public app: open
      `/fighters/<slug>` and its history window (`MatchHistoryModal.tsx`); in one read, take the window card's computed `animation-name`: `dialog-card-enter`.
      Staff app: sign in with the photos job (`staff-photos.spec.ts` shows how), open the delete
      confirmation (`useConfirm`, `app/photos/page.tsx`): `animation-name` is `none`. With
      `page.emulateMedia({ reducedMotion: 'reduce' })` the public one is `none` too. Run the
      file in the local suite: PASS. Then delete the `@import` of
      `motion.css` from `theme.css`, run again, see the public assertion fail, `git restore`.
- [ ] **Step 11: Documents.** `DESIGN.md`: the rule K, the table of shared animations (class, job,
      length), the exception H (spinners turn; the pad's clock pulses), "nothing moves until the
      first read has landed", "the answer is never late", decision P. `known-deviations.md`: D24
      closed, with what its text had wrong (two of its three pad pulses were already guarded).
      `web-staff.md:80`: the sentence matches the code. The register rows 1801 to 1817.
- [ ] **Step 12: Run** `pnpm quality:design-drift`, `pnpm quality:docs-drift`,
      `pnpm quality:complexity`, then `gates-select.sh`. Commit:
      `feat(ui): motion has one owner, and a pulse stops for less motion`.

---

### Task 2: The four tools

**Files:**

- Create: `packages/ui/src/motion/{lengths,tick,arrivals,glide,linger,hooks}.ts`, a `.test.ts`
  beside each pure module, `apps/web-admin/app/admin/design-system/motion-demo.tsx`
- Modify: `packages/ui/src/index.ts`, `apps/web-admin/app/admin/design-system/page.tsx` (one
  `<Section>`), the design-system keys of the organisers' dictionary in `en` and `fr`

**Interfaces — produces.** Every `advance…` and `settle…` function returns **the same object** when
nothing changed: the hooks compare by identity in render, and another object would loop.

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
export function advanceTick(memory: TickMemory, input: TickInput): TickMemory;
export function settleTick(memory: TickMemory, beat: number): TickMemory; // direction and from → null, only if memory.beat === beat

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
  beat: number;
}
export function startArrivals(input: ArrivalInput): ArrivalMemory; // fresh empty, beat 0
export function advanceArrivals(memory: ArrivalMemory, input: ArrivalInput): ArrivalMemory; // beat + 1 each time fresh becomes non-empty
export function settleArrivals(memory: ArrivalMemory, beat: number): ArrivalMemory; // fresh → empty, only if memory.beat === beat

// glide.ts
export interface Point {
  x: number;
  y: number;
}
export interface GlideInput {
  armed: boolean;
  wasArmed: boolean; // armed at the paint before
  before: ReadonlyMap<string, Point>; // layout places after the paint before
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
  beat: number;
}
export function advanceLinger<T>(
  memory: LingerMemory<T> | null,
  input: { items: readonly T[]; idOf: (item: T) => string; armed: boolean },
): LingerMemory<T>; // beat + 1 each time somebody starts to leave
export function dropLeaving<T>(memory: LingerMemory<T>, beat: number): LingerMemory<T>; // removes every leaving item, only if memory.beat === beat

// hooks.ts — 'use client'
export function useTick(input: TickInput): TickMemory;
export function useArrivals(input: ArrivalInput, lengthMs?: number): ReadonlySet<string>; // lengthMs defaults to ENTER_MS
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

- [ ] **Step 1: Write the failing tests of `tick`.** `advanceTick` gives: no direction when
      `input.armed` is false; no direction on the call where `armed` goes false → true (the first
      landed read is drawn still); `'up'`, `beat + 1`, `from: 3` on 3 → 4 armed; `'down'` on 4 → 3;
      one beat on 3 → 7; no direction, same beat, when `identity` changes with the value (call N);
      no direction when either value is `null`; the same object when nothing changed.
      `settleTick(memory, memory.beat)` clears `direction` and `from`; with an older beat it
      returns the same object.
- [ ] **Step 2: Write the failing tests of `arrivals`.** `fresh` is empty: at start; while not
      armed; on the call where `armed` turns true; when `identity` changes. `fresh` is `{c}` when
      `[a,b]` becomes `[c,a,b]` armed. Four ids arrive in one call → `fresh` empty (call Q); three
      → all three. An id listed twice counts once and does not throw. An id that left and came back
      is fresh again. Same ids in another order → the same object. `settleArrivals` with the
      current beat empties `fresh`; with an older beat, the same object.
- [ ] **Step 3: Write the failing tests of `glide`.** No moves when `armed` is false. No moves when
      `wasArmed` is false (the paint where armed turns true: an old table replaced by the first
      read is drawn still, call O). Armed twice: a child at the same place → absent; from y 0 to
      y 40 → `{x: 0, y: -40}`; a child still gliding (`inFlight` `{x:0,y:-10}` at layout y 40) that
      now sits at y 80 → `{x:0, y:-50}`, from where it is on screen (the race of moment 2). Empty
      `before` → none. Different id sets with `'still'` → none; with `'survivors'` → moves for the
      ids in both, none for the new ones. A move under half a pixel is absent.
- [ ] **Step 4: Write the failing tests of `linger`.** Not armed: `shown` is the items, nobody
      leaving. On the call where `armed` turns true with an item gone: nobody leaving (call O).
      Armed twice, `[a,b]` → `[a]`: `shown` is `a`, then `b` leaving, in its old place, `beat + 1`.
      `dropLeaving` with that beat removes `b`; with an older beat, the same object. `b` comes back
      while leaving: present, not leaving, listed once (the race of moment 4). More than three
      leave in one call: none lingers (call Q). The same id twice in `items`: no throw, shown once.
      Same items again → the same object.
- [ ] **Step 5: Run** `pnpm --filter @myclash/ui test -- src/motion`. Expected: FAIL, modules not
      found.
- [ ] **Step 6: Write `lengths.ts` and the four pure modules.** No React, no DOM, no clock.
- [ ] **Step 7: Write `hooks.ts`.** `useTick`, `useArrivals`, `useLinger`: `useState` plus a
      compare in render that calls the `advance…` function and sets state when it returns another
      object. Each has one effect keyed by `beat`: a timer of the length (`TICK_MS`, `lengthMs`,
      `LEAVE_MS`) whose callback calls `settleTick` / `settleArrivals` / `dropLeaving` with that
      beat; the effect's cleanup clears the timer (Review Focus 4 and 5). `useGlide`: a layout
      effect that reads each `[data-glide-id]` child's `offsetLeft`/`offsetTop`, reads the running
      offset of a child from `getComputedStyle(child).transform` before it cancels the child's
      animation, calls `glideMoves`, and plays each move with
      `child.animate([{ transform: translate(x, y) }, { transform: 'none' }], { duration: GLIDE_MS, easing: 'ease-out' })`.
      It keeps the places and `armed` of the paint before in a ref. It plays nothing when
      `document.hidden`, when `matchMedia('(prefers-reduced-motion: reduce)').matches`, or when
      `child.animate` is not a function; it still records the places, so the next change starts
      from the truth (Review Focus 2 and 5).
- [ ] **Step 8: Export** the hooks and the lengths from `packages/ui/src/index.ts`. Run
      `pnpm --filter @myclash/ui build`.
- [ ] **Step 9: The "Motion" section of `/admin/design-system`**, in `motion-demo.tsx`. In this
      task: one specimen for each of the five entrance classes, each with a Play button that
      re-mounts the specimen (a `key` that counts) and one line that says its job and its length;
      and one specimen of the glide (three rows and a "Shuffle" button, `useGlide`). Each later
      task adds the specimen of its moment here. Strings in `en` and `fr`.
- [ ] **Step 10: Run** `pnpm --filter @myclash/ui test`, the i18n package's tests directly,
      the organisers' app typecheck, `pnpm quality:css-vars`, `gates-select.sh`. Commit:
      `feat(ui): the four motion tools, and their page in the design system`.

---

### Task 3: Moment 1 — the score ticks, a new Exchange enters

**Files:**

- Create: `packages/ui/src/motion/ScoreNumeral.tsx`, `ScoreNumeral.render.test.tsx`,
  `tests/a11y/motion-score.spec.ts`
- Modify: `packages/ui/src/motion.css` (the tick and the entrance), `packages/ui/src/index.ts`,
  `packages/ui/src/components/MatchTimeline.tsx`, `TVScoreboard.tsx:619` and `:1000`,
  `apps/web-public/app/e/[eventSlug]/match/[matchId]/match-live-view.tsx:119-144`,
  `…/match/[matchId]/match-event-feed.tsx`, `…/match/[matchId]/use-match-live-channel.ts`,
  `…/home/_components/LiveMatchCard.tsx` and its two callers (`LiveNowSection.tsx`,
  `live/page.tsx:168`), `…/live/page.tsx:49-62` and `:93`, `…/display/NowLiveSection.tsx:124-126`,
  the other callers of `MatchTimeline` (`apps/web-staff/src/components/ScoringCenterControls.tsx`,
  `MatchResultOverlay.tsx`, `apps/web-admin/app/org/[slug]/events/[eventId]/live/BoardRowTimeline.tsx`)
  and the tests that render it (`MatchTimeline.render.test.tsx:67`, `team-chip.render.test.tsx:82`,
  `live-match-card.duels.test.tsx:34`, `match-live-view.duels.test.tsx`), `motion-demo.tsx`

**Interfaces:**

- Consumes: `useTick`, `useArrivals` (Task 2).
- Produces, in `motion.css`: `motion-tick-up`, `motion-tick-down` (the new glyph comes from 0.35em
  below or above, opacity 0 → 1, `TICK_MS`), `motion-enter` (opacity 0 → 1 and a 6px rise,
  `ENTER_MS`), and `.motion-numeral { display: inline-block; position: relative; overflow: clip; }`.
  The outgoing number is drawn by CSS, never as text: inside the media query,
  `.motion-tick-up[data-from]::after, .motion-tick-down[data-from]::after { content: attr(data-from); position: absolute; inset: 0; animation: … forwards }`
  with the keyframes `motion-tick-out-up` and `motion-tick-out-down` (out the same way, opacity
  1 → 0). So `textContent` of a score is always the one number.
- Produces:
  `ScoreNumeral({ value, identity, armed, className, style }: { value: number; identity: string; armed: boolean; className?: string; style?: React.CSSProperties })`.
  It renders `<span class="motion-numeral {className}" style>` holding
  `<span key={beat} class="inline-block motion-tick-{direction}" data-from={from}>{value}</span>`;
  with no direction, the inner span has neither the class nor `data-from`.
- Produces: `MatchTimeline` props `identity: string` and `armed: boolean`, both required. A row
  whose id is in `useArrivals({ identity, ids, armed })` gets `motion-enter`, at scales `tv` and
  `page` only.
- Produces: `LiveMatchCard` prop `armed: boolean`, required.
- The identity of a score: `` `${boutId}:${board.pill?.current ?? ''}` `` (`LiveBoard.pill` is
  `DuelPillValue | null`, `packages/types/src/screen-board.ts`).
- Who is armed when:

| Surface                                                     | `armed`                                                                                                                                                                                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The bout's public page                                      | `landed` of `useMatchLiveChannel`: a new field, true once the channel is SUBSCRIBED or one poll has resolved (it polls at once on mount when it has no socket, `use-match-live-channel.ts:216-219`).                                   |
| The TV scoreboard                                           | always: it mounts its numerals and its list only once `match` is not null, and `useLiveMatch` sets the bout and its Exchanges in one batch. The identity is the id of the bout that was **read** (`match.id`), not the `matchId` prop. |
| The Event's home, `/live`, the Event's screen               | `landed` of `useLiveBoard` (`live/page.tsx:93` and `display/NowLiveSection.tsx` read it too).                                                                                                                                          |
| The organisers' live board (`BoardRowTimeline.tsx`, `page`) | once its bout's rows are loaded; the identity is the bout's id (decision C: shared parts move there).                                                                                                                                  |
| The pad (`ScoringCenterControls`, `MatchResultOverlay`)     | `armed={false}` (call E).                                                                                                                                                                                                              |

- [ ] **Step 1: Write the failing render tests.** `ScoreNumeral` at first render: the markup's text
      is the value, with no `motion-tick-` class and no `data-from`. `MatchTimeline` at `page` with
      `armed`: no row has `motion-enter` at first render. `MatchTimeline` at `compact` with
      `armed={true}` and a hook mocked to return every id as fresh: the markup holds no
      `motion-enter` (call E; without the mock the test could not go red). A source test in
      `apps/web-staff` (the pattern of `pad-quiet-states.test.ts`): the two pad callers pass
      `armed={false}`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Write the CSS, `ScoreNumeral`, the export, and the two props of `MatchTimeline`.**
      Create `packages/ui/src/motion/lengths.test.ts`: it reads `motion.css` and holds the length
      of `.motion-tick-up`, `.motion-tick-down` and `.motion-enter` equal to `TICK_MS` and
      `ENTER_MS`. Tasks 5 and 6 add their classes to it (`motion-slide-in` ↔ `GLIDE_MS`,
      `motion-stamp` ↔ `STAMP_MS`, `motion-leave` ↔ `LEAVE_MS`): one number, two files, one test
      that holds them equal.
- [ ] **Step 4: Replace the five score renderers** (the table of the spec's moment 1). Each keeps
      its own classes and colour through `className` and `style`. `TVScoreboard.tsx:619`: the `<p>`
      keeps `text-stage-score` and holds a `ScoreNumeral`. `live/page.tsx`: `TileScore` renders two
      `ScoreNumeral` around its dash. Add `landed` to `useMatchLiveChannel`'s return.
- [ ] **Step 5: Pass `identity` and `armed` at every `MatchTimeline` and `LiveMatchCard` call
      site**, by the table above.
- [ ] **Step 6: Run** the ui build and tests, the three apps' tests and typecheck,
      `pnpm quality:complexity`, `pnpm quality:css-vars`. Expected: PASS.
- [ ] **Step 7: Browser tests**, `tests/a11y/motion-score.spec.ts`. Each "assert" is one read (see "The two browser suites").
      (a) The bout's page with a bout in play at 3–2: let the first poll land with the same body;
      answer the next poll with 4–2 and one more Exchange → the red numeral's inner span has
      `animation-name` `motion-tick-up`, its `textContent` is `4`, and the new row has
      `motion-enter`. (b) Answer with 3–2 and the row gone → `motion-tick-down`, and the row is not
      in the DOM. (c) The server draws 3–2 and the first poll answers 5–2: no element of the page
      has a `motion-` animation name (call O). (d) `reducedMotion: 'reduce'` from the start, then
      switched on mid-page with `emulateMedia`: after a score, `animation-name` is `none` and the
      new value is in the DOM (Review Focus 2). (e) The piste's TV (`tv-stub.ts`): the piste takes
      its next bout, 5–3 → 0–0: no tick, no row enters (call N). (f) The TV after a gap: the list
      goes from 2 rows to 8 in one read: no row has `motion-enter` (call Q).
- [ ] **Step 8: Prove (a) and (c) can go red.** Remove the `armed` argument's use in `advanceTick`
      (a scripted edit that aborts if its text did not match), rebuild ui, run (c): it fails.
      `git restore`. Remove the `motion-tick-up` keyframe: (a) fails. `git restore`.
- [ ] **Step 9: The pad is unchanged.** Run every `tests/a11y/pad-*.spec.ts` in the local suite,
      and on the isolated stack `tests/e2e/06-offline-sync.spec.ts`,
      `08-offline-custom-ruleset.spec.ts`, `40-offline-bout.spec.ts`. Passed, not skipped.
- [ ] **Step 10:** the tick's and the entrance's specimens in `motion-demo.tsx`; `gates-select.sh`.
      Commit: `feat(public): a score ticks and a new Exchange enters, on the page and on the TV`.

---

### Task 4: Moment 2 — the standings glide

**Files:**

- Create: `tests/a11y/motion-standings.spec.ts`, `tests/a11y/motion-recorder.ts`
- Modify: `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/StandingsTable.tsx:96-300`,
  `…/StandingsView.tsx:128-160` and `:270-430` (`OverallTable` gains a required prop
  `armed: boolean`), the server stub if the Tournament's page needs a read it does not answer yet
  (`scripts/e2e-server-api-stub.mjs`)

**Interfaces:**

- Consumes: `useGlide(container, order, { armed, onSetChange: 'still' })`.
- Each entrant's `<tr>` gets `data-glide-id={row.entrantId}`; the second `<tr>` of an entrant (the
  open derivation line of the overall table) gets the same id with `:detail` after it and is listed
  right after its row in `order`. A cut-line row gets no id.
- Armed: `StandingsTable` adds `const [landed, setLanded] = useState(false)`, set to `true` beside
  `setStandings` in the mount read (`:165-171`) and in `refresh`. `StandingsView`: the same, beside
  `setOverall`, passed to `OverallTable` as `armed`. A read that fails does not arm. `landed` turns
  true in the same batch as the first rows: `glideMoves` draws that paint still (`wasArmed`).

- [ ] **Step 1: Write the failing browser tests.** (a) A Pool of four; the first read lands with
      the server's order; the next read swaps two fighters → in one read, the new
      order is in the DOM and the recorder holds one glide for each of the two rows that moved,
      none for the two others, and no call for the cut-line row. (b) The server draws one order and the **first** read
      answers another: the recorder holds no glide (call O; this is the case that goes red if the
      glide plays when `armed` turns true). (c) A read with one fighter fewer: the recorder holds no
      glide. (d) The overall table: the same as (a).
- [ ] **Step 2: Run** them. Expected: (a) and (d) FAIL, no animation.
- [ ] **Step 3: Wire `useGlide`** on the two `<tbody>` (a ref on each), with the ids above.
- [ ] **Step 4: Run** them. Expected: PASS. If Chromium does not move a `<tr>`, stop and report:
      the spec says a silent no-op in Chromium is the failure. Then prove (b) can go red: make
      `glideMoves` ignore `wasArmed`, rebuild, run (b), see it fail, `git restore`.
- [ ] **Step 5: Look at it.** Both tables are `border-collapse` (`StandingsTable.tsx:219`). Record
      a glide and look at the hairline under a moving row. If the line stays behind while the row
      moves, move the row's bottom border from the `<tr>` to its cells (an inset `box-shadow` in
      the `border` token) in both tables, and say so in the commit.
- [ ] **Step 6: By hand, once:** Firefox, and WebKit through Playwright (installed on this machine
      by the track before), on the same page; write in the doc comment of `useGlide` which engines
      move a `<tr>`.
- [ ] **Step 7:** the specimen exists since Task 2; `pnpm quality:complexity`, `gates-select.sh`.
      Commit: `feat(public): a fighter's row glides to its new rank`.

---

### Task 5: Moment 3 — the bracket

**Files:**

- Create: `packages/ui/src/components/bracket/advance-keys.ts`, `advance-keys.test.ts`,
  `tests/a11y/motion-bracket.spec.ts`
- Modify: `packages/ui/src/motion.css` (the slide and the stamp),
  `packages/ui/src/components/BracketView.tsx`, `bracket/MatchCard.tsx:324-420`, their render
  tests (`bracket/match-card-render.test.tsx`, `bracket/match-card.duels.test.tsx:50`),
  `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/BracketLive.tsx`, the organisers' bracket
  page, `apps/web-staff/app/lices/[liceId]/_components/BracketDisclosure.tsx`, `motion-demo.tsx`,
  the spec (moment 3's "fill fades in" becomes the stamp below)

**Interfaces:**

- Produces, in `motion.css`: `motion-slide-in` (from 12px left, opacity 0 → 1, `GLIDE_MS`) and
  `motion-stamp` (`transform: scale(1.25)` → `scale(1)`, `STAMP_MS`). The winner's score chip is
  stamped; its colours do not animate, so the score is readable at every frame. (The spec said
  "the fill fades in": the winner's ink is made for the solid fill and would be unreadable on a
  fill at zero.)
- Produces, in `advance-keys.ts`:
  `advanceKeys(slots: readonly { id: string; redSideId: string | null; blueSideId: string | null; redName: string | null; blueName: string | null; winner: 'red' | 'blue' | null }[]): string[]`.
  For each slot and each side: `` `${slot.id}:${side}:${sideId}` `` when the side has a name, and
  `` `${slot.id}:win:${side}` `` when that side is the winner. (The real field names are those of
  `BracketSlotData`, `bracket/types.ts`: map them, do not rename them.)
- `BracketView` makes **one** call for the whole board:
  `useArrivals({ identity: 'bracket', ids: advanceKeys(slots), armed }, GLIDE_MS)`, and hands each
  `MatchCard` four booleans: `slideRed`, `slideBlue`, `stampRed`, `stampBlue`. One count for the
  board, so a board that catches up after a gap moves nothing (call Q, Review Focus 1).
- Produces: `BracketViewProps.armed: boolean`, required. `MatchCard` takes the four booleans,
  optional, default false, and holds no hook.
- Armed: `BracketLive` — `read !== null` (the paint where `read` first lands is drawn still by
  `useArrivals`). The organisers' bracket page: once its first load has landed.
  `BracketDisclosure` (staff): `armed={false}`.

- [ ] **Step 1: Write the failing tests.** `advanceKeys`: an empty side gives no key; a named side
      gives its key; a winner gives its `win` key; a replacement (another `sideId` on the same
      side) gives another key. Render: a `MatchCard` with the four booleans false has neither
      `motion-slide-in` nor `motion-stamp`; with `slideRed` true the red name's span has
      `motion-slide-in` and the blue one does not.
- [ ] **Step 2: Write the failing browser tests**, `motion-bracket.spec.ts`: a bracket of four on
      the Tournament's public page. (a) After the first read, the next read ends a semi-final → in one read: the final's side that got its name has `animation-name`
      `motion-slide-in`, the semi-final's winner chip `motion-stamp`, and the chip's text is its
      score. (b) Go to the standings tab and back after 500 ms: no element of the bracket has a
      running animation (Review Focus 5). (c) Fold and unfold the board: none. (d) The server draws
      an empty bracket and the first read fills four sides: none (call O). (e) One read fills five
      sides: none (call Q).
- [ ] **Step 3: Run** both. Expected: FAIL.
- [ ] **Step 4: Implement.** Add the two keyframes; `advance-keys.ts`; the one `useArrivals` call
      in `BracketView`; the four booleans in `MatchCard` → `FighterRow`. `MatchCard.tsx` and
      `BracketView.tsx` are baselined: they take the call and the props only, which is why the keys
      live in their own file.
- [ ] **Step 5: Run** the ui build and tests, the three apps' typecheck, the browser tests,
      `pnpm quality:complexity`, `pnpm quality:css-vars`. Expected: PASS. Prove (b) can go red:
      make `useArrivals` skip its settle timer, rebuild, run (b), see it fail, `git restore`.
- [ ] **Step 6:** the two specimens in `motion-demo.tsx`; the spec's sentence; `gates-select.sh`.
      Commit: `feat(bracket): a winner's name slides into the next bout's card`.

---

### Task 6: Moment 4 — live cards come and go

**Files:**

- Create: `tests/a11y/motion-live-cards.spec.ts`
- Modify: `packages/ui/src/motion.css` (`motion-leave`: opacity 1 → 0, `LEAVE_MS`, `forwards`),
  `apps/web-public/app/e/[eventSlug]/home/_components/LiveNowSection.tsx:44-140`,
  `…/display/NowLiveSection.tsx:29-76`, `motion-demo.tsx`

**Interfaces:**

- Consumes: `useLinger(items, idOf, armed)`, `useArrivals`, `useGlide(…, { onSetChange: 'survivors' })`.
- The Event's home: two lists (bouts in play, next bouts), each keyed by the bout's id. The Event's
  screen: one list keyed by the piste's id (a piste that takes its next bout keeps its card, call N).
- Each card's wrapper gets `data-glide-id`; `motion-enter` when its id is fresh; when `leaving`:
  `motion-leave`, `inert`, `aria-hidden="true"`.
- **Every "is the list empty" test reads the lingered list, not the source list.**
  `LiveNowSection.tsx:66-72` returns `null` when there is nothing in play and nothing next, and
  `NowLiveSection.tsx:58-64` swaps the list for the "nothing running" message: with the source
  list, the last card would vanish with its whole section and never fade.
- Armed: `landed` of `useLiveBoard`.

- [ ] **Step 1: Write the failing browser tests.** Event's home, after the first read, one bout in
      play. (a) The next read has a second bout in play → its card has `animation-name`
      `motion-enter`. (b) The next read has only the second → the first card has `motion-leave`,
      the attribute `inert` and `aria-hidden="true"`; after `LEAVE_MS` plus a frame it is not in
      the DOM; the card that stays has one running animation (the glide). (c) **The last card**:
      one bout in play, the next read has none → the card has `motion-leave` while the "Live now"
      heading is still there, then both are gone. (d) The server draws one bout and the first read
      answers another: no card animates (call O). (e) Event's screen: a read where the piste's
      bout is another bout → the piste's card has neither `motion-leave` nor `motion-enter`; a read
      with no bout in play → the card has `motion-leave`, then the "nothing running" message shows.
      (f) Click a card's link while another card leaves, then come back: `collectPageIssues`
      reports nothing (Review Focus 4).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in the two files. The kept-copy rule of `LiveNowSection` (`old`) is
      unchanged: in a copy the list is empty until `landed`, and the first landed read is still.
- [ ] **Step 4: Run** the browser tests, `tests/a11y/live-board.spec.ts`,
      `live-blocks-freshness.spec.ts`, `event-home.spec.ts`, `pnpm quality:complexity`,
      `pnpm quality:css-vars`. Expected: PASS. Prove (c) can go red: read the source list in the
      section's empty test, run (c), see it fail, `git restore`.
- [ ] **Step 5:** the specimen; `gates-select.sh`. Commit:
      `feat(public): a live card fades in and out, and the others close the gap`.

---

### Task 7: Moment 5 — a card opens into its page

**This task starts with a proof. If the proof fails, restore the task's files, skip to Task 8, and
tell the operator which question failed and what was seen.**

**Files:**

- Create: `apps/web-public/src/components/OpensInto.tsx`,
  `apps/web-public/app/e/[eventSlug]/match/[matchId]/loading.tsx`,
  `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/loading.tsx`,
  `tests/a11y/motion-opens.spec.ts`
- Modify: `packages/ui/src/motion.css` (the view-transition rules),
  `…/home/_components/LiveMatchCard.tsx`, `…/home/_components/TournamentCard.tsx`,
  `…/match/[matchId]/match-live-view.tsx` (the top block), `…/t/[tournamentSlug]/page.tsx` (the
  title block), the fighter directory's row and `apps/web-public/app/fighters/[slug]/page.tsx` (the
  head), `scripts/lib/motion-rules.mjs` if its rules read the new CSS as a break, `motion-demo.tsx`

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

Read `node_modules/next/dist/docs/app/guides/view-transitions.md` before the first line of code. It
is the authority where this plan and the guide disagree. Two of its sentences decide this task:
"If the destination suspends into a fallback first, no pair forms" (which is why the two
`loading.tsx` hold the destination's box under the pair's name), and its list of what starts a
transition (a navigation, a Suspense reveal, an update inside a Transition).

- [ ] **Step 1: The proof (throwaway, not committed).** On the isolated stack: wrap one live card
      and the bout page's top block; add the bout page's `loading.tsx` with a box of the top
      block's size under the same name (a client part reads the bout's id with `useParams()`).
      Answer five questions, each with a screen recording kept in the scratchpad:
      (a) does the card grow into the box, with nothing else on the two pages moving;
      (b) **at the reveal**, when the page's own top block replaces the box of `loading.tsx` under
      the same name, does anything move — after a tap, and on a page opened by its address? It must
      not;
      (c) do the public worker's unit tests (`pnpm --filter @myclash/web-public test`, the
      `public-worker.*` files) and `tests/e2e/75-public-no-network.spec.ts` and
      `76-sign-out-no-network.spec.ts` still pass, not skipped, with a `loading.tsx` this close to
      the page;
      (d) with the network cut after the tap, does the reader end on a readable page within the
      worker's five seconds;
      (e) `BracketLive` already updates inside a Transition (`startTransition(() => setRead(…))`):
      does a live bracket update on the Tournament's page leave the title block still?
- [ ] **Step 2: Decide.** Five good answers: go on. One bad: restore the files, write the finding
      for the spec's closing notes (Task 8), stop this task.
- [ ] **Step 3: Write the failing browser tests**, `motion-opens.spec.ts` (the local suite; it
      blocks service workers, so the no-network questions stay with the proof and with Task 8's
      run of specs 75 and 76). Compile the destination page first (`page.request.get`, as
      `head-to-head.spec.ts` does). (a) Tap a live card → in one read,
      the recorder holds one view transition with the pseudo-element
      `::view-transition-group(open-bout-<id>)`. (b) The Back button → none. (c) The bout's page
      opened by its address → none, also after its content has replaced the loading piece.
      (d) `reducedMotion: 'reduce'` → the computed `animation-duration` of that group is `0s`. (e) A click on a link of the
      destination during the 320 ms is not lost. (f) The assertion of (a) for a Tournament card and
      for a fighter's row.
- [ ] **Step 4: Implement** the three pairs with `OpensInto`, the two `loading.tsx` (each draws the
      top block's box and, under it, the spinner the page shows today, with the same `aria-busy`
      and the same i18n key), and the CSS.
- [ ] **Step 5: Run** the browser tests, `pnpm quality:css-vars`, the public app's unit tests,
      `pnpm perf:bundle:build && pnpm perf:bundle`. Expected: PASS.
- [ ] **Step 6:** the specimen (a card and a "page" in the demo, with a Play button inside a
      Transition); `gates-select.sh`. Commit: `feat(public): a card opens into its page`.

---

### Task 8: Closing

**Files:**

- Modify: `docs/ARCHITECTURE.md` (a "Motion" subsection in the UI package's section: the file, the
  four tools, who is armed when, the gate), `docs/design/web-public.md`,
  `docs/design/display-kiosk.md`, `docs/design/web-admin.md` (one line each on what moves there),
  `myclash.md` (one line under "For spectators / accompanists")
- Move: the spec to `docs/superpowers/archive/specs/`, with closing notes (what was built, what
  differs from the text, the fate of Task 7)
- Delete: this plan

- [ ] **Step 1: The walk.** On the isolated stack with a seeded Event, record a short screen
      capture of each moment (and of the staff app's window that does not move), in Chromium at
      phone width and at 1920 × 1080 for the TV. Look at the big score for a clipped glyph, and at
      the standings' hairlines. Check Firefox and WebKit by hand for the glide. Keep the captures
      in the scratchpad and give the operator their full paths.
- [ ] **Step 2: The full chain** of the `myclash-gates` skill, once. Then `pnpm test:e2e` (the
      whole local suite), `pnpm perf:bundle`, and on the isolated stack the three offline specs of
      hard rule 3 (06, 08, 40) and specs 75 and 76: passed, not skipped. All green, or fixed, or
      reported.
- [ ] **Step 3: The documents, the move and the delete.** Commit:
      `docs(motion): what the code does now; the design is filed`.
- [ ] **Step 4: Review** of the whole branch by `code-architecture-reviewer` (CLAUDE.md's routing),
      findings fixed or reported.
- [ ] **Step 5: Ask the operator** for the merge to `main`, with the captures. `down.sh --all` on
      the isolated stack after his answer.
