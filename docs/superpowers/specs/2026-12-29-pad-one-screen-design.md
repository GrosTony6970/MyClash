# The scoring pad on one screen (design, 2026-12-29)

## Context

The operator asked for a new design of the scoring pad. The rules of the pad are good, but its space is badly used (guide pictures, 1180 × 820):

- the top takes about 190 of 820 px, and shows both names a second time;
- a hit button is 56 px high, smaller than Pause (64 px);
- the penalties start at 720 px, under the fold;
- "End match" is 12 px under "Pause";
- "Undo last entry" does not say what it removes;
- three columns need about 840 px, but they start at 768 px (`md:`).

**Chosen:** design "One screen". **Devices:** a sideways tablet, a laptop, and a PC screen of 1920 × 1080 and above.

```
+----------------------------------------------------------------+
|  <-  LSW-P1-M02 . Longsword . Pool 1 . Piste 1  [Call]  [More] |
+--------------------+----------------------+--------------------+
|  Nathan Ostrevaux  |        PAUSED        |  Manon Escarvelle  |
|         2          |        01:28         |         1          |
|  Y0 R0 B0  Prot 0  |  [     RESUME     ]  |  Y0 R0 B0  Prot 0  |
+--------------------+----------------------+--------------------+
|  [ +2 ]    [ +1 ]  |  [     DOUBLE     ]  |  [ +2 ]    [ +1 ]  |
|  [2-1 ]    [1-1 ]  |  [  NO EXCHANGE   ]  |  [2-1 ]    [1-1 ]  |
|  [   PENALTY    ]  |     Doubles 0/4      |  [   PENALTY    ]  |
+--------------------+----------------------+--------------------+
|  Last: Manon Escarvelle, clean hit +1   [ UNDO ]   [End match] |
+----------------------------------------------------------------+
```

## What does not change

- Hits only at a halt, cards also while the clock runs, the question before a red or black card.
- Offline queue, undo and score logic: no API, schema or ruleset change. Only step 5 changes what a press does.
- Side colours from the Tournament, the theme modes, the keys Space, D and U. Keys for hits were offered and not chosen.
- Every `data-testid`, `data-side` and `data-pad-key` in use.

## Changes from the mockup, found in the code

1. **"End match" stays live while the clock runs.** I first said it would be hidden. Today one tap ends a bout at time-up; hiding it would cost a second tap. Its new place, far from the clock, already removes the danger.
2. **The penalty list opens inside the Fighter's own column**, not in a window. A window blocks the Space key, so a laptop could not pause the clock while the list is open.
3. **The clock button keeps the word "Pause"**, not "Stop".

## Branch

All the work is on the branch `feat/pad-one-screen`, in its own worktree. The shared folder stays on `main`, because other sessions commit there (ruling 956).

- `git fetch`, then `git worktree add .claude/worktrees/pad-one-screen -b feat/pad-one-screen origin/main`, then `git branch --unset-upstream`, so that a plain push cannot reach `main`.
- Install and build the shared packages inside the worktree before the first test.
- Push only to `origin feat/pad-one-screen`. CI runs on `main` and on pull requests only, so the local gates are the check on this branch.
- **Nothing goes to `main` without the operator's yes**, given after seeing the pictures. Then: merge the newest `main` into the branch, run the full chain again, and merge.

## Steps (one commit each, on the branch)

**0. Spec.** Write this design to `docs/superpowers/specs/2026-12-29-pad-one-screen-design.md`.

**1. Header on one row** — `MatchHeader.tsx`

- Back, bout code, context line, round and venues chips, Call, theme, External display, Match actions. It may wrap on a narrow screen.
- The names leave the header. Their `TeamChip` moves beside the name in `ScoringColumn`, or a team loses its colour on the pad.
- The gear line stays always visible, as a second line when there is gear data.
- The previous and next tiles move, unchanged, into a shared `Modal` opened by one button (new `NeighbourBouts.tsx`).

**2. Bottom bar** — new `PadBottomBar.tsx`, out of `ScoringCenterControls.tsx`

- Left: "Last: …", the newest row of the `events` list the pad already builds. A tap opens the full `MatchTimeline` in a `Modal`. `HistoryNotLoaded` shows here when the history was not read.
- Middle: Undo (same `useUndoLast`, same U key), with its error and notice.
- Right: Reset, the extra time / sudden death button, End match. Same conditions and handlers as today.
- **Race:** another tablet can add an entry after this list was read, so "Last" can be old. The server still decides what is undone. After an undo the bar names what was really taken, from `undo.took`.
- `position: sticky` at the bottom, so it stays visible when a team bout needs a scroll.
- Locked bout: only "Last" and the history show.

**3. Penalties in the column** — new `PenaltyPanel.tsx`, out of `ScoringColumn.tsx`

- "Penalty" replaces that side's hits with the search and the list. Pinned quick penalties stay beside the hits.
- "Back to hits" stands where "Penalty" was. A written card closes the panel; a failed write or a "no" to the question keeps it open, with the search kept. Escape closes it.
- **Double tap:** a second tap could land on a penalty row, or on a hit after the panel closes. Both use the existing `useStepGuard` (500 ms).
- The penalty error line stays in the column, outside the panel: quick penalties and protests use it too.

**4. Sizes** — `MatchView.tsx`, `ScoringColumn.tsx`, `ScoringCenterControls.tsx`, `app/matches/[matchId]/page.tsx`

- The page fills the screen height. The hit area takes the free space: buttons grow from 56 px (minimum) to 160 px (maximum). Double and No exchange grow the same way.
- A ruleset with many buttons, or a team bout, falls back to a page scroll.
- Three columns start at 860 px. Below that: clock on top, red and blue side by side under it. CSS only.

Large screens. Today only the side columns grow, without limit, so 1920 px gives very wide buttons under a tablet-sized score and clock.

| Screen (CSS px)                                                           | What the pad does                                                                                                                                         |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 860 to 1599 wide, or under 850 high                                       | The tablet and laptop sizes above                                                                                                                         |
| From 1600 wide **and** 850 high (1920 × 1080, also with the browser bars) | Score, clock, names, button words and the centre column grow together; hit buttons up to 200 px high; the history shows in the centre column with no tap  |
| From 2400 wide **and** 1200 high (1440p, 4K)                              | One more size up, hit buttons up to 260 px; the pad stops at a maximum width and stays in the middle of the screen, so red and blue never drift far apart |

- The step needs width **and** height: a wide but low window keeps the small sizes and does not start to scroll.
- The two steps are two named variants in `apps/web-staff/src/styles/globals.css`, used by the three components. No size is computed in JavaScript.
- No word on the pad is smaller than 12 px (10 and 11 px today: hit captions, penalty rows).
- The header and the bottom bar keep the same maximum width as the columns.
- Windows display scaling is covered: a 4K screen at 150% is 2560 × 1440 for the browser, and at 200% it is 1920 × 1080.

**5. A double tap counts once** — `hooks/useScoringSubmit.ts`, `MatchView.tsx`

- Today a hit button is live again as soon as the hit is on the tablet, so two fast taps record two hits. A double tap on Start can read as Start, then Pause.
- A second press of the **same** hit or Double within 500 ms does nothing. Another button still works at once.
- The same for the clock button (Start, Pause, Resume) and for the Space and D keys, which go through the same functions. The time is `performance.now()`, with the existing `STEP_ARMS_MS`.
- Not for Undo: two undos in a row are normal, and it already waits for the first.

**6. The next Fighters on the result screen** — `MatchResultOverlay.tsx`

- Above the button: "Next: Inès Valtorbe vs Théo Pluvinard", with the side dots and team chips. The names come from `nextMatch`, which `MatchView` already holds. No next bout, or no network copy of it: no line.

**7. "End match" lights up at the cap** — `PadBottomBar.tsx`

- When a side reached the cap (`capWinnerSide`) and the bout is not ended, the button turns to solid `danger`. It never ends the bout by itself. This is mostly the no-network case: with the network the server ends the bout.
- Best-of: the same for "End round" and "End duel".

**8. Docs and guide**

- `docs/design/web-staff.md`; the guide pages `pad-reference`, `event-day`, `quick-start` and `scorekeeper-sheet`, in EN and FR.
- Update `tests/guide/_pad-states.ts` for the new penalty step. Taking the guide pictures again needs the operator's yes.
- Move the spec to `docs/superpowers/archive/specs/`.

New words go to `packages/i18n/src/messages/{en,fr}/scoring.ts`: last entry, show history, penalty, back to hits, other bouts.

## Verification

**New test** `tests/a11y/pad-one-screen.spec.ts`, on the existing pad stubs. Each check must go red without its change:

- 1180 × 820: no page scroll in a standard bout; hit buttons at least 96 px high.
- 1366 × 650 (laptop with browser bars): no page scroll; hit buttons at least 56 px high.
- 1920 × 1080 and 1920 × 950 (with browser bars): no page scroll; score and clock larger than on the tablet; the history visible with no tap.
- 2560 × 1440 and 3840 × 2160: no page scroll; the pad is centred and not wider than its maximum.
- 1920 × 700 (wide but low): the small sizes, and no page scroll.
- 820 × 1180: no sideways scroll; red and blue side by side.
- "Last" names the newest entry; after an undo it names what was taken.
- Space pauses the clock while a penalty list is open.
- A double tap on "Penalty" gives no card; a double tap on a penalty row records no hit.
- A double tap on +2 records one hit; +2 red then +1 blue at once records both; a double tap on Start leaves the clock running; the same with Space.
- The result screen names the next two Fighters, and shows no line when there is no next bout.
- With no network, "End match" lights up when a hit reaches the cap, and goes back after an undo.

Existing tests that press Start then Pause at once will meet the new 500 ms guard: they wait for it in the shared helpers. The guard is not made shorter for them.

**Existing tests that must open the panel first:** `pad-penalty-stub`, `pad-penalty-search`, `pad-quick-penalty`, `pad-list-card-asks-first`, `pad-bout-rules`, `pad-letter-keys`, `pad-offline-drill`; e2e `06`, `16`, `58`. Source-reading tests to move with the code: `penalty-search.screens`, `card-not-saved.screens`, `theme`, `pad-unread`.

**Offline tests that must pass (hard rule 3):** e2e `06`, `08`, `40`, and `pad-offline-drill`. Independent suites run side by side.

**Between commits:** `gates-select.sh`. **Before the branch is pushed:** the full `myclash-gates` chain once, with the complexity baseline re-pointed.

**Stop before the merge to `main`:** I send the operator real pictures of the pad (tablet, laptop, 1920 × 1080 and 2560 × 1440; running, paused, penalty list open, team bout) and merge only after a yes.
