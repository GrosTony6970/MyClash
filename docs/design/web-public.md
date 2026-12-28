# web-public — surface delta

> Delta against [`/DESIGN.md`](../../DESIGN.md). Only what this surface changes. The language, tokens and rules come from the root file — read it first.

`app.myclash.fr` · port 3001 · Next.js App Router · a website that Android can install (`public/manifest.json`); its one service worker (`public/sw.js`) shows push notifications and, with no network, the last copy of an Event's pages, the pass and the schedule, or the "No network" page (`app/offline`); the root layout registers it on every page but the TV screens

## The reference, shifted

This is **the booklet itself** — the copy in the fighter's hand. Nothing is shifted; this surface _is_ the root reference. Everything else in the system is a variation on it.

The reader is standing in a sports hall with a mask under one arm and ninety seconds before their bout. That is the whole brief.

## Device & density

Mobile-first. One column of attention. Generous margins. `max-w-6xl` for content, `max-w-2xl` for forms and single-column reading.

## Scopes — this app is where the orthogonality is visible

| Route group                                                               | `data-theme`                 | `data-accent`                       | Result                                                  |
| ------------------------------------------------------------------------- | ---------------------------- | ----------------------------------- | ------------------------------------------------------- |
| `/`, `/e/*`, `/fighters`, `/clubs`, `/leagues`, profiles                  | —                            | —                                   | Light, **red**                                          |
| `/me/*`                                                                   | dark **on the sidebar only** | `personal` **on the outer wrapper** | **Light content, blue accent, dark sidebar**            |
| `/login`, `/reset-password`, `/auth/choose-password`                      | `dark`                       | `personal`                          | Dark, blue                                              |
| `/auth/oauth/callback`, `/auth/signed-in` (a line of text while it works) | —                            | —                                   | Light, red — they set neither attribute                 |
| `/e/*/match/*/display`, `/e/*/lice/*/display`                             | —                            | —                                   | Chromeless — see [`display-kiosk.md`](display-kiosk.md) |

**`/me` is the proof that the two scopes are independent.** `PublicPersonalShell.tsx` sets `data-accent="personal"` on the outer `min-h-screen` wrapper (`:209` while it loads, `:223`) but `data-theme="dark"` only on the sidebar (`:225`) and the mobile drawer (`:307`). So the content area is a _light_ surface wearing a _blue_ accent, framed by _dark_ chrome. Three facts, two switches, no coupling.

A dialog is drawn in `<body>`, outside that wrapper. `app/me/layout.tsx` gives the accent to `AccentScope` (`@myclash/ui`), and `Modal`, `ConfirmDialog`, `PromptDialog` and `AiKeyFormDialog` put it on their own root, so a window opened from `/me` is blue too (ruling 1521).

> The ratified UX contract (§5) described `/me/*` as wholesale dark. That was never what shipped. `/DESIGN.md` and this file describe the code.

Auth pages are the one place both switches are on at once — that's what makes login feel like the door to the personal space rather than a page of the public site. `/login` is the shared `AuthPanel` with `accent="personal"`; the two password pages are `PasswordPanel`, which sets both attributes itself. The two pages a Google sign-in passes through are not part of that door: they are a centred sentence on the light page.

## Event colour

**There isn't one.** Migration 0086 retired the per-event colour pickers, and `/e/*` uses the same accent as the rest of the product, `#b91c1c`. The `EventHeader` identity band carries the event's identity, and the page stays a page of the booklet.

What still varies per event is identity, not palette: the logo, the hero image, and each tournament's colour inside its own subtree.

Pages read `var(--color-accent)` directly. **Do not inline `var(--event-*, …)`** — nothing produces those variables, so the fallback is not a safety net, it is the colour that ships. That happened twice: `--event-primary` ([D2](known-deviations.md#d2--fixed-the-legacy-red-c0392b-unified-onto-b91c1c)) and `--event-accent` ([D11](known-deviations.md#d11--fixed-the-event-tint-spec-outlived-the-feature)), the second rendering raw gold at 2.06:1 on three public pages. `pnpm quality:css-vars` now rejects the shape.

## What differs

- **`SiteHeader`** on light pages, via `MaybeSiteHeader` (hidden on the TV display routes by the shared `isDisplayRoute()`). Its brand mark is the banner image (`public/brand/Banner_nobackground.png`), not a typed wordmark.
- **`PublicPersonalShell`** on `/me/*`: dark sidebar + `BottomNav` on mobile.
- **`BackLink`** on every page that is not a top-level hub — **including `/me/*` sub-pages**, or the mobile drawer becomes a trap. Hubs that don't need one: landing, the `/me` dashboard, the event home.
- **`/` is an events browser** (`PublicEventsBrowser`), _not_ a landing page. The marketing homepage is a separate app — see [`marketing.md`](marketing.md).
- **A live block says how fresh it is.** `FreshnessChip` sits on the live board and the live Match view, and `SimulatedTimeBadge` shows on every page while a super admin runs the clock off real time, as a thin line at the top, in the flow and over nothing (ruling 1885).
- **Five moments move** (`docs/ARCHITECTURE.md` §3.4): the score and a new Exchange on a bout's page, the scores of the live cards and of `/live`, the rows of the standings, the names of the bracket, and the live cards of the Event's home, which come and go. A tapped live card, Tournament card or fighter's line grows into the top block of its page; no other page change moves. Nothing moves when a page opens.
- **The quiet neutral button is `outline`** — first drawn for Share, now also the retry and report buttons of the photo pages. It is on tokens in both scopes. So is `ghost` since 2026-11-17, in the primary ink: before that it was raw white, and could not be seen on the light FightBook pages ([D13](known-deviations.md#d13--fixed-the-ghost-button-was-white-ink-on-light-pages)).

## Surfaces added since this file was written

Each uses the scopes above. What is worth knowing about each:

- **FightBook** (`/me/fightbook`, an entry of the `/me` sidebar). Light content, blue accent. Four `SegmentedTabs` — Inbox (with its count), My spars, Favourites, Find — over cards, with a settings panel on the page and the floor tools inside Find: "free to spar now", open calls, and a QR panel that shows a code or scans one through `@myclash/ui/scan`. Its dialogs are the shared `Modal`. It reaches outside `/me` in three places: an Ask button on each row and on the person page of the Event people list (`/e/[eventSlug]/people`), and an Ask button plus a "sparred N times" line on a fighter's public profile (`/fighters/[slug]`). Its forms use a field helper of their own ([D6](known-deviations.md#d6--two-input-styles)), and its favourite heart is drawn in a status ink ([D19](known-deviations.md#d19--a-status-ink-used-as-decoration)).
- **Event photos.** Three pages. `/e/[eventSlug]/photos/send` is the phone page a QR code opens: pick photos, add a name and a caption, and one row per photo with a native progress bar and a retry. `/e/[eventSlug]/photos` is the public gallery — a two- then three-column grid, newest first, a filter, Load more, and a Report under each photo that asks first — reached from a card on the Event home. `/me/events/[eventSlug]/photos` is the signed-in tab: send under your own name, see what you sent with its status, delete it.
- **Workshops.** `/e/[eventSlug]/workshops` is the catalogue with its filters; `/e/[eventSlug]/w/[workshopSlug]` is one Workshop — picture, prerequisites, instructors, sessions, and joining the Event from the page; `/e/[eventSlug]/schedule/workshops` is the grid, where a cancelled session is struck through. `/me/instructor` is the instructor's own desk: rosters with attendance ticks, and "my details". A Workshop's colour is a stripe beside its title, never the title's ink — the rule D12 left behind.
- **Team Tournaments.** A team's name carries its colour, a `TournamentColorDot` of size `em`, wherever a Fighter's name is: the bout page's scoreboard and verdict, its history rows and bout-flow legend, and the Pool pages' bout list, composition card and standings. A Fighter has no dot. The bout page shows the team's logo above its name, where the TV puts a Fighter's photo, decorative (`alt=""`) since the name is right under it; the Pool pages are tight surfaces, name and dot only. A team has its own page, `/e/[eventSlug]/t/[tournamentSlug]/team/[teamSlug]`: the logo (decorative), the name with its dot as the title, the members with a "Captain" chip and an empty Slot as "Fighter 3", the bouts with their results, and the who-scored table. One component, `WhoScoredTable`, draws that table there and under the result of a completed team bout on the bout page (one table per team, a column per round on a best-of bout). A team's name is a link to its page where it is not already inside a link or a button: the "Per pool" standings, the final ranking, the Podium tab, the Teams tab and the bout page; a Pool card, the "Overall" standings, a bracket card, a Pool bout row and the bracket tab's podium keep it as text. On the Event's Participants page a team seat is a pill, "Team Open · Lyon", that links the team page. A team out of its Tournament (slice 8, rulings 1343, 1348) stays on the Teams tab, its page and the standings, marked: a `StatusBadge` `semantic="danger"`, `surface="light"`, `size="sm"` follows its name ("Withdrawn" or "Disqualified"; « Retirée », « Disqualifiée »). The badge brings the space before it, so a team still in gets none; in a title it keeps `ml-2`, in a standings line (a `flex gap-1`) it takes no margin of its own (`inFlexGap`). It shows on the Teams tab's card title, in the team page's title, and on the team's row of the Pool standings, per Pool and overall; the `/me` Tournament page draws the same standings, so the same badge. One component draws it (`TeamOutBadge`, `app/e/[eventSlug]/_components/`), with the reader's translator, so a server page and a client table draw the same markup; an answer with no status, or a word it does not know, draws no badge. A Fighter's row never shows one. An out team's members leave the Participants page (ruling 1367).
- **A series of duels** (slice 6b). While a duel bout runs, the bout page's main board shows the running duel's points with the duel pill, "Duel 2 of 3 · 1–0" ("Extra duel · 2–2" past the count), and a "⏸" after the tally while the bout waits for "Start duel". It is the one `DuelPill` of every live surface: the `/live` page, the Event home's live cards and the display hub's "Now live" draw it too. A finished duel bout prints its duels won, on the board and in every list. Once it is completed, the bout page lists every duel above the who-scored tables (`duel-list.tsx`), one line each in the page ink: the duel's number in `text-muted` (the extra duel by its words), red's Fighter, the score with the winner's number bold, blue's Fighter, each name cut with "…" on its own and the score whole. A duel ended by "Duel lost" says so under its line in `text-xs text-muted` ("Lyon lost this duel", "Drawn: lost by both"). A relay team bout and an individual bout show none of it.
- **The Fighter's gender** (slice 7b, rulings 1318, 1325). Her profile page (`/profile/fighter`) has a "Gender category" select after the date of birth (`GenderField.tsx`): "Not said", "Woman", "Man", "Other" (« Non précisé », « Femme », « Homme », « Autre »), and one hint line under it in `text-xs text-muted` on what reads it and who sees it. It is hand-rolled on the tokens of the page's own local `Field` ([D6](known-deviations.md#d6--two-input-styles), the public app's open decision). The visibility grid lists "Gender category" too, **hidden by default** (`VISIBILITY_DEFAULTS`, pinned to the API's `VISIBILITY_FIELDS`): it shows on her public profile's data only when she turns it on. The public profile page draws no gender even then (older than 7b, named).
- **The Fighter's HEMA Ratings number.** The same profile page has a "HEMA Ratings number" box (« Numéro HEMA Ratings ») below the practising year (`HemaRatingsNumberField.tsx`, on the same tokens as the gender select). Its help line says where the number is, with a link to hemaratings.com, and marks the part of the address to look for in `font-semibold text-foreground`. The error sits between the box and the help, and does not replace it: not digits, or a number that another profile holds. The visibility grid has no row for it.
- **Medals from HEMA Ratings.** Above the medal rows of the same page, "Look on HEMA Ratings" (« Regarder sur HEMA Ratings »), an `outline` Button, shows while the form holds the saved number (`MedalImport.tsx`). Otherwise one sentence says what to do first; when the number is missing or not digits, it links to the number box. A refusal about the number itself (none on the profile, or HEMA Ratings has no page for it) links there too. The list opens in the shared `Modal`, one `h3` for each year (`MedalPicker.tsx`). A line names its medal in words beside the glyph, then shows the stage and the outcome as the organiser wrote them. Its marks are small `StatusBadge`s: amber for "Check this one", grey for "May already count from MyClash" and "Already on your profile". A line with no weapon shows its Division and a select, hand-rolled like the ones of the medal rows ([D6](known-deviations.md#d6--two-input-styles)). Nothing there says that a medal is checked or official: it is the Fighter's own word.
- **Head-to-head.** The last card of a bout's page, and the "Meetings" of a fighter's history, are one block (`HeadToHead.tsx`): a bold sentence ("They have met 2 times"), the count in `text-foreground-secondary`, then one bordered line per bout, 44px high at least, the score in mono with the winner's name after it. "forfeit" and "this bout" are `StatusBadge`s, `semantic="archived"`; a club bout wears `EventKindBadge`, since a kind is no status. The bout of the page is a line with no link. In the history the "Meetings" button (`outline`) stands beside the line, under it on a phone.
- **Smaller pages.** `/e/[eventSlug]/pass` (the Event pass and its QR), `/e/[eventSlug]/live` (the live board, with scores), `/e/[eventSlug]/display` (the hub that lists the TV screens — an ordinary page with chrome), `/e/[eventSlug]/feedback`.

## Don't

- **Don't** branch on "is it dark?" to choose an accent. The scopes are orthogonal; `/me` will break.
- **Don't** treat event colour as a theme.
- **Don't** drop `font-display` on the dark auth pages. The serif is the voice on every surface. Both auth titles break this today ([D17](known-deviations.md#d17--page-titles-outside-the-display-face)); don't copy them.

## A page the phone kept (rulings 1760, 1761)

- **The banner** (`KeptPageBanner`) stands under the site's header, across the page: `border-warning/40`,
  `bg-warning/10`, one sentence with the time ("No network. This page is as it was at 10:42."; with the day when it
  is another one), and Retry. It is on a copy only, and goes with the first move to another page.
- **No live score, no "Live now"** in a copy: a sentence in its place ("The live scores need the network."). Mark a
  new live score with `LiveScore`, or `data-live-score` on what the server draws.
- **The "No network" page** is a plain page of this surface: a title, one sentence, Retry, then the Events this phone
  holds, each with its doors as outline buttons.
- **A part that could not be read** says so ("This part could not load", `ReadFailed`), never "none yet".

## Deviations on this surface

[D6](known-deviations.md#d6--two-input-styles) · [D8](known-deviations.md#d8--z-index-migration-mostly-done-a-deliberate-tail-remains) · [D10](known-deviations.md#d10--one-url-serves-two-languages-so-only-one-is-indexable) · [D15](known-deviations.md#d15--shadows-above-the-shadow-sm-ceiling) · [D16](known-deviations.md#d16--the-auth-panels-glow) · [D17](known-deviations.md#d17--page-titles-outside-the-display-face) · [D19](known-deviations.md#d19--a-status-ink-used-as-decoration) · [D22](known-deviations.md#d22--page-containers-off-the-four-widths) · [D23](known-deviations.md#d23--hand-rolled-copies-of-shared-primitives) · [D24](known-deviations.md#d24--fixed-motion-without-a-reduced-motion-guard-and-keyframes-only-one-app-defined)
