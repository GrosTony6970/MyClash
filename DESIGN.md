---
name: MyClash Tournament Manual
description: >-
  The design language of MyClash, a HEMA tournament platform. Every screen is a
  page of a printed tournament programme: two inks on warm paper, a serif with a
  voice for the headings, a plain face for the numbers you read at a glance. The
  tokens below are the supporting record. The Overview is the design.
version: alpha
colors:
  # ── Base scope: light surface, red accent. The default in every app. ──
  background: '#fafaf9' # stone-50 — the page
  surface: '#ffffff' # white — cards / raised panels
  foreground: '#0f172a' # slate-900 — primary text / headings
  foreground-secondary: '#475569' # slate-600 — secondary text
  muted: '#64748b' # slate-500 — tertiary / muted text
  border: '#e7e5e4' # stone-200 — hairlines

  accent: '#b91c1c' # red-700 — the one live action on the page
  accent-hover: '#991b1b' # red-800
  accent-foreground: '#ffffff'
  # ALIAS, not a second token. The DESIGN.md format wants a token named
  # `primary`; this system's live variable is --color-accent. See Colors.
  primary: '{colors.accent}'

  gold: '#f59e0b' # gold-500 — FILLS/medals/icons/large type. NEVER a warning.
  gold-text: '#92400e' # amber-800 — gold as SMALL TEXT on light. 6.79:1.

  # Strong: a dark-neutral action surface. Not accent, not foreground.
  strong: '#0f172a' # slate-900
  strong-foreground: '#ffffff'
  strong-hover: '#020617' # slate-950

  # Status: badges and alerts only. Never the page accent.
  danger: '#be2121' # 4.58:1 on its own 15% wash, 6.12:1 under white
  danger-foreground: '#ffffff'
  danger-hover: '#991b1b'
  success: '#137337' # 4.59:1 on its own 15% wash, 5.94:1 under white
  success-foreground: '#ffffff'
  success-hover: '#166534' # green-800
  warning: '#a24b08' # the warning. Not `gold`. 4.57:1 on its own 15% wash, 5.92:1 under white
  warning-foreground: '#ffffff'
  warning-hover: '#92400e' # amber-800
  info: '#225bd7' # 4.56:1 on its own 15% wash, 5.92:1 under white
  info-foreground: '#ffffff'
  info-hover: '#1d4ed8'
  instructor: '#7c3aed' # violet-600 — instructor role pill
  instructor-foreground: '#ffffff'

  # Domain: the fighter's corner. Rule semantics, not decoration.
  # DEFAULTS ONLY — the live colour is per-tournament, from
  # scoring_config_json.display.sideColors, resolved via sideStyle().
  corner-red: '#dc2626'
  corner-red-foreground: '#ffffff'
  corner-blue: '#2563eb'
  corner-blue-foreground: '#ffffff'

  # Stage: the chromeless projector surface. Deeper than dark, scope-independent.
  stage: '#030712' # gray-950
  stage-foreground: '#ffffff'

  # Chart: categorical series identity on a chart. NOT a status — a green line
  # on a health panel would be read as "healthy" rather than as "which line".
  # Hue AND lightness both separate, so the set survives colour blindness.
  chart-1: '#2563eb' # blue-600
  chart-2: '#c026d3' # fuchsia-600
  chart-3: '#0d9488' # teal-600
  chart-4: '#d97706' # amber-600

  # ── Accent scope [data-accent='personal'] — overrides ONLY these two. ──
  accent-personal: '#1d4ed8' # blue-700
  accent-personal-hover: '#2563eb' # blue-600

  # ── Surface scope [data-theme='dark'] — overrides ONLY these. Note the
  #    absence of a dark accent: the accent does not depend on the surface. ──
  dark-background: '#0f172a'
  dark-surface: '#1e293b'
  dark-foreground: '#f1f5f9'
  dark-foreground-secondary: '#cbd5e1'
  dark-muted: '#94a3b8'
  dark-border: '#334155'
  dark-gold: '#fbbf24' # gold-400 — brighter for contrast on dark
  dark-gold-text: '#fbbf24' # no split needed on dark: already 10.69:1
  dark-strong: '#e2e8f0' # INVERTS — a light chip on a dark page
  dark-strong-foreground: '#0f172a'
  dark-strong-hover: '#cbd5e1'
  dark-danger: '#f97e7e' # 4.56:1 on its own 15% wash over a dark card
  dark-danger-hover: '#ef4444'
  dark-success: '#22c55e'
  dark-success-hover: '#16a34a'
  dark-warning: '#f59e0b'
  dark-warning-hover: '#d97706'
  dark-info: '#66a9fa' # 4.57:1 on its own 15% wash over a dark card
  dark-info-hover: '#3b82f6'
  dark-instructor: '#a78bfa'
  dark-corner-red: '#ef4444'
  dark-corner-blue: '#3b82f6'
  # One step lighter, hue order preserved: a 600-weight stroke smudges on a dark card.
  dark-chart-1: '#60a5fa'
  dark-chart-2: '#e879f9'
  dark-chart-3: '#2dd4bf'
  dark-chart-4: '#fbbf24'
  # A bright chip on a dark page takes DARK ink, not white. See Colors.
  dark-danger-foreground: '#0f172a'
  dark-success-foreground: '#0f172a'
  dark-warning-foreground: '#0f172a'
  dark-info-foreground: '#0f172a'
  dark-instructor-foreground: '#0f172a'

typography:
  display:
    fontFamily: "Fraunces, 'Iowan Old Style', 'Apple Garamond', Georgia, serif"
    fontSize: 1.5rem
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  h1:
    fontFamily: "Fraunces, 'Iowan Old Style', 'Apple Garamond', Georgia, serif"
    fontSize: 1.5rem # text-2xl → 1.875rem at ≥640px. Exactly one per page.
    fontWeight: 700
    lineHeight: 1.25
  h2:
    fontFamily: "Fraunces, 'Iowan Old Style', 'Apple Garamond', Georgia, serif"
    fontSize: 1.125rem # text-lg → 1.25rem at ≥640px
    fontWeight: 600
    lineHeight: 1.25
  h3:
    fontFamily: "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: 1rem
    fontWeight: 600
    lineHeight: 1.5
  eyebrow:
    fontFamily: "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: 0.75rem # text-xs uppercase tracking-wider
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0.05em
  eyebrow-admin:
    fontFamily: "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: 0.6875rem # text-[11px] — the smallest text on the screen
    fontWeight: 600
    lineHeight: 1
    letterSpacing: 0.14em

rounded:
  sm: 0.25rem
  md: 0.375rem # controls — buttons, inputs, selects
  lg: 0.5rem # panels, dialogs
  xl: 0.75rem # cards
  2xl: 1rem
  full: 9999px # pills — badges, chips, avatars

spacing:
  unit: 0.25rem # the 4px grid
  gutter: 1rem # px-4
  gutter-sm: 1.5rem # sm:px-6
  gutter-lg: 2rem # lg:px-8
  section: 1.5rem # py-6
  touch-min: 2.75rem # 44px — gloved hands at the piste
  container-form: 42rem # max-w-2xl
  container-default: 72rem # max-w-6xl
  container-wide: 80rem # max-w-7xl
  container-console: 110rem # max-w-[110rem] — admin console, dense tables

components:
  button-primary:
    backgroundColor: '{colors.accent}'
    textColor: '{colors.accent-foreground}'
    typography: '{typography.body}'
    rounded: '{rounded.md}'
    padding: 0.5rem 1rem
  button-primary-hover:
    backgroundColor: '{colors.accent-hover}'
  button-strong:
    backgroundColor: '{colors.strong}'
    textColor: '{colors.strong-foreground}'
    typography: '{typography.body}'
    rounded: '{rounded.md}'
  button-strong-hover:
    backgroundColor: '{colors.strong-hover}'
  button-danger:
    backgroundColor: '{colors.danger}'
    textColor: '{colors.danger-foreground}'
    rounded: '{rounded.md}'
  button-danger-hover:
    backgroundColor: '{colors.danger-hover}'
  card:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.foreground}'
    rounded: '{rounded.xl}'
    padding: '{spacing.section}'
  page:
    backgroundColor: '{colors.background}'
    textColor: '{colors.foreground}'
  input:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.foreground}'
    typography: '{typography.body}'
    rounded: '{rounded.md}'
    padding: 0.5rem 0.75rem
    height: '{spacing.touch-min}'
  input-label:
    textColor: '{colors.muted}'
    typography: '{typography.eyebrow-admin}'
  page-header-eyebrow:
    textColor: '{colors.accent}'
    typography: '{typography.eyebrow}'
  page-title:
    textColor: '{colors.foreground}'
    typography: '{typography.h1}'
  section-title:
    textColor: '{colors.foreground}'
    typography: '{typography.h2}'
  subsection-title:
    textColor: '{colors.foreground}'
    typography: '{typography.h3}'
  body-text:
    textColor: '{colors.foreground}'
    typography: '{typography.body}'
  secondary-text:
    textColor: '{colors.foreground-secondary}'
    typography: '{typography.body}'
  hairline:
    backgroundColor: '{colors.border}'
  badge-status:
    rounded: '{rounded.full}'
    typography: '{typography.eyebrow}'
    padding: 0.125rem 0.5rem
  badge-success:
    backgroundColor: '{colors.success}'
    textColor: '{colors.success-foreground}'
    rounded: '{rounded.full}'
  badge-warning:
    backgroundColor: '{colors.warning}'
    textColor: '{colors.warning-foreground}'
    rounded: '{rounded.full}'
  badge-danger:
    backgroundColor: '{colors.danger}'
    textColor: '{colors.danger-foreground}'
    rounded: '{rounded.full}'
  badge-info:
    backgroundColor: '{colors.info}'
    textColor: '{colors.info-foreground}'
    rounded: '{rounded.full}'
  badge-instructor:
    backgroundColor: '{colors.instructor}'
    textColor: '{colors.instructor-foreground}'
    rounded: '{rounded.full}'
  badge-placing:
    textColor: '{colors.gold}'
    typography: '{typography.eyebrow}'
    rounded: '{rounded.full}'
  code:
    typography: '{typography.mono}'
  scoreboard-corner-red:
    backgroundColor: '{colors.corner-red}'
    textColor: '{colors.corner-red-foreground}'
  scoreboard-corner-blue:
    backgroundColor: '{colors.corner-blue}'
    textColor: '{colors.corner-blue-foreground}'
---

# MyClash — Tournament Manual

## Overview

MyClash runs HEMA tournaments: registration, pools, brackets, refereeing, scoring, rankings. Its design has one reference, and everything below is a consequence of it rather than a preference.

**The reference is the printed tournament programme, and the rule book on the scorer's table.**

Specifically: the stapled booklet handed to fighters at check-in — pools, timetable, piste assignments, the rules of the ring — together with the ring-bound rule book the head judge keeps at the table, thumbed open and annotated. Think of a European federation's championship handbook, printed offset in two inks, black and one red, on warm uncoated stock. Someone who cared set it: the section headings are in a serif with an actual voice, and the tables and times are in a plain modern face because they have to be read fast and from an angle. Rules are separated by hairlines, not boxed into panels. The only ornament in the whole booklet is a small foil glyph beneath each section kicker — and gold, which appears exactly where the placings are.

This is not medieval pastiche and it is not a sports app. There are no swords, no parchment, no crossed banners. The martial part of HEMA happens on the piste; the paper's entire job is to be trustworthy and fast under bad conditions.

Every screen in MyClash is a page of that booklet. The reference decides things an adjective never could:

- **Two inks means the red is scarce.** In the booklet you don't get a red for "delete", a red for "live", and a red for the logo — you get _one_ red, and the printer charges you for it. So a page has one accent, spent on the single live action. Everything else is ink and paper. When a page has three red things on it, it has stopped being printed and started being designed.
- **Uncoated stock means nothing floats.** Paper has no glass, no glow, no drop shadow. Depth comes from a hairline rule and a half-step of background. If a card needs a shadow to be legible, the layout underneath it is wrong.
- **A booklet read standing up, in a sports hall, with a mask under one arm** means generous margins and one column of attention. Not dense — _sparse and confident_. You are being read at arm's length by someone who has ninety seconds before their bout.
- **A rule book means the labels are quiet and the values are loud.** A field label is the smallest text on the page; the fighter's name, the score, the piste number are the largest. The page announces the answer, not the question. Form fields read like entries in a tournament programme, not rows in an admin panel.
- **The gold is medal ink.** It marks a placing or a flourish. It has never, in the history of printed tournament programmes, meant "careful".
- **The corner colours are not the palette. They are the rules — and the organiser sets them.** A fighter's corner colour is whatever that tournament configured (one of eleven tokens; red and blue are merely the defaults). Where those colours appear on a scoreboard they are the record of a bout, not a design choice. So: don't restyle them, and don't hardcode them either. Resolve every fighter side through `sideStyle()` / `sideColorsFor()` from `@myclash/ui`. A surface that paints `corner-red` directly is lying to any organiser who chose green and purple.

The single recurring mark is the **FoilMark** (`packages/ui/src/components/FoilMark.tsx`): a 24×6 hairline glyph of a fencing foil's cross-guard, point left, handle right. It sits beneath section kickers and on empty states. It is the entire ornament budget of the system. Spend it there and nowhere else.

### Where the truth lives

**Token source of truth: `packages/ui/src/theme.css`.** Tailwind v4 `@theme`, plain and deliberately not `@theme inline`, so the generated utilities resolve through `var(--color-*)` and the runtime scopes can override them. The `colors:` in the front matter above are mirrored from that file and checked against it by `pnpm quality:design-drift`, in the base, dark and personal scopes; of each font stack it checks the first fallback family, and that every app defines the font variables.

**Nothing checks the rest of the front matter.** The type sizes and weights, `rounded`, `spacing` and every `components:` entry are a specification, not a mirror. Several `spacing` keys (`touch-min`, the gutters, the containers) have no variable in `theme.css` at all — they exist only as the Tailwind classes this file names — and where a `components:` entry and the built component disagree, the register below says so.

**There is no second token package.** `packages/design-tokens/` used to exist, called itself the "canonical source of truth", described a Cinzel + Inter design, and was imported by nothing. It was deleted on 2026-07-17. If you find a doc, comment or memory that points at it, that doc is stale — fix it.

**The executable contract is `/admin/design-system`** (`apps/web-admin/app/admin/design-system/page.tsx`) — the admin signature in one page, in real components. Code can rot against a markdown file; it cannot rot against a route. It is a partial contract: it renders `AdminPageHeader`, `StatusBadge`, `DataTable`, `Button`, `FormField` and `FoilMark`, and the palette. Everything else in the Components list below has no specimen there, and the hex labels beside its swatches are typed by hand ([D5](docs/design/known-deviations.md#d5--style-guide--component-retokenization-mostly-fixed)).

**Per-surface deltas:** `docs/design/{web-admin,web-public,web-staff,display-kiosk,marketing}.md`. Each states only what its surface changes.

**Where the code currently disagrees with this file: [`docs/design/known-deviations.md`](docs/design/known-deviations.md).** That register is a list of bugs, not a list of permissions. If you are about to copy an existing pattern, check it there first — the thing you are copying may be the thing we are removing.

## Colors

The palette is two inks on warm paper, plus a strictly-rationed vocabulary of signals.

**`primary` is an alias for `accent`.** The DESIGN.md format wants a token named `primary`, so the front matter provides one as a reference. It is not a second token. The live CSS variable is `--color-accent`; **`--color-primary` does not exist and must not be created.** `accent` is also the honest name: this colour is the second ink, used once per page. Calling it "primary" would imply it is the dominant colour, which is a licence to paint with it — the exact misuse the Do's and Don'ts forbid.

Colours fall into families, and the families have jurisdictions:

| Family          | Tokens                                                                           | Jurisdiction                                             |
| --------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Ink & paper** | `background`, `surface`, `foreground`, `foreground-secondary`, `muted`, `border` | Everything. The page is made of these.                   |
| **Accent**      | `accent`, `accent-hover`, `accent-foreground`                                    | The one live action on the page. Once.                   |
| **Status**      | `danger`, `success`, `warning`, `info`, `instructor`                             | Badges and alerts **only**. Never the page accent.       |
| **Strong**      | `strong`, `strong-foreground`, `strong-hover`                                    | A dark-neutral action — a slate button, a selected chip. |
| **Domain**      | `corner-red`, `corner-blue`                                                      | Corner **defaults**. Live colour: `sideStyle()`.         |
| **Stage**       | `stage`, `stage-foreground`                                                      | The chromeless projector surface only.                   |
| **Chart**       | `chart-1` … `chart-4`                                                            | Which line is which, on a chart. Never a status.         |
| **Gold**        | `gold`, `gold-text`                                                              | Placings and flourish.                                   |

### Gold is two tokens, and that is not an accident

`gold` (`#f59e0b`) is **medal ink** — fills, medals, ★ rating glyphs, icons, large display type. As _small text on a light surface_ it is **2.06:1**, so it must never be used that way. `gold-text` (`#92400e`, 6.79:1) exists for exactly that case.

They are not merged into one darker token because an amber dark enough to pass AA as text is a **warning** amber — `warning` is `#a24b08` and `warning-hover` is `#92400e`, the very value of `gold-text`. Merging would make gold indistinguishable from a warning and destroy the distinction this system is built on. The dark scope needs no split: gold is `#fbbf24` there and already clears AA, so `gold-text` points at the same value and a component can use `text-gold-text` on either surface and stay legible.

### Every colour pair here clears WCAG AA for text

That is a checked claim, not an aspiration — `pnpm design:lint` runs the contrast rule over the front matter, `theme-ink-contrast.test.ts` measures the pairs components actually put together (an ink on its own wash, a fill and the ink it brings), and the browser accessibility suite fails on an axe `color-contrast` finding on every page it visits, in all three apps. Two consequences worth knowing:

- **The four status inks are not palette steps** (`#be2121`, `#137337`, `#a24b08`, `#225bd7`). A chip or an alert writes the ink on a 10% or 15% wash of itself, and red-600 / green-700 / amber-700 / blue-600 were 3.67:1 to 4.50:1 there. One palette step darker would have landed `danger` on `accent`, `warning` on `gold-text` and `info` on the personal accent, so each is about 10% darker than its step, same hue. Before 2026-07-17 `success` and `warning` were green-600/amber-600, 3.30:1 and 3.19:1 under white.
- **The stage takes the dark scope for a status ink.** The projector sets no scope, so a bare `text-warning` there is the light page's amber on near-black. The two status elements of the stage — the protest chip and the Live wall's "behind" cell — set `data-theme="dark"` on themselves.
- **On dark, a bright chip takes dark ink.** The dark scope lightens every status hue so it reads as text on a dark surface — which makes it useless as a fill under _white_ text (white on dark `success` is 2.28:1). So the dark scope also flips `--color-*-foreground` to `#0f172a`. This is the same move `strong` already makes: the dark scope lightens it and inverts its foreground for the same reason. (The scope lightens `gold`, the corner defaults and the chart series too; none of those carries a foreground to flip.)

### The two scopes are orthogonal

This is the single most important structural fact about the colour system, and the one most likely to be got wrong.

```
[data-theme='dark']      → swaps the SURFACE   (background, surface, foreground, border, gold, statuses, strong, corners, chart)
[data-accent='personal'] → swaps the ACCENT    (accent, accent-hover)
```

`[data-theme='light']` is the surface switch's other position, not a third scope. The light values are the defaults on `:root`, which is enough while dark is only ever set at the top of a tree. A light region _nested inside_ a dark one needs a selector of its own to restore them — the staff app's chrome over its dark scoring pad is that case (`docs/design/web-staff.md`). The block restores every token the dark scope sets, and `theme-scope-parity.test.ts` holds the two lists equal. `pnpm quality:design-drift` does not read it.

They compose freely and neither implies the other. You can read this off the token list itself:

- **`accent` has no `dark-` twin** → the accent does not vary by surface.
- **`background` has no `-personal` twin** → the surface does not vary by accent.

`/me/*` is the proof: it renders **light content, with a blue accent, framed by a dark sidebar** — three facts produced by two independent switches. Any code that branches on "is it dark?" to decide an accent is wrong.

Note `strong` **inverts** across the surface scope: `#0f172a` on light, `#e2e8f0` on dark. It is a dark chip on a light page and a light chip on a dark page. It is the only token that does this.

### Event colour

**There isn't one, deliberately.** `/e/*` is governed by the same tokens as everything else, and the accent stays `#b91c1c` on every event. Migration 0086 retired the per-event colour pickers because they were write-only knobs — the variables they set were read by no component — and the unified design governs both apps from one set of tokens.

An event still looks like itself, through identity rather than palette: its logo, its hero image, and its tournaments' colours inside the subtree. An organisation's `brand_color` tints its cards on the public landing page.

Do not reintroduce a per-event tint by inlining `var(--event-*, …)` in a component. Nothing produces those variables, so the fallback becomes the shipped colour rather than a safety net — that shipped twice, as `#c0392b` and then as raw gold, and `pnpm quality:css-vars` now rejects the shape.

## Typography

Three faces, referenced indirectly, so a font swap is one edit. Their files are in the repo (`packages/ui/src/fonts/`, SIL Open Font License): a build asks no font server. Each app's layout loads the Latin file through `next/font/local`; the other subsets (latin-ext, Cyrillic, Greek, Vietnamese) are declared once, in `packages/ui/src/fonts/subsets.css`, under a family that opens each stack of `theme.css`:

| Face               | Role                                                                                                                    | Loaded as                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **Fraunces**       | Display — H1, H2, ruleset and league names. A variable serif with an `opsz` axis, so optical sizing is free. The voice. | `--font-fraunces` → `--font-display` |
| **Geist**          | Body, labels, tables, numbers. Distinctive but neutral; read fast and at an angle.                                      | `--font-geist` → `--font-body`       |
| **JetBrains Mono** | Codes, slugs, IDs.                                                                                                      | `--font-jetbrains` → `--font-mono`   |

The indirection has a failure mode worth naming: `theme.css` declares `--font-display: 'Fraunces Subsets', var(--font-fraunces), …, Georgia, serif`. An app that imports `theme.css` but never defines `--font-fraunces` produces **valid CSS with correct colours that silently renders in Georgia**. `pnpm quality:design-drift` asserts every app defines the font variables it references, because this shipped once already.

### The scale

| Level           | Classes                                                         | Use                      |
| --------------- | --------------------------------------------------------------- | ------------------------ |
| Page title (H1) | `font-display font-bold text-2xl sm:text-3xl text-foreground`   | **Exactly one per page** |
| Section (H2)    | `font-display font-semibold text-lg sm:text-xl text-foreground` | Section headers          |
| Subsection (H3) | `font-semibold text-base text-foreground`                       | Inside sections          |
| Eyebrow / label | `text-xs font-semibold uppercase tracking-wider text-muted`     | Kickers, field labels    |
| Body            | `text-sm text-foreground` (secondary: `text-muted`)             | Content                  |

Admin has a tighter eyebrow: `text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500`. **The label is the smallest text on screen; the input value is the loudest.** That pairing is what makes a form field read like an entry in a tournament programme rather than a row in an admin panel.

### The stage scale

The projector surfaces have a type scale of their own, and it is the only set of `--text-*` keys in `theme.css`: `--text-stage-score`, `-clock`, `-verdict`, `-name`, `-subtitle`, `-club`, `-row`, `-label` and `-meta`, used as `text-stage-score` and so on. Each is a `clamp()` built by one rule — the cap is the fixed size it replaced, the slope is the cap ÷ 19.2 in `vw` — so it resolves to exactly the old size on a 1920px projector and shrinks in a smaller window instead of overflowing its column. The score and the clock also cap against `vh`. They belong to the stage (`TVScoreboard`, `LiceWaitingDisplay`, the display wall, the presentation) and nowhere else: app chrome uses the table above. See [`docs/design/display-kiosk.md`](docs/design/display-kiosk.md).

The presentation of a final has five keys of its own: `--text-stage-vs`, `-hero`, `-title`, `-figure` and `-lead`. Same rule, with the size of the approved picture at 1920px as the cap, and each one caps against `vh`, since these scenes fill the screen. What is no text there (a photo's square, a margin) counts in `--stage-unit`, a hundredth of the largest 16:9 picture that the screen holds, 19.2px at most. The name of the presented Fighter or team, the initials and the VS are in the display face. The rest is in the body face, the Fighter's own text and the names inside a team included.

## Layout

Pick **exactly one** container width per page:

| Width            | When                                                        |
| ---------------- | ----------------------------------------------------------- |
| `max-w-[110rem]` | **Admin console** — dense tables and ledgers, desktop-first |
| `max-w-7xl`      | Landing / marketing hero + grids                            |
| `max-w-6xl`      | **Default content** — events, tournaments, listings, `/me`  |
| `max-w-2xl`      | Forms, single-column reading, detail                        |

Standard padding and centring: `mx-auto px-4 py-6 sm:px-6 lg:px-8`. The admin console pads a step
wider — `mx-auto max-w-[110rem] px-6 py-8 lg:px-8` — because it is the one surface built around
200-row tables rather than reading.

**The shell never pads.** `SuperAdminShell`, `OrganizerAdminShell` and `PublicPersonalShell` all
hand their content region out as a bare `flex-1`: horizontal space is the page's own business,
because a shell that padded would fight every full-bleed grid inside it. So every page opens its
own container. A page that forgets sits flush against the sidebar rail, and any header rule it
draws runs from edge to edge — which is exactly what `/admin/data-retention` shipped.
`apps/web-admin/src/components/admin-page-gutters.test.ts` reds when an admin page forgets.

Stacking layers are tokenized (`--z-index-*` in `theme.css`), because "which number is the drawer?" is not a question anyone should answer twice:

| Token         | Value | Layer                              |
| ------------- | ----- | ---------------------------------- |
| `z-raised`    | 10    | Lifted-in-flow elements            |
| `z-sticky`    | 20    | Sticky sub-headers                 |
| `z-header`    | 30    | Page header                        |
| `z-sidebar`   | 40    | Sidebars, drawers                  |
| `z-overlay`   | 50    | Modals, dialog backdrops, popovers |
| `z-skip-link` | 60    | The skip link, above everything    |

The unambiguous sites (dialog backdrops, shells, skip-links, sticky sub-headers — 39 uses on 2026-11-17, beside 60 bare numbers) use the named tokens. What stays on bare numbers is deliberate: a private stacking ladder like the schedule grid's (`z-10` time labels under `z-20` handles under `z-30` header cells) is self-contained and would only be *mis*described by the page-level names. So the mapping is not mechanical — `z-50` covers both a dialog backdrop and an inline dropdown, and a `z-30` can be a page header or a grid cell. Use the named tokens in new code; where an existing number is part of a local ladder, leave it. The deviations register lists what was intentionally left.

## Elevation & Depth

This is the shortest section on purpose.

**Paper, not glass.** Depth comes from a hairline (`border-border`) and a half-step of background (`background` → `surface`). That is the whole mechanism.

`shadow-sm` is the **ceiling**, not the starting point — it accounts for 194 of about 250 shadow usages in the codebase (2026-11-17), and that ratio is the design, not an accident. The 44 usages above the ceiling are a deviation, not a second tier ([D15](docs/design/known-deviations.md#d15--shadows-above-the-shadow-sm-ceiling)). There is no shadow token and there will not be one: a `--shadow-*` token would be an invitation to add shadows, and Tailwind inlines shadow values at build time anyway, so a shadow could never respond to the dark scope even if we wanted it to.

If a card needs a shadow to be legible, the layout underneath it is wrong.

## Shapes

Soft, but barely. The radius scale is Tailwind's; the _jurisdiction_ is ours:

| Radius                  | Jurisdiction                        |
| ----------------------- | ----------------------------------- |
| `rounded-md` (0.375rem) | Controls — buttons, inputs, selects |
| `rounded-lg` (0.5rem)   | Panels, dialogs                     |
| `rounded-xl` (0.75rem)  | Cards                               |
| `rounded-full`          | Pills — badges, chips, avatars      |

A button is `rounded-md`, with one exception: the choices of a row that wraps are chips, so pills. The row that picks a Tournament on the organiser's Event pages (`TournamentPills`) is one.

There are deliberately no semantic aliases (`rounded-control` and friends). Two names for one value is a migration nobody finishes; the convention above is already consistent in the code, so it is documented rather than tokenized.

The FoilMark is the only ornament. That is the budget.

A diagram that explains a choice is information, not ornament: it is drawn from the choice itself (so
it cannot disagree with it), in theme tokens through `currentColor`, and it names itself to a screen
reader. `FormatDiagram` (web-admin), the drawing of a Tournament's format on its card, is the one so
far; its specimen is at `/admin/design-system`.

## Components

Build from `@myclash/ui`. What each component is _for_ — the class lists live in the code, and seven of them have a rendered specimen at `/admin/design-system`:

- **`Button`** — `primary` is the accent-filled one live action. `strong` is the dark-neutral alternative when a page's accent is already spent. `danger` is destructive. `gold` is a flourish, not a CTA. `outline` is the quiet neutral action beside the content (Share), on tokens in both scopes. The component as built differs from this line: it has no `strong` variant, and it carries `secondary`, `ghost`, `back` and `cancel`, which nothing here specifies ([D18](docs/design/known-deviations.md#d18--button-and-the-field-are-not-built-as-specified), [D13](docs/design/known-deviations.md#d13--fixed-the-ghost-button-was-white-ink-on-light-pages)).
- **`Card`** — `surface` on `background`, hairline border, `rounded-xl`. The panel of the booklet.
- **`FormField`** — the light admin field: quiet 11px eyebrow label, loud value. The tournament-programme entry.
- **`ChoiceCards`** — a radio group drawn as `rounded-xl` cards, for a choice whose options each need a sentence (how a team bout runs). The picked card wears the accent border. A card that cannot be picked stays shown, closed, and says why under its sentence: hiding it would hide that the option exists. It lives in web-admin (`src/components/ChoiceCards.tsx`), not in `@myclash/ui`, whose root barrel ships to every app; it moves to a `@myclash/ui` subpath when a second app needs it.
- **`StatusBadge`** — the status chip, and the only one: there is no `Badge` component (a dark sibling existed and was deleted unused). Pick the colour with `semantic` (`pending`, `ready`, `live`, `paused`, `done`, `archived`, `danger`), which the per-domain mappers produce from a real status — `tournamentStatusSemantic`, `matchStatusSemantic`, `workshopStatusSemantic` and their siblings. The older `variant` prop still works and maps onto the same palette. `surface` is `light` by default and must be passed as `dark` on a dark region: the palette is chosen in JavaScript, so it cannot follow the `[data-theme]` cascade. `size` and `shape` cover the chips the code already drew by hand; `statusPillClass` gives the same classes to an element that cannot be a `StatusBadge`. Status inks only.
- **`DataTable`** — hairline separators, no header fill, small-caps muted header, `hover:bg-background`. A timetable, not a spreadsheet.
- **The cut line** — in the standings of a pool round with a cut, one table row under the last place that goes on: a 2px `border-accent` rule and a small accent caption ("Above the line: go on to round 2"), with "not final" in `text-muted` until the round is over. By Pool place, each Pool draws its own sure line, and the place shared between Pools says "some of these go on". When the next round has levels, the table draws one line per part, each saying where it leads ("Above the line: the Upper Pools of round 2", then "… the Lower Pools of round 2"). A table sorted or searched by the reader draws none: the line belongs to the ranking's order. Where it goes is one owner's, `cutMarks` (`@myclash/ui`); the row is one too, `CutLineRow` (`@myclash/ui`), which the admin Standings tab and the public standings both draw, each with its own words and cell padding (`dense` for the public table).
- **`AdminPageHeader`** — the signature: eyebrow in small-caps accent, FoilMark hairline beneath, H1 in Fraunces, subtitle in Geist.
- **`Modal` / `ConfirmDialog` / `PromptDialog`** — portal, focus trap, Escape. They take the accent of the page that opens them (`AccentScope`). Never `window.confirm`.
- **`EmptyState`** — every zero-state. Carries the FoilMark.
- **`TVScoreboard`** — the corners come from the tournament's configured `sideColors` via `sideColorsFor()`. Not yours to restyle, and not yours to hardcode.

The list above is the signature, not the inventory. The barrel (`packages/ui/src/index.ts`) also exports, and a new screen should reach for these before writing its own:

- **Controls and feedback** — `SegmentedTabs` (a tabbed list, with the count in the label), `Switch`, `ToastProvider` / `useToast`, `Skeleton`, `Spinner`, `Pill`, `Avatar`, `CollapsibleSection`, `HelpTooltip`, `StatusHelp`, `PasswordChecklist`, `CountryCombobox`, `ClubCombobox`.
- **Tables and ledgers** — `MetricCard`, `StatsGrid`, `BulkActionBar`, `RowActionButton`, `NameButton` (the name of a row that can be edited: it opens what its Edit button opens, ruling 1879), `SortableHeader`, `CsvExportMenu`.
- **Chrome** — `AuthPanel` (every sign-in page), `AuthSteps` and `AuthStepBar` (the steps of a sign-up, on its hero half and above its form), `NavIcon`, `LegalFooter`, `MaintenanceBanner`, `SimulatedTimeBadge` (shown only while a super admin runs the clock off real time), `FreshnessChip` (says when a live screen has stopped hearing from the server).
- **Domain** — `BracketView`, `MedalPodium`, `MatchTimeline`, `BoutFlowChart`, `RatingHistoryChart`, `PointValueBar` (the target-zone bar, one segment per point value, in the chart series colours), `LiceWaitingDisplay`, `TournamentColorDot`, `SkillBadge`, `EventKindBadge`, `AiKeysManager`.
- **`HandMark`** — a raised hand, the mark of a protest, on the pad's protest button, the TV chip and the Match history. It is an icon with a meaning, drawn in `currentColor`; the FoilMark is still the only ornament.
- **Screen hooks** — `useWakeLock`, `useFullscreen` and `useDisplayMirror`, for a pad or a projector that must stay awake, fill the screen and swap sides.
- **`@myclash/ui/scan`** — `useCameraScanner`, the camera QR scanner. It is a subpath on purpose: the root barrel ships to every app, and only the screens that scan should carry the decoder.
- **`@myclash/ui/presentation`** — `PresentationShow`, the presentation of a final's two Fighters or two teams on the big screen. A subpath for the same reason: only the TV screens load it.

## Do's and Don'ts

Every rule here is a **distinction**, not a taste. The Overview predicts most of a design; what remains are the domain facts about HEMA that no reference could guess.

### Colour

- **Do** spend the accent once per page, on the live action. Two inks; the red is scarce.
- **A shared card of a recap is a written exception to that rule** (ruling 1924). It is a poster that leaves MyClash as a picture: one flat colour for each card, and a number that fills it. A card may be all red. Each ground has one ink: `accent-foreground` on `accent`, `accent` on `background`, `background` on `foreground`, and for a medal `foreground` on `gold`, never white and never gold words. The colours are the tokens of the root of the page, also under `/me`, whose accent is blue. The page around the cards keeps the rule of one accent.
- **The picture of a finished bout is a poster too** (rulings 1952, 1953), and takes the same exception. With a story it is `background`, with the sentence and the line in `accent`; with none it is `accent`, with the score and the line in `accent-foreground`. The winner comes first, and the winner's line is the thicker one. In a draw both lines have one width. Its lines never wear the sides' colours, which are the Tournament's. The page around it keeps the rule of one accent: Play is its one accent. Nothing else takes this exception.
- **The glow behind the hero half of `AuthPanel` is a written exception** to "no glow" (operator, 2026-12-29): the red or blue accent and an amber, over the dark surface, on the sign-in pages alone. Nothing else takes this exception.
- **Don't** paint a page in a status colour. `danger` / `success` / `warning` / `info` are badge and alert inks. A rule book does not turn red because one bout was cancelled.
- **Do** use `gold` for placings and flourish — eyebrows, medals, a card's top rule.
- **Don't** use `gold` as a warning. It is medal ink. `warning` (`#a24b08`) is the warning; `gold` (`#f59e0b`) is a podium. Two ambers, and this is the easiest mistake in the system to make.
- **Don't** use `text-gold` for small text on a light surface — it is 2.06:1. That is what `gold-text` is for. On dark, either is fine.
- **Do** reach for `strong` when you need a dark-neutral action.
- **Don't** collapse `strong`, `accent` and `foreground` into "the dark one". Three tokens, three jobs — and on dark, `strong` **inverts** while `accent` does not move at all. Code that treats them as interchangeable breaks on exactly one surface, which is how it ships.
- **Don't** restyle the corners, and **don't** paint `corner-red` / `corner-blue` at a call site. The corner is rule semantics AND per-tournament data — resolve it with `sideStyle()` / `sideColorsFor()`. The raw tokens are the defaults those helpers fall back to, nothing more. Theme the chrome around a scoreboard; leave the corners to the organiser.
- **Don't** assume dark implies blue. The scopes are orthogonal (see Colors). `/me` is light content + blue accent + dark sidebar.
- **Don't** tint the accent per event. `/e/*` wears the same accent as every other page (see Event colour); these two lines used to say the opposite, a leftover of the tint that migration 0086 retired.
- **Do** carry an event's identity in its logo, its hero image and its tournaments' colours.
- **Don't** write a fixed ink on a fill the organiser picks. White cannot be read on a white, silver, yellow or gold tournament. A solid `accentClassFor(token)` fill takes `accentInkClassFor(token)`; a fill in a free hex takes `inkOnHex(hex)`.
- **Don't** write a raw hex in app code. The only hex lives in `packages/ui/src/theme.css`. **`#b91c1c` is the MyClash red** — it is `--color-accent`. Its shades are tokens too: `#991b1b` is `accent-hover`, `#be2121` is `danger`, `#dc2626` is `corner-red`. A fourth red, the legacy `#c0392b`, used to be loose in emails, PWA chrome and event pages; it was unified onto `#b91c1c` on 2026-07-17. If you are about to type `#c0392b`, you are copying something that was removed on purpose.

### Type

- **Do** put exactly one H1 on a page, in `font-display`.
- **Do** keep the label the smallest text on screen and the value the loudest.
- **Don't** drop `font-display` on dark pages. The serif is the voice; a dark page is still a page of the same booklet.
- **Don't** import `theme.css` without defining `--font-fraunces` / `--font-geist` / `--font-jetbrains`. You will get correct colours and Georgia.
- **Don't** ship a generic shadow-and-Inter card. Quoting `/admin/design-system`: _any PR that introduces a generic shadow-and-Inter card should fail review against what you see here._

### Depth and shape

- **Do** build depth from hairlines and a half-step of background.
- **Don't** exceed `shadow-sm`. Paper doesn't float.
- **Do** respect the radius jurisdiction: `md` controls, `lg` panels, `xl` cards, `full` pills.
- **Don't** add ornament beyond the FoilMark. A diagram that explains a choice is information, not
  ornament (`FormatDiagram`).

### Layout and motion

- **Do** pick exactly one container width, with `mx-auto px-4 py-6 sm:px-6 lg:px-8`.
- **Do** let every page open its own container. No shell pads its content region.
- **Do** use motion to show that something changed, never to decorate. Nothing loops, except a live dot, a loading placeholder and a spinner. Paper does not move by itself, but a scorer's hand does turn the number.
- **Do** put the new value on the screen at once: the answer is never late. A movement shows where the value came from, and nobody waits for it.
- **Don't** move anything before the surface's first read has landed. Every surface reads once after it opens, and a page that opens is still.
- **Don't** move a number that restarts, or a list that is replaced: a new round, a new duel and a piste's next bout are other things being counted. So a score that falls to 0 is drawn still (rulings 1814 and 1819).
- **Don't** move a catch-up. When more than three rows or cards arrive in one paint, as after a network gap, none of them enters (ruling 1817).
- **The presentation of a final on the big screen is a written exception to two of these rules** (ruling 1845): its lines come in one after the other, and more than three of them enter together. It is a scene that a person drives, not a value that changed. A press plays one step: the photo comes in and the lines rise; the photos travel, the blades meet and the VS is struck; the comparison comes in line by line. For two teams it is the same, with the logos in place of the photos and the Fighters as the lines. The other rules hold: no movement is longer than 420ms, a step has settled within 1.2s, and then nothing moves. "Back", the return to the scoreboard, and a screen that opens or comes back from a gap are still. Under "less motion" each step is drawn at once. Nothing else takes this exception.
- **The replay of a finished bout moves only by a press, and takes no exception.** Play starts it; it never starts by itself. One step comes every 800ms, or sooner in a long bout, and the whole never passes 15 seconds. Only the score slides, with the two ticks below. The line and the list show each step at once, and nothing on the page changes its place. Under "less motion" it still plays: the numbers change, and nothing slides.
- **Do** keep motion between 120–420ms and wrap every animation in a `prefers-reduced-motion` guard.
- **Do** put the class and the keyframe that a shared part plays in `packages/ui/src/motion.css`, which `theme.css` imports. An app's stylesheet holds only the motion of its own parts. A part writes the class name whole, never assembled from pieces: `pnpm quality:css-vars` reads the text.
- **Do** write `motion-safe:animate-pulse`, never `animate-pulse` alone. Under "less motion" a pulse stops and a spinner (`animate-spin`) keeps turning: a spinner says "working", a frozen ring says "broken". One pulse has a written exception (ruling 1818): the status dot of the clock on the scoring pad, which pulses while the clock runs. It is a `StatusBadge` with `pulsesInLessMotion`, and nothing else passes that prop.
- **In the staff app, windows, side panels, toasts and the selection bar appear at once** (ruling 1816). One rule in that app's stylesheet switches their entrances off, for the whole app, never part by part.
- **Don't** move anything between two pages, but for three openings: a live card of the Event's home, a Tournament card of the Event's home and a line of the fighter directory grow into the top block of their page (`OpensInto`, the public app). Only the tap on that card plays it: Back, a page opened by its address, and the page's content when it takes the place of its loading state are still. The page around the card changes at once. The loading state holds the top block's box at its place, so that the card has something to grow into. The movement stays under 300ms, so that the page's content does not wait for it.
- **Don't** tokenize the animation easing. The hand-written keyframes use the CSS keyword `ease-out` (`cubic-bezier(0,0,0.58,1)`); Tailwind's `--ease-out` is `cubic-bezier(0,0,0.2,1)`. They are different curves.

The shared animations, all in `packages/ui/src/motion.css`:

| Class                        | Job                                                                                                  | Length |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| `dialog-enter`               | The page behind a window or a side panel dims                                                        | 120ms  |
| `dialog-card-enter`          | A window fades in, rises 4px and grows to its size                                                   | 140ms  |
| `sheet-enter`                | A side panel slides in from the right                                                                | 180ms  |
| `toast-enter`                | A toast slides down into its place                                                                   | 180ms  |
| `bulk-bar-enter`             | The bar of the selected rows slides up when the first one is ticked                                  | 200ms  |
| `motion-tick-up`             | A score rises: the new number slides in from below (`ScoreNumeral`)                                  | 240ms  |
| `motion-tick-down`           | A score falls: the new number slides in from above (`ScoreNumeral`)                                  | 240ms  |
| `motion-enter`               | A new Exchange or a new live card fades in and rises 6px                                             | 240ms  |
| `motion-leave`               | A live card that left fades out, if no new card arrives in its list                                  | 240ms  |
| `motion-slide-in`            | A name that arrives on a bracket card slides in from the left                                        | 320ms  |
| `motion-stamp`               | The score of a bracket bout's new winner lands, a little larger first                                | 140ms  |
| `motion-open`                | A tapped card grows into the top block of the page that it opens                                     | 240ms  |
| `motion-present-left`        | Presentation: the photo or the logo of the side alone comes in from the left                         | 420ms  |
| `motion-present-right`       | The same, from the right                                                                             | 420ms  |
| `motion-present-rise`        | Presentation: a line rises, each after the one above it (`--present-delay`)                          | 300ms  |
| `motion-present-blade-left`  | Presentation: the blade of the left side cuts in from the edge to the middle                         | 380ms  |
| `motion-present-blade-right` | The same, from the right edge                                                                        | 380ms  |
| `motion-present-strike`      | Presentation: the VS is struck as the blades meet, 300ms after the press                             | 420ms  |
| `motion-present-travel`      | Presentation: a photo, its wash, a blade or the VS goes to its place in the next step (a transition) | 420ms  |

### Content

- **Don't** show a database id to a person. An organiser reads `custom-bed9d10f-a1b2c3` as broken UI, not as data. Render the human field: the display override, then the name, then a composed `given_name family_name` (`formatPersonName()` in `apps/api/src/modules/staff/lice-matches.ts`).
- **Do** load the name in the same query as the id. A payload that carries only `{ id, …Ids }` gets its names added on the server, not looked up again in the client.
- **Do** hand a component a resolved label, the way `SkillBadge` takes `label`, never an id for it to resolve.
- **Do** treat the raw id as the last link of the chain, there only so a screen is never blank. When it shows, the chain upstream is incomplete: fix the chain. The same holds for an id in a `title` or an `aria-label`.
