# display / kiosk — surface delta

> Delta against [`/DESIGN.md`](../../DESIGN.md). Only what this surface changes. The language, tokens and rules come from the root file — read it first.

Four routes across two apps. Not an app of its own — which is exactly why it's documented here rather than buried in either one.

| Route                                    | App        | What it shows                                                   |
| ---------------------------------------- | ---------- | --------------------------------------------------------------- |
| `/display/[matchId]`                     | web-admin  | One Match — the organiser's popup, dragged to a TV              |
| `/display/wall/[eventId]`                | web-admin  | The whole Event, one row per piste — the live control room's TV |
| `/e/[eventSlug]/match/[matchId]/display` | web-public | One Match                                                       |
| `/e/[eventSlug]/lice/[liceName]/display` | web-public | One piste: its live Match, or the waiting screen                |

## The reference, shifted

**The results board bolted to the wall of the hall**, read from the far side while walking past. Not a page of the booklet — the thing the booklet is about.

The medium changes everything; the language doesn't. Same match, same corners, same rules.

## Device & density

A projector or a big TV, **10-foot read**, legible at ~15m across a sports hall. One idea on screen. Type large enough to read from the seats.

```tsx
<div className="min-h-screen w-screen overflow-hidden bg-stage cursor-none">
```

- **`cursor-none`** — there is no pointer, so **no hover state means anything**. If an affordance only appears on hover, it does not exist here.
- **Nothing is interactive**, with the exceptions below: one bar on the piste screen, two buttons on the organiser's popup. Nobody watches this screen and touches it. It is output.
- **Chromeless** — no `SiteHeader`, no legal footer, no sidebar, no nav. The stage is the whole viewport. Both public display routes are stripped by the shared `isDisplayRoute()` in `apps/web-public/src/lib/display-routes.ts`, read by `MaybeSiteHeader` and `AppLegalFooter`; they used to keep separate regexes and disagreed about the per-lice route, which left a spectator **Sign in** button on the screen the staff are handed. The two admin routes sit under `app/display/`, outside every shell, for the same reason.
- **It stays awake and it moves on by itself.** `TVScoreboard` holds a wake lock (`useWakeLock`), and a screen follows its piste from one bout to the next without a page load.

## The one interactive element

`DisplayControls` on `/e/[eventSlug]/lice/[liceName]/display`: a control bar carrying the **Lice switcher**, the **settings of this screen** (`ScreenSettings`: swap sides, fullscreen), a link to the display hub, and **staff sign-in** (the scoring pad — a referee's PIN works nowhere else).

A setting of the screen is what the person who sets a TV up changes while standing in front of it, and sees change at once. It lives in the bar (operator ruling, 2026-10-13). A way to another page is not a setting: it belongs on the hub.

The organiser's popup (`/display/[matchId]`) has no bar. Its two settings, swap sides and fullscreen, are two small translucent buttons in its top left corner, always shown: the popup is opened from the scoring pad by the person who then drags it to the TV.

It is **invisible until the screen is touched** (`pointermove` / `touchstart` / `keydown`) and fades again after ~4s idle; while shown it sets `cursor-auto` over the stage's `cursor-none`, and its Lice list is fetched on the _first_ reveal, never on mount. Projection unchanged, spectators see nothing — and the person setting the screens up can change Lice without knowing the URL scheme.

The picker itself lives one route up, at `/e/[eventSlug]/display` — an ordinary page with chrome and a pointer. **That** is the URL to hand out; these are the screens it points at.

The wall has no controls at all: no acknowledgement, no expansion, no links.

## Scopes

None — but the stage has its own token. `bg-stage` (`--color-stage: #030712`) is **deeper than the dark surface** (`dark-background` `#0f172a`) so the corner colours carry across a hall without a lighter field behind them competing. It is scope-independent: a stage is always this near-black, on any theme. Its ink is `stage-foreground` (`#ffffff`).

Use `bg-stage` for a projector surface and nothing else — it is not a card, not content, not a fifth surface you reach for because you want "extra dark".

Because no scope is set, **the page inks are wrong here**: `text-foreground` and `text-muted` resolve to their light-page values, dark on near-black. Write `text-stage-foreground`, and an opacity step of it for the quiet text. The wall does since 2026-11-17; before that it could not be read ([D14](known-deviations.md#d14--fixed-the-display-wall-wrote-page-ink-on-the-stage)). `TVScoreboard` still paints the stage's value as a raw class rather than through the token ([D7](known-deviations.md#d7--the-kiosk-stage-is-a-token-mostly-fixed-tvscoreboard-is-not-on-it)).

## The stage type scale

The stage does not use the app's type scale. It has its own, the only `--text-*` keys in `theme.css`:

| Utility               | Was (at 1920px) | Used for                           |
| --------------------- | --------------- | ---------------------------------- |
| `text-stage-score`    | `text-[24rem]`  | The score                          |
| `text-stage-clock`    | `text-9xl`      | The clock                          |
| `text-stage-verdict`  | `text-7xl`      | The verdict, "waiting for a match" |
| `text-stage-name`     | `text-5xl`      | A fighter's name                   |
| `text-stage-subtitle` | `text-3xl`      | Secondary lines                    |
| `text-stage-club`     | `text-2xl`      | Club, card and protest chips       |
| `text-stage-row`      | `text-lg`       | Header lines, a row of the wall    |
| `text-stage-label`    | `text-base`     | Small-caps labels                  |
| `text-stage-meta`     | `text-sm`       | The smallest stage text            |

Each is a `clamp()` with one rule: the cap is the fixed size it replaced, and the slope is that cap ÷ 19.2, in `vw`. So a 1920px projector sees exactly the old size, and a smaller window shrinks in proportion instead of a 24rem numeral painting over the clock. The score and the clock also cap against `vh`, because a short, wide window runs out of height first. Sizes that are not text — the avatar, the club logo — follow the same rule as `clamp()` heights written in `TVScoreboard.tsx`, since `--text-*` cannot size a box.

Never use these for app chrome, and never size stage type with the breakpoint scale.

## What differs

- **`TVScoreboard`** — the read-only projector view of one Match: a light header strip (Event, piste, bout code, what is next) and a light footer strip, the two corners with score, name, club, card chips and a protest chip each, the clock and the verdict between them, and under them the bout-flow chart and the Match history. A `FreshnessChip` appears when the screen has stopped hearing from the server. On a team bout each name carries its team's `TournamentColorDot` (size `em`, so it follows the stage's fluid type; the stage lines set `data-theme="dark"` so the dot's edge is the light ink), and the team's logo takes the photo's place, decorative (`alt=""`) like the photo, since the team's name is the line under it; a team with no logo shows the initials, as a Fighter with no photo does. The Match history's rows put the dot before the team's name, and the bout-flow legend puts it beside the team's score, with no tooltip on the stage ([D20](known-deviations.md#d20--a-tooltip-on-a-screen-with-no-pointer)): there it is decorative, as the side dot is (the pad and the public page name it by the team, `title`); both take the dark scope on the stage. The header's "what is next" is a tight surface: name and dot, no logo.
  - **A team bout's lines** (slices 2b and 4b). Under each team's name, "On piste: Anna" (2b), then, in one tight group under it, a quiet "next: Ben" and, under survivor, "1 of 3 out". When the Tournament names a weapon per number (slice 7c, ruling 1334), the group opens with the weapon label of the number the side's Fighter on the piste fights as ("Rapier"): the stored name alone, no word, in the same size and quiet ink as "next" (`text-stage-club`, `text-stage-foreground/60`), never "next"'s number nor the duel's; none for a number with no label, none on a completed or voided bout, and none for a side the server could not read. Under the clock, the leg ("Anna 3 – 1 Xavier", each name in its side's tint, in the columns' order on a mirrored screen) and the swap countdown ("swap in 0:12", "Lyon: swap in 0:12" when the teams swap one at a time, "swap in 2 exchanges", "swap at 10", survivor's "Anna 3/5" and "4/15 taken"), which reads **Swap now** from the threshold until the clock next runs (ruling 1251), and only while the bout runs or is halted. While the bout is scheduled (before its Start, and again after a reset until the new Start, ruling 1306), once the server holds both teams' declared orders, a quiet "Declared orders" sits under the clock over one line per team in the columns' order ("Lyon: Ben · Cara · Anna"; slice 5, ruling 1252), the team's name in its small tint (at most 90% of the line, cut with "…" past it), and each line wraps at the separators with every name whole (a single name longer than the line is cut with "…"); on a screen under 1000 px high each team keeps four lines, the last cut with "…", so the Match history stays on a 720p screen; once the bout runs, the corners' "next" follows the order instead. At a round break of a bout whose team has an order, that team's "next" names place 1 of it, who comes on at "Start round N" with nobody asked (ruling 1256), unless she is on already. Under the verdict, once the bout is completed, one line per team with a top scorer ("top scorer Anna, 6"; two tied, both named; three or more, "3 tied for top scorer, 4"), bold `text-stage-club` in the side's tint, and it wraps (rulings 1250, 1302). The small lines in a side's tint (survivor's count, the countdown's team name, the top scorer) take the tint for small text, 4.5:1 on the stage (`legibleOn(hex, 'dark', 'small')`, [D36](known-deviations.md#d36--fixed-a-brown-side-on-the-projector)); the leg's bold names are large from 1196 px and keep the 3:1 tint. The on-piste line, the weapon label, "next", "1 of 3 out", the leg's two names, the countdown's team name and survivor's name are each cut on one line with "…", each on its own, so a score or a count is never cut away; the corner column may shrink below such a line's width (`min-w-0` while someone is on), else the line would widen it and never cut. The team's own name under its score still wraps. On a team bout the Match history is shorter (`max-h-[18vh]`, not `42vh`) so the board fits a 1080p screen (ruling 1304); with two team names that wrap and both header pills the corners still run about 110 px past it, and the weapon label's line (about 40 px) adds to that. With short team names the fullest corner (the label, "next" and "1 of 3 out") fits, with 5 px to spare (measured 2026-12-10; `61-team-seat-weapons.spec.ts` asserts the fit). The quiet lines are the stage ink's 60% step (`text-stage-foreground/60`). The lines live in `@myclash/ui/team-show` (`TeamShowLines`), which each screen hands to `TVScoreboard` as its required `teamShow`; the root barrel carries none of their code. An individual bout draws none of this.
  - **A series of duels** (slice 6b). In the light header, under the bout code, the duel pill "Duel 2 of 3 · 1–0" ("Extra duel · 2–2" past the count) while a duel runs or is paused, with a "⏸" after the tally while the bout waits for "Start duel" (`DuelPill`, the one pill of every live surface): each side's duels won in its tint on the light strip, the dash muted (`text-muted`) like the best-of counter's, the tally blue first on a mirrored screen. The board's numbers are the running duel's points; a finished bout's verdict gives its duels won. Under the clock, the strip of the last three finished duels, oldest first, one line each ("1 Anna 5–2 Xavier", the extra duel by its words; `duel-strip.tsx`), bold `text-stage-club`: each name in its side's small tint, 4.5:1 on the stage as the lines above (`tv-duel-strip.spec.ts` gates it), cut with "…" on its own, the score whole in the stage ink, and "lost" in the quiet ink beside a team that lost the duel by "Duel lost". The earlier duels are in the pill's tally. Each corner's "next" names who the tablet will pre-choose for the next duel; none for the extra duel. A relay team bout draws none of it.
- **The protest chip** (`TvProtestChip`) — a raised hand and a count beside the card chips, or `count/limit` when the Tournament sets a limit. It fades at zero like the card chips, and takes the warning tone (`bg-warning/20 text-warning`) from the limit on; the component records the contrast it was checked at. It carries a `title` nobody on a stage can hover ([D20](known-deviations.md#d20--a-tooltip-on-a-screen-with-no-pointer)).
- **What moves** (`docs/ARCHITECTURE.md` §3.4). On the scoreboard, a score that changes ticks up or down and a new Exchange fades in at the top of the Match history. On the Event's screen, a piste that gets a bout in play fades in, one that has none any more fades out, and the others close the gap. A new round, a new duel and the piste's next bout are drawn still, and so is everything when the screen opens. After a gap, the screen catches up in one read: a score ticks once, and up to three new Exchanges or cards enter; when more than three arrive together, none of them enters. Nothing loops but the live dots.
- **`LiceWaitingDisplay`** — a white branded header strip over a full-bleed dark stage, for when there's no live match. Its verdict and "up next" accents are `amber-400`, a raw class. Its "up next" card is a tight surface: a team shows its name and its colour dot before it (`TeamChip`, dark scope), no logo.
- **The wall** (`LiveWall`, `WallRow`) — one row per piste, worst first: a state dot, the piste, the two fighters and the score, the Match status and clock, and how late the piste runs, sized with `--text-stage-row` and `--text-stage-meta`, in the stage ink (`text-stage-foreground`, and its 60% step for the quiet cells). A team bout's line is a tight surface: each team's name with its colour dot before it (`TeamChip`, dark scope), no logo — the one line the organiser's live board and its phone card draw too (`BoardBoutLine`). A `SimulatedTimeBadge` shows when a super admin runs the clock off real time, so nobody reads a rehearsal as the real day.
- The corners are the tournament's configured `sideColors`, via `sideColorsFor(config, 'dark')`; `corner-red` / `corner-blue` at their dark values are just the fallback. **Not yours to restyle or to hardcode** — across a hall the corner colour is the only thing a spectator can read, so it has to be the colour the organiser announced.

## Don't

- **Don't** add a hover state, a tooltip, or anything requiring a pointer.
- **Don't** put chrome on it. No header, no back link, no nav — the control layer above is the exception, and its links are exhausted: anything else you want to reach belongs on the hub page.
- **Don't** add a second idea to the screen. One match, or one lice — or, on the wall, one line per piste.
- **Don't** size type for a desk. Size it for the back row.

## Deviations on this surface

[D7](known-deviations.md#d7--the-kiosk-stage-is-a-token-mostly-fixed-tvscoreboard-is-not-on-it) · [D14](known-deviations.md#d14--fixed-the-display-wall-wrote-page-ink-on-the-stage) · [D15](known-deviations.md#d15--shadows-above-the-shadow-sm-ceiling) · [D20](known-deviations.md#d20--a-tooltip-on-a-screen-with-no-pointer) · [D21](known-deviations.md#d21--23-files-of-packagesui-are-exempt-from-the-raw-palette-lint) · [D36](known-deviations.md#d36--fixed-a-brown-side-on-the-projector) · [D43](known-deviations.md#d43--the-idle-hall-tv-board-fails-contrast-at-720p)
