# web-staff — surface delta

> Delta against [`/DESIGN.md`](../../DESIGN.md). Only what this surface changes. The language, tokens and rules come from the root file — read it first.

`staff.myclash.fr` · port 3002 · Next.js App Router · offline-first PWA

## The reference, shifted

Not the booklet — **the scoresheet clipped to the board at the piste**, held by someone who is also watching a fight. The root reference assumes a reader with ninety seconds. This one assumes a reader with **two**, between exchanges, who cannot look down for long.

Everything below follows from that.

## Device & density

Tablet-first, and locked down for it:

```ts
export const viewport: Viewport = {
  themeColor: '#b91c1c',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false, // kiosk lock — no pinch-zoom mid-bout
};
```

- **44px minimum touch targets**, written as the literal `min-h-[44px]`. `DESIGN.md` names the size `spacing.touch-min`, but no `--spacing-touch-min` variable exists to use. Gloved hands, sweat, adrenaline.
- **Offline-first** — Dexie/IndexedDB, a service worker, and an `/offline` route. A sports hall's wifi is a rumour.
- **`appleWebApp.statusBarStyle: 'black-translucent'`**, `mobile-web-app-capable`, `manifest.json`. This runs as an installed app on a tablet, not a browser tab.

Density is the **inverse** of admin: fewer things, larger. If admin is 200 rows, scoring is one match.

## Scopes

The theme is **one stored mode**, and two scopes derive from it (`apps/web-staff/src/theme/theme.ts`):

| Mode               | Pad scope — on `<body>` | Chrome scope |
| ------------------ | ----------------------- | ------------ |
| `hybrid` (default) | `dark`                  | `light`      |
| `dark`             | `dark`                  | `dark`       |
| `light`            | `light`                 | `light`      |

| Region                                                                                                                          | Scope it takes |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `<body>`, and so the scoring pad (`MatchView`, `ScoringColumn`, `ScoringCenterControls`), `/login` and `/offline`               | pad scope      |
| `/lices`, `/lices/[liceId]`, `/desk`, `/gear`, `/photos`, `MatchHeader`, `MatchCorrectionsDrawer`, `ScanOverlay`, wrong-account | chrome scope   |

```tsx
<body data-theme={padScopeFor(themeMode)} className="bg-background font-body text-foreground min-h-screen antialiased">
```

The mode is kept in the `mc_theme` cookie and read on the server, so the first paint is already right. `ThemeSwitcher` cycles it — on the piste list, the piste header and the match header — by writing the cookie and refreshing; the layout is the only writer of the `<body>` attribute. A region never writes `data-theme="light"` by hand: it reads `chromeScope` or `padScope` from `useScoringTheme()`.

In the default mode, dark is not a preference. It's a sports hall with overhead lighting and a tablet held at an angle — high contrast, low glare. Because the pad scope is on `<body>`, every semantic class in the app resolves to that set automatically; the chrome uses the _same_ classes as the other two apps.

**The default is a hybrid, not uniformly dark.** The operator's call: _light chrome, dark scoring area_, for visual unity with admin. The scoring pad is dark — that's the surface you read mid-exchange. The piste screens, the desks, the match header and the corrections drawer are **light** — you read those between bouts, and they're the ones that look like the admin app. `hybrid` reproduces what the app looked like when the split was hardcoded, so a tablet that has never touched the switcher sees no change.

Custom properties inherit, so a light region nested under the dark `<body>` needs a real selector to override with. That is what `[data-theme='light']` in `theme.css` is for, and it is the reason those surfaces exist at all in token form: before it, "light" was inexpressible and every one of them hardcoded `slate-*`. `theme-scope-parity.test.ts` asserts the light scope restores every token the dark scope sets — a token added to one and forgotten in the other leaks the wrong value into a nested region.

> **Resolved:** `/lices` and `/lices/[liceId]` are both chrome now — each sets `data-theme={chromeScope}` on every branch, including their loading and error states, so tapping between them no longer flashes.

Scoring never sets `data-accent`. The accent is red.

## What differs

- **The corners are the content.** They aren't accents here — they're the record of the bout, and the colour is the organiser's: resolve it with `sideColorsFor(config, 'dark')`, which reads the tournament's `sideColors` and clamps a black- or white-configured side so it stays visible on the dark stage. `corner-red` / `corner-blue` are only the fallback values. **Never hardcode a side colour on this surface** — that's the root rule, and this is where breaking it would corrupt a result.
- **`StatusBadge` with an explicit `surface`.** There is no `Badge` component — the barrel exports `StatusBadge` only, defaulting to `surface='light'`. On this app pass the scope you are in: `surface={padScope}` inside the scoring pad, `surface={chromeScope}` on the lice screens. The palette is picked in JS, so unlike a semantic class it cannot follow the `[data-theme]` cascade — it has to be told.
- **Routes:** `/login`, `/lices`, `/lices/[liceId]`, `/matches/[matchId]`, `/desk`, `/gear`,
  `/photos` (online only, not a service-worker shell), `/offline`.
- **The desks, the piste list and `/photos` open with `EventBanner`.** Event name, logo and the
  TEST / CLUB / DRAFT badge, plus who is signed in and the sign-out. It is placed by each page
  _inside_ its own container — the shells here pad nothing and every page owns its `<main>`, its
  `data-theme` scope and its `min-h-screen`, so chrome rendered above that would sit unpadded,
  out of scope, and one banner-height past a single viewport. It scrolls away with the content.
  `/matches/[matchId]` renders none: that screen is read mid-bout, and a sign-out button must not
  be reachable there. `/lices/[liceId]` renders none either; it has its own `LiceHeader`.
- **The two desks are tabbed lists, not searches.** `/desk` and `/gear` fetch the whole event
  roster once and filter it in the browser, so the count on every tab is the number of rows behind
  it. `SegmentedTabs` with the count in the label, exactly as the login picker does it.
- **Motion is functional, and there is very little of it.** A dot pulses in the clock's status badge while the clock runs (`ScoringCenterControls`, through the shared `StatusBadge`), beside the winner's name on the result overlay (`MatchResultOverlay`), and the mark of the sync bar pulses (`SyncBar`). The clock's dot pulses for everyone, also for a person who asked their device for less motion: it is the one written exception (ruling 1818). The two others stop for that person. Windows, side panels, toasts and the selection bar appear at once here, by one rule in `src/styles/globals.css` (ruling 1816); in the other apps they open with a short entrance. "Time is up" is a beep and a vibration (`useTimeUpCue`), not an animation: the scorekeeper is watching the fight. This file used to name two keyframes, `score-pop` and `shield-pulse`; they lived in the deleted `packages/design-tokens` and exist nowhere now.

## On the pad

- **One screen** (2026-12-29; spec `docs/superpowers/archive/specs/2026-12-29-pad-one-screen-design.md`). A normal bout needs no scroll on a sideways tablet, on a laptop under its browser's bars, and on a PC screen of 1920 x 1080 and above. The hit buttons (`HitButtons`), Double and No exchange share the height that is left, from 56px up to `--pad-hit-max`. A ruleset with many buttons, or a team bout on a low screen, scrolls under the bottom bar.
  - **Three named steps**, in `src/styles/globals.css`: `pad-low` (under 720px high: a smaller score), `pad-lg` (1600 x 850 and more) and `pad-xl` (2400 x 1200 and more). The two large ones need the width AND the height: a wide but low window keeps the small sizes. `--pad-width` is the widest the header, the columns and the bar grow, so that red and blue stay near each other. Never size the pad with a width alone.
  - **Under 860px** the centre goes on top and red stands beside blue under it. The three columns do not fit there.
  - **No word is under 12px.**
- **The header is one row** (`MatchHeader`) and names nobody: each side's name, with its team's colour chip, stands on its column, once. "Previous / next" (`NeighbourBouts`) opens the tiles of the bouts either side; a tapped tile shuts the window, because the next bout is drawn on the same screen. The gear line stays always in sight.
- **The bar at the foot** (`PadBottomBar`), sticky. The bout's last entry, which opens the whole history; "Undo last entry"; Reset, the step of a level bout and End. End is never near the clock's button. After an undo the bar names the entry really taken back, since another tablet's can be newer than this screen's list; at a round break it stays silent, as that screen says it. End turns solid `danger` when a side is at the cap and the bout is still open, and it never ends a bout by itself. The history also shows in the centre column at `pad-lg`.
- **The penalty list stands in the place of a side's hits** (`PenaltyPanel`), and takes their height exactly, so nothing moves when it opens. It is no window on purpose: a window stops the Space key, and a laptop must be able to pause the clock while the list is open. "Back to hits" stands where "Penalty" was.
- **A double tap counts once.** What has just come up under a finger ignores a tap for 500 ms (`useStepGuard`); the same press again is dropped for 500 ms (`useLastTap`): a hit, Double, a pinned penalty, the clock's button and the Space and D keys. Another button works at once. A press the tablet could not write frees its button.
- **Protests.** Each fighter's column has a protest button in its card-chip row (`ProtestButton`, with the `HandMark` glyph). One tap records a protest, with no question, offline like a hit, and it can be undone. The button shows the count, or `count/limit` when the Tournament sets a limit, and from the limit on it turns to the warning tone (`bg-warning/15 text-warning border-warning`). Past the limit (with a limit of 2, at the third protest and each one after it), the pad offers the penalty the Tournament configured (`ProtestControl`, `lib/protest-offer.ts`). The same button is on the round-break and result screens. It is drawn with tokens only: unlike a card, a protest has no colour of its own.
- **The sync bar.** `SyncBar`, on the pad and on the piste screen, is a thin line while all is sent, and a 44px bar with a button when the scorekeeper must act; it turns to `danger` when the server refused a press. `QuarantineInbox` is the dialog that lists what the tablet is holding back — hits, cards, whole bouts — and lets the scorekeeper retry or discard each. The sign-in screen says when the tablet still holds unsent entries (`UnsentHitsNotice`).
- **The offline drill.** `StartOfflineDrill`, on the piste list and deliberately not on the pad, puts the tablet off the network on purpose for a set time, and `OfflineDrillBanner` says so until it ends; the queue is sent then with no tap.
- **Stay awake.** The pad holds a wake lock (`useWakeLock`) for as long as a Match is open.
- **Team bouts.** Under each team's name, the on-piste line (`OnPisteLine`) says who fights: "On piste: Anna", a number when the seat has no named member, or "—" before the first line-up. "Who starts?" opens at the Start and at each "Start round N", and "Change fighter" (a button on the line, live only at a halt) opens the same picker (`WhoStartsDialog`) for one team. The picker is the shared `Modal`: one radio group per team, seats then Reserves, the pick drawn as the `strong` chip (`bg-strong text-strong-foreground`), the focus on the pick. Cancel comes first in the footer; Confirm stays off until each team has a pick. At a round break the picker opens over the break, and the break stays up until it is answered. The gear panel's chips (`GearSideChips`) mark the member on the piste with `ring-2 ring-strong` and a "▸" whose words are read to a screen reader. When the Tournament names a weapon per number (slice 7c, ruling 1334), each entry of the picker ends with the label of the number it goes on as (`WeaponMark`): a Reserve's is that of the number she takes ("goes on as number 1", then "Longsword"), never her leaving teammate's. It is the stored name, no word, `text-sm` in the secondary ink (the pick's ink on the pick), in a fixed column (`w-28 shrink-0 break-words`) in which a longer name wraps, whole on screen ("Sidesword & Buckler" takes two lines): no `title`, since a touch tablet cannot hover to read a cut name. On a side whose list holds a label, a number with none draws the column empty; a side with no label draws no column. The on-piste line and the gear panel show no label. All of it works with no network: the label rides the tablet's kept copy of the bout.
- **Blind line-up.** On a team Tournament with the switch on, the Start opens `BlindOrderDialog` in place of "Who starts?": red's Order, a hidden step, the other team's Order, then the reveal. It is the shared `Modal` (`size="lg"`), so the Space bar leaves the clock alone behind it. An entry step lists one team as an ordered list: each line is "Number 2", a member `<select>` (the number's holder or a Reserve, at 44px) and two 44px up and down buttons whose accessible names carry the name ("Move Anna up"); the button at an end stays focusable with `aria-disabled`, so a move to the top keeps the focus. No drag: touch and keyboard use the same buttons. The hidden step is one large sentence and "Next"; nothing of the first team's list is rendered, not even hidden. The reveal draws the two lists side by side, each name large (`text-2xl` bold) with its number in the secondary ink. With a weapon per number (slice 7c), each entry line shows that number's label beside "Number N" (`WeaponMark`, the picker's column), so the captain sees which weapon each number carries while he orders them; it decides nothing. A number with no label draws the column empty, so every line's select lines up. On the reveal the label sits under "Number N", at the right of the line; a name too long to share the line pushes "Number N" and its label under it, and a name is never cut. The footer holds Close first, then "Start without orders" (opened by a Start only) or "Enter again" (on the reveal, before the Start), then the step's own action last in the accent. Every button but Close ignores a tap for 500 ms after its step appears (on the page's clock, `performance.now()`), and a held key's repeats are ignored, so a second tap or Enter within that time does not act on the next step's button. Each step moves the focus to its first control. On a bout not started and not locked, "Enter the orders" (then "Orders") sits above the scoring columns and opens the same dialog with no Start. Tokens only; the corner colour is nowhere on it.
- **A series of duels.** "Who fights? Duel 2 of 3" ("Who fights the extra duel?") is the same picker (`WhoStartsDialog`), asked at every duel's Start: one radio group per team, the pre-chosen Fighter drawn as the `strong` chip. Each entry shows the label of the number it fights as, as in "Who starts?": a seat holder her own seat's, whatever the duel, so one duel may show two weapons (ruling 1334). A member who fought another duel stays in the list, in the secondary ink with "fought duel 1" and `cursor-not-allowed`; she is `aria-disabled`, a tap does nothing and the arrow keys pass over her, so the group's Tab stop is the pick or the first member who may fight. Under each team's list, "Duel lost: no Fighter" is a 48px toggle (`aria-pressed`, described by the team's name) that turns to the `strong` chip once it is the answer; "Nobody for either team: drawn duel" is one more toggle under both lists, shown in a regular duel, and in the extra duel only where the phase's chain allows a level end. "Wrong Fighter" is the halt's "Change fighter" button with other words, live only at a halt of a running duel; its picker is titled "Wrong Fighter · Lyon · duel 2" and opens with the line "Only a member who has not fought." in the secondary ink ("Any member may fight the extra duel." in the extra duel). "Duel lost" is a 44px neutral button under the team's on-piste line (named "Duel lost for Lyon" for a screen reader); it asks a Confirm in the shared `Modal` ("Lyon loses duel 2. The bout goes on."; "Lyon loses duel 3. The bout ends." when the loss ends the series; "Lyon loses the extra duel. The bout ends."), Cancel first, then Confirm in `bg-danger`: a loss. The break names no next pair; the header's chip reads "Duel 2 of 3". All of it works with no network. Tokens only; the corner colour is nowhere on these dialogs.
- **The presentation of a final** (`PresentationControl`; rulings 1822 and 1830; `docs/ARCHITECTURE.md` §29). The table referee presents the two sides on the big screen, step by step. The control sits between the header and the scoring columns, only on a bout that the Tournament presents, that waits for its start, that is not locked, that has its two sides, and whose Event is not over. Before the first press there is one button, "Present the Fighters" ("Present the teams"). Then the row says what the hall sees ("On the screen: Anna Verdier") beside "Back" (off on the first step), the next step by its name ("Next: Chloé Marchand", "Next: VS", "Next: comparison") and "Stop". On the last step the place of "Next" stays empty, so that "Back" does not come under the finger that pressed it. One case has a button there (ruling 1846): two teams with a blind line-up whose orders are revealed. "Next: declared orders" sends the same as "Stop", and the scoreboard comes back with the two orders. Before the reveal nothing is there, and nothing says whether a team has declared. The next step is the neutral `strong`, not the red accent: red is a side here.
  - **The step shown is the server's.** It changes when the server has taken the press, and a tablet that opens or reloads the bout shows the right one. While a press is out the row is a little paler (`aria-busy`) and a second tap does nothing.
  - **A double tap skips nobody.** The buttons ignore a tap for 500 ms after a step appears, and a held key's repeats (`useStepGuard`, the guard of the blind line-up).
  - **With no network the buttons are off**, with "The presentation needs the network." A press is never kept for later. So are they on a bout shown from the tablet's own copy.
  - **A refused press leaves the step as it was**, with one line: "This bout has started, or it is locked." or "This bout is not presented any more." (the setting, a side that left, an Event that is over), or the pad's own words for a disabled PIN and for the maintenance (`refusalMessage`). A server fault or no answer in time says "The server did not answer. Try again.", never that the big screen did not change: the press can have arrived. The line goes when the step changes and when the network returns. It stands beside the buttons, not under them, so that the Start does not move.
  - **The Start takes the control away at the tap**, with a network or with none. **Its place stays, empty, until the bout ends**: the clock's large button would move up, and leave another button under the finger of a quick second tap on the Start or on a halt. A pad opened on a bout in play has no empty place. The row of the blind line-up's "Orders" button does not do the same: it goes at the Start, and what is below moves up.
  - **Keys and screen readers.** The Space bar stays the clock's, also with the focus on one of these buttons. The buttons go off with `aria-disabled`, so they keep the focus. A button that gives way hands the focus to the next step's button, or on the last step to the control itself: one Enter too many must not press "Back". What the hall sees and why a press was refused are said in one `role="status"` region that is always there. No movement, no side colour.

## The other staff screens

- **The scan lane.** `ScanOverlay`, opened from the desk, reads an Event pass with the shared camera scanner (`@myclash/ui/scan`, the one the public app uses for FightBook). It takes the chrome scope.
- **`/photos`.** The `photos` staff login lands here: the same queue as the organiser's page — `SegmentedTabs` for Waiting, Reported and All, with Approve, Keep and Delete — on a phone or a tablet, online only.
- **`/login`.** The staff sign-in: the Event, a username and a PIN. It inherits the pad scope and has no banner.

## Don't

- **Don't** assume a network. Scoring a bout must work offline and reconcile later. A few actions need the network and are refused without it: the corrections drawer (`MatchCorrectionsDrawer`; its direct card is queued like a hit), Re-open and Reset of the clock, Unlock of a locked Match (`MatchView`), and the presentation of a final (`PresentationControl`).
- **Don't** add a hover state and rely on it. This is a touch device; there is no pointer.
- **Don't** shrink a target below 44px, ever, for any reason.
- **Don't** restyle the corners.

## Deviations on this surface

- [D17](known-deviations.md#d17--page-titles-outside-the-display-face) — the login, piste and pad titles are not in the display face, while the desks' are. [D15](known-deviations.md#d15--shadows-above-the-shadow-sm-ceiling) — the corrections drawer and the result overlay. [D5](known-deviations.md#d5--style-guide--component-retokenization-mostly-fixed) — a local `EmptyState` on `/desk`. [D18](known-deviations.md#d18--button-and-the-field-are-not-built-as-specified) — the 44px target is a literal, not a token.
- Resolved for this surface: [D24](known-deviations.md#d24--fixed-motion-without-a-reduced-motion-guard-and-keyframes-only-one-app-defined) (the pulses, and windows that open with no movement: now a written rule), [D2](known-deviations.md#d2--fixed-the-legacy-red-c0392b-unified-onto-b91c1c) (legacy red in `themeColor` / `manifest.json`) and the page-level part of [D8](known-deviations.md#d8--z-index-migration-mostly-done-a-deliberate-tail-remains); `manifest.json` `background_color` is now the real `--color-background` value.

> **Fixed:** this app previously loaded **no fonts at all** — it imported `theme.css` but never defined `--font-fraunces`/`--font-geist`/`--font-jetbrains`, so the tablet rendered display type in Georgia and body in system sans. Valid CSS, correct colours, silently wrong type. `pnpm quality:design-drift` now asserts every app defines the font variables it references.
