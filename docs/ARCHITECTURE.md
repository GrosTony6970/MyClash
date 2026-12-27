# MyClash — Architecture & Build Specification

> **Free, open-source platform for managing and publishing results of Historical European Martial Arts (HEMA) events.**
>
> This document is the master architectural reference for MyClash. It is written to be both human-readable and consumable by an AI coding agent (Claude Code, Cursor, Aider) as the project's anchor specification.
>
> **Companion docs:**
>
> - `myclash.md` (root) — functional/design understanding of the app (product-level).
> - `CLAUDE.md` (root) — the agent contract: hard rules, which docs are authoritative, workflow, verification.
> - `DESIGN.md` (root) — canonical UI design language.
> - `docs/ENGINEERING_LESSONS.md` — reusable rules distilled from past mistakes, by area.
>
> **Status:** Draft v1.4 · **Owner:** Project author · **License:** AGPL-3.0
> **Production domain:** `myclash.fr`

---

## Table of Contents

Every `##` section appears here. Sections are cited elsewhere by number (`§14`), so the numbering is
a contract: **renumber an existing section only after repointing every citation to it.** The
`bis`/`ter`/`quater` suffixes mark sections inserted after their neighbours were already cited —
ugly, but cheaper than renumbering. Append new sections at the end instead.

- [1. Project Overview](#1-project-overview)
- [2. Product Surfaces](#2-product-surfaces)
- [3. Tech Stack & Rationale](#3-tech-stack--rationale)
- [4. High-Level System Architecture](#4-high-level-system-architecture)
- [5. Data Model](#5-data-model)
- [6. TF_v1 Ruleset Specification](#6-tf_v1-ruleset-specification)
- [7. Scoring Engine & Ruleset Plugin System](#7-scoring-engine--ruleset-plugin-system)
- [7bis. Ruleset authoring, sharing and pinning](#7bis-ruleset-authoring-sharing-and-pinning)
- [8. Statistics Module](#8-statistics-module)
- [8bis. The League (cross-event standings)](#8bis-the-league-cross-event-standings)
- [9. Real-Time Architecture](#9-real-time-architecture)
- [10. Offline-First Scoring (PWA + IndexedDB)](#10-offline-first-scoring-pwa--indexeddb)
- [11. HEMA Ratings Integration](#11-hema-ratings-integration)
- [11bis. Workshops Module](#11bis-workshops-module)
- [11ter. Push Notifications](#11ter-push-notifications)
- [11quater. Pool Population & Referee Assignment](#11quater-pool-population--referee-assignment)
- [11sexies. Bracket Auto-Advance](#11sexies-bracket-auto-advance)
- [11quinquies. Following & Public Profiles](#11quinquies-following--public-profiles)
- [11septies. FightBook](#11septies-fightbook)
- [12. Authentication & Identity](#12-authentication--identity)
- [13. Per-Event Theming](#13-per-event-theming)
- [14. API Surface](#14-api-surface)
- [15. Frontend Routes](#15-frontend-routes)
- [16. Internationalization](#16-internationalization)
- [17. Deployment (Docker Compose + Traefik)](#17-deployment-docker-compose--traefik)
- [18. Repository Structure (Monorepo)](#18-repository-structure-monorepo)
- [19. Development Roadmap](#19-development-roadmap)
- [20. Conventions & Standards](#20-conventions--standards)
- [21. AI Coder Instructions](#21-ai-coder-instructions)
- [22. Open Questions / Future Work](#22-open-questions--future-work)
- [23. Referee Financial Compensation (T-1209)](#23-referee-financial-compensation-t-1209)
- [24. Event Schedule Planner (T-1210)](#24-event-schedule-planner-t-1210)
- [25. Live Schedule View (T-1211)](#25-live-schedule-view-t-1211)
- [26. AI Infrastructure (T-1212)](#26-ai-infrastructure-t-1212)
- [27. Event Photos](#27-event-photos)
- [28. MCP connector](#28-mcp-connector)
- [29. The presentation on the big screen](#29-the-presentation-on-the-big-screen)

---

## 1. Project Overview

### 1.1 Mission

MyClash is a free, open-source platform that lets any HEMA event organizer:

- Create and run tournaments end-to-end (registration → pools → eliminations → publication).
- Score matches at the piste (called **Lice**) with per-exchange granularity, even on flaky venue wifi.
- Publish live results, brackets, rankings, and rich post-event statistics.
- Offer a per-event public-facing experience (themed mini-app) for spectators and competitors.

It replaces the workflow people currently piece together with `hemaScorecard` + spreadsheets + static HTML pages (cf. `https://lyonamhe.fr/resultat_fal2026.html`).

### 1.2 Why this is not a clone of hemaScorecard

|              | hemaScorecard         | MyClash                                                                                         |
| ------------ | --------------------- | ----------------------------------------------------------------------------------------------- |
| Scoring      | Per-match final score | Per-exchange (every clean hit, afterblow, double captured)                                      |
| Statistics   | Pool standings only   | Full exchange-level analytics, target zones, double-rate evolution, "deep hunters" leaderboards |
| Public app   | None (HTML export)    | Per-event themed PWA with 3 personas (Competitor / Accompanist / Public)                        |
| Mobile       | Desktop-first         | Mobile-first PWA, installable                                                                   |
| Live         | Manual refresh        | Realtime broadcast (sub-second)                                                                 |
| Offline      | None                  | Scoring tablet works fully offline, syncs on reconnect                                          |
| Identity     | Per-event             | Global fighter profiles, linkable to HEMA Ratings                                               |
| Multi-tenant | Single-event install  | Platform with per-event theming                                                                 |

### 1.3 Constraints

- **Free for organizers and competitors.** No paywalled features.
- **Self-hostable.** Single `docker compose up`.
- **Open source.** Public Git repository.
- **No vendor lock-in.** Standard Postgres, no proprietary cloud services in the critical path.

---

## 2. Product Surfaces

MyClash is **five distinct surfaces** sharing one backend:

### 2.1 Public/Spectator App (PWA, mobile-first)

Per-event themed (logo, colors, history pages, club directory). Personas chosen during onboarding — **non-exclusive: a single user can be Competitor + Referee + Workshop Attendee simultaneously**. The "My Schedule" view aggregates whichever apply.

- **Competitor** — "my next match", "my pool standings", "my results", "where I need to be".
- **Referee** — today's assigned matches, my piste schedule. The on-piste tools planned here (start the clock, call a halt, call the scorekeeper) were never built: the clock and the cards are the scorekeeper's, on the pad.
- **Workshop Attendee** — selected workshops, capacity status, conflicts with my matches/refereeing.
- **Accompanist** — follow favorite fighters, live tracking on multiple Lices.
- **Public** — discover HEMA, event editorial, schedule, club directory.

The **"My Schedule"** view is the unified personal view (matches the beta companion app at `https://myfal.lyonamhe.fr/`). It overlays:

- My fights (as competitor)
- My refereeing assignments
- My selected workshops
- Conflict markers when any two overlap
- Day filter (Saturday/Sunday)
- "Focus on me" vs "Show all" toggle

**Installing it.** Android installs the public app from its manifest
(`apps/web-public/public/manifest.json`, linked by the root layout's metadata).
Installing it gives a home-screen icon and a window with no address bar. Chrome says an app can be installed
with ONE event, `beforeinstallprompt`, soon after load; an inline script
(`InstallOfferCapture`, `packages/ui/src/hooks/install-offer.ts`) keeps it
before React runs, and cancels Chrome's own bar, so the app's button is the
only ask. `InstallAppButton` shows while an offer is kept: here in the footer
of every page but the TV displays, on the staff app on its sign-in screen
(§10.4). Safari sends no such event, so an iPhone never sees the button.

**With no network** (rulings 1760 to 1762), the public app's worker (`apps/web-public/public/sw.js`, a plain
file with no build step) puts each address in one of three groups (`groupOf`):

| Group     | Pages                                                                                                                                                                                                                     | With no network                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| kept      | `/` (each tab an address of its own); an Event's home, Tournaments, a Tournament, its statistics, a team, both programmes, participants, Workshops, photos; the pass; "my schedule"; `/me/events/<slug>` and its schedule | The last whole copy, under "No network. This page is as it was at 10:42." |
| online    | Every other page, a new one included                                                                                                                                                                                      | The "No network" page (`app/offline`): why, Retry, what this phone holds  |
| untouched | The TV screens, `/oauth`, the services the host also serves                                                                                                                                                               | The browser's own                                                         |

`public-worker.pages.test.ts` names every `page.tsx` of the app and its group: a new page turns it red.

- **What is kept.** A page whose answer is good, came whole, holds the mark (`WholePage`), with every file it
  names. The status says nothing: an Event's pages stream, so an error answers 200 too. A server page draws the
  mark only when every one of its reads came: a loader that turns a failed read into nothing calls
  `readFailed()` (`src/lib/page-reads.ts`, one note per request through React's `cache`). A page reached by a
  tap brings Next's data, not a page, so `WholePage` asks the worker to read it once more, every 10 minutes at
  most: each is one more page for the server to draw.
- **When the copy shows** (ruling 1762). At once when the request fails, after 5 seconds when the page has not all
  come. The same for a tap: Next puts no limit on its data request, so with a copy on the phone the worker fails
  it after 5 seconds, and Next loads the address; a tap the reader turned away from (`tellPage`, by browser
  tab) goes on, or that load would pull him back. With no copy the phone waits. `/e/<slug>` leads to its home.
- **Live scores** (ruling 1761). A copy carries `data-kept-at` on `<html>`; `keptAt()`
  (`src/lib/kept-pages.ts`) reads it once, and is null after the first move. The banner (`KeptPageBanner`), the
  live block, the bracket and a team's bouts ask it, and show no live score until a read of the browser lands; a
  rule of `globals.css` hides them before any script runs. A Tournament's page brings its
  standings and its final ranking (`fetchFirstStandings`), so a copy holds them, frozen (ruling 1760); the browser
  reads them again as soon as it can. The other parts that read in the browser (the Pool matches, Swiss and
  Statistics tabs, a Swiss podium, the photos) keep no copy: they say that they could not load.
- **When a person leaves** (`forgetSchedules`, the one step): the pages, the stored passes and every `myclash:` key
  (the schedules, the list of her Events, the account, what she left open) go, in every tab; the privacy text, §9.1,
  names them. The worker starts a new round, so a page asked for
  before and landing after is shown and not kept. `thisPhoneIsOf` makes a departure of a sign-in made in another
  app. A sign-out waits 5 seconds at most for the alerts, then for the login, and leaves the page while that
  request goes on.
- **A sign-out with no network** leaves the login in the browser: only the server's answer takes it out. The browser
  notes that it is owed, and since when (`owed-note.ts` of `@myclash/api-client`), in a cookie that reaches as far as
  the login: `mc_signed_out` on the domain, because an account's login serves every app; `mc_guest_left` on the
  public app's host, as `mc_guest` is. `FinishSignOut` (`@myclash/ui`), in the root layout of
  the public app and of the organisers' app, holds every page but the TV screens until that login is ended: at a load,
  at a move, when the window is looked at again, and every 5 seconds (the sign-in forms are let go when the server
  fails: a sign-in there replaces that login). Meanwhile that page renews no login (`renewLogin`), and what reads `/me`
  ends with the page: `/me` renews too. The staff app does the same at its doors alone
  (`apps/web-staff/src/lib/finish-sign-out.ts`): the start page, the list of pistes, the desks and the sign-in. A piste's
  page and a bout's are never held, never loaded again and never ask. A door waits 5 seconds at most for each
  request, ends one whose time is up, and opens when the server is in trouble; it asks again behind the page, but not
  beside a PIN sign-in (`whileSigningIn`). The worker leaves `/me` and the two sign-outs to the page: a request the page
  gave up on went on there, and its answer still changed who was signed in. Its own
  "Sign that account out" notes a sign-out the server did not hear, and so does the "Log out" of a PIN session
  (`pin-sign-out.ts`, `mc_staff_left` on that host), which the doors of the staff app alone end, with no question to
  `/me`: the PIN sign-in on that host removes the note. Hits that were not
  sent then wait for the next sign-in. With no
  network at all the page shows. `/me` is asked first: it says how old the login is (`login_age_s`, from GoTrue's `amr`,
  which a renewal keeps), and one younger than the sign-out, made since in another app, stays.
- **Deploys and age.** The root layout registers `/sw.js?v=<commit served>` on every page but the TV screens
  (`WorkerRegistration`; nothing else does, and the alert settings wait for it). A new worker keeps the copies and
  their files. Once in its life each worker removes the pages of more than 7 days and the files no kept page needs,
  under a Web Lock that a page being kept shares. `v=dev` in development: that worker shows alerts and answers no
  request.

It is another worker than the staff app's (§10.4). `tests/e2e/75-public-no-network.spec.ts` cuts the network of a
production build.

Reference design: `DESIGN.md` at the repo root (the "Tournament Manual" language: Fraunces, Geist and JetBrains Mono, tokens in `packages/ui/src/theme.css`). It is **canonical**. The prototype HTML this line used to name (Cinzel + Inter) was deleted on 2026-08-06; only the marketing site still carries that older look (`docs/design/known-deviations.md`, D4). Beta companion app at `https://myfal.lyonamhe.fr/` is the reference for "My Schedule" interaction.

### 2.2 Scorekeeper App (PWA, tablet-first, offline-tolerant)

Used at each Lice by a designated scorekeeper. One device per Lice. Functions:

- View current match assignment (red vs blue, weapon, ruleset).
- Match clock: one primary button that reads Start, Pause, Resume, or Re-open once the bout has ended (`ScoringCenterControls.tsx`).
- Per-exchange entry: clean hit (red/blue, with the hit buttons the ruleset gives), afterblow (with retaliation value), double, no-exchange.
- Undo last entry (a hit or a card).
- End match → the server records the result.
- Scoring works offline; it queues exchanges to IndexedDB and syncs when the network returns. Re-open, clock Reset, Unlock, the presentation and the corrections drawer need the network, except the direct card in the drawer, which is queued like a hit.
- Presentation of a final's two sides on the big screen, step by step, before the Start (§29).

### 2.3 Organizer Admin (responsive web, desktop-first)

Per-organizer team. Functions:

- Create event, configure tournaments (weapon/category), select rulesets, configure theming.
- Register fighters (with link to global profile / HEMA Ratings).
- Generate pools (configurable seeding) and elimination brackets (single elim, double elim, swiss).
- Assign matches to Lices, manage piste schedule.
- Review and edit scores (with audit trail).
- Publish results, generate statistics page, export to HEMA Ratings format.

### 2.4 Super Admin (responsive web)

Platform-level admin (you). Functions:

- Approve and manage organizer accounts.
- Enable/disable organizers.
- Moderate global fighter profiles (merge duplicates, handle disputes).
- Manage rulesets (approve community-submitted rulesets).
- Platform-wide stats and monitoring.
- Feature flags.

### 2.5 Marketing Site (prerendered, apex domain)

`myclash.fr` — commercial landing page. **Astro 7**, prerendered to `dist/` and served by Caddy. It
imports no `@myclash/ui` and no `theme.css`, which is why it is still on the legacy design language
(see `docs/design/known-deviations.md`, D4). Content:

- Product pitch and feature overview.
- How-it-works flow.
- Donation / support section (HelloAsso link).
- Login CTA → `app.myclash.fr`.

App: `apps/web-marketing/` — Astro pages under `src/pages/`, built with `astro build` to `dist/`. Served by Caddy (`FROM caddy:2-alpine`, generated Caddyfile). No Next.js runtime. `/terms` and `/privacypolicy` must answer without a redirect — `LEGAL_POLICIES` in `packages/types/src/legal.ts` publishes those paths and `apps/web-marketing/test/site.test.mjs` asserts them.

---

## 3. Tech Stack & Rationale

### 3.1 Decisions

| Layer                         | Choice                                                                | Rationale                                                                                                                                                                                         |
| ----------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend (all PWAs)           | **Next.js 16** (App Router) + TypeScript + Tailwind 4 + `@myclash/ui` | SSR for fast public results pages; PWA support; mature ecosystem; TypeScript end-to-end. shadcn/ui was the plan and was never added: the components are our own, in `packages/ui`                 |
| Backend                       | **NestJS 12** + TypeScript                                            | Modular, opinionated, excellent for domain-rich apps; matches user preference. REST only: there is no WebSocket gateway, live updates are Supabase Realtime's                                     |
| Database                      | **PostgreSQL 17** (via Supabase)                                      | Deeply relational domain; `LISTEN/NOTIFY` for realtime; mature tooling; AGPL-friendly                                                                                                             |
| ORM                           | **None** — PostgREST + raw SQL                                        | Reads go through `SupabaseService`; migrations are hand-written SQL. A Drizzle mirror was carried until 2026-08 and deleted: nothing imported it and it had drifted from the SQL it described     |
| Realtime                      | **Supabase Realtime** (Phoenix Channels)                              | Postgres-native broadcast on row changes; zero glue code for the read-side                                                                                                                        |
| Auth                          | **Supabase Auth** (password, email magic link, Google OAuth)          | Self-hostable, JWT-based, integrates with Postgres RLS                                                                                                                                            |
| Object Storage                | **Supabase Storage** (S3-compatible), plus one S3 bucket apart        | Supabase Storage holds fighter photos, Event assets and Workshop pictures. Event photos sent by the public go to their own Scaleway bucket, reached by the API alone (§27)                        |
| Background jobs               | **BullMQ** (Redis-backed)                                             | Notifications, HEMA Ratings sync, the Event status ticker and archive, the TLS and runtime-health monitors, clean-ups; run by the `worker` container alone (its row in the container table below) |
| Cache + pub/sub               | **Redis 8**                                                           | BullMQ + L2 cache for ranking queries                                                                                                                                                             |
| Reverse proxy                 | **Traefik v3**                                                        | Automatic Let's Encrypt, label-based config, native Docker integration                                                                                                                            |
| Container                     | **Docker + Docker Compose**                                           | User requirement                                                                                                                                                                                  |
| Monorepo tool                 | **pnpm workspaces** + **Turborepo**                                   | Fast, simple, well-supported                                                                                                                                                                      |
| Client state                  | React state and context, fetches through `@myclash/api-client`        | TanStack Query + Zustand were the plan and are NOT dependencies of any app                                                                                                                        |
| Forms                         | Plain React forms + **Zod**                                           | Schema validation shared with backend. React Hook Form was the plan and is NOT a dependency                                                                                                       |
| Heavy compute                 | Main thread                                                           | Web Workers were the plan and are NOT implemented — no `new Worker(` and no Comlink anywhere in the repo                                                                                          |
| Local-first storage (scoring) | **IndexedDB** (via Dexie.js)                                          | Offline exchange queue                                                                                                                                                                            |
| Charts                        | Hand-drawn SVG components in `@myclash/ui`                            | Rating history, bout flow, the health trend. Recharts + D3 were the plan and are NOT dependencies                                                                                                 |
| Testing                       | **Vitest** (unit) + **Playwright** (E2E)                              | Modern, fast                                                                                                                                                                                      |
| CI/CD                         | **GitHub Actions**                                                    | Standard                                                                                                                                                                                          |

### 3.2 Why Supabase + NestJS together (not "one or the other")

- **Supabase** handles: auth, storage, realtime broadcast, the Postgres database itself.
- **NestJS** handles: business logic, ruleset engine, bracket generation, statistics aggregation, HEMA Ratings sync, complex transactions.

The Next.js frontends talk to **NestJS for mutations** and to **Supabase Realtime for live read-side subscriptions**. Reads can also go through NestJS for aggregation endpoints. This split keeps domain logic in the API while keeping realtime trivial. The exception is a decision that must read and write in one transaction: merging two fighters, settling a fighter's status, Swiss pairing, the press of a presentation and the FightBook asks are Postgres functions, held in CI by the database probes (`pnpm db:merge-probe`, `pnpm db:presentation-probe`, `pnpm db:fightbook-probe` and `pnpm db:fightbook-race-probe`; the status and Swiss functions inside `pnpm db:rls-probe`).

### 3.3 Frontend "multi-threading"

Two mechanisms, each addressing a different concern:

1. **Server Components (Next.js)** — public results pages render server-side, ship minimal JS.
2. **Realtime subscriptions** — the UI listens to Supabase Realtime channels per Lice / per match, pushing updates without polling.

Web Workers were the third and are not implemented; §3.1 records that. Heavy compute runs
server-side.

### 3.4 Motion

Five moments move on a live surface: a score and a new Exchange, a new order in the standings, a name
that advances on the bracket, a live card that comes or goes, and a card that opens into its page
(rulings 1801 to 1821). `DESIGN.md` ("Layout and motion") holds the rules and the table of the
animations. Everything has one owner, `packages/ui`:

- **The keyframes and their classes** are in `packages/ui/src/motion.css`, which `theme.css` imports, so
  an app that has the tokens has the motion. The staff app switches the entrances of windows, side
  panels and toasts off by one rule of its own stylesheet (ruling 1816).
- **What moved since the last paint** is a pure function (`packages/ui/src/motion/`), and four hooks
  carry the answers to React: `useTick` (did this number change, and which way), `useArrivals` (which
  ids are new), `useGlide` (from which place does each child come) and `useLinger` (which items have
  just left). Their memory is state adjusted during render, so the paint that shows a change also
  carries its movement. `ScoreNumeral` is the one numeral of a live score.

**A surface is still until it is armed.** Every surface reads once after it opens, and that read is not
a change. Each hook takes `armed`: true once the first read has landed. The bout's page and the bracket
are also armed when their live channel is subscribed, because with a healthy socket the bracket reads
nothing until something changes. A page shown from a copy with no network is never armed by that copy.
A read that fails does not arm.

**What stays still on purpose:** a number that restarts (a new bout, duel or round: `identity` changes,
or the number falls to 0), a list that is replaced, more than three arrivals in one paint (a catch-up
after a gap), and the scoring pad. With "less motion" the CSS rules do not exist, and the hooks that
move things by script (`useGlide`, `useLinger`) ask the device at the moment they would start.

**A card opens into its page** with React's `<ViewTransition>` (`OpensInto`, the public app), the one use of
the browser's view transitions. The pair plays only for a link that carries the transition type
`OPENING`: with the name alone it would also play when the content takes the place of the loading state.
React holds a page's content until a view transition ends, so the movement lasts 240 ms, inside the 300 ms
that React holds a page after its loading state in any case. The bout's page and the Tournament's page have a
`loading.tsx` of their own, in a route group (`(bout)`, `(tournament)`): without the group it would also
cover the pages under it, such as the bout's TV screen.

**The presentation of a final (§29) is a sixth moment, and a written exception** (ruling 1845): its lines come in
one after the other, and more than three enter together, because a person drives it. The other rules hold. A step
that goes up is a press, and moves (`advanceStep`, `packages/ui/src/presentation/step-motion.ts`). "Back", the
return to the scoreboard, a TV that opens and a TV back from a gap are still. The photos, their washes, the blades
and the VS stay the same elements from step to step (`PresentationStage`), so they travel by a CSS transition,
`motion-present-travel`. No movement is longer than 420 ms and a step has settled within 1.2 s: the delays are in
`packages/ui/src/presentation/timing.ts`, and `packages/ui/src/motion/lengths.test.ts` holds them equal to
`motion.css`. `tests/a11y/tv-presentation*.spec.ts` hold the behaviour.

**The gate** is `pnpm quality:css-vars` (`scripts/lib/motion-rules.mjs`): a class with no keyframe, a class
or a keyframe that nothing plays, a pulse with no guard, a movement outside the media query, and an app
that defines a shared keyframe again. It reads text, so a class name is written whole. It reads a class
whose rule sets `animation` or `animation-name`; `motion-open` sets only a length, so
`tests/a11y/motion-opens.spec.ts` holds that one, and `motion-present-travel` is a transition, so
`tests/a11y/tv-presentation.spec.ts` holds it. `tests/a11y/motion-*.spec.ts` hold the behaviour in
Chromium.

---

## 4. High-Level System Architecture

```
                           ┌────────────────────────────────┐
                           │            Traefik             │
                           │   (TLS, routing, Let's Enc.)   │
                           └─┬──────┬──────┬──────────┬─────┘
                             │      │      │          │
                  ┌──────────▼──┐ ┌─▼────┐ ┌─▼──────┐ ┌─▼─────────┐
                  │  Next.js    │ │ Next │ │ Next   │ │ Supabase  │
                  │  (Public/   │ │ (Sco-│ │ (Admin │ │ (Auth,    │
                  │  Spectator) │ │ ring)│ │ + Super│ │ Storage,  │
                  │             │ │      │ │ Admin) │ │ Realtime) │
                  └──────────┬──┘ └─┬────┘ └─┬──────┘ └─┬─────────┘
                             │      │        │           │
                             └──────┴────┬───┴───────────┘
                                         │
                                  ┌──────▼─────────┐
                                  │    NestJS API  │
                                  │     (REST)     │
                                  └──────┬─────────┘
                                         │
                       ┌─────────────────┼─────────────────┐
                       │                 │                 │
                ┌──────▼──────┐   ┌──────▼──────┐   ┌──────▼──────┐
                │  PostgreSQL │   │    Redis    │   │ HEMA Ratings│
                │  (Supabase) │   │ (cache+jobs)│   │ (pull-only) │
                └─────────────┘   └─────────────┘   └─────────────┘
```

### 4.1 Service responsibilities

| Service             | Responsibility                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `web-public`        | Public/Spectator + Competitor PWA. SSR public pages (`/e/[eventSlug]/...`).                                                                                                                                                                                                                                                                                                                |
| `web-staff`         | Scorekeeper PWA. Heavily client-side, IndexedDB-backed.                                                                                                                                                                                                                                                                                                                                    |
| `web-admin`         | Organizer Admin + Super Admin SPA-like experience.                                                                                                                                                                                                                                                                                                                                         |
| `web-marketing`     | Astro, prerendered and served by Caddy — `myclash.fr` apex landing page.                                                                                                                                                                                                                                                                                                                   |
| `api`               | NestJS — domain logic, REST, BullMQ producer.                                                                                                                                                                                                                                                                                                                                              |
| `worker`            | The api image started with `--worker`: every BullMQ consumer (the ten queues: notifications, HEMA Ratings sync, Event status ticker, Event archive, data quality, TLS and runtime-health monitors, data retention, photo clean-up, spar-request expiry) and two scans: the auto-lock, and the names that entered a bout. Serves `/health` alone, on 127.0.0.1. The `api` runs no consumer. |
| `db`                | Postgres 17 from the Supabase image (`supabase/postgres:17.12.0.012`), with the Supabase init scripts.                                                                                                                                                                                                                                                                                     |
| `redis`             | Redis 8 — cache + BullMQ queue + pub/sub. 512 MB max, appendonly.                                                                                                                                                                                                                                                                                                                          |
| `supabase-auth`     | GoTrue — password, email magic link and Google OAuth, JWT-based session.                                                                                                                                                                                                                                                                                                                   |
| `supabase-realtime` | Phoenix Channels broadcasting Postgres row changes to subscribers.                                                                                                                                                                                                                                                                                                                         |
| `supabase-storage`  | S3-compatible object storage for fighter photos, Event assets and Workshop pictures. Event photos are not here: they have their own bucket (§27).                                                                                                                                                                                                                                          |
| `supabase-rest`     | PostgREST over the public schema, served at `/rest/v1`.                                                                                                                                                                                                                                                                                                                                    |
| `traefik`           | Reverse proxy + TLS termination (Let's Encrypt). Routes by hostname to every public-facing service.                                                                                                                                                                                                                                                                                        |
| `ops-runner`        | Bearer-authed sidecar with `/var/run/docker.sock` mounted. Backups, restore, container lifecycle. See §17.4.                                                                                                                                                                                                                                                                               |

**The worker's own rules.** Its night jobs run on UTC (`workers/cron-zone.ts` `utcCron`, ruling
829). The system page's queue tile counts each queue's consumers; a queue read at 0 is read again
once, ~3 s later, and turns red only if it is still 0 (ruling 840). Each Redis-backed read gives
up after 5 s (`common/bounded-call.ts`, ruling 842): the Redis read or a queue's job counts make their
tile "Redis did not answer in time"; a consumer read shows "Consumers cannot be read". From the stop signal
on, the worker is stopping (`common/graceful-stop.ts` `isStopping`): the health monitor runs no
check then, so it sends no alarm (a draining worker would read its own queues as unworked). The auto-lock scan (`modules/matches/match-auto-lock.service.ts`, every 60 s)
locks a finished Pool, or a whole finished non-pool phase, once the Tournament's delay has passed
since its last write. It reads page by page (`READ_PAGE`: a row cap of the server would lose nothing), skips Events
that are over (completed or archived: their results are frozen, ruling 841), runs one scan at a
time, logs a lock the database refuses and goes on, and a stop waits for the scan (ruling 831): read
as "the scan ends after the lock in progress", the wait capped at 30 s (`SCAN_STOP_WAIT_MS`, `common/timed-scan.ts`).
The second scan (`modules/referees/name-arrivals.service.ts`, every 5 s) replaces a referee whose name
entered a bout (§11quater.2) by the same rules: one at a time, and a stop waits for the duty in progress.
CI's start check (`scripts/check-api-boot.mjs`) reads both scans' lines in the worker and neither in the API.

> The three frontends could be a single Next.js app with route-based feature flags. **Decision: keep them as three apps in the monorepo**, sharing UI components via a `packages/ui` workspace. This isolates the scoring app (offline-first, very different UX) and the admin app (heavier, desktop-first) from the lean public PWA.
>
> Neither stack includes Kong. Earlier Supabase self-hosting setups used Kong as an API gateway; MyClash fronts every Supabase service directly through Traefik labels in **both** production and local dev. Kong was removed from the dev compose along with `infra/supabase/kong.yml`, so dev now exercises the same edge path that serves production.

---

## 5. Data Model

### 5.1 Core entities (ER overview)

The competition chain runs **organization → event → tournament → phase → match → exchange**. An `event`
is the real-world gathering ("Dijon Open 2026"); a `tournament` is one weapon × category bracket inside
it ("Longsword Open"). Relationships below are the actual foreign keys — see
`packages/db/migrations/0001_init.sql`.

```mermaid
erDiagram
  organizations ||--o{ events : hosts
  organizations ||--o{ organization_members : "admins"
  events ||--o{ tournaments : contains
  events ||--o{ persons : "event-scoped roster"
  events ||--o{ lices : "pistes"
  tournaments ||--o{ phases : "pool / elimination"
  tournaments ||--o{ registrations : "entry list"
  phases ||--o{ pools : "pool phase"
  phases ||--o{ bracket_slots : "elimination phase"
  phases ||--o{ matches : schedules
  pools ||--o{ pool_members : seats
  pools |o--o{ matches : "pool bouts"
  matches ||--o{ exchanges : "atomic scoring unit"
  matches ||--o{ match_events : "timeline"
  matches }o--|| lices : "assigned piste"
  registrations }o--|| persons : "who is entered"
  registrations }o--o| global_persons : "cross-event identity"
  pool_members }o--|| registrations : "seats"
  persons }o--o| global_persons : "deduped at import"
  persons }o--o| clubs : "affiliation"
  tournaments }o--o| custom_rulesets : "pinned by (code, version)"
```

Three relationships are easy to get wrong, so they are worth stating explicitly:

- **`persons` vs `global_persons`.** `persons` is the organizer-created roster row, scoped to **one
  event**. `global_persons` is the cross-event identity a person is deduplicated onto at import. The FK
  is `persons.global_person_id` — migration `0023` renamed both the table (`fighters` →
  `global_persons`) and this column (`global_fighter_id` → `global_person_id`,
  `0023_global_persons.sql:37`). A `global_fighter_id` anywhere in code or docs predates that
  migration and is wrong. When nobody picks the identity (an explicit link, the import's link
  decision and a promotion pick it), one resolver decides which one a roster row lands on
  (`GlobalPersonResolverService`, tiers in its docstring). Every tier, the import's candidates (preview
  and commit) and an organiser's own pick link a LIVE profile only (`applyReachable`): the entry of a
  person whose profile is erased, deleted or merged away gets a new visible one, when nobody picked
  (operator ruling 1272). The lists a profile is picked from hold live profiles only. A picked one that
  is not live any more (`fighters/live-profile.ts`) is refused and nothing is written: a 409
  `profile_not_live` on the roster's add and on the link of a Workshop booking, and a row of the roster
  import that asks for one is not saved, with that reason. A super admin's edit of a profile that is not
  live is a 404 of the same code, the import of Global Profiles neither offers nor overwrites one, and
  no merge goes into one. An entry already linked is not moved. The resolver's email tier links only a
  profile that has the SAME NAME as the row (operator ruling 211): an email alone proves nothing, so a typo or a
  brother at the family address gets a profile of his own, minted without that email. His next
  roster row finds that profile again through the rows already on it: the same email and the same
  name (ruling 211a). A HEMA Ratings number is read the same way (ruling 1270): it is public, so a
  Fighter can type another's on her own profile. It links the live profile of that number only when
  the names match, at the import's "is this the same fighter?" too; otherwise the next tiers are
  asked, a minted profile leaves the number out, and the next roster row of that number and name
  finds it through the rows. The cost: a Fighter whose name changed is not found by her number alone
  and gets a second profile, which an admin merge joins. A failed read of these tiers throws: it used
  to mint a second profile. The import then saves the row without one, and says so (§12.8, ruling 1273). The sign-in reads names too (ruling 218,
  `apps/api/src/modules/auth/roster-names-of-address.ts`): it gives an account the unclaimed profile
  that carries its email only when no roster row of that email has another name than the profile.
  Otherwise it gives nothing, and the person claims a profile from their page. Its limit: when the
  mistyped row is the only roster row of that email, the profile minted from it is still given.
- **A match hangs off a phase, not off a pool.** `matches.phase_id` is `NOT NULL` while `pool_id` and
  `bracket_slot_id` are both nullable — a pool bout carries `pool_id`, an elimination bout carries
  `bracket_slot_id`. Note `phase_id` has no FK constraint, only the `NOT NULL`.
- **The ruleset is a pin, not a join.** `tournaments` stores `ruleset_code` + `ruleset_version` as a
  _pointer_ resolved at read time, not a foreign key. That choice has real consequences — see §7bis.

### 5.2 Tables

**The schema is `packages/db/migrations/`** — numbered, checksummed raw SQL, applied by
`packages/db/scripts/migrate.mjs`. There is no ORM and no schema mirror: `packages/db/src/index.ts` records
why the Drizzle one was deleted, and `packages/db/src/index.ts:1-22` is worth reading before
anyone proposes reintroducing it.

The section that stood here was 365 lines of hand-copied `CREATE TABLE` covering about 25 of
the ~130 tables, labelled by its own closing paragraph as predating "several shipped feature
waves", and pointing at a directory that no longer exists. It is not restated. To read a table,
read its migration; to see the shape the tests hold, read
`apps/api/src/common/testing/migration-schema.ts`, which replays the migrations.

Whole families that a route- or table-listing will not tell you about: venues and their areas
and lices; event arrivals, gear checks, passes and feedback; match forfeits and penalties with
their own versioned rulesets; Swiss rounds and entrants; leagues and cross-event standings;
directory groups; the AI provider/usage/budget tables; runtime health samples; and the privacy
surface — legal acceptances, retention settings, erasure log, deletion requests.

What is **not** derivable from the DDL, and so belongs here:

- **A match hangs off a phase, not a pool.** `matches.phase_id` is `NOT NULL` while `pool_id`
  and `bracket_slot_id` are both nullable — a pool bout carries `pool_id`, an elimination bout
  carries `bracket_slot_id`. `phase_id` has no FK constraint, only the `NOT NULL`.
- **The ruleset is a pin, not a join.** `tournaments` stores `ruleset_code` + `ruleset_version`
  as a pointer resolved at read time. Consequences in §7bis.
- **RLS is the anonymous read boundary; privilege is every other boundary.** Without RLS a table
  is world-readable — PostgREST exposes `public` as `anon`; with RLS and no policy, nobody reads it
  through PostgREST. Views and functions bypass RLS: an
  unpinned view runs as its `BYPASSRLS` owner, so a view over a policed table is still a hole.
  Only the API writes, as the service role: since migration `0247` neither `anon` nor
  `authenticated` holds INSERT, UPDATE or DELETE on any relation of `public`, no policy lets them
  write, and the default privileges give a new table no web write either (RLS probe check 20).
  A signed-in reader reads through the API too: since `0273` `authenticated` holds no SELECT on
  any relation of `public`, now or on a new table, and no policy serves it alone (check 22). No
  table read as a signed-in user reaches the RLS helpers (the loop once filed as ruling 228): one
  signed-in socket on the live channel used to stop every viewer's updates, since Realtime checks
  all subscribers in one shared poll. Since `0274` every rule is a read rule, and every role it
  names can run it (check 23). `0274` also dropped the 36 rules no reader could pass, four of the
  five helper loops with them: those were found by reading each rule, not by a check, and are
  pinned by name (`packages/db/test/dead-read-rules-dropped.test.ts`). A new rule no reader can
  pass is caught only by reading it. Web read grants go to `anon` only; `0002`'s promise
  "authenticated → scoped by org membership" is history. Fighter profiles (`global_persons`) are API-only for both web roles
  since `0272` (check 21). **Functions too** (`0275`, check 24): `anon` runs only the helpers its
  read rules need, `authenticated` and PUBLIC run nothing in `public`, and a new function or
  sequence that `postgres` or `supabase_admin` makes in `public` starts closed. For the functions
  those two make, PUBLIC's default stays only in `realtime`, for Realtime's own functions (ruling
  838). A read rule that calls a NEW helper grants it to `anon` by name.
- **A Fighter's medals, clubs and weapons are each replaced whole.** The profile's Save writes the
  profile's own fields first, then each list it was sent. Each list has a database function
  (`replace_fighter_manual_medals`, `replace_fighter_clubs`, `replace_fighter_weapons`, `0343`). In
  one transaction it takes the old list off and puts the new one in, so a refused row leaves the
  saved list as it was. It locks the profile's row first: two Saves of one Fighter wait for each
  other, and the last list stands alone. The whole Save is not one transaction: a list can fail after
  the fields are saved. Both CSV imports save weapons through the same function. The Fighter's own
  page sends every list back on Save, so a list that cannot be read fails that page. The public
  profile shows that list empty.
- **A side of a Match is a Registration or a Team** (ADR-022). `tournaments.entrant_kind` is
  `individual` (the default) or `team`, and `tournaments.team_default_size` pre-fills the size of a
  new team. The kind changes only while the Tournament holds no entrant (its read's
  `entrant_count`) and has no phase (ruling 1101, migration 0289; the settings page reads no phase,
  so the save's refusal says it). The database refuses the rest and the API answers 409
  `entrant_kind_settled`, `kind_locked_by_phase` or `entrant_kind_mismatch`
  (`common/entrant-kind-refusal.ts`). A phase's insert holds its Tournament FOR SHARE, so a change
  of kind running beside it waits and then sees it (0289's race). The same insert refuses a double
  elimination or Swiss phase on a team Tournament, so a switch to team that lands after the API's
  own check still keeps one out; the API answers 409 `team_tournament_not_supported` (0290,
  `phase_fits_entrant_kind`, rulings 1108 and 1117). A team Tournament has no
  waitlist and takes no forfeit rules (ruling 972); a save checks both against the kind in force
  (`events/tournament-kind.ts`). `teams` holds the team of one team Tournament, and its `size` (1 to 10) bounds the
  team's numbered Slots. A team's optional `logo_url` (0283) is stored as a Tournament's logo; an
  Event archive carries the file, a Tournament archive keeps the link (ruling 975). The teams
  module (`modules/teams/`, routes `tournaments/:tournamentId/teams/…`) lists, creates, saves,
  deletes and gives a logo to a team, and takes it out and brings it back (slice 8, "A team can be
  out of its Tournament" below); it holds every team id to the Tournament of the URL (404
  otherwise), slugs the name (`-2` on a collision, `team-N` for a name too short), counts the
  teams still in against `max_participants` (an out team frees its place, ruling 1366;
  `teamsUnderCap`, `apps/api/src/modules/teams/team-cap.ts`), and answers 409 `tournament_full`,
  `team_name_taken`, `team_size_locked` (a bout of the team was fought), `team_in_bouts` (a
  delete while a bout names the team) and `team_back_full` (a Bring back while the teams still in
  fill the cap). `team_slots` holds both its numbered Slots, each with an optional Person
  of the Event, and its Reserves, each with a Person and no number. The database bounds `size`
  only; the API checks a team's Slots against it in slice 1b. Ten columns beside the
  Registration links give each its team twin: the Pool seat, the two bracket slots, the two sides
  and the winner of a Match, a card, the forfeiting side and the winning side of a forfeit, and a protest, with a check "a
  Registration or a Team, never both". The Registration links keep their names, because they hold
  Registrations. Code that compares sides compares one side key that is never empty, not the two
  columns; the readers that do not yet are listed in `scripts/side-readers-ledger.json` (gate
  `quality:side-readers`).
- **A team Match runs as one unit** (slice 1b-2). A card, a protest and a forfeit name exactly
  one side, a Registration or a team. On the wire they send one of `registrationId` / `teamId`,
  and a forfeit one of `forfeitingRegistrationId` / `forfeitingTeamId`. The DTOs refuse both and
  neither (`apps/api/src/modules/penalties/dto/penalties.dto.ts`,
  `apps/api/src/modules/protests/dto/protests.dto.ts`,
  `apps/api/src/modules/matches/dto/matches.dto.ts`). Each door reads the side its body names,
  and judges it a side of this bout by key and kind, through one owner
  (`apps/api/src/modules/matches/named-side.ts`). The row keeps the side in the column of
  its kind (`apps/api/src/modules/penalties/card-side.ts`,
  `apps/api/src/modules/matches/forfeit-side.ts`). A team black card ends this Match only
  (ruling 972). It runs the team forfeit (`apps/api/src/modules/penalties/team-black-card.ts`)
  under the penalty ruleset's own forfeit rules (`teamForfeitRules`,
  `apps/api/src/modules/penalties/forfeit-rules-in-force.ts`). It adds to no Tournament count,
  opens no review and sets no Fighter status. A team's card count starts fresh every Match
  (ruling 976, `ladderScopeOf` in `card-side.ts`). A team forfeit settles no status: a team's out
  status is the organiser's hand alone (below). So a team forfeit hands its bout to the
  completion owner itself, and its take-back puts the bout back
  (`apps/api/src/modules/matches/match-forfeits.service.ts`). Every winner the engine or a forfeit
  decides is written on the bout through `winnerColumns`
  (`apps/api/src/modules/matches/winner-columns.ts`): a Fighter wins into
  `winner_registration_id`, a team into `winner_team_id`. A take-back restores the snapshot's two
  winner columns as they were (`restoreMatchState`, `apps/api/src/modules/matches/fighter-bouts.ts`).
  The automatic forfeit record of a status is written by one owner for a Fighter and a team
  (`apps/api/src/modules/matches/out-bouts.ts`): a Fighter's names its two Registration columns, as
  before teams, and a team's names both kinds of each side (`forfeitSideColumns`). The pad queues
  a card or a protest by side (`QueuedSide`, `apps/web-staff/src/offline/queued-side.ts`). The
  queued row gains a `teamId` that is not indexed, so the Dexie version does not change. The TV (its
  scoreboard and its card between bouts), the public bout page, the pad's header and its tiles,
  the pad's result headline and piste cards, and the live board line put a team's colour chip
  before its name (`TeamChip`, `packages/ui/src/components/team-chip.tsx`); tight lists (Pool
  lists, standings) draw the chip (`TournamentColorDot`) themselves. The TV and the
  public bout page show a team's logo where a Fighter's photo sits.
- **A team Tournament finishes in a bracket** (slice 1c-1). It runs its Pools, then a single
  elimination bracket, and ends with a champion, a podium and a final ranking of teams. A bracket
  writer names both columns of a side and puts the entrant in the column of the Tournament's kind
  (`seatColumns`, `apps/api/src/modules/phases/seat-columns.ts`). The bracket reads send each side
  as a typed wire side (`apps/api/src/modules/matches/bracket-slot-sides.ts`). The final ranking
  keys every entrant by its side key, so a team bracket ranks its teams
  (`packages/types/src/final-ranking-core.ts`). A team's seed sets the bracket order only (ruling
  982, `apps/api/src/modules/phases/team-bracket-ranking.ts`). A Fighter's seed does the same since
  ruling 1103: seeded first by seed, then the unseeded, bib then id breaking ties, ranked 1..N
  (`rankBySeed`, `packages/rules/src/results/r1-ranking.ts`). Seeding `by-rating` ranks the teams
  by their rating, the unrated last, ties in seed order (`rankTeamsByRating`, ruling 1109; the
  rating is under "Pools of teams"). Every ranking (by Pool rank, rating, draw or seed) ranks the
  out entrants too, then seats or replaces each by ruling 1364 ("A team can be out of its
  Tournament" below). A team Tournament refuses two things when its bracket is
  generated, each with a named 409. Seeding `by-swiss-rank` answers
  `team_tournament_not_supported`. A double elimination bracket answers
  `team_tournament_not_supported` too (`apps/api/src/common/entrant-kind-refusal.ts`). A League
  takes individual Tournaments only (rulings 729, 981). Migration `0288` refuses a live League
  link to a team Tournament (`league_link_individual_only`). It also refuses the switch to team
  while a live link exists (`league_link_blocks_team`). The League doors refuse first, with the
  same named 409 (`team_tournament_league`). The HEMA Ratings export leaves a team Tournament out
  and names it in its answer (`apps/api/src/modules/exports/exports.service.ts`).
- **A team can be out of its Tournament** (slice 8, migration 0308; rulings 1337-1351, 1354,
  1363-1367, 1369, 1370. Rulings 1352, 1353, 1355's bye part and 1356-1362 are withdrawn by 1364,
  and 1368 by 1370: no bye is built). `teams.out_status` is null while the team is in, else
  `withdrawn` or `disqualified` (ruling 1341). `teams.out_since` holds the start of the current
  spell out; a check ties it to the status (`teams_out_since_follows_status`). The organiser's
  hand is the only cause (ruling 1338): a forfeit or a black card never puts a team out (ruling 972
  stands), and
  `apps/api/src/modules/matches/fighter-status.service.ts` and migration 0240 have no team path. The
  words are `@myclash/types/team-out`; `teamOutStatusOf` reads a stored value, and anything but the
  two words reads as in. The database filters (`out_status is null`) read any other value as out;
  the check `teams_out_status_known` allows only the two words, so both readings agree. A Take out
  that lands between the read and the seat write of "add a team to a Pool" seats a team that is
  out, as the same window does for a Fighter (`addPoolTeam`, `phases.service.ts`). The follow
  after the write then forfeits the new bouts of that team ("Every writer of Pool bouts" below).
  This is not the bracket's "out" of a team that lost (ruling 1275, "Her bracket ends when her
  team is out" below).
  - **The door**: `PATCH tournaments/:tournamentId/teams/:teamId/out`, body
    `{ outStatus, expected }`. `outStatus` null brings the team back; `expected` is the status the
    screen read. `TeamStatusService.setOut` (`apps/api/src/modules/teams/team-status.service.ts`)
    refuses in this order, and writes nothing before the last refusal: a caller who is not an editor
    of the Event's organisation (the controller); a team of another Tournament (404); an Event that
    is over, 409 `event_results_frozen`, unless the caller is a super admin, as for a Fighter's
    hand; forfeit rules of the penalty ruleset that do not parse, 409 `forfeit_rules_invalid`; a
    stored status that is not `expected`, or is already the one asked, 409 `team_status_changed`
    (the screen reads the list again); a Bring back while the teams still in fill
    `max_participants`, 409 `team_back_full` (ruling 1366); the other word while the team is out,
    409 `team_out_switch` (no direct switch: Bring back, then Take out); a Take out while a Match of
    the team is running or paused, 409 `team_withdraw_bout_running` (ruling 1344; a Bring back is
    not refused for it). Then one update writes the status only where it is still `expected`: of two
    presses at once, the second finds no row and gets `team_status_changed`. The audit row
    (`tournament.team.out`; the team's name, from, to) is written right after the status write, best
    effort, because `teams` keeps no "who".
  - **The follow.** The team's Pool Matches follow its status until a read of the status after them
    finds it as the pass did (at most three passes, else a 5xx). Out: each scheduled Pool Match of
    the team is forfeited at once (`takeOutBouts` of `apps/api/src/modules/matches/out-bouts.ts`,
    the bout half shared with the Fighter's reconcile), except a Match whose status forfeit an
    organiser voided by hand in this spell out. A paused Match is not forfeited (Race 5). The record
    has `auto_created` true and the reason `voluntary` (Withdrawn) or `conduct_violation`
    (Disqualified). The penalty ruleset's forfeit rule for that reason gives the outcome and the
    score (`teamForfeitRules`), a draw included (ruling 1345). In: each live automatic record of the
    team is voided, and its Match is put back unfought (`bringBackRecords`), except a Match in play
    or fought again since. Then each out team on a Match put back forfeits it. The undo is taken even
    after the bracket started (ruling 1346): the Pool Matches come back, and the bracket stays as it
    is. Last, the completion owner gets each Match put back and one forfeited Match per Pool phase,
    so the last forfeit closes the Pool and can fill the bracket (ruling 109). The status forfeits
    no bracket Match: the organiser forfeits it by hand (ruling 1340). A press cut short after the
    status write leaves the team out with Matches not forfeited. No retry repairs it (the same press
    is refused as stale): the organiser presses Bring back, then Take out. When the Tournament is
    full (another team took the freed place), Bring back is refused `team_back_full` (ruling 1366):
    raise its maximum, or take another team out, first. Bring back's answer counts the
    status forfeits it voided ("Pool forfeits taken back"); a Match fought or in play since is not
    given back.
  - **Every writer of Pool bouts follows the out entrants** (slice 9; rulings 1375, 1378). The
    writers are Generate Pools (by hand, `?force=true` included, and from the assistant's Apply), a
    seat added, moved or removed, and a bout made by hand. Each runs through `BoutWritesService`
    (`apps/api/src/modules/bout-writes/`). After its last write, it reads the Tournament of the
    write and follows every out entrant of that Tournament: `followOutFighters`
    (`FighterStatusService`) or `followOutTeams` (`TeamStatusService`), in `out_since` order, with
    one hand-off to the completion owner after the last. Nobody out: one read, and nothing else.
    The status door and the writer each read after their own write, so the one that runs second
    sees the other's write: a Take out or a Withdraw that lands while Generate Pools runs no longer
    leaves new bouts unforfeited. Generate Pools writes all its bouts in one transaction (0348,
    §11quater.1), so its follow reads them all or none. A Pool made again gives its bouts new ids, so a bout of an out
    entrant put back by hand before the remake is forfeited again (ruling 1378). A Fighter's
    follow settles each out Fighter again with no change of hand. That settle also writes a stored
    status that was stale, with no audit row, as the follow of a rules change does. A write that
    was refused follows nothing. A follow runs when the write changed nothing too (a seat edit
    answered `moved: false`). A follow that fails after the write is never answered as an error:
    it is logged, reported when it is a fault (`bout-writes/out-follow`), and the write's 2xx
    answer says `outFollowFailed: true` (else `false`; the field is always there). The Pools page
    then shows one warning line on every tab, `admin.common.outFollowFailed`, until the next
    Generate, the next seat edit or a switch of Tournament. The assistant's page does not show it
    (the field rides `appliedResults`), and the bout made by hand has no screen (named). The
    repair: Bring back then Take out (a team), Undo then Withdraw (a Fighter), or any later Pool
    write of the Tournament, whose follow is Tournament-wide. A retry of Generate is refused 409
    (the phase exists) and is not the repair. A writer cut short between its last insert and its
    follow (a crash) answers nothing; the same repairs apply. The bout made by hand answers the
    row read at its insert, so a bout the follow forfeits still reads `scheduled` there: a reader
    reads the bout again. A source scan (`bout-writes.guard.test.ts`) keeps every caller of the
    five writers in `bout-writes.service.ts`.
  - **The bracket seeding, for Fighters and teams** (rulings 1342, 1364 "Skip only if replaced",
    1365; `apps/api/src/modules/phases/out-entrants.ts`). At a fill, the ranking holds the out
    entrants too: a withdrawn or disqualified Registration, a team with an `out_status`. An out
    entrant gives its seat to an entrant still in when one is left over (`replacedOut` of
    `@myclash/types/replaced-out`, `seatRanking`). If not, it is seated at its rank's seed, so an
    out entrant never leaves a seed empty. The ranks close up, so the next entrant takes the seed.
    Ruling 1365 sets the order in which out entrants give their seat (`outTiersOf`,
    `seatRankingInTiers`). The entrants still in, and the out entrants that hold a seat, rank first.
    Then come the out entrants that went out after the bracket phase was made, then those that went
    out before it (`out_since` against the phase's `created_at`). An equal time counts as before,
    and a forced regenerate makes a new phase, so a new reference. The rule covers every ranking: by
    Pool rank (by overall rank, and by Pool place, where it runs over every Pool at once: the next
    item), by rating, by draw and by stored seed. A draw runs over the whole list, in and out, so a
    re-fill with nothing else changed draws the same. `by-swiss-rank` ranks the Swiss standings as before.
    Who may give a seat (`movableOf`): the automatic re-fill after a Pool result
    (`seats: 'keep-seated'`) and the drift check ("out of date") treat an out entrant that holds a
    seeded slot as in (rulings 1349, 1351; `seatedSidesOf`), so a later withdrawal shows no banner.
    The organiser's button (`'drop-out'`) and the reseed, which is the button's fill with the
    strategy the organiser picks (ruling 1391, §11sexies.5), treat every out entrant as one that
    may give its seat. A double-elimination bracket (Fighters only) moves nobody (ruling 1354,
    `skipAppliesTo`): by Pool rank the out Fighter keeps her seed; by rating, draw or seed the list
    leaves the out Fighters out, as before. Generate seats nobody; when the organiser names no
    count, its size counts only the entrants still in. A replaced entrant heads the Pools-only tail
    of the final ranking (ruling 1350; the ranking code does not change).
  - **"In the bracket" on the Standings** (rulings 1390, 1400). The Pools page's Standings tab and
    the public Standings mark each row whose entrant holds a place in the bracket, in the overall
    view and in each Pool's; no line is drawn under a rank. An entrant holds a place when she is on
    any side of any slot, in any round: a hand placement in round 2 or later and a losers' bracket
    count, an out entrant that holds a slot too (`bracketEntrantIdsOf` in
    `apps/api/src/modules/matches/bracket-slot-sides.ts`). Fighters and teams alike, by side key.
    Both bracket reads send the list as `seatedEntrantIds`: the admin read (`getTournamentBracket`),
    which the tab already made, and the public Tournament read (`getPublicTournamentStandings`,
    through `getPublishedBracket`), which the public page reads once per page load. No read is
    added. With no bracket, before any fill or hand placement (Generate seats nobody), and with a
    refused read, no row is marked. The admin tab reads the bracket again at its Refresh button, at
    a realtime event of a Pool bout and at its 30 s poll. A switch between the overall view and the
    Pools' opens a new realtime channel. It re-reads the bracket only when that channel is off
    (`disable_realtime`) or down, through its catch-up read. With the channel up, a switch reads
    nothing and restarts the 30 s poll. So a hand placement, or the automatic fill after a Pool
    bout (whose event can reach the tab before the fill writes the bracket), shows on the tab only
    at the next of those reads (named). The public Standings show a change at the next page load.
  - **Who a fill by Pool place seats** (slice 10; rulings 1387, 1388, 1393, 1394, 1397;
    `seatByPoolPlace` in `apps/api/src/modules/phases/out-entrants.ts`). The fill choice is
    "Overall rank" or "By Pool place", with no number (ruling 1393). By Pool place fills every place
    of every Pool, Pool by Pool, until the seats are full. A place left over goes to the next
    Fighter in that order ("next in line", ruling 1387). It takes three passes. Pass A makes the
    cross-Pool order: every Pool's place 1 in Pool order, then every place 2 in the reverse order,
    and so on (`buildCrossPoolSnakeRanking`). Pass B runs the rule of the item above once over
    that whole order (`seatRankingInTiers`): an out entrant keeps her place only when nobody still
    in, from any Pool, is left to take it; otherwise she gives it to the next in line (ruling 1388).
    Ruling 1365's tiers order the out entrants across the Pools. Pass C takes each replaced entrant
    out of her Pool, closes up her Pool's places, makes the order again and seats its first rows
    (ruling 1394). So each Pool keeps its balance. Example: two Pools of six, a bracket of 10, Pool
    1's winner withdrawn: by Pool place seats five of each Pool, Pool 1's sixth moves up, and Pool
    2's sixth is not seated. An out entrant that nobody can replace keeps her place in her Pool and
    is seeded at her own place, as if still in (ruling 1389). Double elimination moves nobody
    (ruling 1354), so pass C is pass A. The two fills that read Pool results, by Pool place and by
    overall rank, never seat an entrant who is in no Pool. A fill by rating or by draw ignores the
    Pools on purpose and ranks every entrant still in, in a Pool or not (ruling 1397). With a Pool
    phase, "Standard" is the Pool rank, so a fill by seed happens only with no Pools. A place that
    nobody can take stays empty and is counted (§11sexies.2).
  - **Which seed each one gets: Pool-mates apart** (rulings 1392, 1396, 1399; by Pool place only,
    overall rank seeds by rank as before; `placePoolQualifiers` in
    `packages/rules/src/results/bracket-r1-seeding.ts`, server-only). The rule:
    1. Seeds go place by place. An entrant's place is 1 plus her seated Pool-mates ranked above
       her, so a replaced winner's Pool-mates move up. The place-1 entrants take the first seeds,
       the place-2 entrants the next, and so on: a Pool winner always seeds above every Pool
       second (ruling 1396).
    2. Inside each place, the order is the one with the lowest score. The score has three terms,
       compared in order: the round-1 bouts of two Pool-mates; the Pool seconds in their Pool
       winner's half; and a direct seed's possible play-in opponents (the two entrants of the
       round-0 bout that feeds her) from her own Pool (ruling 1399).
    3. A quick answer comes first: a greedy choice by the first two terms, seeds ascending, then a
       repair that swaps two entrants of one place while the score goes down. Most brackets end
       here, at (0, 0, 0).
    4. Otherwise an exact search (`bestInsidePlaces`,
       `packages/rules/src/results/bracket-r1-placement-search.ts`, branch and bound) tries every
       order inside the places, within 1,000,000 partial assignments (`PLACEMENT_BUDGET`). It keeps
       the best order it found, never worse than the repair's. The audit line of every fill by Pool
       place carries `placementExhaustive`: true when the quick answer is (0, 0, 0) or the search
       tried every order, false when the budget ran out. No other fill has the field: not by
       overall rank, and not by rating, by draw or by Swiss rank under a stored "By Pool place".

    The halves, the first-round opponents and the play-in feeds come from the bracket's own
    round-0 and round-1 slots (`seedLayoutOfRows`), read the same way by the fill and by the drift
    check, so the drift replays the fill. "When it can be avoided": a pair, a second in her winner's
    half or a play-in Pool-mate stays only when no order inside the places avoids it. An entrant is
    never moved to another place (ruling 1396). The rare pair that stays, named: the Sabre
    Tournament has Pool A of four (Anna, Ben, Chloé, Dan) and Pool B of two (Eve, Fanny), and a
    bracket of 8 for 6. The winners Anna and Eve take seeds 1 and 2 and their byes, the seconds take
    3 and 4, Chloé and Dan 5 and 6. Round 1 is 4 v 5 and 3 v 6, so one bout is two Pool A Fighters
    in every order. Only Ben taking Eve's bye would avoid it, and ruling 1396 refuses that. The same
    holds whenever one Pool holds more than half of the places that meet in round 1. A bout against
    the winner of a play-in counts only in the third term; round 2 after a bye is not checked.
    **The cost (named).** The drift check replays the placement on every bracket read that checks
    drift: the admin page's poll, the Pools page's Standings tab
    (`pools/_tabs/StandingsTab.tsx`), the final ranking (`finalranking/useFinalRankingData.ts`),
    the print pack (`print/usePrintPackData.ts`), `staff.service.ts`,
    `tournament-placement.service.ts` and `people-context.service.ts` (once per Tournament). The search runs only when the quick answer
    is not (0, 0, 0). Over 80,844 play-in brackets of up to 64 seats, the worst call took about
    0.1-0.15 s, and 40 ran out of budget: all of them uneven shapes (a Pool of 1 beside a Pool of 10,
    22 to 48 seats), each flagged `placementExhaustive: false`. Near-equal Pools never ran out (0 of
    13,599, worst 0.9 ms). A cache is the remedy if a real event shows the cost.

  - **Draws, seats and counts** (rulings 1347, 1366, 1367). An out team enters no new Pool draw and
    takes no Pool seat: the draw reads the teams still in (`readTeamsForDraw`), the list of teams
    with no Pool leaves it out, and a seat for it is refused 400 `team_is_out`. The Event overview's
    count per Tournament, the Tournament list's `teamCount` and the readiness "teams" check count
    the teams still in (`getTeamsOfTeamTournaments`). The readiness "Team rules" row
    (`compositionCountsOf`), the drafts' "teams breaking a rule" line
    (`organizer-ai-assistant/broken-teams.ts`), and web-admin's warning above Generate on the
    Pools and bracket pages and its settings line after a save (`breakingTeamNames`) leave an out
    team out. The cap counts the teams still
    in: an out team frees its place, and a Bring back takes one again. The participants count and
    list leave an out team's members out ("The Event's Participants page" below). MCP
    `get_tournament_summary` and `rank_fighters` still count every team, as they count every Fighter
    (named).
  - **Who sees it.** The status rides the one roster read (`TEAM_ROSTER_SELECT`,
    `TeamRoster.outStatus`), so the Teams list (`TeamWire`) and the public teams list and team page
    (`PublicTeam`) carry it with no new read. A create or a save answer does not carry it
    (`TeamView`): the screen reads the list again. A team's Pool standings row carries it
    (`PoolStandingsRow.outStatus`, ruling 1348), read from the standings' own team embed
    (`teams(…, out_status)`). A Fighter's row is always null: the standings never read her status.
    web-admin shows a "Withdrawn" or "Disqualified" badge after the name on the Teams table and on
    the Standings tab, and the row actions "Take out" (a dialog with the two words) and "Bring back"
    (not asked). web-public shows the same badge on the Teams tab, in the team page's title, and on
    a team's row of the Pool standings, per Pool and overall (the `/me` Tournament page draws the
    same standings). An out team stays on the Teams tab, its page and the standings, marked (ruling
    1343); it leaves the Pool draw, the counts and the participants (above). The Pools composition,
    the bracket, the TV, the pad, the CSV export of the standings, the final ranking, the statistics
    view and the MCP standings tool show no mark (named). MCP `find_fighters` answers a team's
    status (§26.6).
- **A team names its members** (slice 1c-2a). A Slot holds a Person of the Event, and a Reserve is a
  row with a Person and no number. One Captain may be any named member (ruling 1121). One write
  replaces the whole roster: `PUT tournaments/:tournamentId/teams/:teamId/members` calls the
  function `replace_team_members` (migration 0291, again in 0298). In one transaction it keeps the
  row of a member who does not change (the same Person on the same Slot, or the same Reserve), takes
  the other live rows off, sets `size` and inserts the new rows. A row taken off is **retired**
  (`retired_at`) when a hit, a card, a protest, a line-up or an Order names it, or when the team
  has a Match that is completed, in play, started or past its planned time (ruling 1194; ruling
  1277 widens ruling 1197's "finished a bout" to these); if not, it is deleted. It refuses in named 409s: `team_member_gone`, `team_member_of_event`, `team_seat_above_size` (a cut below a named Slot, ruling 1115),
  `team_members_cap` (Slots plus Reserves above 10) and `team_member_elsewhere` (a Person already
  on another team of the Tournament). The API adds `team_bout_running`
  (`apps/api/src/modules/teams/team-bout-running.ts`). Migration 0304 drops the function and
  makes it again with two more parameters, `p_ratings` and `p_accepts`, each `[]` by default (a
  caller that sends three still runs; the old signature is gone). After 0298's body, in the same
  transaction, it deletes the frozen rating of each member who left, inserts each rating sent for a
  member it names, and inserts each acceptance sent or replaces the stored one of its team and kind
  ("Team rules" below). A rating goes in with `on conflict (team_id, person_id) do update … where`
  the stored weapon differs from the sent one: a member keeps the rating of the day she was named,
  and a row of another weapon is replaced. Migration 0344 makes it again with one more parameter,
  `p_expected`, null by default: the size and the members the caller read. Under its lock on the team,
  before every other check, the function compares them as a set with the live rows
  (`team_roster_is`), and refuses `team_changed` unless they are the same, or the live rows are the
  ones sent already. The members body asks for it (`expected`), so of two saves from one read the
  second is refused; the web dialog then takes the team as read again. A logo, a name or a colour
  written in between refuses nothing, and the dialog sends only the name, colour and seed that differ
  from the team it loaded, so it does not undo one. `release_person_team_rows` (0298, again in 0304) is the
  force delete's: a row that a hit, a card, a protest, a line-up or an Order names stays,
  retired, with no Person (ruling 1181), and the Person's other rows go. Since 0304 it first locks
  the Person's teams `for update`, in id order, and it deletes her frozen ratings. A Person on two teams of
  one Tournament at once is caught by a unique index, so two saves that race cannot both win. The index is per
  Tournament: a Person may hold a place in two team Tournaments (ruling 1112). The Team wire is
  the type in `@myclash/types/team-view`. One reader builds every roster, `teamRostersOf`, and one
  function, `uncheckedTeam`, says that rule 8 cannot see a team: a Slot has no name, or a named
  member has no Global Person. A team the roster read does not return counts as unchecked too
  (`uncheckedTeamIdsOf`, `apps/api/src/modules/teams/team-roster-read.ts`).
- **Team rules** (slice 7a; rulings 1218-1223, 1315, 1316; slice 7b, the women rule: rulings 1224,
  1319, 1322-1327; `docs/HIERARCHY.md`, Team rule and Accepted team). The organiser sets what a
  legal team is. MyClash judges each team's roster, and
  it refuses a roster save that breaks a rule, unless the organiser accepts the team as it is
  (ruling 1219). Everywhere else it warns, with the names where a screen lists teams; the
  readiness row gives counts. No ruleset reads a team rule (hard
  rule 1), and the pad reads none (hard rule 3): a Reserve who comes on is never refused. The code
  is in `apps/api/src/modules/teams/composition/` and on the subpath `@myclash/types/team-rules`.
  - **The list**, `tournaments.team_rules` (migration 0304; 0306 adds `women` to the kinds an
    acceptance may name, `team_rule_exceptions_kind_known`, Call 46): a JSON array, `[]` (no rule) by
    default. One rule per kind, whole numbers, no code (hard rule 5). The Tournament save takes
    the whole list (`PATCH tournaments/:id { teamRules }`), checked by the API's Zod schema
    (`teams/composition/team-rules.schema.ts`). The bounds of every number have one owner,
    `TEAM_RULE_BOUNDS`, and one check, `teamRuleIssuesOf` (Call 40); the settings form runs the
    same check before it sends. An individual Tournament refuses a list that is not empty, and a
    switch to individual empties it (`apps/api/src/modules/events/tournament-kind.ts`). The save
    also refuses 400 `team_default_size_outside_rule` (the default team size outside the size
    rule, from either tab; the body carries `min`, `max` and `defaultSize`, so each tab names the
    way out, Call 39) and 400 `team_rule_needs_weapon` (a rating rule sent while the weapon in
    force is empty) (`teams/composition/rules-fit.ts`). A rule save is a plain settings save: no
    audit line, no rules lock, no public notice. The public Tournament list reads every column, so
    the rules reach public JSON; they name no person, and no page draws them (named).
  - **One reader of a stored list**, `teamRulesOf`. `[]` is no rule. Null is a list that cannot be
    read: not an array, an unknown kind, a stray key, a number that is not whole, two rules of one
    kind (an archive restored raw, a hand edit). Null is never "no rule" (Call 10). Every team's
    composition is then `{ verdict: 'missing', findings: [], rulesUnreadable: true }`, and the
    screens say "The stored team rules cannot be read".
  - **The seven kinds, and what each reads** (Calls 1, 2). `size`: the team's size, a min, a max or
    both. `reserves`: the Reserves, at most N. `club_same` (at least N of one Club on the seats)
    and `club_mixed` (at most N of one Club on the seats): the Slot holders only, never a Reserve
    (ruling 1315). `women` (at least N women on the seats, N from 1 to 10; slice 7b, Call 54): the
    Slot holders only (ruling 1222). With W the women on the seats, U the Slot holders whose gender
    is not known and E the empty seats, it `meets` when W ≥ N, `breaks` when W + U + E < N (no
    filling and no knowing can fix it), is `missing` (reason `gender_unknown`, naming the U) when
    U > 0, else `incomplete`. `other` is known and is no woman (ruling 1322); a gender not known is
    never a woman (ruling 1224). `member_rating` (a min, a max or both, per member): the Slot holders
    only (Call 32). `team_rating_total` (a cap): the sum of the best `max(team size, most duels of any phase)`
    named members, Reserves included (rulings 1222, 1316; `capCountOf` with 6b's `mostDuelsOf`).
    The two rating kinds carry `unratedAs`, what an unrated Fighter counts as, also one whose
    rating is older than two years (ruling 1221). An empty seat counts nothing.
  - **The evaluator.** One facts builder, `teamFactsOf` (`facts.ts`). One judge per kind in a
    closed record, `JUDGES` (`judges.ts`): a kind with no judge does not compile. One verdict,
    `compositionOf` (`evaluate.ts`). A finding is `meets`, `incomplete` (a floor that the empty
    seats can still fix: `club_same` and `women`), `breaks` (no filling of the empty seats can fix
    it) or `missing` (a fact is not there: reason `rating_not_taken`, `no_weapon` or
    `gender_unknown`). A team's verdict is
    the worst finding not accepted, in the order `breaks`, `missing`, `incomplete`, `meets`. It is
    `accepted` when every finding that is not met is accepted. One owner says "breaks or misses
    data" on both sides of the wire, `breakingVerdictOf`. The API owns the verdict; web-admin only
    words it. `TeamWire.composition` is null for a Tournament with no rule, and its Teams list then
    reads no rating, no acceptance and no Club (Call 17). The list reads the Tournament once for
    its rules, with no rule too (Call 43). The Clubs are read only for a Tournament
    that holds a Club rule, and the genders only for one that holds a women rule. The draw's team
    rating (ruling 1109, "Pools of teams") is another number, and 7a does not change it.
  - **The gender a women rule reads** (slice 7b, ruling 1319, Call 55), one owner, `eventGenderOf`
    (`composition/gender-facts.ts`). It is the entry's own value (`persons.gender_category`). Else
    it is the linked profile's (`global_persons.gender_category`), only when the entry is claimed
    and the account that claimed it holds that profile. Else it is not known. A link nobody claimed
    (a namesake linked by name and Club, a profile minted from another Event's entry) lends
    nothing: two missing claims are no match. Nothing is copied onto the entry. The read
    (`GENDER_SELECT`, whose select string is
    `'id, gender_category, claimed_by_user_id, global_persons(gender_category, claimed_by_user_id)'`)
    is its own, separate from the Club read: a Tournament with no women rule
    reads no gender, on the list, at a save or anywhere (7b's anti-goal). A save reads the sent
    Slot holders within the Tournament's Event (Call 18). A Fighter's profile edit can move a
    team's verdict with no notice to the organiser, as a Club edit does (named). The Person dialog
    shows the entry's own value, not the profile's (ruling 1324).
  - **A women finding reaches only a reader of contact fields** (C12, Call 56; rulings 1259, 1267).
    At the Teams list's wire, `compositionForReader` (`composition/withhold.ts`) takes out every
    finding of a contact kind for a reader who may not read contact fields
    (`mayReadContactFields`: a member below `editor` who is not platform staff; platform staff
    still read it), and sets `withheld: true` when one of them was open. `CONTACT_RULE_KINDS` is a
    closed record keyed by every kind (`women: true`, every other kind `false`), so a new kind must
    say whether it is one. The verdict stays whole: the chip still says "Missing data" or "Breaks a
    rule", and the row says "Another team rule needs attention. Only the organisers see which."
    `listForReader` asks `mayReadContactFields` at most once, and only when a team holds a contact
    finding. The readiness row gives counts and the drafts give team
    names, so neither names a gender. The chip and the public Tournament list (its rules) still
    let a member infer which rule breaks (named).
  - **The frozen rating**, `team_member_ratings` (0304): one row per team and Person (`team_id`,
    `person_id`, `weapon`, `rating`, `rated_at`; `rating` null is unrated). It holds no HEMA
    Ratings id. It is the rating of the day the member was named (ruling 1223). The roster write
    stores it only when the Tournament holds a rating rule and a weapon. A member is "taken" when
    she has a row of the weapon in force (`teamFactsOf`, the one rule for the list and the save).
    The members check rates exactly the members not taken, strictly (`resolveWeightedRatings`),
    and the roster write stores exactly those; a row of another weapon is replaced. When the
    read of the snapshot (Call 33) or of the weapon catalogue (§11.2) fails, or before the first HEMA
    Ratings sync of a stack (no snapshot row, Call 42, `composition/snapshot-held.ts`), the save
    writes no rating row for a member who has a HEMA Ratings number. Those members stay "no rating
    taken" (`missing`), the save is taken, and the answer carries `ratingsNotRead: true`. A row that
    said "unrated" would be false then.
  - **"Refresh ratings"**: `POST tournaments/:tournamentId/teams/refresh-ratings`, `editor` and up
    (`TeamCompositionService`, `composition/refresh.ts`). It refuses, in this order, 409
    `entrant_kind_mismatch`, `team_rules_unreadable`, `team_rule_no_rating` (no rating rule or no
    weapon), `ratings_frozen_by_draw` (a Pool or a bracket slot of the Tournament holds a team,
    ruling 1223) and `hema_ratings_not_synced` (no snapshot yet, Call 42). Then it reads every
    named member's rating strictly and makes one call of
    `refresh_team_member_ratings(p_tournament_id, p_ratings)` (0304, Call 37). The function locks
    the Tournament's teams `for share`, in id order. Then, in one statement, it writes only the
    rows whose Person holds a live row of that team, and it answers how many rows it wrote. The
    route answers `{ members, acceptedMoved }`: `acceptedMoved` names the accepted teams whose
    numbers moved. A team whose acceptance the refresh cancelled shows "Breaks a rule" again at
    the next read.
  - **The acceptance**, `team_rule_exceptions` (0304): one row per team and kind. It keeps the
    status accepted (`breaks` or `missing`), the roster key, the rule key, who
    (`accepted_by_user_id`, no key, as `match_lineups.by_user_id`) and when. The roster key is a
    sha-256 of the size and the sorted `position:personId` pairs; the Captain is not in it (ruling
    1121). The rule key is the kind and its numbers in a fixed order, and for the cap also the
    count it adds (`composition/keys.ts`). An acceptance holds only while the kind, the status and
    both keys are unchanged (ruling 1220, Call 34). A stale row is not deleted: it counts for
    nothing, and the next acceptance of its kind replaces it. Only `breaks` and `missing` can be
    accepted. `size` can be accepted only once the team's size is locked, when a Match of the team
    was fought (Call 36): running, paused, or completed, but not by a forfeit or a black card before
    any Start (an opponent that goes home locks nobody; a result put by hand does). One owner says which kinds can be accepted, `acceptableKindsFor`
    (`@myclash/types/team-rules`). One owner says whether the size is locked, `isTeamSizeLocked`
    (`apps/api/src/modules/teams/team-size-lock.ts`), which `team_size_locked` reads too. The lock
    is read only for a team whose size breaks. Each finding carries `acceptable`, the API's answer;
    the web never decides it. Two doors write an acceptance. Each sends the findings as the
    organiser was shown them (kind, status, numbers and people; no people for the women rule), and
    one comparison takes a finding only when it is still that one (`isAsShown`,
    `composition/accept.ts`, ruling 1080): the same limit with another person over it is another
    finding. The members write's `accept` rides in
    the same database call as the roster (`p_accepts`). "Accept as it is" is
    `POST tournaments/:tournamentId/teams/:teamId/accept { findings, expected }`: `expected` is the
    size and the members the row showed, because a finding may name nobody ("2 of one Club"). It
    refuses 409 `team_rules_unreadable`, then `team_changed` when the team judged is not that one
    (`isSameRoster`, `@myclash/types/team-view`, which the web reads too), then, kind by kind, `team_rule_holds` (no open finding of that kind)
    and `team_rule_not_acceptable` (a `size` finding before the lock), and `team_finding_changed`
    (still open, but not as shown). On both doors a kind whose
    acceptance still holds writes nothing. Both doors write the same audit
    line, `tournament.team_rules.accept`, through one helper, `writeAcceptanceAudit`
    (`composition/accept-audit.ts`, Call 45). Its payload is `{ team, kinds }`: the team's name and
    the kinds, no person. It is best effort: an acceptance never fails because the line was not
    written. The members write writes it after the roster is stored, only when it accepted a kind.
  - **The roster save** (`composition/members-check.ts`). The members write answers `team_changed`
    first when neither the size read nor the size sent is the stored one. Then it asks
    `team_size_locked` and `team_bout_running` first, then the team rules check, then
    `replace_team_members` (Call 18). The check reads the sent Persons within the Tournament's
    Event only: a Person of another Event counts as no Club and unrated, and the function then
    refuses her by name. A finding that `breaks`, is not accepted and is not in the body's
    `accept` as it is now refuses 409 `team_composition` with the findings that break, each with its
    `acceptable`. `missing` and `incomplete` never refuse (ruling 1219). A create is judged on its
    size alone, and never as acceptable (`composition/create-check.ts`). The save reads the
    Tournament once, with no rule too: the rules must be read to know there are none (Call 17).
    Its answer is judged on that same read, not on a second one (Call 43).
  - **Both tables are closed** (hard rule 4): RLS on, no read rule, every write revoked from
    `anon`, `authenticated` and PUBLIC by 0304 itself, proven by its DO block and by the RLS
    probe (`API_ONLY_WRITES`). The three functions of 0304 (`replace_team_members`,
    `refresh_team_member_ratings`, `release_person_team_rows`) are SECURITY INVOKER with a pinned
    `search_path`, and no web role runs them. Every key CASCADEs: a team delete takes its ratings
    and its acceptances, a Person delete her ratings.
  - **Where the verdicts show** (web-admin; `docs/design/web-admin.md`, "Team rules"). The "Team
    rules" settings tab; the Teams screen's column, "Refresh ratings", "Save and accept" and
    "Accept as it is"; the line that names the teams a settings save now breaks
    (`TeamsNowBreaking`, Calls 22 and 35); the readiness row `teamRules` (two counts, omitted with
    no rule or no team; `compositionCountsOf`, Call 24); the banner above Generate on the Pools
    and bracket pages (`TeamRulesNotice`, Call 23); and the drafts' `teamsBreakingRules` (§26.4, §28.5d,
    `organizer-ai-assistant/broken-teams.ts`, Calls 25 and 44). Each warns and never blocks.
    - Three places say "Team rules could not be checked" when a read fails or the stored list
      cannot be read, never silence: the banner, the line after a settings save (one decision
      for both, `teamRulesLineOf` in the Teams folder of web-admin) and the drafts (`null`).
    - The Teams screen says something else. A list that cannot be read gives each team "Missing
      data" and one line above the table, "The stored team rules cannot be read". A failed Teams
      read is the screen's load error.
    - The readiness row counts each team of a list that cannot be read as missing data. A failed
      read of the rosters, ratings or acceptances fails the whole readiness answer, as the
      panel's other reads do (named).
    - The readiness row and the drafts reuse the Tournament rows they already read, so a
      Tournament with no rule costs no read more.
    - The reads 7a adds, accepted (Call 43, named). The Teams list reads the Tournament once, and
      so does a roster save, with no rule too. Each taken settings save reads the Tournament
      again for the page header, on any Tournament. On a team Tournament, `TeamsNowBreaking`
      reads it once more. Only a Tournament with a rule then reads its Teams list.
  - **Races, named** (the slice plan's list). A rule saved between the members check and the
    roster write does not stop that roster. Two saves of one team from one read: the later is refused
    (`team_changed`, 0344); read one after the other, the first named wins the rating. A refresh and a roster save: the save holds its team
    `for update` and the refresh takes `for share`, so one waits; the refresh never writes a member
    who left. An acceptance and a roster save: the save wins, and the acceptance counts for
    nothing. The list's four reads are not one transaction: the next read is whole. A refresh and
    a draw at once: the refresh wins. An erasure and a roster save at once can leave one rating
    row of the erased Person. A voided Match unlocks the size, so its size acceptance counts for
    nothing. A force delete, a save on a team of another Tournament and a refresh in the same
    milliseconds can put a deleted rating back (0304's header).
- **Seat weapons** (migration 0307, slice 7c "a weapon label per seat", rulings 1225, 1317,
  1334): `tournaments.seat_weapons text[]`, a list by number. Entry N is number N's label, null
  is no label for that number, and `{}` (the default) is no label. A Tournament column, not a key
  of `team_rules` (a label is no rule and has no judge) nor of `ruleset_config` (it moves no
  fingerprint). Its CHECK `tournaments_seat_weapons_shape` holds the shape only: at most 10
  entries (ruling 1115), one dimension, no empty string. A label decides nothing (§7).
  - **One reader**, `@myclash/types/seat-weapons` (a subpath on no root barrel, listed in
    `TEAM_SHOW_ONLY` of `packages/ui/scripts/check-scan-subpath.mjs`): `seatWeaponsOf(raw)` (not
    an array → `[]`; an entry that is no non-empty string → null; trimmed; at most 10; trailing
    nulls dropped), `seatWeaponOf(list, number)` (one number's label, null for none, total over
    any first argument) and `seatWeaponsField(raw)` (`{ seatWeapons }` when the list holds a
    label, else `{}`). The API, web-admin, the pad and the TV lines read the list through it.
  - **The save** (`PATCH tournaments/:id`, field `seatWeapons`: who may save the Tournament; a
    plain settings save, no audit line, no rules lock). `events/seat-weapons.ts` stores the list
    in `seatWeaponsOf`'s shape. Each label that differs from the stored label of its number must
    be an active `weapon_catalog` name, stored in the catalog's spelling, through one read for
    the whole list (`catalogWeaponNames`, `fighters/weapon-catalog.util.ts`: the one match rule,
    which FightBook's `catalogWeapons` calls too); a name not in it is 400 `seat_weapon_unknown`
    `{ seat, value }`. A label equal to the stored one of its number is kept even when its
    weapon left the catalog: the hatch of the Tournament's own weapon. No label changed, no read.
    A failed catalog read is a scrubbed 500 (`databaseFailed`), never a 503, which the pad reads
    as offline.
  - **The kind** (`events/tournament-kind.ts`, the 7a pattern): a list that holds a label is
    refused on an individual Tournament (400 `entrant_kind_field`, field `seatWeapons`), a list
    of nulls only is taken, and a switch to individual writes `seat_weapons: []`.
  - **Who carries it**, each through a select it already makes (no reader gains a `from()` or an
    `.rpc()`): the pad's bout summary (`matches/match-summaries.ts`) and the hall TV's payload
    (`staff/staff.service.ts`, the Tournament embed), both through `seatWeaponsField`, so the
    field is absent when the list holds no label and a bout with no label reads as before 7c;
    the Teams page and the Team rules tab, from the Tournament row (`seatWeaponsOf`). The public
    Tournament JSON carries it too: a label names no person. The TV payload's raw `tournament`
    object also holds the raw `seat_weapons`. Nothing reads it there: a reader uses the shaped
    `seatWeapons` only, never `tournament.seat_weapons`, which has not gone through
    `seatWeaponsOf`. The label is the Tournament's of now, not a copy in the bout's
    `match_rules`: a change shows at the bout's next read, mid-bout too.
  - **The label of the number a Fighter fights as** (ruling 1334), read where that number is
    decided: on the pad `numberFor(side, entry)` (`entryMarkOf`,
    `apps/web-staff/src/lib/entry-mark.ts`); on the TV the position of the side's on-piste row
    (`seatWeaponOnTv`, `packages/ui/src/team-show/lines.tsx`). A Reserve shows the label of the
    number she fights as (rulings 1180, 1282), never her leaving teammate's. A seat holder shows
    her own seat's, so one duel of a blind line-up may show two weapons; no screen warns about
    it (ruling 1334). A team bigger than the list shows no label past its end.
  - **Where it shows.** The Teams screen: one line, "Weapon per seat: 1 Longsword · 2 Rapier ·
    3 Sabre.", and each seat row of the team dialog (a Reserve row shows none). The pad: every
    list `SideList` draws ("Who starts?", "Who fights?", "Change fighter"; `WeaponMark`;
    `weaponsOf`, `fighter-picker.ts`, gives a side the list only when it holds a label; on such a
    side a number with none draws the label's column empty). The blind Order dialog: beside
    "Number N" on each entry line and under it on each reveal line (`BlindSide.weapons`,
    `weaponMarkOf(side.weapons, place.position)`, `apps/web-staff/src/lib/entry-mark.ts`). The
    TV's corner (§10.2, "The team lines on the TV"). Not on the pad's on-piste line, the gear
    panel, the TV's "next" or duel strip, the public bout page or the public live page (ruling
    1317 names the screens).
  - **The Team rules tab reads the weapon list only when needed.** The block "Weapon per seat"
    stays closed while no label is stored. Its pickers, a caller of `useWeaponOptions()` with the
    Armoury's rows (below), mount once a label is stored or "Name a weapon per seat" is pressed.
    So a Tournament with no label and no Armoury makes the reads of before 7c on every door, the
    tab included.
- **The Armoury** (migration 0324, the multi-weapon team Tournament, rulings 1406, 1421, 1422;
  spec `docs/superpowers/archive/specs/2026-12-13-multi-weapon-tournament-design.md`): the stock of
  weapons a team Tournament's Fighters roll for before a Match. `tournaments.armoury jsonb`, an
  ordered list of `{ name, count }`, null for no Armoury. A Tournament column read with its row
  under `tournaments_select`, as the seat weapons are: a stock names no person, and no public page
  shows it. Its CHECKs: `tournaments_armoury_shape` (null, or a list of 1 to 20) and
  `tournaments_one_weapon_source` (an Armoury never beside a label of `seat_weapons`).
  - **One reader**, `@myclash/types/armoury` (a subpath on no root barrel, importing nothing):
    `armouryOf(raw)` (null unless a list; an entry with no name or no whole count of 1-99 dropped;
    names trimmed), `armouryKey(name)` (trimmed, inner spaces collapsed, lower case: two names are
    one type when their keys match), `armouryRefusal(list)` (the first fault of a list to save:
    empty, a 21st type, a name of 0 or 61 characters, a count outside 1-99, a name twice) and the
    three limits.
  - **The save** (`PATCH tournaments/:id`, field `armoury`, null switches it off; who may save the
    Tournament, no audit line). The DTO holds the limits; `events/armoury-stock.ts` collapses
    inner spaces, refuses a name twice (400 `armoury_duplicate` `{ index }`), then reads the weapon
    list once (`catalogWeaponNames`): a name it holds is stored in its spelling, any other as typed
    (an own weapon of that Tournament, never added to the shared list). `assertOneWeaponSource`
    refuses an Armoury beside a weapon per seat both ways (400 `armoury_with_seat_weapons`), the
    value in force of each being the body's, else the stored one; two saves at once are refused by
    `tournaments_one_weapon_source`, which `armouryWriteRefusal` answers with the same 400. The
    kind (`tournament-kind.ts`): an Armoury on an individual Tournament is 400
    `entrant_kind_field`, field `armoury`; a switch to individual writes `armoury: null`.
  - **The Team rules tab**: the block "Armoury" under "Weapon per seat" (`ArmouryBlock.tsx`,
    `armoury-form.ts`, both rendered by `WeaponBlocks.tsx`): a switch, one row per weapon (name with
    the weapon list proposed in a `<datalist>`, count), and "N types, M weapons". The tab's Save
    sends `armoury` only when it moved (`saveBodyOf`), checked first with `armouryRefusal`. The
    switch is closed while a weapon per seat is picked, the weapon per seat closed while the
    Armoury is on; switching the Armoury off is always open (ruling 1422: the Match weapons a call
    gave stay stored).
- **The Armoury call** (migration 0325, rulings 1405, 1407-1411, 1420-1423; the spec's calls
  1-10): before a set of bouts, their Fighters roll an initiative (a 20-face dice, the highest
  first, a tie rolled again until the lists differ) and then a weapon (one face per type of the
  stock; a face whose type is at zero on the rack is "none left", and the server rolls again in the
  same press). A Fighter is a seat: a bout, a team, a Slot number.
  - **Four tables**, RLS on. `armoury_calls` (one call of one Tournament: who, when, closed by
    "Done"); `armoury_call_matches` (its bouts; `replaced` marks a link a newer call or a re-fill
    took; `armoury_call_matches_live_key`: one live call per bout); `armoury_rolls` (the call's
    history, append-only, one row per face that counted, `seq` 1, 2, … under the call's lock,
    `client_uuid` the press on every row of it, so a press sent twice answers what it wrote; an
    `initiative_fix` names the roll it corrects, both stay); `match_weapons` (the weapon in force
    per bout, team and number; a replaced row stays, voided `replaced`, `refill` or `new_call`).
    Only `match_weapons` has a read rule (anon, on a public Tournament's bout, as `match_orders`):
    a row names a team and a number, no person. The queue and the dice stay closed. Every key
    cascades (0237's order). Not in the realtime publication.
  - **Two functions**, the only writers (SECURITY INVOKER, search_path pinned, service role
    only). `armoury_start_call`: the Tournament FOR SHARE, then the bouts FOR SHARE by id; with
    `p_replace`, the old calls FOR UPDATE by id, their links replaced and their weapons voided
    `new_call`. `armoury_roll`: the call FOR UPDATE, then its seats' bouts FOR SHARE and their
    teams FOR SHARE, by id. The function owns what a face gives: it reads the rack under the call's
    lock (the stock less the live weapons of the call's other seats: "Roll again" puts her weapon
    back first, ruling 1420). The API picks the faces (`crypto.randomInt`, `armoury-dice.ts`) and
    sends `p_seen` (the count of the call's rolls the page saw) and `p_types` (the stock's types it
    rolled from). Each refusal is a `code` the screens word (`armoury-refusals.ts`).
  - **The races.** Two presses for one roll: the second waits on the call's lock and is refused
    `armoury_call_moved` (the last weapon is given once). Two starts for one bout: the live key
    refuses the second (23505, answered `armoury_match_has_weapons`). A roll against a re-fill of
    one of its bouts: the bout's FOR SHARE makes one wait for the other; the re-fill trigger
    (`matches_refill_voids_lineups`, 0300) voids the bout's live weapons `refill` and marks its
    link replaced, so a weapon drawn against a team that left is none. A start with `p_replace`
    against a roll of the old call: the bout locks are shared, so the two never wait in a cycle.
    A stock edited during a call: `p_types` refuses a press whose faces came from another stock.
  - **The API**, `apps/api/src/modules/armoury/`: `GET tournaments/:id/armoury` (the stock, the
    calls newest first, the teams) and `GET …/calls/:callId` (`ArmouryCallView`: its seats with
    their initiative through the latest fix and their weapon, the rolls, `seen`), any member of
    the club; `POST …/calls`, `POST …/calls/:callId/rolls` (one press: initiative or weapon for
    one Fighter or `'all'`, typed initiative, its fix, set, exchange) and `POST …/close`, editor,
    refused on a completed Event. "Roll for everyone" on the initiative rolls every Fighter with
    none, then each tied group's shortest lists again until no tie stands, in one request.
  - **One reader of a bout's weapons**, `@myclash/types/seat-weapons`: `matchWeaponsOf(raw)`
    (total: `'unknown'` or a damaged value is null) and `sideWeaponsOf(source, color)`: the bout's
    own Match weapons when it holds any, else the weapon per number. `match-weapons-read.ts` reads
    the live rows for the bouts of an Armoury Tournament only (a Tournament with none makes the
    reads of before), and `summaryTeams` sends them by the team on each colour now (colours
    swapped after the call keep each team's weapons), `'unknown'` on a failed read. They ride the
    bout summary (the tablet, the public bout page) and the TV payload; the tablet keeps them in
    its copy of the bout.
  - **The screens.** The tablet's "Who starts?", the Order dialog and the fighter lists; the hall
    TV's corner line; the public bout page's block "Weapons in this bout" (D17), which shows only
    Match weapons. The admin's Armoury page (`EV/armoury/`, in the menu after Teams for an Event
    with a team Tournament): the picker (each Pool's next bout ticked, the Fighters counted against
    the rack), the board in queue order with the rack, "Roll for everyone", "Done", and per row
    "Roll again", "Exchange", "Set by hand" and "Fix" (a dialog per initiative face; one changed
    face is one `fix-initiative` press naming that roll's `seq`). A press that failed on the way is
    resent unchanged by "Try again"; a moved call is read again; one press is out at a time (a
    second click while one is out is dropped, not sent with the same `seen`).
  - **Three ways to roll, mixed in one call** (spec call 4). What rolls next has one owner,
    `turnOf` (`EV/armoury/fighter-turn.ts`), read from the call alone: the initiative in `order`,
    then each standing tie's shortest lists, then the weapons in queue order while the rack holds
    one. "Roll for everyone" sends its step for `'all'`. "Fighter by Fighter" (`FighterRoll.tsx`,
    a `Modal` made full screen by `useFullscreen`) sends one seat; it shows the answer's rows above
    the highest `seq` of the view it sent from (not above `seen`, which a deleted bout lowers), one
    dice each (`Dice.tsx`; under reduced motion the face shows at once and no timer starts). It
    keeps nothing: reopened, or after a reload, it starts where `turnOf` says. "Type the dice"
    (`TypedDice.tsx`) turns the two columns into fields: a typed face (1-20, `faceOf`) is a
    `typed-initiative` press, a typed weapon a `set`; a weapon past its count is kept and said.
- **Team draw** (migration 0326; the multi-weapon spec's call 16, D15, D16): new teams of a team
  Tournament from the Persons the organiser ticked, all written or none. Before the Pools are
  drawn only.
  - **The deal** (`apps/api/src/modules/teams/team-draw-deal.ts`): the order sent, or ("At
    random") that order shuffled by `shuffledWith` (`phases/team-pool-draw.ts`, the Pool draw's own
    Fisher-Yates, a new server seed), dealt in a snake by `snakeSeed` into floor(n / size) teams of
    the Tournament's `team_default_size`. The member at place r of a team holds Slot r + 1; the last
    n mod size stay out and are answered by name.
  - **One function**, `draw_teams(p_tournament_id, p_teams)` (SECURITY INVOKER, search_path pinned,
    service role only): the Tournament FOR UPDATE (two draws count the cap one after the other);
    refused `team_draw_not_team`, `team_draw_drawn` (a Pool or a bracket slot of it holds a team,
    `isDrawn`'s test; the API asks it, the cap and the seats first, `dealt`) and `team_draw_full` (the teams still in plus the drawn ones over
    `max_participants`); then per team its `teams` row and `replace_team_members`, the roster write
    every save uses, so a drawn team holds the Slot rows and frozen ratings a hand-made team saved
    that day holds. Any refusal rolls every team back.
  - **The API**: `GET tournaments/:id/teams/draw-candidates?weapon=` (any member): the Persons of
    the Event on no live Slot or Reserve of the Tournament, rated today in the weapon asked (else
    the Tournament's, in the catalog spelling) through `freshRatingsOf` (the members check's one
    snapshot read), the rated high to low, then by name; a snapshot or a weapon catalogue that
    cannot be read answers `ratingsRead: false` and name order. `POST tournaments/:id/teams/draw` (editor, refused on a
    completed Event; `TEAM_DRAW_MAX_PEOPLE`, 200, at most): "Team N" in the language the body
    names (`locale`, the organiser's screen; "Équipe N" in French, ruling 1425), after the highest
    drawn name held in any language (`teams/drawn-name/`, the API's one owner of that key), a free
    slug, the seed its rank in the deal after the highest seed held, each member's
    rating under a rating rule (`ratingsNotRead` when the ratings could not be read, as a roster
    save says it); no team rule refuses it (D15): the Teams list marks a faulty drawn team, and
    "Accept as it is" takes it. Two draws at once meet on the name key first: the names are read
    again and written once more.
  - **The screen**: "Draw teams" beside "Add a team" (`TeamDrawDialog.tsx`, `team-draw-form.ts`,
    `useTeamDraw.ts`): everyone ticked in the list's order, drag or "Move up" / "Move down",
    another weapon read again (asked first after a move; who is unticked stays unticked), "Ticked:
    7 → teams of 3: 2. Left out: 1, the last of the order." "Draw" waits for one whole team, at
    most 200 ticked and the newest list read; a refused draw reads the list again.
- **Several teams saved at once** (slice S9 of the connector; ruling 1080.2; migration 0346). "Move Paul to
  Paris B and Tom to Lyon A" is no order of two roster writes: each refuses a Person who is on another team.
  `TeamRostersService` (`apps/api/src/modules/teams/team-rosters.service.ts`) takes a list of teams, new and
  existing, each with only the parts that change, and Claude is its one caller (§28.5l).
  - `check` reads and judges the list and writes nothing; `save` runs the same check, then the function. A
    name, a colour or a seed asks no roster check, and is saved while the team fights; a roster asks the
    running Match, the size lock and the team rules, as the members write; an acceptance alone asks that the
    finding is still the one shown, on the roster read. Every refusal has a `code`, and a name only in its
    `params`.
  - **One function**, `save_teams(p_tournament_id, p_teams)` (SECURITY INVOKER, search_path pinned, service
    role only), all or none: the Tournament FOR UPDATE; its existing teams in id order; each `expected`
    roster compared exactly, before anything is written (`team_changed`); the cap, only when the list makes a
    team (`teams_full`); the names, so that two teams can swap theirs; whoever leaves a team leaves it; the
    new teams; then every roster through `replace_team_members`. It takes a drawn Tournament, as "New team"
    on the tab does: the new team is in no Pool.
- **What a press will do, asked before it** (slice S9; ruling 1080). Each door that Claude drafts has a check
  door that is its own first half: every refusal, then the numbers of the words, and no write.
  `TeamsService.checkRemove` (who is on the team, the Pools it leaves), `TeamDrawService.checkDraw` (how many
  teams and how many people left over; by rating the teams too, refused with no weapon of the catalog or no
  ratings read), `TeamStatusService.checkOut` (the Pool Matches it forfeits, the bracket Matches that stay) and
  `checkBack` (the forfeits taken back, those that put nothing back, the Matches forfeited again at once, and
  whether the bracket stays as it is, with a slot that still names the team or none: `bracketStays`),
  `TeamCompositionService.checkRefresh` (how many people). `checkOut` and `checkBack` also say what the last forfeit `ends` (`team-out-ends.ts`): the Pools, or one pool round of
  several (`round`), or the Pools the bracket waits for, which MyClash then fills, or the Tournament. It is a
  prediction, and it holds no rule: each owner is asked with the Matches as the press will leave them.
  `TournamentCompletionService.completesOnce` asks `lastPartOver` with an `asIf` (a Match save sends none), so
  a draft Tournament never completes. `fillsBracket` (`phases/bracket-fill-gate.ts`) runs the tests of
  `populateBracket`: `poolStatusOf` (a voided Match, or a Pool with no Match, and the Pools are not over),
  `lastRoundGate`, the refusal of the levels, and a start in the play-in or round 1. Before the
  levels, both ask `seedingSourceKind`: a bracket by rating, at random or by Swiss rank reads no result of the
  Pools, so the levels never refuse it. `fillsAgain`: that bracket
  holds teams already, so one can take a seat and another lose its own; it is never said beside
  `bracketStays`. `team-out-ends.parity.test.ts` presses, and compares what was said with what the owners did.
- **Rule 8 sees a team through its members** (slice 1c-2a, ADR-016). Every named member of a team
  fights the whole team Match, a Reserve too (ruling 1106). The referee board reads a member
  through their Global Person (`apps/api/src/modules/referees/team-fighters.ts`), in Pools and in
  the bracket. A member with no Global Person is left out of the check, never put under an empty
  id. The notice "rule 8 cannot check this team" has one owner on the web
  (`apps/web-admin/src/components/UncheckedFightersNotice.tsx`). It shows on the Pools page, on the
  bracket's Referees tab and crew editor, and in the assistant and chat drafts. The schedule
  board has its own copy of the rule, and it too sees a team's named members
  (`referee-conflict-rows.ts` in the schedule page folder of web-admin).
- **A named member is private data** (slice 1c-2a). A Person who is on a team of a draft
  Tournament stays hidden from the public (`enteredOnlyIn` in
  `apps/api/src/common/auth/hidden-entrants.ts` reads `team_slots`). A plain delete of a Person who
  holds a seat is refused and names the team (`person_in_team`); of one who left every team they
  were on, it is refused in words of its own (`person_fought_for_team`, ruling 1195): "This Person
  was on a team when one of its bouts was played or due" (ruling 1277). A force delete
  empties the seat, which stays, and refuses only while a bout of that team runs (ruling 1107); a
  row that a hit, a card, a protest, a line-up or an Order names stays with no name (ruling
  1181). A person's data export includes the bouts of their teams
  (`apps/api/src/modules/privacy/subject-export.service.ts`). A Tournament
  archive keeps a team's named member (`apps/api/src/modules/exports/archive.tables.ts`). The Teams
  dialog names the members, the Reserves and the Captain
  (`TeamMembers.tsx` in the Teams page folder of web-admin). The
  web-admin page budget is in `scripts/check-bundle-budgets.mjs`, with each raise and its ruling.
- **Who is on the piste** (slice 2a, rulings 1178-1199; the pad that records it is slice 2b). A team
  Match records which member fights for each team, and nothing of it reaches the score: no ruleset
  reads a line-up or a stamp, so the score is the same with them and without (hard rule 1).
  - **`match_lineups`** (migration 0296): one row per "Who starts?" pick or change of a team in a
    Match, by `turn`, with the Slot `position` and the `team_slots` row (`team_slot_id`, null when
    only a number is known, ruling 1179), `occurred_at`, `recorded_at` and who sent it. One live
    row per turn (a partial unique key on the rows not voided). The later tap of a turn wins,
    written by one function, `record_match_lineup`: it reads the bout's teams `FOR SHARE`, refuses
    a team that is no side (`lineup_not_a_side`) and moves `recorded_at` forward on an overwrite
    (`greatest(clock_timestamp(), stored + 1 ms)`). A pad that corrects its own tap names it
    (`rewrites`), and then the times are not compared. The anon read rule is the bout's
    (published, running or completed Event and Tournament); only the API writes it. It is in the
    `supabase_realtime` publication with `REPLICA IDENTITY FULL`. A Match reset voids its rows with
    the reset's reason, as it voids hits, cards and protests.
    - **`duel`** (migration 0302, slice 6 "series of duels"): which duel of a series of duels the
      pick is for, a `smallint`, null or 1 to 11 (ten duels and the extra one; the check
      `match_lineups_duel_check`). Null is a relay row, or a pad of before slice 6. The pair of duel
      N is each team's live rows with `duel = N`, the last turn (`duelPairOf`,
      `@myclash/types/duels`). 0302 drops the ten-argument `record_match_lineup` and re-creates it
      with `p_duel` last (a second overload would answer a call of ten names). Its body is 0296's,
      and the overwrite takes the duel with it: a pick corrected from duel 2 to duel 3 is duel 3's.
      The posture is 0296's: SECURITY INVOKER, a pinned `search_path`, `service_role` only. The
      server does not refuse a pick of a member who already fought: "nobody fights twice" is the
      tablet's.
  - **`match_orders`** (migration 0301, slice 5 "blind line-up", rulings 1252-1257, 1306): a team
    Match's declared **pair**, the two teams' Orders (`docs/HIERARCHY.md`, Order). One row per
    place of a team's Order: `place` (1 comes on first), `position` (the number that comes on
    there) and `team_slot_id` (the member who fights as that number; null for a number with no
    named member). The side is keyed by team, not by colour: the colour swap moves the teams, and
    an Order follows its team. `client_uuid` is the pad's id of the pair, on each of its rows: an
    index, not a unique key. `recorded_at` is the server's time; no tap time is stored, because
    the first pair the server receives counts (ruling 1255). Two partial unique keys on the rows
    not voided, `match_orders_place_key (match_id, team_id, place)` and
    `match_orders_position_key (match_id, team_id, position)`. The read rule, the publication and
    `REPLICA IDENTITY FULL` are those of `match_lineups`; no web role writes it.
    - **One write**, `record_match_orders`, the pair in one call or the skip mark. It reads the
      bout's teams, `started_at` and `status` `FOR SHARE` (`FOR NO KEY UPDATE` for a skip, which
      writes the bout row). A resend of this bout's own pair (`client_uuid`) answers the live
      pair and writes nothing. Else it refuses `orders_not_a_side` (the teams are not the bout's
      two) and `orders_incomplete` (a team's places are not 1 to its size, a number twice, a row
      twice, or a row that is neither that team's holder of that number nor a Reserve of that
      team; a retired row passes the same test, ruling 1277). With a live pair: `replaces` names
      it and the bout has not started → it is voided (`entered_again`, ruling 1253) and the new
      pair goes in; `replaces` names it after the Start → `orders_bout_started`; otherwise
      `orders_already_declared`. "Started" is `started_at is not null or status <> 'scheduled'`,
      so a reset bout takes a `replaces` again (ruling 1306), and a bout ended by a forfeit with
      no Start does not. With no live pair, a pair is stored whatever the bout's state: a pair
      entered offline before the Start and received after it is shown. Every read and void by
      `client_uuid` also filters `match_id`.
    - **The skip mark**, `matches.orders_skipped_at` ("Start without orders", ruling 1257): set
      once (only when null), whatever the bout's status; nothing clears it, a reset and a later
      pair included. The organiser's bout page reads "Started without declared orders"
      (`organizer.matchDetail.startedWithoutOrders`).
    - **The switch**, `tournaments.blind_line_up` (off by default): a Tournament column, not a
      setting of `ruleset_config`, so it moves no fingerprint and locks no rule. The API refuses it
      on an individual Tournament (`entrant_kind_field`) and turns it off on a switch to
      individual (`apps/api/src/modules/events/tournament-kind.ts`); the settings screen draws it
      under the team size, team only. The bout summary carries it (`blindLineUp`).
    - **Kept with the history.** `team_slot_is_referenced` asks six keys, the sixth
      `match_orders_team_slot_id_fkey`, so a roster save or a force delete keeps (retires) a row
      an Order names. The re-fill trigger function voids the bout's live Orders too
      (`voided_reason = 'refill'`, ruling 1199); the colour swap does not. A Match reset keeps
      them (ruling 1306): `match_orders` is not in `RESET_ENTRY_TABLES`.
    - **The doors** (`apps/api/src/modules/orders/`). `POST matches/:id/orders`: who may write is
      who may score the Match, and it is open on an archived Event (a resend is answered). The
      body is `clientUuid`, then exactly one of `teams` (two) and `skip`, and `replaces`; the
      pad sends an absent one as null, which the door takes. The replay comes first (this bout's `client_uuid` answers the bout's live pair now; another
      bout's is `entry_id_taken`), then the frozen Event, the bout gone or locked, and a team not
      a side. A named row of another team is cleared, its number kept, and logged by ids. There
      is no reset check: a pair queued before a reset is taken after it. A member's row that goes
      between the check and the commit fails the call (23503 on the slot key, or
      `orders_incomplete` when a second check clears a row the first one kept): the door checks
      the rows again and calls once more, never more than twice. A second 23503 is a 500
      (`unreadable`), on purpose: `databaseFailed` would answer 400 for every `23…` code, and the
      pad would hold a pair that a later send could store; on a 500 it sends the pair again. A
      23505 is another pair that committed first, or this one sent twice at once (then
      answered). `orders_already_declared`
      and `orders_bout_started` are 409; `orders_not_a_side` and `orders_incomplete` are 400. A
      failed read on the write's path is a 500, never a 400 the pad would hold. The answer is
      `{ orders: DeclaredOrders | null }`. `GET matches/:id/orders` is public, under the public
      live read's throttle; a bout the reader may not see answers `{ orders: null }`.
    - **Readers.** One read for all the bouts of a summary or a piste read
      (`apps/api/src/modules/orders/orders-read.ts`, live rows, the ids cut into pieces of 200,
      each paged by id). `summaryTeams` adds `orders` (`DeclaredOrdersAnswer`: the pair, null for
      none or a bout of no team, `'unknown'` when the read failed, logged once) to the pad's
      summary, the piste read, the public summary and the TV payload. A pair lists its teams by
      team id: a reader finds a team by its id (`orderOf`, `@myclash/types/lineups`), never by its
      index.
    - **Copies.** The archive carries the rows, voided ones too, with one new `client_uuid` per
      source pair (`clientUuid: 'pair'`; `'fresh'` would give each row its own; "The archive"
      below). A person's data export names the pairs she recorded (`by_user_id`) and the pairs
      of her own bouts, whoever recorded them (`match_id`), in `exchanges.csv`.
  - **Slot stamps** (0297): a hit, a card and a protest carry, per side, the row and the number of
    the member on the piste (`red_team_slot_id` and `red_position`, the same for blue; one stamp,
    `team_slot_id` and `position`, on a card or a protest). A stamp is a row and a number (ruling
    1180, ADR-022): the number stays when the row goes. The API checks a stamp against the bout's
    teams and clears one that does not fit (ruling 1183); a body with no stamp is a pad of before
    2b and is saved as before. An edit of a hit keeps its stamps (ruling 1178). The colour swap
    swaps the stamps with the colour and the deltas (ruling 1193). A hit and a "Duel lost" name a colour,
    so the pad does not send the swap while the tablet holds one of the bout the server does not have
    (`offline/colour-swap.ts`).
  - **Retired rows** (0298): the roster write keeps a member's row when nothing changes, and
    retires a row it takes off (`retired_at`) for one of two reasons: a hit, a card, a protest, a
    line-up or an Order names it (0301 adds the Order), or the team has a Match that is
    completed, in play, started or past its planned time ("the roster at the time", ruling 1194:
    a result typed later for a bout with no start is told by the roster of its planned time). Any other row is deleted. Rule 8 and the
    roster reads read live rows only. The hidden-entrant read takes any row in a hidden Tournament
    as a draft entry, a retired one too (the safe side: she stays hidden), and only a live row as
    a public one.
  - **A bracket re-fill voids the bout's line-ups** (0300, ruling 1199): the trigger
    `matches_refill_voids_lineups` on an update of a bout's team columns voids every live row of the
    bout (`voided_reason = 'refill'`), the row of a team that stays included, and empties the slot
    ids of the bout's voided hits (their numbers stay), so a team that left can be deleted. It
    fires only when the pair of teams changes: not on the colour swap, not on a write of the same
    two teams, and not when an empty side is filled (Lyon wins its quarter-final, the semi-final
    is (Lyon, none), the other quarter-final writes (Lyon, Paris): Lyon's row stays). A side
    cleared still voids, and a fill after it finds the rows voided.
  - **The doors**: `POST matches/:id/lineups` records a tap and `GET matches/:id/lineups` lists a
    Match's rows, voided ones included (`apps/api/src/modules/lineups/`). Who may write is who may
    score the Match. A tap must say when it was made (`sentAt`, placed by `pressedAtServer`). What a
    pad can meet: `event_results_frozen`, `match_not_found`, `match_locked`, `lineup_not_a_side`,
    `clock_press_too_old` (a tap older than a day, the clock press's code), `scored_before_reset`,
    `entry_id_taken` and `database_refused`; a 5xx is sent again with the same `clientUuid`. A
    replayed `clientUuid` answers the stored row. No hit is ever blocked by a line-up.
  - **Readers**: the bout read and the pad's piste read carry both teams' live named members on
    request (`matchSummaries(…, { withTeams: true })`, `matches/summary-teams.ts`). They are
    public on the terms of the public team page (the design's "Public team page" row: hidden
    while the Tournament is a draft, by the same rule as the roster), gated by `canReadBout`; a
    failed roster read makes a team side `'unknown'` (a side that is no team stays `null`, so slice
    2b's pad keeps the members it holds) and logs a warning. The TV payload says who is on for
    each team side (`redOnPiste`, `blueOnPiste`, `@myclash/types/lineups`): `null` when there is
    no line-up yet, `'unknown'` when the line-ups could not be read (the fault is reported; slice
    2b's TV keeps the last name it knew). The gear wire names each member's row (`teamSlotId`).
  - **Screens** (slice 2b): the pad asks "Who starts?" and offers "Change fighter", queues each
    pick as its own row and stamps every hit, card and protest at the tap (§10.2, "Who is on the
    piste, on the tablet"). The pad, the TV and the public live page name the Fighter on the
    piste under each team (the live screens: §9.2), and the pad's gear panel marks
    the two on the piste.
  - **The archive** carries `match_lineups`, `match_orders` and the stamps, with the ids mapped on
    a restore. A restore empties the PIN tablet (`staff_account_id`) on clock presses, hits, cards,
    protests, line-ups and Orders (ruling 1274): the tablet is the source Event's and is deleted
    with it, so a kept id would make the restore fail once the source Event is gone.
- **A member's own pages show her team** (slice 1c-2b). A team Tournament has no Registration: a
  member's seat is her entry there: her live seats, Slot holders and Reserves alike. A Reserve
  fights every team Match like a Slot holder (ruling 1106). A Match not finished is today's
  roster's (ruling 1189). A finished one is whose fought it, judged for each of its two teams apart
  (ruling 1198). A team with a record of the Match (a line-up row, or a hit stamped on its side,
  none of them voided): the members a line-up or a stamp names, retired since or not (ruling 1182).
  A team with none: the members live at the Match's time (ruling 1194): its start; with no start,
  when it was planned (a result typed at 18:00 for a 10:00 bout is the 10:00 roster's); with
  neither, its end; with no time at all (a restored archive), the roster now. One owner answers
  both, from one read of the Persons' rows, live and retired (`boutsFoughtBy` in
  `apps/api/src/modules/teams/fought-bouts.ts`, paged by id). `liveSeatsOf`
  (`team-roster-read.ts`) stays for the readers that look forward only: the desk's next bout and
  the gear table.
  - **Her schedule** (her own page, the guest schedule, the person page and "Next up") reads her
    bouts by her Registrations, her live teams and the ids of those she fought in one read
    (`ownBoutsFilter`, `apps/api/src/modules/persons/own-bout-side.ts`), and leaves out a finished
    one she did not fight. Her side, score and result are her team's, judged by side key, with her
    sides told per bout (`ownSidesOf`): a member who moved fought one team's bouts, then the
    other's. A team opponent is named by its team, and each bout carries `teamName`. MCP
    `my_schedule` and `my_upcoming` answer it as `team`.
  - **Her bracket ends when her team is out** (ruling 1275), whoever fought the losing bout: her
    result is her team's (ruling 1131). Anna fights Lyon's won quarter-final, Ben the lost
    semi-final: Anna is free from the semi-final's end. Her bout list still shows only what she
    fought. `busyBlocks` (`@myclash/schedule-core`) takes her team's bouts of the bracket she did
    not fight, for the elimination only (`fight-spans.ts`; the bracket read carries each bout's
    teams and result). A member who left after a won bout is free when the team is out. A member
    who fought no bout of the bracket has it on her page while her team has a bout left there (by
    her live seat), and not after: free once her team is out, the same answer. Every reader of her
    spans follows: her own page, the person page, and the two Workshop booking pages. MCP
    `my_schedule` lists bouts, no spans.
  - **"My events"** flags a seat's Tournament: `registered` is true, `registrationId` stays null,
    she is a competitor, and `team` holds `{ id, name, position }` (`position` null for a Reserve).
    It names her team's Pool, read by `pool_members.team_id` (`apps/api/src/modules/me/my-team-seats.ts`),
    and counts her team's bouts by side key, each bout once: those not finished by her live seat,
    the finished ones as she fought them. A Tournament she fought in and left is flagged too, by the
    team she last fought for and the place she held there. The web shows "{team} · Seat {n}" or
    "{team} · Reserve". A seat in a Tournament hidden from her is neither flagged nor counted. Her
    personal Tournament page rings her team's Pool by side key (ruling 1137). A seat of a team
    taken out of its Tournament stays on her "My events", with no mark, while a withdrawn Fighter's
    entry leaves that list (ruling 1369, named).
  - **The check-in desk** gives her next bout as the earliest, by instant, of her Registrations'
    bouts and her teams' bouts (`apps/api/src/modules/checkin/next-bout-read.ts`); a team bout
    shows the team name after the Lice (`NextMatch.teamName`, `@myclash/types/checkin-roster`). The
    gear table adds the weapon of each live seat's team Tournament of this Event to her weapons,
    once each.
  - **The pad's gear panel** names every member of both teams, each with her own latest check for
    the bout's weapon: the Slot holders by Slot number, then the Reserves with a mark (rulings 1113,
    1136; `apps/api/src/modules/checkin/match-gear-read.ts`, wire `@myclash/types/match-gear`,
    `GearSideChips.tsx` in web-staff). A team read back with no member shows one chip "{team} · no
    names yet". A side the server does not know is `members: null`: a failed roster read, a team the
    read does not return, or a roster of another Tournament than the bout's. The pad shows nothing
    for that side, the other side still answers, and a warning names the bout and the team. The
    panel is online-only and renders nothing offline.
  - A failed read fails each of these answers, never an empty day (ruling 1138), and each read
    with no bound of its own is paged by id (`readEveryRowById`, `readEveryRowInChunks`).
- **A team on show** (slice 4a; rulings 1246-1249, 1250 for the bout page, 1299). The public reads
  a team's members, its bouts and who scored. Nothing new is stored, and no migration: "who
  scored" is worked out from the Exchanges at each read, by the scorer (§7.1, "A team bout's score
  says what each Exchange gave").
  - **Who scored** (`GET matches/:id/team-scorers`, `@Public()`,
    `apps/api/src/modules/matches/team-scorers.controller.ts`). It is asked when a bout is
    completed, never in a live loop: by the bout page, and by the TV for its top-scorer line
    (§9.2, "The TV's one 'who scored' read"). The id goes through `ParseUUIDPipe`. A bout hidden from the
    reader (`matchVisibility`), an unknown one, an individual one and one with a side not known yet
    answer 404 "Match not found"; for the last three no scorer runs. The answer is each round's
    board (`rounds: [{ round, red, blue, zeroed }]`), `roundsWon`, and one table per team (`red`,
    `blue`). A team with no named member and no hit stamped with a member has none (null, ruling
    723). A table (`teamScorers`, `matches/team-scorers.ts`, pure) has one row per person on the
    piste, keyed by the Person behind the stamp's member row, so a Reserve on number 2 and the
    member who held it first are two rows, and one person on two member rows (a roster save gives
    a person who changes number a new row, 0298) is one (rulings 1180, 1282); two namesakes are
    two Persons, two rows. One row per number with no named member ("Fighter 3"); and one "No
    Fighter recorded" row for the hits with no stamp (rulings 1183, 1188). Each row has, per round
    (`byRound`) and in total, `scored` (what its team gained on the row's Exchanges) and `taken`
    (what the other team gained on them). Cards are in no row: `fromCards`, per round (ruling
    1249). So on a round that counts up and is not zeroed, the round's column plus its cards is
    the round's board, with two exceptions. A bout ended by forfeit or black card after hits were
    scored: its board holds the score the forfeit's policy wrote, not the hits' (only
    `keep_current` keeps them). The bout page then shows the tables, and one muted line that says
    so only when some round's board, not wiped, differs from its column plus its cards
    (`endedOnTheForfeitsBoard`, ruling 1302): under `keep_current` the line would be untrue. A
    corrected result (`override`) also writes a board that is not the hits': no line. And a
    closed round whose correction was refused (a late hit from the pad's queue, a colour swap:
    `ScoringService.correctedSnapshots`) keeps its old snapshot beside a sheet that no longer
    gives it. `top` reads the totals of the rows that name a person:
    `{ scored, names }` for one or two, `{ scored, tied }` for three or more, null when the best
    total is 0. Names (`matches/team-scorer-names.ts`): a live member's from the live roster
    (`teamRostersOf`); a member who left, or was force-deleted, from her member row, read by the
    ids the hits stamped, with its Person; a row that read does not return is "removed" (ruling
    1181).
  - **The person key stays in the server** (calls 15, 18). A row's key (`p:<Person>`, the member
    row's id for a row with no Person, `n<number>`, or `none`) is internal: one helper
    (`scorerRowWire`), for the bout page and the team page, strips it and puts the row's
    `fighterSlug` in its place, read on the first member row the row met (every row of one Person
    links the same page). 4a's wires (`@myclash/types/public-team`, types only) carry no Person id,
    no member row id, no Global Person id, no birth date, no `checked` and no seed; the tests
    assert each wire's keys exactly. A team's id travels only as `sideId`: in the teams list, to
    join the side key the standings and the podium already carry, and on the team page
    (`team.sideId`), for its live refresh's `matches` bindings. A bout's id travels only as
    `matchId`, to build the bout page's address. Neither is shown. A `fighterSlug` is set only
    where the person's public fighter page answers, by `withFighterSlugs`' rule (`fighterSlugsOf`,
    `apps/api/src/modules/teams/team-member-links.ts`; call 19). Only a member row with a Global
    Person goes to that rule: a member with none, and a force-deleted one, has no link.
  - **The teams of a Tournament and a team's page** (`teams/public-teams.controller.ts`,
    `teams/public-teams.service.ts`, `teams/team-page.ts`, both `@Public()`).
    `GET events/:eventSlug/tournaments/:tournamentSlug/teams` lists the teams by name
    (`PublicTeam`: name, slug, colour, logo, size, the captain's name, the live members by number
    with the captain mark, the Reserves last, and `outStatus`, null while the team is in), `[]`
    for an individual Tournament. An out team stays listed, and its page answers (ruling 1343).
    `GET …/teams/:teamSlug` is a team's page: the Tournament's name and status (the page's way back
    and its Share rule), the team with each member's link, its bouts with voided ones out, and who
    scored. A bout's result comes from the stored winner (`ownBoutSide`), never from the scores; a
    bout of more than one round (`getEffectiveBestOf`) carries the rounds each side won
    (`ownRoundsWon`, `opponentRoundsWon`), else null. Who scored covers its running, paused and
    completed bouts with both teams known, `pricedSheets` once for all of them: each bout's table
    summed on the internal key (the Person), totals only (rounds of two bouts are not one round),
    and null when no bout has a table. A number with no named member is keyed by its number, so
    "Fighter 2" is summed across bouts. A bracket bout whose other side is not known yet is
    listed, never priced. The names come from the roster the page already read, and the team's
    own stamped member rows no roster holds (`scorerNamesFrom`): the opponents' are not read.
    One gate, one 404 per level (call 20): the Event by its slug through `assertCanReadEventRow`
    (its read selects `event_kind`; the gate returns on a missing row, so the service throws
    `eventNotFound` itself), then the Tournament through `hiddenFromReader`, as
    `events/match-config.ts` does. An unknown or hidden Tournament and an unknown team answer the
    Tournament's words (`tournamentNotFound`, beside `eventNotFound` in
    `common/auth/event-read-gate.ts`, the one owner of the public Tournament gates' 404); a club
    member reads a draft's. A rename keeps the slug, so the address. The page has the public live
    reads' throttle (§14.3); the list keeps the default. Two races, named in the service. The page
    reads the bouts, then the scorer reads them again: a bout voided between the two still counts
    once; a bracket side cleared between them fails that one answer. A roster saved while the page
    reads: a member row the save retired, or one stamped after it, is read by its id with its
    Person, so her hits still sum on her. The next read wins.
  - **The pages** (web-public). `/e/<event>/t/<tournament>/team/<slug>` is drawn on the server. It
    tells search engines not to list it (`robots: { index: false }`, ruling 1248) and is in no
    sitemap. It has no `loading.tsx` of its own: the Event's covers it, so the status is sent
    before `notFound()`, and a draft's team page answers "Page not found" with HTTP 200, as every
    page under `/e/` does. Its address is `teamPagePath`'s, for Share too. Each bout opens its bout
    page with the team page as the way back (`boutPageHref`); that Back link reads a plain "Back"
    (`backLabelKey`). Who scored is a section with its heading, as Members and Bouts; the table's
    caption says the same words to a screen reader only. One component draws who scored,
    `WhoScoredTable` (`app/e/[eventSlug]/_components/`): the team page's totals and the bout
    page's tables. It takes the translator as a prop, so a server render and a client part draw
    the same markup. The bout page shows one table per team under the result of a completed bout
    between two teams (`match/[matchId]/who-scored.tsx`, ruling 1250). On a bout of rounds: a
    column per round, the total, one Taken column (a total), "Rounds won {own}–{other}" above it, and "From cards" as a
    footer row, per round, when a card gave a point in any round. A round's header reads "R1" on
    screen and "Round 1" to a screen reader. A bout of one round keeps the totals layout. A round
    the doubles limit wiped (`zeroed`) gets one muted line under the table: its hits are still in
    the rows. A team with no rows (no hit, as after a forfeit before the first hit) has no table.
    A bout ended by forfeit after hits may add the forfeit's muted line (ruling 1302, above). A
    failed read shows no table and logs it; a 404 (an API older than the route) logs a warning. The
    Tournament page reads the teams list on a team Tournament only, with the login header, and
    builds the team links by `sideId` (`app/e/[eventSlug]/_components/team-link.tsx`, shared with
    the bout page and the Participants page; `teamPagePath` encodes the two slugs). Its
    Participants tab then shows the teams (`TeamsPanel.tsx`) and follows that list alone: the
    participants route is not asked. A failed list read shows no team link and no tab, and logs
    it. A team's name links to its page in the standings by Pool, the final ranking, the Podium tab
    and the Teams tab. It stays text in a Pool card (the card is one link), in the Overall
    standings (the name is inside a button), in a bracket card and a Pool bout row (buttons that
    open the bout, call 6), and on the bracket tab's podium. The bout page links both teams: the
    summary carries `redTeamSlug`, `blueTeamSlug` and `tournamentSlug` (`teamLinksOf`,
    `matches/summary-teams.ts`).
  - **The Event's Participants page lists a team's members** (ruling 1246, call 22).
    `listPublicParticipants` reads the live seats of the team Tournaments the reader may see
    (`readTeamSeats`, `apps/api/src/modules/events/participant-team-seats.ts`, over
    `teamRostersOf`: an individual Tournament is not read, a retired member is left out) and adds
    each as a Tournament entry of her Person's row (`addTeamSeats`): `registrationState: 'active'`,
    so the Event home counts her as a participant, and `team: { name, slug }` (null on a
    Registration's entry). A seat is keyed by Person, as an entry is, and added before the staff,
    so a referee who fights only in a team is one row. An Event whose only Tournament is a team one
    lists its members. The pill reads "Team Open · Lyon" and links the team page
    (`participants/_components/ParticipantsList.tsx`). An out team gives no seat (ruling 1367): its
    members leave the list and the Event's participant count, as a withdrawn Fighter does. The
    Teams tab and the team page still show the team, marked (ruling 1343). `publicRolesOf`
    (`apps/api/src/modules/persons/public-person-roles.ts`, the one owner of a person's public
    roles) counts a live seat in a team Tournament the reader may see as competing (`liveSeatsOf`),
    so the person page and the People search show a team member as a competitor. A seat of an out
    team does not count, as a withdrawn Fighter's entry does not (ruling 1367): the seat read
    carries the team's status with its name (`LiveSeatOfTeam.teamOut`), and `publicRolesOf` skips
    it. The gear check and the next bout read the same seats and keep an out team's members. A
    failed seat read fails the answer, never "no member".
- **A Tournament has one, two or three pool rounds** (S2 part 2, ADR-023; migrations 0313 to 0316).
  `tournaments.format_json` holds the rounds, the cut after each (`goOn`, null = everyone; `by`:
  `overall` or `by-pool-place`) and the ranking card (`last-round`, `stage-first`, `score-first`);
  null is Pools, one round, then single elimination (`DEFAULT_FORMAT`,
  `@myclash/types/tournament-format`), and a stored value that is no format throws when read
  (`tournamentFormatOf`). It is never part of the ruleset config. A pool round
  is its own Pool phase: `phases.round` (1 to 3), one Pool phase per Tournament and round
  (`phases_one_pool_phase_per_round`), and `phases.drawn_at`, set when a later round gets its names
  (round 1 is drawn by being made). The database refuses a round above the format, a format below the
  rounds that exist, and several rounds beside a Swiss phase. A team Tournament plays rounds too
  since 0327 (slice 6, ruling 1427; `tournaments_team_format` keeps no Swiss and no double
  elimination for it).
  `tournament_phase_venues.round` and `event_programme_blocks.competition_round` give each round its
  venue and its time block (0314). The Pool phases are read by one function, `poolPhasesOf`
  (`phases/pool-phases.ts`), which a test holds (`pool-phase-reads.test.ts`); the format by
  `formatOfTournament`. Pools go on counting: round 2 starts at Pool 5 after Pools 1 to 4.
- **A round seats either kind** (slice 6 part 1, rulings 1427 to 1436; migration 0327).
  `write_pool_round` reads the Tournament's `entrant_kind` once and writes each seat and bout side
  in its kind's column; a bout had names when any of its four side columns has one, and such a bout
  is replaced, never renamed. Every read that sizes, states or draws a round takes the kind
  (`roundContext().kind`, `stillInIds`, `outSinceByEntrantOf`, `metPairsIn`; a team has no club,
  so `clubsOf` reads none). The message at the draw goes to every live member of a team with an
  account (`teamAudienceOf`). A round is drawn balanced, by strength, or at random (`drawRound`,
  `@myclash/rules/scheduling`): at random deals the field sorted by id and shuffled by a seed the
  server draws (`shuffledWith`), stored with the draw; "Draw again" at random of a round drawn at
  random keeps that seed, so a correction moves only those it moves (`keptSeed`). Levels, reserves
  and "move up" seat teams too (slice 6 part 2, migration 0328): the three seat writers
  (`pool_seat_replace_refusal`, `replace_pool_seat`, `move_up_pool_seat`) find a seat and its bouts
  by the entrant's id in both kinds of column (an id is a Registration's or a team's, never both)
  and take as the reserve a Registration still in or a team still in of the same Tournament, so a
  Registration sent for a team's seat is `taken`. The level of each seat (`tiersOfRounds`) and the
  reserve's seat and out reads key by side key, so Upper teams rank above Lower ones across rounds.
  A replaced team bout is a new bout: its line-ups, order and Armoury weapons go with the old one.
- **A cut may have levels** (S2 part 3, ADR-023 amended; migrations 0319 to 0321). A cut's `tiers`
  (null: none) gives the next round Lower Pools beside the Upper ones: `lower`, how many fight in
  them (null = everyone else still in), and `back`, what the Lower Pools lead to at the step after
  (`places`: nothing, the Upper level alone goes on; `seats`: a number of its seats; `common`: both
  levels read as one table). The cut's `goOn` is then the Upper level's size. A Pool of such a round
  holds its level in `pools.tier` (`upper` or `lower`, null in any other round, `pools_tier_known`);
  `prepare_pool_round` and `write_pool_round` write it. Every read that names a Pool sends it
  (`tier`, or `poolTier` beside `poolRound`), and every screen says "Upper" or "Lower" beside the
  Pool's name through one label owner per app.
- **The format owns the phases** (S3, ADR-024; migration 0322). `format_json` also holds `start`
  (`pools`, `swiss`, `pools-swiss`, `none`), `ending` (`none`, `single_elim`, `double_elim`), and the
  sizes the pages start from: `poolSize` (3 to 12) and `bracketSize` (one Generate bracket takes:
  `BRACKET_SIZE_CHOICES`), null for the page's own. A format stored before S3 reads Pools then single
  elimination, and an archive restore widens it to its phases (`archive-format.ts`). One module owns
  what a format runs (`format-cards.ts`): `phaseTypesOf`, `formatUses` (what a screen shows),
  `bracketTypeOf`, the team rule `teamFormatIssue`, and the six cards (`FORMAT_CARDS`; a card is a
  name for a common start, rounds and ending, never stored: `cardOf`). `formatIssues` is the one
  owner of a save's rules, said by the API's schema and, in the organiser's language, by the screen
  before it saves. Every phase door (Generate pools, the first empty Pool, Generate bracket, Generate
  Swiss) refuses a phase the format does not run, 409 `{ reason: 'phase_not_in_format', phase }`,
  after the kind's own refusal and before any write (`phases/format-gate.ts`); a bracket sent no type
  gets the format's. The database backs it in a race: `phase_fits_entrant_kind` refuses such a phase
  (`format_phase_types`, the SQL twin of `phaseTypesOf`, pinned by a probe over every card) and
  `format_fits_phases` refuses a format that drops a phase that exists (`format_drops_phase`, also
  the API's own refusal, with the bracket's id and whether a bout of it started). The Format tab may
  still drop a bracket no bout of which started: it asks, deletes it through its own door, then saves
  (ruling 66). The club's Event list answers `phaseUses` (an OR over its Tournaments' formats, null
  for none), and the menu, the per-phase grid, the venue rows and the phase pages' pickers hide a
  phase no format uses. A link that names a Tournament without the page's phase still opens it: the
  page says so, with its Format tab, and offers none of the phase's buttons (ruling 67,
  `phaseChoices`).
- **Migration numbering is max+1**, and applied migrations are never edited — the runner
  checksums them and throws when one changes. `0001_init.sql` and `0085` still contain colour
  values the product has since abandoned; that is history, not live config.
- **Pool match labels are `L{lice}-P{pool}-M{seq}`, zero-padded** to the pool's width
  (`berger.ts`). Three reads sort that column as text in SQL; unpadded, `M10` sorts before `M2`.

Significant families and their migrations:

- **Leagues / Classement** — `leagues`, `league_organization_roles`, `league_user_roles`, plus league–tournament links, membership requests, groups and scoring systems (migrations `0015_leagues.sql`, `0069_league_membership_requests.sql`, and later). Cross-event standings aggregated from linked tournaments.
- **Directory groups (People Hub)** — `directory_groups`, `directory_group_members` (migration `0114_directory_groups.sql`). User-curated groups of global persons for the `/me` people hub.
- **AI subsystem** — organization-level AI provider settings, usage/budget tracking, organizer chatbot, and generated content: `ai_generated_content` (migration `0119_generated_content.sql` — the table is `ai_generated_content`; only the filename says `generated_content`; a regenerated text is a draft in `content` while the public keeps reading `published_content` until it is published, `0278_generated_content_published_copy.sql`, ruling 889) plus `fighter_ai_settings` (migration `0120_fighter_ai_settings.sql`) for fighter self-service AI, alongside the AI provider/usage tables (migrations `0115`–`0118`).
- **Referee compensation** — see §23 (migration `0027_referee_compensation.sql`).

### 5.2a Making a Tournament, and its settings

A Tournament is made by the creation wizard (`/org/[slug]/events/[eventId]/tournaments/new`), the
assistant, MCP or a script, and is changed in its settings (`…/tournaments/[tournamentId]/settings`).
The wizard asks only for what makes this Tournament different; its three steps are the first three
settings tabs, on the same fields.

| Wizard step | Settings tab (hash)                   | Holds                                                                                                                         | Fields (`tournaments/_shared/`)                            |
| ----------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Tournament  | Tournament (`#tournament`)            | kind, a team's size and blind line-up, name, link name, weapon, colour, caps; settings only: the logo, the presentation (§29) | `TournamentFields`, `tournament-form.ts`                   |
| Format      | Format (`#format`)                    | the venue of each phase; "Move matches now" (settings only)                                                                   | `PhaseVenuePicks`, `usePhaseVenues`                        |
| Match rules | Match rules (`#match-rules`)          | ruleset, penalty list, the forfeit rules in a fold (settings only, individual only), team bout, rules                         | `ruleset-move.tsx`, `PenaltyPickField`, `MatchRulesFields` |
|             | Team rules (`#team-rules`)            | a team Tournament only (§5.2)                                                                                                 |                                                            |
|             | Scoring pad (`#scoring-pad`)          | side colours, buttons, quick penalties, protest limit, a live sample                                                          | `display-form.ts`, `DisplayPreview`                        |
|             | Ruleset values (`#ruleset-values`)    | TF v1's own numbers; a ruleset with none says so                                                                              | `TfRulesetControls`                                        |
|             | Auto-lock, Recap (`#locks`, `#recap`) |                                                                                                                               |                                                            |

- **The first step makes the draft.** It sends no ruleset and no penalty list: the server gives the
  standard ruleset, and the Event's penalty list applies, else the built-in. The last button opens
  the settings.
- **One form, one Save per tab.** A rules tab or step reads the rules in force and sends only what the
  organiser changed (`useEffectiveRules`, `patchOf`). "Unsaved" is the same test: what a Save would
  send. Match rules sends the match format, the penalty ruleset and the forfeit changes together
  (`match-rules-form.ts`).
- **A ruleset move is never part of a Save.** It replaces the stored match rules
  (`ruleset-move-config.ts`), so with unsaved edits it asks first, and the screen reads the rules
  again after it. The wizard moves it at the pick; the settings at "Change ruleset". Once the
  Tournament started, only the audited re-pin moves it. All three doors (create, save, re-pin) freeze
  the version they pin (`freezeRulesetVersion`); a freeze that fails is reported and never undoes the
  write.
- **The recorded step.** `tournaments.wizard_step` (migrations `0144`, `0310`) is the highest step
  saved, 1 to 3, and null for a Tournament the wizard did not make: only the wizard sends it. The
  list offers "Resume setup" on the step after it; no step, or the last one, offers none. An Event
  archive older than `0310` may carry a 4, which its restore reads as 3 (`archive-wizard-step.ts`).
- **Cancel.** Before the draft exists it leaves. After, it asks: delete the draft (offered on a draft,
  to a reader who may edit it; `deleteTournament` is the judge), keep it for later, or stay.
- **The venues of the phases** say where new bouts are scheduled and move none. A read that fails
  closes the save: one made from it would write "none" over venues nobody saw.

### 5.3 Exchange semantics

The `exchanges` table is the single source of truth. The match score is **always derived** from non-voided exchanges; never stored independently. This guarantees the score is consistent with the visible exchange list and statistics computations.

**Type meanings:**

| `type`        | Meaning                                      | Score effect (TF_v1)                                                       |
| ------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| `clean`       | One fighter struck, no afterblow             | first striker gains `first_strike_value`; opponent +0                      |
| `afterblow`   | First strike, then retaliation within window | first striker gains `first_strike_value`; opponent gains `afterblow_value` |
| `double`      | Both struck simultaneously                   | neither gains points; counted toward double penalty                        |
| `no_exchange` | Halt, off-target, warning, etc.              | no score effect                                                            |

**Statistics columns derivation** (matching the lyonamhe.fr layout):

For fighter F in event E:

- `Dbl` = count(exchanges where match involves F and type='double')
- `✓1` = count(type='clean', first_striker=F, first_strike_value=1)
- `✓1-1` = count(type='afterblow', first_striker=F, first_strike_value=1)
- `✓2`, `✓2-1` analogous for value=2
- `✗1` = count(type='clean', first_striker=opponent_of(F), first_strike_value=1)
- `✗1-1` = count(type='afterblow', first_striker=opponent_of(F), first_strike_value=1) — F received afterblow opportunity? **NO** — `✗1-1` means F received first hit AND landed afterblow. Re-checking source page legend: "✗ indicates that the combatant received the first touch". So `✗1-1` = F was hit first (1pt) and F landed afterblow. = count(type='afterblow', first_striker=opponent_of(F), first_strike_value=1). The afterblow_value is F's afterblow; that's what makes the row.
- `Total` = sum of all above
- `Ratio` = Dbl / Total

**Current implementation (migration 0128): computed on-read** via the `fighter_exchange_stats(tournament_id)` Postgres function, scoped to one tournament. (The original `mv_fighter_exchange_stats` materialized view was dropped: its refresh trigger only `pg_notify`'d a channel with no listener, so it served stale data; the on-read function is always fresh and nets afterblow points correctly for both scoring modes.)

### 5.3a Protests

A protest ("réclamation") is one tap on the scoring pad when a Fighter disputes the referee's
call. It is its own entry of the Match, beside its Exchanges and cards, in the table
`match_protests` (migration `0276`): `client_uuid` (unique), `match_id`, `tournament_id`,
`registration_id` (the Fighter who protests, red or blue), `sequence`, `round_number`,
`clock_time_ms`, `occurred_at`, `recorded_at`, `by_user_id`, `staff_account_id`, `voided`,
`voided_reason`.

- **Order.** `sequence` comes from the pad's one counter, which Exchanges and cards already
  share, so a protest takes its place in the Match's history. The database keeps it unique among
  the protests of a Match only (`UNIQUE (match_id, sequence)`), as each of the other tables does
  for its own rows: the pad's counter, not the database, keeps the three apart.
- **Never the score.** A protest calls no score recompute and no ruleset reads it. The protests
  service holds no scoring service at all (hard rule 1).
- **Doors** (`apps/api/src/modules/protests`), in the card's style: `POST matches/:id/protests`
  records one (a resend with the same `client_uuid` answers the saved row; refused on a bout not
  started, scored before the last reset, locked, or on an over Event unless a super admin; taken
  between rounds and on a completed bout, stamped with the bout's `current_round`);
  `PATCH match-protests/:id/void` voids one (on an over Event, a super admin's only, as a card's
  void); `GET matches/:id/protests` lists a Match's protests, voided ones included, in `sequence`
  order. Who may record or void one is who may score the Match (`authorizeMatchScoring`).
- **Reset.** A Match reset voids its live protests, as it voids its Exchanges and cards
  (`MatchesService.resetMatch`, `revertMatchToUnplayed`): a Match fought again starts at zero
  protests.
- **Read rule.** The readers of `match_penalties`: anyone, for a bout of a published, running or
  completed Event and Tournament (`match_protests_select`); the API's list answers `[]` for a bout
  the caller may not see. Only the API writes the table. Live updates carry it (`REPLICA IDENTITY
FULL`, the `supabase_realtime` publication).
- **Limit.** A Tournament may set a protest limit and one penalty of its list to offer past it,
  on the Scoring pad tab of its settings. Both live in the scoring config (`display.protests`:
  `limit`, `offerPenaltyRef`) and have one reader, `protestRulesOf`
  (`packages/types/src/scoring-config.ts`); a Tournament saved before the limit existed reads as
  no limit and no offer. The server decides nothing from the limit: it stores a protest at any
  count. Past the limit the pad records the protest first, then asks whether to give the chosen
  penalty; "No" changes nothing. It offers nothing between rounds or after the end, where it takes
  no card.
- **Shown.** The pad's chip and the TV scoreboard's (`TvProtestChip` in `@myclash/ui`) show the
  count, or `count/limit` with a limit, in the warning colour from the limit on. Voided protests
  are never counted, here or below.
- **Statistics.** A fighter's private dashboard shows the protests she made, under her penalties
  and with the same Event and weapon filters (ruling 846). A referee's private history shows the
  protests faced, per Match, counted for the declarant referee as a card is (ruling 850); the
  public referee page reads none. The Event statistics table has a "Protests" column that counts
  completed Matches and the declarant only (ruling 852). No card total changes with a protest.

### 5.4 Match-level statistics (timing)

From `match_events` and `exchanges`:

- **Match duration (active)**: sum of intervals between `start`/`resume` and `halt`/`end`. Persisted as `matches.duration_active_ms` when the `end` clock action fires.
- **Match duration (total)**: `ended_at` minus the clock's `startedAt`, the origin of the pad's "Temps total" (below), so a referee's clock Reset restarts it too; not `matches.started_at`, which keeps the bout's first Start. Persisted as `matches.duration_total_ms` when the `end` clock action fires.
- **Judging overhead**: `duration_total_ms − duration_active_ms` — time spent outside active fighting (deliberation, cards, border calls). Available to organisers via the match list (`GET /api/v1/matches?phaseId=...`).
- **Time between exchanges**: `exchanges.duration_since_prev_ms`, computed at insert.
- **Currently running matches**: `matches WHERE status='running'`, indexed for the live view.

The scoring pad displays both the active fight clock and a secondary "Temps total" wall-clock elapsed timer that ticks continuously once a match starts (including during halts), giving referees real-time awareness of judging pace. It counts from the clock's `startedAt` (the shared fold, `packages/rules/src/clock.ts`). The referee's clock Reset clears it, and the next Resume starts it again at zero. "Start round N" of a best-of match writes the same `reset_clock` row, but keeps it: the server folds a `reset_clock` that follows a `round_advance` row with `opensRound`, so the timer covers the whole match.

### 5.4bis Venues, and what `event_kind` changes

`docs/HIERARCHY.md` is authoritative on vocabulary and carries two facts this document used to
imply the opposite of.

**A Venue is a place; a Lice is where matches happen, and they are not the same tree.** An
organization owns Venues, each with optional Venue Areas and a `venue_lices` catalogue of reusable
names. An Event owns Lices (`lices.event_id` required), each pointing at its physical home through
nullable `venue_id` / `area_id` — nullable because an operator may create a lice before linking it.
A Match is placed only on a Lice of its own Event: the API refuses another Event's Lice at every door
that takes a Lice id from its caller (`apps/api/src/modules/lices/lices-in-event.ts`), and a trigger on `matches` refuses it underneath
(migration `0197`).
**A Venue Lice is not a Lice**: it is setup data that event creation copies from, and nothing is
ever scheduled onto one. Served by `apps/api/src/modules/venues/`. Linking a Venue that hosts
Tournaments copies its catalogue into the Event, in order (its sort order, then its name: one
fixed order, review m1), once: only while the Event has none of its Lices yet. One owner says what
a link copies (`venues/venue-copies.ts`, `venueCopies`): the link's write (`seedLices`) copies what
it answers, and Claude's venue draft shows it (§28.5g). Both writes of a link (`setEventVenues`,
`ensureEventVenueLinked`) copy the Lices before they write the link: a failed copy leaves no link,
and the next save copies them (review m2). The race the other way, named: a copy that lands, then
a failed link write, leaves the Lices and no link. Claude's venue draft then closes "Partially
applied 0/1" although Lices were written. It recovers: `setEventVenues` counts a Venue whose Lices
are in the Event as one of its Venues, and a new Claude draft shows "copies no piste" and writes
the link (ruling 1057).

**A Lice where a bout has been fought is never deleted** (slice S4, ruling 1057 choice 3). Deleting
a Lice sets its bouts' Lice to none (`matches.lice_id` is ON DELETE SET NULL) and removes it from
the scoring logins given it (`event_staff_lice_assignments`, ON DELETE CASCADE). The owner,
`LicesService.delete`, refuses a Lice with a fought bout, at every door: 409
`lice_has_started_bouts`, in words with no id. "Fought" is `matches/fought-match.ts`'s rule
(`started_at` set, or a status in `FOUGHT_STATUSES`); a voided bout blocks nothing. The probe and
the count of what a delete reaches live in `lices/piste-bouts.ts`. Two more rows follow a delete
and are left out of that count (ruling 1057, review m4): a referee duty of the Lice's own scope is
deleted with it (`referee_assignments.lice_id`, ON DELETE CASCADE, migration `0179`), but no code
writes one now (the referee board writes Pool and Match duties only); and a scoring tablet's
check-in report loses its Lice (`scoring_device_sync_reports.lice_id`, ON DELETE SET NULL,
migration `0279`), history that names no one's work. The race, named: a bout started
between the check and the delete loses its Lice. Removing a Venue from an Event
(`setEventVenues`) is stricter: it deletes its Lices only when they have no bout at all.
`LicesService.createMany` adds several Lices in one insert, after the Event's last one, behind the
editor bar (Claude's `create_lices`); two adds at once can share sort orders (named there).

**`events.event_kind` is `standard | test | club`** (migration `0162`). It is not cosmetic: a
`test` Event is hidden from the public as a draft is, and left out of public listings. A `club`
Event is public and listed, but its results reach no ranking, career statistic, League or HEMA
Ratings export (the predicates in `packages/types/src/event-kind.ts`). `GET /events/:slug` returning 404 for a test Event to anybody outside its club is
the policy working; a member of its club reads it (`isPublicEvent`, `assertCanReadEventRow`: ONE
rule for a draft and a test Event, operator ruling 2026-10-13). Anything counting or listing
events has to say which kinds it means.

**An Event's web address (`events.slug`, `/e/<slug>`) is unique across MyClash** (ruling 1052,
migration `0330`, index `events_slug_key`), not only inside one club: every read by address (the
public pages, the staff sign-in, Claude) looks across all clubs, and two Events of one address
broke both. One owner says whether an address is free (`apps/api/src/modules/events/event-slug-free.ts`):
the Event's create and edit and the archive restore ask it. A taken address is a 409
`event_slug_taken` with `details.suggestion`, the first free of the address with the club's own
address, then with 2 to 9; the unique index refuses the race the check cannot see, and that 23505
answers the same 409. The new-Event form words it in the reader's language. An Event's address
from a name is `eventSlugFromName` (`packages/types/src/event-slug.ts`, at most 100 characters),
for the form and for Claude.

**One owner makes a slug from a name** (`packages/types/src/slug.ts`): `slugFromName` drops accents
("Épée" is `epee`), spells out œ æ ø ł ß, and makes each run of other characters one hyphen;
`slugCharacters` does the same to a slug box as it is typed and keeps a hyphen at the end.
`SLUG_PATTERN` is the one pattern the API's schemas hold a slug to. Every form that suggests a slug
(Event, Workshop, Tournament, League, club, scoring system, file names) and the API's League slug
call them, each with its own cap.

**Swiss is a first-class format**, alongside pools, single-elim and double-elim — not a variant of
one. It has its own tables (`swiss_rounds`, `swiss_entrants`), its own module
(`apps/api/src/modules/swiss/`), and its own staffing path.

A round and its bouts are written in one step under the phase's row lock (`swiss_commit_round`,
migration `0243`), which re-checks the field the round was planned from and answers "stale" (the
API plans again) when a withdraw or a put-back landed meanwhile; a withdraw (`swiss_withdraw`), a
put-back (`swiss_put_back`) and the delete of the last round (`swiss_delete_last_round`, `0244`)
take the same lock. A Swiss fighter's pairings follow their status (slice B-Swiss, `0244`): while
they are out, whatever the cause, they are withdrawn from the next round of every Swiss phase they
are in (`withdrawn_by = 'status'`) and their paired bout not started is forfeited (rulings 77, 123);
once nothing holds them out, they are put back unless a round was paired without them meanwhile
(ruling 81), and never over a withdrawal by hand. A forfeit that ends a round's last bout pairs the
next round (ruling 109). A phase that is over (finalised, or its last configured round fought,
`swiss_phase_over`) is left alone by a status change, a forfeit on it included (rulings 125, 126).
Once it reopens (Resume, or more rounds), the fighters it did not follow while it was over (out, or
back in but still withdrawn by their status) are settled again, so they follow it as a running
phase: out, withdrawn from the next round; back in, put back unless a round was paired without them,
their forfeits voided (rulings 127-129). Of two fighters out on one bout, the first to leave forfeits
it (ruling 131); no round is handed on before every one of them is settled.
"Put back in the pairings" on the Configure tab puts any withdrawn entrant back, refused while the
fighter is out of the Tournament; the rounds they missed count nothing (`missed_rounds`, rulings 108,
121, 122).

### 5.5 Lifecycle state machines

> **What is actually enforced.** The `CHECK` constraints below restrict the _set of legal values_; they
> do not constrain transitions. Nor does the service layer — `MatchesService.updateStatus` writes
> whichever legal value it is handed and only attaches side effects (`started_at` on `running`,
> `ended_at` + winner on `completed`). The diagrams therefore describe the **intended** lifecycle, which
> is a convention the API and UI follow, not an invariant the system guarantees.
>
> `tournaments.status` is looser still: it has **no `CHECK` constraint at all**, as noted in migration
> `0138`. Its values (`draft`, `published`, `running`, `completed`) exist only in application code.
> A published or running Tournament completes by hand, or by itself (ruling 892,
> `TournamentCompletionService`): when the last part of its **format** is over (S4, ruling 78: the
> bracket has a champion and no slot waits on the replay of a voided bout, the Swiss phase is finished or finalised early, or the last pool round has
> no bout left), and when its Event completes (the organiser's save, or the status ticker, which
> also sweeps a completed Event's Tournaments left open). One check answers "is the last part over?"
> for the auto-finish and the final ranking alike (`apps/api/src/modules/format-progress/`), so a
> Tournament ends and shows its places at the same moment; no place is final before. It is asked
> after every bout end and void, a bout put back, a delete of bouts (a Fighter's, a Pool, a round's
> Pools, a bracket: `completeIfOver`, which ends an open Tournament and never reopens one, since a
> delete makes no bout to fight and a completed one with bouts left was ended by hand), a Swiss phase
> finalised or resumed, and a format save. The unfought round of a Swiss phase finalised early is
> set aside (ruling 80): never a bout left. Each completion publishes its results. A completed
> Tournament's format is locked (409 `tournament_completed`, ruling 77).

**Event** — the organiser-facing publish flow. `archived` is reachable from any state (an event can be
shelved before it ever runs).

```mermaid
stateDiagram-v2
  [*] --> draft: organiser creates
  draft --> published: publish (becomes publicly visible)
  published --> draft: unpublish
  published --> running: 00:00 on its first day, in the Event's zone
  running --> completed: 06:00 after its last day, in the Event's zone
  published --> completed: its last day ended before it opened
  completed --> archived: archive (by hand, or automatically once every Tournament is completed, 24 h after the later of its last day's start in UTC and the last Tournament change)
  draft --> archived: abandon
  published --> archived: cancel
```

**The Publish and Unpublish buttons hold to their arrows** (`events/event-status-switch.ts`,
slice S3). `POST /events/:id/publish` moves only a draft, and `POST /events/:id/unpublish` only a
published Event: the rule is the switch's (`statusToggle`, `@myclash/types`). Each reads the
Event, asks the rule of the status it read, and writes only while the row still holds it
(`.eq('status', from)`, on both of Publish's writes). A status the rule refuses, or one changed
between the read and the write, is a 409 `event_status_changed`: "This Event is running now: it
cannot be published from here.", with `details.status` and `details.to`, and nothing is written.
So a page opened while the Event was a draft cannot set it back to published once it runs. The
Event page and the Events list word it in EN and FR (`statusRefusal`,
`apps/web-admin/src/lib/event-status-refusal.ts`). The edit form's status (the PATCH) is not this
switch: it still reopens a completed Event.

**A Tournament's Publish and Unpublish hold to the same switch** (ruling 1059.7). Its buttons
wrote from any status. A published Tournament completes on its own when the last part of its
format is over (`TournamentCompletionService`; only the status menu moves it to `running`), so an
Unpublish applied late, from a page opened earlier or a draft of Claude's, wrote `draft` over
`completed` and took its results off the public pages. Its Publish
(`POST /tournaments/:id/publish`) and Unpublish now ask the one rule (`statusToggle`) of the
status they read and write only while the row still holds it; the switch is one module for both tables
(`events/event-status-switch.ts`: `statusSwitch`, `writeStatusSwitch`, `statusChangedRefusal`,
the table and its words as parameters). A refused move is a 409 `tournament_status_changed`:
"This Tournament is running now: it cannot be published from here.", with `details.status` and
`details.to`, and nothing is written. The Event page's Tournament switch offers only the rule's
move and words the refusal in EN and FR (`statusRefusal`). A failed read of the Tournament throws;
it is never "not found". The Tournaments page's status menu (the PATCH) is not this switch.

**Match** — the scoring flow. `paused` is a halt (deliberation, cards, border calls) and returns to
`running`; `voided` annuls a bout without deleting it, preserving its exchanges.

```mermaid
stateDiagram-v2
  [*] --> scheduled: bracket / pool generated
  scheduled --> running: pad starts the bout (stamps started_at)
  running --> paused: halt
  paused --> running: resume
  running --> completed: result recorded (stamps ended_at + winner)
  scheduled --> voided: annulled
  running --> voided: annulled
  completed --> voided: annulled after the fact
```

**Referee assignment** (`referee_assignments.status`) — the lock of the referee board, for the whole Event
at once (ADR-019; §11quater.2, "The lock"). The board is locked while the Event holds one `confirmed` Pool
or bout assignment; every door that writes a referee then answers 409 `referee_board_locked`.

```mermaid
stateDiagram-v2
  [*] --> assigned: by hand, by auto-assign, by a draft
  assigned --> confirmed: lock (the referees are told)
  confirmed --> assigned: unlock (nobody is told)
```

One writer goes through the lock: a referee whose name enters a Match at that time is replaced, and the new
row is `confirmed` (ADR-016, 2026-12-13).

**Registration** — a fighter's entry in one tournament.

```mermaid
stateDiagram-v2
  [*] --> registered: entry accepted
  [*] --> waitlist: tournament full
  waitlist --> registered: promoted
  registered --> checked_in: present on the day
  registered --> withdrawn: pulls out
  checked_in --> withdrawn: pulls out on the day
  withdrawn --> registered: no cause left, the hand's entry (an undo leaves it here)
  withdrawn --> checked_in: no cause left, the hand's entry
  checked_in --> disqualified: DQ
  registered --> disqualified: DQ
  withdrawn --> disqualified: DQ
  disqualified --> withdrawn: the DQ gone, a withdrawal stands
  disqualified --> registered: no cause left, the hand's entry
  disqualified --> checked_in: no cause left, the hand's entry
```

The status is worked out, never written by an API door (migration `0240`; no web role may write
it since `0247`): `settle_fighter_status` reads,
under the Registration's row lock, the Fighter's live forfeits (`match_forfeits.fighter_outcome`),
their live black cards under the rules in force, a confirmed second-black-card review standing on
two live cards it answered, "disqualify after N", and the organiser's hand
(`registrations.entry_status`). Disqualified beats withdrawn beats the hand. `out_since` holds the
start of the current spell out. Every door that adds, voids or answers a cause, and every retry of
one, settles after its own write.

An entry and a place on the waiting list take a person of the Tournament's own Event: a person on
another Event's roster and an id of nobody get one answer, a 400, before a Fighter profile is made
(`assertOnEventRoster`, the first line of `RegistrationsService.create` and `addToWaitlist`, so every
caller asks it).

How many places a Tournament of individuals has left has one owner (`placesOf`,
`registrations/places-left.ts`): its cap less the Fighters registered or checked in, null with no cap.
Every door that seats somebody reads it (`tournament_full` when none is left), and so do Claude's drafts
(§28.5i). The waiting list takes no place, and a withdrawal or a disqualification gives one back. Two
entries at once can both read the last place and go one over the cap.

A new entry gets the Tournament's next bib, its highest plus one (`nextBibNumber`). An entry of the
waiting list has none, because a number given to somebody who never enters is lost: it gets the next
one when it is seated, by hand or by the promote a withdrawal makes (`giveBib`). The seat is done
before, so a bib that cannot be written is reported and does not undo it. Two entries at once may take
one number: the bib is a label and the fallback seed of a Pool draw, never a key.

The waiting list has no gap: when somebody leaves it (a promote, the plain delete, "Unassign from", or
the person's delete from the whole Event), everybody behind moves up by one (`closeWaitlistGap`,
`registrations/waitlist-gap.ts`, the one owner). The next place is the highest plus one, so a gap made
a list with a maximum read as full too early. A delete seats nobody; only a withdrawal and a promote do.
The organiser's own order (`PATCH tournaments/:id/waitlist/reorder`) has the same owner
(`writeWaitlistOrder`): everybody goes to free places above the highest, then to 1..N, because the
database refuses a place below 1 and a place taken twice (0078). A write that fails stops it and is
answered; everybody is still on the list, and the same reorder sent again repairs it.

A Registration leaves its Tournament by a withdrawal, which keeps its bouts, or by a delete. The
plain delete (`DELETE registrations/:id`, unticking a Tournament on the person's card) refuses a
Fighter in two cases, each with its own 409 and a sentence with no id (ruling 1051). A forfeit that
names her as the one who forfeited or the winner (a no-show replaced by a reserve is no longer in
the bout, but her forfeit names her, 0295) gives `registration_in_forfeit`: the forfeit stays in
the results, so only a withdrawal is left. Asked first, so the bouts' sentence never points at a
door that refuses her too. Otherwise a bout that names her on either side gives
`registration_has_bouts`, which names the two ways out: "Unassign from"
(`POST registrations/:id/force-delete`), which deletes the unplayed bouts and refuses while a
played one stands (409 `registration_has_started_bouts`, with the bouts in `blockingMatches`), or a
withdrawal. `forceDeleteRegistration(id, { checkOnly: true })` asks every check of that door, writes
nothing and answers the bouts it would delete: Claude says their number before anybody answers
(§28.5i). A bout or a forfeit made between that read and the delete fails the delete on its key (0237,
23503), and the answer is `registration_has_bouts`. A bout that starts in between is never deleted:
the delete of the unplayed bouts carries the condition on their status, so that bout stays and its key
refuses the Registration's delete the same way (the other, unplayed bouts are gone already). "Unassign
from" asks the same forfeit read (`registrations/registration-forfeits.ts`, its one owner) before it
deletes anything, and refuses with `registration_in_forfeit`. A 23503 at its own last delete is a
forfeit or a bout made since: the forfeit read is asked again (`keyRefusal`), and the answer is
`registration_in_forfeit` or `registration_has_bouts`. The person's delete from the whole Event
(`DELETE persons/:id?force=true&eventId=…`) asks the same forfeit read for each of her
Registrations before it empties a team seat or deletes a bout, refuses a started bout with the same
`registration_has_started_bouts`, and answers a 23503 at its Registrations' delete the same way. The
delete window says each refusal in the reader's language (`delete-refusal.ts`, then `failureMessage`,
`common.apiFailure.*`). A completed Event takes no new
Registration (ruling 1051, see the Event lock in §12.5bis).

A no-show's first bracket bout goes to a reserve when one is left. The forfeit is then **closed**
(`match_forfeits.replaced_at`, migration `0295`, ruling 1215; `matches/forfeit-replaced.ts`): it is
not the live record of its bout any more, so it holds no result, the HEMA Ratings file keeps the
bout, and the reserve forfeits, gets a black card or has either taken back as any fighter. It is not
voided: it stays a cause of its own fighter's status, until an organiser voids it, which leaves the
reserve's bout alone. A replaced fighter is nobody's reserve while the record stands. A close that
fails is reported, and the record reads as closed where an organiser meets it (the Match page, its
Void, a Reset or a Reopen, the undo of its card); the next press on the bout, the resend of its card
or its Void closes it. A forfeit pressed again from a screen re-read in between, the pad after a
reload included, names whoever is on the side by then: the confirm dialog says the name.

A Void never writes over a bout fought since (`matches/recorded-result.ts`). A record that kept no
result (its send stopped before the stamp) is voided alone: the bout keeps the result of the fight
and its fighter is settled, as the status reconcile does. A bout found moved off a result its record
kept is refused.

The remaining status columns follow the same shape and are not drawn separately:

| Table                  | States                                                                |
| ---------------------- | --------------------------------------------------------------------- |
| `teams.out_status`     | `in (null) → withdrawn \| disqualified → in (undo)`; no direct switch |
| `workshops`            | `draft → published → running → completed`                             |
| `workshop_sessions`    | `scheduled → running → completed`, `cancelled`                        |
| `workshop_enrollments` | `intent → confirmed`, `waitlisted`, `cancelled`, `refused`            |
| `leagues`              | `draft → published → archived`                                        |
| `organizations`        | `active`, `suspended`                                                 |
| `event_staff_accounts` | `active`, `disabled`                                                  |

Every request/approval table — `exchange_edit_requests`, `deletion_requests`,
`global_person_claim_requests`, `league_membership_requests`, `league_tournament_links`,
`tournament_penalty_reviews` — shares a trivial `pending → approved | rejected` shape (with
`withdrawn`/`removed`/`dismissed` variants), so none is drawn.

---

## 6. TF_v1 Ruleset Specification

This is the canonical ruleset shipped with MyClash.

### 6.1 Per-fighter aggregates

For fighter F in pool/event:

```
wins(F)              = count of matches where winner_registration_id = F
target_points(F)     = Σ first_strike_value where F was first striker (clean OR afterblow)
                     + Σ afterblow_value     where F landed afterblow
times_hit(F)         = count of clean exchanges where F was the receiver
                     + count of afterblow exchanges where F received the afterblow
                       (NOTE: in afterblow, the FIRST striker receives the afterblow)
doubles(F)           = count of double exchanges in F's matches
n_doubles(F)         = doubles(F)
```

Each exchange is priced as its Match priced it, by the one pricer (`exchangeDeltas`): the afterblow mode
nets an afterblow, and in a Tournament scored by venues a clean hit is 1 whatever its button and an
afterblow counts for nothing here either, neither points nor a time hit (operator, 2026-12-25).

### 6.2 Score formula

```
WIN_BONUS         = 3
DOUBLE_PENALTY(n) = n * (n - 1) / 3        -- a(n) = n(n-1)/3, n = total doubles
SCORE(F)          = (wins(F) * WIN_BONUS + target_points(F))
                  / max(1, times_hit(F) + DOUBLE_PENALTY(n_doubles(F)))
```

**Edge cases:**

- The bottom is never less than 1 (operator, 2026-12-25). It is less only for a fighter never hit: 0 with no
  double or one, and 2/3 with two. Divided by 2/3, two doubles gave her more than none (16.5 against 11).
- Score is rounded to 1 decimal for display, but stored as full precision.

### 6.3 Ranking & tiebreakers

Sort fighters by:

1. `SCORE(F)` descending
2. `wins(F)` descending
3. `doubles(F)` ascending
4. `times_hit(F)` ascending
5. Stable: the fighter's display name, then the registration id, by code point (`applyRanking`, `packages/rules/src/results/standings.ts`). This last step is never named as the deciding tiebreak.

### 6.4 Cross-check with reference page

Spot-checked against `https://lyonamhe.fr/resultat_fal2026.html` Pool ranking, e.g.:

> First of the Longsword Pool ranking: V=4, Pts+=37, Pts−=10, Dbl=2, Score=4.6
> SCORE = (4 × 3 + 37) / (10 + 2×1/3) = 49 / 10.67 = 4.59 ≈ **4.6** ✓

Implementation must reproduce these scores byte-for-byte.

### 6.5 Configurable parameters (in `events.ruleset_config`)

```json
{
  "win_bonus": 3,
  "afterblow_window_ms": 1000,
  "target_values": {
    "deep_target": 2,
    "shallow_target": 1
  },
  "match_format": {
    "first_to_points": null,
    "time_limit_seconds": 180,
    "max_doubles": 3
  },
  "double_penalty_formula": "n*(n-1)/3"
}
```

`double_penalty_formula` is a whitelisted expression key; the engine maps it to a server function (no `eval`).

Forfeits are ruleset behavior, not fake exchanges. Every forfeit and disqualification rule lives in the **penalty ruleset** (`penalty_rulesets.forfeit_rules`, beside its first and second black card settings, migration `0235`); the scoring ruleset holds none (rulings 63, 68). Per reason (injury, voluntary withdrawal, conduct violation) it says what the bout counts as (the score it stood at, a 0-X loss, or a draw) and what happens to the fighter: continues, the official is asked whether they can continue, withdrawn, or disqualified. It also holds "disqualify after N forfeits" (1-10 or off; it counts the fighter's own forfeits, never a black card's or a bout under a withdrawal), "a forfeit before the first bout disqualifies", and the X of a black card forfeit's 0-X loss. The built-in FFAMHE penalty ruleset keeps what TF_v1 did before: injury keeps the score and asks; voluntary withdrawal is a 0-6 loss and asks; conduct is a 0-6 loss and disqualifies; disqualify after 2; a first black card ends its bout, a second disqualifies. A new club penalty ruleset starts with "disqualify after" off; a duplicate keeps its source's rules (rulings 67, 75). The types and the one merge live in `@myclash/types/forfeit-rules`, the schema in `@myclash/rulesets` (`ForfeitRulesSchema`). A Tournament may change these rules and its two black card settings over its penalty ruleset (`tournaments.forfeit_rules`, migration `0236`, holds only the changes; shown under the penalty ruleset pick on the Match rules tab); once the Tournament's rules lock (§7bis.3), a change goes through the audited settings save, and the Fighters it moves follow (rulings 65, 70, 73, 142, 143). A draw is 0-0 with no winner, on a Pool or Swiss bout; in a bracket the reason counts as its 0-X loss (`forfeitOutcomeOf`; migration `0239` ties a draw record to an empty winner; rulings 64, 72). "Can the fighter continue?" is asked on Pool and Swiss bouts only (ruling 76). A black card forfeit counts toward neither counter (ruling 56); one recorded by hand follows the card's rule, and a card set to 'none' ends that bout only (ruling 82). The second black card review opens only when the second card's rule does not disqualify (ruling 86). Active forfeits are stored in `match_forfeits`, drive `matches.status/winner_registration_id`, and may be voided only before downstream dependent matches start. A forfeit stores what it did to its fighter (`fighter_outcome`); the fighter's status is worked out from every live cause (see Registration above), so voiding one forfeit writes back no status. A fighter's Pool bouts follow their status after every settle (on an Event that is over, only a super admin's; migration `0241`, `fighter-reconcile.ts`): while they are out, whatever the cause (a forfeit, a black card, a confirmed review, "disqualify after N", the organiser's hand), every scheduled or paused bout of theirs in every Pool phase is forfeited, scored by the strongest live cause (a forfeit's reason, a draw when it draws, ruling 71; a black card's 0-X; the hand as voluntary); once nothing holds them out, the bouts forfeited because they were out come back (`voided_by_return`), unless in play or fought again, and so do forfeits recorded by hand under a withdrawal since voided (ruling 105) or under the out status (rulings 118, 120). A bout the organiser put back by hand stays back for the rest of that spell out. A bout put back follows its other fighter too. The last Pool bout ended by a forfeit fills the bracket (ruling 109). A Swiss fighter's bouts and pairings follow their status the same way (see "Swiss is a first-class format", §5.4bis). A forfeit recorded again on a bout forfeited because the fighter was out belongs to what held them out: the withdrawal it hangs off or, with no live root, whatever else holds them out (the hand, a black card, a confirmed review, "disqualify after N") (`match_forfeits.under_out_status`, migration `0242`). It does not count toward "disqualify after N", and it comes back with the fighter (rulings 89, 118, 120). The organiser withdraws a fighter by hand, and undoes it, from the participants page (rulings 110, 111). In brackets, play-ins and round 2+ become walkovers; main bracket round 1 can replace an unstarted forfeiting fighter with the next eligible pool-ranked non-qualifier.

Taking a black card back takes back what the card did (ruling 319, `penalties/black-card-undo.ts`). The void of a black card first voids the forfeit that card made on its bout, through `MatchForfeitsService.voidForfeit`: the bout returns to what it was, and the Fighter's status is settled again: if nothing else holds them out (a later forfeit, another black card under its rule, a confirmed review standing on two live cards, "disqualify after N", the organiser's hand), they are back in and their Pool bouts forfeited because they were out are back on; otherwise they stay out (rulings 106, 107). Whoever may score the bout may do it, a scoring pad included. It lands whole or not at all: where the forfeit cannot be taken back (a bout this one feeds was fought, the bout was fought again, a reserve took the Fighter's place, or the Event is over (ruling 337: the void would hand back bouts nobody can end there, and only a super admin reaches it)) the card stays and the answer is the coded refusal `black_card_undo_refused`. A pending second black card review goes with the card once fewer than two remain. The Reopen of such a bout is still refused (`forfeit_withdrew_fighter`): reopening a bout is not asking for the card back.

A black card or a forfeit whose first send stopped half-way is finished by the next one (rulings 1205 to 1214). A card sent again by a tablet completes the bout whose record its first send wrote, or writes the forfeit it did not write, after counting the score again (`penalties/black-card-resend.ts`); it counts the fighter's black cards saved up to that card, so a first card stays a first, as its first send does. It forfeits nothing when the forfeit was taken back, or the bout put back in play, after the card was saved (`taken-back-since-card.ts`, rulings 1111, 1209); its review and its status settle still run, and a forfeit refused meanwhile (the bout over or locked) leaves the card on record and answers done (rulings 240, 1210). The forfeit panel pressed again completes the bout, hands it on and settles the fighter: 201 when it repaired anything, `match_already_closed` when nothing was left to do (rulings 1211, 1212, 1214). A settle that fails answers an error, and the same press repairs it. The bouts a forfeited bout feeds are read again by its take-back (ruling 1205).

---

## 7. Scoring Engine & Ruleset Plugin System

### 7.1 Plugin contract (TypeScript)

```ts
// packages/rulesets/src/types.ts
export interface Ruleset {
  code: string; // "TF_v1"
  version: string; // "1.0.0"
  displayName: string;

  /** Compute one match's score from its exchanges */
  computeMatchScore(
    match: Match,
    exchanges: Exchange[],
    afterblowMode: AfterblowMode,
    config: unknown,
  ): MatchScore;

  /** Decide if a match has ended (first-to-N, max-doubles) */
  isMatchOver(match: Match, score: MatchScore, config: unknown): MatchEndDecision;

  /** This ruleset's `score` for each fighter, over a set of finished bouts */
  scorePoolFighters(input: {
    entrantIds: string[];
    completedMatches: ScoredMatch[];
    afterblowMode: AfterblowMode;
    config: unknown;
  }): Map<string, number>;

  /** Declarative standings columns, and the tiebreak chain applied over them */
  standingsColumns: StandingsColumn[];
  rankingChain: RankingRule[];
  metadata?: RulesetMetadata;
}
```

**A ruleset returns scores, not standings.** `computePoolStandings` used to return a rank, wins,
target points, times hit, doubles and score for each fighter, and sort them. Its only caller read
`score` and discarded the rest, because ranking is done once, afterwards, by
`applyRanking(rows, rankingChain)` — which also ranks the flattened cross-pool "overall" view,
where a per-pool sort is meaningless. There were therefore two sorters, and TF_v1's private one
used five keys while its DECLARED `rankingChain` used four. Asking a ruleset only for the score
leaves one sorter and makes that divergence unrepresentable.

**`afterblowMode` is a required parameter, and it is the TOURNAMENT's.** Exchanges store raw
button values and are netted at read (§6.1). It used to be spliced onto the config object by the
API and dug back out by each ruleset before its Zod parse, defaulting to `'full'` when absent —
while the product default is `'deductive'`. A caller that forgot silently scored the bout the
wrong way; a parameter cannot be forgotten.

Three things the contract used to declare and no longer does, because nothing called them:

- **`configSchema: ZodSchema`** had no production reader at all — only a test that existed
  because the field did. A ruleset validates its own config inside its own methods.
- **`isMatchOver`'s `clockMs`**, and the `time_limit` branch both built-ins hung off it. The only
  production call passed a literal `0`, so that branch could never fire. A single fight that runs
  out of time is completed by `ClockService` (`timeLimitResult`), which stores the leader as
  winner with `time_limit`, or no winner with `time_limit` for a draw.
- **`computeFinalRanking?`** was implemented by no ruleset and called by nobody. The real
  final-ranking authority is a free function in `@myclash/rules`, and no ruleset influences it.

`isMatchOver` also takes the SCORE rather than the exchanges. It used to re-derive the score for
itself, so every bout was scored twice — and the caller adds penalties to its own copy afterwards,
so the decision was made from a number nobody would ever see.

**A team bout's score says what each Exchange gave** (slice 4a, call 14). When both team sizes
are given (`teamBout`, `packages/rules/src/match-format.ts`: the one test of "both sides are
teams", which the `survivor` key reads too), `computeMatchFormatScore` adds `priced` to the score:
each live Exchange in order, with its id and what each side gained on it (`PricedExchange`,
`packages/rules/src/domain.ts`). An individual bout's score has no such key, so it is the object
it was, and the TF_v1 goldens do not move. The price is the scorer's own (`exchangeDeltas`), after
any reprice its ruleset made first: Points cap reprices every hit before it calls the scorer, so
its `priced` adds up to its board too. The ruleset contract does not change: the key rides on
`MatchScore`. Like the score, it is never stored. "Who scored" (§5.2, "A team on show") is its
only reader.

The server prices many team bouts at once with `ScoringService.pricedSheets(matchIds)`.
`readPricedSheets` (`apps/api/src/modules/matches/priced-sheets.ts`) reads the bouts
(`MATCH_ROW_SELECT`), their live Exchanges (`select('*')`, so the slot stamps come with them) and
their live cards, each once for all the ids and paged by id, then sorts each bout's Exchanges by
`sequence`. Each bout goes to its own ruleset through `boutOf`, the assembly `loadBout` uses, so it
is scored as `scoreSingleFight` scores it. A hit takes its price by its Exchange's id, never by its
place in the list. A failed read is a fault (`pagedReadOrFault`, `common/database-failed.ts`),
never an empty sheet. So is a team bout with no `priced` (its team sizes did not come back) and a
live Exchange with no price. Each round's board on the sheet (ruling 1299) is the closed round's
snapshot in `rounds_json`, else the bout's `red_score` / `blue_score` (the open round); `zeroed`
says the doubles limit wiped it (`max_doubles`, `max_doubles_draw`: the snapshot's end reason, or
the bout's for its last round). The rounds won are `red_round_wins` / `blue_round_wins`. Nothing is
cached: each read prices the Exchanges again. The three reads are not one moment: a void or a late
hit landing between the bouts' read and the Exchanges' gives one answer whose hits are new and
whose boards are old. It heals, as the score is written after the Exchange and the pages read
again (named at the reads).

Two rules have one owner each, read by the score and by "who scored" alike. `cardPoints`
(`matches/card-points.ts`) says what a set of cards gives each side, placed by the side key of the
card's Registration or team column: `applyPenaltyDeltas` adds it to the score, and a sheet's "from
cards" is it, round by round. `rowRound` (`matches/sheet-round.ts`) says which round a hit or a card
belongs to (`round_number`, or 1 for a row written before the column existed): `penaltiesInRound`,
the round filters of `ScoringService`, the sheets and an edited hit's replacement
(`replacementExchange`, `matches.service.ts`) read it.

### 7.2 Built-in rulesets shipped at v1.0

- **TF_v1** — the canonical ruleset spec'd in §6.
- **Generic_PointsCap** — first-to-N points, no algorithm score (for clubs that just want simple pool play).

Each is registered at two versions, 1.0.0 and 1.1.0 (`BUILT_IN_RULESETS`,
`packages/rulesets/src/built-ins.ts`): the end decision of a bout that counts down moved on
2026-10-11, and the old engine stays registered (§7bis.6). Data-driven `FormulaRuleset` variants are
built by the API's resolver from a stored definition, not registered.

Additional rulesets are added by:

1. Implementing the contract in `packages/rulesets/src/<code>.ts`.
2. Registering it in the ruleset registry.
3. Super Admin approval (DB row in `rulesets` table marks it `published`).

### 7.3 Where the engine runs

- **Server side (NestJS)** — authoritative. All persisted scores, standings, and rankings are computed server-side.
- **Client side** — NOT the engine. `@myclash/rulesets` is deliberately NOT a dependency of `apps/web-staff` or `packages/ui`, and must not become one. See "Seed, don't resolve" below.

#### Seed, don't resolve

**The pad never resolves a ruleset.** A tournament's scoring buttons are SEEDED
into `tournaments.scoring_config_json` when the tournament is created
(`buildScoringButtons` off the ruleset's grammar), and the pad renders that seed.
It sends RAW button values; the server nets them under the afterblow mode of the
bout's copy of its rules (`afterblowModeOf`). Since foundation commit 4 the pad
renders the buttons of that copy too, which the bout read carries (`rules`).

That is the whole reason offline scoring works on a federation's own custom
ruleset. `ruleset-resolver.service.ts` can fall back to a DB-driven
`FormulaRuleset` built from a stored AST — unreachable from a tablet with no
network, and it must never become a pad dependency.

`tests/e2e/08-offline-custom-ruleset.spec.ts` is the executable form of this
rule: it authors a ruleset with `+3`/`+1` targets and asserts the pad shows those
buttons and NO `+2` — a `+2` would mean the pad had fallen back to the federal
default rather than rendering the seed.

#### What arithmetic the pad IS allowed

**The pad may run pure catalogue arithmetic over data it already fetches. It must
never need the engine.**

"The engine" means the AST-driven `FormulaRuleset` that
`ruleset-resolver.service.ts` builds from a stored definition. It needs a
database, so it is unreachable from a tablet in a dead hall, and it must never
become a pad dependency. That is the whole content of this rule; everything else
is a consequence.

A PENALTY ruleset is not the engine. It is a catalogue of rows — entries, the
card each occurrence carries, and per-card point values — that the pad already
fetches in full from `GET /matches/:id/penalty-ruleset` and caches on the tablet.
Reading arithmetic off a table you already hold is not resolving a ruleset.

Allowed, all pure, and reachable from the pad so it and the server call the SAME
function rather than reasoning separately. The home is `@myclash/rules` for the
scoring core and `@myclash/types` for the rest; `@myclash/types` re-exports what
moved, so a caller importing from either resolves the one implementation.

`@myclash/rules` exists for exactly this list. It has ZERO runtime dependencies —
not even zod — which is what lets a rule live in one place instead of being copied
into whichever package a caller could already reach. `pnpm quality:package-purity`
enforces both halves of this section: that the package stays dependency-free, and
that `@myclash/rulesets` never becomes a dependency of `apps/web-staff` or
`packages/ui`. Before that gate existed the rule above was prose only.

| Function                                             | The pad uses it to                                                                                                                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `computeAfterblowDeltas` (`@myclash/rules`)          | label the afterblow buttons, and net a queued hit's provisional delta                                                                                                                                                          |
| `computePenaltySanction` (via `resolveEntryCard`)    | show which card an entry will ACTUALLY produce for this fighter                                                                                                                                                                |
| `penaltyScoreDelta` + the ruleset's per-card columns | price a queued card into the provisional score                                                                                                                                                                                 |
| `effectiveTimeLimitSeconds` (`@myclash/rules`)       | pick the phase time limit the bout is actually counting against                                                                                                                                                                |
| `displayClockMs` (`@myclash/rules`)                  | turn elapsed active time into the numeral on the clock                                                                                                                                                                         |
| `pointCapWinnerColor` (`@myclash/rules`)             | paint the score gold when a side reaches the cap                                                                                                                                                                               |
| `applyScoringDirection` (`@myclash/rules`)           | read a `reverse_zero_loses` score down from the cap, on the pad and the bout-flow chart                                                                                                                                        |
| `winnerColorFrom` (`@myclash/rules`)                 | name the stored winner on the end-of-clock overlay and the TV endcard — the rule behind `resolveMatchWinner`, which the pad already calls                                                                                      |
| `pendingLevelStep` (`@myclash/rules`)                | name the remedy a LEVEL bout is waiting on — extra time, sudden death — on the button that applies it and the clock face that announces it                                                                                     |
| `timeIsFinished` (`@myclash/rules`)                  | withhold that remedy button until the bout's time has actually run out — the same comparison the server refuses the End on                                                                                                     |
| `clockAfterPress` (`@myclash/rules`)                 | show the clock after a press the tablet still holds, by the rules the server replays the bout's clock rows with                                                                                                                |
| `extraTimeAdjustmentMs` (`@myclash/rules`)           | put the extra time on the clock for a step of a level bout the tablet still holds, by the correction the server writes on the step's row                                                                                       |
| `getEffectiveMaxDoubles` (`@myclash/rules`)          | show the doubles limit the server applies to this bout: the format's in a pool and a Swiss round, none in a bracket                                                                                                            |
| `maxDoubleHitZeroesScores` (`@myclash/rules`)        | show 0-0 on the live board once the doubles limit has wiped it, as the server's score does: two of the format's three outcomes wipe it                                                                                         |
| `roundOutcome` (`@myclash/rules`)                    | close a round of a best-of bout with no network, on the score the pad shows: at the cap or the doubles limit, by the server's own function                                                                                     |
| `seriesResult` (`@myclash/rules`)                    | say a series is decided, and for whom, from the rounds closed on the server and on the tablet, under the plan it is asked with (a duel bout's `seriesPlan`, a best-of's `bestOfPlan`; screens reach them through `boutPlanOf`) |
| `bestOfPlan` (`@myclash/rules`)                      | say a bout is a best-of of N rounds with no extra round, the plan `seriesResult` is asked with: a lookup, it derives no score                                                                                                  |
| `seriesPlan` (`@myclash/rules`)                      | read a bout's series from its copy of the format (its duels, whether all are fought, whether a level series earns the extra duel): the plan the server's `seriesResult` is asked with; a lookup, it derives no score           |
| `runsRounds` (`@myclash/rules`)                      | say whether a bout runs rounds (a best-of above 1, or a series of duels, even of one duel): the server's own round gate; a lookup                                                                                              |
| `closedByTheOfficial` (`@myclash/rules`)             | say a closed round was ended by the official, so it never reopens: the server's own test                                                                                                                                       |
| `chainAllowsLevelEnd` (`@myclash/rules`)             | offer a drawn extra duel only where the phase's chain allows a level end: the server's own test of "nobody" in the extra duel; a lookup                                                                                        |
| `belowZero` (`@myclash/rules`)                       | say how far under zero each side went in a bout that counts down, its unsent hits included, so both at zero names the same winner                                                                                              |
| `EDITION_2026_10` (`@myclash/rules`)                 | ask `roundOutcome` and `pointCapWinnerColor` with today's end decision when a bout carries no edition the pad knows: a name                                                                                                    |
| `isDecisionEdition` (`@myclash/rules`)               | check the edition the server sends with a bout, or the tablet kept, before a decider is asked with it: an unknown name would throw there                                                                                       |
| `exchangeDeltas` (`@myclash/rules`)                  | price a queued hit with the server's pricer — its button value, or 1 in venues mode — and say which side it won a venue for                                                                                                    |
| `getEffectiveVenuesPerRound` (`@myclash/rules`)      | read N, the venues of the round the pad closes, by the server's own phase dispatch                                                                                                                                             |
| `survivorRefusal` (`@myclash/rules`)                 | play a survivor rule the format cannot hold (best-of above 1, venues, a score counting down) as no rule, by the check the server refuses its save with                                                                         |
| `survivorInForce` (`@myclash/rules`)                 | say whether a bout is fought under survivor, by the scorer's own test                                                                                                                                                          |
| `pointsTaken` (`@myclash/rules`)                     | count the points each Slot took, its queued hits included, by the scorer's own count                                                                                                                                           |
| `teamIsOut` (`@myclash/rules`)                       | say whether a team is out under survivor, by the scorer's own test: the gold, the End's refusal and the swap cue ask it                                                                                                        |
| `survivorTimeLeft` (`@myclash/rules`)                | refuse survivor's End before it is sent while time is left or the phase has no time limit, by the test the server refuses that End with                                                                                        |

**Both fighters out of points in a bout that counts down.** A `reverse_zero_loses` board stops at
zero, so one afterblow can leave both sides at 0. The scorer (`computeMatchFormatScore`) then says
how far under zero each side went (`redBelowZero`, `blueBelowZero`, on the score of such a bout
only, never stored), and `capLeader` gives the bout or the round to the fighter LESS FAR BELOW zero.
Both as far below is a true tie: a phase whose level-at-time chain holds a `draw` ends level, and
any other phase stays open until the next hit decides. `pointCapWinnerColor` and `pointCapEndsBout`
ask `capLeader`; a caller that holds the two scores alone gets the leader on the board.

`packages/types/src/penalties.ts` argues this boundary at length in its own
docblock and is the place to read next. Two rules keep the list honest: every
entry is a function the SERVER also calls on the same input, or a constant such
a function takes, and none of them may reach for a database. Anything failing
either test belongs server-side.

**"Is a swap due" is not on the list, and needs no row** (slice 3a, call 4). It
lives in the subpath `@myclash/types/team-swap`, beside `swapRuleRefusal`,
`ruleInForce`, `swapPeriod` and `canSwap` (§7.4, "The swap rule"). The pad asks
`swapDue`, and so does the TV, through `swapCountdown` beside it (§10.2, "The team lines on the
TV"). The server acts on no cue, so a
`@myclash/rules` export of it would fail the first test above. The subpath
takes six values from `@myclash/rules`, each with its row above, and no other.
`swapClockOf`, the clock's counters the pad and the TV both read (slice 4,
call 26), asks `effectiveTimeLimitSeconds` and `pendingLevelStep`, as the pad's
clock already does.
`swapRuleRefusal` asks `survivorRefusal`, and the server refuses a survivor
format on save by the same call. The bout-flow chart hides its cap line by
`survivorInForce` from the package root (`scoring-config.ts`), not this subpath:
`packages/ui` is bundled whole by every app. `survivorInForce` and `pointsTaken` are re-exported for the pad's
survivor tally (`offline/pad-tally.ts`): the server's scorer asks the same two
on the same hits, and ends the bout `team_out` on them. `teamIsOut` is the
scorer's "out": `swapDue` asks it, and the pad's End (`components/end-guard.ts`)
through the re-export. Every other import from `@myclash/rules` is a type
(`import type … from '@myclash/rules/pad'`): `swapDue` is arithmetic over
numbers the caller already holds, so it gives the pad no new power over a score.
Keep it so. Any other value imported from `@myclash/rules` into it would reach
the pad through `@myclash/types`, and the gate below refuses that without a row.

**"Next" with a declared Order is not on the list either, and needs no row** (slice 5,
calls 11 and 20). It lives in `@myclash/types/lineups`, which imports nothing. `proposedFresh`
takes the team's Order as a required parameter (`TeamOrder | null`), so the pad's "Change fighter"
and the TV's "next" each say whether they hold one. `proposedNext`, `numberAfter` and `holderOf`
take it last, null by default: with no Order "next" is the Slot order, as before. With one, the
number after is the number at the next place, back to place 1 after the last, and the holder is
the number's last live holder this Match (ruling 1282), else the member the Order names when she
took no other number this Match, else the Slot holder. `placeOneOf` is who comes on at place 1, at
the Start and at each round's Start (ruling 1256). `firstNumberOf` moved here from the pad. The
server acts on none of it, and no value from `@myclash/rules` is added.

**"Who fights" a duel is not on the list either, and needs no row** (slice 6b, call 27). It lives
in `@myclash/types/duels`: the pre-choice of "Who fights?" (`duelDefaultOf`, call 28), who fought
another duel of the Match (`foughtIn`), a duel's number (`duelNumberOf`) and its pair
(`duelPairOf`). It is pad and TV arithmetic over the line-up rows both already hold: the pad's
"Who fights?" and "Wrong Fighter" ask it, and so does the TV's "next" (`duel-next.ts`). The server
keys a card by `duelPairOf` (§7.4, "Cards per Fighter") and acts on none of the rest. The server
takes a pick of a member who fought (call 14), so "nobody fights twice" is the tablet's rule. The subpath takes no value from `@myclash/rules`, only its type `SeriesPlan`.
Which entries "Who fights?" offers (`offeredIn`, call 47) is the pad's own
(`apps/web-staff/src/lib/duel-picker.ts`).

**The table above is the gate, not a description of one.** `pnpm
quality:package-purity` parses these rows and refuses any value that reaches the
pad from `@myclash/rules` without one — whether imported directly or re-exported
through `@myclash/types`, which every pad surface imports freely. Type-only
imports are ignored: a type erases at compile time and cannot be called. In a
package with a `tsconfig.build.json` (`packages/ui`, `@myclash/types`) the gate reads
only what that build compiles, so a colocated test may import a generator to build
its fixture; the pad app itself is read whole, tests included.

That rule exists because the extraction created the risk it closes. The formula
evaluator used to be unreachable from the pad by accident of packaging — it sat
beside zod. Now it is pure and reachable, so nothing but this list stops pad code
from evaluating a custom ruleset's formula locally and printing a real score,
which hard rule 1 forbids. Adding a row is how you grant permission, and the row
has to carry its reason.

The provisional score itself remains display-only —
`apps/web-staff/src/offline/pending-events.ts` computes it for rows still in the
outbox, and nothing derived on the pad is ever stored. Hard rule 1 is unchanged:
the server is the only thing that DERIVES a persisted score.

### 7.4 The match format: scoring by points or by venues

A bout counts target points (`scoringUnit: 'points'`, the default) or won venues
(`'venues'`). A venue is an exchange won by a clean hit: the striker wins it and
scores 1, whatever the button. An afterblow, a double and a no-exchange win no
venue and score nothing in venues mode. A card is not a venue, but its points go
on the board as in points mode. Three fields of `MatchFormatConfig` carry the
mode, in the three places that must agree (`@myclash/rules` `MatchFormatConfig`,
`@myclash/rulesets` `MatchFormatConfigSchema`, the API's `matchFormatSchema`):

- `scoringUnit`: `'points' | 'venues'`.
- `venuesPerRound`: N, the won venues that end a round, per phase (pool, Swiss
  falling back to pool, bracket, finals; default 5), read by
  `getEffectiveVenuesPerRound`.
- `stopWhenDecided`: end the round as soon as the lead cannot be caught (default
  on), or play all N venues.

In venues mode the point cap is still stored but never read: `isPointCapReached`
answers false.

**One pricer.** `exchangeDeltas` (`packages/rules/src/afterblow.ts`) says what
one exchange is worth to each side, and which side it won a venue for (the
striker of a clean hit, from the exchange type, never from the deltas). Every
place that prices an exchange asks it: the scorer (`computeMatchFormatScore`,
which counts `redVenuesWon` / `blueVenuesWon` on the score), the server's stored
delta on a hit's save and edit (`computeDeltas` in `matches.service.ts`), and the
pad's queued hit (`offline/pending-events.ts`). Who won a venue on a stored hit
row is `isWonVenue` (`packages/ui/src/utils/venues-won.ts`), built on the same
pricer; the pad's venue tally (`pad-tally.ts`, its `wonVenue`) reads it.

**When a venues round ends.** `roundOutcome` stays the one decider, for a single
bout, a best-of round and the pad. In venues mode its `venueLimitOutcome` takes
the cap's place. With `remaining` = N minus the venues won, the round ends when
`remaining` is 0, or, with `stopWhenDecided`, when the lead on the BOARD (cards
included) is greater than `remaining`. A lead equal to `remaining` plays on. The
leader wins, with the end reason `venue_limit`. A level board at that moment (an
even N, or a card) follows the rule of a level board at the cap: a phase whose
chain allows a level end (`chainAllowsLevelEnd`) draws, and any other plays on
until the next won venue decides. The doubles ceiling keeps its place in the
order. The clock is unchanged: it ends a round that stalls, as in points mode.

**The pad's buttons.** `buttonsInForce` (`@myclash/types`) puts the stored
buttons in force by the unit, at read: a venues bout shows one `+1` per side, and
one `1-1` where a stored afterblow button is shown (§10, "A bout scores with its
own rules"). The stored buttons are never rewritten, so a switch of the unit
needs no write. The server prices a venues clean hit at 1 whatever value
arrives.

**The direction: stored, and in force.** A venues bout always counts up. That is
how the format is READ, not what is stored. `parseMatchFormatConfig`
(`@myclash/rulesets`) is the format as stored: validated, legacy keys folded, the
organiser's direction kept. Every write stores it. `formatInForce` puts it in
force: a venues format counts up (`scoringDirection: 'normal'`).
`normalizeMatchFormatConfig` is the two in a row, for every reader that plays
the format. So a countdown Tournament that tries venues and goes back to points
counts down again. The settings screens and the wizard edit the stored direction:
`GET /tournaments/:id` answers its `effectiveRules.matchFormat` with
`editedMatchFormat` (the ruleset's strips, the stored direction), and the pad,
the TV and the scorer read `scoredMatchFormat`, which is that format put in
force.

**A ruleset that offers no venues.** `RulesetMetadata.hasVenues` is false for
`Generic_PointsCap` alone; a ruleset that says nothing offers venues. It is
honoured in four places: the Generic engine scores in points whatever the
Tournament stores; `scoredMatchFormat` forces `scoringUnit: 'points'` before the
format is put in force, so the round lifecycle, the pad and the TV play points
(and the stored direction); the TV and the public bout page show the format
through the same strip (`match-summaries.ts`, the `/display` payload); and the
admin screens offer no "Score by" choice (`ruleset_grammar.hasVenues`).

**The "Venues 3/5" counter.** In a venues bout the pad header and the TV
scoreboard show the venues won in the open round over N, beside "Round 2/3".
Both count from the hit rows they already hold, by `isWonVenue`
(`venuesCounterOnPad`, `venuesWonInRound`); nothing is added to the display
payload.

**The point cap's bound** (rulings 1237, 1285). The Tournament create and
settings body takes a cap from 1 to 100 (`matchFormatSchema`, `events.dto.ts`),
for every Tournament, individual and team. The three screens that set it (the
wizard's last step, the settings Match rules tab and the club ruleset box) offer
up to 100. The engine's schema has no upper bound (`pointCap`, a positive whole
number), and a club ruleset's own save parses through it. So a club ruleset
saved through the API with a cap of 150 seeds a Tournament whose settings tab
cannot save that cap until it is lowered. Named, not fixed.

**The swap rule** (`teamSwap`; slice 3a; `docs/HIERARCHY.md`, "Swap rule").
Beside the keys above, the same three places hold a team Tournament's swap rule:
`{ count: 'exchanges' | 'points' | 'seconds'; every; who: 'together' | 'alternating' | 'own' }`.

- **Absent when unused.** The key is optional, with no default, and never null.
  A present key would move every ruleset's fingerprint (`content-hash.ts`
  normalises through the same schema). One rule per Tournament, not per phase.
- **The rule itself** (`TeamSwapRuleSchema`,
  `packages/rulesets/src/team-swap-schema.ts`). The object is strict: an unknown
  key is a refusal. Its `superRefine` checks the legal pairs ("together" with
  all three counts; "alternating" with exchanges or seconds; "own", survivor,
  with points only) and the bounds of
  `every`. The pairs and the bounds are one constant each, `COUNTS_OF_WHO` and
  `EVERY_BOUNDS` (`@myclash/rulesets/team-swap-bounds`, a file with no import,
  so a screen that reads it takes no zod; the screens offer the same pairs):
  exchanges 1-50, points 1-100 (the cap's own bound), seconds 5-3600.
- **The settings PATCH** (`teamSwapSchema`, `events.dto.ts`) takes a partial
  rule: strict, every key optional, `every` a whole number inside the widest
  bound of any count (1 to 3600, read from `EVERY_BOUNDS`). The
  pair and the bound of each count are judged after the merge, by the schema.
  `teamSwap: null` removes the key (`formatAfterPatch`, `ruleset-move-config.ts`);
  null is never stored. A partial rule sent onto no stored rule is a 400.
- **The refusal of the whole format.** One check reads the rest of the format:
  `swapRuleRefusal` (`@myclash/types/team-swap`). The duels check runs first:
  `swap_with_duels` refuses any swap rule beside a series of duels (slice 6).
  Then survivor's: `survivorRefusal` (`@myclash/rules`) refuses
  "each team on its own" with best-of above 1 in any phase
  (`survivor_with_best_of`), with venues (`survivor_with_venues`) and with a
  score that counts down from the cap (`survivor_counting_down`; rulings 1231,
  1286). Then
  `swap_points_with_venues` refuses any other points rule on a bout scored in
  venues (ruling 1288). Asked the other way round, survivor's venues code could
  never come out. Each reads a partial format with the engine's defaults. It is
  not on the schema: an individual Tournament seeded from a club's rule may pick
  venues, and its format must still parse. The API asks it
  through `assertSwapRulePlayable` (`events/swap-rule.ts`, a 400 named by the
  code):
  - on a team Tournament only, when a write carries a match format: the create,
    the settings save and a ruleset switch (`mergedSettings`). The kind comes
    from the row written or stored, never a default. A re-pin (and its preview)
    sends no match format, so it asks nothing: a rule the refusal names that
    arrives through a re-pin is stored, and `ruleInForce` gives it no cue
    (below). An individual Tournament is never asked: its screens hide the rule,
    so the organiser could never remove it;
  - on every club ruleset save, whatever the Tournaments it serves
    (`validateMatchFormatDefaults`).
- **The fork.** "Customise this format" writes a club ruleset from the
  Tournament's settings, copied raw. A rule the refusal names is left out
  (`forkSettingsOf`), so the club ruleset is born legal and the fork is never
  refused. The fork's audit row names the code (`swapRuleLeftOut`). An audit
  write that fails does not fail the fork; it is logged with the Tournament and
  the payload, so a rule left out is never silent.
- **The rule in force.** A Tournament tab save that switches the kind to team sends no
  match format, so no check runs, and a team Tournament can hold a refused rule.
  So `ruleInForce(format)` is the one reader of the rule: it answers the rule, or
  null when `swapRuleRefusal` refuses it. The pad's cue reads the rule only
  through it (§10.2, "The swap cue on the tablet"). No score reads the rule.
- **The screens.** The wizard's last step and the settings tab show the rule on a
  team Tournament only (`entrant_kind` of `GET /tournaments/:id`,
  `_shared/TeamSwapFields.tsx`). The club ruleset box always shows it, labelled
  "team Tournaments only". All three draw one owner of the fields
  (`src/components/TeamSwapControl.tsx`) and ask one check before a send
  (`swapHeld`: the refusal, a pair its "who" does not allow, an `every` out of
  bounds). The check reads the unit, best-of and direction the screen holds,
  and the stored Swiss best-of, which no screen shows (`scoringOf`,
  `TeamSwapFields.tsx`; the club box reads it too). A count the refusal names is
  not offered, and its reason is shown; "Who swaps" names a refusal, and the
  reasons are a live region, since a best-of, unit or direction change elsewhere
  on the page can refuse the rule. A team Tournament that stores a Swiss best-of
  above 1 and survivor keeps Save disabled, and the words "Set every phase to a
  single round" point to a phase no screen offers: the way out is another swap
  rule, or the API. Named, not fixed. The two server checks read the stored unit,
  not the engine: a format of an engine with no venues (Points cap) that stores
  `scoringUnit: 'venues'` (the API only; no screen writes it) is judged in points
  on the screens and refused by the server (`swap_points_with_venues`, ruling
  1288, and `survivor_with_venues`). Named, not fixed.
  An `every` out of bounds says its bounds in words ("From 5 to 3600 seconds"),
  which the field names to a screen reader with its unit. Under survivor the
  field reads "Each fighter may take", not "Every": N is not a cadence. On a team Tournament
  whose rule in force (`ruleInForce`) is survivor, the wizard and the tab hide
  the point cap (`survivorHidesCap`, ruling 1231); a cap still in force is never
  hidden (an individual Tournament, a refused rule). The club box keeps its cap.
- **The rules lock.** A change of the rule is a named rules change, on three leaf
  paths: `matchFormat.teamSwap.count`, `.every` and `.who`
  (`packages/types/src/rules-change.ts`). A rule added or removed reads "None" on
  its absent side.

**A series of duels** (`teamDuels`; slice 6: 6a built the engine, the database and the API, 6b the
pad, the screens and the switch; `docs/HIERARCHY.md`, Duel; rulings 1238-1245, 1308-1310). A team
Match fought as N duels: duel N
is seat N against seat N (or place N of the declared Order), one round each, on the best-of round
lifecycle. Duels won decide the Match. The archived design's slice 6 entry lists the calls made
while it was built (`docs/superpowers/archive/specs/2026-11-13-team-tournaments-design.md`,
"Slices").

- **The key.** `teamDuels: { pool, bracket, finals }`, each `{ count, fightAll }`: `count` 1 to
  10, `fightAll` (a Pool fights every duel, a bracket stops when decided, by default). No Swiss
  value: no team bout is Swiss. Optional and absent when unused, in `@myclash/rules`
  `MatchFormatConfig` and `@myclash/rulesets` `MatchFormatConfigSchema`. The Tournament DTO takes
  it since 6b's last code task (B11b, once the tablets were deployed): `teamDuelsPatchSchema`
  (`events.dto.ts`), each phase optional and each of its two fields optional, so a save sends the
  one phase it changed and the merge completes it; `teamDuels: null` removes the key
  (`formatAfterPatch`). On a settings save (and a move or create onto a club formula, which go
  through the same save), a part of a series sent onto a format that holds none is the stale read
  it is (`assertSeriesHeld`, `events/duels-rule.ts`): 409 `rules_changed_since_read`. An
  individual Tournament sent any series, a part or a whole, gets 400 `duels_on_individual`
  there. A whole series sent onto none is taken: before the first bout a settings save carries no
  read stamp, so a stale tab that sends all three counts turns duels back on (named). A move or
  create onto a coded ruleset parses through the engine, which refuses it with a 400; no screen
  sends a format with a move or a create. A club ruleset
  does not hold duels: its door answers "Unknown match format setting: teamDuels", and the fork
  leaves the key out. So a move to another ruleset takes the new pair's settings and drops the
  series. On a running Tournament the re-pin's preview lists the three paths before the organiser
  confirms. The rules lock
  has three paths, `matchFormat.teamDuels.pool|bracket|finals`, each locking by its phase: once a
  Pool bout started, a change of the Pools' duels needs the audit. A save taken copies the series
  to every bout not yet started (the restamp moves `scheduled` bouts only); a started or ended
  bout keeps its own copy (call 26).
- **The refusals.** `swapRuleRefusal` answers `swap_with_duels` first (above). `duelsRefusal`
  (`@myclash/types/team-duels`) answers `duels_on_individual` and `duels_with_best_of` (a best-of
  above 1 in the Pool, bracket or finals; the Swiss best-of is not read, no team bout being Swiss).
  The API asks it after every settings merge, whatever the kind (`assertDuelsPlayable`,
  `events/duels-rule.ts`, a 400 named by the code). A change of kind writes no format, so the API
  also asks it when a save changes the kind (`assertKindSwitchPlayable`). A team Tournament whose
  format holds duels is refused the change to individual (`duels_on_individual`). The organiser
  removes the duels first. The level-at-time chains are judged on the merged format too, and on
  the format a club ruleset holds (`assertLevelChainsPlayable`, `events/level-rule.ts`; the editor
  asks the same `levelChainsFault`, `@myclash/types/level-chains`): no step after a draw or sudden
  death (`level_step_never_played`), and no draw in the bracket or the finals, duels or not
  (`level_bracket_draw`).
- **The plan.** One owner, `seriesPlan(match, format)`, answers
  `{ rounds, fightAll, extra, duels }`.
  - Without the key, the plan is `bestOfPlan(getEffectiveBestOf(…))`: no extra round, and `duels`
    is false.
  - With the key, `rounds` and `fightAll` are the phase's `count` and `fightAll`. `extra` is true
    for a bracket or finals bout. `duels` is true.
  - `runsRounds(plan)` is true for a series of duels, even of one duel, and for a best-of above 1.
    Every round gate of the server asks it, and so does every screen: the pad (`padSeries`,
    `usePadRounds`, the header's round chip), the TV, and the public and admin bout pages.
    `getEffectiveBestOf` answers the duel count.
  - **One plan of a bout on every screen** (call 30): `boutPlanOf(bout, format)`
    (`@myclash/types`, `series-plan.ts`). It is the copy's `seriesPlan` when the bout's copy of
    the format holds `teamDuels`, else `bestOfPlan(bout.bestOf ?? 1)`. Its bout fields
    (`phaseType`, `matchNumberLabel`, `bestOf`) are required, each `| null`, so each caller maps
    its own field and a Final is never read as the bracket. A duel format with no phase known (a
    bout read whose summary failed) gets a plan that fights every duel of the largest count and
    opens no extra duel: the server, which reads the phase, ends the bout (call 45). A tablet
    keeps a bout's held phase when a later read has no summary, for every kind of bout
    (`withHeldMembers`, `lib/bout-read.ts`): only the summary carries the phase, and a bout's
    phase never changes. So only a bout never read with its summary on that tablet gets that
    plan. The pad
    builds the plan once in `MatchView` and hands it down; the TV maps its payload in one place,
    `tvPlanOf` (`packages/ui/src/tv-plan.ts`). The most duels of a phase is `mostDuelsOf`, beside
    `boutPlanOf` (`series-plan.ts`). A tablet with no copy of the bout's rules (a server fault) drops `teamDuels` from the
    format it falls back to (`rulesOnPad`), so it never guesses a duel plan from the Tournament's
    settings of now (call 42).
  - `seriesResult(closed, plan)` requires the plan. A series of duels that does not fight all is
    clinched when the lead is larger than the regular duels left (ruling 1240). So a drawn duel can
    decide it.
  - In a bracket or finals bout, a level series after the last regular duel fights one extra duel.
    Any member may fight it (ruling 1308). A drawn extra duel ends `rounds_spent`, with no winner.
    A Pool draws a level series.
  - A clinch on a round with no winner takes the end reason of the last round won.
  - The pad asks `seriesResult` with the one plan its bout screen builds (`boutPlanOf`), in one
    place: `seriesVerdict(closed, plan, roundClosed)` (`offline/pad-series.ts`) gives the round
    wins, "a duel waits for its Start" and "decided". The view computed now (`standing`) and the
    view the screen keeps while a send is out (`rememberSeries`, `pad-series-memory.ts`) both ask
    it, so the two cannot disagree. A bout with no duels gets `bestOfPlan(n)`, so it gives every
    answer of today. A test pins `seriesResult(…, bestOfPlan(n))` to the old answer for every odd
    n. The pad reads the server's closed rounds with `closedDuelsOf` (`@myclash/types/duels`), the
    one reader of a stored `rounds_json` row; the TV's strip reads them with it too.
- **"Duel lost"** (rulings 1243, 1310). `POST /matches/:id/rounds/end` takes
  `lost: 'red' | 'blue' | 'both'`. The open duel closes now, whatever the clock and the board: its
  score is its own sheet (a duel never fought is 0–0), the other team wins it (nobody when both
  lost), its reason is `duel_lost`. A bout clinched by it ends `duel_lost`. The refusals, in order:
  `duel_lost_not_duels` (400, not a duel bout), the bout's state (`bout_completed`,
  `round_awaits_advance`, `round_not_open`), `bout_not_started` (409), then `duel_lost_both_extra`
  (400): "nobody" in the extra duel, unless the phase's chain holds a `draw` (the controller's call,
  from rulings 1241 and 1308; a team with nobody forfeits the Match). A lost duel is closed by the
  official (`closedByTheOfficial`, the one test the server and the pad ask): a recompute never
  reopens it, and a correction moves its score, never its winner. The bout write of an "End round"
  is filtered on the state it read (the round, no break, not completed): of two presses the first
  wins, and the second is asked every rule again. Its timeline line names the team by id. Race,
  named: `lost` names a colour, not a team. A colour swap can land before a late press, for
  example one a pad queued offline. The press then closes the duel against the team that now
  holds that colour, so the duel goes to the team the official named as lost. 6b's pad still
  sends the colour (call 32): every queued row of a bout names a colour (a hit's
  `firstStrikerColor`, a card's `cardedColor`), so sending the team for the loss alone would leave
  the hits queued beside it on the wrong side. The race needs an organiser who swaps the colours of
  a running bout while its tablet is offline.
- **Cards per Fighter** (ruling 1244). On a duel bout a team's card counts for its Fighter:
  `fighterKeyOf` keys it by its stamp's row, else its number; with no stamp, by the pair of its duel
  (`duelPairOf`, the line-up rows of that duel); else duel N is seat N while N is within the team's
  seats and the regular duels; past them, and in the extra duel, `duel:<n>`, no number made up.
  `duelLadder` counts the priors of that key. The pad's scope answer carries each prior's
  `fighterKey`, and the pad keys by the same owner (`offline/duel-card-key.ts`, `padCardKeyOf`)
  each card it still holds (its stamp, else the pair of its round on the tablet) and the card a
  button shows (who is on, in the duel a queued "Start duel N" opens, `openDuelOf`, the write's
  rule). The scoring hook is handed the screen's one plan, built before it. The pad's card chips
  count through the same owner (call 48): on a duel bout each chip counts the cards of the
  Fighter on the piste, from the ladder the button reads (`duelLadder` with the `cardKeyNow` key,
  `useMatchScoringData`), never a second count. So a chip counts ruleset cards only: a direct
  card has no Fighter key, and the escalation ignores it too. Any other team bout
  counts per team (ruling 976), chips included.
- **Points** (hard rule 1). A duel bout's points are the sum of its duels, at read: `seriesPoints`
  and `boutPoints` (`@myclash/types/series-board`) add the closed duels of `rounds_json`, and the
  row's score when it is no closed duel's (the open duel, or a forfeit at a break, unless its policy
  is `keep_current`). An override is not a forfeit and never enters the points, even while a duel
  is open: a row an override wrote (`end_reason` `override`) adds nothing, so the open duel's own
  hits do not count either. The Pool standings read a duel Tournament from the Tournament's format
  of now, the team page from the bout's copy; a points-cap Pool ranks on the summed Differential.
  Any other bout keeps its row: an individual best-of reads its last round's points, as before.
  Race, named: the advance writes the new round before the recompute puts the row at the new
  duel's score. A team page read in that moment counts the last duel twice; the next read is right.
  The moment can also be stored. A failed recompute reports and does not throw, so the row keeps
  the last duel's score until the next hit. A whole-Match forfeit under `keep_current` that lands
  then copies that score into the completed bout. While the forfeit holds the bout, no recompute
  changes it. The Pool standings and the team page then count the last duel twice.
- **The TV and "who scored".** The display payload carries `roundsJson`, and its line-up rows their
  `duel`. "Who scored" carries `duels` (null on any other bout): each closed duel with each side's
  Fighter (name, number, removed; never an id), the board, the winner and who lost it, from one
  owner, `duelListOf` (`@myclash/types/duels`), which the TV's strip uses too.
- **The pad (6b).** "Who fights?" at every duel's Start, "Wrong Fighter" at a halt, "Duel lost",
  the series under the plan, the card per Fighter and the duel words: §10.2, "A series of duels on
  the tablet and the TV".
- **The TV (6b).** The header's pill "Duel 2 of 3 · 1–0" (`DuelPill`, the `packages/ui` root), the
  strip of the last three finished duels under the clock (`duel-strip.tsx`, call 33) and "next"
  (`duel-next.ts`: the pad's own pre-choice for the next duel, `duelDefaultOf`; none for the extra
  duel). The same §10.2 block says what the TV shows.
- **The public bout page (6b).** While a duel bout runs, its main board shows the running duel's
  points and the pill. Once it is completed, the page lists every duel (`duel-list.tsx`, call 35)
  from "who scored"'s `duels`: "1 Anna 5–2 Xavier", and "Lyon lost this duel" or "Drawn: lost by
  both" where "Duel lost" closed it. A live list would read "who scored" at every board change of
  every viewer.
- **The lists (6b; calls 36, 37, 43, 44).** A list never sends duels won in the score fields: a
  realtime row merged into it would put the open duel's points back. So a list row of a bout
  carries the round-win columns, the bout's current round, its duel flag and its phase's count of
  duels (`ListBoard`; the API's `listBoardOf`, `matches/list-board.ts`), and the score fields stay
  the row's. The flag is the bout's own copy's (`match_rules.ruleset_config`), never the
  Tournament's: a bout ended before duels were turned on prints its own board. The admin Pool tab
  reads `vw_tournament_query_matches`, which migration `0303_query_matches_round_wins.sql`
  re-creates with `red_round_wins` and `blue_round_wins` appended at the end. The view still runs
  as its caller (`security_invoker`), and no web role may read it, as in 0284. The tab's duel flags
  come from a second read of the bouts' copies by id, in pieces (`readEveryRowOfListOrFault`),
  never an embed through the view. The screens' owners sit on their own subpath,
  `@myclash/types/screen-board`, apart from `series-board` (the API's sums, server-only): the
  `@myclash/ui` root reaches it for the TV's board, so it ships to every page and stays small. One
  rule for the screens (call 44), one owner each:
  - a list that is not live (a Pool list, a bracket, a person's schedule and referee history, the
    archive's bout report) prints `boardOf` (`@myclash/types/screen-board`): a duel bout's duels
    won, any other bout's scores. The archive's rankings add a duel bout's points by
    `boutPoints`, the standings' owner (`exports/archive-rankings.ts`);
  - a live surface (the hall TV, the admin live board, the public `/live` page, the event home's
    live cards, the display page's "Now live", the piste tablet's bout card, the bout pages' main
    board) asks `liveBoardOf`: a running or paused duel bout shows the running duel's points with
    the pill `DuelPill`, "Duel N of M · a–b" ("Extra duel · a–b" past M), worded by
    `scoring.rounds.duelCounter` and `scoring.rounds.extraDuel`; a finished one shows its duels
    won. A winner highlight follows the duels won, never the points;
  - the assistant's tools `my_schedule` and `tournament_standings` (MCP) ask `liveBoardOf` too
    (`mcp/tools/duel-board.ts`): a duel bout's `score` is its duels won, or while it runs the
    running duel's points, and its `duels` field gives the duels won and the duel on;
  - any other bout prints as before 6b: an individual best-of keeps its last round's points.
- **The card (6b, then the team bout cards).** The wizard's last step and the settings Match rules
  tab draw three cards on a team Tournament only, Relay, Survivor and Series of duels
  (`TeamBoutCards`). The card is read from the stored format, never stored (`team-bout.ts`), and
  writes only the fields it hides. Under "Series of duels", `DuelsFields` draws each
  phase's count (1 to 10) and "Fight all duels" or "Stop when decided", the length hint, "Duels are
  not sent to HEMA Ratings" (ruling 1245) and the seats warning. Picked, every phase takes the
  Tournament's default team size, else 3; the Pools fight all, the bracket and the finals stop
  (call 1). While duels are on and every phase's best-of is 1, the best-of selectors are hidden; a
  best-of above 1 stays shown beside the refusal words, and the save waits (`teamRulesHeld`). A card
  switch drops the rule of the card it leaves, and Survivor and Series of duels set one round in
  every phase; nothing else the organiser set changes. The seats warning, "Paris has 3 seats for 4
  duels" (`DuelSeatsLines`, beside the duel fields and on the Teams screen), counts the most duels
  of a phase and holds no save. The refusal codes are worded on the screens
  (`duelsRefusalMessage`, `src/lib/rules-change-refusal.ts`).

**A declared Order changes no score** (slice 5). The blind line-up switch is a
Tournament column, not a key of the match format, so it moves no fingerprint
and no rules lock reads it (§5.2, `match_orders`). No ruleset reads an Order: it
changes who is proposed to come on, and the line-ups stay the record of who was
on.

**A team rule changes no score** (slice 7a). `team_rules` is a Tournament column,
not a key of the match format: it moves no fingerprint, and the rules lock does
not read it (§5.2, "Team rules").

**A seat weapon changes no score** (slice 7c). `seat_weapons` is a Tournament
column, not a key of the match format: no ruleset, no rules lock and no rating
rule reads it (§5.2, "Seat weapons"). Each duel is scored by the Tournament's
one ruleset, and the rating rules read the Tournament's one weapon (ruling 1317).

### 7.5 One ranking over the pool rounds

A Tournament of two or three pool rounds (§5.2, ADR-023) has one order of its Fighters after
each round, made by one pure owner, `rankAcrossRounds` (`packages/rules/src/results/
pool-rounds-ranking.ts`). It reads each drawn round's overall table, as `applyRanking` ranked it,
and the Tournament's ranking card. It stores nothing and sits above the ruleset: scores still come
from the exchanges (hard rule 1), and TF_v1 does not change (hard rule 2).

| Card          | The order                                                                                    |
| ------------- | -------------------------------------------------------------------------------------------- |
| `last-round`  | The last round by its table; below, those cut after the round before, by that round's table. |
| `stage-first` | The same groups; inside each, by the average of each Fighter's rounds.                       |
| `score-first` | By the average of each Fighter's rounds, everybody together.                                 |

The average is taken column by column over the rounds a Fighter fought, then the ruleset's own
ranking chain reads it; rounds fought alike give the numbers of one round back, and any other
average is rounded to 4 decimals. A round counts in no average until it has started, a bout of
it running, paused or completed (`RoundTable.started`; the operator, 2026-12-15): drawn and not
fought, its zeros would halve every Fighter's figures on the standings. Two Fighters level on the chain are parted by their shared rank
in the round before, then the one before that; level there too, by the alphabet, and
`levelWithAbove` says so (a tie at the cut is never decided by it: §11quater.1). "By Pool place"
reads each Pool of the round that ended in the same way (`rankWithinPools`).

**With levels** (S2 part 3), a round's table carries each Fighter's level (`RoundTable.tierOf`, read
from `pools.tier` by `tiersOfRounds`). A Fighter's stage is then the round she reached, then her
level in it: Upper above Lower above those who went home. "Score first" orders like "stage first"
once any round has levels (decision 57), and each row says its level (`AcrossRow.tier`).
`rankingAfter` also gives `commonRows`, the same Fighters with the levels ignored: what the way back
"one common table" reads, and the overall table the Standings tab shows for it.

Every reader takes this order from `PoolRoundsService.rankingAfter`: who goes on (`roundCut`), the
bracket's seats (`lastRoundSeeds`, `lastRoundPools`; §11sexies), the final places
(`TournamentPlacementService`, so both final ranking pages, the League, the careers, the
statistics and the recap), the cut line of the standings (`cutLine`) and the Standings tab's overall
table of a later round. A Tournament with one round ranks by its overall table, as before. The
final places of the Fighters below the bracket, and of those who lost in one bracket round, follow
this order (decision 40), never the Pool score then the name. With no bracket, the Tournament is
decided once its last round is drawn and over (decision 41): after round 1 of 2 nobody is crowned
and no League point is given.

---

## 7bis. Ruleset authoring, sharing and pinning

§6 specifies the TF_v1 format and §7 the engine that executes a ruleset. This section covers the
**self-service lifecycle** around them: how an organisation authors its own ruleset, how one becomes
visible to other organisations, and what it means for a tournament to "use" one.

### 7bis.1 Two orthogonal axes

The most common misreading is that submitting a ruleset for review is a _status_. It is not.
`custom_rulesets.status` (`draft | published | archived`) and its sharing state are carried by
**separate columns**, added in migration `0055`:

```mermaid
stateDiagram-v2
  direction LR
  state "status — is this definition usable?" as S {
    [*] --> draft
    draft --> published: publish
    published --> archived: delist
    draft --> archived: abandon
    archived --> published: restore
  }
```

```mermaid
flowchart LR
  A["org-scoped<br/>owner_organization_id = org<br/>usable on that org's tournaments immediately"]
  A -->|"POST :id/submit<br/>sets submitted_for_review_at"| B["awaiting review"]
  B -->|"POST :id/approve-public"| C["public_visibility = TRUE<br/>appears in every org's catalog"]
  B -->|"POST :id/reject-submission"| D["rejected_reason set<br/>stays org-scoped, can be fixed + resubmitted"]
  D -->|"resubmit"| B
```

The practical consequence: **an organisation never waits for approval to use its own ruleset.** Review
governs only whether the ruleset appears in the platform-wide catalog for _other_ organisations.
`owner_organization_id IS NULL` denotes a platform-level ruleset.

> `ruleset_submissions` is a **dead table**. It survives in the schema and in the GDPR export table list,
> but no ruleset code path reads or writes it — `submitted_for_review_at` is the only submission route.

### 7bis.2 Two authoring paths

| Path           | Storage                      | Resolves as                                               |
| -------------- | ---------------------------- | --------------------------------------------------------- |
| **Formula**    | `score_formula` (AST)        | a `FormulaRuleset` built from the stored grammar          |
| **Coded fork** | `base_code` + `base_version` | short-circuits to `registry.get(base_code, base_version)` |

A coded fork comes from a Tournament's **"Customise this format"** only (ruling 140): a photo of
the Tournament's TF_v1 settings, pointing at the coded engine with its own config. `base_version`
pins _which_ coded version the fork tracks, so a later TF_v1@2.0.0 cannot silently change a fork of
1.0.0.

An organisation's **Clone** or **Adopt** of TF_v1 (or of a coded fork of it) is a **formula**
ruleset the club can edit freely (rulings 1005-1008), like a copy of Points cap (ruling 133). It
starts from `tfV1AsFormula(tf_config)` (`packages/rulesets/src/tf_v1/as-formula.ts`):
`(victories × pointsPerVictory + hitsGiven) / max(hitsReceived + doublePenalty, 1)`, the source's win
bonus, double penalty and targets, TF_v1's tie-breakers and afterblow rule. Until edited it scores
and ranks exactly as TF_v1, which `tf_v1.as-formula.parity.test.ts` proves on the FAL 2026 data and
on the afterblow golden bout. Three formula rules make that hold, for every club formula:
`hitsReceived` is TF_v1's times-hit count (`pointsReceived` is the points those hits were worth),
`max` is the larger of its two sides, and the server's bout score counts the value of the button pressed. Both count a win
from the bout's stored winner only: a finished bout's result is its stored winner and end reason,
never its score (`winnerColorFrom`, `boutOutcomes`; spec
`docs/superpowers/archive/specs/2026-11-27-bout-result-is-stored-design.md`, rulings 1009-1010).

### 7bis.3 A pin is a pointer, resolved at read time

`tournaments.ruleset_code` + `ruleset_version` is a **pointer**, not a foreign key. Standings resolve it
on every read, which is the single most important consequence in this section: **changing the pointer
re-ranks results that are already recorded.**

```mermaid
flowchart TD
  T["tournament<br/>ruleset_code + ruleset_version"] --> R{"resolver"}
  R -->|"base_code set"| REG["coded registry<br/>registry.get(base_code, base_version)"]
  R -->|"otherwise"| FR["FormulaRuleset<br/>built from score_formula"]
  REG --> EFF["effective behaviour<br/>= definition + config + afterblowMode"]
  FR --> EFF
  P["penalty_ruleset_version<br/>(immutable snapshot)"] --> EFF
  EFF --> H["sha256 → ruleset_content_hash"]
  H --> TH["tournaments.ruleset_content_hash<br/>current — recomputed on any pin change"]
  H --> MH["match_rules: a bout's copy<br/>pair + hash + settings + card pin<br/>FROZEN when the bout starts"]
```

`(code, version)` identifies the _definition_; the content hash identifies the _effective behaviour_.
Two TF_v1 tournaments with different `winBonus` resolve to the same engine but hash differently. A
bout points (`matches.match_rules_id`, NOT NULL) at an immutable copy of its Tournament's rules
(`match_rules`, migrations `0229` and `0232`): the engine pair, the content hash, the settings and
the card rules pin. The copy is the only place a bout's rules live, and the bout is scored with it.
A bout takes the copy of now when it is generated. At each change of the Tournament's rules, the
stamp (`stamp_match_rules`, through `restampUnstartedMatches`) points every bout not started at the
copy of now and keeps the one it held in `earlier_rules_ids`; a bout put back to "not started"
takes the copy of that moment. From its start the bout keeps its copy, so a scored bout permanently
records which behaviour produced it. A bout started on a tablet with no network is still "not
started" on the server, so a change of the rules meanwhile moves it; its Start, when it arrives,
names the copy the tablet's screen showed, and when the tablet holds evidence it was pressed with
no network the server puts the bout back on that copy if the bout held it, an earlier one included
(§10; `startCopyOf`, `ClockService.startOnCopy`: `running` and the copy in one write). An online
Start takes the copy of now (rulings of 2026-10-16 and 2026-10-17).

Because a live pointer change rewrites recorded standings, a change of a started Tournament's rules
is not a plain update — it is an audited change, of one of two kinds:

- **A ruleset move** (the re-pin, `POST /tournaments/:id/repin-ruleset`, with its preview): another
  pair. The club's owner or the super admin only.
- **A settings change**: the same pair with new settings or forfeit rules. It is the ordinary
  settings save sent again with `audit`, by a club admin (operator rulings "Simpler door", "Who may").

**The lock.** The settings save reads the Tournament's clock (`tournamentClockOf`; `clockLocks` in
`@myclash/rulesets` is the one owner of "locked"). A Tournament's rules lock when its own status is
`running`, when its Event runs and it has bouts, or when one of its bouts has left `scheduled`, a
voided one included (ruling "Offline clock"). A Swiss, bracket or finals key (its time limit,
best-of or level-at-time) locks once a bout of that phase has started; every other scoring setting,
a Pool key included, a button's points value and every forfeit rule lock with the Tournament
(`lockedChanges`, rulings "Phase lock", "Lock combine", "Button values", 142). A generated gold
bout is not yet told apart from the bracket, so its start locks the bracket's keys, never the finals'
(ruling 44). A save that changes a locked value is refused `rules_change_needs_audit` (403), with every change of the save, the locked
ones flagged, and the Fighters whose status a forfeit rules change moves (`settings-save-lock.ts`).
A clock that cannot be read is `rules_check_unavailable` (503), never "nothing started". The card
pin locks on the same clock and has no audited form (`card_change_locked`).

**The audited form.** The organiser confirms in a dialog: a reason, the Tournament's name typed
(`sameTournamentName`: trimmed, case ignored, runs of whitespace read as one, accents kept), and
the rules the screen read (`expected`). After the role check, the doors refuse in a fixed order: a
completed or archived Tournament, or one whose Event is over (`rules_change_closed`, with
`details.closedBy`); rules moved since the read (`rules_changed_since_read`, 409); a name typed
wrong; a settings change that also moves the pair (`rules_change_needs_audit` with no changes: the
screen sends the owner to the re-pin) or that carries a field that is not a rule
(`rules_change_mixed`, 400); then, for the re-pin, a target that does not resolve (400), and for the
settings save, the lock's own refusals (rules it cannot read, `rules_check_unavailable` 503; forfeit
rules after the save that do not parse, `forfeit_rules_invalid` 409); and last, nothing changed
(`rules_unchanged`). One owner writes both kinds,
`writeAuditedRules` (`apps/api/src/modules/events/audited-rules-write.ts`), through one database
call, `repin_tournament_rules` (migrations `0234`, `0246`): it locks the row, refuses when the rules
columns (the forfeit rules included) no longer hold what the API read, writes the rules and the
record, and stamps the bouts not started. A forfeit rules change then settles the Fighters it moves,
in the order their causes crossed the rule on the server's clocks (`fighters_status_under`); the
answer names who did not follow (`notSettled`) and who was brought back in step (`inStep`), and the
rules are never rolled back.

`tournament_ruleset_repins` is the record of both kinds: actor, kind (`ruleset` | `settings`), from
→ to, the settings before and after, the list of changes, the per-bucket diff, whether ranking
stayed compatible, the reason, and the materialised placings before and after. The database call
writes it once; its `placings_after` is filled once after, best effort (NULL when that fill
failed). Only the API writes it (migration `0227`: no INSERT, UPDATE or DELETE for `anon` or
`authenticated`), so the record has one writer; since `0273` it has no policy and only the API
reads it too. The Tournament's public page
lists every change, newest first: its kind, the rules before and after, the date, the change lines
(no lamps, no ranking sentence) and the reason. A club formula's values are never shown, and no
Fighter is named (rulings 41, 42, 145).

The change paths, the refusal codes and the change lines (`rulesChangeLines`) live behind the
subpaths `@myclash/types/rules-change` and `@myclash/types/forfeit-rules-change`. The root barrel
ships to every page of every app and re-exports their types only; the types build ends with
`packages/types/scripts/check-root-barrel.mjs`, which fails when any file the root's `require`
graph reaches requires either module.

### 7bis.4 Immutability and delisting

These rules keep a pinned definition from shifting under a tournament, or from leaving its club:

- **Versions are snapshotted.** Publishing captures the payload immutably (`custom_ruleset_versions` for
  scoring, `penalty_ruleset_versions` for penalties). Rollback copies a snapshot back onto the parent
  rather than overwriting destructively. The edit guard refuses to edit, roll back or unpublish a
  version while a Tournament pins it or a bout holds a copy naming it: its current copy, or, while
  the bout has not started, one it held before (`isCurrentVersionFrozen`, which asks
  `ruleset_pair_held_by_a_bout`, migration `0232`; ruling M of 2026-10-19, the rule `0230` set for
  card rulesets). A bout keeps its copy when its Tournament moves to another ruleset, so a
  correction of it is still scored by the formula it was fought under, and a Start pressed with no
  network may bring an earlier copy back. Only the API writes a scoring or a
  penalty ruleset, a penalty ruleset's entries, or their snapshots (migrations `0225`, `0226`:
  SELECT policies only, no INSERT, UPDATE or DELETE for `anon` or `authenticated`), so the guard
  cannot be gone around through PostgREST.
- **A penalty pin stays in its club.** An Event or a Tournament pins only the built-in penalty
  ruleset, a shared one, or one its own organisation owns: its members read the pinned ruleset, so
  a pin must not hand over another organisation's private rules. The API applies it at every door
  that writes a pin, archive restore included (`pinnablePenaltyRuleset`,
  `apps/api/src/modules/penalties/penalty-version.util.ts`; a restore clears a pin it may not keep and
  says so), and triggers on `events` and `tournaments` hold it underneath (migration `0199`),
  including when an Event moves to another organisation with its Tournaments. An unchanged pin and
  version re-sent by an edit are let through, so a ruleset its owner stops sharing blocks nothing.
- **A scoring ruleset pair stays in its club too.** A Tournament names a built-in, or a club
  ruleset that is shared or its organisation's own and neither archived nor a draft (the API also
  offers a platform draft to platform_admin and above, `draftsOfferedTo`). The API
  applies it at its four pair doors (`usableRulesetVersion`, `apps/api/src/modules/events/events.service.ts`,
  scoped by `SelectableRulesetsService.offeredVersion`), which also check the version; an archive
  restore has its own wider scope (the club's own ruleset at any status, `assertRestoredRulesetsUsable`,
  `apps/api/src/modules/exports/archive-rulesets.ts`). Underneath, only the API writes a Tournament
  (migration `0233`) or an Event (`0247`), and the API never moves an Event to another
  organisation. A ruleset code has one row across every owner (migration `0224`'s unique index),
  so a club's own row cannot borrow another club's code, nor a built-in's, and the resolver never
  finds two. 0224's triggers refused only a writer signed in through PostgREST, and went when the
  last such writer did: its two Tournament triggers with `0233`, its Event-move trigger and its
  helper `ruleset_code_offered_to` with `0247` (rulings "0224 triggers", 229).
- **Delist ≠ delete.** Deleting a ruleset that any tournament pins would 400 that tournament's
  standings, so the service **soft-archives** it instead: the row leaves every picker and list but stays
  resolvable forever. Only an unreferenced ruleset is truly deleted. System and default rulesets cannot
  be deleted at all.

### 7bis.5 Endpoint surface

| Actor            | Endpoints                                                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Organisation** | `GET catalog` · `POST validate` · `PATCH :id` · `DELETE :id` (soft-archives if referenced) · `POST :id/submit` · `GET :id/export` · `POST import`                                       |
| **Super admin**  | `POST :id/publish` / `:id/unpublish` · `GET :id/versions` · `POST :id/versions/:versionId/rollback` · `POST :id/set-default` · `POST :id/approve-public` · `POST :id/reject-submission` |

### 7bis.6 Ruleset versions: what a version decides

A version names the behaviour a bout is decided by, so a bout fought before a change and corrected
after it is decided as it was fought (operator ruling "TF_v1 version", 2026-10-16).

- **When a built-in's version moves.** A change to how a bout ENDS is a minor version (TF_v1 and
  Generic_PointsCap 1.1.0, 2026-10-11: both fighters at zero in a bout that counts down, and the
  doubles limit asked before the cap); a change to the ranking maths is a major one (2.0.0). The old
  engine stays registered beside the new: `BUILT_IN_RULESETS` lists every version, and
  `packages/rulesets/test/registered-editions.test.ts` asks each how a set of boards end, so a change
  to the shared decision that moves a registered version's answer turns it red.
- **The end decision is an edition.** `DecisionEdition` (`'2026-04' | '2026-10'`, `DECISION_EDITIONS`
  in `@myclash/rules`) is a required argument of every decider; a version carries its own
  (`Ruleset.decisionEdition`). The server sends a bout's edition with it (`decision_edition`, both
  bout reads, `withBoutRules`), and the bout's own rules (`rules`: the format, the afterblow mode,
  the buttons and the card pin of its copy of its rules; ruling K, 2026-10-18); the pad checks the
  edition with `isDecisionEdition` and decides an unknown or missing one with `EDITION_2026_10`, and
  says so (§7.3).
- **A club formula keeps the edition of its day.** `decision_edition` on `custom_rulesets` and
  `custom_ruleset_versions` (migration `0228`): a ruleset takes today's edition when it is created,
  and again when a version is published, unless a Tournament or a bout already uses that version;
  the snapshot copies it; a coded fork holds none (its base engine names it); export and import carry
  it. A club's edit in place keeps it (rulings "Club formulas", "Edition day", "Club edit", "Import
  rule"). The content hash of a formula Tournament includes it.
- **`'1'` means 1.0.0.** Rows and defaults written before versions moved spell `'1'`;
  `normalizeRulesetVersion` reads it as 1.0.0, the old rule, and every writer stores the full form.
- **New work gets the latest.** A new Tournament, and a fork of a built-in with no base version
  named, take `latestVersionOf(code)`; the pickers list the latest version of each code, and a
  Tournament on an older one shows it as "earlier end rules". A copy of a club's TF_v1 fork is a new
  formula ruleset, so it takes today's edition like every club ruleset created (§7bis.2).
- **A version move.** On a built-in, moving to its other version keeps the Tournament's settings; a
  club ruleset's other version is its content, so the settings follow it (`settingsAfterMove`,
  `apps/api/src/modules/events/ruleset-move-config.ts`, rulings "A version move", "Club version").
  The built-in's defaults fill only what the stored row lacks, except the swap rule: a stored match
  format with no `teamSwap` means "no rule", so a rule in the built-in's defaults (a super admin's
  `tf_config`) does not come back on a version move or a re-pin to that version. A row with no
  match format at all takes the defaults' rule.
- **An unknown pair is refused** at every door that sets one (create, edit, the re-pin and its
  preview, the fork), before anything is written. A Tournament may be pinned to a draft and is scored
  as its draft.

---

## 8. Statistics Module

### 8.1 What we display (mirroring lyonamhe.fr layout)

**Event-level hero numbers:**

- Total participants
- Total matches
- Doubles rate (%)
- Number of events
- Number of clubs

**Per-event:**

- Podium (top 3 with photos)
- Final classification table
- Pool phase classification (V / Pts+ / Pts− / Dbl / Score)
- Charts:
  - Distribution of exchanges (clean / afterblow / double, stacked)
  - Exchanges by weapon (if multi-event)
  - Target zones (1pt vs 2pt distribution)
  - Evolution of double rate over the day (line chart, X = match index, Y = doubles%)
  - Top 5 "Deep Target Hunters" (most 2pt hits)
- Per-fighter detailed exchange table (Dbl / ✓1 / ✓1-1 / ✓2 / ✓2-1 / ✗1 / ✗1-1 / ✗2 / ✗2-1 / Total / Ratio)

**Special awards:**

- Prix Technique (judge-decided, not computed)

### 8.2 Computation strategy

- **Hot path (live)**: realtime updates push deltas; UI maintains incremental aggregates.
- **Per-fighter exchange aggregates**: computed on-read by the `fighter_exchange_stats(tournament_id)` Postgres function (migration 0128) — always fresh, no materialization/refresh. (Superseded the `mv_fighter_exchange_stats` materialized view from `0010`/`0110`/`0113`, which went stale because its refresh trigger had no listener.)
- Event- and tournament-level aggregates are served from plain `vw_tournament_query_*` views (fighters, pools, matches, exchange summary, referees), not a materialized event summary.
- Public stats page reads these views directly (fast).

### 8.3 Export formats

- **HTML** — static page, like the reference, generated server-side.
- **PDF** — no server-side PDF: a printable report opens in its own window and the browser prints
  it (the final ranking's print, `apps/web-admin/src/lib/print-window.ts`).
- **CSV** — full match + exchange dump.
- **JSON** — full event data (for archival, HEMA Ratings submission).
- **HEMA Ratings format** — see §11.

---

## 8bis. The League (cross-event standings)

A **League** is the only mechanic in the product that spans Events. Everything in
§5 stops at an Event boundary; a League reaches across a season, collects the
results of Tournaments held at different Events by different organisations, and
turns them into standings.

### 8bis.1 What a League is made of

| Table                            | Holds                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------- |
| `leagues`                        | the season itself: name, slug, `season_year`, `status`, `scoring_config`, `finalized_at`           |
| `league_groups`                  | the organiser's own divisions (`name`, `sort_order`), unique per League                            |
| `league_tournament_links`        | which Tournaments count, and whether the link is `requested` / `approved` / `rejected` / `removed` |
| `league_membership_requests`     | a club or organisation asking to join                                                              |
| `league_organization_roles`      | which organisations may manage the League                                                          |
| `league_user_roles`              | which individual users may manage it                                                               |
| `league_scoring_systems`         | the registry of named point tables (`code`, `points_by_rank`, `tie_breakers`)                      |
| `league_scoring_system_versions` | immutable published snapshots of those tables, addressed `code@version`                            |
| `league_tournament_results`      | one row per Fighter per counted Tournament — the contribution                                      |
| `league_rankings`                | the computed standings rows, each with its `position` in its table (0309)                          |

`leagues.status` runs `draft → published → archived` (§5.5). `finalized_at` is
separate from `status` and means the season is **frozen**.

### 8bis.2 How a result becomes a standing

1. A Tournament is **linked** to a League. The link starts `requested`, and only
   an `approved` link counts. A League takes individual Tournaments only: League
   points belong to persons (rulings 729, 981). The request, the direct link and
   the approval refuse a team Tournament with 409 `team_tournament_league` before
   they write; the bulk link of an Event skips its team Tournaments and answers
   them as `skipped`, and one that turns team while the loop runs (the 409
   `team_tournament_league`, the door's or 0288's) is skipped, and the rest are
   linked. The database refuses a live link to a team Tournament, and a
   switch to team under a live link (409 `league_link_blocks_team`), in migration
   0288 (`common/entrant-kind-refusal.ts` names both).
2. When the Tournament is decided, its final ranking produces one
   **contribution** per Fighter: a place, a `resultKind`, and the double-hit
   count. `resultKind` is what separates a real bronze from a semi-final loss
   with no bronze match, so no phantom medal is awarded.
3. Each contribution earns points from the League's scoring system —
   `pointsForRank`. The FFAMHE TF 2026 table awards 16, 13, 11, 10, then one
   fewer per rank down to 1 at rank 13, 1 again to rank 16, and nothing after
   rank 16 (`FALLBACK_FFAMHE_2026`, equal to migration 0068's seed). Every
   League points editor starts from it.
4. Each contribution is assigned a **ranking group key** — `groupKey` — which
   decides which table it belongs in.
5. Contributions are added up per Fighter per group, ordered by the League's
   tie-breaker chain, numbered by `position` in that order, and written to
   `league_rankings`.

Steps 3–5 are pure and live in `@myclash/rules/results`. Only the gathering and
the writing are in `apps/api`.

**The stored order** (migration 0309, ruling 1376). Two Fighters level on every
tie-breaker share a `rank`, never a `position`. The ranker is the one owner of
the order: `computeRankingsFromContributions` sets `position` to 1 … n inside
each table, after its sort (`compareRankings`), and `toRankingPayload` sends it
to `replace_league_rankings`. The column is NOT NULL, at least 1, and unique per
League, ranking group and position. The standings read (`fetchStandingsPayload`)
orders by ranking group, then `position`, so a tied pair comes back in the same
order on every read; the public standings carry `position` too. The deploy
window, named: migrations run while the old API is still up, and a recompute of
an API older than 0309 sends no `position`. The function's one transaction
refuses it and keeps the old rows. Nothing tries that recompute again: when the
status ticker started it (an Event that completed), the ticker logs the failure
and goes on (`event-status-ticker.worker.ts`). The table stays out of date until
the next recompute, the League admin's Recompute included. Two recomputes of one
League at once already collide on the Fighter's key when they share a Fighter.
The position key also refuses two at once that share no Fighter, so their rows
can no longer mix in one table.

### 8bis.3 Ranking dimensions: how many tables a League has

`scoring_config.rankingDimensions` decides the shape of the whole season:

| Value             | Produces                                         |
| ----------------- | ------------------------------------------------ |
| `weapon`          | one table per weapon; every group merged into it |
| `weapon_category` | one table per weapon **per League group**        |
| `group`           | one table per group, weapon ignored              |

`weapon_category` is a historical name, not a description: it meant
`tournaments.category` until migration 0049 dropped that column, and has meant
the League group ever since. The stored value is deliberately left alone —
renaming it would need a migration over every League's `scoring_config` for a
string only developers read.

A Tournament linked with no group normalises to `unknown`, so ungrouped
Tournaments share a table rather than falling out of the standings entirely.

**Each table is a separate competition and is numbered on its own.** Two Fighters
level on every configured tie-breaker share a place and the next one down skips
it (1, 2, 2, 4). The chain then ends in a fighter-name comparison whose only job
is to make the order reproducible — it is never a ranking rule, and it compares
by code point rather than by locale so a standing cannot depend on which machine
computed it.

### 8bis.4 Scoring systems are pinned, not copied

`leagues.scoring_system` may be:

- `custom` — the League carries its own `customPointsByRank` inline, no lookup;
- `code` — resolves to the registry's current row (pre-0087 behaviour);
- `code@version` — resolves to that published snapshot in
  `league_scoring_system_versions`, falling back to the current row if the
  snapshot is missing.

This is the same "a pin is a pointer, resolved at read time" rule as §7bis.3,
applied to a season rather than to a ruleset. `resolveConfig` is the one method
on `LeagueScoringService` that does I/O; the rest of the class delegates to the
pure core.

### 8bis.5 Freshness: a League table is stale by default

**Recompute is never triggered by a Match completing on a running Event.** The callers are an
Event status change, the status-ticker worker, the two manual endpoints, and one automatic case: a
hit or a card that moves a finished Match of an Event that is **over** (completed or archived)
scores that Event's League results again, right after the write (`LeagueRescoreService` in
`MatchesModule`, asked last by `ScoringService.recomputeMatchScore`: a placement reads the bracket,
and the bracket reads the Match). It is best effort: a failure is logged and the correction stands.
A super admin's delete (an approved Event or Tournament deletion request, or a club) ranks every
League that held its results again, from the results the cascade left (rulings 94, 230-233,
`LeaguesService.rerankAfterDelete`): it scores nothing again, a finalized season stays frozen, and
a failure is logged while the delete stands. A forfeit, a reset, a reopen, a result set by hand, a
round or a clock ended on an over Event do **not** trigger the re-score; the League admin's
Recompute does. A League table is therefore out of date by default, and fresh only for as long as
nothing has been fought since the last recompute — the inverse of what a reader
assumes when they open a standings page, which is why freshness is a computed
report rather than a stored flag.

| State            | Meaning                                                          |
| ---------------- | ---------------------------------------------------------------- |
| `frozen`         | `finalized_at` is set. The table is frozen on purpose.           |
| `never_computed` | Linked Tournaments exist but recompute has never run.            |
| `fresh`          | Nothing has changed in any linked Tournament since the last run. |
| `stale`          | At least one linked Tournament changed after the last run.       |

Finalizing a season freezes it; reopening it resumes recompute.

### 8bis.6 Endpoint surface

Public reads are gated on `public_visibility` **and** `status = 'published'`; the
`admin/` twins are gated on League-manage permission instead, so an organiser can
still see a draft season's standings.

| Route                                               | Purpose                                     |
| --------------------------------------------------- | ------------------------------------------- |
| `GET /leagues`, `/leagues/:slug`                    | discovery                                   |
| `GET /leagues/:id/standings`                        | the tables, per ranking group               |
| `GET /leagues/:id/club-standings`                   | the same results aggregated by club         |
| `GET /leagues/:id/final-report.csv` / `.print.html` | end-of-season output                        |
| `GET /admin/leagues/:id/recompute-preflight`        | what a recompute would refuse or warn about |
| `POST /admin/leagues/:id/recompute`                 | run one                                     |
| `POST /admin/leagues/:id/finalize` / `reopen`       | freeze and unfreeze the season              |

### 8bis.7 Where the code lives

- **`@myclash/rules/results`** — every rule: `pointsForRank`, `groupKey`,
  `medalFor`, `compareRankings`, `tiedOnChain`,
  `computeRankingsFromContributions`, `normalizeScoringConfig`,
  `aggregateClubStandings`, `computeLeagueFreshness` and
  `decidingTiebreakBetween`. Pure, and callable from a test with plain object
  literals.
- **`apps/api/src/modules/leagues`** — everything that touches the database:
  gathering contributions, resolving a pinned scoring system, replacing the
  rankings, and the authorization around all of it.

---

## 9. Real-Time Architecture

### 9.1 What is broadcast

Row changes, and nothing else: the API sends no message of its own. A screen opens a channel under
a name it picks (`match:{id}:live`, `lice:{id}:current`, `schedule-{eventId}`…). The name is only a
label: the table and the filter of each binding decide what the screen hears.

### 9.2 Mechanism

- **Read-side**: clients subscribe via Supabase Realtime. Postgres `LISTEN/NOTIFY` on row changes of the tables in the `supabase_realtime` publication (`matches`, `exchanges`, `match_events`, `match_penalties`, `match_protests`, `match_lineups`, `match_orders`) is bridged to clients with sub-second latency. RLS policies filter what each anonymous subscriber sees; the apps' live clients are anonymous, and a signed-in token's subscription answers "Error 401: Unauthorized" for itself since `0273` (it once froze every viewer's updates, ruling 822).
- **Who listens to `match_lineups`** (slice 2b). A line-up row reaches no screen as it is: it
  carries no name. So each binding reads again. The TV and the admin live board share
  `useLiveMatch` (`@myclash/ui`): a change re-reads `/display`, coalesced, and the payload says who
  is on per team (`redOnPiste`, `blueOnPiste`); the TV draws it under the team's name
  (`TVScoreboard`). A side answered `'unknown'` (the server could not
  read the line-ups) keeps the last Fighter known for that bout and that team, on whichever side
  the team now stands (`keepOnPiste`, `hooks/on-piste-memory.ts`); a first `'unknown'`, another
  bout or another team shows nothing. The public live page (`use-match-live-channel.ts` in
  web-public) re-reads `GET matches/:id/lineups`, coalesced, and never merges the raw row. Its
  server render reads the list beside the protests; its fallback poll reads it on a team bout only,
  so a Fighter's bout stays at four requests from a venue's one shared address. A `matches` row
  that brings another side (a colour swap moves each team whole) makes the page read the whole
  bout again, the summary with it, coalesced: the names and who is on follow the team. On both
  screens, the TV and the public page, the line under a team shows only while the bout is not
  completed and not voided. On a series of duels (slice 6b) the same `/display` re-read feeds the
  TV's strip and "next": they read each line-up row's `duel` (`duelListOf`, `duelDefaultOf`), and
  the strip the payload's closed rounds (`roundsJson`, `closedDuelsOf`). The public bout page binds
  nothing new for duels: its list of duels is "who scored"'s `duels`, read when the bout is
  completed (below). `pnpm db:realtime-bindings` checks that every bound table is in the
  publication.
- **Who listens to `match_orders`** (slice 5; ruling 1252, calls 18 and 28). A row carries no
  name either, so each binding reads again; the server's commit of the pair is the reveal. The TV
  and the admin live board: `useLiveMatch` binds `match_orders` beside `match_lineups` and re-reads
  `/display`, coalesced; the payload's `orders` is the pair (§5.2). The key is optional on the
  wire: with none (an API of before slice 5) the TV shows no pair and "next" follows the Slot
  order; with `'unknown'` (the read failed) it shows no "next" at all, since a pair can live with
  the switch off and the Slot order could name another Fighter than the pad. The TV draws the
  pair under the clock while the bout is `scheduled`: before its Start, and again after a reset
  until the new Start (ruling 1306). From the Start on the corners' "next" carries it (§10.2,
  "The declared pair before the Start"). The public bout page has its own channel,
  `match-orders:<id>` (`use-match-orders.ts` beside the page, through `useRealtimeWithFallback`),
  on a team bout not ended: each change re-reads `GET matches/:id/orders`, coalesced, and so do
  the hook's backfill on a reconnect and its poll while the socket is down. The channel's first
  `SUBSCRIBED` reads once more, so a page drawn just before the reveal and subscribed just after
  it gets the pair; a later `SUBSCRIBED` is a reconnect and reads only through the backfill. A
  bout hidden from the public (ruling 92) gets nothing on the anonymous channel, so a club
  member's page polls the door at the page's fallback cadence while the bout is watched. The
  page's other live parts (`use-match-live-channel.ts`) read nothing at the first `SUBSCRIBED`:
  the read there is the reveal's own. The page draws the pair from the reveal until the
  bout ends, one list per team under its own side, found by team id; the lines carry no place
  numeral ("2. Fighter 3" would mix a place and a number), and the list keeps `role="list"` for
  screen readers.
- **What the TV reads of a team bout** (slice 4b; calls 24, 27). The display payload
  (`GET matches/:id/display`, `onPisteOfBout` in `apps/api/src/modules/matches/on-piste-read.ts`)
  also carries each team side as the pad's bout summary carries it (`redTeam`, `blueTeam`: the
  team with its roster, `'unknown'` when the roster read failed, null for a side that is no team)
  and the bout's live line-up rows (`lineups`: who was put on, as which number, at what server
  time; `'unknown'` when that read failed, null on a bout of no team). An individual bout reads
  neither. A team bout reads its line-ups and its rosters side by side: one roster read per
  refresh, of its team sides only, checked against the bout's Tournament (`summaryTeams`,
  `apps/api/src/modules/matches/summary-teams.ts`). That one read is two round trips: the shared
  pager (`readEveryRowById`, `apps/api/src/common/read-every-row-by-id.ts`) stops only on an empty
  page, so the `teams` select goes out twice. That is the pager's design, the pad's summary pays
  the same, and it is right past one page of rows: do not cut it to one page. The three keys are
  optional on the wire: a TV fed by an API of before 4b draws no team line. With no `redTeam`
  the bout is not between two teams for the TV (`bothTeams`, `packages/ui/src/team-show/bout.ts`),
  so it shows no "next", no survivor line, no countdown and no top scorer; with no `lineups`, no
  leg. The clock's events mark the `reset_clock` that puts a new round of a best-of bout to zero
  with `opensRound: true` (`roundZeros`, `ClockService.computeClockState`); the referee's Reset
  carries no mark, and the `round_advance` row itself is not sent. Every answer that returns the
  clock state is built there, so every one carries the mark: the read (`GET matches/:id/clock`)
  and the presses' answers (`POST matches/:id/clock`, `…/clock/adjust`,
  `…/level-resolution/advance`). The TV reads it from the GET; the pad and the bout chart's fold
  (`foldClockEvent`) ignore it. The same 4b API sends the teams and the mark, so a TV that has
  the teams always has the mark. The TV's team lines read the payload, the Exchanges, the cards
  and the clock rows the TV already reads, and nothing else while the bout runs (§10.2, "The team
  lines on the TV"). A side read of the board that fails (the hits, the cards, the protests, the
  clock) keeps the rows held for the same bout only (`sideRowsAfter`,
  `packages/ui/src/hooks/side-rows.ts`): the piste TV keeps one board from bout to bout, and a
  failed read on the next bout must not draw the last bout's hits under it.
- **The TV's one "who scored" read** (slice 4b; rulings 1250, 1302). For the top scorer under the
  verdict, the TV reads `GET matches/:id/team-scorers` once per board of a completed bout between
  two teams (`useTopScorers`, `packages/ui/src/team-show/top-scorer.ts`), with the login, by plain
  `fetch`. Its key (`scorersKey`) is a twin of the bout page's `scorersBoard` (below), not one
  owner: the TV's payload carries neither the closed rounds' snapshots (`rounds_json`) nor the
  team ids the page's key reads. In their place the TV's key holds the bout, its two scores, the
  rounds won, the count of live Exchanges and live cards, and the count of every Exchange row,
  voided ones too: an edit of a hit in a closed round adds a row where the page sees the round's
  snapshot move. A refresh of an unchanged board reads nothing. A bout running or reopened has no
  key: no read, no line; completed again on the same board, it keeps its earlier answer while the
  new read is out. With two reads in flight, only the answer for the key on screen is kept. A 404
  (an API older than the route) draws no line and warns once; any other failure draws no line and
  logs an error.
- **Who listens for a team's page and for "who scored"** (slice 4a). The team page's client part
  (`TeamPageRefresh.tsx`, beside the page) binds `matches` twice: the team's bouts as red
  (`red_team_id=eq.<id>`) and as blue (`blue_team_id=eq.<id>`), and polls while the socket is down
  (`useRealtimeWithFallback`). A change draws the page again on the server (`router.refresh()`).
  Every Exchange of a bout updates its `matches` row, and each draw prices all the team's bouts for
  that viewer, so the two bindings share ONE throttle (`refresh-throttle.ts`): at most one draw per
  10 s per open page. A change in a quiet stretch draws at once; a change inside the gap is drawn
  at its end, and the gap counts from the page's own draw. Each mount builds its own throttle and
  stops it for good when the page is left: an event that lands after it draws nothing. The bout
  page reads "who scored" once each time the board of a completed bout between two teams changes
  (`scorersBoard`, `match/[matchId]/who-scored-read.ts`): when the bout turns completed, and after a void on a
  completed bout. That key holds the two scores, the round wins and each closed round's score: a
  void in an earlier round of a best-of bout rewrites only that round's snapshot in `rounds_json`
  and keeps the round's winner (ruling 247). It also holds the count of live Exchanges and live
  cards (`liveSheet`): a void in a round the doubles limit wiped leaves it 0-0. Any other change
  of the bout reads nothing. A bout reopened into play shows no table until it is completed again.
  With two reads in flight, only the answer for the board on screen is kept. The server render
  reads it once when the bout is already completed.
- **Write-side**: clients write through NestJS, which writes to Postgres in a transaction. The realtime broadcast is a side-effect of the row change, not a separate publish step. This makes "what's broadcast" and "what's persisted" trivially consistent. Only the API writes a Match and what is recorded on it (`matches`, `exchanges`, `match_events`, `match_penalties`, `match_forfeits`, `match_protests`, `match_lineups`, `match_orders`) and deletes a phase or a Registration (migrations `0238`, `0276`, `0296` and `0301`: no write policy and no write grant for anon or authenticated on the eight, no DELETE grant on `phases` and `registrations`).

```mermaid
sequenceDiagram
  autonumber
  participant W as Scoring pad (writer)
  participant A as NestJS API
  participant DB as Postgres
  participant RT as supabase-realtime
  participant S as Spectator / admin (reader)

  S->>RT: subscribe match:{id}:live
  Note over S,RT: wss://app.${DOMAIN}/realtime/v1/websocket<br/>Traefik rewrites → /socket/websocket
  W->>A: POST exchange
  A->>DB: INSERT inside a transaction
  DB-->>A: committed
  A-->>W: 201
  DB->>RT: row change (replication / NOTIFY)
  RT->>S: broadcast, filtered by RLS
```

There is **no publish call anywhere in the API** — step 6 happens because the row changed. That is the
property worth protecting: a code path cannot broadcast something it failed to persist, or persist
something it forgot to broadcast. It also means a write that rolls back is never seen by subscribers.

### 9.3 Backpressure

Per-channel rate limit on the Realtime side (Supabase config). Clients debounce UI updates to ≤30 fps.

---

## 10. Offline-First Scoring (PWA + IndexedDB)

### 10.1 Why this is non-negotiable

HEMA events happen in sports halls, basements, and convention centers with hostile wifi. If the scorekeeper's tablet drops connection mid-match and the app stops working, the entire event jams up. Offline-first is **the** quality bar for the scoring app.

### 10.2 Architecture

Implemented in [`apps/web-staff/src/offline/`](../apps/web-staff/src/offline/) — `db.ts` (the
Dexie store, six tables: `outbox` the queue, `synced` the rows the server took (a hit with what
the swap cue reads of it until its list brings it, `sent-rows.ts`, `sent-store.ts`),
`rejected` the refused rows the inbox
shows, `reads` the copies of setup data and of bouts, `undone` and `undoNotices` for the undo),
`outbox.ts`, `sync.ts` (`SyncEngine`), `press-queue.ts` and `press-send.ts` (the presses, and the
order of a bout's rows), `pad-clock.ts` and `pad-series.ts` (the clock and the rounds on the
tablet), `kept-bout.ts`, `kept-lineups.ts`, `lineup-queue.ts`, `lineup-send.ts` and
`lineup-turn.ts` (who is on the piste), `kept-orders.ts`, `orders-store.ts`, `orders-draft.ts`
and `orders-send.ts` (the declared Orders), `drill.ts`.

A row of the queue is one of eight kinds (`OutboxKind` in `db.ts`): a hit (`exchange`), a card
(`penalty`), a protest (`protest`), a clock press (`press`), a round press (`round`), a step of
a level bout (`level`), a change of fighter (`lineup`) and declared Orders (`orders`). Each kind
has its door on the server and its paragraph below. The diagram shows a hit. Three questions sort
the kinds, each an exhaustive switch with no `default`, so a new kind is a compile error at each:
`isTap` (a press, a round, a level), `isSheetEntry` (a hit, a card, a protest: it takes a number
of the bout's sequence, a fresh sequence can cure its 400, it is a line of the bout's list, and
the undo can take it back) and `holdsItsBout` (every kind but `lineup` and `orders`: a held row
holds its bout, below). A protest is an entry of the bout's sheet, as a card is, and a refused one
is held in the inbox (`POST /matches/:id/protests`, `queueProtest` in `protest-queue.ts`). A
change of fighter and declared Orders are neither a tap nor an entry of the sheet ("Who is on the
piste, on the tablet" and "Blind line-up", below).

The write is **durable-first**: the exchange lands in the IndexedDB outbox before any network call, so
closing the tab or losing wifi mid-bout cannot lose it. A card rides the same queue, a card of the
penalty list and a direct card alike (rulings 313, 314): the corrections drawer writes a direct card
to the outbox, closes, and the engine sends it (`giveDirectCard` in
[`lib/direct-card.ts`](../apps/web-staff/src/lib/direct-card.ts)). It is the one control of that
drawer that works with no connection; a refusal is said by the bar and the refused-hits inbox.

```mermaid
sequenceDiagram
  autonumber
  participant P as Scoring pad
  participant O as IndexedDB outbox
  participant E as SyncEngine
  participant A as NestJS API

  P->>O: enqueue(exchange) — durable write first
  P->>P: optimistic local apply (UI updates immediately — see pending-events.ts)
  E->>O: getAllPending() — insertion order
  loop each pending entry
    E->>A: POST /matches/{id}/exchanges { clientUuid, sequence, … }
    alt 2xx
      A-->>E: created, or the saved row for a repeated clientUuid
      E->>O: markSynced() → moves to `synced` table
    else 409 or 403 refused
      A-->>E: the Event is over, or this caller may not score this bout
      E->>O: quarantine() — held in `rejected` with its code, and the rows of its bout wait
    else 400 refused
      A-->>E: rejected (stale sequence, round awaiting advance, …)
      E->>O: one re-send under a fresh sequence, else quarantine() — held, never deleted
    else 401 nobody signed in, or 403 with a code about the person
      A-->>E: no session, or this person may not score at all
      E->>O: nothing — stays queued, and the drain ends here
    else 5xx / network
      A-->>E: failure
      E->>O: markFailed() — stays queued, retried later
    end
  end
```

The `clientUuid` is what makes the retry safe: the server keys idempotency on it, so a duplicate POST
after a flaky response is a no-op rather than a double-scored exchange.

**Sync status**, surfaced prominently on the pad (`SyncStatus` in `sync.ts`):

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> syncing: outbox has entries
  syncing --> idle: queue fully drained
  syncing --> offline: three NETWORK failures in a row
  syncing --> offline: the pass ended with entries left, and each met no network
  syncing --> error: three SERVER failures in a row
  syncing --> error: the pass ended with entries left, and the server answered one with a fault
  syncing --> maintenance: the server answers read-only mode
  maintenance --> syncing: retry
  syncing --> signed_out: the server answers 401
  syncing --> caller_refused: the server refuses the person
  idle --> caller_refused: a press sent at once is refused for the person
  caller_refused --> idle: the account is signed out with no hit waiting
  offline --> syncing: the network is back, the next try every 5 s, or the end of a drill
  error --> syncing: retry
  signed_out --> syncing: retry, or the bout screen or the piste list opens
  caller_refused --> syncing: retry, or the account is signed out
```

The split between `offline` and `error` is deliberate: a network failure means "keep waiting, this will
resolve", whereas a server failure means "something needs a human". Both leave the exchanges queued.
The rule is one for one entry as for ten (operator, 2026-10-12). A pass that left entries on the
tablet says `offline` when at least one met no network (the service worker's 503, a fetch that
threw) and none met a fault of the server (`emitWalked`). It says `error` when the server answered
one with a fault, or when the pass tried nothing because its rows wait behind a refused row of their
bout. Before, only three failures in a row said `offline`, so one or two entries behind a dead
uplink read as a red sync error with a Retry. A refused row in the inbox does not turn "no network"
into `error` (operator, 2026-10-13): the status stays `offline`, and the BAR is red over it, says
the refusal and "no connection", and offers Review with no Retry (`syncBarTone` and `syncBarLabel`
in `src/lib/sync-bar.ts`, which take the count of refused rows). With no refused row, `offline` is
grey. Read-only mode is the same (operator, 2026-10-13): the status stays `maintenance`, and the
bar is red over a refused row, says the refusal and "maintenance", and offers Review; it keeps the
Retry of read-only mode while a hit waits (`refusedWhileWaiting`). Nothing tells the engine that the network is back when
the browser never left "online" (a tablet that keeps its access point while the uplink drops gets
no `online` event). So while the status is `offline` and entries wait, the bout page sends again
every 5 seconds (`useSendWhileOffline`, `offline/use-sync-state.ts`), on a browser that says it is
online; a browser that says offline is left to its `online` event, and a drill to its end (§10.5).
The piste list does the same for the queue as the bout page (`usePisteQueue`, operator, 2026-10-12):
it draws the same bar and the same inbox, sends the queue when it opens and when the network is
back, tries again every 5 seconds, and reads its bouts again when a send has ended. Between two
bouts is where an official sees that entries still wait.

> One behaviour worth knowing at the pad: a **refused hit is held, never dropped and never read as
> saved**. A 400 is re-sent once under a fresh sequence; if that is answered 400 too, and for every 409 and
> 403, the entry leaves the outbox for the `rejected` store. The rows of other bouts keep going; the
> rows of its own bout wait behind it ("The order of a bout's rows", below).
> A second try answered 401, or 403 about the person, makes the hit wait as below, and a 409 is
> held with its own code (`answerBadRequest`). A second try that met no verdict (no network,
> read-only mode, a server fault, or a read of the next free sequence that was not answered) leaves
> the hit in the queue, filed as a first answer of that kind (ruling 344, `fileUnanswered`): nobody
> refused it a second time. Only a second 400 holds the hit, under the words and the code of the
> first one. So a database fault never reaches Review: it is a 500, and the row waits and is sent
> again by itself (ruling 1148). A refusal of the database is a 400 and does: the inbox says it by
> its code (`database_refused`, `sequence_taken`), as every code of `refusal-copy.ts`. A write to a locked bout by a caller who may not pass the lock is a 400 coded
> `match_locked`, the one refusal of every door that asks the lock
> (`apps/api/src/modules/matches/match-locked.ts`): a tap, the notice of a refused undo and the
> inbox say it in the reader's language.
> The bar stays red while one is held, and the refused-hits inbox offers Retry and Discard. A row
> with entries of its bout waiting behind it also offers "Discard all of this match": one question
> that says how many entries go, then every row of that bout leaves the tablet, the refused and
> the waiting, and none is sent (`discardBoutOf`, `offline/press-queue.ts`). A 409 on
> the two create routes is an Event that is over: the server answers a repeated `clientUuid` with the
> saved row and a 2xx BEFORE it asks whether the Event is over, so a 409 is never a hit it holds. A
> 403 the API words (it carries a `code`) is a caller who may not score that bout (a pad moved off
> its piste while offline, a pad of another Event): it is held, the drain goes on, and the inbox says it
> in the reader's language (`heldReason`). Retry sends it again once an organiser has put the pad
> back. A 403 with no code is the edge's (a blocked network) and is about no hit: it stays queued as
> a failed attempt. The bar's Retry puts every held hit back in the order the hits were scored
> (`createdAt`), not the order they were held: a hit refused again after a Retry of it alone is held
> last. A hit or a
> card is queued with its bout in words (`OutboxEntry.bout`: the label and the two Fighters' names,
> and for a card `cardedColor` and `cardName`, the short name of the penalty-list entry the referee
> tapped), so a held row names its bout, who scored, and which card against whom
> (`src/lib/held-hit.ts`). Those names stay on the tablet: the drain posts named fields only and the
> heartbeat sends counts.
>
> A **401 is not a refusal of the hit** (status `signed-out`): nobody is signed in. A PIN session ends with its Event's last day, and no PIN signs in on an Event that is over.
> A new PIN ends it too (ruling 1051): a PIN reset writes `event_staff_accounts.pin_changed_at`
> (0329). A sign-in reads that value in the same row read as the PIN hash it checks, and the token
> carries it (`pca`). The per-request staff check (`requireStaffFromRequest`, the read that checks
> the account's status) answers 401 to a token whose value is not the stored one, or that has
> none. It compares values, never times: a sign-in checked against the old PIN in the same second
> as the reset carries the old value. One owner decides whether a staff session is valid now
> (`staffSessionVerdict`, `common/auth/identity.ts`): the staff routes and the insider reads (an
> active staff session sees its draft or test Event, `isInsider`) both ask it, each on the one row
> it reads, so a pad whose PIN was reset loses those reads at once too. A disabled account keeps its own 403
> (`staff_account_disabled`), which leaves the pad on the bout screen with its bar. The bout read is
> public, and to a stranger it hides a draft or test Event's bout with a 404, as for a bout that does
> not exist. So a 404 is "gone" (the pad forgets its copy of the bout and the blind Order draft) only
> after the session is confirmed: the pad asks `GET /staff-auth/me` first
> (`src/lib/staff-session-live.ts`), and only its 200 with a staff session lets the copy go. A 401 or
> 403 there, or a 401 to a hit, a press or the heartbeat, notes the caller refused
> (`src/offline/caller-refusal.ts`), and no 404 reads as gone until the server takes a send. No
> network or a server fault there is a failed read, which forgets nothing (ruling 1051). The
> drain ends at the first 401 and every hit waits, in order. The pad sends nothing and says so: the
> bout screen's bar names the ended session (`src/lib/sync-bar.ts`), and the sign-in screen, where
> such a tablet lands and which has no bar, counts the hits the tablet holds
> (`app/login/UnsentHitsNotice.tsx`). The bout screen and the piste list drain when they open, so a tablet opened again
> while online does not show a green bar over waiting hits. An account's login is renewed once before a
> 401 stands: the drain posts through `fetchRenewingLogin`, so an organiser who scores for more than
> an hour is not told to sign in again; a PIN session cannot be renewed. An action in the refused-hits
> inbox that sends nothing (a Discard, a Retry that finds nothing) says again what the engine last
> said while a hit still waits (`emitResting`): it does not turn the bar green over a waiting queue.
>
> A **403 about the person is not a refusal of the hit** either (`caller_refused` above is three
> statuses, `CallerRefusal` in `src/offline/caller-refusal.ts`). "Who may score" gives three of its
> refusals their own `code` (`staff/scoring-refusals.ts` in the API): `staff_account_disabled`,
> `staff_role_not_allowed` and `account_cannot_score`. Each meets every hit the tablet holds, so the
> drain ends at the first one, every hit waits in order, and the bar names the cause; a write outside
> the queue (a Reopen of the clock, a reset) says the same cause (`refusal-copy.ts`). A 403 with any other code
> is about the bout (another piste, another Event, no piste) and is held as above. The server asks an
> account before a PIN, and an account's login is one login for every MyClash site of a browser: a
> tablet where somebody's own account is signed in has every write refused when that account has no
> scoring role, though its PIN could score. The server still refuses; the bar says so and offers
> "Sign that account out" (`src/lib/account-sign-out.ts`), the bout screen's only sign-out. The
> button asks first, and its question says that the account is signed out of every MyClash site of
> the tablet (ruling 312). The PIN
> session stays, and the next drain is answered for it. A send in flight at the tap left as the
> account: the button waits for its answer, then sends the queue again (`drainAsNewCaller`), and is
> greyed until then. A press sent at once (a Reopen or a Reset of the clock, a correction, a forfeit) and refused for the
> person turns the bar to the same status with no hit queued (ruling 311): `refusalMessage`, where
> every refused press is worded, tells the engine (`tellCallerRefusal`), and the bar's sentence
> drops "entries not sent" while none waits. That status stands in place of `idle` (`pressRefused`)
> until the server takes a hit or the account is signed out: a Retry, the inbox or the `online`
> event send nothing and prove nothing about the person, and Retry is not offered while no hit
> waits. A press answered 401 (nobody is signed in) sends the pad to its sign-in screen (ruling
> 342): `refusalMessage` tells the bout screen (`tellSessionEnded`,
> `useSignInWhenSessionEnded`), which leaves for the sign-in screen of its own mount
> (`signInPath`); the hits stay in the queue and that screen counts them. One 401 is not that: an
> organiser's door (Unlock on a bout with auto-lock on, a result override) asked by a tablet whose
> PIN session is alive. The API marks it with the code `organizer_session_required`
> (`organizerSessionRequired`, asked of the session the guard verified), and the pad says "only an
> organiser". It stays a 401, so an account whose login ran out is still renewed. Those doors read
> the account through `SupabaseService.getAuthUser`, so an auth server that does not answer does
> not make a signed-in organiser read as nobody.
>
> **The undo (rulings 317, 318, 320, 350).** "Undo last entry" takes back the newest hit or card
> of the bout: the last line of its list, by the time it was scored, then its sequence
> (`offline/newest-entry.ts`). `lib/clear-last.ts` `undoLastEntry` owns the order and the
> faults. The server is asked first (`lib/server-entries.ts` `readServerEntries`): a read for
> who may score the bout, alone, then its hits and cards, the whole read held to 4 seconds. The
> two lists are public reads that answer an empty list to a caller they do not know, so no list
> is trusted before the first read passed. The newest entry is the last line of the server's
> live entries and the tablet's waiting ones together (`newestToUndo`); a waiting entry the
> server holds is one entry, the server's, since the answer to a send can be lost. A server
> entry is voided by its own route, and its copy leaves the tablet. A tablet entry is taken off
> the tablet (`takeOffTablet`, one write transaction over the queue, the sent, the held and the
> `undone` tables) and written down in `undone`; the server is then asked for it by its
> `client_uuid` and voids it if it holds it (`lib/settle-undone.ts` `settleUndone`, one run at
> a time). With no answer of the server the undo works on the tablet alone, which is what works
> offline, and the entry stays written down: while a bout screen is open the pad settles what
> is written down when the network is back, at each end of a send and every 15 seconds
> (`lib/watch-undone.ts`), one run at a time. An entry written down is no candidate of a later
> undo, even while the server still holds it: the settle voids that one, the screen's lists
> leave it out (`hooks/useTakenBack.ts`), and the tap takes back the entry before it. The
> undo reads what is written down before it reads the server, so an entry the settle forgets
> during that read is still left out. A request the API judged and refused (a coded
> 400, 404 or 409: the bout is locked or gone, its Event is over) forgets the entry, and the
> screen reads the bout again: the hit is on the list, and the screen of that bout says the
> refusal, with the reason when the pad has its own words for the code (`knownRefusal`), until
> the referee closes it (ruling 354,
> `components/RememberedUndos.tsx`, `lib/refused-undo.ts`). No answer, a 401 and a 403 keep
> it: those are about who is signed in. An entry nobody could ask about for a day is let go
> (ruling 365). An undo the tablet REMEMBERED is not sent to a bout the server holds completed
> (ruling 366): a void there is a correction, which can decide the bout again or put it back
> in play, and the tablet makes none by itself. The settle reads the bout's status once per
> run for that (a status it cannot read keeps the undo for the next run), and only an entry
> the referee is undoing at that moment is sent to a finished bout. The undo marks that entry
> before it is written down (`attendUndo`), because the watcher's run can reach it before the
> undo's own. An undo let go after a day was never asked of the server: its sentence says the
> entry MAY be on the list again. Each undo that was not carried out (refused, let go, of an ended bout) is
> written down with its bout in the table `undoNotices` (store version 6,
> `offline/undo-notices.ts`), in the transaction that forgets it. The screen of THAT bout reads
> its rows when it opens and after every run, says one sentence per cause with its count
> (`undoNoticeLines`), and removes the rows it showed when the referee closes the notice
> (ruling 364). The entry being tapped writes no row: its answer is at the button. The screen
> hears of every run from the settle itself (`onSettleRan`), a tap's own run too. A notice is
> said for a day: one nobody read by then is said no more, and each run of the settle removes
> those (`dropUnreadNotices`, ruling 370). The one row a send has out is never deleted: the send claims a row just before its POST
> (`claimForSend`), `takeOffTablet` checks that claim, and both are write transactions on the
> outbox, so the undo sees the claim or the send sees the delete and skips the row. For the row
> that is out the undo waits for that one answer (`SyncEngine.takeBack`,
> `offline/take-back.ts`): landed, it is voided on the server by its id. A black card's void
> takes its forfeit back (ruling 319, §6).
>
> **A press and the send (ruling 316).** No press waits for the send. A hit or a card is written
> on the tablet, the press asks for a send that runs behind (`SyncEngine.sendBehind`), and its
> buttons come back at once: the hit shows as provisional, whatever the queue or the wifi is
> doing. A send walks the list it read at its start, so a send asked for while one runs means one
> more pass of the queue (`drain`, `askedAgain`); a caller that does wait (`drain`: Retry in the
> inbox, the sign-out) is answered after that pass. A pass that stopped (the caller, three
> failures in a row) is not followed by another: the new hit waits behind the first, in order.
> The engine tells the end of each pass that had something to send, a pass that stopped or threw
> included (`onSendEnded`); the bout screen then reads the bout and its lists again
> (`useSendEnded`, in the page and in `MatchView`), which is also what follows the send the
> `online` event starts. A press itself reads nothing from the server: the engine says the new
> count at once, which shows the hit as provisional, so a scored hit costs ONE read per
> endpoint, at the end of its pass. A press that joins a send as it stops is said under the
> send's last word, never as `syncing`. A hit the server took leaves the queue at once, so while
> a long queue goes out the board reads low by the hits already taken, until the bout and its
> lists are read again at the end of the pass. The board, its total, the round's Exchanges,
> doubles and venues won, the venues counter, the doubles chip, the gold, and every round and End
> decision behave as before (ruling 1294): they may read one hit low for a moment, never high,
> and they lag together, so no decision mixes an exact count with a lagging board
> (`hooks/sent-hits-swap-only.test.ts`). Only the swap cue's counter of Exchanges does not dip (rulings 1292, 1294): in the same
> transaction `markSynced` keeps the round the server put the hit in (from its answer), with the
> page's clock (`offline/sent-rows.ts`). `swapExchanges` counts it in that round, beside the
> round's rows on the list and in the queue (never on top of a round view, which can be the
> screen's memory drawn while the hit was queued: `lib/swap-exchanges.test.ts`), until a read of the list of
> hits that left after that moment has landed: that list
> holds it (the `client_uuid` dedupe), or it was voided or taken back since. Then it counts no
> more, and its body is dropped. Survivor's cue does not dip either (ruling 1295): the kept body
> also holds who took the hit's points on each side, the Slot number and the points, from the
> server's saved row (`KeptHit.took`), and `survivorCueTally` counts it from rows by the same
> rules. Survivor's tally, the gold and the End read no kept hit. An answer that does not say who
> took the points keeps the round only: the cue reads that hit low, never high. A hit the server
> answers as voided is not kept; a card and a
> protest are not kept. A hit of another page counts nowhere: a reload reads everything again.
> With no network nothing is sent, so nothing is kept: offline is unchanged. A board with no dip
> (the server naming the hits its score holds) is a later slice. Two
> passes that end close together each read the bout: an answer that lands after a later read's
> answer is dropped, and no answer is dropped before that. Each press carries the bout screen's
> sequence counter, which moves on only once the screen has drawn again; the store gives a press
> the next number when that counter is behind what the tablet holds (`enqueue`, one
> transaction), so two presses never share a sequence.
>
> **The clock on the tablet (quick-win rulings 2 and 11 to 14, and the operator's ruling of
> 2026-10-10).** A Start, a Halt, a Resume and an End act on the bout screen at once and are sent
> behind, with a network or with none: one path. The press is a third kind of row of the queue
> (`OutboxKind` `press`, `offline/press-queue.ts`), with an id, the tablet's time of the tap and
> no sequence. It goes to `POST /matches/:id/clock` with that id and two times, of which the
> server reads only the difference (`offline/press-age.ts`, `ClockService.latePress`). The clock
> on screen is the server's last answer plus the presses the tablet still holds, folded by
> `clockAfterPress` of `@myclash/rules`, the function the server replays the bout's clock rows
> with (`offline/pad-clock.ts`, `hooks/usePadClock.ts`); the scoring buttons follow that clock
> (`boutStatusOnPad`), so a bout the tablet started is in play before the server knows. "End
> match" is judged on the tablet first by the server's own two refusals of a level bout
> (`endRefusedOnPad`), and the result screen then shows the tablet's own score and leader, marked
> "not confirmed", until the server has answered the End. Reopen, Reset and the time adjustment
> still wait for the server. A Start also names the copy of the rules the screen showed
> (`startedUnder`, the `rules.id` of the bout read) and, when the tablet holds the evidence,
> `pressedWithoutNetwork`: the server keeps that copy for a Start pressed with no network (§7bis.3),
> and both keys are allowed on every press, so neither can turn a press into a held 400. The
> evidence is the tablet's, per Start (`startNetwork` on the queued row, `offline/press-queue.ts`):
> `none` when the page says it is offline at the tap or the drill runs, or when the first send
> after the tap that learns anything meets no network and no answer (its own send, or a whole pass,
> as in a hall with wifi and no internet); `seen` at the first real answer of a pass to any row (an
> edge 503 too), written before that answer is filed. The flag is sent only beside the copy. While a
> Start of the bout that may keep its copy waits (queued or held, naming a copy, not judged `seen`:
> `unsentStarts`), a read that still says `scheduled` does not replace the rules the screen and the
> kept copy hold when they ARE that copy, nor their edition (`withHeldRules`, the queue asked
> before the read): the answer after the Start decides, and another copy than the screen showed
> says "the organiser changed the rules of this match" (`nextShown`). A queued hit, card or
> protest carries the bout clock's time as it is sent, never below 0:00 (`clockOnWire`,
> `offline/clock-on-wire.ts`; ruling 1293). A Pause inside the Start's round trip can read a few
> ms below 0, and the server refuses a time below 0. There is no upper bound: overtime is kept.
>
> **A level bout on the tablet (quick-win ruling 13, and the operator's ruling of 2026-10-12).**
> A bout, or a round of a best-of bout, that is level when its time ends follows its phase's
> chain: extra time, then sudden death. The step is a fifth kind of row of the queue (`level`,
> `queueLevelPress`), kept and sent as a clock press is, to
> `POST /matches/:id/level-resolution/advance` with an id, the round, the steps the round had
> taken before it, and two times. The step acts on the screen at once (`hooks/useLevelStep.ts`):
> the clock's fold counts it, pauses a clock that runs, and puts the extra time on the clock
> (`clockAfterLevel`, `offline/pad-clock.ts`; the correction is `extraTimeAdjustmentMs`, §7.3), so the button, the skull of sudden death and the
> End's own two refusals follow the tablet's clock with no word from the server. On the server
> the step is ONE row of the bout's timeline (`level_resolution`, `matches/level-step.ts`): the
> position in the chain is the count of those rows, and a step of extra time carries the
> correction of the clock on that same row (`adjustment_ms`; `clockStep` of `@myclash/rules`
> folds it as it folds a time adjustment). A clock that runs is halted first, at the time of the
> step: the official taps Resume when the fighters are ready. A step sent late is taken once, at
> the time of the tap, and judged on the time the clock had run THEN; one another tablet took
> already is answered as done; one the server refuses (a board that is not level there, another
> count of the steps) is held in the inbox with the bout behind it, and the clock goes back to
> the server's. Sudden death is no state of the server's engine: the bout ends when the official
> presses "End match" on a board with a leader, as with a network. The undo stops at a step the
> tablet still holds, as at a round press: the entries before it made the board level.
>
> **A press made before the bout was put back in play (operator, 2026-10-11 and 2026-10-12).**
> While a tablet holds its presses, somebody with a network can end the bout and put it back in
> play: the clock's Reopen, a Start, Halt or Resume on a completed bout, or a correction that
> hands a finished bout or a closed round back to the referee. Each of these writes
> `matches.back_in_play_at` (migration 0222) in the same update as the bout's row
> (`backInPlayColumns`, `matches/reopen-match-columns.ts`), with the server's time of it. A clock
> press or a round press that is new to the server, and whose own server time is not after that
> mark, is refused with the code `pressed_before_reopen`
> (`matches/press-before-reopen.ts`, asked by `placeLatePress`, `placeLateRoundEnd` and
> `advanceLate` beside the reset rule). The tablet holds it with Discard alone
> (`offline/can-send-again.ts`). A hit or a card is not asked: the bout keeps its fight. Two
> writes leave no mark: a forfeit taken back, which puts the bout back as it was BEFORE the
> forfeit, and a Reopen on a bout that is not completed, which moves the clock alone
> (the Reopen "Start round N+1" makes itself, and the one pressed on a clock a forfeit ended,
> once the forfeit is taken back). A reset writes the mark empty, and so does the archive's copy.
>
> **The rounds on the tablet (operator, 2026-10-10 and 2026-10-11).** A best-of bout runs with
> no network. "Start round N" and "End round" are a fourth kind of row of the queue (`round`,
> `queueRoundPress`), kept and sent as a clock press is, to `POST /matches/:id/rounds/advance`
> and `/rounds/end` with an id, the round and two times. The screen reads its rounds from ONE
> pure function, `padSeries` (`offline/pad-series.ts`): the server's row, the server's hits, and
> the rows the tablet holds, each with the round it was tapped in (`OutboxEntry.round`, never
> sent: the server counts a hit in the round open when it arrives). The tablet closes a round by
> itself at the cap or at the doubles limit, on the score it shows, with the two functions the
> server closes a round and a series with (`roundOutcome`, `seriesResult`, §7.3). It is a
> prediction: the server's score comes from the ruleset's own scorer, and the server decides. A
> round the tablet closed, and a series it decided, are marked "not confirmed". The tablet goes
> ahead of the server only while it holds something to send and no row of the bout is refused:
> a refused "Start round" is held in the inbox with the bout behind it, and the screen goes
> back to the server's round. The race is a send in progress: a row the server took leaves the
> queue at once and the bout is read only when the send has ended, so a view computed in
> between is behind. The screen keeps what it showed (`offline/pad-series-memory.ts`: a round
> stays closed, on the score it was closed on). The memory goes when the server's row has caught
> up, when a row of the bout is held, when the official takes an entry back, and at the first
> read of the bout that lands after the queue is empty: the screen asks for that read, and the
> server's answer stands, also when it counts another way and refused nothing. The clock's fold
> knows the two round rows (`clockAfterRound`: a new round starts at zero, halted), and a
> decided series has an ended clock on screen, so no press follows it. The undo stops at a
> queued round press ("Start round", "End round"): the entries before it are closed with their
> round. A round the cap closed has no such press yet, so the round-break screen offers the
> bout's undo (`useUndoLast`, one undo per break): the hit is taken back and the round is in
> play again. A round "End round" closed is never put back in play by the server: after the
> undo its screen stays up, and says which entry was cancelled and that the round stays closed
> (`lib/undone-line.ts`; `PadRound.onTime` is the server's own reason for the closure). A level
> round at its time is not ended on the tablet: "End round" is refused there by the server's own
> two refusals of a level bout, in the pad's words (`endRefusedOnPad`),
> nothing is queued, and the round plays its chain ("A level bout on the tablet", above). A bout
> that counts down (`reverse_zero_loses`) runs the same
> way. The pad adds what it holds to a round's score in one place (`scoreOnPad`,
> `offline/pad-series.ts`): in earned points, turned into the score by `applyScoringDirection`
> (§7.3), so a hit takes its points off the opponent and a side stops at zero before its cards,
> as on the server. The server counts the score of a bout when it STARTS (`start-count.ts`, behind
> both doors of a clock Start) and of a round when it opens, so every screen reads cap to cap from
> the Start of a bout that counts down. A row can still be 0-0 for a moment (made at 0-0, read
> between the clock's write and the count), and the pad's copy of it can be older than its list of
> hits (two reads). So the pad reads 0-0 on a round in play as "not scored yet", cap to cap, unless
> the server's list of that round EXPLAINS a 0-0 (`serverScore`, `offline/pad-server-score.ts`):
> both fighters earned the cap or more (a true tie under zero in a phase that cannot end level), or
> its doubles reach the limit of a format that wipes the board (a wiped bout somebody put back in
> play). One hit on the list is not enough: read as a real 0-0, a row from before the Start would
> close the round on the tablet at its next unsent hit. With both fighters out of points the pad says how far
> under zero each side went (`belowZero`, §7.3) and closes the round, or lets the official end the
> bout, for the fighter less far below; the End carries that winner with its score (`pressedOn`).
>
> **A bout of one round at its doubles limit (operator, 2026-10-11).** The server ends that bout
> on the double that reaches the limit; the tablet ends no bout of one round by itself, so with
> no network the official presses "End match", as at the cap. That press is judged by the
> server's own function (`limitEnd` in `components/end-guard.ts` asks `roundOutcome`, §7.3): at
> the limit it is never early and never refused, and it carries the format's outcome with its
> board (`PressedOn.endReason`: 0 - 0 and nobody where the format wipes the board, the board and
> its leader where the result stands). The result screen says "Double loss" for the reason
> `max_doubles`, from the tablet's own End while it is not confirmed and from the server's row
> after, and names nobody then, whatever the board reads. Known limit: a card on a wiped board
> shows on the server's row (0 and -1) and not on the tablet's own result (0 - 0). The review's
> chart keeps the server's reason, because it draws the server's rows.
>
> **The order of a bout's rows** (`BoutOrder`, `offline/press-send.ts`). The server judges each
> row against the bout as it is when the row arrives: a hit is refused on a bout nobody started,
> and an End names the winner from the hits the server holds. So while a row of a bout is held
> in the inbox (a press, a hit or a card), every row of that bout waits behind it, and other
> bouts go on; a Retry puts the held row back at its own place, and a Discard frees the rows and
> sends them. The Discard of the whole bout frees nothing: it deletes them with the held row,
> in one write that first reads the held row again (a row of a bout is never out while that
> bout holds a refused one, so a held row still there proves none is on its way). It was ruled for a press first, and for a hit and a card on 2026-10-10: sent on,
> the rows behind a refused hit ended the bout on the server without it. A press that could
> not be sent stops its bout's rows for that pass, and a press never passes a hit of its bout
> that could not be sent; a hit behind a hit that could not be sent still goes. A refused row is
> said at the bout's clock with its reason (`heldRowNotice`), and the bar says "a clock press
> was refused" before anything else it holds, or that the rest of the match waits behind a hit. A press answered 401
> leaves the bout for the sign-in screen, as it did before it was queued (ruling 342). A press
> the server answers `clock_row_collided` wrote nothing and goes with the next send.
>
> **Who is on the piste, on the tablet (slice 2b; rulings 1185-1188, 1190-1192, 1202-1204, 1226, 1279,
> 1282).** A team bout records which member fights for each team (§5.2, "Who is on the piste").
> The pad asks it and writes it with no network. Nothing of it reaches the score.
>
> - **The members.** The bout read carries both teams' named members (`redTeam` and `blueTeam` on
>   `MatchInfo`, `lib/bout-read.ts`). A side the server could not read (`'unknown'`) keeps the
>   members the tablet holds for the same bout and team (`withHeldMembers`, run before the early
>   return of `withHeldRules`, so the screen and the kept copy both keep them). A side still
>   `'unknown'` counts as a side with no named member known: no question and no picker for it.
> - **"Who starts?"** (`components/WhoStartsDialog.tsx`, `hooks/useFighterPicker.ts`; the pure
>   rules in `lib/fighter-picker.ts`). At the Start, each side with a named member and no line-up
>   (kept or queued) is asked, seat 1 pre-chosen. At each "Start round N" every named side is
>   asked again, pre-filled with who is on (ruling 1186); a side with no line-up there opens empty
>   (ruling 1202). Confirm queues the picks, then the press, so the queue holds the line-up before
>   the Start. Cancel writes nothing. A team bout already running with no line-up asks nothing in
>   the middle of a round (ruling 1188): its line says "—", and its hits record no Fighter until
>   the first change.
> - **"Change fighter"** (`components/ChangeFighterButton.tsx`) sits on the side's on-piste line.
>   It is live while the bout is in play, its clock is halted and the bout is not locked
>   (`changeFighterLive`). It proposes the next number after who is on, back to 1 after the team's
>   size. The proposed entry is the Fighter who last held that number in this Match, while still a
>   live member; else that number's Slot holder or its empty seat (`proposedNext`,
>   `@myclash/types/lineups`). With a declared Order it follows the Order ("Blind line-up",
>   below). The list offers live members only. Picking who is on writes nothing.
> - **The queue row.** Each pick is a row of kind `lineup` (`queueLineup`,
>   `offline/lineup-queue.ts`): sequence 0, the bout in words (`bout`), and the team, turn, number
>   and row. `postLineup` (`offline/lineup-send.ts`) sends it to `POST /matches/:id/lineups`; the
>   names stay on the tablet. It stands apart in the send (`BoutOrder`): no hit, press or held row
>   of its bout holds it back, and it holds back none. Only a later change of its own bout, team
>   and turn waits behind it (`'behind-own-turn'`: nothing tried, nothing counted) until the
>   earlier row is answered 2xx or leaves the queue, because the server takes no correction before
>   the tap it corrects is answered (0296). A change that met a server fault neither adds to nor
>   resets the count of failures in a row (`movesFailureCount`); one that met no network counts, as
>   every row does. The answers: a 400 is held at once (it is no sheet entry, so no fresh sequence
>   is tried); a 404 coded `match_not_found` is held (any other 404 is no verdict, as for every
>   row); a 2xx files the answer in the kept list and deletes the row in one transaction
>   (`keepSentLineup`), never in `synced`, and clears a refusal of the caller; a store that cannot
>   file the answer marks the row failed, in our own words; a row with no change in it is held at
>   once and never sent (`lineup_row_damaged`, Discard alone, its own words, and no count of
>   failures moved: no request was made). A held change holds only itself
>   (ruling 1192): the bout's clock notice, its round view, the inbox's count of rows that wait,
>   and "Discard all of this match" with its count all leave it out. When only such rows are held,
>   the bar says "A CHANGE OF FIGHTER OR THE ORDERS WERE NOT RECORDED. OPEN REVIEW"
>   (`pad.lice.entryRefused`, true of held declared orders too), never "the rest of the match
>   waits" (`SyncState.heldBoutCount`). The inbox names the change ("Lyon: Chloé as number 2")
>   and words every code in the pad's words (`lib/lineup-refusals.ts`), never
>   the server's English. `lineup_not_a_side` keeps Retry beside Discard: the team can be put back.
>   The undo never takes a change back, and the bout's list does not draw it.
> - **The kept list** (`offline/kept-lineups.ts`, key `lineups/<matchId>`). Every list read and
>   every 2xx merges into it by row id, and no row is ever dropped. Per id the later `recordedAt`
>   wins, compared as times; on a tie the kept copy stays; `voided` is sticky. Story: a read asked
>   before Chloé's change was sent lands after its answer. "The last answer wins" would put Ben
>   back and stamp the next hit with him, and a hit's Fighter has no edit (ruling 1178). The kept
>   row of this tablet's own tap carries three local fields, never posted: `tappedAt` (the queued
>   row's `createdAt`), `clientUuid` and `outboxId`. They stay while the winning copy names the
>   same pick (number and row). An answer that names another pick (another tablet's later tap, or a
>   member deleted since) drops them, and the next change is a new turn. The pad's own Reset,
>   answered 2xx, voids every kept row before the screen reads again (`voidKeptLineups`, ruling
>   1203), so a read that fails after it still asks "Who starts?".
> - **Who is on** is `onPisteOf` over one union: the kept rows not voided and the bout's queued
>   changes, one row per team and turn. In a turn a queued row beats a kept row, and a later queued
>   row (by outbox id) beats an earlier one; but a kept row tapped here later in the queue (its
>   `outboxId` above the queued row's id) wins, so a held row put back by a Retry (at its old id)
>   does not name its old pick over the one tapped after it. Queue order, not the tablet's clock,
>   which a network correction can move backwards. The screen reads the union in one read transaction over `reads` and
>   `outbox` (`readLineupUnion`): a 2xx lands wholly before or wholly after it. `useLineups` (one
>   reader, `useMatchScoringData`) asks the server on a team bout only (six requests per hit there,
>   five on a Fighter's bout), awaits the merge, and shows the merged union after every read, a 503
>   included. It reads the tablet again when the count of the queue moves.
> - **The stamp at the tap.** `enqueue` reads the union in its own transaction (`stampsFor`,
>   `offline/queued-context.ts`) and writes `redStamp` and `blueStamp` on a hit, `stamp` on a card
>   or a protest of a team side: `{ teamSlotId, position }`, no name. A hit right behind a queued
>   change the screen has not drawn yet takes the new Fighter. No line-up gives no stamp and no
>   key: the API's bodies are strict, so the stamp keys are the one exception to "every optional
>   field is sent as an explicit null".
> - **Rewrite or new turn** (rulings 1187, 1190, 1226; `offline/lineup-turn.ts`). Ben is picked by
>   mistake, then Chloé, before the clock runs and before any entry: that is one change. Chloé's
>   row takes Ben's turn and names his tap (`rewrites`), so the server lets it win whatever the
>   request delays. A pick rewrites only when all three hold (`rewritesChange`): the side's current
>   change was tapped on this tablet (queued, or kept with its local fields); no Start or Resume was
>   tapped here after it; and no sheet entry of the bout has a time at or after its tap. "The clock
>   ran" is the run mark `runs/<matchId>` in `reads`: `queuePress` writes the outbox id of each
>   Start or Resume in the press row's own transaction, and the change's outbox id is compared with
>   it. Order, not time: the tablet's time of day jumps when the network corrects it, and an outbox
>   id never goes back. A Start or a Resume the server refused still counts as a run. Another
>   tablet's Resume is not seen (ruling 1279: one tablet per piste). The sheet entries are the kept
>   hits, cards and protests not voided, the queued and held ones (by their tap), and the sent ones
>   no read has brought yet (`synced`, by their tap, which `markSynced` keeps: a hit tapped before
>   a mistaken pick and sent after it is no entry since it; a row of an older pad has only the
>   time of its send, which can only make a new turn).
>   `queueLineup` decides it in ONE `rw` transaction over `outbox`, `reads`, `rejected` and
>   `synced` (`turnFor`), never from the screen's copy: a change sent a second ago still counts as
>   tapped here, through its kept fields.
> - **A Reserve's number** is decided in that same transaction (`reserveNumberOf`,
>   `lib/reserve-number.ts`), from the rows the pick stands on: the union without the change it
>   rewrites. A seat holder or an empty seat takes its own number. A Reserve keeps the first number
>   she took in this Match, in rows not voided (ruling 1282: Chloé replaced Anna as 1; later she
>   replaces Ben, and goes on as 1 again). Else she takes the number of who leaves: on a rewrite,
>   the Fighter on before the corrected change (Anna, not Ben; ruling 1187); on a new change, who
>   is on now (at "Who starts?", the pre-chosen number, ruling 1191); 1 with nobody on (ruling
>   1204). The pick carries who was chosen, never a Reserve's number. The dialog shows a preview of
>   the same rule (`readStandingRows`): a hit sent while the dialog is open makes Confirm write a
>   new turn, and the number written can then differ from the one shown.
> - **On screen.** One label owner, `onPisteLabel` (`@myclash/ui/on-piste`, keys
>   `scoring.onPiste.*`): the name, "Fighter 3" for an empty seat, "Seat 3 (removed)" for a member
>   deleted since (ruling 1181), "—" before the first line-up; never an id. The pad draws "On
>   piste: Anna" under each team (`components/OnPisteLine.tsx`), with "Change fighter" on that line.
>   The gear panel keeps every named member and rings the chip of the member on the piste, with
>   words for a screen reader (`GearSideChips.tsx`, ruling 1185); an empty seat marks nobody. Every
>   other word of the pad is under `pad.*`, so the public site, which loads `scoring` whole, carries
>   only the three `scoring.onPiste` keys. The TV and the public page: §9.2.
>
> **The swap cue on the tablet (slice 3a; rulings 1227-1230, 1233, 1235, 1258, 1283, 1284,
> 1287).** A team Tournament's swap rule (§7.4, "The swap rule") tells the official when the teams
> change their Fighter. The cue is a beep and a lit button. The tablet decides it with no network.
> It adds no queue kind and no server state, and it reaches no score.
>
> - **One owner.** `swapDue(format, corner, counters, answers)` (`@myclash/types/team-swap`) says
>   whether a swap is due for one side: the highest swap this side has passed and not answered.
>   It takes the bout's format, never a rule, and reads the rule through `ruleInForce`, so a rule
>   the refusal names gives no cue. The light, the beep, the question at Resume and "Change
>   fighter" all ask it, through `lib/swap-cue.ts`. Swap k falls at `k × every`. Together: both
>   sides at every k. One team at a time: red at odd k, blue at even k. Two thresholds passed with
>   no halt make one swap per side (ruling 1230). A Fighter's bout gets no cue, and neither does a
>   side with one Slot and no Reserve. A side whose roster was not read gets the cue (`canSwap`).
> - **The counters** (`swapCountsOf`: one set for both sides, and survivor's per side, below). Exchanges: the Exchanges of the
>   open round, on the server's list, in the tablet's queue and taken by the server but not listed
>   yet, "no exchange" included, cards not (rulings 1228, 1258, 1294). `swapExchanges` counts them
>   from the rows, each once by `client_uuid`, in the round `padSeries` counts them in, by its own exported rules (`listedRound`, `queuedRound`, `serverStands`). Points: the board as the pad shows it, cards
>   included (ruling 1284): the higher score, or in a bout that counts down the higher of
>   `pointCap − score`. Seconds: the active time of the period. A time threshold counts only
>   strictly under the period's limit.
> - **The periods** (`swapPeriod`). A round is a period for every count, so each round counts from
>   zero again, red first (ruling 1233). For a time rule each step of extra time is a period too:
>   it runs from where the step put the clock (`max(0, limit − seconds)`) to the limit. The step
>   applied comes from the clock's level steps (`pendingLevelStep(…, levelSteps − 1)`), never from
>   the board, which is no longer level after the first hit of extra time. With no time limit a
>   step opens no period. In sudden death a time rule says nothing; an exchange or point rule keeps
>   counting (ruling 1229). The period key is `r<round>` for an exchange or point rule and
>   `r<round>:s<step>` for a time rule.
> - **The answers** (`offline/swap-answers.ts`; ruling 1235). Per bout, the tablet keeps the
>   highest k answered per team and period, in the `reads` row `swap-answers/<matchId>`, keyed
>   `<teamId>:<period key>`. A swap is due while its k is above the answer. Every write is a
>   max-merge in one `rw` transaction (`answerSwap`), so two writers in any order give the same
>   answers. "Swap" in the window, "Swap done", "Not now", and a "Change fighter" confirmed while
>   a swap is due all answer it. A change and its answer are written in one transaction
>   (`queueLineup`'s `answer`), also when the pick writes no row. So a void then a new Exchange
>   does not cue twice, and a clock taken back never brings an answered swap back. Another tablet
>   does not know the answers: it shows the cue once, and one tap clears it.
> - **The Start forgets them.** `queuePress` deletes `swap-answers/<matchId>` in the press row's
>   own transaction when it queues a Start. A Reset, a bracket re-fill and a fresh bout all pass
>   through a new Start. "Start round N" forgets nothing: its round is its own period.
>   `forgetBout` deletes the row too.
> - **One reader.** `useSwapAnswers(matchId, pressTick, enabled)` is the screen's one reader of the
>   answers, on a team bout only. It reads them again on the pad clock's press tick (so after a
>   Start) and after every other writer (`reread`: the picker's Confirm and "Not now", "Swap
>   done"). Until its first read lands, nothing is lit. A store it cannot read gives no answers, and
>   says so in the console: an answered swap may light again (harmless), never a due one go dark. The question at Resume and "Change fighter" read
>   the answers from the tablet at the tap: the screen's copy can lag one render, but a swap is
>   never asked twice.
> - **The beep** (`swapCue`, `lib/pad-cue.ts`; ruling 1287): a vibration of its own
>   (`SWAP_PATTERN`) where the device can, and a tone of its own (`SWAP_TONE`, higher and shorter
>   than time-up), because an iPad cannot vibrate. It fires in the one component that ticks
>   (`useSwapBeep` in `ScoringCenterControls.tsx`), by the pure `nextBeep`. Each swap beeps once
>   per screen, keyed by side, period key and k: a counter that dips and comes back does not beep
>   twice, and extra time or round 2 beep their own k = 1. A reading at `idle` (a Reset) clears the
>   memory. A `reset_clock` leaves the clock halted, so a swap already beeped lights again at its
>   threshold and does not beep. The beep is armed only after the screen has seen the clock start
>   running from a status it knew: a Start or a Resume. So a screen that opens never beeps for a
>   count that jumps when its lists land. The cost, named: a tablet reloaded while the clock runs
>   gives no beep until the next Resume. The light at the next halt still shows.
> - **The light** (`swapLight`; ruling 1227) shows only at a halt of a bout in play that is not
>   locked (`changeFighterLive`), when hits are entered. A named team's "Change fighter" is lit,
>   reads "Swap due" (`pad.swap.due`), and proposes the next Fighter (`proposedNext`).
>   `OnPisteLine` is unchanged. A team with no names gets "Swap done" (`SwapDoneButton`, in a slot
>   of its own under the team's name in `ScoringColumn`), shown with a rule in force and enabled
>   only while a swap is due on its side at a halt. Its tap answers the swap on this tablet.
> - **The question at Resume** (`SwapDueDialog`, `askSwapThen`; ruling 1283). The Resume button,
>   the Space key and the forced path of the resume warning all pass `onClockAction`, which first
>   reads what is due at the tap. With nothing due, it resumes. Else a window "Swap due" lists each
>   due side: a named team as 2b's list (`SideList`) with the next Fighter chosen, a team with no
>   names as one line ("Paris: swap now"). "Swap" writes the changes with their answers, then the
>   answers of the teams with no names, then resumes: `answerThen` is the one Confirm of every
>   occasion. "Not now" answers, keeps who is on, and resumes (`notNowThen`): that swap is over,
>   and the next question comes at the next threshold. "Back" writes nothing and presses nothing.
>   A tablet that cannot read or write the answers resumes nothing and says so.
> - **Survivor's cue** (slice 3b; call 22; rulings 726, 1283, 1295). Under "each team on its own"
>   `swapDue` reads each side's own count (`SwapCounters.survivor`), which `survivorCueOf` fills
>   when the rule in force is survivor's and both team ids are set. A named side with someone on
>   is due while that Slot number has taken N, answered per number (`<teamId>:own:n<number>`): after
>   "Not now" the next point on that Fighter asks nothing. A side with no names, or nobody known
>   on the piste, is due at each `k × N` taken in total (`<teamId>:own:total`). Nothing is due on
>   either side once a side is out (`teamIsOut`); a side whose size is not known is read as not
>   out. The count is `survivorCueTally`: the rows of the list and the queue, priced as the scorer
>   prices them (`takenRowOf`), plus what each kept hit took, each hit once by `client_uuid`. The
>   proposal skips the numbers used up (`usedUpOf`); with every other number used up, nothing is
>   pre-chosen, and picking a used-up Fighter stays allowed.
> - **Survivor's End on the tablet** (rulings 1231, 1289, 1290, 1298). The End, the gold and the
>   cap print read survivor as the server's End does: both team ids set (`survivorEndOf`), never
>   the tally, which a bout copy kept before its members were read cannot count. The gold is the
>   team not out (`decidedSide`), never the hidden cap, and no "/ cap" is printed (`padPointCap`).
>   "End match" asks no "End early?". With nobody out, before time is up or with no time limit,
>   it is refused with survivor's own words (`survivor_not_over`, `pad.swap.survivorNotOver`), by
>   the server's own test (`survivorTimeLeft`). Both out and level ends as a draw where the phase's
>   level chain allows a level end (a Pool's, by default), and the End is taken; elsewhere (a
>   bracket) it plays on with the sudden-death words. A bout copy kept before its members were read
>   (no team sizes: a tablet not reloaded after 3b's deploy) has no tally, so it reads nobody out:
>   with no network its End is refused with the same words, though the tablet cannot count who is
>   out, until the server, online, ends the bout `team_out`. Accepted: reload every scoring tablet
>   after deploying 3b. A held End the server answers
>   `time_not_finished` gets survivor's words when its row says it was pressed under survivor
>   (`PressedOn.survivor`, kept on the tablet). The gold, the End and the board read no kept hit.
>
> **The team lines on the TV (slice 4b; calls 23-30; rulings 1249-1251, 1282, 1302, 1304).** On a
> team bout the hall TV (`TVScoreboard`) says who is next, the leg, and when the next swap falls.
> The tablet shows nothing new (ruling 1250). The TV keeps no memory: every line is worked out
> again at each render from the rows it already reads (§9.2, "What the TV reads of a team bout"),
> so a TV reloaded mid-bout says the same. An individual bout draws none of it.
>
> - **One rule, shared with the pad.** The pieces of the pad's cue the TV needs moved into
>   `@myclash/types`, and the pad imports them back, its old tests unedited: `swapPoints`,
>   `swapClockOf` (the clock arithmetic of `swapCountsOf`) and `usedUpNumbers` (the body of
>   `usedUpOf`) in `@myclash/types/team-swap`, and `proposedFresh` in `@myclash/types/lineups`.
>   "When is the next swap" is `swapCountdown(format, corner, counters, answers)`, beside
>   `swapDue` and built from the same `swapPeriod` and `swapsPassed`, so a count ends exactly where
>   `swapDue` turns due. It answers `now` while a swap is due; else the time left to the side's
>   next own threshold (none at or past the period's limit, none in sudden death), the Exchanges
>   left, or the points count the swap falls at (earned points, as `swapPoints` counts them;
>   `pointsRead` turns that back into the number a board that counts down shows); under survivor,
>   the points taken by the number on the piste of a named team, or by the team in total. Display
>   only: the server never acts on it, so it has no row in §7.3.
> - **Where the lines live** (call 28). In the subpath `@myclash/ui/team-show`
>   (`packages/ui/src/team-show/`), never the root barrel, which ships to every public page.
>   `TVScoreboard` takes a required `teamShow` (a component type,
>   `packages/ui/src/types/team-show-slot.ts`) and draws it in three slots: each corner under the
>   on-piste line, the centre under the clock, and under the verdict. The public TV
>   (`apps/web-public/app/e/[eventSlug]/match/[matchId]/display/display-view.tsx`) and the admin's
>   display page (`apps/web-admin/app/display/[matchId]/page.tsx`) pass `TeamShowLines`; a test
>   passes null. The build guard (`packages/ui/scripts/check-scan-subpath.mjs`) walks the root's
>   `require` graph and refuses any file reached that requires `dist/team-show/`, the subpath by
>   its name, `@myclash/types/team-swap`, `@myclash/types/lineups`, `@myclash/types/duels` or
>   `@myclash/types/seat-weapons`. The words are the namespace `tv`, which the public site and the
>   organiser site load, and the pad does not.
> - **The points the TV counts** (call 23). A hit counts the points the server stored on it
>   (`red_score_delta`, `blue_score_delta`), which the scorer's pricer wrote. The pad prices the
>   same row with that pricer (`takenRowOf`), so survivor's count, and the used-up numbers "next"
>   skips, agree with the tablet's (`apps/web-staff/src/lib/survivor-on-tv.parity.test.ts` compares
>   survivor's count only; the tablet shows no leg, ruling 1250). A points rule's counter is the
>   open round's board built from those stored points and that round's cards, in the scorer's
>   order (`buildBoutFlow`), now and at every resume: one source, never `red_score` for one of the
>   two. The TV's numeral stays `red_score`.
> - **Where a row sits on the clock** (`places.ts`). The clock is cut into segments by every row
>   that moves it other than by running: a reset (the referee's, a new round's zero, the bout's), a
>   step of extra time, and a correction of the time (`adjust_time`). A row is placed in the
>   segment the server recorded it in (its `recorded_at` against the moving row's time, both on
>   the server's clock), then by its clock position inside it. Positions of two segments are never
>   compared. A row with no clock position (an old pad) is placed by its `recorded_at`. An edited
>   hit is placed where its first version stood (call 17). Hits and cards are entered at a halt
>   (ruling 1227), so a row belongs to the nearer of the two stops around it (`nearerFirst`): the
>   tablet's fold and the server's can place one halt a little apart. The position is the bout
>   chart's own fold (`foldClockEvent`, `packages/ui/src/utils/bout-flow-clock.ts`). The open
>   round starts after the last reset marked `opensRound`, or the last `reset_match`.
> - **The answers, rebuilt from the clock** (`tvAnswers`, `answers.ts`; call 24, ruling 1251). The
>   TV cannot see the tablet's "Swap done" or "Not now" (ruling 1235). For each side, the swap
>   answered is the highest swap `swapDue` gives, with no answers, on the counters as they stood
>   at each start or resume of the open round. The highest, not the latest: a swap answered before
>   a `reset_clock` stays answered after it, as the pad's max-merge keeps it. A resume of another
>   period answers nothing in this one: its answer key differs. "As they stood" at a resume R: R's
>   clock position; the rows placed before R (an earlier segment; in R's segment, nearer R than
>   the next halt; every row while the clock still runs after R); the line-up rows made before R;
>   and an edited hit as it stood at R (`versionAt`: the version recorded before R, else the
>   first); the steps of extra time are the open round's `level_resolution` rows before R
>   (`levelStepsIn`: the TV reads no count of steps from the clock's answer). One builder
>   (`countersOf`) serves "now" and every R. So the TV reads "Swap now" from
>   the threshold until the clock next resumes: the rule is every 30 seconds, nobody halts at
>   0:30, the referee halts at 0:41, the official swaps or taps "Not now", the clock runs again,
>   and only then the TV counts down to 1:00. It does so for every team, whatever was tapped.
> - **The lines** (`lines.tsx`). In each corner, under "On piste: Anna": "next: Ben" (`nextOnTv`:
>   the pad's own `proposedFresh` on the server's line-up rows and declared pair, skipping
>   survivor's used-up numbers; a Reserve keeps her number, ruling 1282; none for a team with no
>   named member, and none while the pair could not be read; at a round break, for a team with an
>   Order, place 1 of it, whom "Start round N" puts on with nobody asked, ruling 1256, unless she
>   is on already), and
>   under survivor "1 of 3 out". Above "next", when the Tournament names a weapon per number
>   (slice 7c, §5.2 "Seat weapons"), the label of the number the side's on-piste row fights as
>   (`seatWeaponOnTv`: the row's `position`, never "next"'s number nor the duel's): the stored
>   name alone, no word, in the quiet ink, cut on one line with "…". None for a number past the
>   list, for a side the server could not read (`'unknown'`), or on a completed or voided bout.
>   Under the clock, the leg, then the countdown. The leg (`legOf`,
>   call 30) is "Anna 3 – 1 Xavier": the points each side scored since the last change of either
>   side, on the hits stamped with the pair on the piste now, from the later of the two line-up
>   times (in that time's segment, a hit nearer the start than the stop before it, `leg.ts`).
>   Cards are out (ruling 1249). A step of extra time or a correction of the time is no
>   change: the leg runs on; a reset starts it again. No leg unless the line-ups were read and both
>   sides have someone on. The countdown reads "swap in 0:12" (whole seconds, rounded up, so 0:00
>   never shows before "Swap now"), "Lyon: swap in 0:12" when the teams swap one at a time (the
>   side whose swap comes first, named by its team, since the corners' colours are the
>   organiser's; when both sides' swaps are due, as when nobody halted at two thresholds, each
>   due side with its team's name, in the columns' order), "swap in 2 exchanges", "swap at 10",
>   "Swap now", and under survivor each side's "Anna 3/5" or "4/15 taken". Under survivor a side
>   whose roster, or the bout's line-ups, the server could not read (`'unknown'`) shows no count
>   and answers nothing until a read comes back (`tvCorners`), as its leg and "next" do. It shows
>   only while the bout runs or is halted: never idle,
>   completed or voided, never while a round waits for "Start round". Under the verdict, one line
>   per team with a top scorer, "top scorer Anna, 6" ("top scorers Anna and Ben, 4" for two tied;
>   "3 tied for top scorer, 4" for more), from the `top` of "who scored" over the whole Match (rulings 1250, 1299; the read:
>   §9.2). A forfeit after hits keeps the line (ruling 1302). The small lines in a side's colour
>   (survivor's count, the countdown's team name, the top scorer: `text-stage-club`, large text
>   only on a 1920 px screen) take that colour lightened to 4.5:1 on the stage
>   (`legibleOn(hex, 'dark', 'small')`, `packages/ui/src/utils/side-color.ts`); the leg's bold
>   names keep the score's 3:1 tint (known deviation D36).
> - **Cut lines and a shorter history** (ruling 1304). With the longest names, "next" fell below
>   a 1080p screen. So the on-piste line, "next", "1 of 3 out", the leg's two names, the
>   countdown's team name and survivor's name are each cut on one line with "…", each on its own,
>   so a score or a count is never cut away; and on a team bout the Match history is shorter
>   (`MatchTimeline`). The weapon label (slice 7c) is one more such line. With short team names
>   and the fullest corner (label, "next" and "1 of 3 out"), the board fits a 1080p screen
>   (asserted by `tests/e2e/61-team-seat-weapons.spec.ts`; 5 px to spare on 2026-12-10). The design:
>   `docs/design/display-kiosk.md`.
> - **The declared pair before the Start** (slice 5;
>   `packages/ui/src/team-show/declared-orders.tsx`). While the bout is `scheduled` (before its
>   Start, and again after a reset until the new Start, ruling 1306) and the payload holds a pair
>   of both sides' teams (`declaredOrdersOn`, read once per render
>   by `CentreLines`), the board draws a quiet "Declared orders" under the clock, then one line per team in the columns' order (blue first on a
>   mirrored screen), the team's name in its small tint: "Lyon: Chloé · Anna · Dan". Each team is
>   found by its id, never by its index in the pair. Unlike the running board's lines (ruling
>   1304), these lines keep each name whole and wrap at the separators; a single name longer than
>   the line is cut with "…", and a team's name takes at most 90% of it. A 1080p board holds six
>   lines per team with the Match history below; on a screen under 1000 px high each team keeps
>   four lines, the last cut with "…". Once the bout starts, the corners' "next" carries the
>   Order (call 18); a pair that lands after the Start shows only there.
> - **Named, display only.** A void after a resume: an Exchange keeps no time of its void
>   (`voided` only, `packages/db/migrations/0001_init.sql`), so R is counted again without the
>   voided hit, and a swap the TV had answered can read "Swap now" again until the next resume,
>   where the pad keeps its answer. On the Generic ruleset the server prices every hit again, so
>   the leg and survivor's line count as the tablet does and can differ from the board, as the
>   bout chart does; the top scorer reads the server's count. A hit entered before a resume R
>   but recorded after it (queued offline), then edited, counts at R with its first version
>   (`versionAt`): the server recorded no version before R, so the first is a guess. A hit queued offline before
>   a reset, a step or a correction and sent after it is read in the next segment. A correction
>   made while the clock runs cuts a segment in mid-run. A colour swap in mid-bout under "one team
>   at a time" counts past resumes with today's colours, where the pad keeps its answers by team.
>   A Fighter swapped out and straight back in at one halt keeps a hit of before the swap in her
>   new leg. A TV opened before its live channel listens stays stale until the next change: it
>   polls only while the channel is down (older than 4b).
>
> **A series of duels on the tablet and the TV (slice 6b; rulings 1238-1245, 1308-1310; calls
> 27-47).** A team Match fought as N duels (§7.4, "A series of duels"). Every pad reader takes the
> one plan `MatchView` builds (`boutPlanOf`), and every piece works with no network: each answer is
> a row of the bout's queue, sent in its order (correction 22). An individual bout, an individual
> best-of and a relay team bout look and behave as before (the anti-goal; each reader's test goes
> red if the old answer moves).
>
> - **"Who fights?"** (rulings 1242, 1243, 1308). At every duel's Start the picker asks both teams
>   "Who fights? Duel 2 of 3" ("Who fights the extra duel?" past the regular duels). The bout's
>   Start asks it through all three of its doors: a declared pair, the reveal's "Start" and "Start
>   without orders"; a duel bout never puts place 1 on with nobody asked. The occasion has one
>   builder (`startOccasion`, `lib/duel-picker.ts`). The pre-choice is `duelDefaultOf` (§7.3),
>   in this order. The duel's own pair after a reload. In the extra duel, nobody. The holder of
>   the duel's number, when she has not fought. When that holder fought, the first seat whose
>   holder, else whose own member, has not fought. When no member holds the number (an empty
>   seat, a seat past the team's size), the first Reserve who has not fought, else that same walk
>   of the seats (call 46). Else nobody. So when Lyon (3 seats, Reserves Dan and Eve) reaches
>   duel 4 of a bracket of 4, Dan having fought duel 1 on Anna's number and Ben and Chloé duels 2
>   and 3, Eve is pre-chosen, not Anna. A member who fought another duel is listed with "fought
>   duel 1" and
>   cannot be picked; in the extra duel any member may fight (ruling 1308). An empty seat
>   ("Fighter 3") of a named team is offered only in its own duel N and in the extra duel (call
>   47): ruling 1243 cannot be checked on a seat with no name. A Reserve takes the duel's number
>   (`duelNumberOf`: place N of the Order, else N; call 29), in the extra duel the first number
>   she took this Match. Confirm writes each pick as a line-up row that carries its duel
>   (`match_lineups.duel`), then the Start or "Start duel N". A pick rewrites only a change of its
>   own duel (`rewritesChange`), so a later duel never moves an earlier duel's pair.
> - **"Wrong Fighter"** (ruling 1309). On a duel bout the halt's "Change fighter" reads "Wrong
>   Fighter" (`fighterButtonLabel`). It opens the picker for its one team, titled "Wrong Fighter ·
>   Lyon · duel 2", and lists only members who have not fought ("Only a member who has not
>   fought."); in the extra duel, every member but the one on ("Any member may fight the extra
>   duel."; call 39). It is live only at a halt
>   of a running duel, never at the break after one (`fighterButtonLive`): there it would write to
>   a closed duel. The fix is a new line-up row of the same duel; the hits already entered keep
>   their stamp (ruling 1178), and a stored card never moves.
> - **"Duel lost"** (rulings 1243, 1310; calls 11, 31, 40). On every team side, named or not, a
>   "Duel lost" button sits under the on-piste line, live as "Wrong Fighter" is. Its Confirm ("Lyon
>   loses duel 2. The bout goes on.") queues one "End round" that names who lost (`lost`). The
>   Confirm asks the series owner (`seriesVerdict`) over the closed duels and this loss
>   (`lossOutcomeOf`): when the loss ends the series it says "The bout ends.", and in the extra
>   duel "Lyon loses the extra duel. The bout ends.". The
>   tablet closes the duel at once, the other team winning it on its board (`tabletRound`), and
>   the server agrees when the row lands. In "Who fights?" a side may answer "Duel lost: no
>   Fighter": Confirm writes the other side's pick, then the Start or the advance, and only once
>   the tablet wrote that does it queue the loss (`lossAfter`; the server ends only an open duel).
>   "Nobody for either team: drawn duel" is offered in a regular duel, and in the extra duel only
>   where the phase's chain allows a level end (`chainAllowsLevelEnd`, call 31), so the tablet
>   never queues a press the server refuses. A refused loss (`duel_lost_not_duels`,
>   `duel_lost_both_extra`) is held with its own words and offers Discard only.
> - **The series under the plan** (`padSeries`, `pad-series-memory.ts`). A Pool at 2–0 of 3 still
>   shows the break and "Start duel 3"; a bracket at 2–0 of 4 goes on, at 2–2 of 4 it offers
>   "Start the extra duel" (call 8, ruling 1241). One owner says it (`seriesVerdict`, §7.4). A
>   reload mid-duel keeps every row already written: on load the pad rebuilds the series from the
>   server's row and every queued row, and a written row is never dropped. Confirm closes the
>   picker at the tap and writes the pick, then the Start, in two transactions; the break stays on
>   screen until the Start is read back, so a reload in those few milliseconds can lose the tap,
>   never a step the screen showed as done (older than 6b, ruling 1186). So an E2E spec waits for
>   the break to close, or for the queue to empty, before it reloads.
> - **Cards per Fighter** (ruling 1244). A team's card counts for its Fighter: the card button
>   shows the card of the Fighter on now, in the duel open now (`cardKeyNow`), and the queued
>   cards are priced on the same key (`ladderOf`, `offline/duel-card-key.ts`; §7.4). The card
>   chips count her cards from that same ladder (call 48): Lyon's yellow chip reads 0 for Ben in
>   duel 2 after Anna's yellow of duel 1. A direct card has no Fighter key, so a duel bout's chip
>   counts ruleset cards only.
> - **The words** (B7). The header's chip reads "Duel 2 of 3" ("Extra duel"): the words come from
>   the pill's one owner (`duelPillWords`, `packages/ui` `DuelPill.tsx`), beside the chip's own
>   tally with corner dots. The break "Duel 1:
>   Lyon" and "Start duel 2 →" ("Start the extra duel"), the resume warning "End duel"; the result
>   gives the duels won. The break names no next pair (call 34): "Who fights?" shows it, pre-chosen,
>   one tap later.
> - **The TV** (B8; the words are the namespace `tv`, the pill's are `scoring.rounds.*`). The
>   header's pill "Duel 2 of 3 · 1–0" while a duel runs or is paused (`DuelPill`, `tvBoardOf`);
>   the board's numbers are the running duel's points, and the verdict of a finished bout its
>   duels won. Under the clock, the strip of the last three finished duels, oldest first, one line
>   each: "1 Anna 5–2 Xavier", "lost" beside a team that lost a duel by "Duel lost" (call 33; the
>   earlier duels are in the pill's tally). In each corner, "next: Ben": who the tablet will
>   pre-choose for the next duel (`duelNextOnTv`); none for the extra duel. Nothing is kept
>   between two reads, so a TV reloaded mid-bout says the same.
> - **Named, not fixed.** Two tablets on one duel bout: the pair is the last line-up turn, the
>   duel's result the first press (ruling 1279). A member marked "fought" by a read that lands
>   while the picker is open can still be confirmed, and the server takes it (call 14). A tablet
>   with no copy of the bout's rules shows it as a best-of of the duel count until a read brings
>   the copy (call 42). A list's duel flag after a restamp shows at its next full read. The archived
>   design lists the rest, under slice 6.
>
> **Blind line-up (slice 5; rulings 1252-1257, 1306).** With the Tournament's switch on, the Start
> of a team bout asks both teams' Orders blind: Lyon's (red) first, hidden, then Paris's, then
> both side by side, the reveal. Nothing of the first Order leaves the tablet before the second is
> entered. The server's commit of the pair is the reveal on the TV and the public page (§9.2,
> "Who listens to `match_orders`"). An Order changes only who is proposed: the line-ups stay the
> record of who was on, and every stamp follows them (hard rule 1).
>
> - **When the tablet asks** (`askThen`, `hooks/fighter-picker-taps.ts`). A Start or a "Start
>   round N" of a bout whose two sides name a member reads the pair this tablet follows
>   (`ordersIn`, below). With a pair, each team's place 1 comes on and nobody is asked (ruling
>   1256), after a reset too (ruling 1306). With none, a Start asks blind when the switch is on
>   and both sides name a member (`blindApplies`, `lib/blind-orders.ts`; ruling 723), and a round
>   asks "Who starts?" as before (a bout started without orders; rulings 1186, 1257). The pair is
>   read whatever the switch says, since a pair can live with the switch off: with the switch off,
>   or an API with no switch, a Start finds the pair or asks as before. Every other tap, a bout of
>   Fighters and one named side ask as before, with no read of the pair. A read that fails
>   presses nothing and says the hit was not saved. The bout read carries the switch (`blindLineUp`); a failed summary keeps the value the tablet holds
>   (`withHeldMembers`), and an API of before slice 5 reads as off.
> - **Place 1 has one writer** (`startFromOrders`, same file). It reads the pair again inside its
>   write: each side's place-1 Fighter (`placeOneOf`) is queued as Confirm queues a pick (nothing
>   when she is on already), then the press, so the queue holds the line-ups before the Start.
>   With no pair left at that moment (a re-fill voided it, another tab's "Enter again"), it writes
>   nothing, presses nothing and says "Not saved on this tablet. Tap it again.", from the
>   reveal's "Start" and from the clock's Start alike (`settle`, `hooks/useFighterPicker.ts`). A
>   pair that a screen showed earlier never decides: a pair the server refused since never puts
>   Fighters on. The tap is busy from its first line
>   (`hooks/use-ask.ts`): a second tap or Space press during the reads and the writes presses
>   nothing.
> - **The draft** (`offline/orders-draft.ts`; ruling 1254). Red's Confirm keeps the first Order in
>   one `reads` row, `orders-draft/<matchId>`, never in `outbox`: no request, no count, no bar and
>   no inbox line moves. The bout's other requests still go (the heartbeat, the bout's reads, rows
>   queued before); none carries a team id, a Slot row id or a name of that Order. Blue's Confirm
>   reads the draft back inside its own transaction, queues the pair as ONE `orders` row and
>   deletes the draft. A reload keeps the draft, and the dialog opens on the hidden step. The row
>   also holds `replaces` ("Enter again") and `skipAtStart` ("Start without orders"). Each step
>   reads before it writes, so two tabs of one tablet cannot keep two first Orders (`'taken'`) or
>   queue one team twice (`'same_team'`). A draft begun in a drill is none once that drill ends.
>   `forgetBout` deletes the draft and the kept pair.
> - **The dialog** (`components/BlindOrderDialog.tsx`, `hooks/useBlindOrders.ts`,
>   `hooks/blind-steps.ts`; the look: `docs/design/web-staff.md`). Four steps: red's Order, the
>   hidden step ("The first order is entered. Give the tablet to Paris's captain."), Paris's
>   Order, the reveal. An entry step lists one team: its numbers in the Order, each with a member
>   choice (the number's Slot holder or a Reserve, each Reserve on one line at most) and up and
>   down buttons. After the first Confirm nothing of that Order is rendered: no name and no Slot
>   row id in the text, an attribute or a React key, and no name of it in React state. The
>   dialog knows the hidden team by its id only (`draftState`), so a colour swap between the two
>   entries lists the other team. It reads the tablet only (`draftState`, `ordersIn`), never
>   `match.orders`. Each read of the bout can change the step (`afterRead`, `hooks/blind-steps.ts`):
>   a pair found while an Order is entered closes the dialog with `pad.blind.elsewhere` and drops
>   the draft; a side cleared closes an entry; the reveal shows the pair the tablet follows now,
>   or closes with none. A step's own read after its Confirm goes the same way (`useReshow`): red's
>   Confirm that finds a pair closes with the words and drops the draft; after blue's, a kept pair
>   found in place of the pair just queued is shown with the words, and a queued pair whose teams
>   are no longer the bout's closes the dialog. Both sides cleared at once (a bout with no team
>   now): nothing is read, the "Orders" button goes, and an open dialog closes. Every button of a
>   step but Close ignores a tap for 500 ms after the step appears (`STEP_ARMS_MS`,
>   `hooks/use-step-guard.ts`), measured on the page's clock (`performance.now()`, which a clock
>   correction does not move), and a held key's repeats are ignored: a second tap or Enter within
>   500 ms, say on "Enter again", does not act on the next step's button ("Start without
>   orders"). "Enter the orders" ("Orders" once a draft or a pair is held) on a bout not started
>   opens the dialog with no Start: the reveal then offers "Close" only.
> - **"Enter again"** (`enterAgain`; ruling 1253). On the reveal, while the bout is `scheduled`
>   and no Start of it is queued or held here (`startWaitsFor`). It deletes this tablet's queued
>   pairs of the bout and starts again at red. The next pair names the pair the server holds
>   (`replaces`): a kept pair is named itself; a pair still queued here was never live on the
>   server, so the next pair names what that one named. The kept pair named is set aside on this
>   tablet until the draft goes.
> - **"Start without orders"** (`markSkip`; ruling 1257). It marks the draft and opens the
>   ordinary "Who starts?" through the picker, never through `askThen` (which would open the
>   blind entry again). Its Confirm presses the Start, and `queuePress` queues the skip row before
>   the Start row in the same transaction (`startIn`). Closing "Who starts?" queues nothing, and
>   an Order entered later or a Start from a pair clears the mark. So the organiser's line
>   ("Started without declared orders") means a bout that started without orders, but for one
>   case named below (a skip taken while its Start is refused).
> - **The pair the tablet follows** (`ordersIn`, `offline/orders-store.ts`), in one transaction
>   over `outbox` and `reads`, the caller's when there is one. This tablet's newest queued pair of
>   the bout counts when no pair is kept or when it replaces the kept one; else the kept pair,
>   unless "Enter again" set it aside. Each counts only when its two teams are the bout's two
>   teams now (a re-fill since). A held pair is none; a damaged stored pair is none, never a
>   throw. "Change fighter" (`questionOf`) proposes from it, and a Reserve's number is decided
>   from it in `queueLineup`'s transaction (`turnFor`), which passes the bout's two team ids as
>   the preview does: the first number she took this Match (ruling 1282), else the number the
>   Order gives her, else the number of who leaves.
> - **The kept pair** (`offline/kept-orders.ts`, key `orders/<matchId>`), the one copy on the
>   tablet: `keepBoutsAskedAt` moves the summary's pair there, and the bout's copy holds none. A
>   read asked at T writes its answer, a pair or an explicit `null`, over a value kept from an ask
>   at or before T, never over a later one; `'unknown'` and a missing key write nothing. So a
>   re-fill that voids the pair reaches the tablet at its next read. The send's answer is kept
>   with the time it arrived: the server committed before it.
> - **The queue row** (kind `orders`, `offline/orders-send.ts`). `postOrders` sends `clientUuid`,
>   the two teams' places (no name, no tap time) or `skip`, and `replaces`. A 2xx keeps the
>   answer and deletes the row in one transaction (`keepSentOrders`). The row holds nothing of its
>   bout, and held it holds back nothing. Unsent, only a pair that names `replaces` makes a later
>   press of its bout wait in that pass (`BoutOrder`): the server refuses that pair after the
>   Start. A first pair and a skip make nothing wait, because the server takes them after the
>   Start too. A 5xx keeps the row queued and moves no count of failures; a 404 coded
>   `match_not_found` is held, any other 404 is no verdict (an API of before slice 5).
> - **Review** (ruling 1255). Every refused `orders` row is Discard only: `canSendAgain` answers
>   false, so the bar's Retry and the inbox's leave it held. A Retry would put a refused pair back
>   in the queue, and "next" would follow it again. Its line is "Declared orders · L1-P1-M01" (the
>   bout) and names nobody. The words are per code (`lib/orders-refusals.ts`):
>   `orders_already_declared`, `orders_bout_started`, `orders_not_a_side` and
>   `orders_incomplete` say to discard and, where it helps, enter the orders again before the
>   Start; `match_locked`, `event_results_frozen`,
>   `FORBIDDEN` and `match_not_found` say to ask an organiser; any other code says
>   `pad.quarantine.ordersRefused`, never the server's English. Discard asks its own question
>   ("Discard these orders?"). When only such rows and changes of fighter are held, the bar says
>   `pad.lice.entryRefused`. The tablet then follows the server's pair from its next read.
> - **Named, not fixed.** An old pad on a blind bout asks "Who starts?" openly. A TV of before
>   slice 5 shows "next" in the Slot order until it reloads. After "Enter again" the TV and the
>   public page keep the old pair until the new one lands. A second tablet's open dialog closes at
>   its next bout read, not live. The skip mark stays after a reset and after a later pair. A half
>   Order entered in a drill is entered again after it. A server that keeps answering 5xx holds a
>   Start only behind an "Enter again" pair. A draft that cannot be read at the Start loses its
>   skip mark (the Start goes, logged). "Enter again" while a queued pair's answer is in flight
>   ends on the pair the server holds. Both sides cleared on a bout keep the draft until a read
>   with teams or `forgetBout` (the button and the dialog go). The skip row and its Start are
>   judged apart: a skip taken while its Start is refused (`clock_press_too_old`, discarded)
>   leaves the mark, so a bout later started with orders shows the organiser's line. Every bout
>   of Fighters keeps an `orders/<id>` row that holds `null`. The archived design lists the rest, under slice 5
>   (`docs/superpowers/archive/specs/2026-11-13-team-tournaments-design.md`).
>
> **The server's own End or Halt.** The server stops the clock by itself, with no press of the
> pad, in three places: a hit or a card that takes a bout to its cap (`endClockBestEffort`), a
> round that closes (`haltClockBestEffort`), and the forfeit a black card creates
> (`MatchForfeitsService.completeMatch`). A hit or a card of the queue says how old it is: it
> carries `sentAt` beside `occurredAt`, built as the two times of a press are (`sentAtOf`,
> `offline/press-send.ts`). The server reads only the difference and writes its own End or Halt
> that long ago, never before the bout's last clock row (`scoredAtServer`, `placedInTimeline`,
> `ClockService.clockAction`). So a black card given with no network while the clock runs does
> not add the time with no network to the bout. A body with no `sentAt` (a pad of before) and
> every correction a person makes with a network get the time of arrival. So does a hit or a
> card whose age reads over one day: it is taken, and its age is not trusted. The hit's own row
> keeps the tablet's `occurredAt`.

### 10.3 Conflict resolution

- Each hit and each card carries a **client-generated UUID** (`client_uuid`) and a monotonic **client sequence number**. A press (of the clock, of a round, a step of a level bout) carries its UUID and no sequence.
- Server is idempotent: inserting an exchange with an existing UUID is a no-op. A saved hit or card
  sent again scores its bout again (`matches/replayed-entry.ts`), for the first send may have stopped
  before the score. A finished bout is judged again only when its score moved,
  or when the sheet no longer holds the end the ruleset gave it (`ScoringService.recomputeSheetAgain`), and so is one that is finished again once an override over it
  is taken back.
- The server's lists are what the screen shows. The bout screen reads the bout and its two lists again at the end of each send and when the network is back, and draws the rows the tablet still holds on top of them (`offline/pending-events.ts`, `padSeries`); a row the server already holds is counted once, by its `client_uuid`. Since entries are append-only with an explicit sequence, conflicts are bounded. (`offline/reconcile.ts`, an older merge of the server's list into the tablet's store, has no caller.)
- **Voids** are never destructive: a voided exchange remains in the table with `voided=true`. Replays do not lose data.

### 10.4 PWA requirements

- The Service Worker (`apps/web-staff/public/sw.js`, a plain file with no build
  step) keeps the pad's **shells** at install, and every static file each shell
  names. There is NO ruleset bundle and there must not be — see "Seed, don't
  resolve" in §7.3.
- **One shell serves every bout, and one every piste.** A page with an id in its
  address (`/matches/<id>`, `/lices/<id>`) is one page for every id. The worker
  keeps it once, asked as `/matches/_` and `/lices/_`, and serves that shell for
  any such address when the network is gone and it holds no copy of that very
  address (`shellFor`). Any other address gets the start page. So the two pages
  read their id from the ADDRESS (`idFromPath`, `src/lib/nav.ts`), never from
  the `params` Next hands them: the `params` of the kept shell say `_`. Before
  this, a bout whose page the tablet had never opened got the start page with
  no network, which could not check who was signed in (quick-win ruling 4).
- **The worker's cache follows the deploy.** The root layout registers the
  worker as `<mount>/sw.js?v=<commit served>` (`src/lib/served-commit.ts`, read on the
  server per request; `GIT_COMMIT` reaches the container at run time). The
  worker names its cache after the `v` of its own address. A deploy is a new
  address, so a new worker: it fills its own cache at install and removes the
  older ones at activate. An install of a new version that the network cut
  short FAILS when a worker is already active, so half a cache never replaces a
  whole one; the next page with a network tries again. Nothing stamps a version
  into a file: the deploy scripts only check that the pad serves the new one.
- **The worker lives under the page's mount.** One build serves the referee
  site at its root and the organiser site under `/staff` (`staffRoutePrefix`,
  `STAFF_MOUNT`). The page registers `/staff/sw.js?v=…` on the organiser site
  (`src/lib/worker-registration.ts`): there `/sw.js` is the organiser app's,
  and the worker's reach is `/staff/`, never the organiser app's own pages. The
  worker reads its mount from `self.registration.scope` and builds every page
  address under it (the shells, `shellFor`, the start page). `/api/v1/` stays
  at the root on both sites. The referee site also answers pages under
  `/staff/…`, so one tablet can hold two workers: the mount is in the cache's
  name, a worker removes only its own mount's older caches, and it reads only
  its own cache, pages and static files alike (the root worker may hold a
  `/staff/` page it was in charge of before the `/staff/` worker existed, and
  every `/staff/_next/static/…` file a root page asked for).
- The Service Worker **resolves a synthetic `503 { error: 'offline', code:
'offline' }`** for every `/api/` call rather than throwing, and caches no API
  response. Any client code branching on `!res.ok` is therefore on the OFFLINE
  path as often as the not-found one: classify with `classifySyncFailure` before
  concluding a record is gone. `code` is for a reader behind `apiRequest`, which
  keeps the code of a refused answer and nothing else of its body: the start
  page tells this answer from a server that is up and answers 503
  (`answeredFault`, `neverLanded`). `offlineResponse()`
  (`offline/failure-kind.ts`) is the pad's copy of that body; a test pins the
  two as one. Setup data (a Tournament's config, the penalty catalogues) is
  cached separately in IndexedDB by `offline/cached-reads.ts`.
- **The tablet keeps its whole piste** (quick-win ruling 4). While the piste
  list or a bout screen is open, `useKeepPiste` reads
  `GET /staff/lices/:liceId/bouts` at the opening, when the network or the tab
  comes back, and every five minutes (thirty seconds after a read that got no
  answer). `lib/keep-piste.ts` keeps the order of the piste
  (`offline/kept-piste.ts`), the `/match-config` of each Tournament on it (the
  display), the penalty catalogue of each card ruleset its bouts name, and the
  bouts it can open WHOLE: a bout that carries its own rules (the bout read
  sends them, ruling K), whose Tournament's display the tablet holds, and that
  is not started or whose clock the tablet holds. A copy read ahead has no
  clock, no hits and no cards, which is the truth of a bout not started only; a
  copy with no rules would open with its Tournament's of now. A bout that is
  not kept stays in the order, and its tile leads to "not loaded". The penalty
  catalogue is kept by the card ruleset the answer is, and as its Tournament's
  last (`lib/penalty-catalogue.ts`), so a bout never opened has its own. An
  answer never replaces a copy of a later ask (`keepBoutsAskedAt`), and one
  without the bout's rules keeps the rules the copy holds (`withHeldRules`): the
  piste read and the bout screen's own read write the same copy.
- **A bout scores with its own rules** (foundation commit 4, rulings K and J).
  The bout screen takes the buttons, the afterblow mode and the format from the
  bout read (`rules`), and the display from its Tournament's `/match-config`
  (`lib/bout-rules.ts`, `rulesOnPad`). A bout read without its own rules takes
  its Tournament's as the tablet last read them, and the "not confirmed" notice
  says so. In both cases the buttons are put in force by the format's scoring
  unit (`buttonsInForce`, `@myclash/types`): a venues bout shows one `+1` per
  side (and one `1-1` where a stored afterblow button is shown), derived at read and
  never written over the stored buttons.
- **The Next and Previous tiles** are the server's once it has answered for the
  bout on screen, and "no neighbour" is such an answer. Until then they come
  from the order the tablet keeps (`usePadNeighbours`), so a bout opened from
  its copy names its next bout, to the end of the piste. The neighbour is the
  next bout IN THE ORDER, with or without a copy.
- The piste page with no network shows the list of its last good read, and
  says from when.
- **The app opened with no network opens the piste the tablet last had**
  (operator, 2026-10-13). The start page and the list of pistes ask who is
  signed in; when a read got no answer and nothing proved a session
  (`resolveStaffSession`, `no_network`), they go to `pisteWithNoNetwork`
  (`src/lib/last-piste.ts`): the remembered piste, or sign-in for a tablet that
  remembers none (the banner's sign-out forgets it, and so does the sign-in
  of another person, below). The piste is NOT checked
  against the pistes of the sign-in, as it is with a network: the server
  cannot be asked. The piste page asks it once the network is back, and a
  session that has ended goes to sign-in there. The list of pistes itself is
  not kept on the tablet. So the piste belongs to ONE person (operator,
  2026-10-13): the tablet keeps who it last saw signed in, and forgets the
  piste the moment it sees another person (`signedInAs`, told by the list of
  pistes through `holderFromReads` and by the PIN sign-in). The piste page
  remembers its piste only once the server gave that piste's list to the
  person signed in, never from the tablet's copy: the browser's Back after a
  sign-out, or after another person's sign-in, remembers nothing. Not covered:
  an organiser who signs in by email link over another person's PIN session
  (the pad asks the PIN session first).
- **The sign-in screen says why a sign-in failed** (`src/lib/sign-in-failure.ts`):
  one sentence per cause, by the status and by whether the body is the API's.
  A 4xx with no problem+json body is the edge's. With no Event chosen the PIN
  form stops on the tablet and sends nothing.
- **A bout the tablet has read opens with no network** (quick-win rulings 3, 9
  and 10). Each good read of a bout (`lib/bout-read.ts`) is kept in the same
  table by `offline/kept-bout.ts`. A read that finds no network, with no bout on
  screen, opens that copy: the full bout screen, where hits and cards go to the
  queue. The rule that replaced "serve no stale scoring data": a copy is shown
  only when the server cannot be reached, and the screen always says so, with
  the day and time of the copy and both scores marked "not confirmed". The
  page asks the server again every 5 seconds. The server's bout replaces the
  copy on a screen mounted again, so the clock, the lists and the neighbours are
  read as on a first open, and the queue is sent. Only a 404 to a confirmed staff
  session removes a copy (the 401 paragraph of §10.2): a
  server fault says nothing about the bout. A bout read without its names is
  not kept over a copy that has them. The lists of hits and cards are kept
  too, at each good read (`lib/bout-list-read.ts`): on a copy the timeline and
  the counts hold those rows and the queue, and a hit the server already has
  is not counted again from the queue. The tablet's rows never replace the
  server's rows of the same bout. The bout and its lists are kept by separate
  reads: when a list is kept and the bout's read of the same moment is not, a
  hit whose answer was lost reads in the list and not in the score, and the
  score is one hit low until the network is back. A score that lags is the
  smaller lie (the same choice as on a live screen). The clock the server last gave is kept with the bout
  (`keepClock`), so a copy opens at the time the bout had, and the presses the
  tablet holds are added to it (§10.2, "The clock on the tablet"). The
  weapon labels of a team bout (slice 7c, §5.2 "Seat weapons") ride the kept
  copy as a field of the bout (`seatWeapons`), so "Who starts?", "Who fights?"
  and the blind Order dialog show them with no network. A failed summary keeps
  the list the tablet holds (`withHeldMembers`); a summary with no field
  (no label, or an API of before 7c) clears it. A copy kept before 7c has no
  field, and a damaged field reads as none (`weaponsOf` reads through
  `seatWeaponsField`): the copy shows no label, and nothing else changes. No
  Dexie version: the field is not indexed.
- **What no gate runs.** The stubbed browser suite blocks service workers, so
  the worker has its unit tests (`src/offline/sw.test.ts` runs `public/sw.js`
  over a made-up cache and network) and one probe with the REAL worker, run by
  hand on 2026-10-13: a production build of the pad with its scripts under
  `/staff/_next/static/`, a Chromium with workers allowed, and the server
  stopped for "no network" (32 checks of 32 at its last run, 2026-10-13; the
  server must be started with the `STAFF_ASSET_PREFIX` of the build, or no
  page runs its scripts): the kept shell opens under
  another bout's address, the address is not rewritten, the right bout shows
  from the tablet and names its next bout; a typed address and a reload do the
  same; a piste page never opened is the piste page; the start page and the
  list of pistes open the last piste, with the list the tablet kept and its
  date, and the start page goes to sign-in when no piste is remembered; every
  script comes from the cache (38 entries at install); and after
  a deploy (the same build served as another commit) the tablet has one cache,
  named after the new commit, and a bout opens from it with no network.
  `tests/e2e/41-next-bout-no-network.spec.ts` is the same story against a
  deployed stack.
- **Android installs the staff app from `staff.${DOMAIN}` only.** The manifest
  (`public/manifest.json`: icons of 192 and 512 px plus a maskable 512, no
  orientation lock) is linked by `ManifestLink`, decided in the browser as the
  worker registration is: `manifestHrefFor` (`src/lib/nav.ts`) gives no link
  under the organiser site's `/staff`, where `/manifest.json` is the organiser
  app's and the pad's bare navigations would leave its folder (operator ruling,
  2026-11-18). The link exists only after hydration, so here Chrome's offer
  cannot come before React runs; the shared capture (§2.1) keeps it all the
  same. The sign-in screen shows `InstallAppButton` while Chrome offers to
  install.
  `tests/a11y/install-offer.spec.ts` asks Chromium's own verdict
  (`Page.getInstallabilityErrors`) of the FULL browser: Playwright's default
  headless shell gives no verdict at all.
- The app must explicitly indicate its sync status prominently — the scorekeeper must always know. The states are `SyncStatus` in `offline/sync.ts`: `idle`, `syncing`, `offline`, `maintenance`, `error`, `signed-out` and the three refusals of the caller (see the state machine in §10.2).

### 10.5 The offline drill

The piste list offers "Practice going offline" (`components/StartOfflineDrill.tsx`): for two
minutes the tablet behaves as if the hall's wifi were gone, so a crew meets the offline screen
before it matters. A banner on every screen says so, counts down and ends it
(`components/OfflineDrillBanner.tsx`). A drill is refused while the tablet holds a queued or a
refused row: a drill over a real problem cannot be read.

It stops every WRITE of a bout, at two seams (`offline/drill.ts`; operator, 2026-10-12):

- **The queue.** `SyncEngine.postExchange` answers each row, of the five kinds, with the response
  the service worker gives with no network (`offlineResponse`, `offline/failure-kind.ts`). The
  classification, the count of tries and the bar are then the real ones, and no row can be held:
  a 503 is never a refusal.
- **The presses that go straight to the server**: Reopen and Reset of the clock, Unlock, a
  forfeit, the corrections, the void of an undo and the undo's read of the server. They go
  through `padRequest` (`offline/drill-request.ts`), which answers as `apiRequest` answers that
  same response. Each says "no connection" by the path a real outage takes, and the undo works
  on the tablet alone (§10.2).

`offline/drill-census.test.ts` counts every request of the pad, call by call, as stopped by the
drill or left open with its reason. A new direct press fails it until it is named.

The drill ends at its time, on "End drill", or at the first tick of a tablet that slept through
it. The banner then sends the queue (`sendAfterReconnect`): the entries of the drill reach the
server in their order, with no tap. The 5-second retry of §10.2 stands still during a drill: a try
that can only meet the drill would count against each row, and the organiser's board reads a row
tried three times as a tablet that is stuck.

What it does not do: READS still reach the server (the bout, its lists, the piste's list), so the
screen "from the tablet's copy" (§10.4) does not show; and the heartbeat still goes, so the
organiser's board reads the tablet's waiting entries. It is not a network partition.

---

## 11. HEMA Ratings Integration

### 11.1 Scope (v1)

**Pull-only.** MyClash syncs from HEMA Ratings every day, and reads one fighter's page when a person
asks for it:

- Fighter index (name, club, country, current rating).
- Allows organizers to give a roster person a HEMA Ratings ID for their Event. It stays on the roster
  row: an Event never writes it onto an existing global profile, which only the fighter or a super
  admin changes. A profile created for a new person takes it at creation, unless a live profile of
  another name holds it (ruling 1270, §5.1).
- Surface current rating on fighter profiles and in admin registration UI ("this fighter is rated 1450 longsword").
- Proposes medals to a Fighter, when they press "Look on HEMA Ratings" on their own profile. MyClash
  reads the page of the number on that profile. The Fighter picks the medals to add (§11.2).

### 11.2 Mechanism

- Daily BullMQ cron job pulls the public dataset.
- Stored in `hema_ratings_snapshots` with timestamp. The readers take the newest copy, so a night
  whose list is empty stores nothing and fails (the job runs again). After a good night the copies
  older than 7 days are deleted (ruling 1519, `hema-ratings-old-copies.ts`; the privacy policy says
  the number). A night that read no rating page deletes nothing.
- **Which rating is a weapon's.** `weapon_catalog.hema_ratings_names` (`0342`) holds the names HEMA
  Ratings writes a weapon by: "Sword and Buckler" for Sword & Buckler. A rating row is the weapon's
  when its heading is the weapon's own name or one of these names. Case, accents, spaces and
  punctuation do not count. Of the rows that match, a mixed one comes before a women's one, whatever
  their dates (ruling 1508); then the one competed most recently is taken, and none
  older than two years: HEMA Ratings gives a month, so a rating counts to that month's end (ruling
  1510). Every rating the API looks up by weapon goes through this link
  (`ratingNamesOf`, `hema-ratings/weapon-names.ts`): draws, seeding, team rules and the ratings on
  the participants list. The medal proposals below read it too. The
  participants list rates a person who has a number by that number alone, never by name (ruling 1509);
  a person with none is found by name, when one person only has that name on HEMA Ratings. A weapon that is not in the catalogue
  matches by its own name alone. A catalogue that cannot be read stops a draw by rating, as a
  snapshot that cannot be read does; a screen that only shows ratings then matches by the weapon's
  own name. A super admin or a platform admin edits the names on `/admin/weapons`, and a name that another weapon has is
  refused (409). The weapon tabs of a profile in web-public show the rating a draw reads: the
  profile gives one per weapon, under the catalogue's name (`byWeapon`, `ratingsByWeapon`). They still
  show one too old for a draw when there is no other.
- **Medal proposals.** `GET /fighters/me/hema-ratings/medal-proposals`
  (`fighters/medal-proposals.service.ts`) reads the page of the number on the caller's own profile;
  the request names no number. It answers a list and writes nothing. The Fighter ticks medals, they
  join the form, and the profile's Save writes them as it writes typed ones. Nothing else of this
  read is kept, and an opponent's name is never taken out of the page. No screen says that a medal
  is checked: the number is the Fighter's own word (ruling 1270).
  - **What makes a medal** (`hema-ratings/medal-stage.ts`). Each organiser types the name of a round
    freely. A medal is sure only when the text of its bout is a known one, the Fighter's other bouts
    in that Division at that event all fit it, and no bout of the page is missing. Any doubt gives a
    medal to check, or none. A medal to check is never ticked for the Fighter. Nor is one that may
    already count from MyClash (an Event of theirs has the same name and year), nor one whose
    Division is linked to no weapon: the Fighter picks the weapon first.
  - **The refusals.** 401 with no login, 404 with no claimed profile. 409 `hema_ratings_id_missing`:
    the profile has no number, or one that is not digits. 409 `hema_ratings_no_page`: HEMA Ratings
    has no page for the number (it answered 404), which is a number to correct and no fault, so
    nothing is reported. 503 `hema_ratings_off`: a super admin switched HEMA Ratings off
    (`disable_hema_sync`), and this one is not reported as a fault (§12.1).
    503 `hema_ratings_unreadable`: the page came and MyClash cannot read it, which is never answered
    as "no medal". 503 with no code of its own: HEMA Ratings did not answer in 30 seconds, answered
    another error, or sent more than 10 MB. 429 after 5 calls an hour per account, refused ones
    counted (§14.3).
  - Design: `docs/superpowers/archive/specs/2026-12-21-hema-ratings-medal-import-design.md`.
- `global_persons.hema_ratings_id` is a profile's own link, and one live profile holds a number
  (ruling 1270; `global_persons_hema_ratings_id_live_idx`, 0299, over the trimmed number of profiles
  not merged away, deleted or erased). First come keeps it: an owner, a new profile and a super admin's
  edit are refused with a 409 (`hema_ratings_id_taken`), a row of the Global Profiles import with the
  same reason, and a profile minted from a roster row leaves the number out. A super admin moves one:
  he merges the two profiles, or clears it on the first. A merge keeps the survivor's number, or gives
  it the other one when it has none; the revert gives that one back, and it leaves the survivor
  (ruling 1271), unless another live profile took it meanwhile. A Fighter types their own number in a
  box on their profile (ruling 1502), and an empty box clears it. That save
  (`PATCH /fighters/me/profile`) takes digits only, 10 at most; the other doors take any
  text. Every door drops the zeros in front of a number before it is stored, so "0990001" is not a
  second number beside "990001" (`storedHemaRatingsId`); a roster row keeps what was typed. An
  Event reads the roster row's `persons.hema_ratings_id` first, then the profile's
  (`eventHemaRatingsId`), and the daily job fetches ratings for both: every profile's id, and the
  roster ids of Events not yet ended. An erasure and an
  anonymisation clear the profile's and that of the roster rows they reach (ruling 1260, §12 lists
  them): there the person reads as unrated, and the HEMA Ratings file keeps their line with a blank id.
  After an account deletion a linked, unclaimed row with another address or none keeps it (ruling
  1269).
- Search: full-text search on the latest snapshot to suggest matches when registering.

### 11.3 Export format (for organizers to manually submit)

A "HEMA Ratings export" button on the event page produces a CSV / JSON in the format HEMA Ratings curators expect (to be confirmed with them). Schema:

```json
{
  "event": { "name": "...", "date": "...", "location": "..." },
  "event": { "weapon": "longsword", "category": "open" },
  "matches": [
    {
      "red": { "name": "...", "hema_ratings_id": "..." },
      "blue": { "name": "...", "hema_ratings_id": "..." },
      "phase": "pool" | "elimination",
      "winner": "red" | "blue" | "double_out",
      "red_score": 7, "blue_score": 5
    }
  ]
}
```

### 11.4 Future (v2+)

Direct API push if/when HEMA Ratings exposes one.

---

## 11bis. Workshops Module

### 11bis.1 Concept

Many HEMA events run **workshops in parallel** with the competition (technique, source study, conditioning, judging seminars). MyClash treats workshops as first-class entities, not as bolted-on schedule items.

A user can be a **competitor** AND a **workshop attendee** AND a **referee** at the same event — these personas are non-exclusive.

### 11bis.2 Domain model

- **Workshop** = the thing being taught (title, description, instructor, level, language, capacity, category).
- **WorkshopSession** = a concrete time-and-place instance. A single Workshop can have multiple sessions (Saturday 10:00 AND Sunday 14:00).
- **WorkshopEnrollment** = a user's intent to attend a session. Capacity-managed: when full, new enrollments go to waitlist — unless the Workshop keeps none (`workshops.waitlist_enabled` off, 0280; set by the organiser or the instructor): then a booking of a full session is refused (409 `WorkshopFull`, the organiser's roster add included), and the page shows a dead "Full" button. People already queued keep their place and still auto-promote.

### 11bis.3 Schedule conflict detection

When a user views their **My Schedule**, the system computes their personal schedule items in priority order:

1. **Match assignments** (as competitor) — hard, cannot reschedule.
2. **Referee assignments** — hard, cannot reschedule.
3. **Workshop enrollments** — soft, user choice.

For any pair `(item_a, item_b)` where time ranges overlap, the UI flags a **conflict**. A fighter is busy for a whole **block**, not only their own bouts: their Pool, until the later of its last bout's end and its programme bar's end (operator, 2026-11-27; `pool-block-ends.ts`), their Swiss phase, and their elimination bracket from its first bout (whoever fights it) until they are out — a lost completed bout with nothing of theirs left to fight there; while still in, to the bracket's end (operator, 2026-11-23); a team member is out when her team is, whoever fought its losing bout (ruling 1275). A voided bout is no bout: it leaves every span, and a block where the person's only bout is voided is not theirs. The rule has one owner, `busy-blocks.ts` in `@myclash/schedule-core` (`blockSpans`, `busyBlocks`, `eliminationEnd`; rulings 1131, 1139); the API reads each block's bouts (`duty-windows.ts`) and sends `poolSpans` and `phaseSpans` (`fight-spans.ts`), and a failed read fails the schedule (ruling 1138). Every clash line, on every page and between two bouts too, names the block, never the opponent: "Pool 1 · Longsword Open", "Elimination · Longsword Open", "Swiss · Longsword Open" (`conflicts.ts`, `blockLabel`). A Workshop session's line adds the block's whole window, "Conflicts with Pool 1 · Longsword Open (09:00–12:00)": the block wins over a bout inside it. A referee duty is named by its round: "Referee · Quarter-final · Longsword Open" (`workshop-clash.ts`). The user can:

- Cancel the workshop enrollment.
- Acknowledge the conflict (warning persists, but user proceeds).

**Schedule resolution algorithm (server side):**

```ts
async function getUserSchedule(userId: string, eventId: string): Promise<ScheduleItem[]> {
  const matches = await getCompetitorMatches(userId, eventId);
  const refereeAssgs = await getRefereeAssignments(userId, eventId);
  const workshops = await getEnrolledWorkshopSessions(userId, eventId);

  const items: ScheduleItem[] = [
    ...matches.map(toScheduleItem),
    ...refereeAssgs.map(toScheduleItem),
    ...workshops.map(toScheduleItem),
  ];

  // Annotate conflicts: any two items whose planned windows overlap
  for (const a of items)
    for (const b of items) {
      if (a.id !== b.id && rangesOverlap(a, b)) {
        a.conflicts.push(b.id);
      }
    }

  return items.sort(byStartTime);
}
```

A Match's time for conflict detection is its planned window, `[scheduled_at, scheduled_at + planned length)`, half-open and with no buffer: a conflict is an overlap, and "too close" is a rest rule. See [ADR-017](decisions/ADR-017-match-owns-its-time-window.md).

### 11bis.4 Capacity management

- `workshops.capacity` = max attendees per session (NULL = unlimited).
- One person, one session per Workshop (operator rulings 515, 520-523;
  `apps/api/src/modules/workshops/workshop-one-booking.ts`). A seat or a place on the waitlist in
  one session refuses every other session of that Workshop (`WORKSHOP_ALREADY_BOOKED`, a 409),
  whoever books: the person, the organiser's add, an instructor taking a refusal back. To switch,
  the person gives the first place up. A refusal is a removal from one session only. A place in a
  cancelled session holds nothing: the session runs nothing, and its pages offer no control. The
  race is accepted: two bookings of one person landing at the same instant on two sessions can both
  pass the check, and either place can then be removed from its roster. So is a cancelled session
  set back to `scheduled` (the API allows it; no screen does): a person who moved to another
  session then holds both places, and either can be removed.
- Who may book: a person on the Event's list (`persons`), through her account or a guest session.
  Joining the list by oneself (rulings 516, 567, 568, 572, 573; migration 0261): when the
  organiser turns on `events.workshop_self_join` (a card on the Event's Workshops page), a
  signed-in ACCOUNT that is not on the list joins from a Workshop page, then books the session it
  tapped. There is no name-and-email walk-in: a visitor is sent to create an account or sign in.
  `POST me/events/:eventId/join` (`apps/api/src/modules/persons/event-join.service.ts`): the
  account's own row if it holds one; else an unclaimed row carrying its address, claimed; else a
  new row made by the organiser's add (`PersonsService.createPerson`) with the account's address
  and its live profile's names (typed names only without a profile), then claimed through
  `AuthService.claimOwnRow` (the claim's one owner, which links the profile). It refuses (409
  `AskOrganiser`, with a `reason`) a row with the address held by another account, a row linked
  to the account's profile under another address, and a row with no email and the same name
  (572). Closed on a completed or archived Event (573). The privacy policy says so (§3, 571).
- New enrollment when seats remain → `status='confirmed'`.
- New enrollment when full → `status='waitlisted'` with `position=N`.
- When a confirmed enrollment cancels → top of waitlist auto-promotes, when there is room under the capacity.
- When the capacity goes up, the new seats of each session go to the waiting list first, in its order,
  and each person is told (ruling 1864, `giveNewSeats`). A cancelled or past session gives none. A
  session above its capacity (the organiser lowered it, or added a seat) comes down as people leave: a
  freed seat goes to the waiting list only under the capacity (ruling 1865). A draft Workshop tells nobody
  of a seat (ruling 1866, `alert-visibility.ts`). "Promote"
  on a full session answers 409 `workshop_session_full` with the two numbers; the page asks, and sends it
  again with `overCapacity=true`.
- Organizer can manually promote/demote.
- A person's schedule reads a booking by what it IS (`apps/api/src/modules/persons/person-workshops.ts`):
  anybody the person's privacy lets in reads the seats; the person alone reads their waitlist places,
  marked, and the sessions whose instructor refused them (rulings 235, 236). A refusal is a removal,
  not a ban (ruling 219): the person's "Register again" removes it, then books. Each seat names its
  instructors, less those who hide their Workshops (ruling 132). The sessions the person TEACHES
  come apart, as `teaching` (`readPersonTeaching`, keyed on the global person), behind the same
  privacy switch — an instructor line is no seat; a draft Workshop shows on the instructor's own
  read only. The schedules show both, each card marked
  "Instructor" or "Attending" (`WorkshopRoleChip`); a session taught and booked shows once, as
  taught (`scheduleWorkshops`), and a taught session takes part in the clash check.
- Two pages book: the personal Workshops page (an account) and the public Workshop page
  `/e/[eventSlug]/w/[workshopSlug]` (an account or a guest session, ruling 261). Both read the
  caller's bookings from `GET /events/:event/my-schedule` and draw them with one set of controls
  (`WorkshopRegisterControls`). The public page does not decide who the caller is: the login cookies
  are httpOnly, so the booking call's own 401 says "nobody". The booking door refuses a cancelled
  session before any write (`WORKSHOP_SESSION_CANCELLED`, a 409). The refusal of a removed person
  carries the code `WORKSHOP_BOOKING_REFUSED`.
- A cancelled session stays on every page, struck through and marked with the `workshopSession`
  status word (rulings 526-529), and does nothing. The pages give it no booking control; it is
  never "live" nor "next", no time clash, not attended and not rated; on the board it cannot be
  moved and holds no room; when a live session took its room and hour, the two cards stand side by
  side, half each, live on the left, on the board and the public grid (ruling 552,
  `buildWorkshopSessionBlocks` gives each block its `lane`, one day at a time); in the Workshop form its line is locked and only its ✕ (a delete) acts.
  The server holds the same: it is not moved (`WORKSHOP_SESSION_CANCELLED` on a time or room
  change; its status may still change), nobody is promoted into it, and deleting it sends no second
  cancel notice (`apps/api/src/modules/workshops/session-cancelled.ts`). One test of "cancelled"
  for both apps: `isCancelledSession` (schedule-core).
- One tap is one call on both pages (`changeBooking`), and each page holds the set of sessions with
  a tap in flight, so a tap on a second session leaves the first button busy. A refused tap is said
  in the reader's language by one owner (`refusalWords`): the public page in its short message, the
  personal page in a line under that session's button until the next tap (ruling 294).
- What the public page says beside the controls (rulings 266, 267, 270, 271, 272). A clash with the
  caller's own fights, duties, the classes they teach ("Instructor · Demo Workshop 6") and the
  sessions they already booked (a seat or a waitlist place), warned and never blocked, from the
  one owner both pages ask (`workshop-clash.ts`). A session never warns of itself. A bookings read that failed, with a Retry. After a booking's 401, who the
  door did not know: a visitor reads the two ways in (the participants list, or sign in), a
  signed-in account with no roster row at the Event reads that it is not on the list
  (`unknownCaller` asks `/me`). A guest of the Event reads that a guest gets no alert: an alert goes
  to an account. `viewerIsInstructor` goes by the caller's roster row as well as the account's
  profile, so a guest who teaches gets the greyed button the booking door's refusal implies.

### 11bis.5 Public discovery

- `/e/[eventSlug]/workshops` — browsable workshop catalog: a search over titles and instructor
  names, and filters (day, category, level, language, weapon, instructor), each listing only what
  the Event's Workshops use (`filter-workshops.ts`). The list reads instructors by name only.
- Workshop detail page (`WorkshopIntro.tsx`): the Workshop's picture, weapon, description,
  prerequisites ("Before you come"), a card per instructor, the sessions, and the register
  controls of 11bis.4. The instructor cards come from the one public read that carries them
  (`GET workshops/slug/:slug`, slice 3.6; `apps/api/src/modules/workshops/instructor-about.ts`):
  per field, what the Workshop says about the instructor, else what a live profile shows; a
  private profile bio never; nothing from a deleted, merged-away or erased profile (577). Whoever
  may open the page reads them, a draft Event's insiders included (575); an instructor who hides
  their Workshops is dropped whole. Anonymising a person renames them on these lines too (578).
- A Workshop's slug (`/e/[eventSlug]/w/[workshopSlug]`) is set when the Workshop is created and
  never changes, so a link already shared keeps working: the update schema has no `slug`, and the
  edit form shows it read-only. The create schema holds it to `SLUG_PATTERN`.
- Anonymous browsing allowed; a booking needs an account or a guest session.

### 11bis.6 Organizer admin

- Admin UI for creating workshops, adding instructors, scheduling sessions.
- A Workshop's short description (its catalogue line, at most 200 characters) and its
  prerequisites (what to know or bring, at most 2000) are plain text, written by the organiser in
  the Workshop form and by the Workshop's instructor from their dashboard (ruling 557); a blank
  box clears the field (`apps/api/src/modules/workshops/workshop-text.ts`).
- About an instructor (rulings 556, 558-560): the person's own profile gives the bio, club and
  photo by default; a Workshop may override any of the three on its instructor line
  (`workshop_instructors.bio`, `affiliation`, `photo_url`), written by the organiser or by that
  instructor. An override is shown even when the profile bio is private: it was written for that
  page. Built in slice 2.6b (`workshop-instructor-details.service.ts`, `…controller.ts`): the
  organiser opens a panel from an instructor saved on the Workshop (564); the instructor writes
  their own line from "My workshops", and a co-instructor is refused; an empty box shows the
  profile's value as a hint, never a private bio to the organiser (563); each door sends only the
  boxes changed since it opened (two writers). Bio 2000 and club line 200 characters
  (`@myclash/types`). The photo is stored in `workshop-assets` at
  `workshop_instructors/<line id>/photo-…` (`workshop-instructor-photo.ts`, the folder an archive
  restore writes too); a replaced or removed photo's file is deleted at once, only when it lies in
  that line's folder (562). Unticking an instructor deletes the line with its details and files,
  after a question asked before any write of the Save (561). Erasure clears the three and deletes
  the files, before the profile forgets the account. The Event archive carries the photo. The
  three columns are closed to the web roles (migration 0260, ruling 565): only the API reads
  them, and the public Workshop page shows them through the app (11bis.5, slice 3.6).
- Drag-drop session scheduler showing Lices + venue rooms in a single timeline. A Workshop may
  run several sessions (operator rulings 515, 524): the drawer lists every Workshop, and a drag
  of one adds a session; a card on the grid is one session, moved by its id; a session the board
  cannot draw (its venue is not on the board) is listed under its Workshop and placed by a drag
  (`workshop-drawer.ts`).
- The board turns a card red, as a warning that refuses nothing, when two Workshops share a room
  at the same time, or when an instructor of the session is somewhere else then (rulings
  553-555): teaching another session (of any Workshop, the same one included), refereeing, or
  fighting, where a fighter is busy for their whole Pool, their whole Swiss phase, and their
  elimination bracket from its first bout until they are out (operator, 2026-11-23: the same rule
  as the fighter's own schedule). The tooltip names the person and the other place ("Longsword
  Open · Elimination", the block's word in the reader's language). The busy times come from
  `GET events/:eventId/workshop-instructor-busy`, from the referee checker's own commitments
  (ADR-016; `instructor-busy.ts`), which hold the same blocks, for the Event's instructors only;
  the overlap is worked out in the page
  (`instructor-clashes.ts`). A session counts with a start and an end and not cancelled, as in
  the checker. A failed read says the fights and refereeing were not checked. ADR-016 is the
  other face: refereeing while teaching is refused on the referee board.
- Roster view per session: seats, waiting list, and refusals (a refusal stays, so the person cannot
  book again; Remove lifts it, ruling 538). From the roster the organiser adds one of the Event's
  people (535) through `POST workshop-sessions/:id/enrollments/:personId`, which waitlists when the
  session is full (536) — or refuses when the Workshop keeps no waiting list (0280) — and refuses a person who is not on the session's Event (404
  `PersonNotInEvent`, `apps/api/src/modules/workshops/workshop-person-on-event.ts`): a booking's
  person has no foreign key, so nothing else ties it to the Event. The roster prints and exports
  as a sign-in sheet (537): seats by name, then the waiting list, refusals left out
  (`roster-sheet.ts`); the print marks whoever is ticked present, the CSV gives the tick's time on
  the Event's clock (542).
- Check-in per session (rulings 539-549, migration 0259). A booking carries `checked_in_at` and
  `check_in_source` (`desk` | `hand` | null; one CHECK: a desk tick always has a time, `hand`
  without one is a tick cleared by hand). Information only: a tick never changes a booking, and a
  seat is enough to rate (539). A seat or a waiting-list place can be ticked, a refusal cannot
  (541). The instructor or a `workshop_lead` ticks from either roster through
  `PUT workshop-sessions/:id/enrollments/:personId/check-in` (`{ present }`); a cancelled session
  takes none (526). The one writer is `apps/api/src/modules/workshops/workshop-check-in.ts`.
  - Auto check-in: `workshops.auto_check_in`, one switch per Workshop on its edit form, off by
    default (540, 543). With it on, the Event's front desk (`event_arrivals`, one row per person
    per Event) ticks the person, at the moment of the tap or scan, in that Workshop's sessions of
    the same day on the Event's clock (544, 546); a booking made later that day is ticked when
    made. A desk undo removes the desk's ticks of the day it is pressed (547). A tap (`hand`) wins
    for good: the desk never writes over it (545). Every desk write names the state it read, so a
    tap or a refusal landing in between keeps its booking out. On a later day the desk offers
    "Arrived today" to someone who arrived on an earlier one (547).
  - Privacy: who was in the room is personal data, like `event_arrivals`. The two columns are left
    out of the public roles' column grant on `workshop_enrollments` (548, the 0205 pattern) and out
    of the Event archive (`TableSpec.personal`, 549); the person's own GDPR export carries them.
- Cancel session → all enrollees notified (push + email).
- A Workshop's message has one door, `POST workshops/:id/notify` (its instructor or a
  `workshop_lead`). With a `sessionId` it reaches that session's seats and waiting list: the
  organiser's "Message the people booked" under a session's roster (operator ruling 530). Without
  one it reaches every session's: the instructor's dashboard. A cancelled session tells nobody: its
  people are left out of a message to the whole Workshop (531), and a message to it alone answers
  409 `WorkshopSessionCancelled`; its roster offers no message (532). Who is told is owned by
  `apps/api/src/modules/workshops/workshop-booked-people.ts`.
- The Event overview of a Workshops-only club (the menu setting of migration 0256, slice 2.7)
  shows Workshops, Sessions, Seats taken and Waitlists in place of the fighter and referee cards,
  and hides the AI question panel, which only answers about Tournaments (ruling 566). The counts
  come with `GET events/:eventId/dashboard-stats` (`workshop-totals.ts`): a cancelled session
  counts nowhere; seats taken are confirmed bookings; the seat total is unknown (the number alone)
  when a live session has no limit, or when no session is live.

---

## 11ter. Push Notifications

### 11ter.1 Scope (v1)

Web Push (VAPID), no native app. Users opt in from their profile screen. Preferences stored in `notification_preferences`.

### 11ter.2 Triggers

| Event                                 | Default lead time | Toggleable |
| ------------------------------------- | ----------------- | ---------- |
| Your match starts                     | 10 min before     | main only  |
| You are next on your piste            | the bout before   | main only  |
| Your refereeing slot starts           | 10 min before     | main only  |
| Your refereeing slot is next          | the bout before   | main only  |
| Your workshop starts                  | 15 min before     | main only  |
| Your referee assignment changed       | immediate         | yes        |
| You no longer referee: you fight then | immediate         | yes        |
| Your exchange correction refused      | immediate         | yes        |
| Workshop you enrolled in cancelled    | immediate         | main only  |
| Workshop you enrolled in moved        | 10 min after      | yes        |
| Your referee duty moved (15 min+)     | 10 min after      | yes        |
| Promoted from waitlist to confirmed   | immediate         | main only  |
| Final results published               | immediate         | yes        |
| Next Swiss round paired               | immediate         | yes        |
| New Event of a followed organiser     | immediate         | yes        |
| Organizer or instructor broadcast     | immediate         | push only  |
| A fighter asks you for a spar         | immediate         | yes        |
| A fighter said yes to your spar       | immediate         | yes        |
| A spar you agreed to was cancelled    | immediate         | yes        |
| The other fighter marked "we sparred" | immediate         | yes        |
| Your spar starts                      | 10 min before     | yes        |
| A fighter sent a safety report        | immediate         | none       |
| A bracket could not fill itself       | immediate         | none       |
| A referee was replaced: he fights     | immediate         | none       |

"yes" = its own switch (`PREFERENCE_TOGGLE_COLUMNS`; the rows about a referee's assignment, a moved duty and a moved Workshop share "Schedule changes", the five FightBook rows share "FightBook")
and the main switch (`enabled`); "main only" = the main switch alone, the lead time being a setting,
not a switch; "push only" = the main switch stops the push, and the broadcast then goes by email.
"none" = the safety report goes to the club's admins, or to the super admins, like any notice: a push
to a phone that is set up, else an email. It passes the main switch (`PASSES_MAIN_SWITCH`, ruling
698): an admin whose main switch is off still gets it, by email, without a buzz. It has no switch of
its own and no names or reason in its text (§11septies.8). The notice of a bracket that could not
fill itself goes the same way (§11sexies.7), and so does that of a referee replaced because he fights
(§11quater.2). Both reach the club's admins through `notifications/event-admins.ts`.
"Your spar starts" (`spar_starting`) is a scheduled notice with preference `fightbook`, by push only
(no email fallback, ruling 746). It is set once, when a Spar with a time becomes agreed, and
re-checked when it fires: a cancelled or finished Spar, or an account that no longer holds the
fighter, drops it (§11septies.10).

### 11ter.3 Implementation

- BullMQ scheduled jobs ("delayed jobs") created when a match/session schedule changes.
- Job picks the user's `push_subscriptions`, sends via `web-push` library with VAPID keys.
- One address that fails does not fail the alert the other phones got (`apps/api/src/workers/push-delivery.ts`). An address the push service calls gone (404 or 410) is removed: the browser turned phone alerts off, or the phone is gone. With no phone rung and none unreachable, the reader has no phone alert set up and the email goes. A push service that cannot be reached removes nothing; when no phone rang at all, the job fails and is reported.
- One push address, one account (operator ruling 238). A browser holds one address whoever is signed in, so it belongs to the account that last turned phone alerts on there: `push_subscriptions.endpoint` is unique (0219), and `POST notifications/me/subscribe` saves in one write that moves the address to its caller. Knowing an address is what lets a signed-in caller take it; an address is a long random URL only its browser holds. web-public keeps the browser and the server in step (`apps/web-public/src/lib/phone-alerts.ts`): a sign-out and a deleted account take the address out of the browser; "Turn off" removes it by the address (`POST notifications/me/unsubscribe`); the settings page asks the server whether the address is the caller's (`POST notifications/me/subscribed`) and says so when nobody could answer; and a personal space runs that check at each visit, taking out of the browser an address that is not the account's. A sign-out from web-admin cannot reach web-public's browser address: the check at the next personal-space visit removes it.
- Offline-tolerant: if a user's device is offline, the push is queued by the OS; delivered on reconnect.
- Off means off (operator ruling 200): a notice whose own switch is off, or any notice while the main switch is off (`enabled=false`), sends neither a push nor an email. There are three exceptions, and each passes the main switch only: a broadcast (an organiser's, or an instructor's to a Workshop), the safety report alert (§11septies.8) and the notice of a bracket that could not fill itself (§11sexies.7). Each still reaches a reader whose main switch is off, by email, when the recipient has an address. The email is the fallback of a reader with no push subscription, never the answer to a switch.
- Every automatic notice is written in French and in English, side by side, French first (operator ruling 202): the API does not know a reader's language. The texts live in the `notices` namespace of `@myclash/i18n`, and `apps/api/src/modules/notifications/notice-texts/notice-texts.ts` is the one module that words a notice. A broadcast is sent as its organiser or instructor typed it.
- Organizers can send event-scoped broadcasts with severity `info`, `warning`, or `alert` to all event Persons, fighters, referees, fighters+referees, Workshop attendees, instructors, or selected Persons. Broadcasts persist in `event_broadcast_notifications` and `event_broadcast_recipients`; claimed users get push first, while unclaimed/no-push recipients receive email fallback.
- A broadcast to referees reaches a referee by his profile (operator ruling 216; `apps/api/src/modules/notifications/broadcast-profile-recipients.ts`). With a roster row in the Event he is a recipient like a Fighter: that row, its holder, its address. With none, he is told through the account that holds his profile, at that account's own address (`account_emails`); his recipient row names no roster row, and the address is not saved with it, because every member of the Event's organisation may read those rows. A referee with no roster row whose profile no account holds is left out of the broadcast and of its count, and logged: nobody can be told.
- A broadcast to the Workshop attendees reaches everyone with a seat or a waiting-list place in a session that still runs, in any Workshop of the Event, a draft one included (operator ruling 533; the rule of a Workshop's own message, `workshop-booked-people.ts`). A broadcast to the instructors reaches everyone tagged as an instructor of the Event (`event_instructors`) and everyone named on one of its Workshops (`workshop_instructors`), each once (ruling 534). Both name a profile, so an instructor is reached as a referee is; one typed as a name only has no profile, is left out, and is counted in the log (`broadcast-workshop-recipients.ts`). Neither audience is narrowed by a `tournamentId`.
- Broadcasts may include `tournamentId` for tournament-scoped fighter/referee targeting. Pool/bracket publish flows use this to open editable "ready" notification drafts without auto-sending.
- The "your workshop starts" alert follows the booking (operator ruling 210).
  `NotificationSchedulerService.scheduleWorkshopSessionStarting` sets it for the account that holds
  the roster row of a confirmed seat (a booking names a roster row, not an account; a guest has no
  account and is told nothing). It runs when an organiser saves the session, and each time a
  booking changes: a confirmed seat, a promotion from the waitlist, a cancellation, a refusal. A
  session that is cancelled or has started sets none, and an alert about a draft Workshop is
  dropped when it fires.
- A moved Workshop session tells its people once, after the moves stop (operator ruling,
  2026-11-09; `apps/api/src/workers/workshop-move-notice.ts`). Each move replaces one pending job per
  account (a confirmed seat or a place on the waitlist), ten minutes out, keeping where the session
  was before the first move; when it fires, it says where the session is then, or sends nothing if
  it is back where it was. A start the clock reads as the first one, after a change of the clocks, says
  the zone's offset ("Sun 1 Nov, 01:50 GMT-5", `sessionWhen`). It follows the "Schedule changes" switch.
- A referee whose bouts move is told once, after the moves stop (operator ruling 1073;
  `apps/api/src/workers/duty-move-notice.ts`). Paul has refereed five bouts of Pool 3, and the last five
  go from 11:30 to 15:00; Zoé's Pool 5 goes from 14:00 to 16:00. At 11:10 Paul reads "Your duty in
  Longsword Open · Pool 3 (Table) now continues at 15:00." and Zoé "… now starts at 16:00.", French
  first; with the day when it is not today's or not the old one's, with the zone's offset when the
  clock reads the old start (a change of the clocks: "now starts at 01:50 GMT-5." for a move from
  01:50 of summer time, the review of slice S8, as a moved Workshop says it), and "was moved. Its new
  time is not set yet." when no bout of it has a time. The retime's seam asks it for the locked duties of the moved
  bouts, BEFORE it sets their alerts again (`MatchAlertRefresherService.refreshDuties`): no caller
  knows. The queue holds one message per duty and referee (`dutyAlertKey`), ten minutes after the
  last move and never later than ten minutes before the new start, or than the referee's own lead
  when it is longer, so that it never comes after his reminder (review n1), with where the bouts were before
  the first move and where the last retime left them. "Before" is read from the queue: the message
  that waits, else where the last one, kept a day, told the bouts were (one dropped or failed told
  nobody: its own "before" stands, so small moves that add up to 15 minutes are told), else the
  duty's own "starting soon" alert, newer when a lock set it since. Nothing held, nothing is told: the first time a Pool is placed is no move. When
  it fires, the duty is read again (`dutyAsItStands`), and what it found stays with the job: only the
  bouts still to come count, by the rule of the reminder (`schedule/duty-moves.ts`, 15 minutes or
  more, earlier or later), and a start ten minutes gone is no news. It goes to the account that holds
  the referee's profile, under "Schedule changes", push first, else the account's own address; not to
  the followers; only while the duty is locked, in a public Tournament of an Event that is not a TEST
  Event (as a moved Workshop's). A plan unlocked when it fires sends nothing, and a move made while
  unlocked queues nothing: the next lock asks it of each duty it tells, by the same rule, before it
  sets the alerts again (`RefereeLockService.tell`, the review of slice S8). Marie unlocks, moves
  Pool 5 from 14:00 to 16:00 and locks again: ten minutes later Zoé reads "… now starts at 16:00.".
  The lock message ("Your referee assignment has been updated.") names no time, so it does not take
  the moved message's place: a duty whose rows changed AND whose start moved by 15 minutes or more
  from what its referee was told gets both, the moved one at its own rule (ten minutes, or sooner near
  the start), and a moved message that still waits is kept. One whose rows changed and whose start
  did not move by 15 minutes gets the lock message alone. Named, not closed: a referee with no alert held (main switch off, a lock after the
  start, a memory older than a day) is not told; a retime at the instant it is being sent cannot
  replace it, and the next one tells the new time; a message skipped because the referee's "Schedule
  changes" switch is off is answered `sent` by the worker (`process` answers `sent` once `deliver` ran,
  whatever it reached; only the removal of the reminder reads what it reached), so the
  memory of the move counts it as told, and a later move is measured from where it would have said
  the bouts were. As ruled (operator ruling 1074, 2026-12-22): a duty that has not started keeps
  ruling 221: its "starts soon" is set again for each new start, a small nudge right after a moved
  message too, and rings for it; only a referee at work is spared such a nudge (`dutyMoved`).
- A moved or cancelled Workshop session tells nobody when the Workshop is a draft, or its Event
  is a draft or a TEST Event (operator rulings, 2026-11-09; `isWorkshopNews` in
  `apps/api/src/modules/workshops/workshop-visibility.ts`). Unlike "starting soon" (ruling 185),
  a rehearsal's changes are not news.
- A Fighter's "your match starts" reads her piste when it fires (rulings 1701, 1702, 1708;
  `apps/api/src/workers/alert-at-piste.ts`). Alice's bout is planned at 11:00 on Piste 2, and her phone is
  to ring at 10:50. On a piste that is on time she reads the words that were queued. On a late one she
  reads "Piste 2 is running late: 3 bouts before yours. We will tell you when you are next.". When her
  bout is being fought or is over, nothing is sent. The rules are one pure module (`piste-queue.ts`), fed
  by `read-piste-queue.ts`: the bouts of the piste on that day of the Event, in public Tournaments, voided
  ones and the ones a completed Tournament left unfought left out, in the order of `compareLiceMatchOrder`. Late = two or more bouts
  before hers are not over although their planned start is 3 minutes gone or more: one of them may be
  in play, so the other is overdue. A bout that was skipped, or left paused, stops counting once two later
  bouts have a `started_at`, which only the clock's Start writes. A piste that cannot be read fails the
  job. The job stays in the queue for a day after it fired, with what it told (`told`).
- "You are next on Piste 2" (rulings 1701, 1705 to 1708; `apps/api/src/workers/next-on-piste.service.ts`)
  goes to a Fighter when the bout before hers starts, or ends with no start (a forfeit, a result typed by
  hand). One step does it, `NextOnPisteService`. It is called each time a piste moves on, by the three owners
  of what moves one: `ClockService`, where a bout starts; `MatchCompletionService`, for every
  way a bout ends, a void and the bouts of a Fighter or team who goes out included, and for a bout put back
  or reset;
  `MatchAlertRefresherService`, for a bout that is moved or whose Fighter has just become known. It does not
  ask what happened: it reads the piste as it stands (`nextUp`), so a call too many sends nothing twice. It never fails its caller, and none of
  them waits for it (hard rule 3). A Halt, a
  Resume and a Reopen do not call it: they make nobody next, and a bout has a Halt and a Resume at every hit.
  - The message waits 15 seconds, then the piste is read once more (`alert-at-piste.ts`): a pad back from
    offline sends its presses one by one, and a bout that has started since calls nobody. It is a phone
    alert only, under the main switch.
  - One phone rings once on a piste that is on time: who read "starts soon" is not told again while the
    plan holds (3 minutes past her start), and a planned alert says nothing to who was told "next"
    (`next-told.ts`). On a late piste she gets both.
  - A piste begins its day with a Start, or when its first planned start comes, not with a bout that is over:
    a Fighter marked absent at 08:00 forfeits her bouts at once. After a planned break (more than 30 minutes
    between two neighbours), or with nobody on the piste and more than 30 minutes to go, the message is held:
    only who read "your piste is late, we will tell you" is told.
  - A bout that was told "next" and goes to another piste, or more than 30 minutes later than what was told,
    starts again: its planned alert rings, and "You are next" can come again.
  - Named, not closed. With two worker processes both alerts can ring in one minute. On a late piste where one bout is skipped, the Fighters of the two bouts fought next read that it is late, and
    no "next": the skipped bout still counts until both have started (ruling 1708). When the organiser shifts
    the plan by about 20 minutes or more, the bout in play keeps its old time, and the gap to the next one
    reads as a planned break: that one bout gets its planned alert, and no "next". A pad that needs more than 15 seconds to send one bout again calls the next one's Fighters, though it was fought. A piste that runs past midnight reads the new day's bouts: one planned before midnight gets its planned alert, and no "next". An account with no phone set up counts as told. The piste a moved bout
    LEFT is not looked at: its next Start or End is. A planned alert that rang for nobody (the bout was over at its minute, and was put back since) is made up for by "You are next", but for the first bout of the day. Results of a piste run on
    paper, typed in one go afterwards, can call people to bouts already fought. A team's bout alerts nobody,
    as before.
- A follower of a Fighter reads the same two things, with her name (ruling 1701): "Léa Martin fights later
  than planned: Piste 2 is running late, 3 bouts before. We will tell you when it is their turn.", then "Léa
  Martin is next on Piste 2: LSW-P4-M04.". One table holds both readers (`apps/api/src/workers/piste-alerts.ts`),
  and one set of rules serves them. The follow's own switch decides, read again as each message fires. A
  follower is told although the Fighter is fighting on that piste. His planned alert stays in the queue for a
  day too, so a name that arrives on the other side looks at what it answered: one that was sent is not set
  again. A tap on a switch removes what still waits, and keeps what he was told once the bout's time has come;
  before it, his planned alert is set again and rings again, as it did before. Named, not closed: he
  follows both Fighters and unfollows the one the message names in the 15 seconds before it goes.
- A referee's duty follows its piste too, until it starts (ruling 1703; `apps/api/src/workers/duty-at-piste.ts`).
  A duty on a Pool, a Swiss round or a bracket bout opens with its earliest placed bout that waits. At his
  planned minute Paul reads "Table starts later than planned: Piste 2 is running late, 3 bouts before. We will
  tell you when it is next.", and "Table is next on Piste 2." when the bout before starts. His followers read
  the same with his name. Only while the duty is locked. He is told nothing while he works on that piste already (ruling 1709): he
  referees the bout in play there, or the last one somebody came to (`wasAttended`), ended less than 30
  minutes ago with no planned break since. The ring held back answers `dropped`; when he has left since, "next"
  tells him. His followers are told all the same. A duty that has begun keeps its own rules (below), but a planned
  alert is silent when "next" told of the bouts that are left, and they have not moved since (ruling 1073);
  and one whose bouts have all begun is not sent. A bout forfeited from afar, more than 30 minutes before its time and with no Start, begins no duty here
  (`DutyStart.begun`), though it does for the rules below. Named, not closed: a bout left paused keeps its
  referee "there". A late message, and an alert "next" took the place of, count as told for
  that start: a second lock rings nobody. The message that his duty moved, when it took the reminder's place,
  counts as "starts soon". A duty on a piste alone reads no queue. A lock makes no step.
- A timed alert is checked when it FIRES, because what was true when it was queued may not be any
  more. Its bout, duty or Workshop must be public (`apps/api/src/workers/alert-visibility.ts`: a
  draft's alert is dropped, and so is a cancelled Workshop session's). And it must still be
  wanted (`apps/api/src/workers/alert-still-wanted.ts`, operator ruling 213): a follower's alert
  needs a saved follow of that account with its switch on, the alert of a booked Workshop a
  confirmed seat on a roster row the account holds, a Fighter's own bout alert a roster row of that
  bout held by the account. A dropped alert is logged with its reason. This silences an alert left
  behind when a follow, a booking or a roster row's holder changed. It sets none: a new holder gets
  his alert at the next retime. A referee duty's alert, his own or a follower's, rings only while
  the duty is locked (operator ruling 220): unlocking the referee board sends nothing and removes
  no alert, each one is dropped at its minute while the board is unlocked, and the next lock sets
  them again. The holder of the referee's profile is not asked again.
- The notice of a new Event is mailed to each follower's own account address (operator ruling
  215), never a roster row's: a follower of an organiser may be on no roster. The worker mails only
  a follower who has no push subscription; the others get a push, and a follower who switched this
  notice off gets neither (ruling 200). The addresses of all the followers are read in one call, `account_emails` (migration 0217, the service role only;
  `apps/api/src/modules/notifications/account-emails.ts`). A read that fails is logged and the
  notice goes out with no address: the phones are told, and the followers who would have been
  mailed are not. An Event is announced once, so they are never told.
- **Scheduling alone is not enough.** A delayed job carries the time the schedule had when it was
  enqueued, so every subsequent reschedule leaves a stale alert in the queue.
  `apps/api/src/modules/notifications/match-alert-refresher.service.ts` is the reconciliation half:
  it re-derives the alerts a match should have and drops the ones it should not. Anything that
  moves a match in time has to go through it. It serves three families: the Fighters' own alerts,
  their followers', and the referees' duties. A duty starts at the earliest placed bout it covers,
  so the locked duties of the moved bouts (`apps/api/src/modules/notifications/duties-of-bouts.ts`)
  get their referee's alert and his followers' set again, in set-based reads: a crew on a Swiss
  round or a bracket is one duty per bout and role. A bout that is DELETED from a Pool that stays
  moves that Pool's duties too, and cannot be named any more: the Pool is named instead
  (`refreshPools`), by the two writes that do it, a Pool member added or removed and a
  force-deleted Fighter. A bout created with a time goes through the same seam as a moved one. A bout
  placed before its Fighters are known has nobody to remind: the worker's check of new names sends it
  through the seam again when they arrive (`referees/name-arrivals.service.ts`).
- A duty alert that has rung does not ring again for the same start (operator ruling 221,
  `apps/api/src/workers/duty-alert-rings.ts`). The two duty kinds stay in the queue for a day
  after they complete, with the start and the bouts they were set for and what the worker answered
  (`sent`, or `dropped` by the fire-time check). The queue holds one alert per duty and reader, under
  the unit, the role and the person (`dutyAlertKey`), whatever rows hold the duty. At every door (the
  lock, a retime, a change of a follow, a swap) one rule decides. An alert rings before the duty's
  earliest bout that still waits; one whose time has passed is not set. One that fired for this same
  start keeps that record and gets none. So does a duty under way whose bouts that record knows: the
  referee is at work. The record holds when each of them was: when the bouts still to come moved by 15
  minutes or more since, earlier or later, it rings again before the new time (ruling 1073,
  `schedule/duty-moves.ts`); a bout that simply ended is no move. Any other is set, a duty under way that holds a new bout too, and rings at once
  when its minute has passed. A dropped alert rang for nobody, so the next door sets it again. So did a failed one
  (operator ruling 237): a job fails before any phone rings, or when no phone could be reached.
- One ring, not two (the review of slice S8, after ruling 1073), by ONE rule, for a duty under way or
  not: a reminder whose minute has come still rings at once (a final placed at 13:55 for 14:00), unless
  the message that its duty moved is due within a minute of it, for the same start, and reached its
  referee: the worker then removes the reminder (`inPlaceOfTheReminder`). Paul at work, his Pool late,
  bouts 4 to 10 shifted at 11:20 by 16 minutes to 11:22, reads the message and nothing else; with
  "Schedule changes" switched off, the message reaches nobody, and he hears the reminder. Zoé, given a
  Pool under way three minutes before her bout, has no message, and hears the reminder (review m1,
  m2). One due later still rings: told at 11:10 that Pool 5 now starts at 16:00,
  Zoé is called at 15:50. The referee's own alert then reads as told the alert that rang, or a message
  sent since at or after the alert's minute for the start it told (`toldOf`). A message queued again
  after one was sent carries what that one told (`messageTold`): Paul, told at 11:20 that his duty
  continues at 11:22, hears nothing of a 3-minute shift at 11:23 (review M1). The followers', who get
  no message, read their own record only.

---

## 11quater. Pool Population & Referee Assignment

This is a v1 feature. The organizer admin gets two assistant tools — pool populator and referee assigner — both **constraint-driven and configurable**, both producing **assignments + a feasibility report** so the organizer always knows what worked, what failed, and why.

### 11quater.1 Pool Populator

`POST /api/v1/tournaments/:tournamentId/generate-pools` fills the Pools
(`generatePools`, `apps/api/src/modules/phases/phases.service.ts`). The route is in
`BoutWritesController` (`apps/api/src/modules/bout-writes/`): after the write, it follows the
out entrants of the Tournament and answers `outFollowFailed` (§5.2, "Every writer of Pool bouts
follows the out entrants"). It deals the fighters into
the Pools in a snake by seed (`snakeSeed`, `packages/rules/src/scheduling/snake-seeding.ts`), then
moves those the rules below ask for (`drawPools`, `draw-pools.ts` beside it). **Clubs come first**
(operator, 2026-12-25): two fighters of one club share a Pool only when no draw avoids it. Each Pool
holds one fighter of each level (a row of the snake: in four Pools the four strongest are the first). Both
always hold together, in any field: the file's header says why. Then the Pools' average HEMA Ratings
come closer, by exchanges that keep the two. The request can turn clubs or averages off. The seed says in
which order fighters are placed and Pools compared, so another seed may give another draw, as good. The same
entries and seed give the same Pools.
The cost report is stored on the phase and returned with the Pools; no screen shows it. There is
no `/pool-populator` page and no live cost recomputation on drag.

**Pools of teams** (team Tournaments, rulings 971 and 1109;
`apps/api/src/modules/phases/team-pool-draw.ts`). A team has no club, so there is no local search.
The request names a `teamSpread`. By `seed`, the teams are dealt in a snake in seed order. By
`rating`, they are dealt in a snake in rating order: the highest first, a team with no rating
last, ties and the unrated in seed order (`byRatingThenSeed`). By `random`, they are shuffled with
`mulberry32(drawSeed)` and then dealt in a snake. The request may send the draw seed as `seed`.
When it sends none, the server draws one (`crypto.randomInt`). The phase's `config_json` stores
the spread and the draw seed, so the same seed gives the same draw again. A draw by rating stores
no rating: the ratings change with each sync. A field the Tournament's kind refuses is a 400 with
`code` `entrant_kind_field` and the `field`: `teamSpread` on an individual Tournament; on a team
Tournament no `teamSpread`, a club or skill switch (`enforceSchoolSeparation`,
`enforceSkillBalance`), or a `seed` with a spread by seed or by rating.

A team's rating (ruling 1109, `apps/api/src/modules/teams/team-rating.ts`) is the average weighted
HEMA rating of its rated Slot holders, read through the one roster reader (`teamRostersOf`) and
`resolveWeightedRatings` by the Tournament's weapon. A Reserve, a seat with nobody named and a
Slot holder with no rating do not count. A team with no rated Slot holder has no rating. No weapon
rates nobody, so the order is seed order, as for Fighters. The draw keeps its own team read: a team
the roster read does not return is unrated, never dropped. Both reads, and the Fighter path's
Registration reads, are paged by id (`apps/api/src/modules/phases/entrant-reads.ts`); a refused
page fails the draw through `databaseFailed` (§14.2). A refused read of the Tournament's weapon
fails it too, never "no weapon". A team
seat, in a Pool or waiting for one, carries the team's rating (`poolSeatOf`, `hemaWeightedRating`).
The Pools page offers "By rating" for a team Tournament and shows the badge to one decimal, titled
"Average HEMA rating of the named seat-holders" (ruling 1134); a team with no rating shows none.
The assistant, the chat and Claude's `draft_pools` take the spread `rating` as well, and the
readable draft names the spread.

**Seating by hand.** `POST pools/:poolId/members` takes exactly one of `{ registrationId }` (an
individual Tournament's Pool) or `{ teamId }` (a team Tournament's Pool). The other kind is a 409
with `details.reason` `entrant_kind_mismatch`. `DELETE pools/:poolId/members/:entrantId` takes the
seat back by its side key: the Registration id, or the team id. The screens say each refusal in
the reader's language (`apps/web-admin/src/lib/named-refusal.ts`). Both routes are in
`BoutWritesController`, and `POST phases/:phaseId/matches` (a bout made by hand) is in
`BoutWritesMatchesController`. A bout made by hand in a pool round not drawn yet is refused 409
`round_not_drawn`, one in a Pool phase with no `poolId` 400 `bout_needs_its_pool`, and the void of
a Pool bout with nobody in it 409 `round_not_drawn` too (below, "Pool rounds 2 and 3"). Each follows the out entrants of the Tournament after its write,
as Generate Pools does, and answers `outFollowFailed`.

Generate Pools refuses a Tournament that already has a Pool phase, unless `?force=true`. Generate
Bracket does the same for a bracket of either type, and Add Pool adds to the Pool phase
it finds, or makes one. The question "does this Tournament have its Pools (or its bracket) yet" has
one owner, `existingPhase` (`phases/existing-phase.ts`), which Claude's `draft_pools` and
`draft_bracket` ask too (§28.5d). It fails CLOSED: a read error throws (a 5xx), and nothing is
written. Read as "none", a database blip would let Generate Pools write a second Pool phase beside
the first. Two Generate Pools at the same moment (two drafts applied at once) can both read "none";
the second write waits for the first, then is refused by `phases_one_pool_phase_per_round` (0313),
one Pool phase per Tournament and round. Two Generate Bracket do the same: the second write waits, then
finds the first's bracket (`exists`, 0351).

**All the Pools or none** (ruling 1083, `generate_pools`, migrations 0348 and 0352). Marie presses "Generate
Pools" for 40 people in 8 Pools and the database is lost at Pool 4. Nothing was written, and she
presses again. The phase, every Pool, seat and bout, the numbers of the prepared rounds after it and,
on a forced redraw, the delete of the old Pools are one transaction, called once
(`phases/pool-rounds/generate-pools-write.ts`). The API decides who sits where and who meets whom;
the function writes it.

- **The order.** Every refusal and read comes first, then the count of the fought bouts (counted by
  the database, not by reading the rows), then the correction requests that wait on the old
  bouts. The write counts the fought bouts again under its locks: a bout that starts in between is
  refused with the new count (`scored_bouts_would_be_discarded`), never deleted unseen. The requests
  are recorded and who asked is told only once the write is done (rulings 276, 277).
- **The history line and a lost answer** (ruling 1088, 0352) are the bracket's, below: the write inserts
  `phase.pools_regenerated` itself, with the same fields; the API makes the id of the new phase and sends the
  same call again when nobody answered it, and the second `done` reads the Pools back. When every try is
  lost, one thing more is left undone: the new bouts of an entrant who is out are not forfeited (§5.2).
- **The locks**, in one order: the Tournament's pool-round lock, the Tournament's row, the old phase,
  its bouts by id, the teams to seat by id. A save of the rules or of a list of teams, a reserve's
  seat, a draw and an Armoury call each take theirs in the same order, so the redraw waits and none
  deadlocks (the header of 0348 names each, and what is left).
- **Somebody else was first.** A forced redraw whose old Pools were replaced meanwhile, or a write
  Postgres ended in a deadlock, is refused 409 `pools_changed_meanwhile`: nothing was changed. The
  Pools page says so in EN and FR and shows the Pools as they now are; the assistant's Apply says so
  too. A later round drawn meanwhile is `later_round_drawn`. An unforced press while the Pools
  stand, or one that comes second, is `pool_phase_exists`: the page asks to overwrite them, by that code
  alone, and the assistant's Apply says that they were not changed.

**The whole bracket or nothing** (ruling 1087, `generate_bracket`, migration 0351). Marie presses
"Generate bracket" and the database is lost while the bouts are written. Nothing was written, and she
presses again. The phase, every slot, one Match for each slot that is fought, the bronze slot's id in the
settings and, on a forced redraw, the delete of the old bracket are one transaction, called once
(`phases/generate-bracket-write.ts`). The API makes the slots (`newSlots`): it decides who meets whom,
which slot has a Match and which one is the bronze match; the function holds no rule of a bracket, and
refuses a slot without one of its keys.

**The medal Matches say so** (ruling 44, migration 0358). `bracketBoutLabel`
(`phases/bracket-bout-label.ts`) is the one writer of a bracket Match's label: `F` for the one that decides
gold (the final, a grand final and its reset, or the winners final when the losers bracket plays for bronze),
`BRONZE` for the one that decides bronze, else the place in the round. `isMedalMatchLabel` reads it, so the
Finals rules (time, rounds, level steps, duels) and the finals rate of the referee's pay reach them. The code
on the screens is unchanged (`LSW-B-F-M1`, `formatRoundCode`). The HEMA Ratings file names every round from
its place in the bracket (`hemaRatingsRound`). A bracket drawn before 0358 keeps its old labels until it is
drawn again.

- **The order** is the Pools': every refusal and read, the count of the fought bouts, the correction
  requests that wait, then the write, which counts again under its locks. Then the requests: recorded, and
  who asked is told. A redraw that is refused, or that fails before the write is done, tells nobody.
- **The history line is the write's own** (ruling 1088). `phase.bracket_regenerated` (who pressed, how many
  bouts went, how many of them were played) is inserted by `generate_bracket`, in its transaction: it stands
  exactly when the redraw does. A line that cannot be written stops the redraw. A first press writes none.
- **The answer lost** (ruling 1088), for the bracket and the Pools alike. The connection can drop after the
  database wrote and before the API reads `done`; PostgREST answers a cut at the commit as a 400 with an
  empty code. So the API makes the id of the new phase, and sends the same call again when nobody answered it
  (`phases/call-until-answered.ts`): four times more at most, after 1, 3, 6 and 8 seconds. The function finds
  the phase of that id under its first lock and answers `done` with nothing written, so the requests are
  recorded and told once. A refusal, a deadlock or a statement ended by its time limit is an answer: never
  sent again. The draw of a pool round has the same cure, with an id of its own (below, "Pool rounds 2 and 3").
- **What the tries cover**, measured with ten warm connections in PostgREST. The connection of the write cut
  alone: the second try is answered, after a second. All ten cut at once, or the database restarted:
  PostgREST waits 1, 2, 4, then 8 seconds, is back after 16, and the fifth try is answered, after 18 (10 runs
  of 10). The same cut again soon after a first one: PostgREST waits longer each time, is back after 20 to 45
  seconds, and every try is lost (3 runs of 3).
- **What stays open**, named:
  - The API stops between the save and the telling, or every try is lost. The history line stands, but the
    requests have no line of their own and who asked is not told, and the new Matches do not take a rules
    change of that moment. The last can happen after a second `done` too: PostgREST finds its connections
    dead one by one, and the re-stamp, which is only logged, can meet the next.
  - Between two tries somebody deletes or replaces what was just made: the second call is refused, or writes a
    first press again.
  - A request filed during the tries goes untold; one answered in Review during them is told twice.
- **The locks**: the Tournament's row, the old bracket, its bouts by id. A second press waits on the first
  and finds its bracket: no page could repair two. The Tournament's row is held FOR NO KEY UPDATE, so a card
  given on a pad, which names the Tournament, does not wait (hard rule 3). The header of 0351 names what can
  still end in a deadlock: a referee swap, and the programme placed, timed again or cleared.
- **The refusals**, all 409. `bracket_exists`: an unforced press while a bracket stands. The Bracket page
  asks to overwrite it, by that code alone. `bracket_changed_meanwhile`: the bracket was replaced
  meanwhile, or Postgres ended the write in a deadlock. Nothing was changed, and the page says so in EN and
  FR. The assistant's Apply and Claude's say both too, each in its own words: the bracket was not changed. `scored_bouts_would_be_discarded`: the counted refusal.
- **A fault after the write.** The answer is the bracket read back, and that read can fail: the bracket is
  there, and the page says that the generation failed. So the page reads the bracket again after every
  refusal and every fault, and shows it under the message. The same when the answer of the write was lost.

**Pool rounds 2 and 3** (S2 part 2, ADR-023). Generate Pools makes round 1. A later round is
**prepared**, then **drawn** (`POST tournaments/:id/pool-rounds/:round/prepare` and `…/draw`,
`phases/pool-rounds/`):

- **Prepare** (`prepare_pool_round`, 0315) makes the round's Pools and their bouts with nobody in
  them, sized for the Fighters who will go on: the cut, or everyone of the round before. The bouts
  carry the pistes, the times and the referees before anybody knows who fights. On a round not drawn a
  seat edit, a bout made by hand and the void of a bout with nobody in it are refused
  (`round_not_drawn`, one owner: `refuseUndrawnRound`): the draw would put others in the place of the
  bout made by hand, or give two Fighters a bout already voided. A bout made by hand in a Pool phase names a Pool of that
  phase (400 `bout_needs_its_pool`). Pools of a prepared round are numbered again after every
  write of the rounds before (`renumber_prepared_rounds`), and not once a later round is drawn
  (`later_round_drawn`).
- **Who goes on** (`roundCut`, over `whoGoesOn` in `@myclash/rules/results`) reads the ranking after
  the round before (§7.5). Overall: the best of all its Pools. By Pool place: every winner, then
  every second, and so on; a place with too few seats gives them to its best by the ranking
  (decision 49, the bracket's rule too). A Fighter withdrawn or disqualified keeps her rank and does
  not go on. A tie at the last place that goes on waits for the organiser's pick (`tiePicks`; 409
  `tie_at_cut`, `tie_pick_stale`): the alphabet never decides.
- **With levels** who goes on is one owner, `stepField` (`@myclash/rules/results`, through
  `roundCut`): it reads the step in parts, each `whoGoesOn` over the whole order with every Fighter
  outside the part's set out. The Upper level first (by the way back of the round before: the
  Upper Fighters alone, both levels by their seats, or the common order), then the next round's
  Lower level from those left. Each part has its own tie line: `tiePicks` holds one pick per part,
  and the 409 names the waiting part's ties, so Marie picks line by line. The cut lines and the
  bracket take the order and never wait (`wait: false`). Prepare and Draw size and draw each
  level apart (`lower` sizes, `drawTier`); a round with levels refuses Add Pool (`round_has_tiers`)
  and a draw on Pools prepared without levels (`round_tiers_not_prepared`). `write_pool_round`
  refuses a Pool or bout id that is not the round's own (0319).
- **Draw** (`write_pool_round`, 0315) locks the round, refuses a round drawn already or whose round
  before has a bout left (`round_not_over`), and writes every seat and every name into the prepared
  bouts in one transaction, or nothing. Pools, pistes, times and referees stay. With nothing
  prepared it prepares first; a field that changed since adds or removes seats and bouts, the last
  Pools first, and never makes a Pool of one: a field smaller than the Pools prepared fills fewer
  of them, so every Fighter who goes on has a seat, but one alone in the Lower level: she keeps her
  place and has no Pool. A draw that would leave the round, or its Upper level, without a Pool is
  refused before any write (`draw_leaves_no_pool`): a round with no bout is never over, so the step
  after it would never open, and a Fighter alone in the Upper level would be out with no word of it.
  The new Pools are made **balanced** (the ranking snaked over the Pools) or **by
  strength** (filled from the top), then Fighters are swapped to part clubs and pairs that already
  met (`drawRound`, `packages/rules/src/scheduling/round-draw.ts`: `localSearch` with a cost for a
  pair that met and for a Fighter away from her home row, then every swap that still lowers the
  cost). It never refuses; the Pools page names the repeated bouts left. A new draw over fought
  bouts asks the owner's counted confirmation, as Generate Pools does. At the draw each Fighter
  with an account is told her Pool, piste and time, or her place (`pool-round-notice.ts`).
- **The draw's history line and a lost answer** (ruling 1089, 0353), first draw or "Draw round 2 again".
  `write_pool_round` inserts `phase.pool_round_drawn` itself (who pressed, the round, whether it was
  drawn before, what was drawn): the line stands exactly when the draw does, and one that cannot be
  written stops the draw. A draw makes no new phase that could name the call, so the API makes an id for
  the write, one for each plan, and the draw stores it in `config_json.drawWrite`, beside `draw`. When
  nobody answered, the same call is sent again (`callUntilAnswered`, above): the function finds its id
  under the locks and answers `done` with nothing written. So the requests that went with the old bouts
  are recorded and told, the rules stamped, the Fighters told and the bouts of an entrant who is out
  forfeited, once. A preparation is sent once: it tells nobody, and preparing again repairs it. What stays
  open is the bracket's list, but that a draw never writes again after a round deleted between two tries:
  it answers a failure. When every try is lost, two things more are left undone: the Fighters are not
  told their new Pool, and the new bouts of an entrant who is out are not forfeited. The Pools page reads
  the round again whatever the answer, before the question about fought bouts too, and shows it under the
  message.
- **A late answer on the Pools page** (ruling 1089; `_rounds/useShownView.ts`). A draw or a Generate can
  be answered 18 seconds after the press, and Marie may have opened another round or Tournament by then.
  A read is painted only over the Tournament and the round it was made for; of two reads of one view, the
  one that started later wins, and one that fails drops nothing. A message about the view she left names
  it ("Longsword · Round 2: …"), and a question of that view is not asked: she is told to press the button
  again, since her yes would go to the Tournament now shown. The warning that a draw outgrows its
  programme block waits on its own round.
- **After the draw** the Pools page compares the round with the ranking at each read
  (`roundAgreement`): a round 1 result corrected meanwhile shows "no longer agrees", and nobody
  moves until a new draw. Until a Fighter's first bout of the round starts, and while the round is
  not over, **Replace** on her seat gives it to the next Fighter of the ranking still in who fought
  the round before (`replace_pool_seat`, 0316 and 0318, under the phase's lock): same bouts,
  pistes, times and referees. A round over answers `seat_round_over`: its results may already have
  filled a bracket or drawn the next round. With levels, a seat left in the Upper level goes to
  the best Lower Fighter if none of her Lower bouts has started, and her Lower seat to the best
  Fighter who went home: two seats in one click (`move_up_pool_seat`, 0321, which rolls both back
  if the second fails; audit `pool.seat_moved_up`; decision 59).
- **The checks** (slice S7, ruling 1062.1). `BoutWritesService.checkPrepareRound` and
  `checkDrawRound` answer what a prepare or a draw would do, or its refusal, with no write and no
  database function (`PrepareRoundService.checkPrepare`, `DrawRoundService.checkDraw`, types in
  `round-checks.ts`): the write runs the same plan, so the two cannot disagree. Each says the
  Pools as the write leaves them (number, name, seats, level) and what it costs
  (`RoundLosses`): the Pools that go, named as they are before the write and with their level; the
  bouts that go and had a time or a piste; the referee duties still standing on the Pools and bouts
  that go (`dutiesGone`, one count by the database in pieces of 200 ids; a duty on a bout whose
  names a new draw changes moves with it); the new bouts, which have none; and whether a prepared
  later round takes new numbers. A draw's check also names who goes on, per level, as the ranking
  has them, and whether another of the round before has that name. Claude's two drafts of §28.5j
  are built on them.
- **One lock per Tournament.** `write_pool_round`, `renumber_prepared_rounds` (0318) and
  `generate_pools` (0348) take an advisory lock of the Tournament's pool rounds before any row, so two
  round writes queue and never deadlock: round 1 is never made again under a round 2 being drawn. A round stands on the round before: a Pool of round 3 is refused while round 2 has none,
  and a round's last Pool is not deleted while a later round exists (`round-locks.ts`). The only
  Upper Pool of a drawn round is not deleted while a Lower Pool stays (`last_upper_pool`,
  `last-upper-pool.ts`): the round is drawn again, or deleted whole. Its words say what shuts once
  a bout of the round has started (a Lower one; this Pool's own lock refuses first): the round is
  not deleted (`assertPoolPhaseEditable`), and only the organisation's owner draws it again, losing
  the fought bouts (`assertOwnerDiscards`).

See `berger.ts` for the round construction and the pool match labels.

### 11quater.2 Referee Assignment

The hardest piece.

**A role IS a `referee_skills.id` — there is no fixed set of three.** Migration `0041` introduced
the `referee_skills` table and `0042_referee_qualifications_role_open.sql:6` dropped the `CHECK`
that had pinned `role` to three literals, so a federation can define its own. `0060_staffing_slot_config.sql`
then replaced the hard-coded trio with a **config-driven slot list**: each `(tournament, phase_type)`
carries 1..6 slots, each slot allowing one or more skill ids. `StaffingService.getResolvedConfig`
resolves in three steps:

1. `tournament_slot_config` rows for `(tournament, phase_type)`
2. `event_slot_config_default` rows for `(event, phase_type)`
3. a hard-coded floor of three slots — `arbitre_declarant`, `arbitre_assesseur`, `arbitre_table`

Step 3 is why the legacy trio still appears everywhere: it is the fallback for events that never
open the Staffing tab, not the model. Anything that assumes exactly three roles is reading the
floor and mistaking it for the rule.

| Floor role (canonical code) | French display    | English gloss                            |
| --------------------------- | ----------------- | ---------------------------------------- |
| `arbitre_declarant`         | Arbitre déclarant | Lead/Director referee                    |
| `arbitre_assesseur`         | Arbitre assesseur | Assessor referee                         |
| `arbitre_table`             | Arbitre de table  | Table referee (timing/scoring oversight) |

A user has zero or more `referee_qualifications` rows per event, each naming a skill id. `rating=5`
is highly trusted; `rating=1` is novice. `referee_assignments.role` also stores a skill id, which is
why `0060` needed no data migration.

**One crew, role by role** (slice S8, rulings 1064, 1068, 1072). A duty is stored in one of two ways: one
row on a whole Pool, or one row per bout (a Swiss round and a bracket bout are always written bout by
bout). Who referees a bout is read role by role: the bout's row of the role, else its Pool's, else its
piste's (`winningAssignmentRows`, `matches/resolve-match-referees.ts`, which every screen and the pad
use). So a bout given to somebody else changes one role of one bout.

- **A place** of a unit (`referees/unit-places.ts`) may take several roles, and may be shared: Paul has
  three bouts, Marc the seven others. The board says who holds it and on how many bouts. "Assign" on a place
  held on some of its bouts asks which ones: the empty bouts, where nobody is replaced, or the whole.
- **The writes** are database functions, one transaction each, under the Event's duties lock (0312):
  `write_referee_role` and `take_off_referees` (`0336`), `replace_auto_referees` (`0338`),
  `remove_event_referee` (`0339`). Each refuses while the board is locked (off the list, only for somebody
  who holds a duty), and answers a word, never an error, for a refusal (`referee-role-writes.ts`, `off-the-list.ts`).
- **A bout that has started or ended keeps the referee it had** when a whole Pool or round is given to
  somebody else, cleared, or taken off with its person. When that is all there is, 409
  `referee_duty_started`. One bout is corrected on its own (`setBoutRole`), fought or not: on the Pools and
  bracket pages, and in the list of bouts of the Swiss page (ruling 1070). It refuses a role that no place
  of the bout's unit takes (409 `referee_no_place`, the review of slice S8), as the judging of a bout does
  for Claude's preview of a swap; a clear passes.
- **Three doors give a role on a whole Pool**, and `AssignmentBoardService.setPoolRole` owns them: the
  Pools page, "Assign" and the assistant. It leaves out the bouts the person fights (hard rule 8) and those
  that have started, judges what is written, and refuses a role that no place of the Pool takes (409
  `referee_no_place`). Taking off somebody left in such a role passes.
- **Somebody who has refereed stays on the referee list** (ruling 1066): taking them off, or deleting them,
  is 409 `referee_has_refereed` once a bout of theirs has started (`hasRefereed`, one question at every
  door). Else their duties and their place on the list go together. A role taken away keeps its row,
  inactive; given back, the same row is active again, with the rating given then.
- **Every number about referees has one source** (ruling 1069): `refereesOfBouts`
  (`matches/referees-of-bouts.ts`) turns duties into bout, person and role for the pay, the Event's
  statistics, a career, "refereeing now" and the bout counts of the referee list.

**Match-level assignment is a separate concern.** `apps/api/src/modules/referees/referee-match-assignments.*`
serves `GET events/:eventId/referee-match-assignments` — a referee assigned to one bout rather than to
a pool or a lice. Compensation counts it as 1, where a pool assignment expands to every completed match
in the pool. The same answer carries what the schedule board's two live checks need: `registrations`
and `teamMembers` by **Global Person** (the referee half, the id space of the duties), and `sides` by
**Person of the Event** (`persons.id`, the person check): every side of the Event's Matches with its
people — a Registration's Fighter, a team's Slot holders and Reserves — an empty team listed with
nobody, so the board can tell a side it has not heard of from a side with nobody on it. The board
refuses a body without `sides` (ruling 1127) and re-reads it when the bouts name a side it lacks, and
on its 30 s poll (`usePersonSides`, ruling 1138).

**Inputs:** every board unit (a Pool, a Swiss round on one piste, a bracket bout) as the one
referee checker judges it (`referees/event-commitments.ts`: its window is the hull of its Matches'
planned windows, ADR-017, plus its day and its day slot), each referee's active
`referee_qualifications`, every commitment of the Event (fights, the blocks one fights in — a Pool, a
Swiss phase, a bracket from its first bout until one is out (operator, 2026-11-23), each spanned as
the person page spans it (`referees/block-commitments.ts` over `@myclash/schedule-core`'s
`blockSpans` and `eliminationEnd`, ruling 1139): a voided bout left out, a Pool no earlier than the
end of a Pool-phase programme bar it overlaps, a completed bracket bout with no winner and no
double-loss end a draw. A person whose every bout of a Swiss phase or a bracket is voided is not in
that block; a Pool seat keeps such a person in her Pool with no span, so refereeing her own Pool
still asks to confirm (`own_pool`) and the Pool running holds her nowhere else (ADR-016,
2026-11-29). The board reads the Pool-phase bars
once per read, and a failed read is a 400, never "no bar" —
teaching and
attending Workshop sessions, the manual duties the run keeps — never the auto rows it replaces), each
referee's declared availability, and `pool_assignment_settings`.

**Who may take a slot is the checker's question, not the engine's** (ADR-016, W1.3). For each slot,
the engine keeps the candidates holding a skill the slot allows (`no_qualified_users` otherwise) who do
not already sit in that role on the unit (`all_qualified_already_seated`), and asks
`checkReferee` about each, with the run's own proposals so far counted as duties. Only a Fine
candidate is picked: the engine never proposes what the organiser would have to confirm (Discouraged:
own Pool or Swiss phase, a Pool, Swiss phase or bracket running, two roles, attending a Workshop, rest,
the daily cap) or could not assign at all
(Impossible: own bout, fighting, refereeing or teaching at an overlapping time, outside availability, a
whole Pool with bouts on two pistes at once).
Among the Fine candidates it prefers the higher rating (`rating_based_ordering`), then the less loaded
(`workload_balance`). An empty slot says why by the checker's codes, one per reason that refused a
qualified referee.

**Rest and the cap (ADR-019)** are checker rules, so the picker, Assign and every write door say them
too. Rest counts **day slots**: a slot is a distinct start time of the day's Pools and Swiss units on the
Event clock, in time order, and a duty within `referee_rest_min_slots` slots of another duty that day is
Discouraged (`enforce_referee_no_back_to_back` switches it; bracket bouts sit in no slot). The cap counts
the distinct bouts under a person's duties that Event day against `max_bouts_per_day` (0 = no cap).

**Output:** the proposals and a missing-slot report (`{ poolId, slotIndex, role, rejectionReasons }`). A
row stores its scope (Pool or Match), not a time: every reader works the duty's window out from the
Matches it covers (migration 0198).

**What a run is about** (`auto-assign-plan.ts`; ruling 1065). A unit whose first bout has started is out of
the plan: its referees are at work, nobody is proposed and no place is called empty. In the others the run
replaces the duties it wrote before (`auto_assigned`), on a Pool or on a bout, and keeps every duty made by
hand; it fills the bouts of a shared place that nobody has. The same Event gives the same plan twice.

**The plan shown is the plan written** (`auto-assign-changes.ts`). The plan says, unit by unit with its
start, who takes each place, who goes, and why a place stays empty. Its key is a hash of exactly that. Apply
(`applyPreview`, with the `planKey` of the preview or of Claude's draft) makes the plan again, and another
key is 409 `referee_plan_changed` before anything is written. It asks the checker about every proposal once
more; one it refuses is an engine bug and a 5xx. Then `replace_auto_referees` takes the old duties off and
writes the new ones in one transaction, or answers `stale` or `changed` when a duty or a bout moved since the
read, and nothing is written. A unit where nobody comes and nobody goes is not written.

**The lock** (`RefereeLockService`, ADR-019) turns every `assigned` duty `confirmed` and tells the referees.
`checkLock` says beforehand what it would do; the button of MyClash and Claude's draft (§28.5k) use the same
owner.

- **It refuses over an Impossible duty** (409 `referee_lock_impossible`, each with a `key`) unless the caller
  sends back the key of each one (`confirmedDuties`, ruling 138). A key names the unit, the person, the role
  and the reasons, so a new duty or a new reason is not confirmed. One question decides, for the refusal and
  for the messages: is a bout of the duty still to come? A duty whose last bout is running or over refuses
  nothing and tells nobody.
- **Who is told:** the referee of each duty with a bout to come, once per duty however many rows hold it
  (`duty-units.ts`), when an account holds their profile, and when the duty's Tournament and Event are
  public; for a draft, the message goes out when it is published (ruling 186). The queue holds one message
  per duty, which says which rows it told of (`lock-message.ts`): a duty held by the same rows is not told
  again, any other is, one that grew and went back too. The queue keeps a message for a day: after it, a new lock
  tells an unchanged duty again.
- **After the rows are locked nothing is an error.** `notTold` says how many duties could not be sent; an
  unlock and a new lock send those again.
- **An unlock** turns the duties back to `assigned` and tells nobody. No alert rings while they are unlocked
  (ruling 220).

- Manual override is always available — the admin can drag any qualified user into any cell; the system recomputes warnings live.

**A name that enters a bout replaces its referee** (ADR-016 and ADR-019, 2026-12-13). Paul referees
semi-final 1 and wins his quarter-final: he is taken off, the best free referee takes the place, and the
organisers are told.

1. **The note.** Two triggers write `bout_name_arrivals` (migration 0311): one row per side a waiting
   bout did not have (a Registration or a team), and one per Person who takes a seat of a team. A colour
   swap, a cleared side and a completed bout write none. A Pool bout written again says whether an
   older bout of that Pool already named the side (`already_in_pool`, migration 0317): the bouts of a
   seat edit are inserted before the older ones go, and an update (a draw) is never "already". A pad's
   save writes the note in its own
   statement and waits for nothing else (hard rule 3). A restored archive takes out the notes of its own
   bouts (`exports/archive-name-arrivals.ts`).
2. **The check.** The worker reads the notes every 5 s, a note 10 s old at least (a Swiss round gets its
   times after its names), Event by Event. `arrivals-of-notes.ts` keeps those still true. The board's
   `nextClash` re-judges every duty with the one checker and answers the first one to act on
   (`clashing-duties.ts`: a duty on the bout, the crew of its whole Pool unless she was already in that
   Pool, or `fights_overlap` against that bout) and who takes it (`free-referee.ts`: the auto-assign engine asked for one place, in the role that
   leaves, over every duty of the Event).
3. **The swap.** `replace_referee_duty` (migration 0312) moves the rows to the new person with their
   scope, role and lock, or leaves the place empty, and stores what it did in `referee_duty_changes`, in
   one transaction: `replaced`, `empty` (nobody is free), `no_place` (no place of the unit takes the role
   any more, so nobody is looked for: migration 0341, ruling 1075) or `started`. The organisers read
   "Marc fights in Pool 3. The place was taken out in Staffing: nobody replaces them." for `no_place`,
   never "Nobody is free". `gone` (the duty moved) and `stale` (the new person got another duty) write nothing,
   and the duty is judged again, three times at most. Then the worker asks for the next one.
4. **The messages** (`referee-change-notice.ts`) are read from that table, so a worker stopped between a
   swap and its messages sends them when it starts again: one to the admins and owners for all the
   changes; on a locked plan, one to the referee taken off and the lock's own to the new one.

A failed check waits 5 s, 30 s, 2 min, then 10 min; the fifth is reported, the organisers are asked to
look, and the notes go. Both tables have RLS on and no rule: only the API reads and writes them.

**A team's named members are checked; the rest are not** (CLAUDE.md rule 8; ADR-016, 2026-11-13;
ruling 1106). Every named member of a team, a Slot holder or a Reserve, fights the whole team Match,
in a Pool and in the bracket. The board reads the members of every team on it once
(`teamRostersOf`) into a map of team → Global Persons (`referees/team-fighters.ts`), and the
checker's commitments give each member each bout of their team, the team's Pool, and its bracket
until the team is out (`event-commitments.ts` and `block-commitments.ts`, sides keyed with
`sideKey`). A member with no Global
Person is left out of the map, so the checker cannot see them, nor a Slot with no name. The board
marks a unit that holds such a team with `uncheckedFighters: true`: a Pool with it on a seat, a
bracket bout with it on a side (`uncheckedTeam`, one owner). It marks a unit the same for a single
Fighter whose Person has no Global Person. The screens that assign referees then
show the notice "MyClash cannot check these Fighters" (`UncheckedFightersNotice`, one owner of its
words): the referee board's card of that Pool, the Pools page of a team Tournament (once, above
its tabs, not on Standings), and the AI assistant's referee draft that names a team Pool or a
bout of a team Tournament, on the assistant page and on the chat's proposal card, whose Confirm
applies it. The draft carries the same flag (`organizer-ai-assistant/unchecked-fighters.ts`). The
model writes the draft's ids, so that read is scoped to the drafts' Event: another Event's Pool or
bout finds no row and gives no flag. The MCP referee tools say it too (ruling 1126, §28.5c): the
board's `judgeVerdict` answers `uncheckedFighters` from the flag of each unit it judges, and the
preview and the apply of a swap answer it with a `notice` sentence. The notice blocks nothing and
is not a fourth level beside Impossible, Discouraged and Fine.

### 11quater.3 Iteration loop

The auto-assign is **one-click + always overridable**. The expected workflow:

1. Organizer clicks "Auto-assign referees".
2. UI shows: assigned cells (green), warning cells (amber, with reason on hover), unassigned cells (red, with rejection reasons).
3. Organizer fixes red cells manually, ignores or fixes amber cells.
4. When done, clicks "Lock assignments" — referee_assignments rows transition to `confirmed`, push notifications go out (subject to user prefs).

### 11quater.4 Referee rating maintenance

- Qualifications and ratings are **per event** (a referee may be `rating=5` for `arbitre_table` at one event, `rating=3` at another with a stricter organizer).
- The organizer admin has a "Referee Pool" page where they can:
  - Add/remove qualified users.
  - Set role(s) per user.
  - Set rating per role per user.
  - Add notes.
- A platform-level `referee_qualifications_global` view aggregates ratings across events to suggest defaults when adding a referee to a new event. (Implementation deferred — heuristic average of last N events.)

---

## 11sexies. Bracket Auto-Advance

### 11sexies.1 Overview

When a match completes, `BracketAdvanceService.onMatchCompleted(matchId)` fires automatically (fire-and-forget, errors logged). It looks up the match's `bracket_slot_id`, resolves the slot's position within the phase, and writes the winner (and loser, for bronze/LB routes) into downstream `bracket_slots`. Bracket generation already created a `scheduled` match for every slot that is not a bye, in the one write that makes the bracket (§11quater.1), so the schedule grid can place it early; advancement writes the fighters into that match (`syncMatchToSlot`, `bracket-match-sync.ts`). Only the double-elimination reset slot has no match at generation; it gets one when both its sides are filled. This gives referees a zero-touch experience: complete match → next match appears automatically.

### 11sexies.2 Bracket types

Single-elimination defaults to arbitrary-size play-ins for non-power-of-two fields. For `n` qualified fighters, the main bracket is the largest power of two below `n`; `n - p` round-0 play-in matches are created from the lowest seeds, and the highest `p - (n - p)` seeds enter the main bracket directly. Example: 18 fighters create two play-ins (`15v18`, `16v17`) feeding the seed-15 and seed-16 slots in the Round of 16. Explicit `bracketSize` keeps the legacy power-of-two bye-slot behavior. Main elimination brackets are capped at 128 slots.

Generate Bracket refuses, before it writes, a bracket whose places would wait for nobody (ruling 1373; `refuseBracketAboveEntrants`, `apps/api/src/modules/phases/bracket-shape.ts`). It reads the entrants still in at every Generate (`countBracketEntrants`, `phases/entrant-reads.ts`: the teams still in, else the active Registrations) and refuses in this order. First, fewer than 2 to seat: 400 `bracket_needs_two` with `fighterCount` (the qualify count, else the entrants still in). Second, a qualify count above the entrants still in, of either type: 400 `bracket_above_entrants` with `entrantsIn` and `qualifyCount`. Third, in single elimination, an explicit `bracketSize` that is a power of two and above twice the fighter count: two byes would meet in the first round, and the bout after them would wait for ever. That is 400 `bracket_byes_meet` with `bracketSize`, `fighterCount` and `largestSize`, the largest power of two up to twice the fighter count. Then the builder is asked (`buildBracketShape`): in single elimination, a size below the entrants is 400 `bracket_below_entrants` with `bracketSize` and `fighterCount`. A size that is not a power of two keeps the builder's own refusal. Double elimination has no byes; its generator already refuses a size above the count. Claude's `draft_bracket` asks the same check (§28.5d). The bracket page reads the count while the Tournament has no bracket (`GET tournaments/:tournamentId/bracket-entrants`, `{ entrantsIn }`, behind the bracket read's member check). It shows "Fighters still in: n" ("Teams still in: n") under the qualify box and caps the box at that count, never below 2. A failed read shows no line and no cap: Generate then refuses with the server's count. The page and the assistant's Apply say these four refusals in the reader's language (`apps/web-admin/src/lib/bracket-size-refusal.ts`); the builder's others are still English. The count is the one at the page's read, and the one at Generate's read wins (named).

**The places a fill leaves empty** (ruling 1373's leftovers; rulings 1387, 1395, 1397). By Pool place, the fill takes every place of every Pool, so the Pools leave a place empty only when they hold fewer entrants than places (§5.2). By Pool place and by overall rank, an entrant in no Pool is never seated: a Registration still in but removed from her Pool counts in Generate's count and takes no place. A fill by rating or by draw ignores the Pools and ranks every entrant still in, in a Pool or not; with a Pool phase, "Standard" is the Pool rank, so a fill by seed happens only with no Pools. A Swiss phase with fewer rows than places leaves places empty too. So does a double-elimination bracket filled by rating, by draw or by seed once a Fighter is out: its list leaves her out, so a place empties when the Fighters still in are fewer than its places (ruling 1354; spec 65 step 3). A side the organiser clears by hand (the slot override) also holds nobody. The fill counts the places that hold nobody (`emptySeatCountOf` in `apps/api/src/modules/phases/out-entrants.ts`: the seed sides of rounds 0 and 1 that hold no entrant). When some do, its answer carries the warning `{ code: 'places-empty', count }`; its audit line always carries `emptySeats`. The bracket read returns `emptySeats`, counted over its own slots once a fill has stored its mode, else 0. The bracket page shows one warning line from the read ("First-round places that hold nobody: n.", `data-testid="places-empty"`), so the count of the automatic re-fill shows too. There is no notice, push or email (ruling 1395). Those bouts wait (ruling 960 refuses their Start).

The type is the Tournament's format's (S3, ADR-024, §5.2): Generate bracket sent no type builds the
format's ending (`bracketTypeOf`), and refuses a type the format does not run (409
`phase_not_in_format`) before anything is written; the Bracket page shows the type in words and has
no picker.

| Type          | Description                                                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `single_elim` | Standard single-elimination with bronze medal match. `source_a_type = 'loser_of'` on bronze.                                                                                     |
| `double_elim` | Double-elimination: WB (rounds 1..wbRounds), LB (rounds wbRounds+1..wbRounds+lbRounds), GF (wbRounds+lbRounds+1). Optional reset. `wbRounds`/`lbRounds` in `phases.config_json`. |

### 11sexies.3 Ref string format

Slot references stored in `bracket_slots.source_a_ref` / `source_b_ref`:

| Phase type          | Format                                | Example   |
| ------------------- | ------------------------------------- | --------- |
| `single_elim`       | `R{r}P{p}`                            | `R2P3`    |
| `double_elim` WB    | `WBR{r}P{p}`                          | `WBR1P4`  |
| `double_elim` LB    | `LBR{k}P{p}` (k = LB-round 1-indexed) | `LBR2P1`  |
| `double_elim` GF    | `GF`                                  | `GF`      |
| `double_elim` Reset | `GFRESET`                             | `GFRESET` |

`BracketAdvanceService.buildSelfRef()` constructs the current slot's ref; `advanceFromSlot()` queries `bracket_slots WHERE source_a_ref='winner of {ref}' OR source_b_ref='loser of {ref}'`.

### 11sexies.4 Configuration flags (`phases.config_json`)

- `autoAdvance` (boolean, default `true`): when `false`, the service exits immediately — every slot must be filled via the override endpoint.
- `grandFinalReset` (boolean, default `false`): when `true`, a RESET slot is generated in the double_elim bracket structure.
- `wbRounds`, `lbRounds` (numbers): stored at bracket generation time for double_elim phases.

### 11sexies.5 Override endpoint

```
PATCH /api/v1/bracket-slots/:slotId   [org admin+, on the slot's own Event]
Body: { registrationAId?, teamAId?, registrationBId?, teamBId? }   (each string | null)
```

Each side (`a`, `b`) is named by at most one field: a Registration on an individual Tournament, a
team on a team Tournament (call 4 of slice 1c-1). Both fields of one side → 400. Per side:

- **left out**: the side is unchanged;
- **an id**: the entrant goes into the column of its kind and the other column is cleared
  (`seatColumns`), so a side never holds both kinds (`*_one_kind`, 0282);
- **`null`**: both columns of the side are cleared.

A side of the other kind than the Tournament's is refused 409 `entrant_kind_mismatch`. A
Registration must be entered in the slot's own Tournament and a team must be one of its teams; an
entrant of another Tournament and an unknown id get the same 400. The database does not tie a
slot's team to its Tournament, so this API check is the guard.

The slot's own bout follows the slot (`syncMatchToSlot`): its sides are rewritten, a cleared side
written as null, and the row is never deleted or voided (it may carry a piste and a time). An edit
that keeps the same two entrants, sides exchanged, leaves the bout's colours (ruling 1398,
§11sexies.6). A bout already under way refuses the edit 409 before the slot is written. Nothing
downstream changes.

A team Tournament takes single elimination only: double elimination is refused 409
`team_tournament_not_supported` at generation, fill and reseed, whoever the actor (call 2).

**The reseed is a fill** (ruling 1391). `POST /api/v1/phases/:phaseId/reseed` keeps its route, its
body (`ReseedBracketDto`, the strategy) and `@BlockOnCompletedEvent()`. `reseedBracketRoundOne`
refuses a phase that is not a bracket (400), then runs `populateBracket` with the button's seats
(`'drop-out'`) and the strategy the organiser picked. The picked strategy wins over the stored one.
The fill stores it (`seedingStrategy`) on `config_json` before any slot, beside the stored fill
choice, which the reseed uses as it is. A reseed by draw draws fresh: it does not replay the stored
seed, and it stores its new seed before any slot, so the automatic re-fill after it replays the new
draw. "Standard" seeds by Pool rank when the Tournament has Pools, as the fill does. Everything else
is the fill's: every out entrant may give its seat (a withdrawn or disqualified Fighter, an out
team; rulings 1364, 1365; §5.2, "A team can be out of its Tournament"), the refusal once a Round 1
bout has started (409 with `blockingMatchIds`), the Pools gate (409 with `reason`
`pools_not_finished` or `no_pool_data`), the byes advanced (§11sexies.6), the answer and the audit
payload. Only the audit action differs: `phase.bracket_reseeded`. A seeding that cannot run yet is
refused 400 with a `code`: `swiss_phase_missing` (by Swiss rank, no Swiss phase),
`swiss_not_finished` (by Swiss rank, the Swiss phase not over; `details` carries `roundsCompleted`
and `roundCount`) and `pool_rank_needs_pools` (by Pool rank, no Pool phase). The bracket page says
the Pools gate and these three codes in the reader's language, on the fill and on the reseed
(`apps/web-admin/src/lib/fill-gate-refusal.ts`).

### 11sexies.6 Bye handling

Bye slots (`source_b_type = 'bye'`) get their side `a` from `populateBracket`, which seeds round 1 (the generator leaves every slot empty): `registration_a_id` on an individual Tournament, `team_a_id` on a team Tournament. In a single-elimination bracket, the fill seats an out entrant only when no entrant still in can take its seat, so an out entrant never leaves a seed empty and makes no bye; the automatic re-fill keeps an out entrant that already holds a seeded slot (rulings 1349, 1351, 1364, 1365; §5.2, "A team can be out of its Tournament"). `advanceByeSlots(phaseId)` runs at the end of `populateBracket`, not at bracket generation. It reads the seeded side as one key (`sideKey`) and propagates it into its downstream slots, in the columns of the Tournament's kind, so round-2 matches can form as soon as the other seed completes. A team on a bye advances as a Fighter does. A bye slot has no bout.

**After a fill, round 2 follows the seed holder** (slice 10, item 17; `advanceFromSlot` in `'follow-seed'` mode, the rule in `phases/bye-follow.ts`). A bout's winner fills an empty round-2 side only (`'fill-empty'`, the default). The fill's `advanceByeSlots` replaces a round-2 side that holds another entrant, and writes nothing when it holds the same one. Before a replacing write it reads the downstream slot's live bout: a bout that has started keeps its side, and a warning is logged (a read, then the write: a Start between the two leaves the slot and its bout apart, logged; reachable only where two byes meet, which Generate refuses since ruling 1373). A bye seed the fill leaves empty (fewer entrants ranked than byes) clears the round-2 side it feeds, with the same guard, so the old holder leaves round 2. An out entrant seated on a bye side (nobody still in can take her place, ruling 1364) takes the bye and is moved to round 2 as anyone. A hand override moves nothing downstream (§11sexies.5): only a fill makes round 2 follow.

**A seed side the fill leaves empty is cleared on its bout too** (`fillBoutSides`, `seat-columns.ts`). The fill names a side it seats and clears a seed side it leaves empty; a side fed by a bout (`winner of …`) or a bye is never named. A slot whose bout has started is left alone, with a warning (`seatSlotMatch`); the fill already refuses once a Round 1 bout has started.

**A bout keeps its colours while its two entrants stay** (ruling 1398; `writeSides` in `apps/api/src/modules/phases/bracket-match-sync.ts`, the write that seats a slot's live bout). It covers the fill, the bye follow, the advance after a bout, and the slot override. A write that seats both colours on a bout that already holds those two entrants, in either colour order, is not made, so a colour swap the organiser made (0294) stays, with the scores and stamps it moved. Only a change of entrant writes the colours, in slot order. So an override that only exchanges sides a and b of a slot leaves the bout's colours as they are: the colour swap is the tool for colours. A write that seats one colour only (the other fed by a bout, or emptied) also clears the other colour where the bout holds that same entrant, so no write leaves one entrant on both colours. One other write touches a bout's colours: when the bout that feeds it is reset (un-completed, or its result changed), `clearDependentPairing` (`apps/api/src/modules/phases/bracket-dependents.ts`) clears both colours of the later bout. The next advance writes them again in slot order, so a colour swap made on the later bout goes with the reset (named).

**The stored fill choice** (rulings 1349, 1393; `populateBracket`). The fill stores its mode (`populateSeedingMode`: `overall` or `by-pool-place`) on the phase's `config_json`, before any slot. A reseed stores its strategy there too (`seedingStrategy`, §11sexies.5). There is no N: ruling 1393 removed it and supersedes ruling 1379. The request is `{ seedingMode? }` and strict (`PopulateBracketDto`), so a request that still names `topNPerPool` or the mode `top-n-per-pool` is refused 400. A bracket page left open across the deploy with its choice on "Top-N per pool" sends the old fields and gets that 400, in the server's English; a reload fixes it (named). One left on "Global ranking" sends `{ seedingMode: 'overall' }`, which is accepted. A `populateTopNPerPool` stored before is left in place and never read. A stored mode is read through `knownSeedingMode` (`apps/api/src/modules/phases/dto/populate-bracket.dto.ts`): `by-pool-place`, else `overall`. So an old `top-n-per-pool` fills, checks drift and reads as overall, and the next fill stores `overall`. The automatic re-fill after a Pool result sends no mode, so it uses the stored one, and the drift check ("out of date") compares with that same fill. The bracket read returns the mode (`populateSeedingMode`, null when not stored), and the bracket page starts its choice from it: "By Pool place" for `by-pool-place`, else "Overall rank". It adopts the mode again only when the stored mode changed since its last adoption, so the 30 s re-read never wipes a choice the organiser has not pressed yet. A switch of Tournament, and a bracket made again, start from the new stored mode. The fill's 409s name their reason (§11sexies.5). The audit line of a fill logs the mode, `rankingsCount` (by Pool place, the seated only), `emptySeats` (§11sexies.2) and, by Pool place, `placementExhaustive` (§5.2).

### 11sexies.7 A bracket that could not fill itself

The last Pool or Swiss bout of a Tournament fills its bracket (`MatchCompletionService`). When that fails, the bout's own save stands, and nothing retries the fill. So a fault is reported, and the admins and owners of the Event's club get a notice, `bracket_not_filled` (`phases/bracket-not-filled-notice.ts`, ruling 1176): it names the Tournament and opens the bracket page, where "Auto-populate bracket" finishes it. The notice passes the main switch (`PASSES_MAIN_SWITCH`, ruling 1177). The save does not wait for it (hard rule 3).

### 11sexies.8 The bracket after several pool rounds

(S2 part 2, ADR-023.) The fill and the bracket page read
one answer, the ranking after the format's last round (`rankingAfter(t, 'last')`, §7.5): only that
round's Fighters take a seat, whatever the card, so a Fighter cut before never does
(`lastRoundSeeds`; "By Pool place" reads that round's Pools, `lastRoundPools`). The last round
missing, not drawn or not over is "Pools have not finished yet" (`lastRoundGate`). A Pool bout of an
earlier round asks no fill. The bracket is never larger than the last round: before it is drawn,
`countBracketEntrants` counts the smallest number that goes on, at most those still in.

When the last round has levels (S2 part 3), the seats follow its way back through `stepField`:
`places` seats the Upper level alone, `seats` gives the Lower Pools that many of the last seeds,
`common` reads both levels as one table. With `places`, the bracket waits for the Upper Pools
alone (ruling 62: `lastRoundGate` reads the Pools the bracket seeds from); each later Lower bout's
fill writes the same seats, or does nothing once a bracket bout started. With `seats`, each level keeps its seats: a Fighter out
gives hers to the next Fighter of her own level, and to the other level only when hers has nobody
left (ruling 61, `seatsByLevel`). "By Pool place" reads the Upper Pools only. Two settings
are refused before the fill (`tiersSeatingRefusal`, reason `tiers_cannot_seed`): Lower seats that
would fill the whole bracket (`lower_seats_fill_bracket`), and seats for the Lower Pools with "By
Pool place" (`pool_place_with_lower_seats`).

---

## 11quinquies. Following & Public Profiles

A user — anonymous, guest, or claimed — can search for any fighter or referee in the event, view their schedule and results, and follow them to build a personal "watchlist." This is the mechanism behind the **Accompanist** persona and is also useful for any user who wants to track friends, students, or rivals.

### 11quinquies.1 Privacy model

Three categories of information, three different defaults:

| Information                                    | Visibility                                           | Why                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Match schedule** (when, where, against whom) | Always public                                        | Happens at the piste in front of everyone                                               |
| **Referee assignments** (when, where, role)    | Always public                                        | Same — happens in shared space                                                          |
| **Workshop enrollments**                       | Public by default; opt-out available                 | Workshops are part of the event's shared experience; users who want privacy can opt out |
| **Email address**                              | Always masked publicly; full visible only to oneself | Anti-harvesting                                                                         |
| **Following relationships**                    | Private; never shown to the followed person          | Avoids implied social relationships                                                     |

Persons can opt out of being followed entirely (`global_persons.allow_being_followed = false`). When that flag is set, their public profile remains visible (you can still find them and see their schedule) but the Follow button is hidden, and a follow — of one Event's person or of the whole profile from the People hub — is refused. Switching it off also removes the people who already follow them: the follows on them in every Event, their place in each follower's "Following" tab, and each follower's waiting alerts about them (`followers-removal.ts`); switched on again, people must follow them again. A fighter merge keeps the stricter choice of its two profiles (migration 0212); when the surviving profile ends "off", the merge removes its followers the same way, the ones it just moved onto it included, and a revert does not bring them back. That step is best effort: the merge cannot be run again, so a failure is logged and the merge still answers done (`merge.service.ts` says what each failure leaves). Both privacy choices (`allow_being_followed`, `hide_workshops_publicly`) live on the global person (migration 0211): one answer for every Event, past and future.

**Team rules** (slice 7a, §5.2) add two closed tables. No web role reads them.

- `team_member_ratings` holds the rating of the day a member was named on a team.
- A person's data export carries her rows of it (`person_id`, `events.csv`).
- A Tournament archive collects them from their team (Call 26). So a restored copy keeps its verdicts.
- `team_rule_exceptions` holds who accepted a team as it is.
- The export carries the rows the subject accepted (`accepted_by_user_id`).
- The archive leaves that table out (`ARCHIVE_EXCLUDED_TABLES`). An acceptance is an act on a live roster by a user of this database, so the copy's organiser accepts again.
- **Erasure deletes the erased Person's frozen ratings**, at both doors: an account deletion and an anonymisation (`ERASED_PERSON_ROWS`, `apps/api/src/modules/privacy/erasure-person-rows.ts`; Call 31).
- The reason is ruling 1260's. The number is a HEMA Ratings weighted rating of one weapon on one day. On the public leaderboard it finds the same person again.
- After the erasure her team reads her as "no rating taken". Its next save or "Refresh ratings" rates her unrated, because erasure nulls her HEMA Ratings id.
- An archive made after the erasure carries no rating of her.
- An acceptance's `accepted_by_user_id` has no key. After that account's erasure the id stays and points at nobody (named).

**Gender** (slice 7b, the women rule; rulings 1224, 1259, 1267, 1318, 1319, 1322-1327).

- A Person's gender is one of three values, `woman`, `man` or `other`, or not said (null), on the entry (`persons.gender_category`) and on the profile (`global_persons.gender_category`). Migration 0305 holds both columns to the list with a CHECK each. It mapped the entries' old free text through one list of spellings (`GENDER_SPELLINGS`, Call 48; a value no spelling reads became not said) and cleared every profile gender (ruling 1327): before 7b no Fighter could type one, so each was someone else's.
- Who sets it: the organiser on the Person form or by CSV import (an entry, §12.8), the Fighter on her profile, and a super admin. A profile MyClash mints from an entry carries no gender (ruling 1326): an organiser's value never becomes a profile's.
- Who reads it: on an Event, members from `editor` up and platform staff (`mayReadContactFields`, rulings 1259, 1267); a member below reads no value and no women finding (C12, §5.2). The Fighter reads her own. Her public profile hides it unless she shows it (`VISIBILITY_FIELDS.gender`, `defaultPublic: false`, ruling 1318).
- The women rule reads the entry's value, else the profile's only through a claimed link, and copies nothing (ruling 1319, §5.2).
- A person's data export carries it with the rest of her rows. A Tournament archive keeps the entry's value; the restore of an archive made before 0305 maps its free text through the same spellings (`exports/archive-gender.ts`, Call 50), a value no spelling reads restoring as not said. Erasure already nulls it on the entries and the profile it reaches, at both doors (`PERSON_NULLED`, `GLOBAL_PERSON_NULLED`, `privacy/erasure-redaction.ts`). Merge records in the audit log keep the profile genders from before 7b until an account is erased; the rule never reads the audit log (named).
- The privacy text says so (ruling 1265; its version bumped with 7b, so every account accepts again).

### 11quinquies.2 Following capabilities by tier

| Capability                                            | Anonymous                | Guest                    | Claimed                  |
| ----------------------------------------------------- | ------------------------ | ------------------------ | ------------------------ |
| View any person's public profile                      | ✅                       | ✅                       | ✅                       |
| View any person's match schedule                      | ✅                       | ✅                       | ✅                       |
| View any person's referee schedule                    | ✅                       | ✅                       | ✅                       |
| View their own workshop schedule                      | n/a                      | ✅                       | ✅                       |
| View someone else's workshop schedule                 | ✅ unless they opted out | ✅ unless they opted out | ✅ unless they opted out |
| Follow someone (build a watchlist)                    | localStorage only        | server, this device      | server, cross-device     |
| Push notification when followed person's match starts | ❌                       | ❌                       | ✅ (opt-in per follow)   |
| Manage privacy preferences                            | n/a                      | n/a                      | ✅                       |

The localStorage-only path for anonymous users is intentional — it gives a quality-of-life feature without lying about cross-device sync. To get sync, the user upgrades to guest by picking their own name on onboarding. To get push notifications, they claim.

### 11quinquies.3 Guest-to-claimed migration

When a guest session is upgraded to claimed via magic link:

```
BEGIN;
  UPDATE follows
     SET follower_user_id = :new_user_id,
         follower_guest_session_id = NULL
   WHERE follower_guest_session_id = :guest_session_id;
  -- (also: workshop enrollments, push subscriptions, persona selections)
COMMIT;
```

This happens atomically in the claim handler so the user never "loses" their follow list. If the participant has guest sessions on multiple devices and claims from one, all those sessions' follows merge into the claimed account. Subsequent guest sessions on new devices are ignored once the Person is claimed (the device pulls the canonical follow list from the server instead).

### 11quinquies.4 Public profile page

`/e/<eventSlug>/people/<personId>` — accessible to anyone. Shows:

- Name, club, photo (if uploaded), HEMA Ratings (if linked).
- Role badges: Competitor / Referee / Workshop lead — based on what's actually true for this event.
- **Today's items** — next match, next referee slot, currently-running match (with live score).
- **Schedule** — full chronological list of matches + referee slots (+ workshops only if shared).
- **Results** — pool standings, elimination progress, summary stats from the lyonamhe.fr-style stats module.
- **Follow button** — prominent if `allow_being_followed = true`; hidden otherwise.

### 11quinquies.5 People search

`/e/<eventSlug>/people` — list/search interface. Same fuzzy lookup as onboarding (T-104b) but returns the richer public payload:

```json
{
  "id": "...",
  "given_name": "Jean",
  "family_name": "Dupont",
  "club_label": "Lyon AMHE",
  "photo_url": null,
  "role_badges": ["competitor", "referee"],
  "next_event_at": "2027-05-09T10:30:00Z",
  "follow_state": "not_following" | "following" | "blocked"
}
```

Filters: by role (competitor / referee / workshop lead / instructor), by club, by event.

### 11quinquies.6 The watchlist view

`/e/<eventSlug>/following` (or as a filter in `/my-schedule`) — list of all followed Persons with their next/current item:

- Avatar, name, club.
- Live state: `Live now (Lice 2)` / `Next: Pool A · 11:15 · Lice 1` / `Done — see results`.
- Recently-finished matches show a 5-minute "Just won 7-3 vs Marie L." sticky.
- Tap → that person's public profile.

Always sorted by upcoming time, then by live state. Refreshed via the same realtime channels that drive the live Lice view.

### 11quinquies.7 Follow notifications (claimed users only)

When a followed Person's match is scheduled to start within `notify_lead_time_minutes` (default 10), a web push notification is sent:

> 🔔 **Jean Dupont fights in 10 min** — Pool A vs Marie Lefèvre on Lice 2

Same scheduling mechanism as the user's own match notifications (BullMQ delayed jobs). Idempotent on `(user_id, match_id, notification_kind)` so rescheduling a match doesn't duplicate.

Each follow carries three switches. A Person followed from the People hub has a card in the
"Following" tab, which sets them; a follow made on an Event's page alone has no card, and keeps
the switches it started with:

- ☑ Notify me when their match starts
- ☐ Notify me when their referee slot starts
- ☐ Notify me when their workshop starts

A follow is saved per Event, and the card has ONE set of switches (`follows/card-switches.ts`). The
set speaks for every follow of that Person in a coming Event the public may know them in
(`FollowsService.comingEventFollows`, the one owner of that set). A switch shows on only when it is
on in every one of them. A tap saves them all in one statement
(`PATCH /me/follows/by-global-person/:globalPersonId/events`). A follow made later takes the
card's switches as they stand; a first follow starts as above. No screen sets one Event apart.

An alert is one delayed job per bout (or duty, or Workshop session) and follower, whoever the
follower follows in it; a bout has a second one, "she is next", when her piste moves on (§11ter.3). It is set when a bout or a Workshop session gets or changes its time, when
a duty is locked, and also when the follower's own follows change: a follow, a switch change and
an unfollow each remove his waiting alerts about that Person, then set them again from his follows
as saved (`FollowNotificationSchedulerService.applyFollow`). So a follow made after the timetable
is built still rings, a switch turned off stops its alert at once, and muting one Fighter of a
bout keeps the alert when the follower also follows the other. What has already started sets no
alert, and neither does a duty that is not locked (an unlock removes nothing: an alert set at the
lock waits until the follower's next change). A retime is best effort (a read that fails is logged
and fails nothing); a change of a follow is not (a read that fails is a 5xx, and the same call
again repairs the alerts). An alert about a draft is dropped when it fires (`alert-visibility.ts`).

A follow made from the People hub is on the Person's profile, not on a roster row of one Event, and
a referee taken from the directory has no roster row in the Event. So the hub follow carries one
switch of its own, "notify when refereeing" (`directory_follows.notify_referee_start`, off at
first; `PATCH /me/follows/by-global-person/:globalPersonId`). It covers every Event where the
follower has no Event follow of that Person; where he has one, that Event's own referee switch
decides. In a test Event, which the public cannot open, it rings only for a member of the Event's
organisation. Who is alerted before a duty has one owner, `referee-alert-followers.ts`, asked when
the duty is locked and again when the alert fires. The hub switch acts at once, as the others do
(`applyHubFollow`); a hub unfollow, and the removal of a Person's followers, turn it off before
any follow is removed, so that no alert is set back while the follows go.

---

### 11quinquies.8 Head-to-head

"Have these two met before, and who won?" (rulings 1740, 1741; design:
`docs/superpowers/archive/specs/2026-12-23-head-to-head-design.md`). Two public reads answer one shape
(`@myclash/types/head-to-head`), and nothing is stored:

- `GET /matches/:id/head-to-head`, for a bout's page: red is "A". A hidden or unknown bout is a 404, as in the
  bout's other reads.
- `GET /fighters/:slug/versus/:otherSlug`, for a history: the first address is "A".

**The rule** (`headToHeadOf`, `apps/api/src/modules/fighters/head-to-head.ts`). It lists the completed bouts between
one public entry of each (`isPublicTournamentEmbed`), newest first. A line's result is `deriveMatchOutcome`'s, asked
for each side: a win, a draw, or a loss for both at the doubles limit. A bout was **fought** unless a forfeit or a
black card ended it (`GIVEN_UP_REASONS`) and it never started (`started_at`). The **count** holds the bouts that were
fought in an Event that feeds the statistics (`countsTowardStats`), so never a club one.

**Nothing to show** is the value `{ shown: false }`: a team side, an empty side, a Person with no profile, one
profile on both sides, an unknown address, a profile the public may not know of (`publiclyKnownProfileIds`), or one
merged away or erased. A hidden Fighter's bouts cannot be rebuilt through her opponent (ruling 174).

**On a bout's page** (`match-head-to-head.tsx`) the server reads it after the bout itself. While the page is open it is
read again when the bout ends, is corrected, reopened or voided, and when a side changes. Pages that ask for one
bout in the same instant share one answer (`HeadToHeadService.underWay`, keyed by the bout and its `updated_at`), and
the page never waits more than 3 seconds for it.

**In a fighter's history** each line carries `opponentSlug`, null when that public page does not answer
(`withFighterSlugs`, the league standings' rule). "Meetings" opens the same block (`HeadToHeadBlock`) in the window.

Not to be confused with the Swiss tie-break of the same name.

## 11septies. FightBook

A fighter asks another fighter for one friendly, unscored **Spar** (`docs/HIERARCHY.md`): weapons,
a day, an optional time and message. The other answers Yes or "Not this time" in private. Design and
rulings 642-665 (slice 3, after the spar: 677-690; slice 4, safety flags: 691-701; slice 5, floor
tools: 705-714; slice 6, comfort: 741-747):
`docs/superpowers/archive/specs/2026-11-10-fightbook-design.md`. The slice plans were deleted with
the other shipped plans on 2026-11-17; git history keeps them. A Spar never touches
`@myclash/rulesets`, Matches or the scoring app.

### 11septies.1 Data

Keyed on the fighter profile (`global_persons`), never on the account. `fightbook_enabled` on the
profile is the switch, off by default; off means nobody may ask them and they may ask nobody, yet
they still see and cancel the spars they agreed (ruling 666), take back a request still waiting,
and manage their blocks. Thirteen tables, RLS on and no policy, read and written by the API only
(0263, 0267, 0269, 0270, 0271): `spar_requests` (one row is one request; agreed means the spar),
`spar_private_notes` (a fighter's private note on a request),
`fightbook_blocks`, and from slice 3 `spar_thanks`, `spar_anonymous_reviews` and
`fightbook_favourites` (§11septies.7); slice 4 adds `spar_flags` and `spar_flag_admin` (§11septies.8);
slice 5 adds `fightbook_free_now`, `spar_open_calls`, `spar_open_call_answers` and
`fightbook_qr_codes` (§11septies.9); slice 6 adds `fightbook_daily_limits` (§11septies.10). A
request's `status` is `pending`, `agreed`, `done`, `not_this_time`, `withdrawn` or `cancelled`;
`done` is "we sparred" and goes back to `agreed` on undo. A request names a public Event the asker is on and one of its days (ruling 665),
or a free date, a place and the asker's time zone; the zone is copied into the row.

### 11septies.2 Every "no" is the same

Five ways end a request as "Not this time": the fighter asked declines, the request runs out at the
end of its day (06:00 the next morning on an Event's clock, midnight on a free date's), the fighter
asked had blocked the asker, the fighter asked has a daily limit and that day is full (slice 6,
§11septies.10), and a request still waiting in the database past its end (every read
shows it as a no; the hourly `spar-request-expiry` job then stores it so). The row stores no reason
and no decline time, the asker's payload is built from nothing that differs
(`modules/fightbook/spar-views.ts`), and a "no" never buzzes (ruling 663). A comment the decliner
keeps private goes to `spar_private_notes`, never on the row the asker's data download carries.
What a fighter may still guess, accepted by ruling 660: an instant no may be automatic, and a
blocked asker never meets "already asked" (their requests are stored ended at once). The same
holds for an ask the limit stopped: it is stored ended at once.

### 11septies.3 Races

Each change that two taps can race is one call, one transaction (0264): `fightbook_ask` (one
waiting request per pair; no asking again for the same Event, nor for a free date until 7 days after
the refused request was asked, ruling 667; a pair lock serialises an ask and a block),
`fightbook_answer` (lands only on the receiver's own request, still waiting and open, from an asker
still on FightBook), `fightbook_block`
(the blocked fighter's waiting requests end as a no, the blocker's own are withdrawn, an agreed
spar stays). Withdraw and cancel are one conditional update each. The loser of any race gets 409
`not_open`. Slice 5 adds three more calls that two taps can race, `fightbook_call_pick`,
`fightbook_call_take_back` and `fightbook_qr_log`, and re-defines `fightbook_block` and
`fightbook_answer` (0270; §11septies.9). Slice 6 re-defines `fightbook_ask` (0271): the daily limit
takes no lock on the answerer's day (§11septies.10). `pnpm db:fightbook-probe` runs every FightBook
function (ask, answer, block, review, flag, pick, take back, scan) on the replayed database in CI,
each rule in one transaction, one call after another.
`pnpm db:fightbook-race-probe` (`RACE_PROBE_DISPOSABLE=1`, it commits rows) runs the overlaps that
probe cannot show, on two connections with the overlap forced, never left to chance (the first
connection holds its call open, the probe reads `pg_blocking_pids` to see the second is waiting,
then lets the first end). Where the first call cannot be held open (a refusal ends its transaction
at the error) or the lock to meet is a merge's, a third "gate" connection holds a profile row FOR
UPDATE, so the first call stops mid-way, and the probe reads that it waits on the gate
(`refusedThenScan`, `pickDuringMerge`). The overlaps: two picks of one call (one spar, the other `not_open`); two scans of one
code (one request, the other `bad_code`); a scan that is refused after it claimed the code, while a
second scan waits on that code (the claim is undone, the second scan goes through with the same
code); a block committed while a pick or a scan waits on the pair lock (the pick refuses
`not_open`, the scan `you_blocked`); a take-back during a pick (it locks the answer FOR UPDATE,
so it waits on the pick's FOR SHARE, then reads the call picked and refuses `not_open`, and the
answer stays: never a take-back AND a spar); and a pick while a profile is held FOR UPDATE, as a merge holds it
(0268; the probe holds the lock itself, it does not run a merge): the pick waits, then sees the
result. Scans refused for `already_asked`, `bad_event` or
`not_on_fightbook` in a transaction of their own leave their code, and the same scanner then scans
it: only committed transactions show this, because a savepoint's rollback would restore a burnt
code. Three races there are not FightBook's: two Saves of one Fighter's medals (0343), where the second
waits on the person's row and its list stands alone, and two of the big screen's presentation (0359,
§29.2): two presses on one piste, and a Start during a press on another bout. The probe refuses to run unless
`RACE_PROBE_DISPOSABLE=1` says the database may be thrown away.

**Accepted race: a switch-off does not stop a pick that already read "FightBook on".** The pick
holds KEY SHARE on both profiles (the 0264 pair lock). The switch-off is a plain UPDATE of
`fightbook_enabled`, and an UPDATE that touches no key column takes FOR NO KEY UPDATE, which does
not conflict with KEY SHARE. So a pick that read the fighter "on" can commit a spar a moment after
the fighter switched off. `fightbook_answer` has the same gap today. A fighter merge is different:
it takes FOR UPDATE on the profiles (0268), which does conflict, so a pick waits for a merge and
then sees it.

### 11septies.4 Who sees what

Every `me/fightbook` route acts on the caller's own profile, read by `fightBookCaller`
(`modules/fightbook/fightbook-caller.ts`): 401 signed out, 403 a staff login or a guest token. A
block is read by its blocker only. The blocked fighter sees nothing change: their ask answers
`{ id }` like any other, and the "new request" notice is started without being awaited, so it
answers just as fast. Notices (§11ter.2) carry no names: they show on a locked phone.

### 11septies.5 Privacy registries

The data download carries the requests a fighter sent or received, their own notes and the blocks
they made, never a block aimed at them (Art. 15(4)). Slice 3 adds: the thank-yous they wrote or
received, the anonymous reviews they **wrote** (never one about them: the row names its writer,
Art. 15(4)) and their favourites (never a favourite aimed at them). The Event archive excludes all
six tables.
Account erasure deletes every FightBook row of the profile (`modules/privacy/erasure-fightbook.ts`)
and switches FightBook off; anonymisation keeps them, because the account stays signed in and its
blocks must hold. A fighter merge (0265) moves requests, blocks and notes to the survivor, except a
request between the two merged profiles and a waiting request that would double the survivor's; a
block it moves ends what waits between the pair, and the survivor keeps the stricter switch.
Merge 0268 adds the three new tables and the stars switch (§11septies.7).
Slice 4 adds the safety flags (§11septies.8). The data download carries the flags the fighter
**wrote**, never one about them (Art. 15(4)); the admin table `spar_flag_admin` is in no download.
`spar_flags` is out of the Event archive. Account erasure deletes the flags about the erased
profiles and clears the reporter on the flags they wrote; anonymisation keeps them. A fighter merge
moves no flag: the rules follow the merged profiles instead.
Slice 5's rows (free now, open calls and their answers, QR codes) are in §11septies.9, "Switch-off,
sweep, privacy".
Slice 6 adds the daily limit. The data download carries the fighter's own limit and no one else's
(`subject-export.fightbook.ts`). Account erasure deletes the row (`erasure-fightbook.ts`);
anonymisation keeps it, as it keeps the switch. A fighter merge (0271) keeps the stricter limit on
the survivor (§11septies.10). The Event archive needs no entry: the row names no Event.

### 11septies.6 Finding and asking

A fighter asks from three places (ruling 674): the fighter's public page, the Event people page and
each row of the people search, and the Find tab (`/me/fightbook?tab=find`). Five reads decide what
each place shows. All are `GET` routes of `modules/fightbook/fightbook.controller.ts`, and all use
`requireFightBookOn`: 401 signed out, 403 for a staff login, a guest, a caller with no profile, or
FightBook off. No new table and no migration: the reads use existing tables.

| Route                                           | Answer                                      |
| ----------------------------------------------- | ------------------------------------------- |
| `me/fightbook/fighters/:globalPersonId/askable` | `{ askable }` for the fighter's public page |
| `me/fightbook/events`                           | The Events the caller is on, with open days |
| `me/fightbook/events/:eventId/askable?persons=` | Roster id to profile id, askable rows only  |
| `me/fightbook/events/:eventId/find?weapon=`     | `FindCard[]`: the Event block of Find       |
| `me/fightbook/find?q=&weapon=&page=`            | `FindPage`: `{ items, more }`, 20 per page  |

**May be asked.** One predicate owns it (`modules/fightbook/spar-askable.ts`). The fighter is
live, has claimed the profile, has FightBook on, is not the caller, and the caller has not blocked
the fighter. The filter `applyFightBookOn` carries the first three conditions. Both
`fightBookOnFighters` (the Event reads, and the Inbox, which lists only askers still on FightBook) and the browse read use it. The
weapon filter has one owner too (`applyWeapon`): it filters inside the same query, so a page is
never cut short after it was read. Reads over a list of ids run in chunks of 200
(`common/postgrest-in-list.ts`), so an Event of 300 people does not fail.

**The block is one-way (ruling 672).** The reads never look at who blocked the caller. A fighter who
blocked Julie stays in Julie's Find and still shows her "Ask to spar". Her ask ends as "Not this
time" (§11septies.2). Julie's own Find and buttons hide the fighters she blocked. A page that
showed less to the blocked fighter would tell her about the block.

**Events.** `me/fightbook/events` lists the published Events where the caller has a roster row and
at least one day is still open, by first open day, then by name. Each Event carries its open days
and `today`, the latest open day that has started on the Event clock, or null. The people-page
read answers `{}` for an Event the public cannot see, for ids of another Event's roster and for
entrants hidden from the caller. The caller need not be on that Event, because the people lookup
already shows each row's profile id to everyone. The Event block of Find answers 400 `bad_event`
unless the Event is public and the caller is on its roster (ruling 665). It lists at most 200
fighters, by name.

**All of FightBook (rulings 673, 675).** Below the Event block, Find browses all fighters who may
be asked. It sorts by family name, given name, then id. An optional name narrows the list when it
has 2 letters or more, after the search characters are stripped. An optional weapon (a catalog
weapon id) narrows it too. One read fetches 21 rows: the 21st only sets `more`. The caller's blocks
go into the query, up to 200; past that, the rest are dropped from the page and a page may run
short. Find ignores `listed_in_directory`: the FightBook switch is the one control. Every card
shows the fighter's photo, club and up to 3 declared weapons, favourites first
(`modules/fighters/fighter-weapon-names.ts`, which throws when its read fails).

**Only super admins and platform admins add catalog weapons (rulings 695, 702, 703, 1520).** Find's filter and the ask form
list the catalog's active weapons, so no other door may create one. A fighter declares at most 20
weapons (`MAX_FIGHTER_WEAPONS`), each a catalog id: the profile save refuses an id that is not in
the catalog ("Pick a weapon from the list"), or given twice, before it writes any part of the
profile. The list a fighter picks from is the whole catalog, hidden weapons included; hiding keeps
a weapon off Find, the ask form, Tournaments and Workshops only. Both CSV imports match each name
to the catalog by name, then by slug (a rename keeps the slug), and skip a name that matches
nothing (`weapon-import.util.ts`). The Global Profiles preview names the skipped weapons on their
row; the organiser's roster import skips them silently. They add, rename, hide and delete weapons on
`/admin/weapons`, and type there the names HEMA Ratings writes each one by (§11.2).

**The button never sits in public page data.** The public fighter page and the people lookup are
open to signed-out visitors, so they carry no FightBook state: `fighters.service.test.ts` pins the
public keys. The browser loads the button after the page (`ProfileAskToSpar.tsx`,
`use-askable-at-event.ts`, `AskToSpar.tsx` in `apps/web-public/src/components/fightbook/`). It asks
`/me` first and reads `askable` only for a signed-in fighter. Any other answer renders nothing, not
even a sentence. On the people search, an answer for an older list of ids is dropped, so a button
never lands on a row it did not cover.

### 11septies.7 After the spar

Rulings 677-690. Migrations
0267 (tables, `fightbook_review`, `fightbook_star_line`) and 0268 (merge). Routes sit in
`modules/fightbook/fightbook-after.controller.ts`; the rest of §11septies.4 holds: every route acts
on the caller's own profile, a stranger's or missing spar id answers 404 (never 403), and an
off fighter still finishes their spars (ruling 666).

**Windows.** All come from the request row: `markFrom` is 00:00 of `spar_day` on the row's own
`zone`, `cancelUntil` is `expires_at`, `markUntil` is 48 h after `expires_at`. One owner computes
them (`modules/fightbook/spar-windows.ts`); the web only compares them with its clock. "We sparred":
status `agreed`, `markFrom` <= now < `markUntil`. Undo: status `done`, now before `markUntil`. Cancel:
status `agreed`, now before `cancelUntil`. A review: status `done`, now at or after `markUntil`.
The API sets no end to a review; the web offers the thank-you form while the spar shows in My spars
(its 30-day look-back, below). Either fighter may mark or undo. Each is one conditional update on
the API's clock; a lost race or a closed window answers 409 `not_open`, one wording. Two fighters
making the same move seconds apart (both tap "We sparred") is not a lost race: the second update
matches no row, the API reads the row again on the caller's side, and a row already at the status
asked for, inside the window, answers 204 with no second notice. A day start that cannot be
computed (a zone the clock cannot read) throws; no window is guessed. `done` is a status, not a column: no
"marked by", no "marked at". The status CHECK refuses a spar that is both done and cancelled.
A review only opens when undo has closed, so no review can sit on a spar that is undone (this
replaces the first design, which closed undo at the first review).
A private note can be written or deleted on a `done` spar only; the web shows the note box on done
cards only. Marking sends the other fighter a notice (§11ter.2), started not awaited; undo sends
none. `sendImmediate` dedupes per kind, spar and account for 24 h, so a mark and undo ping-pong
buzzes once a day.

**The clock.** "The API's clock" in FightBook is the platform clock
(`AdminFeatureFlagsService.platformNow`): real time, or a super admin's time simulation while one
runs, so a demo Event dated months ahead has its days, its floor and its windows (operator,
2026-11-23). The controllers read it and hand it to every service method that decides by time; the
methods take it as a required argument. The settings page's own line ("spars done") counts on it
too; a public profile's line stays on real time. The web reads the same simulation (`useNow` of
`@myclash/ui`, a 30-second tick, in My spars, "We sparred" and "Free to spar now"; the ask dialog's
"today"). Real time stays where the database keeps a lifetime with `now()`: a QR code's five
minutes (the mint), the hourly expiry sweep, the reminders, `created_at` and `agreed_at`.

Known limits, while a simulation runs: the database ends a waiting request when `expires_at <=
now()` on real time (`fightbook_ask`, `fightbook_qr_log`). A request already past its end on the
simulated clock still waits there, so asking that fighter again, or scanning their code, answers
409 `already_asked` where the page shows "Not this time". And `fightbook_answer`,
`fightbook_call_pick` and `fightbook_call_take_back` compare with real time: a call closed on the
simulated clock is still picked, and a simulation set in the PAST refuses all three.

**Two review tables, and why.** `spar_thanks` is a signed thank-you: 1-5 stars and an optional text
of up to 500 characters; its subject sees who wrote it (ruling 690). `spar_anonymous_reviews` is the
same without a text, and the writer is never named to the subject, in a payload, on a card, in a
list or in the data download. It is its own table so the export can leave it out whole (the export
reaches tables by column, `subject-export.reach.ts`). One review per author per spar across both
tables. `fightbook_review` writes it in one transaction, in the 0264 lock order (both profiles KEY
SHARE in id order, then the request row FOR UPDATE, so an undo waits). It judges the window on the
API's `p_now`, and every refusal, a double write included, is `not_open`. Accepted residual: an undo
sent a few milliseconds before `markUntil` that reaches the row after a review locked it re-checks
its own clock and lands; the spar returns to `agreed` with a review on it. Its stars count, the spar
does not. A fighter merge (0268) moves reviews with their spar. The revert moves back every review
on a spar it moves back, on the survivor's side, including one written after the merge (a review
must follow its spar); favourites go back by recorded id.

**The star line is live (rulings 688, 689).** The design's batch rule ("refresh after 3 new
reviews") and "from 5 reviews" are overturned: the average moves after each review and shows from
the first. `fightbook_star_line(p_subject)` returns `{ average, count }` over both tables in one SQL
call (PostgREST aggregates are off, and the rows would have to be read to be counted). The fighter
sees their own line whatever the switch says (`GET me/fightbook/settings`: `showStars`, `sparred`,
`stars`; the settings panel shows "Sparred N times" beside "Your stars"). The 48 h grace has two
owners on purpose, `MARK_GRACE_MS` and `fightbook_review`'s own `interval '48 hours'`; a test
holds them equal. `fightbook_show_stars` on the profile (default off, ruling 682) decides the public line;
like `fightbook_enabled`, only the switch is public, never the number.

**The public line.** `PublicSparLine = { sparred, stars }` is the only FightBook data in the public
fighter projection (`modules/fightbook/spar-public-line.ts`), `null` unless the fighter has
FightBook on. `sparred` counts spars with status `done` and `expires_at` at least 48 h past, either
side. `stars` appears only when the switch is on and there is one review. A line with no spars and
no stars draws nothing. It degrades alone: a failed read logs a warning and answers
`fightbook: null`, so the profile still renders. The own line in settings degrades the same way:
one warning, `sparred` and `stars` null, and the rest of the settings still answers, so the
FightBook page still loads.

**Lists.** My spars looks back 30 days. `GET me/fightbook/thanks?page=` lists the thank-yous the
caller received, 20 per page, newest first; it is unbounded in time and shows even when My spars is
empty. A spar card carries the caller's own review, the partner's signed thank-you only, the
caller's note and `partnerFavourite`.

**Favourites (ruling 679).** `PUT` and `DELETE me/fightbook/favourites/:globalPersonId` (204,
idempotent). PUT answers 404 unless the fighter is live, has claimed the profile, has FightBook on and is not the
caller (the caller's blocks are not checked: a blocked fighter can be hearted), and 409
`favourites_full` at 200 (a race may land one more; a merge can also push a fighter past 200,
accepted). `GET me/fightbook/favourites` returns `FindCard[]` through `askableFighters`, so it hides
a fighter the caller blocked; a favourite who blocked the caller stays (ruling 672). `favouritesOf` (one read, oldest first, at most 200) lives in
`spar-askable.ts`. The 200 is `FAVOURITES_MAX` in `@myclash/types`: the API's cap and the web's
`favourites_full` sentence read the same number. The favourite is never told. Favourites is a tab between My
spars and Find (`?tab=favourites`); the heart sits on Find cards, spar cards, Favourites cards and the profile.

**Privacy registries.** All three tables are in `SUBJECT_EXPORT_TABLES` (thanks reach author and
subject; anonymous reviews the author only; favourites the owner only), in
`ARCHIVE_EXCLUDED_TABLES`, in `eraseFightBookRows` and in the RLS probe. The 0266 comment is
unchanged (pushed).

### 11septies.8 Safety flags

Rulings 691-701. One
migration, 0269. A fighter reports a safety problem about the partner of a Spar. The club that runs
the Event reads it, or the MyClash super admins when the Spar was on a free date. The flagged
fighter never reads it (anti-goal 4, ruling 656).

**The window (rulings 691, 697).** A flag opens at 00:00 of the Spar day on the request's own zone,
the same `markFrom` as "We sparred" (`sparWindows(row).markFrom`,
`modules/fightbook/spar-flag.service.ts:41`). The status is `agreed`, `done` or `cancelled`: a
cancelled Spar can be flagged too. An undo of "We sparred" leaves the flag in place. The API sets no
end; the web offers the form while the Spar shows in My spars (30 days). Either refusal answers 409
`not_open`, in one wording. The route is `POST me/fightbook/requests/:id/flag`, body `{ reason, text }`
(reason one of four, text trimmed, 1 to 1000 characters), 204. It acts on the caller's own profile
like every `me/fightbook` route (§11septies.4): an off fighter still flags (ruling 666), and a
stranger's Spar id answers 404.

**Two tables, and why.** `spar_flags` holds what the reporter wrote and a snapshot of the Spar (kind,
Event, the Event's club at write time, day, place, weapons), so the flag outlives the Spar: an erased
reporter's Spars are deleted and the flag stays, with the request and the reporter set to null.
`spar_flag_admin` holds what only admins may know: the account that held the flagged profile when
the flag was written (`subject_user_id`, no foreign key) and the `handled_at` mark. The data download
carries whole rows (`subject-export.reach.ts`). On `spar_flags`, `handled_at` would reach the
reporter, who sees "sent" only (ruling 694), and `subject_user_id` would hand the reporter another
person's account id. Both tables are deny-all (RLS on, no policy). The admin row is written with its
flag in one transaction and goes with it by cascade (`packages/db/migrations/0269_fightbook_safety_flags.sql`).

**One owner of "the flagged fighter never reads it".** `fightbook_flag_shown(flag, caller, club)` is
the only code that decides it. The club list, the platform list, the handled mark and the alert's
recipients all call it; the API filters no row and re-decides nothing. It answers false when:

- **snapshot** the caller is the account that held the flagged profile when the flag was written;
- **claim** the caller holds, in any state (deleted or merged included), any profile of the flagged
  fighter's family;
- **held** (club side only, ruling 696) no account holds any profile of that family. The flag
  leaves the club list and shows to super admins only, and it returns when a profile is linked
  again.

An unknown flag or a null caller is false too. Because the filter runs inside `fightbook_flags_page`,
a page is never cut short after it was read: a short page would tell the reader that a flag was
hidden. A count one higher than the list would tell them too, so `fightbook_flags_waiting(readers)`
(0350) dates only the flags not handled that the predicate shows to every reader named; with none
named it answers no row, and the caller shows "not read" (`waiting-work.service.ts`).

**The merge family, and why no flag moves.** `fightbook_profile_family(ids)` returns the ids plus
every profile joined to them by `merged_into_id`, both ways, transitively. It walks with `UNION`, not
`UNION ALL`: the walk goes both ways, so `UNION ALL` would cycle A to B to A. A revert clears
`merged_into_id`, so a reverted merge splits the family again. A fighter merge (0265, 0268) moves no
flag. The flag keeps the profile ids it was written with, and the predicate, the alert and erasure
follow the family. The reason: the merge record (`audit_log`) is readable by every platform tier,
and a moved flag would name itself there. So there is no 0270.

**The lock order in `fightbook_flag`.** It is the `fightbook_review` order (§11septies.7). Read the
request plainly (none is `not_open`). KEY SHARE both profiles in id order, because a merge takes
FOR UPDATE on them first. Then the request FOR UPDATE, with both profile columns re-checked, since a
merge may have moved them between the plain read and the lock. The reporter must be its asker or
receiver, the status one of the three, and both profiles live (not merged, deleted or erased). Every
refusal is `not_open` (P0001). A flag on this request by any profile of the reporter's family, or a
unique violation, returns null: two taps on Send write one flag, start one alert, and both answer
204 (`spar-flag.service.ts:51`). The alert starts only for an id, and it is not awaited.

**The alert (rulings 692, 698).** `fightbook_flag_recipients` picks the club's admins and owners
(`rolesAtLeast('admin')`, so the role order keeps one owner in `organizations.service.ts`) for whom
`fightbook_flag_shown` is true. When none are left, or the flag has no club, it picks the super
admins instead. The reporter's own accounts, across the family, are never picked
(`modules/fightbook/spar-flag-notice.ts`). Each recipient gets one `sendImmediate` of kind
`spar_flag_raised`, with the account's email as the fallback. The text carries no name and no reason: it can show on a
locked phone (§11ter.2). The link is absolute on web-admin: `/org/<slug>/fightbook-flags` for a club,
`/admin/fightbook-flags` for the platform. The alert goes like any notice (a push to a phone that
is set up, else an email). It also passes the main notification switch: a reader whose main switch is
off gets it by email, without a buzz. The worker's one exception became a set,
`PASSES_MAIN_SWITCH = { organizer_broadcast, spar_flag_raised, bracket_not_filled }`
(`workers/notification-scheduler.worker.ts`). Only the "is it switched off" check reads that set;
the email template stays the broadcast's own. The notice has no `preference`, because the
`fightbook` switch is the fighter's own. A failure is logged with the flag id and never thrown: the
flag is saved before the alert starts.

**The two lists and the handled mark.** The club list is `GET organizations/:orgId/fightbook/flags?page=`
and the platform list is `GET admin/fightbook/flags?page=` (`@PlatformRole('super_admin')`, since a
bare GET admits every platform tier). The club gate is `assertOrgRole(orgId, userId, 'admin')` with
no platform fallback: a super admin who is not a club admin reads through the platform list.
Each has `PUT` and `DELETE …/flags/:flagId/handled`, 204
(`modules/fightbook/spar-flag-admin.controller.ts`). A page is 20 rows, read as 21 so the last only
sets `more`; the write side is bounded by one flag per reporter family per Spar and the 2-year
retention. `fightbook_flag_mark` answers true for "in that scope and shown", whatever the mark was
before, so a second mark by another admin also answers 204 (`coalesce(handled_at, now)` on set, null
on clear); false is a 404 and writes nothing. web-admin has one shared `SparFlagList` ("Show more",
a Handled checkbox) behind a club page, `/org/[slug]/fightbook-flags`, and a platform page,
`/admin/fightbook-flags`. The club page says "only the club's admins" on a 403.

**The reporter's card.** The Spar card carries `iFlagged`, read from the flags the caller wrote and
never from one about them. web-public shows one quiet link under each started card
(`app/me/fightbook/SparFlag.tsx`). The form names who reads it, by the Spar's kind only, never by
where the alert went. After a send, or on `iFlagged`, the card says "You flagged this Spar".

**Retention (ruling 661).** A flag is deleted 730 days after it was written
(`data_retention_settings.spar_flag_days`, a `SWEEPS` entry on `spar_flags.created_at`,
`modules/privacy/retention.service.ts:59`; 0 keeps it). Admin rows go by cascade.

**Erasure.** `fightbook_flags_erase(uid, profile ids)` runs in account erasure beside
`eraseFightBookRows`, before the profile update clears the claim, and it runs even when the account
claims no profile (`modules/privacy/erasure-fightbook.ts`). It reaches no further than the erased
account. It deletes a flag about a profile of the erased profiles' family that this account holds or
no account holds; in a merge of two claimed profiles, the other account's profile is not erased with
this one. It deletes a flag written while this account held its subject, while that subject is still
unheld or held by this account (not after a wrong autolink was undone and someone else holds it).
It clears the reporter on the profiles of that same family that this account holds or no account
holds: a merge moves the claim to the survivor, so a flag written from the merged-away profile
names a profile nobody holds. The flag stays with its Spar snapshot and the lists show "an erased
account". Counts: `spar_flags` and `spar_flags.reporter`.
Anonymisation keeps flags: the account stays.

**Export and archive.** `spar_flags` is in `SUBJECT_EXPORT_TABLES`, reaching the reporter only
(Art. 15(4)): a Spar has one partner, so a flag about the subject names its writer. This departs
from gear-check notes, whose subject receives them. `spar_flag_admin` is in
`SUBJECT_EXPORT_EXCLUDED_TABLES`. `spar_flags` is in `ARCHIVE_EXCLUDED_TABLES`.

**Accepted residuals.**

- A super admin who unlinked their own profile before being flagged reads that flag on the platform
  list until they link a profile again. The flag then has no snapshot account and no holder
  (ruling 696).
- A fighter's data download leaves out the flags they wrote from a profile that was later merged
  into the one they hold. The export reaches by the held profile's id.
- After a merge, a card may offer the form again for a Spar that the other profile flagged. A second
  send returns null and answers 204.
- A club admin who runs the club from a separate club login that claims no fighter profile sees
  flags about themself in the club list. Nothing links that login to the profile (ruling 699).
- Unlink, then claim a different duplicate profile of the same fighter: the flag stays
  super-admin-only for good, as ruling 696 is written (ruling 700).

### 11septies.9 Floor tools

Rulings 705-714. One
migration, 0270. Three tools for fighters standing at an Event: **Free to spar now**, **open calls**
and **a FightBook QR** that logs a Spar by scan. All routes sit in
`modules/fightbook/fightbook-floor.controller.ts` (`me/fightbook`) and act on the caller's own
profile (§11septies.4). A stranger's call id answers 404, never 403. Writes that add presence
(switch on, post, answer, pick, mint, scan) use `requireFightBookOn`. Writes that remove it
(switch off, close, take back) use `requireProfile`, so a fighter who switched FightBook off can
still withdraw. Presence is private (spec, "Finding a partner"): free-now, calls and answers are
read only by fighters with FightBook on and a roster row (`persons`) at that public Event. Nothing
of slice 5 enters a public payload or the people-page read. Ruling 672 holds here too: no read or
answer differs because someone else blocked the reader. Reads filter only the blocks the caller
made (`blockedBy`); the other direction is decided inside SQL, with the face an ask already has.

**Four tables.** All have an `id uuid` primary key, RLS on and no policy, and every CHECK is a
`CASE … ELSE false END`.

- `fightbook_free_now`: one row per profile (`global_person_id` UNIQUE: one venue at a time), the
  Event and `until`. A table of its own, because presence must not ride on a profile row that other
  reads select.
- `spar_open_calls`: the poster, the Event, `spar_day`, `zone`, `spar_time`, 1 to 5 weapons,
  `status` (`open`, `picked` or `closed`), the picked fighter, the Spar the pick made
  (`spar_request_id`, ON DELETE SET NULL: the Spar outlives the call) and `closes_at`. A call has
  no message. `spar_open_calls_status_shape` says an open or closed call picks nobody and a picked
  call names its fighter.
- `spar_open_call_answers`: one "I'm in" per fighter per call (UNIQUE on the pair).
- `fightbook_qr_codes`: the sha256 hex of a code, the fighter it names and `expires_at`. The code
  itself is never stored.

**Free to spar now (Decision 2, ruling 708).** `PUT me/fightbook/events/:eventId/free` answers
`{ until }`, and `DELETE` of the same path switches off (`FreeNowService`,
`modules/fightbook/free-now.service.ts`). `until` is one hour from now, or the end of the Event day
if that comes first (`sparExpiresAt`: 06:00 the next morning on the Event's clock). It is allowed
only for a public Event that the caller is on and that has a day running now (`today` not null);
anything else answers 400 `bad_event`. Switching on at another Event moves the fighter, because the
row is an upsert on the profile. Switching off is allowed on an archived Event
(`@AllowOnArchivedEvent`): it removes presence, which is always allowed. Every read requires `until > now()`. The "free now" badge shows only in Find's Event block (`EventFindCard.freeNow`
in `@myclash/types`; the free-now fighters come first, then by name); the people page shows none. The caller's own state rides on
`me/fightbook/events` as `FightBookEvent.freeUntil`. The web shows "free until HH:MM" in the phone's
zone, since the fighter is at the venue and reads the phone's clock (Ruling O).

**Open calls (Decisions 4-8, rulings 706, 710, 712).** A call is for today only, at a time later
than now, read on the Event day's own date: a call for 00:30 posted at 23:00 is `bad_time`, and a
call waits until midnight to name a time after it. `closes_at` is `spar_day` + `spar_time` on the
Event's clock. A call is OPEN while `status = 'open' AND closes_at > now()`. Nothing flips the status
at `closes_at`: every read and the pick use that predicate (`callIsOpen`,
`modules/fightbook/open-call-views.ts`, and the same clause in SQL). A fighter may hold up to 5 open
calls per Event day (`OPEN_CALLS_PER_DAY`, `open-calls.service.ts`; 400 `too_many_calls`). The cap
counts and inserts in two statements, so two posts at the same instant can make 6; accepted, since
the poster's own taps bound it. Routes: `GET`/`POST me/fightbook/events/:eventId/calls`,
`DELETE calls/:id` (close), `PUT`/`DELETE calls/:id/answer` ("I'm in" and take back), and
`POST calls/:id/pick` with body `{ globalPersonId }`. A caller sees only the calls at an Event
they are on. An answer is allowed only while the call is OPEN, only by a fighter on that roster,
never on one's own call (400 `self`), and it is idempotent. A call whose poster the caller blocked
answers 404, as if absent.

- **Take-back** is authorised by the caller's own answer row (Ruling M). No row answers 404, like an
  unknown call, so no one can learn whether a call exists. A row on a call that is no longer open
  answers 409 `not_open`. It is one database call, `fightbook_call_take_back(p_call, p_answerer)`
  (0270): it locks the answer row FOR UPDATE first (no row raises `not_found`, P0002, which the
  API answers as an unknown call), then reads the call in a new statement (not OPEN raises
  `not_open`), then deletes the row. It reads no block, roster or profile (ruling 672).
- **What each fighter reads** (`readOpenCalls`, `modules/fightbook/open-call-reads.ts`). `mine`:
  the caller's calls of today, whatever their state, each with `answers`; the answers are listed
  only while the call is open, and they leave out fighters the caller blocked (ruling 706).
  `others`: other posters' OPEN calls, minus posters the caller blocked, plus every call of today
  the caller answered, whatever its state. Each carries `myAnswer`: `none`, `in`, `picked` or
  `not_this_time`. Others see just the call: no names, no count (ruling 712). Only the poster sees
  who answered.
- **Read bounds** (Ruling I): `others` shows at most 100 calls, soonest first (`OTHERS_MAX`); a
  call's answers at most 50, oldest first (`ANSWERS_MAX`); `mine` the 20 newest calls of the day
  (`MINE_MAX`); the calls the caller answered, their 100 newest answers. The write side is bounded
  by 5 open calls per poster and by the roster. A caller's blocks go into a query up to the
  200-id list limit (`withoutBlocked`, `spar-askable.ts`); past that, the rest is dropped from the
  page and a list may run short.
- **Ruling 706 overturns the spec** ("you disappear from _their_ open-call lists only where absence
  is normal"). A fighter whom the poster blocked still sees the poster's open calls and may answer
  "I'm in". The poster never sees that answer. The blocked fighter gets "Not this time" when the
  call closes or another is picked, which is ruling 672's rule. The poster's own lists hide the
  calls of fighters she blocked. `fightbook_block` deletes the blocker's own answers on the
  blocked fighter's calls (the blocker withdrew, as a block withdraws their pending requests). The
  blocked fighter's answers on the blocker's calls stay, and her read filters them out; they show
  again if she unblocks.

**The pick (`fightbook_call_pick(p_call, p_poster, p_answerer, p_expires_at) → uuid`, Decision
10).** It takes the 0264 pair lock (advisory lock on the pair, then KEY SHARE on both profiles in id
order). It locks the answer row FOR SHARE. A take-back locks that row FOR UPDATE before it reads
the call, so it either waits for the pick and then refuses `not_open` (the answer stays), or wins
first and the pick, finding no answer, refuses `not_open`. Both profiles must be live with FightBook on and no block either way, and the fighters
must differ, else `not_open`. Then one conditional `UPDATE spar_open_calls SET status = 'picked'
… WHERE status = 'open' AND closes_at > now()` is the only gate on the call's state: zero rows is
`not_open`, so two picks at once make one Spar. It inserts the Spar already `agreed`, asker = the
poster, receiver = the answerer, the call's Event, day, zone, time and weapons, and stores its id on
the call. It skips the no-asking-twice rule and the ask throttle: the poster chose. The picked
fighter gets the notice `spar_call_picked`; the other answerers get none.

**The QR (Decisions 11-13, rulings 707, 709, 711, 713, 714).** `POST me/fightbook/qr` mints a code,
`{ code: 'fb:' + secret, expiresAt }` (`SparQrService.mint`, `modules/fightbook/spar-qr.service.ts`).
A code lasts 5 minutes (`QR_CODE_LIFETIME_MS`) and works for one scan. A mint deletes every code of
the caller except the newest live one, then inserts one, so a scan begun on the code still on screen
works, and at most two codes of a fighter are live (two tabs minting in the same instant can leave
three for a few minutes; accepted). The code is separate from the Event pass QR
(`event_passes`), and the desk's `looksLikePassToken` refuses an `fb:` code, so a scan can never
check anyone in. The web renews the code when less than 30 s remain, counted from the moment the
mint answered on both of the phone's clocks (Ruling P; `use-qr-code.ts`): the answer carries no
server time and the wall clock (`Date.now()`) may be wrong, while the monotonic clock
(`performance.now()`) and the timers stop while a phone sleeps (WebKit, Chromium on macOS). The code
is stale when EITHER clock says less than 30 s remain: a wall clock set forward costs one extra
mint, one set back is covered by the monotonic clock. The panel looks again when the page becomes
visible (a wake drops a stale code at once) and when it opens (the held code shows until the new
one answers). A failed mint stops the renewals until "Try again" or the next opening. One mint is
out at a time (ruling 754): a wake, a renewal or an opening while one is out sends nothing. A mint
with no answer after 10 s counts as failed and its late answer is dropped: a timer gives it up
while the phone is awake, and a wake reads the wall clock, giving up a mint out 10 s and re-arming
the timer of a younger one for what is left. An opening that finds a mint out 10 s (the phone slept
while the panel was closed) drops it with no failure and mints again.

`POST me/fightbook/qr/scan` takes `{ code, weapons, eventId | place + zone }`. A scan works anywhere
(ruling 709): at an Event day that both fighters are on, the Spar is that Event's, today; elsewhere
the scanner types a place and it is a free-date Spar today in the phone's zone. The API checks the
weapons (`catalogWeapons`), the Event, the place and the zone (`onFreeDate`), both from
`modules/fightbook/spar-ask-rules.ts`, before it calls the database, so those refusals burn no code.
Then `fightbook_qr_log(p_token_hash, p_scanner, p_kind, p_event_id, p_spar_day, p_zone, p_place,
p_weapons, p_expires_at) → jsonb { id, notify }` runs in one transaction:

1. It deletes the code row first (`DELETE … WHERE token_hash = … AND expires_at > now() RETURNING`).
   Of two scans at once, one finds the row, the other gets `bad_code`.
2. It runs 0264's checks in 0264's order (`fightbook_off`, `not_on_fightbook`, `you_blocked`), plus
   `self`, and `bad_event` when the shape of the request is wrong (an Event spar needs the shower on
   that Event's roster; a free spar needs a place and no Event), so a malformed scan answers a word
   and not a CHECK error. It ends the pair's pending scanner-to-shower requests past their end, then
   refuses `already_asked` for one still open. It does not apply the no-asking-twice rule: the shower
   is showing her code.
3. It stores the request as **`pending` always** (ruling 714), asker = scanner, receiver = shower.
   Every refusal after step 1 raises, which undoes the delete: a refused scan leaves the code
   usable. Only `bad_code` has no code to keep.

The Spar is **not agreed on the scan** (rulings 713, 714; this overturns the spec's "the spar goes
into both FightBooks as agreed (or straight to done — builder's call)"). The scan sends the shower a
request she answers with Yes or "Not this time"; it is agreed on her Yes, and "We sparred" follows
as usual. The reason is the block: a scan that agreed a Spar at once could not be hidden from a
shower who blocked the scanner. A **blocked** scan never reaches the shower. It is hidden from her
Inbox (`SparReadsService.inbox` leaves out requests whose asker she blocked, inside the query and
before its limit) and sends no notice (`notify` is false). It waits as "sent" until its day ends,
then reads "Not this time": exactly a request she ignored. The hidden request does appear in the
shower's own data download (Art. 15: it is her data); the scanner sees nothing of it, so it is no
leak. `fightbook_answer` is re-defined and
refuses `not_open` when the receiver blocked the asker, so no stray id can agree a Spar with a
blocked fighter. If she unblocks the same day, the request shows in her Inbox. Asks keep their
instant "Not this time" face (ruling 660); a scan does not. The API answers `{ id }` only and starts,
without awaiting, the notice `spar_request_received` when `notify` is true, so a blocked scan
answers the same bytes at the same speed.

**Lock order in `fightbook_qr_log`.** The code row is locked first, then the pair lock's KEY SHARE on
the two profiles. The one partner in the other order is a hard `DELETE FROM global_persons` of the
shower, whose cascade into `fightbook_qr_codes` could deadlock with a scan (40P01, one side
aborted). Erasure therefore deletes the QR codes before the profile (below). Do not add a second
partner: anything that locks a profile and then a code row is one.

**The scanner is one owner (Decision 19).** The camera and the decoder moved to `packages/ui/src/scan/`
behind the subpath `@myclash/ui/scan`; the root barrel does not re-export `jsqr`, so the apps that
never scan do not ship it. `@myclash/ui` compiles as Node16 CommonJS, so `decoder.ts` casts the
`jsqr` import's default with a comment saying why. The ui build ends with
`packages/ui/scripts/check-scan-subpath.mjs`, which fails the build if the root bundle holds the scanner. Since
slice 4b it also walks the root's `require` graph and fails it if any file reached holds the TV's team lines
(`@myclash/ui/team-show`, §10.2). The
camera error sentences moved with it, as the keys `common.scan.*` (EN and FR). The camera stops
after the first submit, because the hook re-emits a payload every 4 s and would resend a refused
code into the throttle; a refusal shows its sentence and a "Scan again" button. In the web
(`apps/web-public/app/me/fightbook/`): `FreeNowSwitch`, `OpenCalls` (`PostOpenCall`,
`OpenCallCards`), `QrTools`, `QrPanel` (`use-qr-code`) and `QrScan` (`use-qr-scan`); the scanner and
the QR image load lazily.

**Throttles (Ruling L).** The plan said the ask throttle counts "per handler"; that was false, since
`fightbook-ask`'s key ignores the handler. Each write has its own throttler, so a bucket is never
shared: asks 20 per hour (`fightbook-ask`), posting an open call 20 per hour (`fightbook-call`),
scans 20 per hour (`fightbook-scan`), minting a QR code 60 per hour (`fightbook-qr-mint`). The
profiles are `FIGHTBOOK_ASK_THROTTLE`, `FIGHTBOOK_CALL_THROTTLE`, `FIGHTBOOK_SCAN_THROTTLE` and
`FIGHTBOOK_QR_MINT_THROTTLE` in `common/throttling/throttle-profiles.ts`; all four are registered in
`throttler-options.ts`. A screen that re-mints every 4.5 minutes uses about 13 mints an hour.

**Refusal words and status codes.** `SparRefusalCode` gains `too_many_calls`, `bad_time` and
`bad_code`. `bad_code` and `bad_event` answer 400, so the status never tells which side refused;
`not_open` stays 409 (on the pick and on an answer to a call no longer open). The refusals
`fightbook_off`, `not_on_fightbook` and `you_blocked` answer 403 on a scan, as on an ask
(`databaseRefusal`, `spar-requests.service.ts`). Each word the database raises answers one fixed
English sentence as its `message` (`SPAR_REFUSAL_SENTENCES`, `spar-refusal-sentences.ts`); the web
keys on the `code` and shows its own. A refused scan's `bad_event` names both fighters, on the scan
only (`publicApp.fightBook.qr.badEvent`, ruling 760), and the scan's own Event check answers the
same body as the database's refusal (`floorEvent`'s `refuse`), so the body does not tell which
fighter is off the Event (Decision 14). The two paths differ in timing and order, and neither tells
the scanner anything new: the scan form lists only the scanner's own Events with a day today
(`QrTools.tsx`), and the database reads the shower's block only after its `bad_event` check.

**Notices.** Two kinds, preference `fightbook`, no names (they show on a locked phone):
`spar_call_answered` to the poster, one per call (its job id is the kind, call and poster, so later
answers do not buzz again; accepted), not sent when the poster blocked the answerer, and that block
is read inside the started, un-awaited send; `spar_call_picked` to the picked fighter. A scan
reuses `spar_request_received`.

**Switch-off, sweep, privacy.**

- **Switching FightBook off** (`fightbook-settings.service.ts`) also deletes the fighter's free-now
  row, QR codes and answers, and closes their OPEN calls. The writes stop at the first failure, but
  every floor read filters through `applyFightBookOn`, so a half-failed switch-off still hides the
  fighter, and the next save that says "off" finishes it.
- **The hourly job** (`spar-request-expiry.worker.ts`) deletes free-now rows past `until`, QR codes
  past `expires_at`, and calls whose `closes_at` is more than 24 h past. Answers go by cascade; the
  Spar a pick made stays. Presence is kept only while needed.
- **Subject export** (`subject-export.fightbook.ts`): `fightbook_free_now` (by profile),
  `spar_open_calls` (by poster) and `spar_open_call_answers` (by answerer only: a poster's download
  never names who answered). `fightbook_qr_codes` is excluded (token hashes, minutes long).
- **Erasure** (`erasure-fightbook.ts`) deletes five sets of rows, all before `spar_requests`: the QR
  codes, the answers by answerer, the calls by picked fighter, the calls by poster and the free-now
  row. The QR codes go first for the lock order above.
- **Event archive** (`ARCHIVE_EXCLUDED_TABLES`): `fightbook_free_now` and `spar_open_calls`. The
  answers go with their call; the QR codes name no Event.
- **Merge: none carried.** Each row lives an hour to a day, and every read requires a live profile
  through `applyFightBookOn`, so a merged-away profile's rows show nowhere. A merge (0265, 0268)
  moves none of the four tables. If a later change makes a merge carry them, it becomes a second
  partner in the lock order above.

**Accepted residuals.**

- An answerer removed from the Event's roster after answering still shows in `mine.answers` and may
  be picked (Ruling K).
- A switch-off does not stop a pick that already read "FightBook on" (§11septies.3).
- The 5-call cap is not atomic (Ruling G).
- `notifySparCallAnswered` buzzes once per call.
- An "I'm in" racing the answerer's OWN block of the poster can land after the block deleted the
  answerer's answers. The poster then sees an answerer whose picks answer 409 until the call
  closes. It needs the blocker's own taps at the same moment (Ruling Q).
- `SparFindService.atEvent` keeps its own Event read: it needs the whole Event row for
  `hiddenEntrantIds` (the Tournament-hidden filter), and `floorEvent` returns only `{ today, zone }`.
  The predicates `isPublicEvent` and `isOnEventRoster` are shared (Ruling R).
- A free-date scan at 23:59 in the scanner's zone expires at the day's end, so the shower has a
  minute to answer. A QR spar is confirmed face to face, on the spot (Ruling S).
- The viewfinder markup is copied between `QrScan.tsx` (web-public) and `ScanOverlay.tsx`
  (web-staff); left for now.

**Offline (hard rule 3).** Slice 5 touched web-staff only through the scanner move. The evidence
(Ruling N): the local E2E harness that CI's E2E job runs, before the commit (522 passed, with
`pad-offline-drill`, `pad-no-network-launch` and `pad-countdown-no-network`). The production
offline specs (`tests/e2e/06-offline-sync*`, `tests/e2e/40-offline-bout*`) run in `e2e-prod.yml`
after a deploy.

### 11septies.10 Comfort

Rulings 741-747. One
migration, 0271. Two comforts: a **daily limit** ("At most N spars a day") and a **spar reminder**
(10 minutes before an agreed Spar that has a time).

**The limit is a table, not a profile column (Decision 1).** `fightbook_daily_limits` has an `id
uuid` primary key, `global_person_id` (UNIQUE, constraint `fightbook_daily_limits_person_uk`, ON
DELETE CASCADE), `daily_limit smallint` and `updated_at`. RLS is on and no policy. The CHECK
`fightbook_daily_limits_range` says 1 to 20, as a `CASE … ELSE false END`. 20 matches the ask
throttle, and 0 is FightBook off, which already exists. No row means no limit. Policy 0187 let
anyone read a listed fighter's profile row, until 0272 (ruling 820) closed `global_persons` to both
web roles. A limit on that row would have turned ruling 660's "an instant no may be automatic" into
"an instant no from a fighter with no limit is a block". So the limit lives where only the API
reads it, and stays a table now that the profile row is API-only too.

**Where it bites (Decisions 2, 3; rulings 741, 744, 747).** Only in `fightbook_ask` (0271), and
only on a NEW ask to her. The function counts her live Spars on the asked `spar_day`, as asker or
receiver, `agreed` or `done`. An Event Spar and a free-date Spar on the same date both count. A
cancelled Spar does not count, so a cancel frees a place for the asks that come after it. The ask
then stores `not_this_time` when she blocked the asker OR she has a row and the count has reached it;
else `pending`. The clause runs after `not_again` and `already_asked`, like the block. So a
limit-stopped ask is the same row as a declined one: same columns, no reason, no notice, the same
`{ id }` and the same speed (ruling 672). The no-asking-twice rule follows it (ruling 747): the
asker cannot ask her again at that Event, on any day of it, even after a cancel frees a place. He
cannot tell the limit from a decline or a block. She can still ask him. The count runs for every
ask, whether she has a limit or not. A count that ran only for fighters with a limit would give an
instant no a timing face, and that face would say "this is a block". The SQL does the same work in
both cases.

**What the limit never stops (rulings 742, 743).** Her own Yes on a waiting ask goes through, and a
waiting ask stays until she answers it. A QR scan, a pick (it follows her own "I'm in") and her own
asks never read the limit. `fightbook_answer`, `fightbook_call_pick` and `fightbook_qr_log` are
not touched. A stray limit check copied into one of them is the regression to watch for.

**The race it leaves, accepted (Decision 4).** An ask that counts while one of her Yes taps commits
can land pending past her limit. She answers that ask herself, and ruling 742 lets every Yes
through. So the limit takes no lock on her day. The spec's "the daily limit counts under a lock on
the answerer's day" (`docs/superpowers/archive/specs/2026-11-10-fightbook-design.md`, "Constraints") is
moot: no Yes is ever capped.

**The settings route (Decision 7).** `GET` and `PATCH me/fightbook/settings` carry
`dailyLimit: number | null`. A number upserts her row on `global_person_id` and sets `updated_at`;
null deletes it; a missing key leaves it. Setting it needs only a profile (`requireProfile`), like
`showStars`. The patch schema's "say what to change" check accepts a limit alone. A save that sets
only the limit has no switch to write, so `FightBookSettingsService.saveSwitches` READS the switches
instead of updating them. An update with no column would skip the write and the answer would say
`enabled: false`, which the panel takes as the truth. In the web, `FightBookSettingsPanel.tsx` shows
a select: "No limit" or 1 to 20. A failed save shows an alert and keeps the old value.

**Merge and erasure (Decisions 5, 6).** `merge_fighters` (0271) inserts the merged profile's limit
onto the survivor; on a conflict the lower number wins, as the two switches keep the stricter value
(0265, 0268). The merged profile's own row stays where nothing reads it. Nothing moved, so the merge
record holds no key. `revert_fighter_merge` is not touched: a reverted survivor keeps the stricter
limit. Erasure and the data download are in §11septies.5.

**The spar reminder (Decisions 8-11; rulings 745, 746).** The scheduled notice kind is
`spar_starting`: preference `fightbook`, push only, no names ("Your spar starts in 10 minutes"), and
it opens My spars. `scheduleSparReminders` (`modules/fightbook/spar-reminder.ts`) sets it once, when
a Spar becomes agreed: after an ask's Yes or a QR request's Yes (`spar-requests.service.ts`) and
after a pick (`open-calls.service.ts`). It is started, not awaited, and never throws: a failure is
logged with the request id. It reads the Spar, and skips one that is neither `agreed` nor `done` or
has no time (every QR Spar: a scan stores no time, `fightbook_qr_log` in 0270 inserts none). `done`
counts because "We sparred" opens at 00:00 of the Spar day and can land between the Yes and the
read; the job is re-checked when it fires. It reads the start with `zonedToUtcIso(spar_day, spar_time.slice(0, 5), zone)` on
the row's own zone, so the time reads on the day's own date, as an open call does. The slice is
load-bearing: PostgREST returns a `TIME` as `15:00:00` and `zonedToUtcIso` takes only `HH:MM`. The
lead is fixed at 10 minutes (`SPAR_REMINDER_LEAD_MINUTES`); the fight reminder's per-account lead
setting is not reused. A Spar agreed inside its last 10 minutes gets no reminder (ruling 745). Both
fighters get one, one job per account; each fighter's reminder is set on its own, and a failure is
logged and does not stop the other.

**The re-check when it fires (Decision 10).** Nothing removes the job when a Spar is cancelled,
marked done or merged. `WANTED.spar_starting` (`workers/alert-still-wanted.ts`) asks again when the
job fires: the Spar is still `agreed`, AND the job's account still holds the asker's or receiver's
profile (`claimed_by_user_id`). If not, the job is dropped and logged as "no longer wanted". An undo
of "We sparred" before the minute needs nothing: the job is still queued and the Spar is `agreed`
again. `CHECKS.spar_starting` is null: a Spar is never public.

**Switches, and phone only (Decision 11, ruling 746).** The job carries `preference: 'fightbook'`.
`toJobData` in `notification-scheduler.worker.ts` carries it as a conditional spread, so the other
scheduled kinds queue the same data as before. The main switch is read at delivery, as for every
notice. The job carries no `email`, so `sendEmailFallback` returns without sending: a fighter with
no phone alert set up gets nothing.

**Accepted residuals (Decision 12).**

- A merge that moves a Spar to a profile held by ANOTHER account drops the old account's reminder
  when it fires, and nothing sets one for the new account. The referee alert has the same gap
  (`alert-still-wanted.ts`).
- A fighter who switched FightBook off keeps her agreed Spars (ruling 666) and still gets their
  reminder. The FightBook notices switch is what stops it.
- A time on an Event day reads on the day's own date. "Saturday 01:00" rings Saturday 01:00, as open
  calls already read it (Ruling F).
- The limit-stopped ask race above.

---

## 12. Authentication & Identity

MyClash uses a **two-tier identity model**: organizer-created Persons (the canonical roster) and Supabase Auth users (people who have claimed their profiles). Most participants never need to claim — they get the full event experience as guests.

### 12.1 The model

**Person** — created by the organizer. Holds name, email, club, optional HEMA Ratings link. Lives in `persons` table, scoped to one event. The Person row exists _before_ the user ever touches the app.

**Guest session** — created when a participant types their name, finds themselves in the roster, and confirms. Lives in `guest_sessions`, bound to one Person, stored as a signed httpOnly cookie + server row. Lasts until event end + 7 days.

**Claimed account** — created when the participant clicks a magic link sent to the email the organizer registered. Joins `persons.claimed_by_user_id` to a Supabase `auth.users` row. Persists across events and devices. An account holds one roster row at an Event: the database refuses a second (`persons_event_id_claimed_by_user_id_key`, 0220, ruling 296), because "which roster row is the caller here" reads one row. A claim that meets that refusal is an answer, not a silent success (ruling 300): `completeClaim` hands back `already_at_event`, `POST /me/claim-persons` counts it in `alreadyAtEvent` beside `claimed`, the emailed link redirects with `claimRefused=already_at_event`, the Google claim signs her in and answers the same claim page with the reason, for this refusal and for the check's four (ruling 307, `claimFromLink`), and any other failed claim write is a server error. Every claim door decides by the row's holder alone (ruling 580): the emailed link, the Google claim, "This is me" and joining an Event by oneself through one check (`claimRefusal`), the profile back-fill (`syncClaimedPersonRows`) by its own `claimed_by_user_id IS NULL` write; a row says `claimed` exactly when an account holds it, and the database refuses a status that disagrees (`persons_claim_status_holder_check`, 0262). The claim's write lands only on the row its check passed: held by nobody else (ruling 581) and still carrying the address the check read (ruling 582). A write that misses reads the row again and answers the change that won, `not_found`, `email_mismatch` or `held_by_another`, or `check_failed` when that read finds nothing wrong (ruling 583, `lostClaimReason`); a second read that fails answers as a failed first check does: `check_failed` with the database's words in the log at the link and the Google claim (ruling 60), a server error at "This is me", never "0 claimed". The profile back-fill's write requires the address it read too, one write per address as stored (ruling 582). Joining an Event by oneself looks at the list once more when its claim misses, and answers 409 `ROSTER_CHANGED` when the second claim misses too (ruling 582). A roster row that `POST /me/claim-persons` cannot read is a server error too, never "0 claimed". A row at an Event where the account already holds one is not offered in `claimable`. Both pages that claim by a tap say the link's sentence (`claimTapRefusalKey`) outside the row it is about, because the refused row leaves the list: the personal space above its card, the profile page in `NoLinkedProfile`. An account is on many rosters, so `/me` hands it no roster row: its name there is its profile's (`user.profile_name`, ruling 298). `/me` answers a server error, never "no role, no club", when the read of the account's platform role, clubs or League grant fails (ruling 295): the admin shells keep the page (`IdentityUnverifiedBanner`), and the landing pages (`/dashboard`, the pad's first page and its pistes page) say they could not check, with a Retry (ruling 295a). The admin sign-in door (password and Google, `hasAdminAccess`) fails the same way on those three reads: a server error, and "no access" only when the reads worked and found nothing (ruling 301); its two screens never say "not allowed" for a server error (`sign-in-failure.ts`): the password form says the shared sentence, the Google callback says the sign-in could not be completed. The maintenance lockdown refuses with its own code, `admin_lockdown`, on a 503 that keeps its words (`adminLockdownRefusal`, thrown by the sign-in door and by `LockdownInterceptor`; ruling 308): both screens say the lockdown for that code only, and a 503 with another code or with none is a server fault. The interceptor works from a list of address prefixes, matched against the route the router matched (`matched-route.ts`), never the raw address: the router decodes `%6F` and reads an absolute-form target as its path, and a check of the raw text let both past the lockdown. It locks `/admin/`, `/orgs/` and `/global-persons` whole, and only a save under `/events/`, `/tournaments/`, `/organizations`, `/clubs` and `/leagues`: a read there passes for everybody, so a signed-in Fighter on the public site and an account on the pad read what a visitor reads (rulings 327, 327a). It is not a lock of every save: routes with no prefix of their own (the roster, Pools, the schedule, Workshops, and the pad's scoring, which must stay open) are outside the list, and it stays so (ruling 333): the full stop is the second switch, read-only mode. `ReadOnlyInterceptor` refuses a save of anybody but a super admin (a pad's and a guest's too) with a 503 that keeps its words and carries the code `read_only_mode` (ruling 334). Six address prefixes pass: `/auth/` (an account's sign-in and its password reset; the doors there that make an account or a club refuse on their own, with the same refusal, ruling 341: the organizer sign-up form, its mailed link, which is a GET the interceptor never meets and is not spent, the Google sign-up and a Fighter's sign-up, through `assertNotReadOnly`; a sign-in link is mailed only to an address that already holds an account, because the auth server makes an account for a new address when it is asked for one: the door asks `linkWouldMakeAccount` of `modules/auth/read-only-link.ts` first and answers a new address as it answers any address, ruling 347; the auth server still makes an account at Google before the API is asked, so a refused Google sign-up leaves an account with no club; its own sign-up address `/auth/v1/signup`, which asks nothing of the API, is refused at the edge for everyone), the pad's `/staff-auth/` (a PIN's sign-in and sign-out, ruling 336), the pad's beat `/staff/heartbeat` (ruling 339: the Live board reads a pad's waiting hits from it, and a refused beat left the board on its last numbers, a green dot over a pad that held hits; each beat writes the pad's own `event_staff_accounts` line and its device report), a referee's call `/staff/attention` (ruling 952), `/public/` and `/health`. One exact path passes too: the MCP door `/api/v1/mcp`, because every MCP call is a `POST`, a question included; its tools only read, and a tool that writes refuses on its own (ruling 985, §28). A PIN sign-in still writes its `last_login_at`. `failureMessage` says that code in the reader's language. The refusal of a switch (`read_only_mode`, `admin_lockdown`, `signups_disabled`, `hema_ratings_off`, `ai_switched_off`) is an answer, not a fault: the exception filter does not report it to Sentry (ruling 340, `SWITCH_REFUSALS`), and still reports every other 5xx, an ops-runner failure included. The pad keeps its hits in order, counts no failed attempt, and its bar says maintenance with a Retry, not "offline" (ruling 335, `classifySyncFailure`). A 401 the API wrote at the password form reads "Wrong email or password" (ruling 309, `passwordLoginMessage`), and the password door answers that 401 only when the auth server refused the password: an auth server that is silent, throttled or failing is a server error. The guards keep their fail-closed reader. An offline pad opens the piste it last had, or its sign-in screen when it remembers none (§10.4).

The progression is opt-in at every step, and most participants stop at Guest:

```mermaid
stateDiagram-v2
  [*] --> Anonymous: opens a public event page
  Anonymous --> Guest: finds own name in the roster<br/>(signed httpOnly cookie + guest_sessions row)
  Guest --> Claimed: clicks the magic link sent<br/>to the organiser-registered email
  Anonymous --> Claimed: logs in directly on a new device
  Claimed --> Claimed: any device, any event

  note right of Anonymous
    Read-only: schedule,
    brackets, results
  end note
  note right of Guest
    "My next match", workshop
    enrolment, referee confirm.
    One device — no sync.
  end note
  note right of Claimed
    Crosses devices, edits own
    profile, can hold org roles
  end note
```

The line between Guest and Claimed is drawn at **anything that crosses devices or grants editing
rights** — see the capability matrix in §12.2.

**Runtime identity resolution.** Those three product-level tiers map onto four identity kinds the global
`AuthGuard` resolves on every request ([`auth.guard.ts`](../apps/api/src/common/auth/auth.guard.ts)). A
fourth kind, `staff`, has no place in the progression above: it is an event-scoped scorekeeper/referee
login issued from a PIN, not a participant identity.

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant G as AuthGuard (global)
  participant S as SupabaseService
  participant H as Route handler

  C->>G: request
  Note over G: identity is resolved ALWAYS,<br/>before the @Public() check
  G->>S: Bearer token? verify JWT locally
  alt valid access token
    S-->>G: claimed { userId, email }
  else guest cookie verifies
    G-->>G: guest { guestSessionId, personId, eventId }
  else staff cookie verifies
    G-->>G: staff { staffId, eventId }
  else nothing verifies
    G-->>G: anonymous
  end
  G->>G: attach identity to request

  alt identity is not anonymous
    G->>H: allow
  else route is @Public()
    G->>H: allow
  else AUTH_GUARD_MODE=enforce
    G-->>C: 401 Authentication required
  else shadow (default)
    G->>G: log "would-401"
    G->>H: allow
  end
```

Five details that matter:

- **Precedence is claimed → guest → staff.** The first mechanism that verifies wins; an expired or
  forged cookie falls through to the next rather than failing the request.
- **Identity is resolved before `@Public()`, never after.** `@Public()` gates only the _throw_, which
  keeps `identity` a total function on every request. Short-circuiting earlier would leave it undefined
  on the highest-traffic routes and let a later `identity ?? anonymous` quietly reinstate fail-open.
- **The guard verifies the access token locally**, without a GoTrue round-trip. The round-trip (with
  local-JWT fallback on GoTrue outage) lives in `SupabaseService.getAuthUser`, used where freshness
  matters — see §12.5.
- **No door reads its caller with `anon.auth.getUser`** (ruling 345). That call asks the auth
  server alone, so a signed-in organiser reads as nobody while it gives no answer: fifteen doors
  did. A door goes through `common/auth/request-user.ts`, or asks `getAuthUser` itself;
  `apps/api/src/common/auth/silent-auth-server.doors.test.ts` enters each of the fifteen with a
  silent auth server and refuses that call in any API source file. `PlatformRoleGuard`, on the
  platform staff routes, asked the auth server alone with a `fetch` of its own; it asks
  `getAuthUser` too (ruling 346), and the same test holds that only `SupabaseService` asks the
  auth server for `/user`. A tier held by a `platform_roles` row is read on every request, so
  its demotion takes effect at once. While the auth server is silent, and for at most the
  login's hour, a login it would refuse still passes: one of a banned or deleted staff account
  whose row still stands, one signed out or revoked by a password change, and a super admin
  held by the login's claim alone after that claim was removed.
- **The claims of a login do not say how the account signs in** (ruling 349). The auth server
  lists an account's `identities`; the user `getAuthUser` hands back while it is silent has no
  list. `modules/auth/sign-in-methods.ts` `signsInWithPassword` reads "no list" as "not known"
  and throws a plain Error: the security status answers a server error, and no account is
  deleted, until the auth server answers. `sign-in-methods.doors.test.ts` enters both doors.
  A reader that only decorates asks `passwordIfKnown` and gets nothing while it is not known:
  `/me` hands it as `user.has_password`, and the personal shell draws its footer (the address,
  the "via Google" tag) and the settings hub its address from `/me`, never from the security
  status (ruling 353). Only the security page asks that status, and it keeps the data export
  when the read fails.
  The auth server ends every session of an account when an admin call writes its password, the
  caller's own too. The password change and the password reset sign the account in again with
  the new password and hand out that login (ruling 352, `signInWithNewPassword`); when that
  sign-in gives no login of that account the password stands, the door clears the browser's
  login (it is ended, or it is another account's) and the account signs in by hand.
  Both doors hand their page `signedIn` (ruling 358): the two reset pages and the
  change-password box say "you are signed in" only for `true`, and with any other answer they
  say "sign in with your new password" and lead to the sign-in screen.
  Every call to the auth server's password door (`askPasswordToken`) is held to five seconds,
  the limit of the API's other calls to it (ruling 357): with no answer a sign-in is a server
  error, and a door that already wrote the password answers as above.
  The other calls of those doors and of the mailed-link doors go through
  `auth/auth-server-calls.ts`, each held to the same five seconds (ruling 360): the code of a
  mailed link or of a reset (`spendMailedCode`), the password write, the account delete. The
  auth server refuses a code that is made up, used or past its life with a 403. Every 4xx it
  wrote but a throttle is read as that refusal (`classifyGoTrueFailure`), and only a refusal
  is "expired": a throttle, a server fault, an answer supabase-js cannot read or no answer is
  a server error. supabase-js takes no signal, so the limit ends the wait, not the request:
  the auth server may still do what was asked. So a code can be spent after the door said it
  was not judged, and an account delete can land after its door answered a fault: the
  erasure receipt is written once the data is erased, BEFORE the account is removed (ruling
  367), so it stands either way. A removal that fails and is tried again writes a second
  receipt.
- **What an account deletion reaches** (`privacy/erasure-reach.ts`; a super admin's force cleanup
  delete runs the same erasure and receipt first, ruling 1263, while a safe delete refuses an account
  that holds a reference): the profile and the Event rows
  the account claims, every profile merged into that one, transitively, that no account holds (ruling
  1262: an anonymisation too), and an Event row linked to a reached profile that no account claims, when
  it carries the account's own confirmed address (rulings 1261, 1269). The link alone is no proof: an
  import finds the profile by a HEMA Ratings id, a name and a Club that its owner types. A merged-away
  profile keeps `account_deleted_at` after a revert of its merge, so it stays hidden. A deletion leaves
  alone a row another account claims, whatever profile it is linked to, a linked row that carries
  another address or none, and a row that is not linked. An anonymisation, a super admin's act, reaches
  every linked row. Each clears the personal columns (`GLOBAL_PERSON_NULLED`,
  `PERSON_NULLED`); names and Clubs stay on the results (ruling 106). It reads again until a read
  finds nothing new, so a row an import lands meanwhile is cleared too.
- **What "Download my data" reaches** (`privacy/subject-export.service.ts`, ruling 1276): only what
  is surely the account's, the reach of its deletion (`findReach`, one owner): the profiles it
  claims and those merged into them, and the Event rows it claims or that no account claims, are
  linked to a reached profile and carry its confirmed address: the rows themselves and what hangs on
  them (Registrations, team seats and their bouts, guest-pass device data, results). A row linked to the profile by a name and a Club alone may be a namesake's, and is
  left out. An account server that does not answer fails the download; it is never a smaller file.
- **Addresses in a people draft** (slice S6, rulings 1053, 1060; `privacy/draft-addresses.ts`, the one
  owner of "an open draft that holds this address", `people_emails @> '["…"]'`, as stored: trimmed,
  lower case, `storedAddress`). An account's deletion closes every open draft that holds its confirmed
  address, or the address of a roster row it claims, of the profile it claims or of a profile merged
  into that one; an anonymisation closes those of every address it clears, the merged profiles' too.
  Each does it before it clears the addresses, so a retry finds them, and
  once more when its passes are done, for a draft saved meanwhile. When that second time fails, a
  retry of a deletion finds only the address the account confirmed, and a retry of an anonymisation
  finds none. A draft missed that way, or saved later, waits for its answer, or for the daily
  clean-up. The whole draft is closed (ruling 1061.10). The addresses are stored by place, so the entry
  at the place of the person's address is taken for them: its name, club and HEMA Ratings id go in the
  same write (ruling 1067), even at an Event they were never added to. So does whoever has the same whole
  name in that list and no address there: an entry with none, or somebody skipped. This write leaves an
  entry with another address, and the others of the list; the look for the names below then takes a
  namesake among them too, for the list no longer holds an address. When a parent gave one address for two people, the entry
  at that place is the first of them, for the second was skipped: so its name is looked for in no other
  draft, unless neither the roster nor a profile gives a name. It is then all there is, and is looked for
  in the other drafts of that Event, and of no other. The draft leads to its Event, where the names below
  are then looked for: in the skipped, in the list this one superseded, in a draft an Apply won meanwhile.
  The write is on the draft as it was read (`writeDraftAsRead`), else the draft is read again: an Apply at
  the same time wins or loses whole. The receipt counts the drafts and holds no address. The daily sweep
  (`RetentionService.runSweep`, 05:00 UTC) closes the same way every `people_add` draft created more than a
  day ago and still open. It does so before it reads the retention settings, so the switch cannot stop it,
  and a failure is reported and does not stop the sweep. The draft keeps one neutral code for both causes
  (§26.4), so the words never say why. Marie can still guess: a draft of one person, closed before the day
  is over, was closed because this person left.
- **A name in the drafts** (ruling 1067; `privacy/draft-names.ts`, who is who in `draft-name-walk.ts`).
  Both erasures replace the person's name in the stored actions of every draft, open or closed, of the
  Events where they have a Person, are on the referee list or have a referee role, or where an open draft
  holds their address, by the marker "Anonym. 1a2b3c4d" (`pseudonymFor`), and take out the club and the HEMA
  Ratings id beside it. An anonymisation stores the same marker as the person's name. It reads the same in
  English and in French, so no page, pad, TV, print, email or CSV file translates it (ruling 1086;
  `@myclash/types/removed-profile`). The results keep the name after a deletion (ruling 106); the drafts do
  not. An `assign_referee` action holds no name: its words read the referee list, and say the marker for a
  deleted account (`readReferees`).
  - **Who is them.** Any id a draft keeps, wherever it stands: the Person (`personId` of a Registration
    draft), the profile (`personId` of a referee draft, `userId`), the Registration (`registrationId`,
    `entrantId`). With no id, a name is a person's only in the lists that hold people
    (`PEOPLE_WITH_NO_ID`: the people and the skipped of a list to add, the skipped of a Registration
    draft, the entries of a removal, who goes on in a draw of individuals), so a Club, a piste, a Pool or
    a team of that name keeps it. There they go by the whole name, as `sameNameKey` folds it, or by their
    HEMA Ratings id. A `personId` that no Person and no profile has any more counts as no id: an
    organiser deleted their Person and added them again. A namesake with a living `personId` keeps the
    name; one with none goes too (accepted). The names are those of the roster and of the profile, and
    those a draft gives beside an id of theirs ("Paul Martn", corrected since) when they share a word with
    one of the first (`common/fold.ts`): an organiser can type a new person over the row of somebody who
    cancelled, and the row keeps its id, so another name there may be somebody else's. When the roster and
    the profile give no name (an anonymisation tried again), any name beside an id of theirs counts, even
    that of whoever had the row before: a name left behind is the worse harm. **A new kind of action
    holds `personId` beside each person's name.**
  - **How.** An open draft about them is closed in the same write (`closedDraft`). Each write is on the
    draft as it was read (`updated_at`), else the draft is read again; a closed draft's date moves by one
    millisecond. It runs straight after the drafts that hold an address are closed, before what finds
    the person is cleared, and once more after the passes, as for the addresses; a deletion also looks
    again before it clears the address of a roster row. Every draft is read before
    the first write, and those that teach a name are written last, so a try that fails half-way leaves the
    name where the next one learns it. The receipt counts `organizer_ai_assistant_drafts` (closed) and
    `organizer_ai_assistant_drafts.names` (a name replaced), a draft once in each. An
    organiser's page prints the marker as the draft stores it.
  - **What it does not reach.** The free text of a draft (`prompt`, `summary`, the warnings of
    `validation_state`) and the in-app chat's messages: an organiser or an AI wrote them. A draft of an
    Event where every link to the person (the Person, the referee list, the referee roles) was deleted
    before, or to which they were never added, once no open draft there holds their address: nothing leads
    there. An erasure that fails between the close of the draft with their address and the end of the
    look for the names right after it loses such an Event for the next try. A spelling that neither the
    roster, nor the profile, nor a draft beside an id of theirs gives, in any Event. A
    former name that shares no word with the ones they have now, where the draft holds no id. A draft saved
    after the erasure: it stores the name again if the roster
    still has it, as it does after a deletion. When an anonymisation fails half-way and is run again, the
    roster and the profile say only the marker, so a draft saved between the two that holds no id keeps the
    name, unless another draft gives it beside an id of theirs. A deletion that is run again still knows
    the name, but no longer a spelling the drafts taught, a HEMA Ratings id it cleared, or a linked row
    whose address it cleared. The HEMA Ratings id of a row that lands after a deletion's last pass is not
    known either: only its name and its id are.
  - **Whom it can take too.** Somebody else can leave the old lists when a row changed hands. A name beside
    the id is learned when the two share a word: a given name, a family name, or a particle ("de", "van").
    A row typed over keeps
    the HEMA Ratings id of whoever had it before, and their entries go by it. And when "Paul Martin" is
    typed over a row that Anna's account claims, the deletion of that account takes Paul's name for Anna's.
- **A people draft in "Download my data"**. A person whose confirmed address an open draft holds gets
  their own entry in `events.csv` (name, club, HEMA Ratings id, address, Event, date), and nobody else
  of the list. The organiser who wrote a draft of the three people types gets its type, its dates and
  what became of it, from a list of the columns that stay (`subject-export.scrub.ts`; Art. 15(4)).

`AUTH_GUARD_MODE` defaults to `shadow`: the guard logs what it _would_ have rejected instead of
rejecting, so the enforcement flip can be made once the would-401 log is clean.

### 12.2 Capability matrix

| Capability                                  | Anonymous | Guest             | Claimed              |
| ------------------------------------------- | --------- | ----------------- | -------------------- |
| Browse public schedule, brackets, results   | ✅        | ✅                | ✅                   |
| See "my next match", "my pool"              | ❌        | ✅                | ✅                   |
| Enroll/cancel workshop sessions             | ❌        | ✅                | ✅                   |
| Confirm/decline referee assignment          | ❌        | ✅                | ✅                   |
| Mark favorite fighters (accompanist)        | ❌        | ✅ (this device)  | ✅ (synced)          |
| Subscribe to push notifications             | ❌        | ✅ (this device)  | ✅ (cross-device)    |
| Use a second device                         | ❌        | ❌ (re-pick name) | ✅ (login link)      |
| Edit own profile (display name, bio, photo) | ❌        | ❌                | ✅                   |
| Change login / roster email                 | ❌        | ❌                | ✅ (new-email link)  |
| Promote Person → global Fighter profile     | ❌        | ❌                | ✅                   |
| See full email address (instead of mask)    | ❌        | ❌                | ✅ (own only)        |
| Access organizer admin                      | ❌        | ❌                | ✅ (if granted role) |

The line between Guest and Claimed is deliberately drawn at **anything that crosses devices or grants editing rights**. Casual users never need to claim. Power users get a one-time magic link.

### 12.3 First-arrival flow (the critical UX)

1. Participant opens `app.myclash.fr/e/<event>` on their phone.
2. Onboarding asks: "What's your name?" (single text input, not separated into first/last — easier on mobile).
3. As they type, the app debounces and queries the lookup endpoint:
   ```
   GET /api/v1/events/:id/persons/lookup?q=jean+dup
   →  [
        { id, given_name, family_name, club_label, masked_email },
        ...
      ]
   ```
4. Match list appears with **club name visible, email masked** (`j***@gmail.com`). The combination of name + club is sufficient to disambiguate in 99% of HEMA cases.
5. Participant taps their entry.
6. Server creates a `guest_sessions` row, sets a signed httpOnly cookie (`mc_guest=<jwt>`), returns the Person details.
7. UI: "Welcome Jean. Your matches are in the schedule. Want to get push notifications and use this profile on your tablet too? [Send me a login link] [Maybe later]"

If "Send me a login link": email goes to the organizer-registered address. Click → claimed account. From then on, no name typing, just email-based login.

### 12.4 Edge cases

**"I'm not in the list"** — the lookup endpoint returns an `[I'm none of these]` option. Tapping it surfaces:

> _Only people pre-registered by the organizer can use this app. If you should be in the list, please find an organizer at the registration desk._

This is intentional — preventing self-registration is what makes guest sessions safe. Without it, anyone could type "Pierre Lambert" and act as Pierre.

**Name collision (two Jean Dupont)** — the lookup shows both with club names. If both are at the same club, masked emails plus a creation-date hint disambiguate. Worst case: force the magic link.

**Spelling variations** — the lookup uses fuzzy matching (Postgres `pg_trgm` similarity). "jean" finds "Jean", "Jéan", "Jean-Pierre". The organizer's CSV import should normalize accents (`unaccent`) on the lookup side, but preserve the original spelling for display.

**A name an account holds is not a guest's to pick** (operator ruling 265) — a guest session takes no proof, so on a claimed Person it would let anybody read and act as the account's holder (their Workshop bookings, their schedule, their pass). `POST /events/:id/guest-sessions` refuses such a Person with the code `PERSON_HAS_ACCOUNT`, and `ParticipantIdentityService` reads a guest session opened before the claim as no identity. The holder signs in.

**An account signed in on a guest's phone is never the guest** — Ben signs in on the phone where Anna picked her name. At an Event where he has no Person, `ParticipantIdentityService` answers "nobody", not Anna: her pass, her schedule and her bookings are not his. A guest session counts only for a caller with no login.

**Switching devices as a Guest** — the participant types their name again on the new device. They get a fresh guest session on Person X. Push subscriptions are per-session (per-device), so each device subscribes independently. That's fine — Guest is explicitly "this device only."

**Email typos by the organizer** — if the participant's email in the roster is wrong, they can't claim. The organizer admin has an "edit person" form. After a participant has claimed a profile, they can change their login/roster email through `/e/<eventSlug>/profile/email`; the new email must confirm by link before Supabase Auth and all claimed Person rows are updated.

**A claimed row carries its holder's email** — a claim needs the roster row's email to be the account's own. A change of the account's email (the participant's own, or a platform admin's on the Accounts page) rewrites it on every Person row the account has claimed, and is refused whole when another row of one of those rosters already has that email. An organizer's edit that leaves a claimed row with another email, or with none, frees the row: it is unclaimed again, and the usual rule offers it to the account whose email it carries.

### 12.5 Implementation notes

- The lookup endpoint uses Postgres `pg_trgm` indexes on `unaccent(given_name)` and `unaccent(family_name)`.
- Guest session JWTs are signed with a separate secret from Supabase auth (`MYCLASH_GUEST_JWT_SECRET`) to keep them strictly bounded — they never grant access to anything beyond their Person.
- All admin actions (organizer/super) require **Supabase claimed accounts** with the appropriate `OrganizationMembership` row. Guest sessions cannot administer anything, ever.
- Email masking: show first character + asterisks + domain first character + `***` + TLD. `jean.dupont@gmail.com` → `j***@g***.com`.
- Guest actions go through the API, which checks the guest session itself; no RLS policy reads a guest claim (and since `0273` no signed-in reader reads through RLS at all).

### 12.5bis Authorization on the write path — where the boundary actually is

**`AuthGuard` is authentication only.** A 200 from it means "we know who you are", never "you may
do this". It is global, so every route needs identity unless marked `@Public()`.

Authorization lives in the service layer, behind `assertOrgRole` — and this is the part that is
easy to get wrong: **every event-scoped write goes through the service-role Supabase client, which
is `BYPASSRLS`.** RLS does not apply on that path. The service-layer assertion is not defence in
depth; it is the whole boundary. A write that skips it is unguarded, whatever the table's policies
say.

`apps/api/src/common/auth/event-authz.ts` is the shared form, resolving the org from the row rather
than trusting the request. `MANAGE_EVENT_ROLE` is `'editor'`.

**There is no platform-role bypass, deliberately.** A platform admin who is not a member of the org
is refused, matching staff, leagues and workshops. `events.assertOwnerOrSuperAdmin` is not a
counter-example — that guards ruleset re-pinning, a `super_admin`-exact data-integrity override.
An admin who must edit a customer's schedule gets added to the organisation.

Two related failure modes worth knowing: `@PlatformRole` on a `GET` is a silent no-op, and a guard
that resolves the event by a params **name** fails open on a route that spells the param
differently. `EventReadOnlyGuard` (`apps/api/src/common/event-readonly/`) refuses every write to an
archived Event, and the routes marked `@BlockOnCompletedEvent()` on a completed one.

An Event archives itself a day after both its end date and its last Tournament's completion, and,
while its photos are not Off, once its photo upload window has closed (ruling 441;
`workers/event-archive.worker.ts`). Nothing un-archives it, so the guard's reach is the
Event's whole afterlife. `resolve-event-id.ts` finds the Event of a write from the route the router
MATCHED (`request.routeOptions.url`) and the decoded params, never the address as written: the
router decodes `%61` before it matches, and a pattern run over `request.url` was passed by one
encoded letter. Each `segment/:param` pair is read through a table from the row to its Event,
keyed on the segment (a param named `eventId` is an Event reference wherever it sits); then a
uuid in `body.eventId`. A write nothing places passes, so
`archived-lock.routes.test.ts` lists every write route of the API and fails on one that is
neither placed, nor opted out, nor filed with its reason in `common/testing/archived-lock-ledger.ts`
(ruling 222).

`@AllowOnArchivedEvent()` marks what stays open, each by a ruling: deletion requests and their
review, a Workshop or Event rating (223, 223a), a roster row's edit but not its deletion (222b),
a League link, its request, its detach and the League recompute (224, 224a), an organiser's
delete of an Event photo (privacy), approve of one (443) and Keep of a reported one, and a
phone's Report of a public photo (447: an archived Event's photos stay public until their
deletion date), and the score
corrections, which follow the rules of a completed Event (222a): `FrozenResultsGuard` reads
completed and archived alike, so an Exchange's void goes through a super admin's review and a
forfeit's void is a super admin's in its handler (no caller reaches it over HTTP, see 250 below);
an Exchange edit and a penalty void have no review, so on an
over Event they are a super admin's too (231); a penalty review asks no review, on a completed
Event as on an archived one. A hit or a card from a pad's queue passes the lock too (240): the
handler answers one the server already holds with the saved row, and `FrozenResultsGuard` refuses
a new one, so a pad that reconnects after its Event archived drains as it does on a completed
Event. For the same two routes `StaffService.authorizeMatchScoring` is asked with
`'leave-to-handler'` (240a): it still asks who may score (an account's role; a PIN session's token, account, Event and piste) and
no longer refuses because the Event is over, which it does for every other pad write. Refused by
the lock or by that check, a saved hit and a new one look alike to the pad, which keeps both
pending for ever. A PIN session that has ended still answers 401. The four corrections (an
Exchange's void, restore and edit, a penalty's void) are asked with `'leave-account-to-handler'`
(249): an account reaches the handler on an over Event, a pad's PIN session is refused as on every
other pad write. Until then that check refused everybody, a super admin included, so 222a and 231
were unreachable over HTTP. On an over Event a super admin passes the check with no role in the
club (251), at these four routes and at the two queue routes; on a running Event the role is asked
as before. Every other result write (a status, the clock, a round, a colour swap, a reset, a
bout's void, a forfeit and its void, an unlock) stays refused to everybody on an over Event (250);
`result-writes.over-event.test.ts` holds each from its controller. The READS of a bout's record
(its audit trail, its live forfeit) are not result writes: `StaffService.authorizeMatchRecordRead`
lets an editor of the club read them whatever the Event's status, and a super admin with no role
on an over Event (255). Three more reads answer on an over Event (259): the undo preview, a
bout's card rules and its card history go through `StaffService.authorizeMatchScoringRead`, which
asks who may score (the role, or the pad's session, Event and piste) and skips the over-Event
refusal alone. The undo preview then says `frozen` to everybody, a super admin included, because
every undo is refused there. A waiting correction request that a direct correction answers is
closed by that correction (`matches/answered-requests.ts`): the same void or restore closes it as
approved (253), an edit of the hit closes a void request as rejected with a fixed reason (254), and
every approval tells who asked, as a rejection does (253a). A reset voids the hits of its bout, a
finished bout or a running one, and of every later bout it reverts: it closes the requests on
those hits as rejected with a fixed reason, writes each close in the audit trail, and tells who
asked after its last step (257, 260). A later bout's requests are closed right after its own
revert: a later step that fails then strands none. A hit from before its bout's last reset is
not restored (275): `matches/hit-before-reset.ts` compares the time the server saved the hit with
the time of the bout's newest `reset_match` line, and refuses with the code
`exchange_from_before_reset`, before the lock and before the review, so a direct restore, a
request and an approval are refused alike. Three doors delete a whole phase and its bouts with
it: the forced "generate Pools again", "Regenerate bracket" and "Delete bracket"
(`phases/discard-fought-bouts.ts`). When a bout of the phase reads running, paused or completed,
only the organisation's owner passes (279); an admin is refused with the code
`discard_requires_owner`. The bar reads the bout's status. The status route
(`PATCH /matches/:id/status`) refuses `scheduled` (281): it writes the status alone, so the bout
would keep its hits and read unplayed. A bout goes back to unplayed by a reset only. It refuses
`running` and `paused` for every bout (S9, in its DTO; 338 refused them for a completed bout):
it wrote no clock row and no count, and the clock's Start and Reopen are the ways in play. A new hit or
card for a `scheduled` bout is refused with the code `bout_not_started`, after the replay probe
(286, `matches/bout-not-started.ts`): a pad starts a bout online, so such a hit was scored before
the bout was put back; the pad holds it, and the scorer sends it again or discards it. A DIRECT
card (given from the corrections drawer, through the queue) is taken before the start, for a Fighter late on
the piste (286a). And a new hit or card scored before the bout's last reset is refused whatever
the bout reads now, with the code `scored_before_reset` (290): the rule reads the PAD's time
(`occurredAt`) against the newest `reset_match` line, because the server never saw that hit; the
pad holds it with Discard alone, and Retry on the pad's bar leaves it held: Retry sends only the
held hits a new send can cure, and is not offered when such hits are all the tablet holds (291,
`offline/can-send-again.ts`). `assertBoutTakes` is the one question both create doors ask.
The Pools door
also wants the discard said (`discardScoredResults`): without it the 409 carries the code
`scored_bouts_would_be_discarded` and the count, which the Pools page shows in a second confirm
(280). The two bracket doors want it too (285): the bracket page never says the discard on the
count it made itself, which can be a bout late; the server refuses, and the page shows the
server's count in a confirm whose yes sends the discard. At the three doors the discard is the
COUNT that confirm named (288): when the server finds another number, it refuses
again with its count, so nothing goes on a number nobody read. The assistant's apply names who applied
and never says the discard, so a draft over fought bouts is refused for everybody, the owner too
(284). A request goes with its bout by the cascade, so "Delete bracket" first closes the
requests that wait on the phase's bouts, as a reset does, with `answeredBy: 'bout_deleted'` in the
audit line, and tells who asked once the delete has run (276, 277). The two generations read them first,
and write the same audit line and tell who asked only once their one write is done (§11quater.1). A reopen that keeps the hits (a clock reopen, a status
change) closes no request of that bout: the request still names a hit that counts, and it waits
(260). These notices
ring a phone only: they carry no email (256). A request's saved reason is read by a reviewer of
either language, so the pad's "clear last" reason and the reason of a request that came with none
are one sentence in French and English (258). The guard's refusal
carries the code `event_results_frozen`, which
the pad (its refused-hits inbox included) and web-admin say in the reader's language. The lock's
own refusal carries the code `event_archived`; `failureMessage` of `@myclash/api-client` says it in
the reader's language on every screen of web-admin and web-public that shows a failed call through
it (ruling 234). On a COMPLETED Event the same lock refuses the routes marked
`@BlockOnCompletedEvent()` with the code `event_completed`, said the same way (289): these two are
the only coded refusals that function maps. Two of those routes add an entrant: a Registration
(`POST tournaments/:tournamentId/registrations`) and a place on the waiting list
(`…/waitlist`), as the team doors already did; nobody is entered after the end (ruling 1051).
The persons page says that refusal in its own words, naming the Tournaments or the people
(`toastEventOver`), because `failureMessage`'s sentence is about the plan. The promote from the
waiting list and the status doors keep their own rule: an Event that is over is a super admin's
(`FrozenResultsGuard`). A Tournament restored from an archive is
refused into an archived Event by the restore itself. web-admin offers the roster edit
and the League panel on an archived Event (222d).

A bout waiting for a Fighter (a bracket placeholder, or a side still to come) takes no Start,
hit, card or colour swap (operator, 2026-11-24, `matches/bout-sides.ts`): each door judges the
sides of the row it read through `sideKey`, so a team's side is a known side, and refuses with
the code `bout_side_missing`, a 409 the pad holds with its Retry. A hit, a card (a direct one
too) and a Start sent late meet it after their replay probe. `assertBoutTakes` takes the sides
or `'not-judged'`, never nothing: protests say `'not-judged'`, as they are outside the ruling. A
card void and the side swap are not judged. The pad asks the same of the bout on its screen
(`lib/bout-sides.ts`): Start, the scoring buttons, the colour swap and the direct card are
greyed, a protest tap on the empty corner is refused, and the bout says why. The pad derives
each corner's side, a Registration or a team, with `sideOf` (`lib/bout-sides.ts`): a card, a
protest and a forfeit go to that side, and a side still to come is null, which matches no card or
protest row (`isRowOfSide`). The shared timelines and protest chip of `@myclash/ui` hold the
same rule inline (`rowSide`, `liveProtestsOf`): they ship on every public page, whose page-load
budget had no room for an import.

A correction moves a finished bout's RESULT with its score (rulings 225 to 230;
`matches/correction-outcome.ts` is the one owner, asked by the recompute). On an over Event
nobody can end the bout again, so it stays completed and names its result as the End button
would: the engine's answer while the cap or the doubles ceiling still ends it, else who leads,
and a draw only where the phase's level chain allows one. A Swiss bout with a later round drawn
is treated the same way, because its reopen is refused. On a running Event a bout the engine
no longer ends still goes back to its referee; one that is still over with another result names
it at once and re-feeds the next bracket slot. A bout that did not end on the board (a forfeit,
a black card, a spent series, a result with no end reason) never changes its winner. A bout that
holds the result of a live `match_forfeits` record (a forfeit, a black card, an organiser's
override) is not scored from its sheet at all (ruling 322, `ScoringService.heldByLiveRecord`):
a late card or a correction is saved on the sheet, and the bout keeps the record's score, winner
and status. Both are asked: the row (completed, with a record's end reason) and the record
itself, so the hold ends with the record. A clock End on a bout already completed stops the
clock and writes no result (`timeLimitResult`): a forfeit, a black card and the points cap
complete the bout first, and the End once wrote `time_limit` over their reason. A bout put back
in play carries no result (ruling 331, `noResultColumns`): the clock's reopen and a Start on a
bout a forfeit ended before it began clear the winner and the end reason, so the next End names
who leads on the board. `PATCH /status` takes no bout out of completed (ruling 338): it read no
sheet and put no score back. A voided bout keeps its own. A bout completed through it names its
winner, `winnerSideId`, one of its two sides, a Fighter or a team (ruling 1010, `winner_not_in_bout`), and clears the end reason: a
result by hand is its winner alone. A level bout the clock ends as a draw stores `time_limit` with
no winner; a clock End on a best-of bout still in play is refused (`series_not_decided`), since
its rounds end it. Under survivor (`survivorInForce`, both sides teams) a team out ends the bout
`team_out` for the side not out; both out on one hit, the board's leader wins, and a level board
follows the phase's level rule (ruling 1232). A clock End there is refused `time_not_finished`
while the bout is in play and time is left (nobody out, or both out on a level board in a phase
that may not end level), and always in a phase with no time limit (rulings 1289, 1290,
`survivorEndRefused`, which asks `survivorTimeLeft`, the pad's own test). It does not read who is
out. So a held End from a tablet whose count differs from the server's (a cleared stamp) gets
survivor's words, "No team is out yet", even where both teams are out and level; "keep fighting"
is still the right act. Named, not fixed. A correction after `team_out` that leaves no team out follows the
rule above. While the bout can still be ended again, it goes back to its referee. Once nobody can
end it again (the Event is over, or a later Swiss round is drawn), the board decides: its leader
wins a `time_limit` result, even the team that was out, and a level board follows the phase's
level rule, a draw or the refusal `correction_leaves_bout_level` (ruling 1297). A later bout
already fought refuses the change in either case, when the result would change
(`correction_later_bout_fought`).
A clock action over HTTP goes through `ScoringService.clockAction`: a bout that holds the result
of a live record which cut it short (the record found it not completed) reads its sheet again once
the clock has put it back in play. A bout fought to its end does not, by the board, under an
override, or under a record whose send stopped before the bout was completed (`holdsResultOf`: the
winner and the end reason are not the record's): a sheet at the cap would complete it again at once. An override over such a bout wrote its own score, so the
door puts back the score the override found (ruling 332), in a write that names the score the
row carried: a hit scored since keeps its own. The colour swap is refused on a held bout
(`match_held_by_forfeit`): its score would stay on the wrong Fighters. The swap is one call of
`swap_exchange_sides` (migration `0294`, ruling 1193; again in `0295` and `0297`): the bout's two
sides whole, its stored score, the round wins and closed rounds of a series, and each hit's colour,
points and slot stamps move together or not at all, and the function asks
again whether a forfeit holds the bout. A finished bout stays finished, with its winner
(ruling 1206). A score that cannot be read again after the swap landed is reported, and the swap is
answered as done: a second press would swap back.
An End on a single fight in play first compares the stored score with the sheet's and saves the
sheet's when they differ (`SheetEnds`, rulings 1156, 1157): a score write that failed after a hit
(ruling 1155) must not name the winner. That read or write failing is a 500, before any clock row,
and the pad sends the End again. `MatchForfeitsService.voidForfeit` asks the recompute again once it has put
the bout back in play, and for each Pool bout of a cascade it puts back in play (ruling 330). A
bout it restores as completed (an override over a fought bout) is left as restored: what was
added to its sheet meanwhile counts at the next correction. On an over Event a grand final that the losers' side now wins makes no second final: the final ranking
reads the grand final while no reset was played.

A correction lands whole or not at all (226). When it would change the result of a bout that
FEEDS a bout already fought, or leave a level board where no draw is allowed, it is refused with
nothing written (`correction_later_bout_fought`, `correction_leaves_bout_level`). There is no
transaction, so the four correction doors (an Exchange's void, its restore, its edit, a card's
void) ask `ScoringService.assertCorrectionLands` before their first write, about the sheet as it
would read (`matches/correction-preflight.ts`). A Swiss round or a bracket seeded from a ranking
is not fed by one result, so neither refuses (228). A new Exchange and a new card do not ask:
that path is the pad's offline outbox. An edit is two writes, the void of the old hit then the new
one (`matches/exchange-edit-saves.ts`): a void that fails stops it, and a new hit that fails puts the
void back, so no hit is lost (ruling 1153). Each write names the state it expects, so the second of
two edits is refused and a put-back takes back its own void alone; the bout keeps its result, as under
a colour swap. A correction that landed whose score cannot be read again is reported and answered as
done (`rescoreAfterSave`): a second press would undo another hit. A bout in play is scored again by
its next hit or End. A finished one takes neither: it keeps its old score and its winner, who stays in
the next bracket slot, until another correction or a Reopen.

A best-of series holds one result per CLOSED round, in `matches.rounds_json` (ruling 247;
`matches/closed-round-correction.ts` is the one owner). A closed round's score follows its own
sheet: the recompute counts each closed round again from the Exchanges and cards that carry its
`round_number`, and writes the snapshots when one changed. Its winner never moves, because later
rounds were fought from it: the same four doors refuse, with nothing written, a change that would
give a closed round to the other Fighter, leave it level, or take a round off the doubles ceiling
that closed it (`correction_changes_closed_round`), whether the series is finished or not. So the
round wins and the series winner cannot move. Only a change that DOES this is refused: a round
already out of step with its sheet refuses nothing, and the recompute keeps its snapshot and logs
it. The one exception is older and kept: the last closed round, when the engine closed it and its
sheet no longer ends it, is reopened (and a clinched series un-completed, best effort). Not where
nobody can take the series back out of completed (247a): on an over Event, with a later Swiss round
drawn, or once a bout fed by the series was fought, the round that clinched it is a closed round
like any other (`reopenableRound`). A colour swap moves the closed rounds and the round wins with
their Fighters (`0295`). Known limit: a series a forfeit record holds is not recomputed at all
(ruling 322, above).

### 12.6 Roles (unchanged from earlier draft)

```
PlatformRole:
  - super_admin     : you; full platform access
  - none            : default

OrganizationRole:
  - owner           : full org control, billing (future), member mgmt
  - admin           : event creation, all org events
  - editor          : assigned events only
  - scorekeeper     : assigned Lices only (records exchanges)
  - referee         : assigned Lices/matches (calls actions on the piste)
  - workshop_lead   : can edit workshop content for assigned workshops
  - read_only       : view-only access (e.g. press, partners)
  Of an Event's people, every role below editor reads names and Clubs, never the email, birth date,
  gender category or notes (rulings 1259, 1267, `mayReadContactFields`); platform staff read them.

ImplicitRole (no row needed, derived from claim status + relations):
  - competitor      : Person has registrations in this event
  - workshop_attendee : Person has workshop_enrollments in this event
  - public          : anonymous or unclaimed without other roles
```

OrganizationRole grants always require a **claimed** account. They are never given to guest sessions.

### 12.7 Authentication mechanisms (v1)

- **Magic link via SMTP** (Supabase Auth) — primary mechanism for claimed accounts. Used for organizer login, super admin, and Person claim. Email is the canonical identity. GoTrue only makes the one-time code. The API builds the mailed link itself (`apps/api/src/modules/mail/mailed-link.ts`, `mailedLink`): one of our own doors with the code as `?token_hash=`, which the door spends with `verifyOtp` of type `email` (a password reset: type `recovery`). GoTrue's own `action_link` is never mailed: on this stack it points at `/verify` on the public site, which nothing serves, and behind it GoTrue hands the session over after a `#` that no server door can read.
- **Email + password** (Supabase Auth) — also enabled for organizer accounts, for users who prefer a password to magic-link emails. Chosen on the page a sign-up's mail opens (never at the sign-up form), used at login.
- **A Fighter's sign-up stores no password** (ruling "Pre-takeover", 2026-10-16). `POST /auth/public-signup` takes the address and the legal acceptance only: `signupAccount` makes the account with no password (`createUser`), and `generateLink('signup')`, which supabase-js types with a password, gets a random throwaway that GoTrue v2.198.0 does not store for an account that exists (proven 2026-10-17 on v2.195.0, probed again on v2.198.0 on 2026-11-24: the hash GoTrue gives a password-less account stays unchanged and the throwaway does not sign in). The mail ("confirm your address and choose your password") opens `app.${DOMAIN}/auth/choose-password?next=…&token_hash=…`. Opening that page sends nothing. On submit, ONE request, `POST /auth/public-choose-password`, runs `AuthService.choosePasswordFromCode`, the one owner of "spend the code, choose the password": the password is checked (a weak one leaves the code unspent), the code is spent (the account is the one the CODE names), the profile is linked, the password is written, and the account signs in with it (the write ends every session, ruling 352). The answer is `{ saved, signedIn, next }`: `saved: false` (the auth server refused the write) and `saved: 'unknown'` (it gave no judgment, `writeChosenPassword`) leave her signed in by the code's session, so the page offers the security page's "Set a password" link. A refused code is a 401 `link_expired` (the page offers "Forgot password?": a recovery mail works on an unconfirmed account), a code nobody judged a 200 `link_unchecked` (`uncheckedLinkOrThrow`). Any mailed sign-in code opens that door: for the mailbox holder it is a reset door too. Before this, a stranger who signed up with Léa's address kept a password that opened her account once she confirmed it.
- **Organizer sign-up doors** — three doors make an organizer account and its club: the form (`POST /auth/signup`, which mails the link and takes no password), the "choose your password" door of that link (`POST /auth/signup-choose-password`, called by `admin.${DOMAIN}/auth/choose-password`) and the Google sign-up (`POST /auth/oauth/session`, mode `organizer_signup`). Each asks `OnboardingService.assertSignupsOpen`, the one read of the super admin's `disable_signups` switch (a 503 with the code `signups_disabled`), and takes the club's name and address by `signupClubShape`. The choose-password door checks both BEFORE it spends the code (the club by its DTO, a 400), and reads the maintenance lockdown there too (`admin_lockdown`): nobody who signs up is platform staff; each switch answers its coded 503, which the page says with the sign-up page's sentence (`signupRefusedKey`). The mailed sign-in link's door can only know its reader once the code is spent, so during the lockdown it sends a reader who is not platform staff to `/login?refused=admin_lockdown`, with no cookie: a browser that followed a link cannot read the lockdown's 503. Each door sends her to the club that was made: `completeSignupAfterMagicLink` hands back its address, which is another one than she asked for when somebody took hers in between. A club whose owner row cannot be written is removed.
- **Guest session** (signed cookie + server row) — for participants who only want to find their schedule.
- **Google OAuth** — **deferred**, not in v1. Magic link covers the same use case without requiring 2–4 weeks of Google verification review.

### 12.7bis Organizer signup (open)

**Anyone can sign up to become a event organizer.** No invitation required, no super-admin approval gate at signup time. Super admin retains the power to suspend or remove organizer accounts post-hoc (see §12.7ter).

**Signup flow** (at `https://admin.myclash.fr/signup`):

1. User chooses a method:
   - **Email link**: enters email + display name + the club → receives a link (ruling "Pre-takeover": no password is taken before the address is proven) → the link opens "choose your password" → the password is written, the account signs in, and the club is made.
   - **Google**: the provider carries the address.
2. On account creation, the system **auto-creates a personal Organization** with:
   - `slug`: derived from display name (`jean-dupont`, with collision handling).
   - `name`: `"<display_name>'s organization"` (the user can rename it any time).
   - `status`: `active` (no manual approval needed).
   - The user becomes the `owner` of this Organization (`organization_members.role = 'owner'`).
3. They land on the org dashboard at `/org/<slug>` ready to create their first event.

The emailed link opens `admin.${DOMAIN}/auth/choose-password`, which sends the code, the password and the club the link carries to `POST /auth/signup-choose-password`. That door runs `AuthService.choosePasswordFromCode` with the lockdown check after the spend (a lockdown switched on meanwhile writes no password), and the Organization is made for the account the CODE proved, never for the account the browser was signed in as, and with no `/me` read (ruling 299). On the Google sign-up, an Organization or an owner row that cannot be written fails the request (`completeSignupAfterMagicLink` throws). A sign-up on an address that holds a CONFIRMED account mails a link too: only the mailbox holder can use it, and it writes a new password over hers, as a reset does. An account that already owns an Organization gets no second one at the link's door or at the Google sign-up (ruling 369): `completeSignupAfterMagicLink` hands back the Organization it owns (`ownedClubSlug`, the one it has owned longest), and `clubPage` sends it there with `refused=already_owns_club`, which the dashboard says. The Google sign-up always lands on `clubPage`, never on the `next` its screen sent: that is the address typed in the form. A plain member of somebody's Organization, and an account with none, still get theirs.

A browser that followed a mailed link reads no error body, so the link door (`GET /auth/callback`) answers a link that signs nobody in with a redirect that carries the reason (`SIGNUP_REFUSED_PARAM`): the sign-in page of the link's site. The two choose-password doors are called by a page, which reads a status and a code (`uncheckedLinkOrThrow`): a refused code is a 401 `link_expired`, an unjudged one a 200 `link_unchecked`, the lockdown its coded 503. `refusedLinkOrThrow` (`auth/refused-link.ts`) names three reasons: the lockdown (ruling 324), a code the auth server refused (`link_expired`, ruling 362) and a code it did not judge (`link_unchecked`, ruling 360: the page says to open the link again, which works unless the auth server spent the code after its answer came too late). Another fault still throws. The organiser choose-password door adds `club_not_made` (ruling 363), a 200 beside `saved` and `signedIn`: the code is spent, the account stands, the fault is logged and reported, and a second sign-up mails a link that makes the Organization. `refusedLinkKey` in `@myclash/types` is the one owner of the two link sentences for both apps. A `type` in the sign-in link's address that is none of the three the API mails is read as `login`, the door's default (`linkTypeOf`): no site has a sign-in page for another one. A claim link that signs nobody in goes back to the claim page of its roster row's Event, the row kept (`claimPageOf`, ruling 368): the form that mails a new link is there. With no such row, a row of a draft Event (ruling 375: the page's address names the Event; a test Event keeps its claim page), or a read that failed, it goes to the sign-in page. The link that confirms a new account address is a third such door (`GET /persons/me/email-change/confirm`, ruling 371). It redirects to the participant sign-in page with `emailChange=changed`, with `emailChange=not_changed` when the auth server refused the change, with `emailChange=taken_on_roster` when a roster the account is on has the address on another row (`addressTakenOnHerRosters`, asked again at the click, before the account changes: ruling 374), or with `refused=link_expired` / `link_unchecked`. The address itself is never in the redirect, and the call to the auth server is held to 5 s (`changeAddress`). The limit ends the wait, not the request: when the auth server's yes comes late, the API still moves the roster rows, closes the request and writes the audit line (`finishOnLateAnswer`, ruling 372). That work lives in the API's memory: a restart inside those seconds loses it, and a second click does it. After the address changed, the roster rows move first, then the request is closed by a write that names an open request, and the call that closed it writes the audit line: a second click can run beside a late answer. A fault in that work answers `link_unchecked` and is reported: the auth server takes a change to the address an account already has, so a second click does the work again. The auth server answers a 500 both for an address another account holds and for a fault of its own, so after a 500 `changeAddress` asks it who holds the address (`accountHolding`), and another account's id is a refusal (ruling 373).

**What an organizer can do** without further approval:

- Create one or more **Events** (the multi-day gathering, e.g. "FAL 2026") — _terminology TBD pending owner decision_.
- Within each event, create competitions, workshops, schedule, venue.
- Import the participant roster (manual + CSV).
- Run the event end-to-end (registrations → pools → brackets → scoring → results).
- Invite team members to their organization (admin, editor, scorekeeper, referee — see §12.6 roles).

**What an organizer cannot do**:

- See or edit any other organization's data.
- Modify global Fighter profiles created by other organizations (only the organization that originated a Person can edit its details; once the Person is claimed and promoted to a global Fighter, the Fighter is editable by the claimed user).
- Bypass platform-wide RLS policies.

**Default `OrganizationRole.owner` capabilities** include creating events, theming, importing rosters, generating brackets, scoring (or assigning scorekeepers), publishing results, exporting to HEMA Ratings format. They are the admin of their own events.

### 12.7ter Super admin — organizer management

The super admin (project owner) has a dashboard at `https://admin.myclash.fr/admin/organizations` to manage all organizer accounts:

- **List**: every organization with member count, event count, last activity, status.
- **Inspect**: drill into any org to see members, events, and audit log entries.
- **Actions**:
  - **Suspend** an organization (`status = 'suspended'`) — its events become read-only-public; members cannot create new content, but existing data stays visible.
  - **Reactivate** a suspended organization.
  - **Delete** (hard) — for spam / abuse cases, through the API only (0237 revoked the direct delete). Cascades to the club's Events and everything under them: their persons, registrations, bouts and results, League results included. Global Fighter profiles (`global_persons`) belong to no club and stay. The API makes a "deleted org" placeholder first, but moves nothing to it.
  - **Promote a user to super admin** (granting `platform_roles.role = 'super_admin'`).
  - **Reset organization owner** — if the original owner loses access, super admin can re-assign ownership to another member.

**No automatic approval gate at signup** means super admin's job is reactive moderation, not bottleneck approval. This is acceptable because:

- Email verification deters bots.
- Suspending a bad actor is fast (one click, immediate effect).
- Real HEMA events are a small community; bad actors are rare and easily identified.

### 12.7quater User account types — summary

| Account type              | How created                                       | Capabilities                                                                |
| ------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------- |
| **Anonymous**             | No account                                        | Public reads, localStorage follows                                          |
| **Guest**                 | Picked self from organizer's roster               | Per-event guest capabilities                                                |
| **Claimed (participant)** | Magic link to organizer-registered email          | Cross-device, edit own profile                                              |
| **Organizer**             | Self-signup (magic link or email+password)        | Owns one organization, can create events                                    |
| **Organizer team member** | Invited by an existing organizer                  | Per-org role: admin, editor, scorekeeper, referee, workshop_lead, read_only |
| **Super admin**           | Promoted by another super admin (or DB bootstrap) | Platform-wide moderation                                                    |

The Claimed-Participant and Organizer paths can converge: a Person who claims their profile on event day is a "claimed account"; if they later self-sign-up as an organizer at a different event, the same `auth.users` row is reused.

### 12.8 CSV import for the organizer roster

The organizer admin imports persons via a two-pass wizard:

1. **Preview** (`POST /api/v1/events/:eventId/persons/import/preview`) — dry run, no writes.
2. **Commit** (`POST /api/v1/events/:eventId/persons/import`) — applies, accepts optional `decisions[]` JSON field.

**CSV columns (email optional since T-1208):**

```csv
given_name,family_name,email,date_of_birth,club,club_abv,club_city,hema_ratings_id,gender_category,weapons,notes
Jean,Dupont,jean@example.com,15/03/1990,Lyon AMHE,LAMHE,Lyon,12345,M,Longsword:intermediate|Rapier,
Marie,Lefèvre,,,Cercle PRMD,CPRMD,,,,,
```

- Each column has an English and a French header name (`prenom`, `nom`, `courriel`, `date_de_naissance`, `sigle_club`, `ville_club`, `id_hema_ratings`, `genre`, `armes`, `remarques`, …), matched in any case, with accents removed and spaces, hyphens and apostrophes read as `_`: one map, `apps/api/src/modules/persons/csv-columns.ts`. The separator is `,` or `;` (sniffed from the header line).
- Each import names the columns it reads (`EVENT_IMPORT_COLUMNS`, `GLOBAL_IMPORT_COLUMNS`). A header that names none of them is returned as `unknownColumns` and named on the preview ("Columns this import does not read"): the roster import names `is_referee` or `display_name`, which only the Global Profiles import reads. A second header naming a column an earlier one took ("Adresse e-mail" then "Email") is not read and is named the same way: csv-parse would let it overwrite the first in silence. There is no `event_codes` or `roles` column: no import ever read one.
- The import page offers a template per language (`apps/web-admin/public/csv-samples/participants-en.csv` with `,`, `participants-fr.csv` with `;`, made-up people, a byte-order mark so a spreadsheet reads the accents), and takes a `.csv` dropped on its box.
- The other way: a CSV downloaded from an organiser page (Pool and Swiss standings, final ranking, pay, bout and workshop schedules, roster) is made by one owner, `csvFile` (`packages/types/src/csv.ts`), and its button asks which file (`CsvExportMenu`, `packages/ui`; operator, 2026-10-15): **Excel (French)**, `;` between cells and a decimal written `12,50`, or **Excel (English), other apps**, `,` and `12.50`. The file of the page's language is offered first; nothing is remembered. A cell holding the file's separator is quoted (`packages/types/src/csv.ts`). Five of the server's own CSVs take the same choice (operator, 2026-10-15): the Archive page's Matches, Exchanges and Rankings of a Tournament and its Full event file, and the League final report (league edit page and public league page). The link names the file, `?csv=excel-fr` or `?csv=standard`, none meaning standard (`CsvDownloadQueryDto`, `apps/api/src/common/csv-download.ts`), and the server writes it with `csvFile`. Not covered: the archive zip's own copies of the reports (kept byte for byte), the audit log, a person's data export, and the HEMA Ratings feed.
- `email` is **optional**; when absent, duplicate detection falls back to case-insensitive full-name match.
- `date_of_birth` is `DD/MM/YYYY` (ISO `YYYY-MM-DD` also accepted).
- `gender_category` takes `woman`, `man`, `other` or one of their spellings (`F`, `Homme`, `Dames`, …: `GENDER_SPELLINGS`, `apps/api/src/modules/persons/gender-category.ts`, exact after trim and lower case; slice 7b, Call 48). An empty cell is "not said". Any other value refuses the row, `invalid_gender_category` with the cell's value, as an unreadable birth date does (Call 49, ruling 1323).
- `club_abv` — short abbreviation (e.g. `DFDA`). Club lookup: exact abbreviation match > trigram name similarity ≥ 0.85 (`high`) > ≥ 0.40 (`medium`) > auto-create unverified.
- `club_city` — stored on auto-created clubs.

**Preview response shape (`ImportPreviewResponse`):**

```json
{
  "summary": { "toCreate": 42, "toLink": 3, "duplicates": 1, "invalid": 1 },
  "newClubs": ["Hammaborg"],
  "unknownColumns": ["is_referee"],
  "rows": [
    {
      "index": 0,
      "line": 2,
      "givenName": "Jean",
      "familyName": "Dupont",
      "email": "jean@example.com",
      "status": "ok",
      "clubResolution": {
        "confidence": "exact_abv",
        "resolvedName": "Lyon AMHE",
        "abbreviation": "LAMHE"
      },
      "globalPersonMatch": {
        "id": "...",
        "displayName": "Jean Dupont",
        "clubName": "Lyon AMHE",
        "abbreviation": "LAMHE",
        "email": "j***@gmail.com"
      },
      "defaultAction": "link"
    }
  ]
}
```

When a row has `globalPersonMatch`, the organizer can override `defaultAction` (`link` | `create_new`) before committing. The `decisions[]` array is sent as a JSON form field alongside the re-uploaded file; a decision names its row by `index` (the row's place among the file's rows, from 0).

`line` is the row's line in the file (the header is line 1; blank lines and a quoted cell over several lines count), so the organiser finds the row in her spreadsheet. A `duplicate` or `invalid` row carries a `reason` code (`ImportRowReason` in `@myclash/types`) and, for a bad email or date, the cell as `value`; the page words the code in the reader's language (`apps/web-admin/src/lib/import-reasons.ts`). The server never sends its own sentences, nor a database message (it logs it and says `not_saved`). The super admin's Global Profiles import (`POST /api/v1/global-persons/import/preview` and `/import`) uses the same parser and the same codes.

**Commit response shape (`CsvImportReport`):**

```json
{
  "created": 44,
  "duplicates": [
    {
      "line": 12,
      "name": "Jean Dupont",
      "reason": "already_on_roster",
      "existingEmail": "j***@gmail.com"
    }
  ],
  "invalid": [{ "line": 18, "reason": "missing_given_name", "raw": ",Martin,,,,," }],
  "withoutProfile": [{ "line": 13, "name": "Léa Roux", "reason": "saved_without_profile" }],
  "newClubsForReview": ["Hammaborg"],
  "unmatchableIdentities": []
}
```

The import only creates: a row whose person is already on the roster (`already_on_roster`) or repeats an earlier row of the file (`repeated_in_file`) is skipped and listed, never updated. A row whose picked profile is not live any more is not saved (`profile_not_live`): a new import offers it again. A row whose profile step failed (a read or a write) is saved, counted, and named in `withoutProfile` (operator ruling 1273). The same import again skips that person, and an edit of the row links nothing: a delete of the row and a new import gives one, or a Registration in an individual Tournament.

Manual creation uses the same form, single-row, in `/org/[orgSlug]/events/[eventId]/persons/new`.

**A list of people with no file** (`PersonsService.addPeople`, slice S6; Claude's `draft_people`,
§28.5i). It writes through the import's own row loop (`saveRows`; `persons/roster-rows.ts` makes both
reports), so the duplicate rule, the profile step and "one row's failure does not stop the others" are the import's. Two things differ:
a Club is found by the manual add's rule (`persons/club-by-name.ts`, the same name or the exact
abbreviation, else a new one), not by the import's look-alike, because nobody confirms a row; and the
answer is a `DraftReport` of names, never an address, not even a masked one. `previewPeople`
(`persons/people-preview.ts`) says the same with no write. The import, `addPeople` and the preview
read the Event's roster whole (`persons/event-roster.ts`): one read stops at 1000 people, and the next
import would add the rest a second time. The roster page's list (`listPersons`) and a person who joins
by themselves (`event-join.service.ts`) read it whole too.

---

## 13. Per-Event Theming

### 13.1 Scope

Each event can customize:

- Logo (`events.logo_url`) and hero image (`themes.hero_image_url`).
- Event-specific landing copy (Markdown, `events.description_md`).

That is all. Per-Event colours, fonts and a custom CSS field were built and then dropped in
migration `0086_drop_theme_dead_columns.sql`: no component read them. One design language governs
every Event (`DESIGN.md`); a club's `organizations.brand_color` and a Tournament's
`tournaments.color` survive as small accents only. Custom pages, a club directory and
"discipline" pages were planned here and never built.

### 13.2 URL shape

- Event public site: `/e/{event-slug}`
- Tournament page: `/e/{event-slug}/t/{tournament-slug}`
- Match page: `/e/{event-slug}/match/{match-id}`
- Lice live view: `/e/{event-slug}/lice/{lice-name}`
- Fighter profile (in event context): `/e/{event-slug}/fighters/{fighter-slug}`

(See §15.1 for the authoritative route tree.)

Global (cross-event):

- Fighter profile: `/fighters/{slug}`
- Club: `/clubs/{slug}`
- Events index: `/events`

### 13.3 Implementation

- The `themes` table holds one row per Event with its hero image and nothing else (0086).
- No CSS variable is injected per Event, and there is no custom CSS field.

---

## 14. API Surface

### 14.1 Style

- REST for CRUD, JSON request/response.
- No WebSocket gateway. A `@WebSocketGateway` for scoring was the plan and was never built: the
  pad writes over REST from its outbox (§10), and live reads come from Supabase Realtime (§9).
- All endpoints versioned under `/api/v1/...`.
- All endpoints documented via OpenAPI (Swagger UI at `/api/docs` in dev).

### 14.2 Where the endpoints are

There is no inventory here. The route surface changes weekly and a copied list of it rots
without any gate noticing — the version this replaced documented fourteen routes that had
been retired or never built (`populate-pools`, `auto-assign-referees`, `final-ranking`, five
stats endpoints) and omitted roughly forty that exist.

Three places carry the real surface, all of them derived rather than typed by hand:

- **Live**: Swagger UI at `/api/docs` in dev, generated from the running app.
- **In the repo**: every route is a decorator on a controller —
  `grep -rnE "@(Get|Post|Put|Patch|Delete)\(" apps/api/src/modules`.
- **Typed**: `packages/api-client`, generated from the OpenAPI document and held against the
  live routes by `pnpm quality:openapi-drift`.

What belongs here, because none of it is derivable from a route list:

- **Scope is the Event, not the Tournament.** Referee qualifications, staffing slot config,
  compensation and `my-schedule` are all `events/:eventId/…`. Several were tournament-scoped
  early on and moved; a `tournaments/:id/` path for any of them is a pre-migration artefact.
- **Upserts are `PUT`, not `POST` + `PATCH`.** Referee qualifications and slot config replace
  the whole set for a scope in one call.
- **`GET /events/:slug` is public and hides a `test` Event, and a draft, from everybody outside
  its club by design** — see the `event_kind` matrix (migration `0162`). A 404 there is the
  policy working, not a bug; a member of the Event's club reads it. A `club` Event is public.
- **5xx response messages are scrubbed.** A deliberate 503 will not say why unless it carries
  the operational-exception marker, which is the only opt-out.
- **A failed database call answers through `databaseFailed`** (`common/database-failed.ts`,
  rulings 1145 to 1149), never with the database's own text. A refusal the request's data caused
  (a code `22…` or `23…`, a function's `P0001`, a `.single()` read with no row or with two,
  `PGRST116`, ruling 1152) is a 400 with a fixed sentence and the code `database_refused`. Anything
  else is a fault: a scrubbed 500, reported. The log line names the code in words, never the message
  (ruling 867). A call site that names its own refusal (a 409 `team_name_taken`) maps it first, by
  the database's code, never by its text (`isUniqueViolation` for a duplicate): the text only says
  which constraint, or which of a function's own words. No site puts a database error's text in a
  4xx but a function's own refusal (`P0001`, `P0002`: `fighters/merge.service.ts`):
  `common/database-text-ratchet.test.ts` lists every site and expects none, nor one that decides by a
  text, and its header says what it cannot see. A failure a row stores for a screen (an AI draft, a
  data-quality scan, a broadcast's recipient) is a refusal's words or ours (`storedReason`). The places
  that throw a plain `Error` with the database's sentence inside answer a scrubbed 500 and are left
  (ruling 1151).
- **In the platform consoles, a failed call of the account server (GoTrue's admin API) is a refusal
  only when it judges the account**: no such account, an address or a password it refuses (`judgesTheAccount`,
  `modules/supabase/gotrue-failure.ts`). Down, throttled, or refusing our own service key, it is a
  fault, a 500. A temporary password is revealed only while it answers when the account last changed.
- **A platform role that cannot be read is "no role"** (`hasPlatformTier`), which a guard wants. Where
  that is not the safe answer (a super admin must not join a club; her correction of an over Event),
  the caller asks `readPlatformTier`, which throws.
- **A failed file-store call answers through `storageFailed`** (`common/storage-answer.ts`), by the
  store's own `code`: a file too large, of a type the bucket does not take, or under a name that
  exists is a 400 with the code `storage_refused`; anything else is a fault, a 500. One exception: a
  bucket that cannot be read or made because the store gave no answer is a 503
  (`ensurePublicBucket`), where an upload that got no answer is a 500.
- **A write that follows a save is reported, not thrown, when its caller cannot retry safely**
  (`reportDatabaseFault`, ruling 1155): the derived score of a bout after a hit, a card, a correction
  or a colour swap, the second write of an AI usage row, the freeze of a pinned card ruleset. The
  answer says what was saved, and one line of the log and one report say what was not. A score heals at
  the bout's next scoring action; an AI usage row keeps its `pending` estimate for good, and a freeze
  waits for the next pin of that ruleset. A read that fails before any write stops the door.
- **A refusal the pad can meet carries a code**, and its English sentence names no id: the words on
  screen are the pad's, by the code. One owner each: `matches/pad-refusals.ts` (`match_not_found`,
  `exchange_not_found`, `penalty_not_found`, `protest_not_found`, `already_voided`,
  `entry_id_taken`, `not_a_side`), `common/database-failed.ts` (`database_refused`,
  `sequence_taken`: the number of a hit, a card or a protest is taken, a 400 the pad cures),
  `match_already_closed`, `match_held_by_forfeit`, `clock_status_refused`, `no_penalty_ruleset` and
  `organiser_only` at their doors. The values are in `packages/types`.
- **`/health` answers only on `api.${DOMAIN}`.** The global prefix exclusion is host-bound.

### 14.3 Rate limits

Enforced by `ThrottlerModule` in `apps/api/src/app.module.ts`; the shared profiles
live in `apps/api/src/common/throttling/throttle-profiles.ts`. Limits are per
client IP unless stated otherwise, and IPs listed in `THROTTLE_IP_WHITELIST` skip
all of them.

The reads our own servers make to draw a page are not counted by the default per-IP limit, nor by a route's
own value of it (ruling 1764, `throttle-own-servers.ts`): a `GET` from a local address with no `X-Forwarded-For`, which Traefik, the only
door to the API, writes on every request. They shared one count of 120 a minute, and the 121st page view in a
minute failed for everybody.

| Scope                                                                                                                                                                                                                                                | Limit                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Default — every route, reads and writes alike                                                                                                                                                                                                        | 120 req/min/IP                                       |
| Venue doors — `magic-link`, `password-login`, `public-login`, `public-signup`, `public-choose-password`                                                                                                                                              | 60 req/hour/IP                                       |
| `public-password-reset-confirm`, `signup-choose-password`                                                                                                                                                                                            | 10 req/hour/IP                                       |
| Login **per email** — `password-login` + `public-login` share a bucket                                                                                                                                                                               | 10 req/hour                                          |
| Mails **per email** — `public-signup` + `magic-link` share a bucket                                                                                                                                                                                  | 10 req/hour                                          |
| Current password **per account** — password change + account deletion                                                                                                                                                                                | 10 req/hour                                          |
| Wrong staff PINs **per (Event, username)** — a good PIN does not count                                                                                                                                                                               | 10 req/hour                                          |
| Club sign-up, password-reset request                                                                                                                                                                                                                 | 5 req/hour/IP                                        |
| FightBook **per account** — spar requests, open calls, QR scans: a bucket each                                                                                                                                                                       | 20 req/hour                                          |
| FightBook QR codes minted **per account**                                                                                                                                                                                                            | 60 req/hour                                          |
| Medal proposals from HEMA Ratings **per account** (§11.2)                                                                                                                                                                                            | 5 req/hour                                           |
| Admin reads — `/admin/users`, fighter merge audit-log, the staff live board                                                                                                                                                                          | 600 req/min/IP                                       |
| Public live reads — a Match and its exchanges, penalties, protests and line-ups, who scored on a team bout, a team's page, the Event live state, a piste's current bout, what the big screen says of a presented bout (§29.3), the public photo list | 600 req/min/IP                                       |
| Catalog reads — `/clubs`, `/global-persons`                                                                                                                                                                                                          | 300 req/min/IP                                       |
| Event persons lookup                                                                                                                                                                                                                                 | 30 req/min/IP                                        |
| AI natural-language query                                                                                                                                                                                                                            | 60/hour per (tournament, user); admin-settable 1–500 |

`req.ip` is resolved through `trustProxy` on the Fastify adapter
(`apps/api/src/common/trust-proxy.ts`): one hop, believed only when the direct caller is
on a local address, so it is the address Traefik observed rather than a client-supplied
`X-Forwarded-For` entry. A hop count alone (`trustProxy: 1`) no longer works: fastify 5.12
takes it and trusts no one, in silence.

The same options (`fastifyAdapterOptions`, `apps/api/src/common/fastify-adapter-options.ts`) set
`requestTimeout` to 120 s (ruling 1383): a request whose headers and body have not all arrived by
then is answered 408 and closed, so a body that stops arriving no longer holds its connection and an
upload's read slot for ever (Fastify's default is no limit; GHSA-5jx6-q7gq-p2vm). Node checks every
30 s, so the cut lands between 120 and 150 s. At 1 Mbit/s that carries about 15 MB: a 12 MiB Event
photo passes, a 15 MiB photo and a 50 MiB archive restore do not. Traefik's `websecure` entry point
waits the same 120 s for a request (`respondingTimeouts.readTimeout`, ruling 1384; its default is
60 s), in `infra/docker-compose.prod.yml` and `infra/traefik/traefik.dev.yml`, so neither layer cuts
a request the other lets through. `web` only redirects and keeps the default.

Two limits worth knowing about: the throttler store is in-memory, so counters are
per API container and reset on every redeploy; and there is no edge-level
(Traefik) rate limiting, so the Nest guard is the only limiter in front of the API,
and nothing limits the pages our servers draw (ruling 1764).
`check-infra-review.mjs` holds what that rests on: the API publishes no port, and Traefik writes
`X-Forwarded-For` itself.
Seven throttlers key on the signed-in account, not the address: the current-password row above
(ruling 359, `throttle-by-account.ts`: keyed on the account of the request's login, its signature
checked, so a whole venue on one address does not share it), the four of FightBook, the one of the
medal proposals and the MCP door's `mcp` (§28.5), keyed the same way, each in its own bucket. The
two 60-an-hour and 600-a-minute rows are sized for a hall: every phone on the venue's wifi shares
one address (`throttle-profiles.ts`). The staff PIN row is an interceptor, not a throttler
(`throttle-by-staff-account.ts`), because it counts only wrong PINs. There are no per-org limiters,
and scoring writes get the default.

---

## 15. Frontend Routes

There is no route tree here. Next.js App Router **is** the route tree: a directory under
`app/` is a route, so any copy of it is a second source of truth that drifts in silence. The
version this replaced named `/pool-populator` and `/scorekeepers` (never built), spelled the
staff segment `/lice` when it is `lices`, and omitted roughly thirty-five routes that exist.

To read the surface: `find apps/<app>/app -name 'page.tsx'`.

What is worth stating, because none of it is derivable from the directory names:

- **`web-public` is the only SSR surface.** Public event pages under `/e/[eventSlug]/…` are
  server-rendered for indexability. `web-admin` and `web-staff` are client-heavy.
- **One URL serves two languages.** `web-public` resolves the locale from the `mc_locale`
  cookie, then `Accept-Language` — there is no locale in the path, so `hreflang` cannot be
  emitted at all. A known deviation, not an oversight: `docs/design/known-deviations.md`, D10.
- **`/display/*` is a surface, not an app.** Three projector routes span `web-admin` and
  `web-public`; they share the `--color-stage` token and are documented in
  `docs/design/display-kiosk.md`.
- **`web-staff` scores at `/matches/[matchId]`, top-level** — not nested under the lice.
  `/lices` and `/lices/[liceId]` are the piste screens; both are chrome and take `chromeScope`.

---

## 16. Internationalization

**Status (as of v0.14):** English and French both shipped.

### Library

Custom `@myclash/i18n` package (`packages/i18n/`) — not `next-intl` or `i18next`. Rationale: shared across all apps (Next.js + NestJS) without a React dependency in the core translation layer.

- `packages/i18n/src/messages/{en,fr}/<namespace>.ts` — **the data**, one module per namespace per locale (fr is a **full French translation**, not an `fr = en` alias). Each `fr` module is `satisfies DeepString<typeof en<Ns>>`, so a missing or extra key is a tsc error.
- `packages/i18n/src/runtime.ts` — **the implementation, with none of the data**: `createTranslator`, `negotiateLocale`, `defaultLocale`, `LOCALE_COOKIE`, `SUPPORTED_LOCALES`. Anything that ships to a browser imports `@myclash/i18n/runtime`, because importing them from the package root drags every namespace along behind them.
- `packages/i18n/src/surfaces/{staff,public}.ts` — **per-surface bundles**, exported as `@myclash/i18n/staff` / `/public`. The pad and the public site each load their own, in both languages, on every page. The pad must hold all its words offline.
- `packages/i18n/dist/words/{en,fr}/<group>.js` — **the organiser site's words, per page and in one language** (ruling 1085), exported as `@myclash/i18n/words/*`. A **group** is the second level of the dictionary: `organizer.swiss.title` is in `organizer.swiss` (`src/word-groups.ts`, the one owner of the cut). The build writes the files (`packages/i18n/scripts/write-words.mjs`); `core.js` holds the groups every page needs.
- `packages/i18n/src/surfaces/admin-routes.ts` — **which page needs which groups**, written by `pnpm i18n:routes` from the import graph of every page of web-admin (`scripts/lib/admin-word-routes.mjs`). `pnpm test:scripts` is red when it is out of date.
- `apps/web-admin/src/i18n/RouteWords.tsx` — sits under the root layout, reads the page from the address, and waits for `core` and the groups of the page before it draws. `loaded-words.ts` holds what the tab has loaded. A word whose group the map gives to another page, and not to this one, shows `…`, is loaded, and is reported once to Sentry with its key and route. A group that no page has shows `[key]`, with no load and no report. A refused file shows `app/global-error.tsx`, whose button reloads the page.
- `packages/i18n/src/index.ts` — composes the lot and re-exports the runtime, so the package's public API is unchanged. Importing **this** pulls every namespace: correct on the server and in tests, wrong in a client module. The check `scripts/lib/i18n-root-in-client.mjs` (run by `pnpm test:scripts`) refuses a value import of the root in every module that a `'use client'` module of the three apps reaches, and in every module that `instrumentation-client.ts` reaches. `app/global-error.tsx` is included (it builds its English from the app's surface, and in web-admin from `words/error-page`). In web-admin the check also refuses the surfaces and `@myclash/i18n/messages/*`.
- `apps/{web-public,web-admin,web-staff}/src/i18n/I18nProvider.tsx` — the React context provider is **per-app** (one copy in each Next.js app), not in the package.

### ESLint enforcement

Custom `no-literal-string` rule in `eslint-rules/no-literal-string.mjs` — fails the build on any hardcoded user-facing string not routed through `t()`. A `// i18n-exempt` escape hatch exists for technical strings (error codes, test IDs).

`eslint-rules/` holds five more rules registered per app, including `no-raw-api-fetch.mjs` — the ratchet that keeps new `fetch` calls inside the `@myclash/api-client` seam. The ~867 that predate it are listed in `eslint-rules/no-raw-api-fetch-baseline.json`, which only ever shrinks; `eslint-rules/no-raw-api-fetch.test.mjs` asserts the rule fires, is switched on in all three apps, and that the list did not grow.

### Locale routing

Each Next.js app wraps its root layout with its own `src/i18n/I18nProvider` (web-admin: `RouteWords`, which waits for the page's words, then renders it), a client module binding the shared provider from `@myclash/next-i18n/client` to that app's words, and renders `<html lang={locale}>` from `resolveServerLocale()`. `defaultLocale` is `'en'` — EN is the source/default locale; the client `useI18n()` hook is locale-aware. Multi-locale URL routing is deferred to v2.

### Adding a string

1. Add the key to `packages/i18n/src/messages/en/<namespace>.ts`
2. Add the French translation at the matching path in `messages/fr/<namespace>.ts`; every key must exist in both — the FR module is typed against the EN one, and `packages/i18n/src/t-key-references.test.ts` fails on misses either way
3. Use `t('key')` in the component via the `useI18n()` hook — never the module-level `t`, which is bound to `defaultLocale` and is banned in the apps, client and server, by `myclash/no-module-translator` (on the server, use `await getServerT()`)
4. On the pad or the public site: if the key belongs to a namespace the surface does not yet carry, add it to that surface in `packages/i18n/src/surfaces/`
5. On the organiser site: run `pnpm i18n:routes` when a page names a group it did not name before, and when a page is added, moved or deleted; then build `packages/i18n` and commit `surfaces/admin-routes.ts` with the change. A new sentence in a group the page already names needs nothing. Write the key as a whole string, or as a template that starts with its path (`organizer.events.statuses.${status}`): the script reads strings, and cannot see a key that comes from stored data

---

## 17. Deployment (Docker Compose + Traefik)

### Topology at a glance

Three views of the production stack. They are generated from
[`infra/docker-compose.prod.yml`](../infra/docker-compose.prod.yml), which stays authoritative — the
tables in §17.1 below carry the image tags and roles, so these diagrams deliberately do not repeat them.

#### Edge and request routing

Six public hostnames fan out into 21 routers. What a flat table cannot show is **priority**: on
`app.${DOMAIN}` GoTrue's own sign-up door `/auth/v1/signup` (60) is refused for everyone first (it
would store a password before the mailbox is proven; our sign-ups go through the API, §12.7), then a
request is tested against `/api/v1` (30) before the one path `/realtime/v1/api/ping` (25) before
the `/realtime/v1`, `/auth/v1`, `/rest/v1` and `/storage/v1` prefixes (20), and only falls through
to web-public (1) if nothing else matched. Realtime's other `/api` routes are its tenant management,
which takes any token signed with its API secret: they fall to `/realtime/v1` and answer 404
(ruling 420).

```mermaid
flowchart LR
  NET([Internet])

  NET -->|":80 → 301 https"| TR
  NET -->|":443"| TR

  TR["<b>traefik</b><br/>TLS · Let's Encrypt<br/>GeoBlock → Fail2Ban →<br/>security-headers → compress"]

  TR --> H_MK{{"${DOMAIN}<br/>www.${DOMAIN}"}}
  TR --> H_APP{{"app.${DOMAIN}"}}
  TR --> H_ADM{{"admin.${DOMAIN}"}}
  TR --> H_SCO{{"staff.${DOMAIN}"}}
  TR --> H_API{{"api.${DOMAIN}"}}
  TR --> H_DASH{{"traefik.${DOMAIN}"}}

  H_MK -->|"all · www → apex"| MKT
  H_APP -->|"/auth/v1/signup · 60"| DENY["403 · nobody allowed"]
  H_APP -->|"/api/v1 · 30"| API
  H_APP -->|"/realtime/v1/api/ping · 25"| RT
  H_APP -->|"/realtime/v1 · 20"| RT
  H_APP -->|"/auth/v1/oauth/ · 30 🔒"| AUTH
  H_APP -->|"/.well-known/oauth-authorization-server/auth/v1 · 30"| AUTH
  H_APP -->|"/auth/v1 · 20 🔒"| AUTH
  H_APP -->|"/rest/v1 · 20"| REST
  H_APP -->|"/storage/v1 · 20"| STOR
  H_APP -->|"catch-all · 1"| PUB
  H_ADM -->|"/api/v1 · 30"| API
  H_ADM -->|"/scoring · 30"| SCO
  H_ADM -->|"/storage/v1 · 20"| STOR
  H_ADM -->|"catch-all · 1"| ADM
  H_SCO -->|"/api/v1 · 30 🔒"| API
  H_SCO -->|"/scoring · 30"| SCO
  H_SCO -->|"catch-all"| SCO
  H_API -->|"all"| API
  H_DASH -->|"basic-auth"| DASH["api@internal<br/>dashboard"]

  MKT["web-marketing :80"]
  PUB["web-public :3000"]
  ADM["web-admin :3000"]
  SCO["web-staff :3000"]
  API["api :4000"]
  AUTH["supabase-auth :9999"]
  REST["supabase-rest :3000"]
  RT["supabase-realtime :4000"]
  STOR["supabase-storage :5000"]
```

🔒 marks the paths guarded by Fail2Ban. They are guarded precisely because the application-level
throttler cannot reach them: `/auth/v1` proxies straight to GoTrue without passing through NestJS, and
staff PIN login carries no `@Throttle` override (see §14.3). `/auth/v1/oauth/` (GoTrue's OAuth server,
which Claude's connector calls) has a jail of its own, `myclash-fail2ban-oauth`: the auth jail's
numbers, with Anthropic's egress range `160.79.104.0/21` allowed, because Claude reaches it from those
few addresses for every person who connects. Its registration path `/auth/v1/oauth/clients/register`
is also capped per address (§28.7, ruling 984). The discovery path is rewritten onto GoTrue's own
document, which GoTrue serves only at its root. Port 80 exists only to redirect to 443, and
**Traefik is the only container that publishes ports**.

#### Internal service dependencies

Everything below sits on the single `myclash` bridge network and is unreachable from outside except
through Traefik.

```mermaid
flowchart TD
  subgraph EDGE["edge"]
    TR["traefik"]
  end

  subgraph APP["application"]
    PUB["web-public"]
    ADM["web-admin"]
    SCO["web-staff"]
    MKT["web-marketing"]
    API["api :4000"]
    WRK["worker<br/>(api image, --worker)"]
    OPS["ops-runner :4075"]
  end

  subgraph DATA["data + Supabase"]
    DB[("db :5432<br/>Postgres 17")]
    RDS[("redis :6379")]
    AUTH["supabase-auth :9999"]
    REST["supabase-rest :3000"]
    RT["supabase-realtime :4000"]
    STOR["supabase-storage :5000"]
  end

  TR --> PUB & ADM & SCO & MKT & API & AUTH & REST & RT & STOR

  PUB -.->|"SSR only"| API
  ADM -.->|"SSR only"| API
  SCO -.->|"SSR only"| API

  API -->|"SUPABASE_URL, via traefik"| REST & STOR
  API --> RDS
  API -->|"internal auth"| AUTH
  API -->|"bearer"| OPS
  WRK -->|"SUPABASE_URL, via traefik"| REST & STOR
  WRK --> RDS
  WRK -->|"internal auth"| AUTH
  WRK -->|"bearer, GET /disk"| OPS

  AUTH --> DB
  REST --> DB
  RT --> DB
  STOR --> DB
  STOR -->|":3000"| REST

  OPS -->|"/var/run/docker.sock"| HOST(["Docker daemon"])
```

The `api` and the `worker` reach PostgREST and Storage at `SUPABASE_URL` (`https://app.${DOMAIN}`),
which Traefik answers on the internal network under that alias. Who connects to `db` itself, and
as which user: §17.7.

The dotted edges are **server-side rendering only** — via `API_URL_INTERNAL=http://api:4000`. Browser
traffic from those same apps goes back out and in through Traefik instead. That distinction matters
operationally: SSR calls arrive without an `X-Forwarded-For`, from one address for every visitor. So the
global rate limit does not count the reads among them (§14.3, ruling 1764).

`ops-runner` mounts the Docker socket and deliberately carries **no Traefik router** — it is reachable
only from inside the network, which is why the socket lives there rather than in the API container
(§17.4). `check-infra-review.mjs` fails the build if a router label ever appears on it.

#### External dependencies and persistence

```mermaid
flowchart LR
  subgraph BOOT["needed at container start"]
    LE(["Let's Encrypt<br/>ACME TLS-ALPN"])
    GH(["GitHub<br/>plugin source"])
  end

  subgraph RUNTIME["needed at runtime"]
    GEO(["get.geojs.io<br/>country lookup"])
    RSD(["Resend<br/>email"])
    SEN(["Sentry"])
    PUSH(["Web Push / VAPID"])
    HEMA(["HEMA Ratings"])
    S3(["Scaleway S3<br/>off-site backups"])
    PHO(["Scaleway S3<br/>Event photos"])
    AI(["AI providers"])
  end

  TR["traefik"] --> LE
  TR --> GH
  TR --> GEO
  API["api"] --> RSD & SEN & PUSH & HEMA & PHO & AI
  WRK["worker"] --> RSD & SEN & PUSH & HEMA & PHO
  OPS["ops-runner"] --> S3

  DB[("db")] --- V1[["myclash-postgres-data"]]
  RDS[("redis")] --- V2[["myclash-redis-data"]]
  STOR["supabase-storage"] --- V3[["myclash-storage-data"]]
  TR --- V4[["./data/traefik<br/>acme.json + plugin cache"]]
```

The split matters for deploys. A failure in the **boot** group stops a deploy: Traefik fetches both plugin
modules from GitHub at startup (cached afterwards in `./data/traefik/plugins`) and needs Let's Encrypt for
certificates. A failure in the **runtime** group degrades a feature but leaves the site serving — with one
exception worth knowing: GeoBlock calls `get.geojs.io` for every uncached client IP, which is why the
public instance is configured to fail _open_ (see INFRASTRUCTURE_REVIEW.md § "Edge plugins").

#### How local dev differs

The dev stack (`infra/docker-compose.dev.yml`) mirrors the topology above — same services, same Traefik
routing, same plugins. The deltas:

- Self-signed certificates for `*.myclash.localhost` instead of Let's Encrypt.
- web-marketing is served at `marketing.myclash.localhost`, since the apex is taken by web-public.
- `db` and `redis` publish their ports for local tooling; the dashboard is exposed on `:8080`.
- Plugin middlewares are attached literally, with no `TRAEFIK_PLUGINS` kill-switch — dev is where a
  broken plugin config should surface.

### 17.1 Service inventory

The production stack is defined in [`infra/docker-compose.prod.yml`](../infra/docker-compose.prod.yml). That file is authoritative — this table is a navigation aid. Container names follow the `myclash-<service>` convention via the `COMPOSE_PROJECT_NAME` env var. All services share the internal `myclash` network, except the database console: `supabase-meta` and `supabase-studio` live on `myclash-dbadmin` alone, with `db` and Traefik also on it (ruling 396, §17.7). Only Traefik publishes ports 80/443.

| Service             | Container                   | Image / Build                              | Role                                                                                                                                       |
| ------------------- | --------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `traefik`           | `myclash-traefik`           | `traefik:v3.8.3`                           | TLS termination (Let's Encrypt), label-based routing, dashboard at `traefik.${DOMAIN}`.                                                    |
| `db`                | `myclash-db`                | `supabase/postgres:17.12.0.012`            | Primary Postgres + Supabase init scripts (auth, realtime, postgrest roles). ICU `fr-FR`.                                                   |
| `redis`             | `myclash-redis`             | `redis:8-alpine3.23`                       | Cache + BullMQ queue + pub/sub. 512 MB max, appendonly.                                                                                    |
| `supabase-auth`     | `myclash-supabase-auth`     | `supabase/gotrue:v2.200.0`                 | Email magic link + Google OAuth. JWT TTL 3600 s. Served at `/auth/v1`.                                                                     |
| `supabase-realtime` | `myclash-supabase-realtime` | `supabase/realtime:v2.190.20`              | Phoenix Channels broadcasting Postgres row changes. Served at `/realtime/v1`.                                                              |
| `supabase-storage`  | `myclash-supabase-storage`  | `supabase/storage-api:v1.112.8`            | S3-compatible storage (fighter photos, Event assets, Workshop pictures; not Event photos, §27). 50 MB upload cap. Served at `/storage/v1`. |
| `supabase-rest`     | `myclash-supabase-rest`     | `postgrest/postgrest:v14.18`               | PostgREST over the public schema. Served at `/rest/v1`.                                                                                    |
| `supabase-meta`     | `myclash-supabase-meta`     | `supabase/postgres-meta:v1.1.1`            | Schema/DDL API for Studio. **Unrouted**, on `myclash-dbadmin` only: nothing routes to it and only `supabase-studio` uses it.               |
| `supabase-studio`   | `myclash-supabase-studio`   | `supabase/studio`                          | Operator DB console at `studio.${DOMAIN}`. Bypasses RLS — see §17.5.                                                                       |
| `api`               | `myclash-api`               | Built from `apps/api/Dockerfile`           | NestJS REST on internal port 4000. Starts after `db`, `redis`; no database URL (§17.7).                                                    |
| `worker`            | `myclash-worker`            | Same as `api`, started with `--worker`     | Every BullMQ consumer (the ten queues of the `worker` row above) and the two scans; `/health` alone, on 127.0.0.1.                         |
| `web-admin`         | `myclash-web-admin`         | Built from `apps/web-admin/Dockerfile`     | Next.js 16 on internal port 3000. Routed at `admin.${DOMAIN}`.                                                                             |
| `web-public`        | `myclash-web-public`        | Built from `apps/web-public/Dockerfile`    | Next.js 16 on internal port 3000. Routed at `app.${DOMAIN}`.                                                                               |
| `web-staff`         | `myclash-web-staff`         | Built from `apps/web-staff/Dockerfile`     | Next.js 16 on internal port 3000. Routed at `staff.${DOMAIN}`.                                                                             |
| `web-marketing`     | `myclash-web-marketing`     | Built from `apps/web-marketing/Dockerfile` | Astro, prerendered, served by Caddy on port 80. Routed at `${DOMAIN}` and `www.${DOMAIN}` (apex redirect).                                 |
| `ops-runner`        | `myclash-ops-runner`        | Built from `infra/ops-runner/Dockerfile`   | Bearer-authed sidecar with `/var/run/docker.sock`. Backups, restore, container lifecycle. See §17.4.                                       |

Traefik routes by Host header. Key mappings:

| Hostname            | Service                 | Path / Notes                                                                                                                                                                                             |
| ------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `${DOMAIN}`         | `web-marketing`         | Apex landing page. `www.${DOMAIN}` permanent-redirects to apex.                                                                                                                                          |
| `app.${DOMAIN}`     | `web-public` + Supabase | Root → web-public. `/auth/v1` → supabase-auth (`/auth/v1/signup` refused, 403) · `/realtime/v1` → supabase-realtime · `/storage/v1` → supabase-storage · `/rest/v1` → supabase-rest (all StripPrefix'd). |
| `admin.${DOMAIN}`   | `web-admin` + `api`     | `/api/v1/*` → api (priority 30), everything else → web-admin.                                                                                                                                            |
| `staff.${DOMAIN}`   | `web-staff`             | Scorekeeper tablet PWA.                                                                                                                                                                                  |
| `api.${DOMAIN}`     | `api`                   | NestJS REST endpoint (used by web-staff + dev tools).                                                                                                                                                    |
| `traefik.${DOMAIN}` | `traefik`               | Dashboard, basic-auth gated via `TRAEFIK_DASHBOARD_AUTH`.                                                                                                                                                |
| `studio.${DOMAIN}`  | `supabase-studio`       | Operator DB console. IP allowlist **and** basic auth, both mandatory. See §17.5.                                                                                                                         |

**Every host in that table needs a DNS A record before the first deploy of an environment, and the
easy ones to forget are `app`, `traefik` and `studio`.** Let's Encrypt cannot issue for a name that
does not resolve, and its production endpoint allows only **5 failures per hour** — a shared budget
across the whole certificate request. `studio` is the sharpest case: its router in
`infra/docker-compose.prod.yml` carries no `profiles:` guard, so its certificate is requested on
**every** deploy whether or not anyone uses Studio. `app` and `traefik` are additionally probed by
the admin TLS-status card (`apps/api/src/modules/admin/tls-status.service.ts`). Add `www` as a
CNAME to the apex, and a wildcard `*` record if per-event subdomains are ever wanted.

### 17.2 Environments

- `.env.example` committed; `.env` gitignored.
- Local dev: `docker compose --env-file .env -f infra/docker-compose.dev.yml up -d --build` (Traefik with self-signed certs at `*.myclash.localhost`; Supabase is routed through Traefik exactly as in production — the Kong gateway was removed). Or run a partial stack (data services only) and `pnpm dev` for the apps — see the project [README](../README.md#quick-start-developers).
- Production: `docker compose --env-file .env -f infra/docker-compose.prod.yml`, wrapped by `infra/scripts/deploy.sh`, `start.sh`, `stop.sh`, `rollback.sh`.

### 17.3 Backups

Backups now run as **ops-runner operations** rather than direct cron-on-host (see §17.4 for the sidecar's HTTP surface). The schedule, the dump scripts, and the off-site mirror all live behind the ops-runner.

- **Postgres:** nightly `pg_dump` of the `db` container, gzip + optional GPG encryption (`BACKUP_GPG_RECIPIENT`).
- **Storage:** nightly tarball of the `supabase-storage` data volume (`storage_data`).
- **Off-site mirror:** Scaleway Object Storage (S3-compatible). Configured via `BACKUP_SCW_ACCESS_KEY`, `BACKUP_SCW_SECRET_KEY`, `BACKUP_SCW_BUCKET`, `BACKUP_SCW_ENDPOINT`, `BACKUP_SCW_REGION`. When unset, backups stay local-only.
- **Retention:** by count, not by age. After each backup the ops-runner keeps the newest N sets locally and the newest N in the bucket, both set from `/admin/backups` (`enforceLocalRetention` / `enforceCloudRetention` in `infra/ops-runner/server.mjs`); `BACKUP_RETENTION_DAYS` is no longer read. The copies `deploy.sh` takes before each update are apart: `backup.sh` deletes those older than 30 days every night.
- **Not covered:** Event photos. They live in their own bucket (§27), which no backup reads.
- **Schedule:** configurable from `/admin/backups` (hour + minute UTC). Persisted by the ops-runner; not in Postgres.
- **Restore:** triggered from `/admin/backups` against a local file, an uploaded archive, or an S3 object. The UI requires typed confirmation matching `RESTORE MYCLASH <backupId>` before running.
- **Uploads:** a file of up to 2 GiB (`BACKUP_UPLOAD_MAX_BYTES`, owned by the ops runner) goes from the screen in chunks of at most 16 MiB, each sized to take about 20 s, because Traefik and the API read a request body for 120 s at most (`apps/web-admin/app/admin/backups/chunked-upload.ts` → `admin/backups/uploads` → `infra/ops-runner/upload-chunks.mjs`). It resumes after a lost connection, and after a reload when the same file is picked again (same name, size and sha-256 of its first MiB). Kept: one folder per night, `backups/uploads/<TS>/` (`infra/ops-runner/upload-store.mjs`), listed as the set `upload-<TS>`. A restore pairs the night's database and images (or restores either alone, images via `restore.sh --storage-only`), then deletes the files it used. See `docs/DISASTER_RECOVERY.md`.
- **A failure:** a dump or an archive that stops half-way deletes its file (gzip closes it properly, so `gzip -t` would pass it to a restore). A failed upload fails the run and keeps both files. A bucket that does not answer is `cloudRead: 'failed'`, never "no cloud copy" (`readBucket`), and the last backup's copies are its own files only (`setOfRun`).
- **The record:** `data/backup-history.json` keeps the last 50 backups and restores: status, times, the slot a scheduled one was due at (`dueAt`) and whether a bucket was in use (`bucketUsed`). The schedule keeps `timingSince`, the last change of when a backup is due (`updatedAt` moves on every save).
- **A busy night:** when the scheduled backup meets the ops lock held (a restore, a delete, an upload), it is retried every 30 s tick until it starts; still not started at the next slot, the night is recorded as a failed backup (`infra/ops-runner/scheduled-backup.mjs`). The waiting night lives in memory: a redeploy while it waits forgets it.

### 17.4 ops-runner sidecar

The ops-runner ([`infra/ops-runner/server.mjs`](../infra/ops-runner/server.mjs)) is a small Node HTTP service that mounts `/var/run/docker.sock` and exposes a bearer-authed RPC surface to the rest of the stack. **Only this container holds the Docker socket.** A compromise of the NestJS API container therefore does not grant Docker root — that's the threat-model reason it exists as a separate service rather than as an `AdminBackupsService` shelling out from the API.

The HTTP surface is exposed on the internal `myclash` network at port `4075`, never published. Every request must carry `Authorization: Bearer ${OPS_RUNNER_SECRET}`. The API talks to it through `OPS_RUNNER_URL` + `OPS_RUNNER_SECRET` env vars (see [`apps/api/src/modules/admin/backups.service.ts`](../apps/api/src/modules/admin/backups.service.ts) and [`apps/api/src/modules/admin/system-actions.service.ts`](../apps/api/src/modules/admin/system-actions.service.ts) for the client pattern).

**The runner sees the repo at the host's own path.** It runs `docker compose` (`restore.sh`, `backup.sh`, its container actions) through the host's socket: Compose resolves the compose file's relative bind sources in the runner's filesystem, and the host's daemon reads them as host paths. So the compose file mounts the repo at `${MYCLASH_ROOT_DIR}`, works there and passes the same value in the env; [`infra/scripts/lib/compose.sh`](../infra/scripts/lib/compose.sh) exports it as the folder the script runs from, and the compose file refuses any command without it (`${MYCLASH_ROOT_DIR:?…}`), so a raw `docker compose` must be prefixed `MYCLASH_ROOT_DIR="$PWD"`. The path is never stored: after moving the repo, one `start.sh` from the new folder re-creates the runner there. A restore restarts what it stopped with `up -d --no-recreate`, so it never re-creates a container, the runner it runs in least of all. Both are pinned by `scripts/lib/ops-runner-mount-review.mjs` (`infra:review`). On 2026-11-20 the runner saw the repo at `/srv/myclash` while the VPS keeps it elsewhere: a console restore's final `up -d` re-created `db`, `traefik` and the runner itself, which ended the restore mid-way and left the site down for 3½ minutes.

| Method   | Path                                    | Purpose                                                                                            |
| -------- | --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET`    | `/status`                               | Cloud-config flag, last backup summary, currently-running operation.                               |
| `GET`    | `/backups`                              | List all backup sets across local + S3, with per-artifact `sizeBytes`.                             |
| `GET`    | `/backup-history`                       | The schedule, the recorded results without error texts, and what each set holds (§17.8).           |
| `GET`    | `/server-state`                         | The machine: load, memory, uptime, restart flag, waiting updates (§17.8, "The server read").       |
| `GET`    | `/server-logins`                        | The SSH sign-ins of 7 days, and the number of failed attempts and bans.                            |
| `GET`    | `/server-logins/recent`                 | Only the sign-ins of 26 hours that are not on the operator's list.                                 |
| `GET`    | `/traffic`                              | Requests by site and hour, the server's load, and its strains (§17.8, "The web traffic read").     |
| `GET`    | `/traffic/now`                          | Only the strain that is not over yet, or `null`.                                                   |
| `DELETE` | `/backups/{backupId}?location=...`      | Delete a backup's artifacts at the given location (`local`, `s3` or `upload`).                     |
| `GET`    | `/schedule`                             | Read the nightly backup schedule (`enabled`, `hourUtc`, `minuteUtc`, `nextRunAt`).                 |
| `PUT`    | `/schedule`                             | Update the schedule.                                                                               |
| `POST`   | `/operations/backup`                    | Start an ad-hoc backup. Returns the operation id (poll via `/operations/{id}`).                    |
| `POST`   | `/operations/restore`                   | Start a restore from `{location, backupId, includeStorage, confirmation}`.                         |
| `GET`    | `/operations/{id}`                      | Poll operation status; includes a tail of stdout/stderr.                                           |
| `POST`   | `/upload-sessions`                      | Start (or resume, same file) a chunked upload: `{filename, sizeBytes, fingerprint}`.               |
| `PUT`    | `/upload-sessions/{id}/chunks?offset=N` | One chunk (≤ 16 MiB, raw body) at the offset the runner holds.                                     |
| `GET`    | `/upload-sessions/{id}`                 | Where the upload is: `receivedBytes`, `state` (receiving → verifying → staging → staged / failed). |
| `POST`   | `/upload-sessions/{id}/complete`        | 202: `gzip -t` outside the ops lock, then the move into the night's folder under it.               |
| `DELETE` | `/upload-sessions/{id}`                 | Cancel: the bytes and the record go. Open uploads idle for 24 h are swept.                         |
| `GET`    | `/download/{backupId}?...`              | Stream a backup artifact back to the admin UI.                                                     |
| `POST`   | `/containers/{service}/{action}`        | Start / stop / restart an allowlisted service (`action` ∈ `start`, `stop`, `restart`).             |
| `POST`   | `/disk/prune`                           | Empty Docker's build cache, remove the dangling images; answers the free bytes it gave back.       |
| `GET`    | `/ops-lock`                             | Whether one of the runner's own jobs holds the ops lock now (`held`, `kind`, `since`).             |

The image carries `docker-ce-cli` with the Compose and buildx plugins: `docker builder prune` is then buildx's, on the host's own builder (without the plugin the CLI falls back to its deprecated legacy builder command).

The lifecycle endpoint accepts only the **12-service restartable allowlist** (mirrored server-side as `RESTARTABLE_COMPONENTS` in `system-actions.service.ts` and as `RESTARTABLE_SERVICES` in `server.mjs`): `worker`, `web-admin`, `web-public`, `web-staff`, `web-marketing`, `redis`, `supabase-auth`, `supabase-realtime`, `supabase-storage`, `supabase-rest`, `supabase-meta`, `supabase-studio`. Catastrophic / self-referential services are intentionally excluded:

- `api` — would kill the calling request mid-flight.
- `postgres` (`db`) — full data outage.
- `traefik` — lose HTTPS routing for the entire stack.
- `ops-runner` — lose the channel that would restart anything else.

Both the API controller and the ops-runner re-validate the action and the service against this list, so a tampered request cannot escalate into restarting Postgres or stopping Traefik.

### 17.5 Supabase Studio — the operator DB console

`studio.${DOMAIN}` gives the operator a web console over the production database: table editor, SQL editor, schema browser. It exists because the `db` service publishes no host ports, and reading production data otherwise means `docker exec … psql` over SSH — still the fallback, documented in §17.6.

**It bypasses RLS.** Studio reaches Postgres through `supabase-meta`, which connects as `POSTGRES_USER`. Every query it runs — read or write — ignores the row-level security policies that are otherwise this system's only data boundary (§9). Hard rule #4 is unchanged everywhere else; this is the single deliberate exception, granted to one human on one hostname, and it is the reason the router is gated twice rather than once.

**It has two paths to Postgres, not one.** `STUDIO_PG_META_URL` is only the first. The Database and SQL Editor pages build their **own** connection string and hand it to `supabase-meta` as a per-request override — the sole reason the Studio container is given `POSTGRES_PASSWORD` — which means `PG_META_DB_NAME` does not govern them. Studio must therefore be told the coordinates itself (`POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER_READ_WRITE`), as upstream's compose does. Left unset, `POSTGRES_DB` defaults to upstream's invariant name `postgres` — the empty maintenance database — and every pg-meta-backed page then renders an **empty state instead of an error**: "No tables in schema public" over a 70-table schema, and an Advisor certifying a database it never read. Both paths still connect as `POSTGRES_USER`, so the RLS exception above is unchanged either way.

**Studio has no authentication of its own.** Upstream's self-host stack delegates that to Kong, which this deployment removed when Traefik took over Supabase routing. Nothing inside the container checks who you are. The edge is the entire access control:

| Gate                     | Mechanism                                | Source                                                                    |
| ------------------------ | ---------------------------------------- | ------------------------------------------------------------------------- |
| `myclash-studio-ipallow` | Traefik `ipAllowList`                    | `TRAEFIK_STUDIO_ALLOWLIST`, derived in `infra/scripts/lib/traefik-env.sh` |
| `myclash-studio-auth`    | Traefik `basicauth`                      | `STUDIO_BASIC_AUTH`, auto-generated by `deploy.sh`                        |
| `myclash-geoblock-admin` | GeoBlock plugin, allow-list, fail closed | Attached via `${MW_GEO_ADMIN}`                                            |
| `myclash-fail2ban-auth`  | Fail2Ban plugin                          | Attached via `${MW_F2B_AUTH}`                                             |

The first two are **built-in** Traefik middlewares, written into the router chain in full. That is load-bearing, not stylistic. `TRAEFIK_PLUGINS=off` empties the `${MW_*}` prefixes so a failed plugin download cannot take the public site down (§17.1) — and the last two gates disappear with it. If Studio's protection lived behind those prefixes, one GitHub outage at container start would publish an unauthenticated superuser SQL editor. `check-infra-review.mjs` asserts the literal middleware names for exactly this reason; do not fold them into a variable.

**The IP allowlist fails closed.** `TRAEFIK_STUDIO_ALLOWLIST` derives from `THROTTLE_IP_WHITELIST` — the same single source as the Fail2Ban allowlist, so trusted addresses are never hand-kept in two places. It is deliberately _not_ the same value as `TRAEFIK_BAN_ALLOWLIST`: that one carries `10/8`, `172.16/12` and `192.168/16` because "don't ban the local network" is correct, whereas "let the whole local network open a SQL console" is not. Studio gets loopback plus the operator's explicit addresses and nothing else, so an empty `THROTTLE_IP_WHITELIST` leaves Studio unreachable rather than open.

The cost of that choice is a dynamic operator IP locking you out. Recovery is one edit and a restart:

```bash
# .env
THROTTLE_IP_WHITELIST=<new address>
./infra/scripts/start.sh
```

**Credentials.** `STUDIO_BASIC_AUTH` (hash) and `STUDIO_PASSWORD` (plaintext) are generated together by `scripts/ensure-prod-env.mjs` from the `BASIC_AUTH_PAIRS` table it shares with the Traefik dashboard, and printed by the deploy's Deployment secrets section. The hash is `{SHA}`, not bcrypt: Compose interpolates docker labels, so a bcrypt hash would need every `$` doubled, while base64 SHA-1 reaches Traefik untouched. The plaintext is stored rather than only printed because the hash is one-way and Studio is the only DB console — losing it would otherwise mean blanking the key and redeploying.

`supabase-meta` itself is **unrouted**: no Traefik labels, no published ports. It answers unauthenticated on its network and speaks to Postgres as the superuser, so it lives on `myclash-dbadmin` with Studio, `db` and Traefik only, and nothing else can reach it; Studio, which also answers without authentication on its own port (its gates are Traefik's), sits there for the same reason (ruling 396, §17.7). `check-infra-review.mjs` asserts meta never grows a router, and the network layout. Dev keeps both on its single network, assuming a developer machine that is not exposed; Studio is published on loopback only there (dev's `db` is published on every interface for desktop tools).

### 17.6 Reaching Postgres directly

**Use Studio first.** Its SQL Editor and Table Editor already work — they reach Postgres through `supabase-meta` (§17.5), not through a connection string you supply. Studio's **Get connected** panel (Framework / Server / Direct / ORM / MCP) is upstream's hosted-platform UI: the strings it prints resolve to `db:5432` on the compose network with platform-default credentials, so nothing there is usable from a laptop. Its **API Keys** tab _is_ real — `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected into the container.

The real coordinates live in `.env` on the VPS, never in Studio:

| Field    | Value                                                       |
| -------- | ----------------------------------------------------------- |
| host     | `db` — on the `myclash` and `myclash-dbadmin` networks only |
| port     | `5432`                                                      |
| user     | `${POSTGRES_USER}` (`supabase_admin`)                       |
| database | `${POSTGRES_DB}` (`myclash`)                                |
| password | `${POSTGRES_PASSWORD}`                                      |

**Recipe A — psql shell on the VPS.** Same invocation `backup.sh` runs nightly, so it is exercised in production every day:

```bash
cd ~/MyClash   # the repo on the VPS
MYCLASH_ROOT_DIR="$PWD" docker compose --env-file .env -f infra/docker-compose.prod.yml \
  exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```

No `PGPASSWORD` — the in-container socket connection as `POSTGRES_USER` needs none, which is why `backup.sh` passes none either.

**Recipe B — desktop client (TablePlus, DBeaver, psql on Windows).** There is no host port to forward, so tunnel to the container's own address: the docker bridge is reachable from the host's network namespace, and `ssh -L` forwards to anything the VPS can reach.

```bash
CIP=$(ssh user@vps "docker inspect -f '{{(index .NetworkSettings.Networks \"myclash\").IPAddress}}' myclash-db")
ssh -L 5433:$CIP:5432 user@vps      # then point the client at localhost:5433
```

The container IP changes on every recreate, which is why the recipe reads it each time rather than hardcoding one. `db` is on two networks (§17.7), so the recipe asks for its `myclash` address by name: ranging over every network would print both addresses run together. `ssh -L 5433:myclash-db:5432` does **not** work: container-name resolution is Docker's embedded DNS, visible from inside the network and not to the host's SSH daemon.

**Do not publish 5432 to fix this.** Docker writes its own iptables chain and bypasses UFW, so `ports: ['5432:5432']` on `db` would be world-reachable despite `ufw default deny incoming` (`infra/scripts/vps-bootstrap.sh` allows 22/80/443 only). Dev publishes it deliberately for desktop tools; production does not, and if a publish is ever genuinely needed it must be bound: `127.0.0.1:5432:5432`.

Both recipes connect as the superuser and therefore **bypass RLS**, exactly as Studio does — the warning in §17.5 applies unchanged. For a read-only look at production data without touching the live database, restore a nightly dump instead (§17.3, [`docs/DISASTER_RECOVERY.md`](./DISASTER_RECOVERY.md)).

### 17.7 Each service on its own database user

Until 2026-11 every service logged in to Postgres as the superuser `supabase_admin`, with the one `POSTGRES_PASSWORD`: one broken service held the whole database. Now each service uses the narrow user the `supabase/postgres` image ships, with its own password (operator rulings 390 and 392; `.env` keys generated by `scripts/ensure-prod-env.mjs`):

| Service            | Database user            | Password key                      | What the user can do                                                                                                        |
| ------------------ | ------------------------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `supabase-rest`    | `authenticator`          | `AUTHENTICATOR_PASSWORD`          | Nothing of its own (NOINHERIT): it switches to `anon`, `authenticated` or `service_role` per request, as PostgREST expects. |
| `supabase-auth`    | `supabase_auth_admin`    | `SUPABASE_AUTH_ADMIN_PASSWORD`    | Owns schema `auth`'s tables and functions (migration 0248 hands it `auth.jwt()`, which 0002 creates).                       |
| `supabase-storage` | `supabase_storage_admin` | `SUPABASE_STORAGE_ADMIN_PASSWORD` | Owns schema `storage`'s tables, created at its first boot.                                                                  |
| `api`, `worker`    | none                     | none                              | They hold no `DATABASE_URL` (ruling 394): every read and write goes through PostgREST, Storage or GoTrue.                   |

**Named exceptions, on the superuser (ruling 393):** the migrations and deploy's other one-off commands (`migrate.mjs`, the super-admin bootstrap, the ops agent key seed (§17.8), the demo org; they get `DATABASE_URL` from `infra/scripts/lib/database-url.sh` for their own run, never in argv); backup, restore and status; Realtime (it needs replication, and upstream runs it as the superuser); Studio and postgres-meta (the operator's console, §17.5). Studio and meta live on their own network, `myclash-dbadmin`, with only `db` and Traefik beside them (ruling 396): from the shared `myclash` network nothing reaches them.

**How the passwords get there.** `infra/db/init/supabase-service-roles.sh` sets them on a fresh volume. Its name must sort after the image's own `migrate.sh`, which creates those users (a `03-…` name ran first and aborted the init). The `db` service refuses to start without the three keys. Init scripts run once: changing a value later means a wipe or psql's `\password <user>` by hand, which hashes the value before sending it (an `ALTER ROLE … PASSWORD '…'` would leave it in the db log on a typo and in `pg_stat_statements` either way, ruling 427). Only fresh databases are supported (ruling 391): `deploy.sh` refuses, before it migrates, a database made before this change (`mc_require_service_role_passwords`), and a dump taken before it restores `auth` and `storage` owned by the superuser ([`docs/DISASTER_RECOVERY.md`](./DISASTER_RECOVERY.md)).

**Time limits.** `authenticator` logs in with `statement_timeout = 8s`, `lock_timeout = 8s` and `safeupdate` (an UPDATE or DELETE without WHERE is refused). PostgREST applies the request role's own setting on top, so the same init script gives `service_role` (the api) `statement_timeout = 60s` (rulings 395, 397). The lock wait stays 8 s (398) and `safeupdate` stays on (399). A role setting is not in a `pg_dump`; the init script runs on every new database, a restored one included.

**What this does not remove.** GoTrue, Storage and PostgREST all hold `SUPABASE_JWT_SECRET`. A broken one can still sign a `service_role` token and read or write every `public` row through PostgREST. The change takes away superuser powers (DDL, other schemas, `COPY … PROGRAM`, role changes), not data access. Realtime runs as the superuser. Its management API (`/api/tenants`: list, read, create, update, delete) takes any token signed with `API_JWT_SECRET` and never reads the role. That secret used to be `SUPABASE_JWT_SECRET`, so the public anon key managed tenants, and the edge forwarded the API from the internet. Since ruling 420 the edge lets only `/realtime/v1/api/ping` through (pinned by `infra:review`, probed by `check-edge-tls.mjs`). Since ruling 424 the API has its own secret, `SUPABASE_REALTIME_API_SECRET`, held by Realtime alone and generated by `ensure-prod-env`; no token signed with it is stored. The image's seed (`SEED_SELF_HOST`) is off, because it gave the tenant `API_JWT_SECRET` as its socket secret. Instead `infra/realtime/start.sh` wraps the image's start: once the server answers, it mints a token in memory and writes the `app` tenant (create-or-update) with `SUPABASE_JWT_SECRET` as the socket secret, on every start of the container (rulings 505, 506). Writing it every time also repairs a tenant restored under another `SUPABASE_REALTIME_DB_ENC_KEY`, which encrypts the tenant's secrets. The healthcheck asks `/api/ping` with the tenant's Host and no token (ruling 504). `infra:review` holds these properties (`scripts/lib/realtime-tenant-review.mjs`). `METRICS_JWT_SECRET` stays the shared one (ruling 422): `/metrics` shows counters, and the edge does not route it.

**Proof.** CI's `Deploy migration run` job (`scripts/check-service-db-users.sh`) runs on the fresh database it just migrated: every `auth` table is `supabase_auth_admin`'s, `storage`'s are `supabase_storage_admin`'s, PostgREST's connection is `authenticator`'s; each user logs in over the docker network with its own key and is refused with `POSTGRES_PASSWORD`; and from `myclash` neither meta nor Studio answers. `check-infra-review.mjs` pins each service's user and key, where `${POSTGRES_PASSWORD}` may appear, and the network layout.

### 17.8 The ops agent door

Claude reads the platform's health from Anthropic's cloud with one machine key, never a login ([design](./superpowers/specs/2026-11-18-ops-agent-design.md)).

- **The key.** `mca_` and 43 base64url characters. Only its sha256 is stored, in `agent_keys` (migration 0277: RLS on, no rule, service role only). The raw value lives in the VPS `.env` (`OPS_AGENT_KEY`, a server secret in `forbiddenEnvKeys`) and in the cloud task's settings.
- **The door.** `@AgentDoor()` (`modules/ops-agent/agent-door.decorator.ts`) is `@Public()` plus `AgentKeyGuard`: the global AuthGuard lets the agent through, the guard asks for the key from the `Authorization` header only (never a cookie), refuses a missing, unknown or revoked one, and fails closed when the table cannot be read: a 503 with the code `AGENT_KEY_STORE_UNAVAILABLE`, not the 401 of a revoked key, so a database blip never reads as "access revoked" (ruling 876). There is no fifth identity kind and AuthGuard does not change. Every other reader of the bearer sends it to the local login check or to GoTrue, which refuse it, so on any other route the key is an expired login. `agent-door.wall.test.ts` holds that only the guard turns a key into a caller; `public-routes.test.ts` holds that every door route carries the guard; the route scanner gives them the verdict `agent-door`.
- **The health reads.** `GET /ops-agent/{runtime-health,host,versions,backups,tls}` call the admin services. Versions leave out who deployed; backup state is copied field by field, without the shell's log lines and error texts; in runtime health, host facts and certificates every `error` text reads `withheld` (the API's own `timeout` code passes), since a Postgres or shell message can quote a row (ruling 870 keeps it so). `GET /ops-agent/health-history` (the ops dashboard's History, slice 4) gives the monitor's readings of the last 7 days (`RuntimeHealthSamplesService.getSeries(168)`, which reads in pages of 1,000 by id, not by offset: the monitor prunes on the tick that writes, and a prune between two offset pages would skip a row), copied field by field in `maskHealthHistory`. Of the alert settings only the eight limit numbers (warning and critical, for disk, connections, Redis and jobs waiting) cross the door, in that read; the settings also list who receives the alerts, and those email addresses never do (ruling 1043). `GET /ops-agent/backup-history` (the dashboard's Backups page, slice 5) passes on the runner's `GET /backup-history` (§17.4) through `maskBackupHistory`: the schedule, the last 50 recorded backups and restores, and per backup set whether each place holds its database and its images; no file name, path or error text. The ops run's script judges each due backup from it (`dashboard-backups.mjs`). `GET /ops-agent/activity` (the dashboard's Activity page, slice 6, rulings 1606-1613) gives how much MyClash is used, numbers and one date only: `AgentActivityService` calls `platform_activity(p_now)` (0349) once, so the answer is whole or a 503 `ACTIVITY_UNREADABLE`, never a false 0 (the console's `AdminDashboardStatsService` answers 0 for a count that fails). The function counts seven series over 12 weeks of 7 days that end at `p_now`, the accounts used in the last 7 days (the latest of GoTrue's `last_sign_in_at` and a session's `refreshed_at`), announcements, AI spending and totals. It leaves out test Events and what a deploy makes: `organizations.made_by_deploy`, set by `bootstrap-super-admin.mjs` and `create-demo-org.mjs`, with every Event under it, and each account that owns one, holds a platform role or holds an agent key. It is `plpgsql` because migrations run before GoTrue has made `auth.sessions`. `GET /ops-agent/waiting` (the Decisions page and the ops email's section of that name, slice 7, rulings 1614-1620) gives, for each of ten lists, how many wait, since when the first one does and how many waited 3 days: numbers and dates only. `WaitingWorkService` (`modules/admin/waiting-work.service.ts`) is the one owner of "which rows wait, and since when", for this route and for the console's bell (`GET /admin/notifications/summary`): the five lists of the Review queue, the profile claims, the penalty and scoring rulesets to share, the FightBook safety reports and the open data findings of high severity. Each list is read apart, with 10 seconds: one that fails is `null`, never 0, and the bell names it in `notRead`. The safety reports go through `fightbook_flags_waiting` (0350): the door names every super admin as a reader, the bell the person who asks, and only a super admin has that count at all. `GET /ops-agent/ci` (the CI page) gives the newest CI run of `main` that ended in success or failure, how many newer runs say nothing yet, the last green one, and the run of the commit production runs, or why it has none: a newer push cancels an older commit's run (`agent-ci.service.ts`, through the console's `GithubClient`). Facts only; the two halves fail apart, each with one reason word. The door's runtime health also carries `agentWatcher`, when the worker last pinged the outside watcher (ruling 904).
- **The container reads.** `GET /ops-agent/containers` (every container's state, stopped ones included; `AdminSystemActionsService.getContainers`, which the containers metric of runtime health reads too) and `GET /ops-agent/logs/:service?lines=1..500&errors=1` go through the ops runner's `GET /containers` and `GET /logs/:service` (`infra/ops-runner/container-logs.mjs`). `GET /ops-agent/container-detail` (the ops dashboard's slice 3) goes through the runner's `GET /container-detail` (`infra/ops-runner/container-detail.mjs`): `docker compose ps`, then `docker stats --no-stream`, `docker network inspect` and `docker system df` at once, and `docker inspect` with one fixed template that names the name, the restart count and the start time only (ruling 1026: a bare `docker inspect` prints a container's environment); each container's addresses, published ports (a loopback one marked), CPU, memory, restarts and start, and Docker's disk by kind. Each of the four reads fails on its own (`reads`), its figures `null` (an `inspect` that exits 1 for a container a deploy just removed still reads the others); one read at a time, a second is refused 409 `container_detail_busy`; `infra:review` holds the runner's two bounds under the API's 35 s wait. The door copies it field by field (`maskContainerDetail`). The log list is every compose service but `db` and `supabase-meta` (ruling 869: the database's log can carry a statement's values, and meta logs a failed query's DETAIL, a whole row): `AGENT_LOG_SERVICES` in the API (a DTO enum, so anything else is a 400) and `LOG_SERVICES` in the runner (a 403), held equal and against the compose file by `container-logs.test.mjs`. The errors-only read scans 2,000 lines with `status.sh`'s filter. A line is cut at 2,000 characters, dropping its last partial word so no address is half kept; an answer is at most 262,144 characters, oldest lines dropped first.
- **The server read** (ops dashboard slice 9, rulings 1621-1632). The runner has six windows on its host, all read-only, under `/host`: `/run` (without the mounts inside it), `/var/log/journal`, `/var/lib/fail2ban`, `/var/lib/apt`, `/var/lib/dpkg`, `/etc/apt`; `infra:review` holds the list (`HOST_WINDOWS`). `infra/ops-runner/host-*.mjs` reads them: the restart flag, `apt list --upgradable` over the host's folders, `journalctl` for sshd, fail2ban's database for the number of bans; load and memory come from `/proc`. A window that is missing or empty is `failed`, never "nothing": Docker creates an empty folder when the host has none. A sign-in counts only when journald's own fields (`_EXE`, `_UID`) say that sshd wrote the line as root, because any program can write a line that looks like sshd's. It is `known` when its account and key are one line of `HOST_KNOWN_LOGINS`. The first day each update was seen is in `data/server-seen.json`. `GET /ops-agent/server` answers the state and the sign-ins; the two fail apart (`mask-server.ts`: half an address, no name of a failed attempt, no log line). **The watch**: the worker's 5-minute tick reads `/server-logins/recent` (`workers/sign-in-watch.ts`) and wakes the ops agent with the text `alert sign-in`, once per account per day, three calls at most when they fail; it keeps when each account was told in Redis (`ops-agent:sign-ins`), by a hash of its name. The run then sends the email and the push; a sign-in the operator was told of is a line of the next email, not a second push.
- **The web traffic read** (ops dashboard slice 8, rulings 1633-1640): how busy MyClash was, and whether the server coped. Requests are counted, never people: the privacy policy (§2.7) says that MyClash measures no audience. Traefik counts by itself (`--metrics.prometheus`, by router, with one limit at 1 second) on its internal entrypoint, which is never published (`infra:review`, `scripts/lib/traefik-metrics-review.mjs`); no Prometheus server reads it. The ops runner does, once a minute (`infra/ops-runner/traffic.mjs`), with the host's processor and memory from `/proc` and each container's use of its own processor limit from Docker's socket. `traffic-counts.mjs` places every router in one of six sites (a test holds the list to the compose file) and counts ordinary HTTP on `websecure` only: no websocket, no event stream, no redirect. A slow answer is a `GET` over 1 second, since a phone that sends a photo over a weak network is slow for its own reasons; an error is a 5xx. `traffic-book.mjs` keeps hours for 8 days, and days and strains for a year, in `data/traffic.json`, which a wipe leaves. A minute that was not read is unknown, never 0; one during a deploy or a restore counts its requests and leaves no load. **A strain** (`traffic-strain.mjs`, ruling 1639) is 10 minutes with the processor above 85 %, or the memory above 90 %, or more than 5 % slow answers, or more than 2 % errors; the last two need 500 requests, and each bears two unread minutes. **The watch**: the worker's 5-minute tick reads `/traffic/now` (`workers/traffic-watch.ts`) and wakes the ops agent with the text `alert traffic`, once per strain and at most once in 3 hours. It shares its memory and its three tries with the sign-in watch (`workers/wake-notices.ts`). `GET /ops-agent/traffic` passes numbers, times and words of our own lists (`mask-traffic.ts`), and whether he was told of each strain; `dashboard-traffic.mjs` writes every sentence, for the email and the page.
- **The scrub.** Every log line passes `scrubForAgent` (`modules/ops-agent/scrub.ts`): `redactText`'s Bearer, JWT and address rules, then a connection string's password, a percent-encoded address, a link's secret in a query, an event-pass code (`maskPassTokens`, `@myclash/types`), phone numbers, and an IP address cut in half: `82.66.x.x`, IPv6 to its first two groups (ruling 868). Names stay. It is a second net: no API or worker log line writes a person's email, only `maskEmail`'s `j***@e***` (ruling 867, held by `log-lines-no-email.test.ts`); an import failure logs the database's code (`databaseReason`), and an auth server refusal its code and status (`authServerReason`), never their words.
- **The seed.** `scripts/bootstrap-ops-agent.mjs` runs on every deploy, after the super-admin bootstrap, in a one-off api container. What dies never waits for GoTrue: an empty `OPS_AGENT_KEY`, or a value that is not a key, revokes every key; a key first revokes every live key with another hash (a leaked key dies even if the rest of the seed fails). Then it finds the account `ops-agent@${DOMAIN}` by SQL, or creates it through GoTrue with no password, bans it again, and stores the hash with `ON CONFLICT DO NOTHING`: a key revoked on the console never comes back, and the deploy prints `agent: key revoked`. States: `not-configured`, `created`, `existing`, `revoked`, `failed` (warns, never stops the deploy). The shell side is one file, `infra/scripts/lib/ops-agent-seed.sh`, sourced by `deploy.sh`, `restore.sh` and `rollback.sh`. A restore or a rollback that brings a backup back runs the seed again (ruling 885): first its revoke step alone (`--no-deps`, right after the database is checked, before the storage stage), so a key revoked since the backup dies even if the rest fails; then the whole seed after the restart. `.env` decides; a revoke made only on the console lasts until the next restore. A seed whose revoke never ran says so (`revokedOthers: null`), never "0 revoked".
- **The off switch.** `/admin/agent-keys` (super admin) lists the keys and revokes one, with an audit row. To end access for good, also empty `OPS_AGENT_KEY` and deploy.
- **The live read.** `GET /ops-agent/events/live` (`agent-events-live.service.ts`) answers `{ live, events[] }`. An Event is live on any sign (ruling 882): its status is `running`, a bout of it is `running` or `paused`, or today in the Event's own time zone falls between its dates; only an Event not over (draft, published, running) counts, and never a test Event (ruling 883, `holdsBackRepairs` in `@myclash/types`). A read that fails is a 503 `EVENTS_UNREADABLE`; the skill reads an unknown answer as live.
- **The actions.** `POST /ops-agent/containers/:service/{restart|start}` (200), `POST /ops-agent/backups` (202, the operation id), `POST /ops-agent/tls/renew` (200) and `POST /ops-agent/disk/prune` (200), each throttled to 10 per 10 minutes. They call the console's own services (`AdminSystemActionsService`, `AdminBackupsService`), so each writes the same audit row as a console click, with Claude's account as the actor (`system.component.*`, `system.backup.run`, `system.tls.renew`, `system.disk.prune` on `system_disk`/`docker` with `{ok, exitCode, timedOut, freedBytes}`). The service list is `RESTARTABLE_SERVICES` (12; never `api`, `db`, `traefik` or `ops-runner`) and a Zod enum, so anything else, `stop` included, is a 400. The read-only switch refuses them (503 `read_only_mode`) without sending the key to the login service. Every call to the ops runner goes through `OpsRunnerClient` with its own timeout: the worker's action 295 s (its stop grace is 270 s), the prune 295 s, the others 35 s. The renewal answers first and restarts Traefik 3 s later (`scheduled: true`), so its own answer is not cut by the restart.
- **The disk prune** (slice 4b, rulings 884, 895-897). The runner runs `docker builder prune --all --force`, then `docker image prune --force`: the whole build cache, and only the dangling images (each rebuild untags the old image). Never volumes, and never every unused image: `alpine:3`, the backup's and the restore's helper, is used by no container between their runs. Each step is bounded at 140 s, a failed one does not stop the other, and `infra:review` pins 2 × 140 s < the API's 295 s < undici's 300 s. The answer carries the free bytes of the stack's filesystem before and after (`freedBytes`, `availBytes`); the door masks it to its six fields. The console's Host card has the same action: "Free disk space" (`POST /admin/system/host-info/prune`, super admin by the guard's default for a POST), after a confirm that says the next deploy rebuilds from the start.
- **The locks.** Every runner job (backup, restore, container action, renewal, prune; console or door) takes the one ops lock: a second one is a 409 `ops_busy` (ruling 886). Taking the lock also refuses while a deploy holds `.deploy.lock`: 409 `deploy_running` (ruling 887; every job since 2026-12-07, upload and delete included, because a deploy replaces the runner and kills the job it runs). `acquireOpsLock` asks it under the lock and cannot be called without saying how (`deployRunning`, `null` in a test). `deploy_running` is a kind of busy (`DeployRunningError` extends `OpsLockBusyError`): the scheduled night retries it, an upload waits and says it waits for the deploy, a person's start is refused with it. The probe opens `.deploy.lock` read-only and flocks that fd, so it never creates the file; a leftover file is never "held", only the flock of a live deploy is. An answer that is neither free (exit 0) nor held (exit 75) refuses too, and writes `[deploy-lock]` to the runner's log each time. The scheduler's pending night lives in memory, so at start the runner finds it again from the backup history (`resume`): the latest slot is pending when no scheduled record (run, failure or missed night) is dated at or after it, and the schedule did not change after it; the first tick tries it even when that tick is past the slot's minute. A night that waits keeps its last refusal, and a missed one says it: `scheduled_backup_missed` (another operation) or `scheduled_backup_missed_deploy` (a deploy, or a deploy check that could not answer). A log read is one at a time (409 `log_read_busy`) and its capture is cut at 4 MiB. A job already running when a deploy starts is waited for (ruling 898): right after `deploy.sh`, `redeploy.sh` or `rollback.sh` takes `.deploy.lock`, before it moves the checkout, `infra/scripts/lib/ops-jobs-wait.sh` asks Docker whether the runner runs, then the runner (`docker exec … ops-lock-probe.mjs` → `GET /ops-lock`), and waits up to 10 minutes while a job holds the lock. Each side takes its own lock before it looks at the other's, so one always sees the other. A stopped runner holds nothing; one that does not answer, or an old image without the route, is said and does not block. The deploy cannot take the ops lock itself: the runner reclaims a lock stamped by any other process as stale.
- **The skill and the daily round.** The cloud task "MyClash ops" (Anthropic's cloud, every day at 06:05 Paris time, `claude-sonnet-5-5`, no connectors; created 2026-11-19, settings in the design's guide step G9) reads `.claude/skills/myclash-ops/SKILL.md` and follows it. `door.mjs round <dir>` is the run's one road to the door: the host is fixed (`app.myclash.fr`), it trusts Node's bundled roots plus the committed staging root (`staging-root.pem`, held to `trust-staging-ca.mjs`'s pin) with the check forced on, it first empties its folder of every name a run writes (`clearRun`: the reads' answers, `log-*`, `act-*`, both traces; nothing else), then reads the six health routes and the live read, then each log service's error lines, one after another, writes each line as it comes, and stops on unreachable, 401, `503 AGENT_KEY_STORE_UNAVAILABLE`, a first read that no API answers (with the api container stopped, `app.` answers the public site's 404), or after 8 minutes. `send-report.mjs` is the run's one road to the operator: it posts to Resend with no key (the cloud proxy adds it as a network secret; ruling 881), in English (ruling 879). Both start themselves again with `NODE_USE_ENV_PROXY=1` (`env-proxy.mjs`): without it Node does not use the cloud's proxy. The run pushes to the operator's phone on a problem or a failed email (ruling 877). After the round it repairs what the skill's table names, through `door.mjs act` (one action at a time, one attempt per component): it starts a container that crashed (exit code other than 0 and 143; a stop on purpose stays, ruling 887), restarts one that is unhealthy, prunes when the disk reads `warning` or `critical` (ruling 895), and acts on nothing within 15 minutes after a deploy; while an Event is live it only revives a dead container or prunes a full disk (ruling 896). `act` then reads what came of it (a container until it runs steadily, a backup until it ends, the certificates after 30 s, the disk after a prune, or 285 s after an answer cut on the way); a repair that did not heal is a problem, so a push. `scripts/ops-skill.test.mjs` holds the route list to the controller, the log list to `AGENT_LOG_SERVICES`, and the files to `.gitignore`.
- **The containers metric** (slice 5, ruling 900). Runtime health's sixth metric reads the ops runner's `GET /containers` (`runtime-health/containers-collector.ts`). A container is a problem when it is `unhealthy`, or in any state but `running` except `exited` with exit code 0 or 143 (a stop on purpose, ruling 887) or an unknown one; a `created` container never started, so it counts. An expected service (`EXPECTED_SERVICES`: the log services, `db`, `supabase-meta`) with no container is a problem too (`state: 'missing'`). Any problem makes the metric `critical`; no ops runner (the dev api, ruling 832) is `not_configured` and stays out of `overall`. The alert email names the containers at fault (`web-public exited 1`).
- **The wake-up and the outside watcher** (slice 5, rulings 901-905). The worker's 5-minute runtime-health tick makes two calls out, both through `workers/verified-fetch.ts`, which checks the certificate whatever `NODE_TLS_REJECT_UNAUTHORIZED` says (`--dev-certs` sets it to `0` on the worker; ruling 905). First, every tick that is not stopping, a GET of `OPS_AGENT_WATCHER_PING_URL` (healthchecks.io, period 5 min, grace 10; `watcher-ping.ts`, 10 s, never throws, state in Redis `ops-agent:watcher-trace`): when the pings stop, the watcher POSTs the task's fire endpoint with run type `silent`. Then, when `OPS_AGENT_WAKE_URL` and `OPS_AGENT_WAKE_TOKEN` are both set, one health read on every tick whatever the email switch or interval (ruling 902), handed to `ops-agent-wake.ts`: the critical-tier keys (critical or unavailable; the containers metric one key per service, `containers:web-public`; no TLS wake-up, ruling 901), and when one key is new since the last set, one POST of `{"text": "alert <key>=<status>[ figure] …"}` with `anthropic-version: 2023-06-01` and `anthropic-beta: experimental-cc-routine-2026-04-01`, bounded at 15 s and never retried (the endpoint has no idempotency key). Its state, `ops-agent:wake-state` in Redis (never the email's `runtime-health:alert-state`), is saved BEFORE the call: no save, no call; a state it cannot read means no call (the watcher covers a dead Redis). Every Redis call of the tick is bounded at 5 s. A stop that lands during the read means no call (ruling 830), and a worker younger than 4 minutes reads no health at all (no wake-up, no email, no sample; the ping and the look at the sign-ins still run): a deploy stops the worker first, so its first tick would read the containers still starting as dead. The console's runtime-health answer carries both states (`OpsAgentTraceReader`, bounded), shown in the card's "Ops agent" tile, which warns when the worker last looked more than 15 minutes before. A `silent` run first runs `door.mjs wait-up`: it reads `runtime-health` every 60 s, up to 9 minutes, until the site answers AND a ping under 6 minutes old reached the watcher (rulings 903, 904); a site that answers without a ping is a problem unless the run's own repair healed the worker or Redis.
- **The deploy wake-up and the deploy check** (slice 6, rulings 906-909). `deploy.sh` and `redeploy.sh`, at their end and only there (a deploy that stops half-way, a rollback, a restore and a start wake nobody), call `mc_wake_ops_agent_after_deploy` (`infra/scripts/lib/ops-agent-wake.sh`): one POST of `{"text": "deploy commit=<sha> kind=deploy|redeploy[ services=a,b]"}` to `OPS_AGENT_WAKE_URL`, with the worker's four headers, 15 s, no retry. The URL and the token reach curl on stdin (`--config -`), never as an argument (ruling 425); `-q` skips `~/.curlrc`; `--proto =https`; `--globoff` (a `[…]` in the URL is never several POSTs); no `-k`. It never fails the deploy: unset keys say "not configured", a refusal or a failed call warns. The door's `versions` read carries `runningCommit`, the `GIT_COMMIT` compose gave the API container (`maskVersions`): every other commit there comes from the manifest, which `deploy.sh` writes before it builds (and again at its end, with the end time, so ruling 887's 15 minutes count from the end: ruling 941). A `deploy` run does the round, writes the payload's text to `payload.txt` with its Write tool (never on a command line), then `deploy-check.mjs` compares the announced commit with the manifest and, when the deploy recreated the API (`kind=deploy`, or a redeploy that names `api`), with `runningCommit`. It repairs nothing; a container symptom held back is a problem, a backup or a prune held back a note (ruling 940). A wipe's silence still fires the watcher's `silent` run (ruling 909).
- **The dashboard** (rulings 1014-1021, [design](./superpowers/specs/2026-12-15-ops-dashboard-design.md)). After its email and push, every run builds `snapshot.json` with `.claude/skills/myclash-ops/dashboard-snapshot.mjs` and uploads it to the operator's Claude dashboard "MyClash server" (a Data artifact: the run copies the file to `.ops-run/`, which git ignores, since the cloud's `upload_asset` refuses a file from `/tmp`; `db_write` points the `snapshot` dataset at it; one attempt, never a problem). The snapshot is built field by field from the round's files (no Event name, no host name; a failed read is `{read: 'failed'}`), takes the report's sections from `splitSections`, and counts the commits production is behind `main` after fetching `main` into the run's shallow clone (`unknown`, never 0, when it cannot tell). It also looks up each public name of the stack map and sends it a plain `GET /` from the cloud, through the cloud's proxy (`outside-view.mjs`, ruling 1030): the addresses DNS gives, the status, the time and whether the certificate is staging, field by field in `outside`. The API's certificate check dials Traefik inside Docker, so only this call sees a broken DNS record; only the names the cloud environment's allow-list names can be checked. A view that throws or passes 45 seconds is `{read: 'failed'}`, and the snapshot is still written. CI is judged there too (`dashboard-ci.mjs`, slice 6): each run's steps are joined with `CI_GATES` as `gates.ts` stands at that run's own commit (`git show` in the clone), so a check renamed since the last deploy is no false "never reported", which the console's card, built with one list, cannot avoid; a check whose job never started because another failed is `not run`, not red. The page (`dashboard/index.html`) and the stack map (`dashboard/topology.json`, held to the compose file and the versions keys by `scripts/ops-skill-topology.test.mjs`) are written to the dashboard by a watched session only. The dashboard's address lives in the task's prompt, not in the repo.
- **The CVE watch** (rulings 1017, 1022, 1023, same design, slice 2). A second cloud task, "MyClash CVE watch" (Mondays 06:30 Paris), runs in an environment with no variable and a network limited to named advisory hosts, and follows `.claude/skills/myclash-cve-watch/SKILL.md`. It reads the snapshot back from the dashboard (`Artifact` `read`), and `cve-watch.mjs prepare` lists the components to look up (a table keyed by the versions read's keys, held to `system-versions.service.ts` by `scripts/ops-skill-cve-run.test.mjs`; exposure from `topology.json`: Traefik and what it routes) and audits the npm packages of the commit production runs (`pnpm audit --prod` over that commit's lockfile, fetched through the snapshot builder's `fetchMain`; each row marked when `main`'s audit no longer lists it; an unknown commit is `unread`, never `main`'s audit). The run looks each component up on the web; `cve-watch.mjs build` refuses its findings unless every component was checked with an `https` source and every finding has a `CVE-` or `GHSA-` id, a fixed severity and an `https` source, then decides each row (to handle: critical or high, exposed, not shown unaffected) and writes `cve.json`, which the run uploads to the `cve` dataset. A finding the run rules out by the repo (`ruledOutBy`, ruling 1024) is checked again by `build`: the clone must hold production's commit, and `git grep -F` over `infra apps packages` at that commit (a scope the run never picks) must find the word nowhere (exit 1 only; a failed or killed search never reads as an absence). `prepare` also asks OSV itself (`osv.mjs`, ruling 1025) for the components OSV matches exactly (Traefik as Go `github.com/traefik/traefik/v3`, Docker as `github.com/moby/moby`): each advisory is a row whatever the run does, one per advisory (a `GO-…` record repeating a GHSA is dropped), and a run finding replaces one only with `yes`, `unsure` or an accepted `ruledOutBy`.

---

## 18. Repository Structure (Monorepo)

```
myclash/
├── apps/
│   ├── api/                    # NestJS
│   │   ├── src/
│   │   │   ├── common/               # cross-cutting: auth guards, event-authz,
│   │   │   │                         #   event-readonly, testing doubles
│   │   │   ├── modules/              # 54 feature modules — `ls apps/api/src/modules`
│   │   │   ├── workers/
│   │   │   └── main.ts
│   │   └── test/
│   ├── web-public/             # Next.js (PWA, mobile-first — spectator/competitor)
│   ├── web-staff/              # Next.js (PWA, offline-first — scoring pad, check-in desk,
│   │                           #   gear check, photo moderation)
│   ├── web-admin/              # Next.js (organiser + super-admin)
│   └── web-marketing/          # Astro — marketing site (myclash.fr apex)
├── packages/                   # all eleven, no others
│   ├── ui/                     # Shared components + Tournament Manual aesthetic.
│   │                           #   theme.css lives here — it IS the token source of truth
│   ├── db/                     # SQL migrations + the runner that applies them. No ORM
│   ├── rules/                  # @myclash/rules — the dependency-free scoring core; its
│   │                           #   `/pad` door is what the pad runs offline (§7.3)
│   ├── rulesets/               # @myclash/rulesets — TF_v1 + custom-ruleset runtime
│   ├── schedule-core/          # @myclash/schedule-core — pure schedule/grid geometry
│   ├── feature-flags/          # @myclash/feature-flags — curated toggle registry + the time-simulation math
│   ├── types/                  # Shared TS types (Match, Exchange, etc.)
│   ├── api-client/             # Generated OpenAPI client
│   ├── i18n/                   # Shared translation strings (EN + FR)
│   ├── next-i18n/              # @myclash/next-i18n — the Next binding for the above
│   └── time/                   # @myclash/time — shared time/date helpers
├── infra/
│   ├── docker-compose.prod.yml     # prod compose (used by infra/scripts/*)
│   ├── docker-compose.dev.yml      # local dev stack (Traefik + Supabase + apps)
│   ├── docker-compose.staging-certs.yml
│   ├── traefik/                    # static config + dashboard auth
│   ├── db/init/                    # Postgres init scripts (Supabase roles, realtime, postgrest)
│   ├── ops-runner/                 # bearer-authed sidecar (docker.sock + backups + lifecycle); see §17.4
│   └── scripts/                    # bash scripts that run ON THE VPS
│       ├── lib/log.sh              # shared color/log helpers (sourced by all)
│       ├── lib/*.sh                # one owner each: database-url, db-running, pull-reexec,
│       │                           #   system-versions, traefik-env, worker-drain,
│       │                           #   ops-agent-seed, ops-jobs-wait
│       ├── deploy.sh               # full deploy: validate → backup → migrate → up
│       ├── redeploy.sh             # rebuild + recreate the named app service(s) in place
│       ├── rollback.sh             # restore previous version + previous DB backup
│       ├── start.sh                # bring stack up (no rebuild)
│       ├── stop.sh                 # halt stack
│       ├── refresh.sh              # restart specific service(s) with health-wait
│       ├── status.sh               # comprehensive health / log dump
│       ├── destroy.sh              # nuke containers + clean runtime data
│       ├── backup.sh               # nightly cron: pg_dump + storage + off-site sync
│       ├── restore.sh              # restore from a chosen backup file
│       ├── test-restore-roundtrip.sh  # integration test of the dump → drop → restore core
│       └── vps-bootstrap.sh        # idempotent VPS provisioning
├── scripts/                        # cross-platform scripts (Node) for the dev machine
│   ├── deploy.ts                   # `pnpm deploy:prod` — SSH wrapper for infra/scripts/deploy.sh
│   ├── rollback.ts                 # `pnpm rollback:prod` — its sibling for rollback.sh
│   ├── gen-api-client.ts           # regenerate the @myclash/api-client from OpenAPI
│   ├── gen-ffamhe-penalty-seed.ts  # generate the FFAMHE penalty seed data
│   ├── seed-min.ts                 # seed a minimal dev dataset
│   ├── check-*.sh                  # three CI-only checks on the prod compose file: the API
│   │                               #   boots, Realtime's socket works, each service's DB user
│   └── *.mjs                       # cross-cutting check/lint scripts and the database probes
├── docs/
│   ├── ARCHITECTURE.md             # this file
│   ├── ENGINEERING_LESSONS.md      # reusable rules distilled from past mistakes
│   ├── HIERARCHY.md                # canonical domain vocabulary
│   ├── GOLDEN_PATHS.md             # end-to-end happy-path walkthroughs
│   ├── DISASTER_RECOVERY.md        # backup/restore recovery runbook
│   ├── SECURITY_POSTURE.md         # security posture notes
│   └── *_REVIEW.md                 # periodic review reports
├── .github/workflows/
├── .env.deploy.example             # template for the dev-machine deploy SSH config
├── CLAUDE.md                       # agent contract (root, intentional)
├── AGENTS.md                       # pointer at CLAUDE.md for non-Claude agents
├── DESIGN.md                       # canonical UI design language (root, intentional)
├── myclash.md                      # functional/product reference (root, intentional)
├── README.md                       # GitHub-facing docs (root, intentional)
├── LICENSE                         # AGPL-3.0
├── package.json                    # pnpm workspace root
├── pnpm-workspace.yaml
└── turbo.json
```

**Why these files at the root?** GitHub looks for `README.md` and `LICENSE` at root by convention; `CLAUDE.md` (with `AGENTS.md` pointing at it) must be at root so AI coders find it without configuration; `DESIGN.md` is the UI contract that `pnpm quality:design-drift` diffs against the tokens; `myclash.md` is a product-level companion to the README. Everything else is grouped by purpose: `docs/` for project docs, `infra/scripts/` for VPS bash, `scripts/` for cross-platform Node.

---

## 19. Development Roadmap

**The phased roadmap is complete.** P0 through P15 — bootstrap, domain core, TF_v1, pools and
brackets, online and offline scoring, the public and admin apps, workshops, referees, statistics,
HEMA Ratings, push notifications, super admin, i18n — all shipped. What remains is slice work paced
by the operator against a live test event, not a phase plan.

Work is no longer picked from a list. `CLAUDE.md` is the agent contract; the git history is the
build record.

---

## 20. Conventions & Standards

- **TypeScript strict mode** everywhere. No `any` without an `// AI:` justification comment.
- **Zod** for all runtime validation; types derived from schemas.
- **Conventional Commits**, enforced by commitlint through the `commit-msg` hook.
- **Work lands directly on `main`.** One slice, one commit, scoped to a single concern. There is
  no branch-per-task and no PR ritual; several agent sessions commit here concurrently, so check
  `git log --oneline -1` before staging and stage explicit paths.
- **Code style**: Prettier + ESLint (`@typescript-eslint`), enforced in CI.
- **API errors**: RFC 9457 Problem Details JSON format (`apps/api/src/common/api-exception.filter.ts`).
- **Logging**: structured JSON logs (Pino), correlation IDs end-to-end.
- **Observability**: Sentry, for errors and traces, in the API and the three Next.js apps (`docs/OBSERVABILITY_REVIEW.md`). There is no OpenTelemetry exporter and no Jaeger.
- **No client-side `eval`** for ruleset formulas. Ever.
- **Time** always stored as `timestamptz` UTC; rendered in user's locale.
- **Money** (future): `numeric(10,2)` only.

### 20.1 The gate harness

CI's Lint job runs `pnpm turbo run lint` plus twenty-nine further steps, each its own verdict.
`.claude/skills/myclash-gates/SKILL.md` holds the ordered chain; `.github/workflows/ci.yml` is the
source of truth when they disagree.

Twenty-two of the twenty-seven `scripts/check-*.mjs` gates run through **`defineGate`**
(`scripts/lib/gate.mjs`), which owns reporting, exit codes and anti-vacuity. Two invariants there
are not obvious and are easy to break:

- **A gate that examined nothing must say so.** `defineGate` refuses a bare `scanned: 0`; a run
  with nothing to look at has to declare it by name through `nothingToCount(reason)`. This exists
  because a gate that silently scans zero files reports success.
- **A gate module must be inert on import.** `scripts/build-app-bundles.mjs` imports
  `parseRequiredEnv` out of `check-client-env-contract.mjs` on the production bundle path, so a
  gate that runs at import time would fire during a build.

A `scanned` count over _files_ is still blind to a collapsed _rule_ — a gate can read a thousand
files, match nothing, and exit 0. Count comparisons, not inputs.

Adding a gate needs four registrations: the `package.json` script (the gate **alone**, never
`&&`-chained), the `ci.yml` step with `if: '!cancelled()'`, an entry in `CI_GATES`
(`apps/api/src/modules/admin/ci-health/gates.ts`) so the health card can notice it stopped running,
and `CONTRIBUTING.md`.

### 20.2 API service tests: the shared Supabase double

Every API service test drives the same double, in `apps/api/src/common/testing/`:

| Module                        | Owns                                                        |
| ----------------------------- | ----------------------------------------------------------- |
| `supabase-chain.ts`           | the entry point                                             |
| `supabase-chain-internals.ts` | the lazy chain and the write log                            |
| `supabase-chain-seeded.ts`    | row narrowing, ordering and counting over seeded tables     |
| `supabase-chain-or.ts`        | `.or()` predicate parsing                                   |
| `migration-schema.ts`         | replays `packages/db/migrations/` so tests see real columns |
| `supabase-query-scan.ts`      | finds every PostgREST chain the API source writes           |
| `supabase-select-parse.ts`    | reads one select string: its columns and its embeds         |

The last three feed `common/db-schema-conformance.test.ts`, which holds the tables, columns and
embeds the API names in a literal PostgREST call against the migrations: PostgREST refuses a whole
read or write over one unknown column, and a mock never does. Of a row written as a literal, the
literal keys are read, beside a computed key or a spread too. Not read: a select held in a named
constant or built with `${}`, a row built in a variable or by a helper, `.from(variable)`, a filter a
helper puts on, and the argument names of `.rpc()`. A test of such a write asserts its exact row.

Reach for these before hand-rolling a mock. Two traps they exist to close: a mock ignores the
projection, so a test over a read is only real if it asserts the SELECT string (`selectsFor` does
this, and works on seeded tables); and an ordered `mockReturnValueOnce` chain desynchronises the
moment a service adds a query, turning a passing test into one that asserts the wrong call.

## 21. AI Coder Instructions

The agent contract lives at the repo root in **`CLAUDE.md`** — hard rules, which documents are
authoritative, the workflow, and how to verify a change. It is the single copy; this section used
to duplicate it and drifted.

Two pointers worth repeating here, because this document is where an agent usually starts:

- **This document is authoritative for technical design.** If it conflicts with a user
  instruction, ask before deviating. If it is silent on a decision, ask — do not guess and write
  500 lines that need unwinding.
- **For UI, `DESIGN.md` at the repo root is canonical**, with per-surface deltas in `docs/design/`
  and token values in `packages/ui/src/theme.css` (gated by `pnpm quality:design-drift`).

---

## 22. Open Questions / Future Work

These are intentionally **not** in scope for v1.0 but are tracked here:

- **Multi-scorekeeper conflict resolution** — two scorekeepers on one match. Today the last write wins; there is no merge UI and no per-field provenance.
- **Live video integration** (stream URL per Lice; embed in public Lice view).
- **Mobile native apps** (React Native, sharing the API layer).
- **Federation with other event platforms** (e.g. import from hemaScorecard exports).
- **Crowd judging / spectator scoring** (entertainment feature, not authoritative).
- **AI-assisted refereeing** (target detection from video). Out of scope; flagged for research.
- **HEMA Ratings push API** (when/if available).
- **Match-fixing detection / anomaly stats** (algorithmic flags for review).

---

## 23. Referee Financial Compensation (T-1209)

### 23.1 Overview

Organisations can compensate referees using a token-based system. Referees earn points per completed match based on their role and the competition phase. Tokens are converted to a monetary amount via configurable tiered brackets.

### 23.2 Database (migration `0027_referee_compensation.sql`)

| Table                                 | Purpose                                                                                  |
| ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `referee_compensation_plans`          | Named plans; `built_in=true` for the FFAMHE default, `organization_id=null` for built-in |
| `referee_compensation_role_rates`     | Token rate per (`plan_id`, `referee_role`, `compensation_phase`)                         |
| `referee_compensation_tiers`          | Token → money conversion brackets per plan                                               |
| `referee_compensation_event_settings` | Which plan + optional cap is active for an event                                         |
| `referee_compensation_payments`       | Payment tracking per (`event_id`, `user_id`); partial index on `WHERE paid = false`      |

All tables have RLS enabled. FK columns have explicit indexes. Money columns use `NUMERIC(10,2)`.

**Roles:** `arbitre_declarant`, `arbitre_assesseur`, `arbitre_table`  
**Compensation phases:** `pool`, `bracket`, `finals`  
**Finals detection:** application-side via `match_number_label` regex: `/FINAL|^F$|GOLD|BRONZE|3RD/i`

### 23.3 API (`CompensationModule`)

```text
GET    /api/v1/compensation-plans                                   list (built-in + org + public)
POST   /api/v1/organizations/:orgId/compensation-plans              create org plan
PATCH  /api/v1/compensation-plans/:planId                           update name/description/visibility
DELETE /api/v1/compensation-plans/:planId                           delete own plan
PUT    /api/v1/compensation-plans/:planId/role-rates                replace all role rates
PUT    /api/v1/compensation-plans/:planId/tiers                     replace all tiers

GET    /api/v1/events/:eventId/compensation/settings                get plan + cap
PUT    /api/v1/events/:eventId/compensation/settings                set plan + cap
GET    /api/v1/events/:eventId/compensation/report                  compute live report
PATCH  /api/v1/events/:eventId/compensation/payments/:personId      toggle paid status
```

The report is always computed fresh from live `referee_assignments` data. Pool assignments expand to all completed matches in the pool; lice assignments split matches by label into `bracket` vs `finals`; match-level assignments count as 1.

### 23.4 Frontend

- **Event page** (`/org/[slug]/events/[eventId]/compensation`) — plan selector, compensation table with expandable per-referee breakdowns, grand total, paid checkboxes.
- **Org settings** (`/org/[slug]/settings/compensation`) — list built-in plans (read-only), create/edit/delete org plans, rates grid (3 roles × 3 phases), tiers table.

---

## 24. Event Schedule Planner (T-1210)

A two-layer scheduling tool for tournament organisers.

### 24.1 Overview

**Layer 1 — Programme** (`event_programme_blocks`): organisers build a high-level day plan as ordered blocks (Registration, Pool Session, Break, Workshop…). An auto-suggest algorithm builds the plan from event parameters. Blocks can be dragged to reorder.

**Layer 2 — Grid** (existing T-706): after pressing "Generate schedule", matches get `scheduledAt` + `liceId` assigned within each block's time window. The organiser fine-tunes on the 5-minute drag-drop grid.

The grid is the workspace, and the programme planner is a panel inside its right sidebar, under
the Unscheduled list — not a second tab. The Schedule tab used to split into a **Programme** and a
**Grid** sub-tab; `schedule/page.tsx` now renders one `ScheduleGrid` and passes the planner in as its
`configurePanel`.

### 24.2 Database

`event_programme_blocks` — stores blocks per event per day, read by `day_index` + `start_time`, then `sort_order`: Generate walks a day by the clock. Generate moves a bar and rewrites its end from its bouts, but never its piste count, and never shortens a Swiss bar, whose next rounds have no bouts yet. Columns: `block_type` (`admin|competition|workshop|break`), `label`, `competition_id`, `competition_phase`, `workshop_id`, `lice_count`, `start_time`, `end_time`, `generated_at`. A bar carries no bout length, gap or rest: they live on the planner sheet below (migration 0196).
`competition_round` (migration 0314, ADR-023): the pool round a Pools bar places, 1 for every other bar. Each pool round has its own bar, so round 2 runs in the afternoon after round 1's morning; every reader that finds a bar by its Tournament reads the round too (the programme, the schedule board and its save, the end of a Pool's block that hard rule 8 reads, and a Fighter's own schedule).

`event_programme_configs` — the planner sheet, one row per Event (migration 0195, ADR-018). Columns: `event_id` (primary key), `config_json`, `updated_at`. `config_json` holds the day's bounds, the midday break, the four bout lengths (pool, swiss, elimination, finals), the gap, the rest, the admin block durations, and `tournaments`: an array of rows, each naming a Tournament and any of the four lengths it sets for itself. `programmeConfigSchema` in `apps/api/src/modules/programme/dto/programme.dto.ts` validates it and owns the defaults, so a missing row reads as the defaults. The archive remaps the Tournament id inside each row. RLS mirrors `event_programme_blocks`.

`workshops.duration_minutes` — optional column added to hold workshop duration for planning purposes.

`workshop_sessions.starts_at`/`ends_at` — made nullable; filled by the programme generator.

### 24.3 API

Sixteen routes, all on `programme.controller.ts`. The two public reads, `GET /programme` and
`GET /programme/config`, are `@Public()` and apply the Event's visibility gate in the service. A
draft Tournament's bars and its sheet row are left out for anyone but the Event's club and its
active staff sessions (ruling 129), as if the Tournament did not exist.

The planner never starts from those two (ruling 166b). It saves the programme and the sheet whole,
and a public read takes a lapsed login for a stranger, so a save would delete the draft's bars.
It reads `GET /programme/planner/blocks` and `/planner/sheet` (the sheet with the Event's
Tournaments) instead: any member of the Event's club, and an expired login is a 401, on which the
client renews it and asks again.

```text
GET    /api/v1/events/:eventId/programme                          list saved blocks (public)
PUT    /api/v1/events/:eventId/programme                          bulk save (replace all)
GET    /api/v1/events/:eventId/programme/planner/blocks           every block, for the planner (club members)
GET    /api/v1/events/:eventId/programme/planner/sheet            the sheet and the Tournaments, for the planner
GET    /api/v1/events/:eventId/programme/config                   read the planner sheet (public; defaults if none saved)
PUT    /api/v1/events/:eventId/programme/config                   store the planner sheet
POST   /api/v1/events/:eventId/programme/suggest                  auto-suggest (no DB write)
POST   /api/v1/events/:eventId/programme/generate                 run the scheduler over saved blocks
POST   /api/v1/events/:eventId/programme/blocks                   append one admin/break block
PATCH  /api/v1/events/:eventId/programme/blocks/:blockId          rename one block
PATCH  /api/v1/events/:eventId/programme/blocks/:blockId/move     move a block; cascade the day's matches
PATCH  /api/v1/events/:eventId/programme/blocks/:blockId/resize   change a block's end time only
DELETE /api/v1/events/:eventId/programme/blocks/:blockId          delete a block; its matches keep their places
POST   /api/v1/events/:eventId/programme/delay                    push the rest of a day back by N minutes
POST   /api/v1/events/:eventId/programme/schedule-group           re-fan a pool or bracket sub-tree
DELETE /api/v1/events/:eventId/programme/full                     reset blocks and the placement of every match not started
```

**The run window's save** (ADR-018) lives in the schedule module, not here:
`POST /api/v1/events/:eventId/schedule/run`, on `schedule-run.controller.ts` — its own class, because
the grid read beside it is class-level `@Public()`. The body names the run's Matches (1–200), a start
and, only when the organiser changed it, `plannedDurationOverrideMinutes` (a number sets it, `null`
clears it). The server lays the run from the rows it reads: with no length, every placed bout moves by
one amount and keeps its spacing (a run that has begun: see ruling 1851 below); with one, each Lice's queue is re-laid from the start at the typed
length, or at each bout's sheet length for `null`, plus the sheet's gap (`schedule/lay-run.ts`). The
whole layout goes to `MatchPlacementService.placeMatches` as one batch, so the piste check reads the
new length. This save is the one writer of `matches.planned_duration_override_minutes`
(migration 0196) apart from Generate, which clears it. `GET /api/v1/events/:eventId/schedule` sends the column as
`plannedDurationOverrideMinutes`, and the window opens on it when every bout of the run agrees (every bout that waits, in a run that has begun).

A bout on a piste already busy is refused by every door that places one: 409 `piste_busy`, with the
ids of the two bouts and of the piste as facts, and how many overlaps there are. No sentence says an
id: the schedule board says its own names (`piste-busy-refusal.ts`), `failureMessage` names none.

**A bout that has started keeps its piste and its time on every move by hand too** (ruling 1851).
`placeMatches` refuses a batch that would change one, whole: 409 `bout_started` with the `count`, which
`failureMessage` words on every screen. The write asks the status again, for a bout that starts in
between. The doors that lay bouts themselves leave the started ones out: the run window moves the bouts
that wait by as much as the run's start, or lays them at a typed length from the first of them on each
piste, around the started ones either way (`schedule/lay-begun-run.ts`); the re-fan does the same; "clear this Pool's day" and "Move now" to a venue skip them. On the board they
are fixed: a drop lands after them, a pushed bout goes past them, and "Clear day" counts the others. A
gesture on bouts that have all started sends nothing and says why. A bout fought with no piste or no
time has no place to keep: it can be given one, which it then keeps. Not covered: the piste picked in a
bout's own window (`PATCH /matches/:id`).

**The board's batch save** sits beside it: `POST /api/v1/events/:eventId/schedule/placements`, on
`schedule-placements.controller.ts`, also its own class and not `@Public()`. Every board gesture that
moves bouts sends ONE body — a card drop with the neighbours it pushes, a Pool or round dragged, the
run window's piste change, a resize, the "+N" catch-up, Clear run, Clear day, a card dropped on the
Unscheduled panel. The body is `placements`: 1–2000 rows of `{ matchId, liceId,
scheduledAt }`, each Match once, `null` to clear, no length. The service checks the editor bar, then
that every Match is this Event's, then hands the batch as sent to `placeMatches`, which judges the
pistes for the whole batch before it writes a row. "Each Match once" is the owner's rule:
`placeMatches` refuses a batch that names one Match twice (400, before any read), for every door;
the body's own check is input validation at the board's door. The board used to send one
`PATCH /api/v1/matches/:id/schedule` per bout, all at once, and the server judged each against bouts
that had not moved yet, so a Pool dragged later could be half refused and split in two. That route
stays: the referee board's single-bout drop still uses it. The batch's id reads — Event membership
and the batch's own rows — go out 200 ids at a time, and the alert refresh takes 200 bouts at a time
(`apps/api/src/common/postgrest-in-list.ts`). A signed-out caller gets 401, as on the single PATCH.

**A dragged Pool or round keeps its shape** (`plan-group-drop.ts` in web-admin). A run that is on the
board moves as it stands: as many Lices side by side, and between two bouts the time there was, so a
Pool's rest goes with it. Its left Lice goes to the drop, or as far right as the whole run fits. A run
dropped from "Unscheduled", or only partly on the board, is laid on the one Lice, with the gap and the
rest of the planner's sheet; so is one the run window sends to one Lice.

**Suggest algorithm:** places admin blocks (Registration+GearCheck, Referee Meeting) at Day 1 start, then competition pool blocks (in tournament `sort_order`), breaks between each, midday break at configured window, bracket blocks, then workshops. Returns `BlockWarning[]` for blocks whose time window is shorter than needed.

**Before the draw (S4, ruling 74).** A part of a format with bouts is sized from its bouts; a part without is sized from an estimate of the format (`programme/format-estimate.ts`): the head count is the cap when larger than those registered (else those registered) before anything is drawn, those registered after. A completed Tournament gets no estimate; a damaged format, or fewer than two to count, gets none and a `tournamentWarnings` note naming it. Every block read carries `estimated` (its part not drawn yet: a Pool round with no `drawn_at` past round 1, a Swiss phase or bracket not made; `programme/estimated-parts.ts`) and `competitionName`, through one mapper and one select (`programme/block-row.ts`). A draw answers `overBlock` when its bouts need more minutes than their part's blocks (ruling 76, `programme/over-block.ts`): nothing is refused or moved.

**Block names (ruling 85, migration 0323).** Suggest stores no name: `label` is null and an admin or break bar carries its `name_kind`. Each reader names a block in its own language (`@myclash/types/programme-names`); a typed name is shown as typed. The API's own messages name it in English the same way (`englishName`). A Pools block names its round when its Tournament's format has more than one ("Longsword — Pools, round 1" beside "…, round 2"): each block is read with its Tournament's `format_json` (`BLOCK_ROW_SELECT`) and carries its pool round count (`competitionRounds`, 1 with no Tournament or a damaged format). Only a block that names itself may have no typed name: a competition block, or a bar with a kind (`namesItself`). The API refuses the rest before the write, as the database does (`event_programme_blocks_named`).

**Generate:** for each competition block, fetches matches ordered `match_number_label ASC` (Berger sequence) and calls `scheduleMatches()` constrained to the block's time window. A bracket bar spreads its sub-trees over its Lices, as the whole bracket would, also when the final has a bar of its own; one that holds one round runs it on all its Lices at once. The final round (gold, bronze) stays on one Lice, one bout after the other (`bracket-branches.ts`). A round laid alone (`schedule-group`) starts after the bouts of that day that feed it. It does **not** touch `workshop_sessions`: Workshops have their own board.

**A bout that has started keeps its place (ADR-020).** Generate lays only the bouts still `scheduled`. A running, paused or finished bout keeps its time and its Lice, on any day and in any Tournament, and nothing is laid over it (`programme/held-bouts.ts`, handed to `scheduleMatches()` as `held`, `schedule/held-windows.ts`). It still counts in its Pool or its bracket: a Pool that has begun goes on after its last started bout, on that bout's piste, also when the bar does not hold that piste, with its rest where it was. The Pool whose piste it was moved onto takes the bar's piste with the fewest bouts to lay. A final starts after its started semi-finals, though they are in another bar. A bar whose bouts have all started is not moved. Once bouts of a bar have started, Generate keeps its piste count, so a second Generate lays the same grid, and a bout fought past the end of the bar does not stretch it. While its Pool has bouts left to lay, they follow that bout, so the bar stretches and the next ones move; the other Pools use the time before it. A Pool begun on a later day goes on there: its bar is not stretched, and the later bars are laid around it. The next part of a Tournament starts after the last bout of the parts before it. `programme_place_bouts` asks the status again as it writes (migration 0354), for a bout that starts in between. The per-block summary counts the started bouts (`startedMatches`). Reset clears the bouts that wait and the voided ones, and leaves the others.

**A delay is offered once.** The board measures each Lice (`lice-drift.ts`): how late the bout on it started, or the last one ended, and never more than what the plan still lacks for the bouts that wait. So once "+N" or "Running late" has moved them, by whichever organiser, the same delay is not offered again, and a Lice where nothing waits offers none.

**A stale programme save is refused (ruling 1859, migration 0356).** The planner saves its whole list, with the bars it read (`seen`). `save_programme` compares them with the stored ones and writes in one transaction, under the Event's row lock: when somebody else changed the programme since, it writes nothing and the API answers 409 `programme_changed`. The planner then keeps the edits on screen and offers "Reload the programme". A re-read after a change on the board keeps the edits not saved, field by field (`keep-edits.ts`).

**A change of the plan can be put back whole (rulings 1860 to 1863, migration 0357).** `schedule_changes` holds what one person changed: each bar and each bout, where it was and where it went. `apply_schedule_change` puts one change back, or does it again, in one transaction. When somebody changed one of its rows since, it writes nothing and names the row (`changed`); when a bout, a Lice, a Tournament or a Workshop is no longer there, it answers `gone`; a bout that has started stays, and is named (`kept`). The table is closed to the web roles, no archive carries it, and the daily sweep empties it after a day. Every write route of the schedule and of the programme runs inside one recorder (`schedule/changes/schedule-changes.service.ts`): it reads the bars and the places of the bouts before and after, and keeps the rows that differ, the last 20 changes of each person. The recorded routes of one Event run one after the other, so a change never holds a row of somebody else's. Requests that carry the same `gesture` make one change. The board reads `GET …/schedule/changes` after each of its writes: the change that each button acts on, by its kind and its ids, which `schedule-change-words.ts` puts in the reader's language. A press sends the id of the change (`POST …/schedule/changes/:changeId/undo` or `/redo`), never a position (`schedule-undo.service.ts`). The old pistes must be free, or the press is refused with the name of the bout in the way, and the change stays on the list; when that bout has started, the change leaves the list, because it can never be put back. A bout of the change itself is never in the way: one that has started stays, and the others go back, also onto its place (ruling 1862), where the board shows the overlap. Ctrl+Z during a write waits for it, and undoes that one (`useScheduleUndo.ts`); the planner tells the board of its writes for that. During its Save, Reset or Generate the press is dropped: the board is drawn again after them. The requests of one gesture carry one id: "Schedule selected" sends one a Pool. On a completed Event an Undo or a Redo of a Generate, a Reset or the delete of a bar is refused, as those are.

**The programme stays inside the Event's days (ruling 1855).** Suggest lays its bars in one pure function (`lay-programme.ts`): the sheet, the Tournaments' parts and the count of days in; the bars and what they cannot hold (`over`) out. A part with no room has no bar; one that ends too late has a bar cut short; the planner names both. Beside it, `fit-proposals.ts` answers the ways to make it fit (rulings 1856 to 1858): the same function run again with one number of the sheet changed, so what a proposal gives is what the planner would do. "Apply" saves that sheet and plans the day again. Generate lays nothing on a bar of a day the Event does not have (its dates were shortened since) and warns `day_not_in_event`. A warning of Suggest or Generate is a code and what names its bar (`BlockWarning`): the screen words it (`GenerateWarnings.tsx`), and the API writes no sentence.

**Deleting a bar removes the bar only (ruling 1853).** A bar owns no bout: every bout under it keeps its Lice and its time, fought or not (`deleteBlock`). Both views of the board ask the same question first, and undo brings the bar back with its id and its colour.

**A bout placed by hand is pinned (ADR-020, ruling 1852, migration 0355).** `matches.pinned` is true once a hand gave the bout its Lice and its time: a card, a Pool or a round dropped, a resize, the run window, the referee board's drop, an assistant's draft applied, a bout made with a place. Generate leaves it there and lays the others around it, as it does a started bout, with one difference: its Pool has not begun for it, so the others go before it or after it, and what waits for a pinned bracket bout does not hold back the rest of its piste. Not pinned: a bout that another one pushed, "Schedule selected", a Swiss round MyClash lays. Moving a whole day (a bar, "running late", "+N") moves a pinned bout and keeps its mark. The board shows a pin on the card and on its block; a click frees it where it is (`POST /api/v1/events/:eventId/schedule/free`, which writes the mark alone: no piste is checked, so two pinned bouts that overlap can be freed), and undo puts the mark back as it was. A trigger is the one owner of "no place, no pin" (`matches_unpin_when_unplaced`): Reset, a cleared day and a deleted Lice unpin with nothing to remember. The per-block summary counts them (`pinnedMatches`).

**Nobody fights twice at once.** `scheduleMatches()` holds a bout back while one of its sides is still in an earlier bout. It keys each side by its side key (`schedulerSides`, `apps/api/src/modules/schedule/match-scheduler.ts`): the Registration id, or the team id of a team side. A side not known yet (a bracket placeholder that waits for a winner) has a key of its own, so it holds back no other bout: a bracket or a Pool prepared before its names runs on all its pistes.

**A bout starts after the bouts that feed it.** The scheduler is handed `fedBy`, the bouts of the run whose winner or loser takes a side (`feedersOf`, `apps/api/src/modules/schedule/bracket-feeders.ts`), and starts a bout after the last of them ends, on whatever piste. It places a bracket round by round for that reason. "Generate programme" and the re-fan both hand it, with the double-elimination round split.

### 24.4 Frontend

- **Schedule tab** — the grid, with the programme planner as a collapsible panel in its right sidebar, plus a Detailed grid.
- **Programme planner** — collapsible config bar, day tabs, drag-drop block list, overflow warnings with "Suggest fit" / "Override" actions, "Generate schedule" with a confirmation modal.
- **Workshop creation** — optional `Duration (min)` field used by the programme planner for block sizing.

**This is the largest single subsystem in the repo**: 82 files under
`apps/web-admin/app/org/[slug]/events/[eventId]/schedule/`, 29 of them colocated tests.
The shape is deliberate and worth knowing before touching it — **pure geometry is separated from
React**, so it can be tested without a DOM:

- **Pure modules** (`block-geometry`, `bar-collisions`, `block-run-plans`, `plan-match-drop`,
  `place-with-shift`, `detect-overlaps`, `lice-span`, `lice-drift`, `lice-utilization`,
  `day-delay`, `panel-width`, `compute-header-runs`, `conflict-detection`, `person-clashes`,
  `pool-bar-windows`, `break-edit-steps`, `drag-payload`, `run-window`) — no imports from React, each
  with its own test file.
- **Hooks** (`useScheduleData`, `useScheduleWrites`, `useScheduleUndo`, `useSchedulePrefs`,
  `useProgrammeBars`, `useRefereeCrewConflicts`, `usePersonSides`, `useBoardConflicts`) — data,
  mutations and undo.
- **Views** (`DetailedGridView` and its `Detailed*` parts, `MatchChip`, `UnscheduledPanel`,
  `PersonConflictBanner`, `RefereeConflictBanner`, `RunningLateDialog`, `LicePlacementEditor`).
- **Shared geometry** lives one level out, in `packages/schedule-core/` — the grid and
  workshop-board maths both apps use.

Two traps: `realtime-refetch-gate.ts` exists because a naive realtime subscription refetches over
the user's in-flight drag, and `write-tracker.ts` because an optimistic move must be reconcilable
against the server's answer. Neither is optional decoration.

**Nobody in two places at once (rulings 1105, 1131, 1144).** The board's red banner is derived from
the cards on screen, never stored (`useBoardConflicts`), so a drag moves it at once; it warns and
never blocks, and the automatic scheduler does not read it. Both checks span a block as the person
page does (`busy-blocks.ts` in `@myclash/schedule-core`): a Pool or Swiss phase from its first placed
bout to the end of its last, whoever fights them, a Pool no earlier than the end of a Pool-phase
programme bar it overlaps (`poolBars`, placed on the Event's clock by `barInstant`), a bracket, once
the side is out, until the end of its last bout there (the bout's `outcome`, from the stored winner,
sent by `GET /events/:id/schedule` with each bout's `phaseId` and `tournamentId`). One line per
pair of places: two of her sides in one block say it once.

- **The entry check** (`sideClashes` in `person-clashes.ts`): one entry — a Registration or a team —
  in two places at once, one line per entry under its name (the Fighter's, or the team's; a team of
  four is one line). Two of its bouts at once are the side-key check's line (`conflict-detection.ts`);
  two of its blocks at once — its Pool, stretched to its bar, over its own bracket — are a block line,
  like her own page (ruling 1144), and a bout pair that such a block line already says is left out.
  A block never meets its own bouts (`covers`). It needs only the bouts, so it runs while the person
  list is out or refused.
- **The person check** (`personClashes`): one Person of the Event (`persons.id`, from `sides`) on two
  of her sides at once — two Registrations, a Registration and a team, two teams; a Reserve is on her
  team's side. A pair she holds through one side is the entry check's.

In both, a block pair wins over its bouts. A line names a block "Pool 1 · Longsword Open",
"Elimination · Longsword Open", "Swiss · Longsword Open", prints the time the overlap starts on the
Event's clock, and tints the entry's or her own bouts in both (`Conflict.matchIds`). While no person
list has ever loaded after a refusal, the banner says the person check could not load.

A known difference, older than this slice: "placed" has two meanings. The board's checks count a
bout placed when it has a time and a piste (`placedWindow` in `person-clashes.ts`, the board's own
test of a card on the grid). Rule 8 (`boutWindowMs`, `referees/board-unit-ends.ts`) and the person
page (`duty-windows.ts`, `fight-spans.ts`) count it placed when it has a time. So a bout with a time
and no piste is in its block's span for rule 8 and on the person page, and not on the board.

The live referee half (`referee-conflict-rows.ts`) spans a Fighter's Pool the same way (a voided
bout left out, the Pool bars, and a Fighter whose every bout there is voided keeps the Pool with no
window), as the server's rule 8 does (ruling 1139); a Pool crew keeps the hull of every placed bout.

The board's reads are paged (ruling 1138;
`apps/api/src/modules/schedule/schedule-grid-reads.ts`). Its bouts are read page after page by id,
200 Phases at a time, then put back in the board's order in code: by instant (placed before
unplaced), then label with a missing label last, then id. Its Pools, bracket slots, Swiss rounds
and Fighter names are read in pieces of 200 ids. The referee inputs page their duties and
Registrations the same way. A refused page fails the read through `databaseFailed` (§14.2).

---

## 25. Live Schedule View (T-1211)

Real-time display of the current programme block and active fights, visible to all event participants without login.

### 25.1 Overview

Two surfaces:

- **web-admin banner** — collapsible "Now Playing" strip above the Schedule tab showing current block and per-lice match state. Refreshes every 15 seconds via polling.
- **web-public `/e/[eventSlug]/live`** — phone-friendly public page with overview (all lices) and drill-down (single lice). Updates via Supabase Realtime `postgres_changes` on the `matches` table + 30s clock timer for block transitions.

### 25.2 API

```text
GET /api/v1/events/:eventId/live-state   accepts UUID or human-readable slug; public; the next bout of a piste is its queue's (`piste-queue.ts`): the first that waits today, late or not, a skipped one apart
```

Response:

```ts
{
  currentBlock: ProgrammeBlock | null; // block whose start_time ≤ now ≤ end_time for today
  nextBlock: ProgrammeBlock | null; // next upcoming block today
  lices: Array<{
    lice: { id; name; sortOrder };
    runningMatch: LiveMatch | null; // status = 'running'
    nextMatch: LiveMatch | null; // earliest scheduled match after now
  }>;
  timezone: string; // IANA zone the blocks were picked by (events.timezone, or the default)
}
```

Block detection: compares block `start_time`/`end_time` against `now()` on the Event's wall clock (`events.timezone`, read through `eventZone`), on the `day_index` of the Event's calendar day counted from `event.start_date` (`boardClock`, ruling 411). No new database table.

### 25.3 Frontend

- **`schedule/live-now-banner.tsx`** — polls live-state every 15s; shows LIVE badge + block name + per-lice current/next match. Collapsible.
- **`apps/web-public/app/e/[eventSlug]/live/page.tsx`** — overview: card grid per lice; drill-down via `?lice=<id>` query param showing full match details and up-next list. Realtime via `postgres_changes` subscription per lice.
- Event home (`/e/[eventSlug]`) — "Live schedule →" link added.

---

---

## 26. AI Infrastructure (T-1212)

Shared AI layer required by all AI-powered features (NLQ, Recap Generator, etc.). Provides LLM provider abstraction, encrypted BYOK API key storage at org level, per-event spend caps, and a settings UI.

### 26.1 Database

**`organization_ai_settings`** — one row per org, stores provider name + AES-256-GCM ciphertext + IV. RLS: owner/admin read; writes via service_role only.

**`ai_usage_log`** — one row per LLM call with `event_id`, `organization_id`, `feature`, token counts, `cost_eur` and `status` (`pending`, `done`, `failed`; migration `0292`, no default). Indexed on `event_id` and `organization_id`. RLS on, no rule since `0274`: only the API reads and writes it. The API writes the row as `pending`, holding the call's estimated maximum cost, BEFORE the provider is called (rulings 1163, 1164: no row, no call), then sets `done` with the real cost, or `failed` at 0 (the provider refused it) or still at the estimate (a timeout or a lost connection, which the provider may have billed; ruling 1166). The one writer is `meteredCall` (`ai-providers/ai-meter.ts`), for the Fighter and platform usage tables too.

**`events.ai_spend_cap_eur`** — nullable `NUMERIC(10,4)` column added via migration `0029_ai_infrastructure.sql`. NULL = no cap.

### 26.2 `ai-providers` NestJS Module

**Location:** `apps/api/src/modules/ai-providers/`

**Public API:**

```ts
saveKey(orgId, provider, rawKey): Promise<void>        // AES-256-GCM encrypt + upsert
deleteKey(orgId): Promise<void>
getProviderConfig(orgId): Promise<{ provider, hasKey: true, updatedAt } | null>
prepare(orgId, request): Promise<PreparedCall>         // decrypt key, resolve model, estimate, key budget
run(prepared, { eventId, organizationId }, feature)    // pending usage row → adapter → done / failed
```

**Encryption:** AES-256-GCM via Node `crypto`. Secret derived from `AI_KEY_SECRET` env var (32-byte hex, 64 chars). Module init throws `Error('AI_KEY_SECRET env var is required')` if absent. IV is 12 random bytes generated per save; auth tag appended to ciphertext; both stored as base64.

**Provider adapters** (`adapters/`): `AnthropicAdapter`, `OpenAIAdapter`, `MistralAdapter` — each implements `ProviderAdapter.generate(apiKey, request)`. Tool-call response normalisation and per-model EUR cost calculation included.

**API endpoints:**

```text
GET    /api/v1/organizations/:orgId/ai-settings   → { provider, hasKey, updatedAt } | null
PUT    /api/v1/organizations/:orgId/ai-settings   → { provider, hasKey }  (saves encrypted key)
DELETE /api/v1/organizations/:orgId/ai-settings   → 204
```

### 26.3 `ai-usage` NestJS Module

**Location:** `apps/api/src/modules/ai-usage/`

**Public API:**

```ts
generateWithCap(orgId, eventId, feature, request): Promise<GenerationResult>
getUsageSummary(eventId): Promise<{ totalSpendEur, cap, remainingEur, callCount }>
```

`generateWithCap()` checks `events.ai_spend_cap_eur`; sums `ai_usage_log.cost_eur` for the event; throws `SpendCapExceededException` (HTTP 402) when `sum + estimate > cap` (ruling 1165: every budget refuses a call that would take its spend over it, and a call that lands exactly on it runs). The platform's monthly budget counts the organisations' keys AND the platform key (`AIUsageService.platformMonthlySpend`, which `GET admin/ai-settings` also answers as `spentMtdEur`; ruling 1167), and it stops the platform key's own calls too (`assertPlatformBudget`, ruling 1171). Every spending limit (the key's, the organisation's, the platform's, the Event's cap) refuses with a 402 of one code, `ai_budget_exceeded`, and the limit in `details.limit`, so each screen and the chat say which one in the reader's language (rulings 1172, 1173; `aiBudgetRefusalOf` finds it in the API). An organisation's own AI switch is a 503 with the code `ai_switched_off`, an answer that is not reported. No adapter retries by itself (each SDK's own retries are off, ruling 1170): each attempt is its own metered call, and one whose answer counts no tokens keeps its estimate. A `failed` row is not counted as a call, but its cost is summed, and the Platform log says which calls are not done. Otherwise it runs the call through `AIProvidersService.run()`, which writes the `pending` usage row before the provider is called. `AIProvidersService.prepare()` resolves the active key, the model and the call's estimate once, before any budget is checked.

**API endpoint:**

```text
GET /api/v1/events/:eventId/ai-usage   → { totalSpendEur, cap, remainingEur, callCount }
```

### 26.4 Organizer AI Tournament Setup Assistant (T-1213)

Organizer AI tools use the organization-scoped BYOK path (`organization_ai_settings`) and event spend caps (`ai_usage_log`). They must never use `platform_ai_settings`, which is reserved for super-admin tools.

**`organizer_ai_assistant_drafts`** - event-scoped review drafts with actor, optional tournament, draft type, prompt, structured proposed actions, validation state, status (`draft|ready|failed|applied|rejected`), and applied/rejected metadata.

**API endpoints:**

```text
POST  /api/v1/events/:eventId/ai-assistant/drafts
GET   /api/v1/events/:eventId/ai-assistant/drafts
GET   /api/v1/events/:eventId/ai-assistant/drafts/:draftId
PATCH /api/v1/events/:eventId/ai-assistant/drafts/:draftId
POST  /api/v1/events/:eventId/ai-assistant/drafts/:draftId/apply
```

No draft is applied on a completed Event, whatever it does (283, 283a).

V1 is constrained draft-and-review only. AI returns strict JSON actions for tournament config, pool planning, bracket generation, match-grid scheduling, and referee assignment. Organizers review a draft in words and apply or reject it, and apply routes through existing deterministic tournament, phase, schedule, and referee assignment logic.

**Where a draft comes from** (`source`: `form`, `chat` or `mcp`; migration `0287`). The page's form asks the organisation's AI for the actions (`createDraft`). The in-app chat and Claude, through the MCP server (§28.5d), hand over actions they already hold: `createDraftFromAction(eventId, actor, actions, { source, prompt?, auditExtra? })` saves one draft of one or several actions. They are all of one kind, because a draft type allows one kind. An empty list, two kinds, or a kind no draft type has refuses with a 400 before any write. A draft from Claude has the prompt "Claude proposed: (kind)", spends none of the Event's AI usage (`ai_usage_feature` keeps the column default), and its create audit row adds `via: 'mcp'`, `clientId` and `clientName`.

**Claude's own draft types** (slice S3, rulings 1049, 1050; migration `0331`). Beside the form's five types (`ORGANIZER_AI_DRAFT_TYPES`), Claude has its own list (`CLAUDE_DRAFT_TYPES`): `event_settings` (action `update_event`) and `event_status` (action `set_event_status`). The form never offers them and `ACTION_CONTRACT` is keyed by the form's types only, so the in-app model is never told of them; `createDraftFromAction` refuses them to any source but `mcp` (the chat's model could otherwise name them in its tool arguments). One map owns type ↔ kind (`ACTION_KIND_TO_DRAFT_TYPE`): the save and the draft check read it, so an edit of a draft's actions cannot put another kind into a draft. Every check of the two kinds lives in `organizer-ai-assistant/event-actions.ts`: the settings allow-list (name, dates, city, country, time zone, kind, photo mode; never status, archived, logo, AI cap or web address) through the Event edit's own schema (`updateEventSchema`, strict), the dates' order, and the status rule the Event page's switch uses (`statusToggle` in `@myclash/types`: draft → published, published → draft, nothing else). An action stores the value each setting had when it was drafted (`before`); a publish stores whether it announces the Event (`announcesOnPublish` of its kind, and no `first_published_at` yet). An Event draft holds one action (`ONE_EVENT_ACTION`, the draft check). Apply reads the Event before its claim and again just before the write. Before the claim, a changed setting, status or announcement refuses with 409 `event_changed` ("The Event changed since this draft was shown. Ask for a new one."), and the rule or the dates with a 400; the draft stays open. At the write, after the claim, any of these is one refusal, 409 `event_changed`: "The Event changed while this draft was being applied; nothing was changed. Ask for a new draft." The draft is closed `failed`, and its one action never ran. It then writes through `updateEvent` (only the draft's settings), `publishEvent` or `unpublishEvent`. The words (`readable`) are the stored values, before → after, so the history still reads after a later change; a kind change between rated and unrated says the league rankings are recomputed.

**Claude's piste and venue draft types** (slice S4, rulings 1049, 1050, 1057; migration `0332`). `CLAUDE_DRAFT_TYPES` gains four more, one per kind, so a draft of one kind never supersedes a draft of another: `lices_add` (action `create_lices`), `lice_rename` (`rename_lice`), `lice_delete` (`delete_lice`) and `venue_link` (`link_venue`). Each holds one action. Their checks, reads, Apply and words live in `organizer-ai-assistant/lice-actions.ts` (`delete_lice` in `lice-delete-action.ts`, `link_venue` in `venue-link-action.ts`), each kind an entry of the frame of Claude's row kinds (`row-actions.ts`, ruling 1059.3: `ROW_KINDS`, its `faults`, `misfit` and `apply`, which receive the owners, the Event's own service included). Before the claim, an action that no longer fits refuses with 409 `event_changed` when the Event is not as shown, else with the kind's own code (`lice_name_taken`, `lice_has_started_bouts`), which the page words; the draft stays open. After the claim any misfit is `event_changed` in Apply's words, and the draft closes `failed` with nothing written; an owner's 404 at the write is the same refusal, in one place (`applyRowAction`). §28.5g has the kinds.

**Claude's Tournament draft types** (slice S5, rulings 1058, 1059.2; migration `0333`). `CLAUDE_DRAFT_TYPES` gains `tournament_settings` (action `update_tournament`), `tournament_delete` (`delete_tournament`) and `tournament_status` (`set_tournament_status`), each action naming its Tournament (`tournamentId`, checked as an id). Each kind has its entry in the frame: S5a built `set_tournament_status` (`tournament-status-action.ts`), S5b `update_tournament` (`tournament-settings-action.ts`), S5c `delete_tournament` (`tournament-delete-action.ts`). A new draft of these types supersedes the older one of its own Tournament only (review M4). §28.5h has the kind.

**Claude's people draft types** (slice S6, rulings 1049, 1053, 1060, 1061; migration `0334`). `CLAUDE_DRAFT_TYPES` gains `people_add` (action `add_people`), `registrations_add` (`register`) and `registrations_remove` (`unregister`). S6a built `add_people` (`people-add-action.ts`, an entry of `ROW_KINDS`) and S6b `register` (`registrations-add-action.ts`) and `unregister` (`registrations-remove-action.ts`), in the same frame. Nobody edits the actions of these three types (400, "ask for a new draft"): an edit would give the addresses, stored by place, to other people. An edit of another type's draft that carries an `add_people` action is refused the same way: it would store the addresses in the actions. Their Apply answers a `report` (`DraftReport`: who was done, skipped, not saved, or found no place left, by name, with the club when another person of the Event has that name), which the page and `apply_draft` show; the page says "added", "registered" or "taken out" by the draft's type.

**Claude's pool round draft types** (slice S7, rulings 1049, 1050, 1062; migration `0335`).
`CLAUDE_DRAFT_TYPES` gains `pool_round_prepare` (action `prepare_pool_round`,
`pool-round-prepare-action.ts`) and `pool_round_draw` (`draw_pool_round`,
`pool-round-draw-action.ts`), each an entry of `ROW_KINDS` whose owner is `BoutWritesService`
(`RowOwners.boutWrites`). A new one supersedes the older one of its own Tournament only. The draw is a
people draft (`PEOPLE_TYPES`): it holds who goes on by name, so nobody edits its actions and the
organiser's data export leaves them out (ruling 1061, M7); it holds no address. §28.5j has the kinds.

**Claude's referee draft types** (slice S8, rulings 1049, 1050, 1063; migration `0340`).
`CLAUDE_DRAFT_TYPES` gains `referee_roster` (action `update_referees`, `referee-roster-action.ts`),
`pool_crew` (`set_pool_crew`, `pool-crew-action.ts`), `referee_auto_assign` (`auto_assign_referees`,
`auto-assign-action.ts`), `referee_lock` and `referee_unlock` (`lock_referee_plan`,
`unlock_referee_plan`, `referee-lock-action.ts`), each an entry of `ROW_KINDS`; their stored shapes and
words are in the `…-draft.ts` file beside each. Three owners join `RowOwners`: `qualifications`,
`refereeBoard` and `refereeLock`. A new draft of a Pool's referees supersedes the older one of its own
Tournament only; the four others are of the whole Event. All but the unlock hold names, so they are people
drafts (`PEOPLE_TYPES`): nobody edits their actions, and the organiser's data export leaves them out. Each
stored person has a `personId` beside the name. §28.5k has the kinds.

**Claude's team draft types** (slice S9, rulings 1049, 1050, 1076 to 1078, 1080; migration `0347`).
`CLAUDE_DRAFT_TYPES` gains `teams_save` (action `save_teams`, `teams-save-action.ts` and the
`teams-save-….ts` files beside it), `team_delete` (`delete_team`, `team-delete-action.ts`), `team_draw`
(`draw_teams`, `team-draw-action.ts`), `team_out` (`set_team_out`, `team-out-action.ts`) and
`team_ratings_refresh` (`refresh_team_ratings`, `team-ratings-action.ts`), each an entry of `ROW_KINDS`. What
they share is `team-kinds.ts`: the Tournament over (`teams_over`), the comparison with the action built again,
and a write refused after the claim (`teams_changed_meanwhile`). Five owners join `RowOwners`: `teams`,
`teamRosters`, `teamDraw`, `teamStatus` and `teamComposition`. A new draft of each supersedes the older one of
its own type and Tournament only. The first three hold people by name, so they are people drafts
(`PEOPLE_TYPES`): nobody edits their actions, and the organiser's data export leaves them out. Each person
stands as `personId` beside the name, so an erasure finds them (§12.1); a team of the same name keeps its own.
A draw and a refresh answer a `report` (`report.teams`, `report.ratings`), stored nowhere. §28.5l has the kinds.

**The addresses of a people draft are apart from its actions** (`draft-emails.ts`, ruling 1061.1). `people_emails` (jsonb, nullable) holds one entry per person of the action, in order, null for none; NULL when nobody has one. The save takes the addresses out of the action and stores `hasEmail` in their place; Apply puts them back in memory only. Every write that closes a draft sets `people_emails: null`: the claim, the reject, the supersede, and MyClash's own close (§12.1). The CHECK `organizer_ai_assistant_drafts_people_emails_open` makes it a rule of the database: addresses only on a `people_add` draft that is open (`draft`, `ready` or `failed`, with no `applied_at`), so a close that forgets them is refused. A draft its check refused is saved without them.

**A draft in words** (rulings 993, 995). Every draft the API answers (the list, `GET …/drafts/:draftId`, a create, an edit, and the chat conversation's proposals) carries `readable` beside the raw `proposedActions`. `readableDraftActions` (`organizer-ai-assistant/readable-draft.ts`) names each id: the Tournament's name, the Match's round code, the Lice's name, the start with the Event's zone, the Pool's number, the phase's type, the referee's and the role's names. It makes one read per kind of id for all the drafts of an answer, each scoped to the Event. An id the Event does not have (a Match deleted since, another Event's Tournament) reads as `{ missing: true }`, never as the id. A value that is not uuid-shaped (a model that passed `"matchId": "LSW-P2-M04"`) is never sent to the database, and reads as missing too: one such value in an `.in()` list fails the whole read (22P02), and the list would answer 500. The draft check (`validateActionShape`, through `checkIds`) refuses such a value in any id field, so the draft saves `failed` with a sentence that names the field, not the value; Apply checks again, so an older draft that holds one is refused before any read. The ids the check keeps are stored lower-cased, as the database answers them. A failed read throws; it never reads as missing. The type is `ReadableDraftAction` in `@myclash/types`, so the API, web-admin and Claude read one shape. Each draft also answers `applyStarted`: whether an Apply of it started.

**The teams that break a team rule** (slice 7a, Calls 25 and 44; §5.2, "Team rules"). An open draft that generates the Pools or the bracket of a team Tournament with team rules carries `teamsBreakingRules`: the names of the teams that break a rule or miss data. `[]` means every team meets the rules. `null` means MyClash could not check them: the stored list cannot be read, or a read failed. A Tournament with no rule carries no key: an absent key is never read as "every team meets". A closed draft is not judged and carries no key. The flag blocks nothing. The assistant page and the chat's proposal card show it as one line (`organizer-ai-assistant/broken-teams.ts`).

**A closed draft stays as it is** (`closedReason`, rulings 994, 997). A draft is closed once it is applied, once it is rejected, or once an Apply of it started (`applied_at` is set: the claim writes it, and nothing clears it). An edit, an Apply or a Reject of a closed draft answers 409 `draft_closed` (`people_draft_closed` for a people draft MyClash closed itself). A draft whose Apply started and then failed reads `failed`, but part of it may have run, even when no action completed: the first action can write part of its work before it fails (a schedule batch writes row by row). An edit back to `ready` and a second Apply could run that again (the Tournament created twice). So it can be neither edited, applied again, nor rejected (ruling 997), whatever the count of completed actions. The failure mark (`markApplyFailed`) writes `failed` and the error, keeps `applied_at` and `applied_by_user_id`, and matches the id, the Event and `status = 'applied'`, so it cannot overwrite a row another path changed since the claim. A draft that failed the shape check never ran: it has no `applied_at` and stays open. A people draft MyClash closed itself reads `rejected` with `error: 'people_draft_closed'` (`PEOPLE_DRAFT_CLOSED_CODE`, `@myclash/types`) and no `rejected_by_user_id`: the page words the code in EN and FR, a later yes or no hears "MyClash closed this draft. Ask for a new one." (in a page that still shows the draft open too), and the Platform log words it as `info` and names nobody. The edit's write is conditional too (an open status, `applied_at` null): an Apply or a Reject in another tab can land between the edit's read and its write, and the write then matches no row and refuses.

**A draft applies once** (`claimDraft`, ruling 996). Marie presses Apply in two tabs a second apart, and both reads find the draft `ready`. So Apply claims the draft before it runs any action, in one conditional update: `status: 'applied'`, `applied_at` and `applied_by_user_id`, on the row that still reads `status = 'ready'` AND still has the `updated_at` this Apply read. Only one Apply finds that row; the other answers 409 `draft_closed` and runs nothing. An edit between the read and the claim (4 Pools made 6) empties the claim the same way, so Apply never runs actions older than the row. The window, named: from the claim until the last action ends, the row reads `applied` while its actions run. A failed action turns it `failed` ("Partially applied n/m action(s) before failing: …"); a crash leaves it `applied`. It stays closed either way.

**A Pools or bracket draft is read with the form's own rules** (slice 9; `organizer-ai-assistant/pools-draft-request.ts`, `bracket-draft-request.ts`). The model writes the action, so it can hold what the form refuses: 0 Pools, Pools of 8.5, a qualify count of 0. The save checks the numbers of a `generate_pools` action (`generatePoolsSchema`) and the fields of a `generate_bracket` action (`generateBracketSchema`). Apply checks them again before the claim, so a draft saved before the check is refused and stays open: 400 `pools_draft_invalid` or `bracket_draft_invalid`, with the `field`, which the assistant page says in the reader's language. Unlike Claude's `draft_bracket` (§28.5d), the in-app assistant does not check a bracket draft against the entrants still in before Apply (named): Generate refuses it at Apply with its code (§11sexies.2), and the page says it. Apply's Generate Pools runs through `BoutWritesService` and follows the out entrants (§5.2); its `outFollowFailed` rides `appliedResults`, which the page does not show (named).

**A schedule draft is checked whole, then written whole** (`assertPlacementsFit`, `applySchedule`). Before the claim, Apply checks every Match is at this Event, then gives every placement to the placement owner with `checkOnly` (`placeMatches`, which writes nothing). Two bouts of one draft on one Lice at one time, or a bout on a Lice the board has filled since, refuse the Apply: nothing moves, and the draft stays `ready`. After the claim, Apply writes every placement in ONE `placeMatches` call, as the schedule board writes a batch. One call per action refused a shift the check had passed: Marie moves M01 14:00→14:30, M02 14:30→15:00 and M03 15:00→15:30 on one Lice, and M01 alone met M02, still at 14:30. The owner leaves the batch's own bouts out by their old place, so the shift and a swap pass. The one call is not atomic: the owner writes row by row (`allSettled`). After its check passes, a row fails only on a database error, and the owner's refusal then says "k/N placements applied". The board can still change between the check and the write; the write's own check then refuses before any bout moves. A collision, at the check or at the write, refuses with 409 `schedule_collision` and "A bout of this draft overlaps another on its piste." (`placeSchedule`): the owner's own 409 names a Match by its id, and the page would show it. Any other refusal of the owner stays as it is. Like a move on the board, a moved bout's referees are not judged again (ADR-016 rejected refusing schedule moves that break a referee rule).

**The page** (`/org/[slug]/events/[eventId]/ai-assistant`). `?draft=<id>` opens one draft through `GET …/drafts/:draftId`, so an address opens a draft older than the list's newest 50. An id of no draft at this Event (404) or a malformed one (400) shows "This draft is not at this Event.", never the API's sentence, which names the id. Choosing a draft in the history writes its id into the address. The draft shows in words only, with Apply and Reject (ruling 993): the JSON box and its Save are gone, so to change a draft the organiser rejects it and asks again. `DraftActionsView` (`apps/web-admin/src/components/ai/DraftActionsView.tsx`) words `readable` in EN and FR, each start on its Event's wall clock; the chat's proposal card shows the same view (ruling 995). After Apply or Reject the open draft reads again and shows its new state. A draft whose Apply started shows neither Apply nor Reject; one whose Apply stopped (`failed` and `applyStarted`) says so in words: "Apply stopped before it finished. Part of it may have run, so it cannot be applied again — check the Event, then make a new draft." It never says how far the Apply got, because the count of completed actions is not what ran (ruling 997). `draft_closed` has its own words on the page and on the card, and the card reads the conversation again after any refused Confirm or Dismiss. `schedule_collision` has its own words on Apply, on the page and on the card (`applyFailureMessage`, `apps/web-admin/src/lib/discard-refusal.ts`), and so has `event_changed` ("The Event changed since this draft was shown. Nothing was changed: ask for a new draft."), never the closed draft's "already applied". A setting of an Event draft with no value reads "—"; a value the API could not word (`{ unknown: true }`: not text, a raw id, a kind or photo mode MyClash does not know) reads "(unknown)" / "(inconnu)". Known gap (named, not fixed): when an Event draft finds the Event changed after its claim, Apply answers `event_changed` ("Nothing was changed"), but the draft is closed `failed` and its panel then shows the stopped Apply's "Part of it may have run", which is not true there. Telling the two apart needs a failure reason stored on the draft, and the panel's wording is ruling 997's: an operator decision.

### 26.5 Super-admin AI Data Quality (T-1305)

Organizer BYOK keys are event/org scoped and must never power platform-super-admin scans. T-1305 adds a separate shared super-admin BYOK path:

**`platform_ai_settings`** - singleton row (`setting_key = 'super_admin'`) with provider, AES-256-GCM ciphertext, IV, updater, and updated timestamp. RLS on, no policy since migration `0247`: nobody reads or writes it through PostgREST; the API reads and writes it through guarded super-admin routes.

**`platform_ai_usage_log`** - platform-level LLM usage rows with `feature = 'super_admin_data_quality'`, provider, model, token counts, cost, `status` and actor (`model` and `status` since `0292`; written by the same meter as `ai_usage_log`, before the call). This avoids weakening `ai_usage_log.event_id` and keeps event spend caps org-scoped.

**`ai_data_quality_scans`** - manual scan history with actor, status, candidate/finding counts, errors, and timestamps. A scan whose next paid call a spending limit refused saves the rankings it already paid for and ends as `budget_reached` ("Stopped: budget reached", migration `0293`, ruling 1174); a findings save that fails fails the scan.

**`ai_data_quality_findings`** - review queue rows with type, severity, confidence, status (`open|dismissed|resolved`), entity IDs, deterministic evidence JSON, AI summary, recommended action, stable fingerprint (its type, its entities and, for an identity gap, the gap: one person can hold two), and reviewer metadata.

**API endpoints:**

```text
GET    /api/v1/admin/ai-settings
PUT    /api/v1/admin/ai-settings
DELETE /api/v1/admin/ai-settings

POST  /api/v1/admin/data-quality/scans
GET   /api/v1/admin/data-quality/scans
GET   /api/v1/admin/data-quality/findings
PATCH /api/v1/admin/data-quality/findings/:id
```

All routes are guarded by `SuperAdminGuard`. Scan behavior is rules-first: deterministic matching creates candidate bundles for duplicate global Persons, referee identity/link gaps, and duplicate clubs/schools. Only minimized evidence is sent to the configured LLM, which must return strict JSON ranking/explanation. Invalid AI output leaves a deterministic finding with `AI summary unavailable.` V1 is review-only and never auto-merges or auto-edits records.

### 26.6 Natural-Language Tournament Query (T-1214)

Organizer tournament queries use organization BYOK (`organization_ai_settings`) and event spend caps (`ai_usage_log`). They never use `platform_ai_settings`.

**`tournament_query_settings`** - per-tournament access policy and per-user hourly rate limit. Default access is `organizers_only`. Two broader settings exist, and each admits everyone the narrower one admits:

- `organizers_only` - the organisation's admins.
- `organizers_head_judges` ("Organizers + the Event's referees", ruling 987) - also anyone on the Event's referee list, whatever their qualification.
- `anyone_with_tournament_access` - also anyone on the Event's roster.

There is no coaches setting: MyClash has no coach role (ruling 988, migration `0286` turns old rows into `organizers_head_judges`). One check owns the rule: `assertQueryAccess` in `tournament-query/tournament-query.access.ts`. The panel's three routes and Claude (§28.5b) both call it. The panel's three routes hide a draft Tournament from a non-insider, as Claude does (ruling 1133): `readableQueryContext` runs the public Tournament gate by id before any setting is read, and a hidden one answers the same 404 as an unknown id (`tournamentNotFound`). The settings routes (org admin) are unaffected. A refusal is a `ForbiddenException`. A failed read is a plain error, never a "no".

**`tournament_query_history`** - per-user query history for the selected tournament. Stores the question for that user's own history plus language, tool, summary, cost, and timestamp. The hourly limit counts these rows, so a question paid for is counted even when its one-sentence summary (a second paid call) is refused or fails, which leaves the answer without it, and when its data cannot be read, which is a failure. Two paid questions write no row: one whose row's own write fails (reported), and one whose first call gave no answer in time (its estimate stays in the budget). Technical logs must not store raw question/result content.

**Read-only views** - `vw_tournament_query_fighters`, `vw_tournament_query_pools`, `vw_tournament_query_matches`, `vw_tournament_query_exchange_summary`, and `vw_tournament_query_referees` provide the deterministic query surface. Tool implementations query these views; the LLM never sees SQL.

**API endpoints:**

```text
POST  /api/v1/tournaments/:tournamentId/query/estimate
POST  /api/v1/tournaments/:tournamentId/query
GET   /api/v1/tournaments/:tournamentId/query/history
GET   /api/v1/tournaments/:tournamentId/query/settings
PATCH /api/v1/tournaments/:tournamentId/query/settings
```

The LLM call receives a narrowed tool schema for the current tournament's weapons, pools, lices, and divisions. It must return exactly one tool call, a clarification, or a refusal. French aliases such as `piste`, `poule`, `tireur`, `combattant`, and `arbitre` normalize to canonical internal terms before tool selection. Both `tireur` and `combattant` are accepted on input even though the UI says `combattant`, because users type either.

The answer is in the screen's language (rulings 1138, 1140). The panel sends `locale` (`en` or `fr`, required: a body without it is a 400) with the question and with its estimate. The screen's language rules the whole answer, whatever the language of the question: titles, columns, cell words, notes, the refusal of a tool call, the clarification and the model's summary. The words are the server-only `queryAnswers` namespace of `@myclash/i18n`, which no browser loads. `queryWords(locale)` in `tournament-query/tournament-query.words.ts` makes the translator; `validateToolCall` and the tools service's `execute` take it. A bout's or a Registration's state reads its word and a standings column its stat's word, through the shared maps of `@myclash/types/word-keys` (ruling 1141); a custom ruleset's own stat keeps its label. Claude gets the English (`queryWords('en')`, §28.5b).

Times are on the Event's wall clock (ruling 1142). A bout's time and a projected finish go through
`formatTime` of `@myclash/time` on the Event's zone, in the screen's language
(`tournament-query.words.ts`). The context read selects `events.timezone`; an Event with no usable
zone reads on the zone every API reader falls back to (`eventZone`, `common/event-clock.ts`), and
the fallback is logged. Four refusals a reader meets carry a top-level `code` in their problem+json
body (ruling 1142; `tournament-query/tournament-query.refusals.ts`): `query_question_too_long`,
`query_rate_limit_reached` and `query_rate_limit_range` (400s) and `query_no_ai_provider` (a 404).
The codes are one list, `@myclash/types/tournament-query-refusals`, which the API and web-admin both
import. The screen says each in its language through the shared code lookup (`refusalKey`,
`apps/web-admin/src/lib/tournament-query-refusal.ts`); a code it does not know shows the API's own
sentence. The shared AI refusals of every AI feature (`ai-usage.service.ts`) carry no such code.

**In a team Tournament the team is the entrant** (ruling 1110; `tournament-query/tournament-query.teams.ts`).
The context read carries the Tournament's kind (`storedKind`: a row read without it throws), and the
model is told it (`entrant_kind`). The teams come from the one roster reader (`teamRostersOf`).
`find_fighters` lists each named member under her team (Team, Member, Place: Seat n or Reserve, and
Captain); a club or a country answers empty with a note, since a team has none. The status
`eliminated` lists only the teams out of the Tournament, `active` only the others; an out team stays
listed, its team cell marked "Lyon Blades (withdrawn)" (slice 8, Call 96; ruling 1343). When the
limit cuts the list, notes say how many rows and teams there are in all, or how many Fighters in an
individual Tournament, and which team the cut falls inside; the panel draws every answer's notes under
it. Slice 8
raised `MCP_SERVER_VERSION` to `1.6.0` (`mcp-server.ts`). `get_fighter_stats` counts a team's
bouts; a member's name gives no card and a note naming her team, because a team Match gives no
personal stats. `find_matches` finds a team's Matches, or a member's team's with a note.
`rank_fighters` ranks the teams (`teamRanking`); `compare_clubs` answers empty with a note; the
summary counts teams, an out team too (named); the standings, bracket and match tables head the
sides Team, and the team standings have no Club column. The counts (`tournament-query.stats.ts`) key every
side by `sideKey`, red, blue and winner, and a result is the stored winner and end reason, never the
scores. Tool names and arguments do not change.

V1 tools cover fighter search/stats, match search, pool standings, lice status, fighter rankings, judge stats, club comparison, bracket status, tournament summary, pool completion estimates, schedule status, and lagging pools with referees.

The tools take a Pool, a fighter or a referee by name, never by id (`pool`, `fighter`, `judge`). An exact full name wins, for a fighter and for a referee alike. When several fighters (or several referees, counted by person) match a name, the answer is a list of names to choose from. A refusal for an unknown weapon, Pool, lice or division lists the known values (at most 20). `get_pool_standings` reads the public Pool tables (`PoolStandingsService`, in the ruleset's order) through `pool-standings/pool-table-rows.ts`, the same rows Claude's `tournament_standings` uses. The tool table is `QUERY_TOOL_SPECS` in `tournament-query/tournament-query.tools.ts`.

### 26.7 Frontend

**Org AI settings** (`/org/[slug]/settings/ai`) — provider radio selector, password API key input, masked key-saved banner with date, Remove button, disabled-features amber banner when no key configured. Navigation tab added alongside "Compensation".

**Event hub AI budget card** (`/org/[slug]/events/[eventId]`) — collapsible, shown only when org has AI key configured. Spend cap number input saved via `PATCH /events/:eventId`. Read-only spend meter with progress bar (cap set) or plain spend total (no cap).

**Organizer AI assistant** (`/org/[slug]/events/[eventId]/ai-assistant`) - event setup assistant with persisted draft history, one draft opened by `?draft=` and shown in words, and Apply / Reject (§26.4). Existing tournament, pools, bracket, schedule, and referee pages link into it with prefilled draft type context.

**Natural-language tournament query** (`/org/[slug]/events/[eventId]`) - event hub query panel shown when org AI is configured. Organizer selects a tournament, asks English/French questions, sees rendered table/list/card/comparison/summary/empty results in the screen's language, can inspect tool metadata, rerun recent personal queries, and configure per-tournament access/rate settings.

**Super-admin AI settings** (`/admin/ai-settings`) - shared platform BYOK provider/key management for super-admin AI tools only.

**Super-admin data quality** (`/admin/data-quality`) - manual scan launcher, scan history, filters by type/severity/status, evidence viewer, and links to existing fighter merge / club review pages.

---

## 27. Event Photos

People at an Event send photos from their phones, and the photos show on the public Event page for
30 days. They tell the story of the day; they are not an archive. Design and rulings:
`docs/superpowers/archive/specs/2026-11-03-event-photos-design.md`. Code:
`apps/api/src/modules/photos`. Migrations `0249`-`0255`.

### 27.1 Data

- `events.photo_mode` is `off` (the default), `live` or `approve`. `events.photo_token_version`
  numbers the Event's QR link.
- `event_photos`: one row per photo, with its Event, an optional Tournament or Workshop, the
  sender's name and caption, its status (`waiting` or `approved`), the stored size and CRC, and the
  keys of its two objects (the original and the preview). The sender is a phone (`device_id`) or an
  account (`0254`).
- `event_photo_tombstones` (`0250`): the keys of deleted photos' objects. A row trigger fills it.
- `event_photo_reports` (`0252`, `0253`, `0255`): one row per photo and phone, with an optional
  comment.
- `event_staff_accounts` accepts a fourth job, `photos` (`0251`).

All three photo tables are deny-all: RLS on, no read rule. Only the API reads and writes them.

### 27.2 The bucket

Photos live in their own Scaleway S3 bucket with its own key pair (`PHOTO_BUCKET_*` in
`.env.example`). `photo-bucket.ts` is the one owner of those keys. It never reads a `BACKUP_SCW_*`
key, and the backup never reads a photo key: a leaked key on one side does not reach the other.

**No backup holds a photo.** `backup.sh` and `restore.sh` do not touch this bucket, on purpose: a
deleted photo must be really gone. The cost is that nothing brings a photo back, and a database
restore can leave rows and images out of step (`docs/DISASTER_RECOVERY.md`). The archive export
leaves `event_photos` out for the same reason (`ARCHIVE_EXCLUDED_TABLES`,
`apps/api/src/modules/exports/archive.tables.ts`).

### 27.3 Sending a photo

Two doors, one service (`photo-upload.service.ts`):

- **A phone with the QR link**, no account: `POST events/:eventId/photos`, public. The link carries
  a token that is never stored: `HMAC(PHOTO_TOKEN_SECRET, eventId:version)` (`photo-token.ts`).
  "New link" on the organiser's page adds one to the version and retires every printed code at
  once. The phone gets a signed cookie, `mc_photo_device`, kept 30 days (`photo-device.ts`). The
  cookie only counts a phone for the limits; a missing or bad cookie is a new phone, never a
  refusal. A signed-in person who scans the code still sends anonymously.
- **A signed-in person, for one of her own Events**: `POST me/events/:eventId/photos`. "Her own
  Events" is the "my events" list. The photo always carries her profile name, never her email
  (`photo-account.ts`); with no name the upload is refused.

Both follow the same rules, checked cheapest first, and the file is read only when all pass: the
mode is not Off; the upload window is open (`photo-window.ts`: from the start of the day before the
Event's first day to the end of the day after its last day, on the Event's clock); the limits are
not reached. "Now" for the window is the platform clock (`AdminFeatureFlagsService.platformNow`):
real time, or a super admin's time simulation while one runs, so a demo Event dated months ahead
takes photos. FightBook follows it too (§11septies, "The clock"); the rest of the API keeps
real time (operator, 2026-11-23). The limits are 20 photos an hour per phone or per account, 300 an hour per Event, and
15 GB stored per Event. Two uploads may read a count before either writes, so a cap can be passed
by at most four photos (`PHOTO_UPLOAD_SLOTS`); accepted.

The server keeps the picture and nothing else. `jpeg-strip.ts` walks the JPEG and keeps only the
segments that draw the image, by whitelist: EXIF, GPS, thumbnails, comments and everything after
the first end-of-image marker go. The picture bytes are copied as sent, with no re-compression.
Only what phone cameras write is accepted (one baseline or extended-sequential frame in one scan,
at most 64 megapixels), so decode memory is bounded. The phone page sends a JPEG of that shape as it
is; any other JPEG (a website's, often progressive, or a Google Photos cloud copy) it draws on a
canvas and sends as a new baseline JPEG, re-compressed (`camera-jpeg.ts`, ruling 1004). The API's
check is unchanged and stays the authority. `photo-preview.ts` makes a 1024-pixel preview
from the stripped bytes. The objects are written first and the row last.

In `live` mode the photo is public at once. In `approve` mode it waits for a moderator.

### 27.4 Moderation

Three kinds of moderator see the same queue (Waiting, Reported, All) and the same buttons
(Approve, Keep, Delete):

- **The Event's club admins**, in the admin site (`/org/[slug]/events/[eventId]/photos`). They
  alone set the mode, read or renew the QR link, and download the zip (ruling 492).
- **A staff login with the `photos` job**, in the staff app (`/photos`, routes `staff/photos`). It
  stops when the Event is archived (ruling 438); the organiser may still approve and delete then
  (ruling 443).
- **A platform super admin**, from `/admin/photos` (rulings 491-494). The gate asks the club first
  and reads the platform role only on a club refusal (`photo-organiser.ts`). Each of her writes
  goes to the audit log.

Anyone may report a public photo, once per phone and photo (`POST
events/:eventId/photos/:photoId/report`, public). A reported photo stays visible until a moderator
deletes it. Keep clears the reports the moderator's screen showed, and no others: a comment changed
after the screen was read survives (rulings 457, 460, 466).

### 27.5 Reading and downloading

- The public list (`GET events/:eventId/photos/public`) serves live photos, newest first, with an
  optional Tournament or Workshop filter, on the public live-read rate limit (§14.3).
- Previews and originals are read through signed links to the bucket (`photo-links.ts`); the
  bucket itself is never public.
- "Download all" (`GET events/:eventId/photos/download`) streams one zip of every stored original
  with a `photos.csv`. It is never built in memory or on disk. Each original is checked against the
  size and CRC stored at upload before it enters the zip (`photo-download.ts`, ruling 468).

### 27.6 Deletion

Every photo of an Event is deleted at 00:00 on the 31st day after the Event's last day, on the
Event's clock (`photoDeletionInstant`, the one owner of that date). While photos are not Off, the
hourly auto-archive waits until the upload window has closed (ruling 441).

The worker's photo clean-up job does the deleting (`photo-cleanup.ts`, `workers/photo-cleanup.worker.ts`):

- **expire**, every 5 minutes: delete the photo rows of every Event past its deletion instant. The
  row trigger queues their object keys as tombstones.
- **drain**, in the same run: delete each tombstoned object, then its tombstone. Object first, so a
  tombstone never goes while its object may exist.
- **sweep**, every hour: delete each object at least one hour old that no photo row names.

A photo deleted by a moderator or by its sender, an Event deleted, a club deleted and an account
erased all go through the same tombstones. The bucket's own 120-day expiry rule is the backstop.

Races, named in the code: two runs at once are safe, because deleting a missing object or tombstone
does nothing; an upload in flight is kept by the sweep's hour of grace; the sweep leaves alone any
key of an Event this database does not hold, so a second stack given the same bucket keys cannot
delete photos it knows nothing of.

---

## 28. MCP connector

A person adds MyClash to Claude as a custom connector and asks Claude about their own account.
Design and rulings 963–966 (calls A–F): `docs/superpowers/archive/specs/2026-11-24-mcp-server-design.md`.
This section describes what slices 1 to 4 and S1 to S9 built: sign-in, and a door with
sixty-two tools. Twenty-nine read (`whoami`, the nine of §28.5a, the twelve of §28.5b, the preview
of §28.5c, the three help tools of §28.5e, `event_people` of §28.5i, `event_referees` of §28.5k and `tournament_teams` of §28.5l),
and thirty-three write: the
apply of §28.5c, the four draft tools with `apply_draft` and `reject_draft` of §28.5d, the three
Event tools of §28.5f, the four piste and venue tools of §28.5g, the Tournament status, settings and
delete tools of §28.5h, `draft_people`, `draft_registrations` and `draft_unregistrations` of
§28.5i, `draft_pool_round_prepare` and `draft_pool_round_draw` of §28.5j, the five referee drafts of
§28.5k, and the six team drafts of §28.5l.

### 28.1 Addresses

| What                              | Address                                                                                                         | Owner                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| The connector (the "MCP URL")     | `https://api.${DOMAIN}/api/v1/mcp`                                                                              | `modules/mcp/mcp.controller.ts`                            |
| Resource metadata (RFC 9728)      | `https://api.${DOMAIN}/.well-known/oauth-protected-resource/api/v1/mcp`, and the same at the bare `.well-known` | `protected-resource.controller.ts`                         |
| Authorization server (the issuer) | `${SUPABASE_URL}/auth/v1`, that is `https://app.${DOMAIN}/auth/v1`: GoTrue itself                               | GoTrue                                                     |
| Its discovery document (RFC 8414) | `https://app.${DOMAIN}/.well-known/oauth-authorization-server/auth/v1`                                          | a Traefik rewrite (§28.7)                                  |
| The consent page                  | `https://app.${DOMAIN}/oauth/consent?authorization_id=…`                                                        | `apps/web-public/app/oauth/consent/`                       |
| The consent API                   | `GET` and `POST /api/v1/me/oauth-consent/:authorizationId`                                                      | `oauth-consent.controller.ts`                              |
| The connected apps (list, remove) | `GET /api/v1/me/connected-apps`, `DELETE /api/v1/me/connected-apps/:clientId`; the page is `/me/security`       | `connected-apps.controller.ts`, `ConnectedAppsSection.tsx` |

`mcp-urls.ts` builds the three addresses Claude needs from `DOMAIN` and `SUPABASE_URL`, and holds
the scopes (`email profile offline_access`; `openid` stays out, because GoTrue signs HS256 and an ID
token would fail). The two `.well-known` paths are served at the root of `api.${DOMAIN}`, outside
the `/api/v1` prefix (`common/global-prefix.ts`). The wire types of the consent page and the
connected-apps list are `packages/types/src/oauth-consent.ts` and `connected-apps.ts`.

### 28.2 The sign-in, end to end

1. Claude sends `POST /api/v1/mcp` with no token. The door answers 401 with a
   `WWW-Authenticate: Bearer resource_metadata="…", scope="…"` challenge.
2. Claude reads the protected-resource metadata. It names one authorization server, GoTrue.
3. Claude reads GoTrue's discovery document. GoTrue serves it only at its own root, but Claude asks
   at RFC 8414's path-insertion address (`/.well-known/oauth-authorization-server/auth/v1`), so a
   Traefik router rewrites that one path to the root (§28.7).
4. Claude registers itself (dynamic client registration; GoTrue has no Client ID Metadata
   Documents, so it must be on). Anyone can do this, with any redirect URI and any name. This is why
   §28.4 exists.
5. Claude sends the person's browser to GoTrue's `/authorize` (PKCE). GoTrue sends it on to
   `GOTRUE_OAUTH_SERVER_AUTHORIZATION_PATH`, the consent page, with an `authorization_id`. A person
   who is signed out signs in first and comes back; a login that lapsed at Approve goes to sign-in
   too.
6. The page cannot read the httpOnly login cookie, so it calls the consent API on the same site. The
   API calls GoTrue's consent endpoints (`/oauth/authorizations/:id`, then `/consent`) from the
   server, with the person's own login as the Bearer and no `Origin` header
   (`gotrue-as-person.ts`, the one owner of "call GoTrue as this person"; it uses the internal
   GoTrue address). GoTrue binds the request to that login and answers 404 to anyone else.
7. The answer is a redirect back to Claude with a code. Claude swaps the code for a token at
   GoTrue and calls the door with `Authorization: Bearer`.

Any GoTrue answer the consent service cannot read is a 503 (`consent_unavailable`), never an
approval or a refusal on a guess. A request GoTrue says is gone (404, or 400 for one no longer
pending) reads as `expired`.

### 28.3 The wall (call A)

A connector token is a normal Supabase login JWT plus a `client_id` claim. Left alone it would be a
full login on every route, and GoTrue accepts it at `/user`. So it opens one door only.

- **`AuthGuard.holdConnectorWall`** (`common/auth/auth.guard.ts`) throws 403
  `connector_token_outside_mcp` on every route that lacks `@ConnectorDoor()` (`connector-door.ts`).
  It runs in `enforce` and in `shadow` mode: a wall that only logs is no wall. It runs before
  every interceptor and handler, so one throw covers the API.
- **Its input is every login the request carries**, read unverified (`presentedConnectorClient` in
  `identity.ts`, using `connectorClaimOf` of `modules/supabase/access-token.ts`): the Bearer and
  the `sb-access-token` cookie. A junk Bearer, or a token that fails the local check, cannot hide a
  connector token in the cookie. Unverified is safe here because the claim can only refuse a
  request, never identify one: it fails closed.
- **`SupabaseService.getAuthUser` refuses a connector token** (returns `null`). Many routes re-read
  the raw Bearer or cookie and ask GoTrue through it, whatever the guard saw. This is the sink
  (`docs/ENGINEERING_LESSONS.md`, "Identity & auth").
- **The door trusts only the verified claim.** AuthGuard verifies the signature locally and keeps
  the `client_id` as `connectorClientId` (`getConnectorClientId`); the door never reads the
  unverified one.
- **Revocation lags (call B).** The door checks the token locally, never at GoTrue. A person who
  disconnects Claude, or is banned, keeps the door open until the access token expires (an hour at
  most). The connected-apps page says so. The refresh is ended at once.

### 28.4 Only Claude's callbacks (call C)

`claude-callbacks.ts` is the one list of places a MyClash login may be sent from the consent page:

- `https://claude.ai/api/mcp/auth_callback` and `https://claude.com/api/mcp/auth_callback`;
- Claude Code's local callback, `http://localhost:<port>/callback` or `http://127.0.0.1:<port>/callback`,
  any port from 1 to 65535.

A callback passes only in its one canonical spelling. The check parses it as a browser does (WHATWG
`URL`), rebuilds it from scheme, host, port and path, and demands the input equal that. A user name
(`https://claude.ai@evil.example/…`), a query, a fragment, an upper-case host, a dot segment, a
trailing slash or a look-alike host each fail.

The consent service (`oauth-consent.service.ts`) applies it four times:

- **View:** a client outside the list gets a `refused` view, which names the host and has no Approve
  button. The title of the ask card shows the name the client registered, which anyone can choose,
  so the name proves nothing. The protection is the callback allowlist; the "you go back to" line
  comes from the callback kind, never from the name.
- **Approve** reads the request again first: the earlier read proves nothing about this request. A
  client outside the list is **denied at GoTrue**, so it cannot be approved later from another tab,
  and the API answers 403 `not_claude`.
- **Auto-approve:** if the person already agreed to this client, GoTrue answers with the finished
  redirect. The service checks that redirect too (`redirectsToClaude`) before sending the person to it.
- **Deny** goes straight to GoTrue, then back to Claude. A request no longer pending reads as 410
  `expired`.

Every refusal logs the host it would have sent the person to.

### 28.5 The door

`McpController` (`@McpDoor()`) is Streamable HTTP, **stateless**: each `POST` builds its own
`McpServer` and transport (JSON responses, no session id) and closes both when the answer is sent.

- **`GET` answers 405** (`Allow: POST`): a GET would open a stream for server-initiated messages, and a
  stateless server sends none.
- **No `DELETE` route.** A client sends it only to end a session, and none exists.
- **`McpDoorGuard`** runs after AuthGuard. It lets through one caller: a Bearer that AuthGuard
  verified as a connector token (`claimed`, with a `client_id`). A cookie never opens the door, so
  another site cannot drive a browser into it. Everyone else gets 401 with the challenge of §28.2; a
  Bearer that is not a live connector token adds `error="invalid_token"` (RFC 6750), so Claude renews
  or asks again.
- **`@McpDoor()`** is `Public()` (the door writes its own 401 and challenge), `ConnectorDoor()` (past
  the wall), the guard, the global per-IP throttle off, and `ThrottleMcp()`. They never appear
  apart. The route scanner gives these routes the verdict `mcp-door`.
- **Two throttles** (`common/throttling/throttle-mcp.ts`). `mcp`: 120 a minute **per account**.
  Every person's Claude calls from Anthropic's few addresses, so a per-IP limit would let one busy
  person stop everybody. `mcp-anon`: 60 a minute **per IP**, for calls with no login only. They have
  no account, and each earns just a 401, so this stops the 401s being asked without end; a call with
  a login never counts against the shared address. Neither does a validly signed token, even an
  expired one (`signedByAuthServer`: signature only), so a 429 never replaces the `invalid_token`
  challenge Claude refreshes on. A junk, unsigned or wrong-secret Bearer counts like no login, and
  with no `SUPABASE_JWT_SECRET` everything counts.
- **Errors after the hijack.** The controller hijacks the reply, so Nest's exception filter can no
  longer answer. A failure writes a JSON-RPC `-32603` itself (500, or just closes a stream that has
  started), logs the cause only (never the body or the token) and always closes server and
  transport. A tool that throws returns `isError` with fixed words, and the cause goes to the log.
- **Read-only (maintenance) mode lets the door through** (operator ruling 985). Every MCP call is a
  `POST`, a question included, so `read-only.interceptor.ts` passes the door's exact path
  (`/api/v1/mcp`, nothing beside it) without reading the switch. So the door itself never refuses
  in maintenance, and each tool that writes asks the switch itself. Thirty-three tools write:
  `apply_referee_assignment` (§28.5c), the four draft tools with `apply_draft` and `reject_draft`
  (§28.5d), `draft_event`, `draft_event_settings` and `draft_event_status` (§28.5f), the four
  piste and venue tools (§28.5g), `draft_tournament_status`, `draft_tournament_settings` and
  `draft_tournament_delete` (§28.5h), `draft_people`, `draft_registrations` and
  `draft_unregistrations` (§28.5i), `draft_pool_round_prepare` and `draft_pool_round_draw`
  (§28.5j), the five referee drafts (§28.5k), and the six team drafts (§28.5l). Each calls `assertNotReadOnly` first, as the sign-up doors under
  `auth/` do. It does so before it reads anything: apply before it opens its confirmation, a draft
  tool before it reads the Event. In maintenance it answers the maintenance refusal: "MyClash is in
  maintenance: nothing can change right now." (`maintenanceRefusal`,
  `tools/referee-write-gate.ts:31-47`). `mcp.http.writes.test.ts` fails when any other listed tool is
  not marked `readOnlyHint`. It proves that each of the thirty-three refuses in maintenance and writes
  nothing, and that a draft tool, `apply_draft` and `reject_draft` read nothing but the switch.
- **`whoami`** (`modules/mcp/tools/whoami.ts`) is the first tool: the account's email, and the Events
  where the person fights, referees, teaches or attends a Workshop (the personal space's
  `me/events`), plus the Events they organise (role "organiser", ruling 1044; §28.5a). It gives
  names, slugs and start dates, **never an id**: a model has no use for one, and later tools take a
  slug. No tool takes a person from the model: the caller is fixed by the guard.

### 28.5a The read tools (slice 2)

Nine tools sit beside `whoami` in `modules/mcp/tools/`, registered in `mcp-server.ts`. All are
read-only. Each calls a service that an existing route already calls, so it applies that route's gate.

| Tool                   | Reads                                                                                                                    | Service (gate)                                                                                                                                 | Cap                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `my_events`            | the person's Events, those they organise too: roles, Tournaments, referee duties, taught Workshops                       | `MeEventsService`                                                                                                                              | none                  |
| `my_upcoming`          | the next bouts and referee duties, soonest first                                                                         | `MeEventsService`                                                                                                                              | `limit` 1–50, def. 20 |
| `my_schedule`          | the person's own bouts, duties and Workshops at one Event (`event` slug)                                                 | `readableEventBySlug` (the Event), the `persons` read (the caller's row at that Event), `PublicScheduleService` as `my-schedule.controller.ts` | none                  |
| `my_stats`             | career, per-weapon, referee and HEMA Ratings numbers                                                                     | `FightersService.getMyDashboard`                                                                                                               | none                  |
| `my_fight_history`     | the newest completed bouts                                                                                               | `FightersService.getMyDashboard`                                                                                                               | `limit` 1–10, def. 10 |
| `my_workshops`         | Workshops taught (with session counts) and attended                                                                      | `MeEventsService`                                                                                                                              | none                  |
| `event_info`           | an Event's dates, city, country, status, pistes (names, S4) and visible Tournaments, each with its settings (S5, §28.5h) | `readableEventBySlug` (the Event), `EventsService.listTournaments`, the `lices` read (names, in the board's order)                             | none                  |
| `tournament_standings` | a Tournament's Pool tables and bracket rounds                                                                            | `readableEventBySlug`, then `EventsService.getPublicTournamentStandings` (the Tournament gate); `PoolStandingsService` reads the tables        | none                  |
| `event_schedule`       | an Event's public Matches, soonest first                                                                                 | `readableEventBySlug` (the Event), `ScheduleGridService`, `EventsService.listTournaments` (only with `tournament`), the `lices` read (names)   | `limit` 1–50, def. 20 |

The rules:

- **The caller is the door's, never a token.** `buildMcpServer(caller, deps)` fixes the person from
  `McpDoorGuard`. No tool takes a person, and no input names one. The two fighter tools read
  the caller's own dashboard.
- **No raw id leaves a tool.** Output carries names and slugs only. A model has no use for an id,
  and the next tool takes a slug. Every slice-2 tool test calls `expectNoRawIds`
  (`tools/no-raw-ids.test-helper.ts`), which fails on a UUID at any depth, in a key or a value.
- **An Event you cannot see answers like an unknown one.** `readableEventBySlug` reads one row by slug
  and applies `canReadEvent`, the gate of the public Event page. A hidden Event and a missing
  one both give `null`, so a model cannot tell them apart. A read error throws.
- **`answer()` owns every result.** A tool returns its data, or `{ refusal: '<one sentence>' }`. A
  refusal becomes an `isError` result with that sentence (no fighter profile, an Event the person is
  not on). A throw becomes the fixed `isError` words, and the cause goes to the log. A tool never
  writes either form itself.
- **Bounds live in the input schema.** The SDK refuses an out-of-range `limit` before the tool
  runs. The tool only applies the default.
- **Lice are named.** `event_schedule` reads the Event's lices once (`id, name`) and maps each
  Match's Lice to its name. The UI calls a Lice a "piste" (`docs/HIERARCHY.md`); tool descriptions
  say "piste (lice)".
- **Times are UTC, and the Event's zone comes with them.** `event_info`, `my_schedule` (in `event`)
  and `event_schedule` all answer `timezone`, the Event's IANA zone. `event_schedule`'s `day` is
  read on that clock.
- **A bout's result is the app's `outcome`.** `my_schedule` shows `result` (win, loss, draw; null
  until the bout is completed), the words `my_fight_history` uses. A forfeit wins on the lower
  score, so the scores never decide it. `score` is null while the bout is still scheduled.
- **An organiser finds their Events in `my_events` and `whoami`** (ruling 1044). Both read
  `personEvents` (`tools/person-events.ts`), the one owner of the merge: the personal space's list
  (`listMyEvents`) and `MeEventsService.listOrganisedEvents`, every Event of each club where the
  person is an editor or above (`MANAGE_EVENT_ROLE`, the referee swap's bar), with all its
  Tournaments. An Event in both shows once and gains the role word "organiser"; one the person only
  organises has `roles: ["organiser"]` and every Tournament with `registered: false`. A **test**
  Event of the club is listed (`kind: "test"`), so an organiser can try the tools on it; the
  personal space still never lists one (`mapEvent`). So at a test Event only the organiser role is
  known: an organiser who also fights or referees there shows `registered: false` and no duty in
  `my_events` (`my_schedule` shows them), and the tool's description says so. A member below
  editor, and a platform super admin who is not a member, get no club Events. A failed read of the
  clubs, Events or Tournaments fails the answer: an empty list would say "you organise nothing".
- **A referee role is shown by the skill's name** (`skillName ?? role`) in `my_events` and
  `my_schedule`, as the app does. `my_upcoming` and the `my_stats` role keys carry the raw role:
  their services hold no name. `my_schedule`'s duties carry the duty's `roundCode`.
- **"Next up" reads each Event apart** (ruling 1143). `GET /me/upcoming` answers
  `{ items, partial }`: an Event whose schedule read fails is left out with a warning naming it,
  and `partial` is true. The personal space shows "Some Events could not be read." above the
  others; `my_upcoming` answers `partial` and that sentence as `note`. An Event deleted between the
  two reads (a 404) is left out quietly. A failed read of her Events fails the whole answer.
  It holds what is still to come (`upcoming-items.ts`): a bout that waits or is being fought, until
  its day is over, and a duty until its planned end, a whole Pool's too.
- **`my_schedule` lists the Workshops taught and booked**, by start, each with its `role`
  (teaching, attending), `waitlisted`, and the `instructors` of a session attended. A session
  taught and booked is listed once, as taught — the app's rule (`scheduleWorkshops`).
- **A Swiss Tournament lists no round standings.** `tournament_standings` answers
  `swiss: { rounds, roundsCompleted }` (null when there is no Swiss phase) and nothing more of
  it. A double-elimination bracket keeps its last round whole: the bronze split is for
  single elimination only, as on the public page.
- **A draft Tournament's empty tables are explained.** The public read hides the Pools and the bracket
  of a draft from everyone, its organiser too. `tournament_standings` then answers a `note`: they
  are not shown until it is published, and `find_matches` gives its bouts, if its organiser lets you ask about it. The note never says
  whether there are any: a member of the club who is no organiser reads a draft here, and
  `find_matches` refuses them unless the Tournament's setting admits them. `MCP_SERVER_VERSION` is
  `1.20.0` with it.
- **A Pool where no bout has started says `not_started`.** In `tournament_standings` only
  (`poolTableRows`): the public page's `status` stays `in_progress` until the last bout is over. The
  by-Pool read (`getPoolStandings`) says `started` beside it, from the bouts it reads already.
- **A refusal names its owner.** `noEventRefusal` and `noTournamentRefusal` (`readable-event.ts`)
  are the one sentence each. `event_schedule` with a `tournament` slug the person cannot see
  (checked against `EventsService.listTournaments`, which leaves hidden ones out) refuses with the
  Tournament sentence. A visible Tournament with no bout yet answers `total: 0`.
- **A ruleset failure in the pool-standings read fails the whole `tournament_standings` answer.**
  It surfaces as the generic failure, never a half table. A roster read failure in `my_schedule`
  does the same: it throws, and `answer()` logs it.
- **`event_info` gives a place as `city` and `country`** (ISO alpha-2), the two columns of the
  public Events list. The `events` table has no venue column.

### 28.5b The organiser tools (slice 3)

Twelve tools give Claude the query panel's tools (§26.6) for one Tournament. They are the panel's
thirteen minus `get_pool_standings`, which `tournament_standings` already answers from the same
Pool tables. Code: `modules/mcp/tools/tournament-query.ts`. The panel and Claude read one table,
`QUERY_TOOL_SPECS`, so names, descriptions and arguments match.

| Tool                       | Arguments (required in bold; the rest optional)                      |
| -------------------------- | -------------------------------------------------------------------- |
| `find_fighters`            | `club_name`, `country`, `weapon`, `name_contains`, `status`, `limit` |
| `get_fighter_stats`        | **`fighter`**, `weapon`, `phase`                                     |
| `find_matches`             | `ring_number`, `pool`, `fighter`, `weapon`, `status`, `limit`        |
| `get_ring_status`          | `ring_number`                                                        |
| `rank_fighters`            | **`metric`**, `weapon`, `phase`, `min_matches`, `order`, `limit`     |
| `get_judge_stats`          | **`judge`**, `weapon`, `phase`                                       |
| `compare_clubs`            | `club_names`, `weapon`                                               |
| `get_bracket_status`       | **`weapon`**, `division`                                             |
| `get_tournament_summary`   | `weapon`, `scope`                                                    |
| `estimate_pool_completion` | `pool`, `weapon`                                                     |
| `get_schedule_status`      | `scope`, `pool`, `weapon`, `bracket_round`                           |
| `find_lagging_pools`       | `weapon`, `threshold_minutes`                                        |

Every tool also takes `event` (the Event's slug, from `my_events`) and `tournament` (the
Tournament's slug, from `event_info`). A Pool, fighter or referee is named, never an id.

The flow for one call:

1. The Event goes through the public Event gate (`readableEventBySlug`).
2. The Tournament is read by slug inside that Event.
3. The public Tournament gate (`canReadTournament`) runs. A hidden (draft) Tournament answers like
   an unknown one, whatever the setting admits.
4. The Tournament's access setting is checked with `assertQueryAccess` (§26.6). The panel's route
   runs the public Tournament gate by id first (`readableQueryContext`, ruling 1133), then this
   step: it names the Tournament by id, so it has no Event or Tournament slug to gate.
5. The tool runs.

The rules:

- **Claude skips three panel steps.** It writes no query history row, checks no AI key and applies
  no per-hour limit. The door passes read-only mode, so a read tool may not write (ruling 985; spec
  call D).
  Claude does the language work, so the panel's model call has no use here. The answers come in
  English: the panel's words, from the same keys (`queryWords('en')`).
- **The English is the old text, but for three intended changes.** A bout's state and a
  Registration's state read their word, "Scheduled" and "Registered", not the raw code (ruling
  1141). A time is on the Event's clock, not the server's zone (ruling 1142). A team Tournament
  answers with its teams (ruling 1110, §26.6). `tournament_standings` keeps the ruleset's own
  column labels: it reads the public Pool tables, not the panel's words. Slice 1c-2b of team
  Tournaments changed these tools, `my_schedule`, `my_upcoming` and `draft_pools`, and raised
  `MCP_SERVER_VERSION` to `1.4.0` (`mcp-server.ts`).
- **A refusal is one sentence:** "The organiser of (Tournament) lets (who) ask about it, and you
  are not one of them." The "who" follows the setting: organisers; organisers and the Event's
  referees; or organisers, the Event's referees and the people on the Event's roster. Only a
  `ForbiddenException` is a refusal. Any other throw is a failed read and becomes the generic
  failure.
- **Output carries names only.** No Pool, fighter, Match or referee id leaves a tool.

The calls made:

- **FightBook spars stay out of v1.** They are the person's own practice record, not a result an
  organiser published.
- **`event_schedule` is filtered and capped.** A busy Event has hundreds of Matches. Claude filters by
  `tournament` and `day` (the Event's own time zone). A Match with no start time comes last and
  matches no `day`. `total` counts the Matches before the cap.
- **`my_fight_history` is the dashboard's 10 newest bouts, with no opponent name.** The owner view of a
  hidden fighter profile reads only the dashboard, so a person always sees their own fights. A
  paginated match read would not. The career holds ten bouts, so there is no `offset`.
  The dashboard shows no opponent name. A later slice can add an owner-path paginated read.

### 28.5c The referee swap (slice 4a)

An organiser asks Claude to put a referee on one Match in one role, in place of the holder, or to
take the holder off. Two tools do it, as preview → yes → apply (spec call E, ruling 963). Ruling 989
split slice 4: 4a is this swap and removal, and 4b is the drafts (§28.5d). The referees of a whole Pool,
the referee list, auto-assign and the lock are drafts too (§28.5k). Ruling 990 added the
removal and the app's name in the audit row. Code: `modules/mcp/tools/preview-referee-assignment.ts`,
`apply-referee-assignment.ts`, and `referee-write-gate.ts`, which holds the questions both ask, so
each rule has one owner. The calls G–Q below were made when slice 4a was planned. That plan is
deleted, so this section is their record, corrected to the code. Adding the two tools raised
`MCP_SERVER_VERSION` to `1.2.0`; slice 4b raised it to `1.3.0` (`mcp-server.ts`).

| Tool                         | Input                                                                                                                                  | Annotations                                                                                     | Answer                                                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preview_referee_assignment` | `event` (slug), `tournament` (slug), `match` (round code, `LSW-P2-M04`), `role` (name or id), `referee` (full name, or `null`: remove) | `readOnlyHint: true`                                                                            | `match` (code, Tournament, `start`, `timezone`, `piste`, `red`, `blue`), `role`, `from`, `to`, `crewBefore`, `crewAfter`, `level`, `warnings`, `uncheckedFighters`, `notice`, `confirmation`, `expiresAt`, `next` |
| `apply_referee_assignment`   | `confirmation` only (1 to 4096 characters, `tools/mcp-answer.ts`)                                                                      | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: false`, `openWorldHint: false` | `result: 'Done'`, `match` (code), `role`, `from`, `to`, `uncheckedFighters`, `notice`                                                                                                                             |

`level` is `fine` or `discouraged`. `warnings` are sentences. `uncheckedFighters` is true when the
unit the checker judged holds a team MyClash cannot fully check, the referee board's own flag
(§11quater; ruling 1126); `notice` then says it in one sentence (`uncheckedFightersNotice`,
`referee-write-gate.ts`), else it is null. A removal is not judged, so it gives no notice. The
notice blocks nothing: the token seals no code for it, and apply never refuses on it. `next`
tells Claude to show the person the change, the crew after it, every warning and the notice, and
to call apply only after they say yes.
`destructiveHint` makes Claude ask before it calls apply. Neither tool answers an id: the
confirmation is sealed, and everything else is a name or a code.

**The preview, in order** (`preview-referee-assignment.ts:183-215`):

1. No confirmation key → the tool throws (the generic failure). It never answers a preview that
   apply could not check.
2. The Event gate and the Tournament gate (`readableTournamentId`, §28.5b).
3. The write gate (`refereeWriteRefusal`, `referee-write-gate.ts:60-78`): maintenance; the
   organiser bar; an Event that is over; the referee board's lock. Each refuses with one sentence.
4. The Match by its round code (call O).
5. The role among the Event's skills (call P).
6. A swap only: the referee by full name (call Q).
7. The Match's crew (`readCrewRows`, `referee-write-gate.ts:130-155`): every active
   `referee_assignments` row of the Match, its Pool and its Lice, all roles, with `person_id`. This
   read throws on an error. `fetchRefereeAssignmentIndex` answers `[]` on an error, which here would
   read as "nobody holds the role" and pass the holder check.
8. The holder (`holderOf`, `referee-write-gate.ts`): the row of the role's nearest tier, role by
   role (`winningAssignmentRows`, `matches/resolve-match-referees.ts`, ruling 1064), or none. Two
   rows of one role in one tier take the lowest person id, so preview and apply name the same holder.
9. A swap: the same person as the holder refuses. Else the checker judges it (`judgeSwap`,
   `referee-write-gate.ts:248-273`, through `AssignmentBoardService.judgeVerdict`). Impossible
   refuses, with every Impossible reason in words. Discouraged and Fine answer. A removal is not
   judged (call M).
10. The answer, the two fighters' names (`vw_tournament_query_matches`; a failed read throws) and
    the sealed confirmation (call G).

**The apply, in order** (`apply-referee-assignment.ts:181-240`):

1. Maintenance first, before the token is opened or anything is read.
2. No confirmation key → the tool throws.
3. The token opens, or the tool refuses: "This confirmation is not valid any more. Preview the
   change again."
4. The Match and its Event, read from the Match row, never from the token (`readMatch`). A Match
   that is gone gives the same refusal as a bad token. The Event's id is the lock's key.
5. The write gate again: maintenance, the organiser bar, an Event that is over, the board lock.
   Here it is an early exit only: a caller it refuses makes no call to GoTrue.
6. The app's name (call L).
7. The role by the token's skill id. A role that is gone gives the bad-token refusal.
   Steps 7a to 9 run one apply at a time per Event (`runOnePerEvent`,
   `tools/one-write-per-event.ts`, `gateRecheckWrite`); see "Two applies of one Event at once"
   below. They are database reads and the write only, with no call to GoTrue.

   - 7a. The Match and its Event, read again, and the write gate again on them. A wait behind
     another apply can outlast the caller's editor role, the Event's status, the board's lock or
     maintenance. So the gate that counts is the one asked after the wait, on the Event's status
     as it is then.

8. The recheck (`recheck`, `apply-referee-assignment.ts:118-153`), on a new crew read. The holder
   must still be the token's `prev`, and who holds the role once written must still be the token's
   `next` (call H). A removal: the holder must still be a Match-level row (call M). A swap: the new
   referee must still be on the Event's referee roster and still hold the role's skill, and the
   checker judges again. A new holder, a new holder after the write, a holder no longer at Match
   level, or a referee off the roster refuses with "The referees of (code) changed since the preview.
   Preview the change again." A referee who lost the role's skill since the preview refuses with
   the preview's own sentence, "(name) does not hold the (role) skill at (Event)." One helper owns
   that test and its words for both tools (`missingSkillRefusal`, `referee-write-gate.ts:184-197`).
   It runs before the checker, whose skill check would throw a 400 (`qualifiedCandidate`,
   `referees/write-verdict.ts`) and give the generic failure. Impossible refuses with its reasons
   in words. A warning the person did not see refuses and names it (call I).
9. The write: `MatchesService.setRefereeRoleAssignment(matchId, role, personId | null, confirm)`,
   the route's own write (`matches.service.ts:411-455`). `confirm` is true only when the preview
   showed a Discouraged reason. The write asks the board lock and judges again inside
   (`judgeWrite`), and writes through `write_referee_role` in one call. Its 409s become
   refusals: a lock, a new Discouraged reason ("changed since the preview"), or an Impossible one
   in words. Any other throw is the generic failure.
10. The audit row, after the write only.

The calls made (the operator may overrule):

- **G. The confirmation is a sealed token, not a stored row.** It is AES-256-GCM over
  `{v, sub, cid, matchId, role, personId, prev, next, codes, exp}`, sent as base64url of the IV, the tag
  and the ciphertext (`tools/write-confirmation.ts`). The key is HKDF-SHA256 of
  `SUPABASE_JWT_SECRET`, info `myclash/mcp/confirm/v1`. `McpController` derives it once
  (`mcp.controller.ts:76-79`), and the tools never read the environment. A token lives 10 minutes
  (`CONFIRMATION_TTL_MS`). It opens only for the same person (`sub`) and the same connector app
  (`cid`). Sealed, not only signed: the ids inside stay hidden from the model. No table, no
  migration and no new `.env` key: a stored row would need RLS and the archive guard for a
  ten-minute life. `openConfirmation` answers `null` for anything wrong and never throws on input.
- **H. The apply is single-use by state, not by a ledger.** The token carries `prev`, who held the
  role at preview time (or nobody). Apply refuses unless the holder is still `prev`. After an
  apply the holder has changed, so a replay of the same token refuses. A swap back needs a new
  preview. The token also carries `next`, who holds the role once written: the `to` the person
  saw. After a removal that is the Lice's holder of the role, or nobody (call M2). Apply
  refuses unless the crew as it is now gives the same `next`. So if the Lice's holder changes
  from Marc to Luc between preview and apply, the person who agreed to "Marc takes it back" gets
  a refusal, not "Done, to Luc". The preview seals `next` for a swap too, where it is the new
  person and the check always holds: one meaning for the field, and one comparison with no
  branch on the kind of change.
- **I. A warning the person did not see refuses.** Apply judges again. A Discouraged reason whose
  code is not in the token's `codes` refuses, and names the new reason. "A warning seen" compares
  reason **codes** only. The same code against another Match or another Pool counts as seen. That
  is the token's design, and it is accepted: the token carries no data names.
- **J. Who may change a referee: the app's own bar.** Editor or above in the Event's organisation
  (`assertCanManageEvent`), the bar of `PUT matches/:id/referee-role-assignments`. Only its
  `ForbiddenException` is a refusal. The tool does not call the route's helper: that helper needs
  the request and asks GoTrue `/user`, which the MCP path must avoid (§28.3).
- **K. A completed or archived Event refuses.** The tool reads the Event's status itself.
  `EventReadOnlyGuard` finds no Event in `/api/v1/mcp` and passes the door.
- **L. The audit row names the app (ruling 990).** See "The audit row" below. The name is read
  once per apply, before the recheck.
- **M. A removal takes off only a holder of this Match (ruling 990).** `write_referee_role` with no
  person leaves nobody in the role on the Match. The person named one Match, so a holder from the
  Pool's crew or the Lice's crew is not taken off it: the preview refuses by name: "(name) holds (role) for
  all of Pool (n), not this Match alone. Change it on the Pools page, or name someone for this
  Match." A Lice-crew holder refuses the same way: "(name) holds (role) for every Match on
  (piste), not this Match alone. Change it in MyClash, or name someone for this Match." No holder
  refuses: "Nobody holds (role) on this Match." A removal is not judged: taking someone off a slot
  breaks no referee rule, and `setRefereeRoleAssignment` skips the checker for it too.
- **M2. The preview shows the Match's whole crew before and after.** Every screen resolves a crew
  role by role (ruling 1064): the Match's row of the role, then the Pool's, then the Lice's. So a
  swap changes its own role and the other roles stay as they were. The preview computes both crews
  with the same resolver (`rowsAfterWrite`, then `winningAssignmentRows`). `to` names who
  holds the role once written. The write treats a Pool's crew as one crew (migration `0336`): when
  one Match is given to somebody else, or cleared, the Pool's holder of the role keeps the Pool's
  other Matches and does not come back on this one. After a removal only a Lice's holder of the role
  can take the Match back, and `to` names them. It is `null` only when nobody holds the role after
  the write.
- **N. The reason words have one owner.** `refereeReasonText` and `refereeReasonsText` live in
  `@myclash/rulesets/scheduling/referee-reason-text`, beside the checker that owns the codes. The
  translator is a parameter, so the package takes no i18n dependency. Web-admin and the API call
  the same switch and the same `organizer.refereeBoard.reasons.*` keys. The API words them in
  English (`createTranslator(messages.en)`, `referee-write-gate.ts:225`): Claude reads English and
  answers the person in their language (spec call F). The words are fragments said after a name,
  so a warning reads "(name) (reason)." and an Impossible refusal reads "(name) cannot take (role)
  on (code): (reasons)."
- **O. The Match is named by Tournament slug and round code** (`LSW-P2-M04`, what the app shows).
  No column is unique, so the tool reads the Tournament's Matches, derives their codes
  (`roundCodeFromMatchRow`) and compares case-blind. No match or several matches refuse. The read
  and the compare have one owner, `tools/match-by-code.ts` (`tournamentBouts`, `matchByCode`),
  which `draft_match_schedule` uses too (§28.5d).
  A server with a row cap cuts a long read and says nothing (ruling 831; ours has none). The tool reads the Matches
  page after page by id (`readEveryRowById`), and a bout past the first 1000 is found.
- **P. The role is named by the skill's name or id** (`Déclarant` or `arbitre_declarant`), case-
  and accent-blind, among the Event's skills (`referee_skills` with `event_id` null or this Event).
  A refusal lists the Event's roles.
- **Q. The referee is named by full name** from the Event's referee roster
  (`QualificationsService.listEventReferees`). An exact name wins over a "contains" match, both
  case- and accent-blind (`namedBest`). Several people → a refusal that names each with their
  club, so Claude asks which. Nobody → a refusal. A person without the role's skill refuses by name.

**The audit row** (`apply-referee-assignment.ts:242-271`). `setRefereeRoleAssignment` writes no
audit row, so the tool writes one per write, after the write only:

- action `match.referee_role_assigned`, or `match.referee_role_removed` for a removal;
- entity `match` and the Match's id; actor the caller;
- payload
  `{ via: 'mcp', clientId, clientName, role, roleName, previousPersonId, personId, confirmedReasons }`.
  `role` is the skill id (`arbitre_declarant`, `custom-…`) and `roleName` its name. `confirmedReasons`
  holds the Discouraged codes the person confirmed. `previousPersonId` and `personId` are global
  person ids; the audit log shows them as names (action-scoped rules in
  `entity-label/audit-payload-refs.ts`).

`clientName` is the name the app gave itself when it registered with GoTrue. Anyone can choose that
name, so it proves nothing (§28.4). Two apps can share a name, or take a misleading one, so the
row keeps `clientId` too: the id is the one forensic handle on the app. The tool reads it from GoTrue's admin
`GET /admin/oauth/clients/{id}` (`auth.admin.oauth.getClient`), through `appName`
(`tools/connector-app-name.ts`), which the draft tools' audit row reads too. A failed read, a throw or an
answer with no `client_name` gives `null` and a logged warning. The write still goes ahead: the
person is the actor either way. A failed audit insert is logged and never answered as a failure of
the write, which has already landed.

The races, named:

- **Preview vs apply.** Someone changes the Match's referee in the app between the two. Call H (the
  holder must still be `prev`) and call I (a new warning refuses) handle it.
- **Apply's judge vs the write's own judge.** Apply judges, then the write judges again inside. An
  Impossible reason born between them still refuses inside the write. A Discouraged one passes only
  when the preview showed a reason (`confirm` true). When it showed none, the write refuses and the
  tool says the referees changed. Accepted.
- **The recheck vs the write.** The write does not compare the holder again. A change made in the
  app between the crew re-read and the write is overwritten, and the audit row's
  `previousPersonId` names the holder the re-read saw. The window is a few database reads: the
  roster, the checker, and the write's own lock and checker reads. The app's name is the one call
  to GoTrue (the sign-in server). It is read before the re-read and before the per-Event lock. So
  no call to GoTrue sits between the re-read and the write, only database reads, and no apply of
  the Event waits on GoTrue (`apply-referee-assignment.ts:16-22,221-224`). Accepted.
- **Two applies of one Event at once.** Marie says "put Paul on LSW-P2-M04 and on LSW-P3-M01".
  The two Matches overlap on two pistes. Claude previews both (each is Fine: neither is written
  yet), and calls apply twice in one turn. Each apply's recheck, and each write's own `judgeWrite`,
  would run before the other's RPC lands. `write_referee_role` (migration 0336) locks the Event's
  duties while it writes, but the judge runs before it. So both would pass, and Paul would referee
  two Matches at once: a hard rule-8 breach.
  Fixed: the Match read, the write gate, the recheck and the write run one apply at a time per
  Event (`runOnePerEvent`, `tools/one-write-per-event.ts`, a promise chain keyed by the Event
  id). The second apply rechecks only once the first write settled, so its checker sees the
  first duty and refuses. Its gate also runs after the wait. So an editor role removed, or an
  Event completed or locked, while it waited refuses it too.
  Different Events do not wait. The lock lives in the API process. Production runs one `api`
  container (`infra/docker-compose.prod.yml`, no replicas). A second API process would need a
  shared lock: a Postgres advisory lock on the Event id, taken in the same transaction as the
  judge and the write. The app's doors take no such lock (ADR-016, "The contract at the doors").
- **Two applies of one token at once.** The lock runs them one after the other. The first
  writes; the second's recheck finds the new holder, not `prev`, and refuses (call H). With a
  second API process and no shared lock, both could pass the `prev` check and write the same
  person in the same role. The two writes run one after the other (`write_referee_role` locks the
  Event's duties), and the second replaces the first's row: the Match holds one.

### 28.5d The draft tools (slice 4b)

An organiser asks Claude for a big change: a new Tournament, its Pools, its bracket, or when and
where its Matches are fought. Marie types "make 4 Pools in the Longsword Open, keep clubs apart".
Claude calls `draft_pools`. MyClash saves one assistant draft (§26.4) and answers it in words,
with a one-time `confirmation`. Claude shows Marie what the draft does and asks her. Nothing in
the Event changes until she answers "yes" in the chat: Claude then calls `apply_draft`, which
runs the same Apply as the button in MyClash. On "no" it calls `reject_draft` (rulings 1045,
1045b, "Apply and reject in the chat" below). There is no link: before ruling 1045 the tool
answered a link to the assistant page, where Marie pressed Apply (ruling 989). Code:
`modules/mcp/tools/draft-gate.ts` (what every draft tool asks, and its answer), `draft-tools.ts`
(the Pools), `draft-bracket.ts`, `draft-tournament.ts`, `draft-match-schedule.ts` and
`apply-draft.ts`. The tools save through the
assistant's own `createDraftFromAction`, and Apply and Reject are the assistant's.

| Tool                   | Input (`event` and `tournament` are slugs)                                                                                                                                                                                                    | The draft holds                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `draft_tournament`     | `event`, `name` (trimmed, then 2 to 200 characters), `slug` (2 to 100, lowercase letters, digits and hyphens), `weapon` (the catalogue's name, optional), `ruleset` (a code, default `TF_v1`); since S5 every setting Claude may set (§28.5h) | one `create_tournament`            |
| `draft_pools`          | `event`, `tournament`, at most one of `poolCount` (1 or more) or `targetSize` (3 to 12; neither: the format's Pool size, else 8), `schoolSeparation`, `skillBalance`, `teamSpread` (`seed`, `rating` or `random`; required for teams)         | one `generate_pools`               |
| `draft_bracket`        | `event`, `tournament`, `phaseType` (`single_elim` or `double_elim`; default the format's ending), `qualifyCount` (2 or more), `bracketSize` (2 to 128; neither: the format's bracket size, below); a team Tournament takes `single_elim` only | one `generate_bracket`             |
| `draft_match_schedule` | `event`, `tournament`, `placements`: 1 to 50 of `{ match, piste, start }`                                                                                                                                                                     | one `schedule_match` per placement |

The bounds are the app's own schemas (`createTournamentSchema`, `generatePoolsSchema`,
`generateBracketSchema`), so the SDK refuses a value outside them before the tool runs. Every tool
answers `{ draft, status, confirmation, expiresAt }`: `draft` is the draft's actions by name
(`readable`, §26.4), `status` is `ready`, and `confirmation` is what `apply_draft` and
`reject_draft` take, good until `expiresAt`. A `draft_pools` or `draft_bracket` answer of a team
Tournament with team rules adds `teamsBreakingRules` (slice 7a, Calls 25 and 44): the names of
the teams that break a team rule or miss data, `[]` for none, `null` when MyClash could not check
them (`organizer-ai-assistant/broken-teams.ts`, the line the assistant page and the chat's proposal
card show). A Tournament with no rule has no such key. It blocks nothing. Slice 7a raised `MCP_SERVER_VERSION` to `1.5.0` for it
(`mcp-server.ts`). Every description ends with the same words (`DRAFT_NEXT`): the tool
changes nothing in the Event; Claude tells the person what the draft does and asks; on yes it
calls `apply_draft`, on no `reject_draft`, never either without their answer; a new draft of the
same kind replaces this one; the tools are for the organisation's admins. The team drafts (§28.5l)
say the first of them at their start: a client may cut a text at 2048 characters, which no description
reaches (`mcp.http.descriptions.test.ts`).

**The gate, in order** (`draftGate`, `draft-gate.ts:88-108`):

1. Maintenance (`maintenanceRefusal`), before any read.
2. The Event by slug, through the public Event gate (`readableEventBySlug`). An Event the person
   cannot see refuses like an unknown one (`noEventRefusal`).
3. The Event's organisation: `events.organization_id`, by the Event's id, for the bar.
4. An admin or owner of that organisation (call R). Only a `ForbiddenException` is a refusal:
   "Only the organisation's admins can make drafts at (Event)."
5. An Event that is over (`isOver`: completed or archived): "(Event) is over: nothing there can
   change now."

Then each tool asks what Apply would refuse (call X) and calls `saveDraft`
(`draft-gate.ts:115-154`):

1. The app's name (`appName`, `tools/connector-app-name.ts`), as in §28.5c.
2. `createDraftFromAction` with the actions, `source: 'mcp'` and the audit extra (call S). It
   asks the admin bar again, runs the draft's shape check and saves the draft. A `ready` draft,
   once saved, marks rejected the same person's older open Claude drafts of the same draft type at
   that Event ("supersede", below).
3. A draft the shape check marks `failed` answers a refusal with its errors ("MyClash cannot use
   this draft: …"), with no confirmation. A `ready` one answers the draft, its status and a
   `'draft'` confirmation sealing the draft, its Event and its `updated_at`.

The calls made (the operator may overrule):

- **R. The draft tools need the page's bar: org admin or owner.** `createDraftFromAction`,
  `applyDraft` and the assistant page all ask `assertOrgRole(…, 'admin')`. An editor could make a
  draft they could not apply, so the gate refuses them first.
- **S. A draft from Claude is `source = 'mcp'`.** Migration 0287 replaces the `source` CHECK with
  `organizer_ai_assistant_drafts_source_allowed` (`form`, `chat`, `mcp`). The row's prompt is
  "Claude proposed: (kind)". It sets no `ai_usage_feature`, so the column keeps its default: no AI
  usage of the Event is spent (spec call D). The create audit row
  (`event.ai_assistant_draft_created`) carries `via: 'mcp'`, `clientId` and `clientName` beside
  `draftType`, `status`, `source` and `conversationId`. The fixed fields come last, so an extra
  field cannot overwrite them.
- **T. One draft, one or several actions.** `createDraftFromAction` takes a list (the chat passes
  one). `draft_match_schedule` saves one action per placement in one draft; the other three save
  one action. All the actions are of one kind, because a draft type allows one kind (§26.4).
- **U. The names live in the API; the words live in web-admin.** `readableDraftActions` names
  every id (§26.4). Claude reads those names and words them itself (spec call F); the page and the
  chat card word them with `DraftActionsView`. No second wording of a draft exists in the API.
- **V. The page opens one draft by `?draft=<id>`** (§26.4). Claude no longer links to it; the
  history's own choice writes the address.
- **W. No id leaves the MCP server.** The link of ruling 989 was the one exception; ruling 1045
  removed it. The tests check every answer for raw ids (`expectNoRawIds`). The controller still
  reads `DOMAIN` (`deps.domain`): the help tools answer the guide's address from it (§28.5e).
- **X. Each tool refuses before it saves what Apply would refuse, so a "yes" never meets a
  draft Apply refuses at once.** After the gate:
  - `draft_tournament`: a slug the Event already has, hidden Tournaments included
    (`tournamentIdBySlug`); a weapon that is not active in the catalogue (`catalogWeaponName`;
    the draft stores the catalogue's own name); a ruleset the organisation cannot use
    (`EventsService.usableRulesetVersion`, Create Tournament's own check); since S5 a format a save
    refuses and what Create Tournament's schema and kind rule refuse (§28.5h).
  - `draft_pools` and `draft_bracket`: the Tournament by slug through the Tournament gate
    (`readableTournamentIn`); a Tournament that has a Pool phase, or an elimination phase of
    either type (`existingPhase`, §11quater.1): 'The Tournament "(slug)" already has Pools.
    Change them in MyClash.' (or "a bracket", "Change it"). `force` is never exposed: a draft never
    replaces Pools or a bracket, and the fought-bout guard (ruling 284) stays the app's.
  - `draft_pools` and `draft_bracket`: what the Tournament's kind refuses, read as Apply reads it
    (`entrant_kind`, `storedKind`: a read with no kind throws). `draft_pools` asks `teamDrawOf`,
    Generate Pools' judge: a team Tournament needs `teamSpread` (`seed`, `rating` or `random`, which the
    draft stores and Apply hands on); `schoolSeparation` or `skillBalance` on it the tool
    refuses, though Apply would drop them; an individual one takes no `teamSpread`. `draft_bracket` asks `assertTeamBracketType`: a team
    Tournament takes no `double_elim`. Each refuses in Apply's words, "MyClash cannot draft these
    Pools: …" or "MyClash cannot draft this bracket: …".
  - `draft_pools` and `draft_bracket` (S7): the Tournament's format, in its owners' words
    (`formatFor`, `tools/draft-tournament-reads.ts`): a format MyClash cannot read
    (`format_damaged`, "Repair it on its Format tab", ruling 84), and a phase it has not
    (`phaseNotInFormat`: "This Tournament's format has no Pools: add them to the format first.").
    Generate refuses both after the claim, as "part of it may have run". `draft_bracket` asks every
    check below with the type Generate takes, the one given else the format's ending
    (`bracketTypeOf`): a double elimination format of 12 with a size of 16 refuses before the save
    (live bug L1). Generate hands that type to `refuseBracketAboveEntrants` too.
  - The sizes of the format (S7, ruling 1062.11, M5). `draft_pools` with neither number stores
    the format's Pool size, else 8 (`POOL_TARGET_DEFAULT`), so its words show it. `draft_bracket`
    with neither a count nor a size takes the format's bracket size: in single elimination that many
    qualify when more are still in ("top 16" = the best 16), else a bracket of that size with byes
    when two byes never meet; in double elimination the size, when the builder takes it for this
    field. A size that does not fit is left out and `note` says why; then everybody still in goes
    through, as with no size. The count still in is `countBracketEntrants`'s, so it is the last
    pool round's field. What Claude gives keeps its meaning.
  - `draft_bracket`'s `note` (S7) says what fills the bracket, which Generate makes empty, and
    when, for the Tournament now (`fillNote`): MyClash at the end of the last bout of the last pool
    round (`maybePopulateBracket`), or of the last Swiss bout; "Auto-populate bracket" on the
    Bracket page when that bout has ended already, or when the format has no Pools. A last round
    with levels and places only: the bracket seeds from the Upper Pools alone (their Fighters or
    teams, ruling 1427), and the end of any bout
    of the round fills it once every bout of the Upper Pools has ended, a Lower bout too
    (`lastRoundGate`, `bracketTakesUpperOnly`).
  - `draft_bracket`, with or without a count or a size: the tool reads the entrants still
    in (`countBracketEntrants`), then asks Generate Bracket's own check
    (`refuseBracketAboveEntrants`, `phases/bracket-shape.ts`, ruling 1373): fewer than 2 to seat,
    a qualify count above the entrants still in, or a size where two byes would meet (§11sexies.2).
    Then it asks the builder Generate Bracket calls (`buildBracketShape`) for the qualify count,
    else the entrants still in: a shape it cannot build (16 fighters in a bracket of 8, a size that
    is not a power of 2, Auto with a size of 4 and six in). Each 400 becomes "MyClash cannot build
    this bracket: (the 400's words)." The count is the one at draft time; Apply reads it again and
    asks again. With neither a count nor a size, from Claude or the format, fewer than 2 still in
    refuses all the same (S7 review, m5). Slice 9 raised `MCP_SERVER_VERSION` to `1.7.0` for it (`mcp-server.ts`).
  - `draft_bracket` with no `phaseType` stores none: Apply's Generate takes the format's ending at
    the yes. The `note` names the type judged at draft time ("With no type given, the bracket is
    single elimination: …"; S7 review, m4). The race (named): the format's ending changes between
    the draft and the yes, so the yes builds the other type, and a refusal of that type comes after
    the claim. Every read of the draft, the note's included, runs before the save: a failed read
    answers a failure and leaves no draft (m1).
  - `draft_match_schedule`: each Match by its round code (call O, `match-by-code.ts`; the
    Tournament's bouts are read once); each piste by its name in the Event, case- and accent-blind
    (`liceNames`), where an unknown name refuses and lists the Event's pistes, and a name two
    pistes share refuses; each `start` as `YYYY-MM-DD HH:MM` on the Event's wall clock
    (`eventZone`, `zonedToUtcIso`), stored as the UTC instant; the same Match placed twice. Then
    every placement together goes to the placement owner with `checkOnly`
    (`MatchPlacementService.placeMatches`, which writes nothing). A piste two bouts would hold at
    once, in the draft or on the board, refuses: "A piste in this draft is busy at that time: …".
    A bout of a pool round prepared and not drawn, with nobody in it, is placed like any other
    (S7; the owner reads nobody in a bout, `match-placement.empty-bout.test.ts`): `find_matches` with the Pool's name gives its codes, 50 unless its `limit` is set.
    The owner's own 409 names a Match by id, so the tool never forwards it. Apply moves the
    bouts as the schedule board does: their referees are not judged again, so a move can leave
    a referee somewhere else at that time, as on the board (ADR-016, "Refuse schedule moves that
    break a rule", rejected).

  Not checked before the save: Generate Pools' "N Pools for M fighters" (the roster can change
  before Apply), and a draft that goes stale between its save and Apply (below).

- **Y. The create tool takes a name and a slug.** No slug owner exists to derive one from the
  name. Claude sends the slug, checked by Create Tournament's own rule
  (`createTournamentSchema.shape.slug`), not by the door's looser `slug` (`mcp-answer.ts:55`):
  Apply calls the service without the DTO's pipe, so the door's rule would let a draft save a slug
  the app refuses. A slug the Event already has refuses by name before the save.
- **Z. Annotations.** The four tools write a draft row and nothing in the Event (`DRAFT_ANNOTATIONS`):
  `readOnlyHint: false`, `destructiveHint: false` (nothing changes until Apply),
  `idempotentHint: false`, `openWorldHint: false`. The tool-list test names the thirty-three writing
  tools (§28.5): these four, `apply_referee_assignment`, `apply_draft`, `reject_draft`,
  `draft_event`, `draft_event_settings` and `draft_event_status` (§28.5f), `draft_pistes`,
  `draft_piste_rename`, `draft_piste_delete` and `draft_venue_link` (§28.5g),
  `draft_tournament_status`, `draft_tournament_settings` and `draft_tournament_delete` (§28.5h), and
  `draft_people`, `draft_registrations` and `draft_unregistrations` (§28.5i),
  `draft_pool_round_prepare` and `draft_pool_round_draw` (§28.5j), and `draft_referee_roster`,
  `draft_pool_crew`, `draft_auto_assign_referees`, `draft_referee_lock` and `draft_referee_unlock`
  (§28.5k), and `draft_teams`, `draft_team_delete`, `draft_team_draw`, `draft_team_out`,
  `draft_team_back` and `draft_team_ratings_refresh` (§28.5l); the last twenty-six are
  `DRAFT_ANNOTATIONS` too (a delete draft deletes nothing: Apply does).

The races, named (`draft-gate.ts:11-18`):

- **The gate vs the save.** The gate and `createDraftFromAction` each ask the admin bar. An admin
  removed between the two gets the generic failure, not the admin refusal. Accepted.
- **The save vs Apply.** A draft can go stale before Apply: the slug is taken, Pools are made,
  the weapon leaves the catalogue, the board fills a piste the draft places a bout on, or the
  entrants still in that a bracket draft was checked against change. Apply asks each again. A busy
  piste refuses the Apply before any bout moves, and the draft stays `ready`
  (`assertPlacementsFit`, §26.4). The others fail inside Apply. The page shows the refusal once,
  as Apply answers it, and never the draft's stored `error`. The draft reads `failed` and stays
  closed (ruling 997, `markApplyFailed`).

**Apply and reject in the chat** (rulings 1045, 1045b; `tools/apply-draft.ts`,
`MCP_SERVER_VERSION` `1.9.0`). `apply_draft` and `reject_draft` take nothing but the
`confirmation` a draft tool answered.

- **The confirmation** (`write-confirmation.ts`) is the referee swap's sealed token (§28.5c) with
  a `kind`: `'referee'` (the swap) or `'draft'` (`draftId`, `eventId`, `updatedAt`). It opens only
  for its own kind, person and app, within ten minutes. A bad, expired or foreign token answers
  one sentence: "This confirmation is not valid any more. Ask for the draft again."
- **The order:** maintenance first, before the token is opened; the token; the app's name (before
  the write window); then, one Claude write per Event at a time (`runOnePerEvent`): the Event read
  again by id through the public Event gate (`readableEventById`; gone or hidden = the token
  sentence; over or archived refuses, because `applyDraft` reads no Event status); then
  `applyDraft` or `updateDraft(…, { status: 'rejected' }, …)`. `apply_draft` reads the draft's words
  before it applies, so a failed read after the write cannot report a made change as a failure,
  and answers `{ result: 'Done', draft }`, with a `report` for a draft that writes several things one by
  one, tells people, or deals after the yes (`REPORTING_KINDS`, `draft-report.ts`), and a `note` for a Team
  draw whose teams could not be read back; `reject_draft` answers
  `{ result: 'Rejected' }`.
- **As shown, or not at all.** Both pass `expectedUpdatedAt`: the draft engine refuses a draft
  changed since it was shown before any claim (`draft_closed`, "This draft changed since it was
  shown. Show it again."), and the reject's write also matches `updated_at`. The page's own Apply
  and Reject pass nothing and behave as before.
- **The audit rows name the app.** The applied row and the rejected row carry `via: 'mcp'`,
  `clientId` and `clientName` (`auditExtra`, the same option on `applyDraft` and `updateDraft`).
  The fixed fields come last, so an extra field cannot overwrite them. The page passes no extra:
  its rows are as before.
- **Refusals are an allow-list.** `draft_closed`, `schedule_collision`, `event_changed` (§28.5f),
  the Event Publish button's `event_status_changed` (§5.5), and `lice_name_taken` and `lice_has_started_bouts` (§28.5g) pass in their own words at any time, for any draft, named by the body's `code` or its `reason` (review M1: only the message passes);
  a kind's own codes pass only for a draft of that kind (`KIND_CONFLICTS`): the Tournament Publish button's `tournament_status_changed` (§5.5) for a Tournament status draft only, the settings codes for a settings draft, `pools_changed_meanwhile`, `pool_phase_exists` and `later_round_drawn` for a Generate Pools draft and `bracket_changed_meanwhile` and `bracket_exists` for a Generate Bracket draft (nothing was written, §11quater.1), the delete's two rules for a delete (§28.5h), a registrations draft's two for it and a removal draft's three for it (§28.5i), and a pool round's
  codes for its two drafts (§28.5j: `round_already_drawn` and `round_changed_meanwhile` for a
  prepare; the five of ruling 1062.9 for a draw), and the referee drafts' (§28.5k: `referee_board_locked`
  for the list, a Pool and auto-assign, `referee_has_refereed` for the list, `referee_pool_changed` for a
  Pool), and the team drafts' (§28.5l: `teams_over` and `teams_changed_meanwhile` for each, and
  `team_out_stopped` and `team_back_stopped` for a team taken out or brought back);
  after the claim, each refuses before any write. The engine's `onClaimed` hook tells before the claim from after it.
  - Before the claim, a 400 passes ("MyClash cannot apply this draft: …") only when its words hold
    no uuid (`containsUuidShape`, `common/uuid-shape.ts`). It is mostly the draft's own check, but
    a schedule draft reaches the placement owner there (`assertPlacementsFit`), and an owner's
    words can name an id (`phases.service.ts`, `registration-authz.ts`). A 400 with an id is the
    generic failure. A 403 is the admin sentence.
  - After the claim, every other throw is an Apply that stopped part-way: some actions may have
    run, and the engine marked the draft `failed` for good (ruling 997). The answer says so, with
    no id: "Apply stopped before it finished. Part of it may have run, so this draft cannot be
    applied again. Check the Event in MyClash, then ask for a new draft." The cause goes to the log
    (`logFailure`, as a tool's failure does).
  - `reject_draft` passes only `draft_closed` and the 403.
- **Supersede.** A new Claude draft, once saved and `ready`, marks rejected the same person's older
  open `source: 'mcp'` drafts of the same draft type at that Event, itself excluded by id; for a
  Tournament's own types, of the same Tournament only (§28.5h). Each gets
  an audit row (`reason: 'superseded'`, and the app, as the save's). So an expired confirmation
  never leaves an appliable stale draft behind. A draft that fails its shape check, or a save that
  fails, gives the person nothing to answer, so it leaves the older drafts open. The race accepted:
  two saves of one type by one person at once each save, then each may reject the other; a "yes"
  to a rejected one refuses as closed, and the person asks again.
- **Annotations:** `apply_draft` is `destructiveHint: true`, `reject_draft` `false`; both
  `readOnlyHint: false`, so read-only mode refuses them (ruling 985).

### 28.5e The help tools (S2)

An organiser asks Claude about MyClash itself: "can I run Pools of 8, then the top 4 of each Pool
in a second round?", "which rulesets can I use at the Lyon Open?". Three read-only tools answer
from the rules MyClash checks, so the answer cannot drift from the app (design
`docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S2, rulings 1047, 1050). Code:
`modules/mcp/tools/help-tools.ts` registers them; S2 raised `MCP_SERVER_VERSION` to `1.10.0`.

| Tool              | Input                       | Answers                                                                                                                             | Owner                                                                                                               |
| ----------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `myclash_formats` | none                        | the six format cards (id, English name, start, pool rounds, ending, `team`), starts, endings, the choices of a save, sizes, `guide` | `FORMAT_CARDS`, `TEAM_CARDS`, `POOL_SIZES`, `BRACKET_SIZE_CHOICES`; `formatChoices` (`events/tournament-format.ts`) |
| `check_format`    | `format`, `team` (optional) | `runs`, `card` (or `custom`), `issues` in words                                                                                     | `tournamentFormatSchema` and `teamFormatIssue`                                                                      |
| `list_rulesets`   | `event` (slug, optional)    | each ruleset's `code`, `version`, `label`, `custom`; `guide`                                                                        | `SelectableRulesetsService` (`builtIns`, `listForOrganization`)                                                     |

The rules:

- **No person, no Event bar for the format tools.** They read no database and answer any
  signed-in person.
- **A card's name is the Format step's English title**, read from the `organizer` messages by the
  card's id (`two-rounds-single` → `twoRoundsSingle`), the keys `format-card-words.ts` reads.
- **The choices come from the save's schema.** The pool rounds, the ranking cards, how Fighters go
  on (`cutKinds`) and the Lower level's ways back are read off `tournamentFormatSchema`
  (`formatChoices`), so a choice the save refuses is never offered.
- **`check_format` runs the save's own schema.** `tournamentFormatSchema.safeParse` gives the cut
  count's sentence and, through its refinement, each `formatIssues` rule in `RULE_MESSAGES`' words.
  With `team`, the team rule adds `TEAM_FORMAT_REFUSAL` (`events/tournament-kind.ts`), the sentence
  a save refuses with. The tool's input (`checkFormatInput`) is the schema's shape without the
  refinement and without the bounds of its counts (`goOn`, `lower`, `seats`; the save's schema owns their limits):
  a broken rule or a count out of bounds reaches the tool, which says it; a wrong type is the SDK's
  refusal, as for every tool. The schema says a count's bound in zod's own sentence, so the tool
  says it in words, the bound read off the issue ("The number who go on after a round is at least
  2."). `CheckFormatInputIsTheContract` pins the input to the stored shape, so a field or a way
  back the save gains stops the compile.
- **`check_format` checks the format, not a Tournament.** Saving a format that runs can still be
  refused by what the Tournament already holds (`formatColumnOfSave`): a phase the format would
  drop, a round already drawn, a ranking card settled, an ended Tournament. The tool's description
  says so.
- **`list_rulesets` without an Event** lists the built-ins, the latest version of each: the one
  owner `builtIns`, which `GET /rulesets` and `listForOrganization` also read. **With an Event**:
  the Event through the public Event gate (a hidden one is unknown), then the bar of
  `GET /rulesets/for-event/:eventId`, an admin of the Event's club (`assertCanManageEvent`, role
  `admin`). Below it, one sentence: "Only the organisation's admins can see the rulesets of
  (Event)." Only a `ForbiddenException` is that refusal; a failed read is the generic failure. Then
  `listForOrganization`, with the platform drafts `draftsOfferedTo` offers, as the route. Four
  named fields leave (`code`, `version`, `label`, `custom`), nothing else: a summary holds no id
  today, and a field it gains later stays out until the tool names it.
- **The guide is an address, not its text.** The organiser guide lives in the marketing site, so
  the API does not read it. `guideOf` (`tools/guide-address.ts`) answers
  `https://${DOMAIN}/guide/<page>` (French, the site's root) and `https://${DOMAIN}/en/guide/<page>`,
  no trailing slash (`trailingSlash: 'never'`). With no `DOMAIN` the `guide` key is left out and
  the tool still answers. `guide-address.test.ts` pins each named page (`formats`, `rulesets`) to
  its two files under `apps/web-marketing/src/content/guide/`; `gates-select.sh` lists it as a
  reader of that folder.

### 28.5f The Event from Claude (S3)

An organiser says "create the Lyon Open, 13-14 February 2027 in Lyon". Claude shows the Event in
words and asks. A "yes" creates it as a draft Event, not public yet. Later "move it to the 20th"
or "make it a club Event" is a settings draft, and "publish it" a status draft. Every change waits
for the person's "yes" (rulings 1049, 1050, 1052; design
`docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S3). Code: `modules/mcp/tools/draft-event.ts`,
`create-drafted-event.ts` and `event-drafts.ts`; the checks of the two Event kinds live in the draft
engine, `organizer-ai-assistant/event-actions.ts`. S3 raised `MCP_SERVER_VERSION` to `1.11.0`.

| Tool                   | Input                                                                                                                                                                                                         | Saves                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `draft_event`          | `name` (trimmed, 2 to 200), `startDate`, `endDate`; optional `club` (name or web address), `slug`, `city` (1 to 100), `country` (two capital letters), `timezone` (IANA), `kind` (`standard`, `club`, `test`) | nothing: the Event travels in an `'event'` confirmation |
| `draft_event_settings` | `event` (slug) and one or more of `name`, `startDate`, `endDate`, `city`, `country` (null clears either), `timezone`, `kind`, `photoMode`                                                                     | one `update_event` (type `event_settings`)              |
| `draft_event_status`   | `event` (slug), `status`                                                                                                                                                                                      | one `set_event_status` (type `event_status`)            |

**`draft_event`: no draft, a sealed Event.** A draft belongs to an Event, and there is none yet.
So the tool saves nothing. It answers `{ event, confirmation, expiresAt }`: the Event in words
(name, web address, dates, city, country, time zone, kind, status `draft`, and the club's name),
with every default resolved. The confirmation (`write-confirmation.ts`) is a third kind beside
`'referee'` and `'draft'`: `'event'` seals the create's validated fields and the club's id
(`orgId`), which the person never sees. It opens only for its own person and app, within ten
minutes. The order:

1. Maintenance (`maintenanceRefusal`), before any read.
2. The club. The person's clubs where they are an admin or owner (`organization_members`,
   `rolesAtLeast('admin')`, the bar of every Claude change, call R). None: "Only a club's admins
   can create an Event, and you are an admin of none." One: that club. Several: `club` is needed,
   else "Which club? You are an admin of …" with their names. `club` matches a club's web address,
   or its name case- and accent-blind (`fold`). When two of the person's clubs fold to the same
   name, the name picks neither: "Which club?" with each name and web address.
3. The web address: the one given, else the name's (`eventSlugFromName`, the new-Event form's
   owner). A name that makes fewer than 2 characters asks for a `slug`.
4. The create's own schema (`createEventSchema`), the dates' order (`END_BEFORE_START`), and the
   address free in all of MyClash (`eventSlugTaken`, ruling 1052). A taken address answers the
   create's own refusal with its suggestion (`eventSlugTakenRefusal`), and names no other Event.

**The city takes 100 characters through Claude** (`CHAT_CITY_MAX`), not the create's 500. The
confirmation's cap is 4096 characters (`confirmation`, `mcp-answer.ts:71`), and in its JSON one control
character takes six bytes (`\u0001`): 500 of them beside a name of 200 would pass it. A test seals
that worst case. A longer city is typed in MyClash.

**`apply_draft` with an `'event'` confirmation** (`create-drafted-event.ts`). One apply tool
serves Claude: `openDraftToken` opens `'draft'` or `'event'`, maintenance first. Then:

- The app's name (`appName`), before the write window.
- One create per web address at a time: `runOnePerEvent` keyed `event-slug:<slug>`, a prefix no
  Event id has. Two yeses to one confirmation make one Event; the second finds the address taken.
- `EventsService.createEvent`, which asks the admin bar again, the address free and the dates'
  order. The Event is created with status `draft`.
- One audit row through `insertAuditLog`: `event.created`, with `via: 'mcp'`, `clientId`,
  `clientName` and the slug. A failed audit write is logged, and the Event is still answered as
  created.
- The answer: `{ result: 'Created', event }`, the Event in words.

The refusals: a 403 is "Only the club's admins can create an Event there, and you are not one."
A 409 `event_slug_taken` (review M4) answers `{ result: 'Already created', event }` only when the
Event at that address is this same create: the same club, `created_by_user_id` the caller, the
same name and dates. Any other Event there (another club's, or one made in between by someone
else) gets the address refusal with its suggestion. A 400 whose words hold no id passes: "MyClash
cannot create this Event: …", with one period at its end. Anything else is the generic failure.

**`reject_draft` with an `'event'` confirmation** writes nothing: `{ result: 'Rejected', note:
'Nothing was saved: the Event was not created.' }`.

The races, named (`create-drafted-event.ts`'s header):

- **An `'event'` confirmation is not single-use.** If the new Event moves to another web address,
  or is deleted, within the ten minutes, a second apply with the same token finds the address free
  and creates a second Event. Accepted.
- **An Event renamed or re-dated between the yes and a replay** is no longer "the same create":
  the replay reads "address taken" about the person's own Event. Accepted.

**`draft_event_settings` and `draft_event_status`** are draft tools of §28.5d: the same gate
(maintenance; the Event by slug through the public Event gate; an admin or owner of its club; an
Event that is over refuses), the same `saveDraft`, the same `'draft'` confirmation, `apply_draft`,
`reject_draft` and supersede. Their kinds are Claude's own draft types (§26.4, migration `0331`):
`event_settings` (action `update_event`) and `event_status` (action `set_event_status`). The
in-app form never offers them, and the engine refuses them to any source but `mcp`.

- **The checks live in the engine** (review M1). A draft's actions can be edited (the PATCH of a
  draft), so the tools ask the engine's own checks (`eventActionFaults`, `eventActionMisfit`), and
  the engine asks them again at the save, at an edit, before Apply's claim and just before the
  write.
- **Settings.** Name, dates, city, country, time zone, kind and photo mode, through the Event
  edit's own schema (`eventSettingsSchema`, `updateEventSchema` picked, strict). Never the status,
  archived, the logo, the AI cap or the web address: those are changed in MyClash. The tool reads
  the Event now (`readEventNow`) and keeps only the settings that change (none: "(Event) already
  has these settings: nothing to change."). The dates' order is asked against the date the Event
  keeps. A kind change between rated and unrated says so (`recomputesLeagues`): the league
  rankings are recomputed.
- **Status: draft ↔ published only** (review B1). The rule is the Event page's switch,
  `statusToggle` (`packages/types`): a draft Event is published, a published one is put back
  to draft, nothing else. Asked to start, complete or archive, the tool refuses: "Claude only
  publishes an Event or puts it back to draft. Starting, completing or archiving an Event: do that
  in MyClash." Completing closes every Tournament still open, and archiving locks the Event.
- **As shown, the announcement included** (review M3). Each action stores the value it was drafted
  against (`before`): each changed setting's, or the status. A publish stores `announces`: whether
  it tells the club's followers (`announcesOnPublish` of the Event's kind, and no
  `first_published_at` yet). A test or club Event, or a second publish, tells nobody. The words are
  the stored values, before → after, so the history still reads after a later change. Apply
  refuses when the Event no longer holds what was shown: a changed setting, another status, or
  another announcement is a 409 `event_changed`, "The Event changed since this draft was shown.
  Ask for a new one."; an Event that has started or ended since is the rule's 400. The draft stays
  open. Found at the write, after the claim, either is "The Event changed while this draft was
  being applied; nothing was changed. Ask for a new draft." (409 `event_changed`): the draft is
  closed `failed`, and its one action never ran (an Event draft holds one, `ONE_EVENT_ACTION`).
- **Apply writes through the owners**: `updateEvent` with only the draft's settings,
  `publishEvent` (its first-publish announcement) or `unpublishEvent`. Each asks the admin bar.
  The race between Apply's read and that write: Publish and Unpublish write only from the status
  they move from (§5.5), so an Event that started in between refuses with 409
  `event_status_changed` and nothing is written; `apply_draft` passes its words. For the settings
  it is the last writer's, as two organisers saving the settings form at once
  (`event-actions.ts`'s header).

### 28.5g Pistes and venues from Claude (S4)

Marie tells Claude "add four pistes: Piste 1 to Piste 4, Piste 1 in red", later "rename Piste 4
to Finals piste", "delete Piste 3" and "use our venue Gymnase Jean Moulin". Each is a draft in
words with a confirmation (§28.5d), and nothing changes before her "yes" (rulings 1049, 1050,
1057; design `docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S4). Code:
`modules/mcp/tools/lice-drafts.ts` and `venue-drafts.ts`; the checks live in the draft engine
(§26.4), `organizer-ai-assistant/lice-actions.ts`. `event_info` lists the Event's pistes by name,
in the board's order (`sort_order`, then `id`), so Claude can name one (ruling 1057 choice 7). S4
raised `MCP_SERVER_VERSION` to `1.12.0`.

| Tool                 | Input (`event` is a slug)                                    | Saves                                                                               |
| -------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `draft_pistes`       | `event`, `pistes`: 1 to 50 of `{ name, color? }` (`#rrggbb`) | one `create_lices` (type `lices_add`)                                               |
| `draft_piste_rename` | `event`, `piste` (its whole name), `name`                    | one `rename_lice` (type `lice_rename`): the piste, its name then, the new name      |
| `draft_piste_delete` | `event`, `piste` (its whole name)                            | one `delete_lice` (type `lice_delete`): the piste, its name, `bouts`, `staffLogins` |
| `draft_venue_link`   | `event`, `venue` (one of the club's venues, by name)         | one `link_venue` (type `venue_link`): the venue, its name, the pistes it copies     |

- **One owner of a piste by name** (`lices/lice-by-name.ts`, review M2). Two names are one when
  `fold(name.trim())` matches: case, accents and the spaces around them ignored. A piste is found
  by its whole name, never a part of one; none lists the Event's pistes. The schedule draft uses
  it too, but its words name a piste bare, so it never picks one by its venue: two of one name
  refuse (review m-4). The rename and the delete tell two pistes of one name made in MyClash
  apart by their venue (`byVenue`: "Piste 1 (Gymnase Jean Moulin)", "Piste 1 (no venue)"); two
  of one name in one venue refuse, naming the limit. A stored piste or venue name that holds an
  id is never worded ("a piste with no readable name"), nor is the person's text that holds one
  (review m-3).
- **Claude never makes two pistes of one name** (ruling 1057 choice 2, review M3). An add refuses
  a name the Event has or one given twice; a rename refuses a name another piste has; a venue
  link refuses copies named as a piste of the Event or as each other, naming them ("rename Piste
  1 first"). MyClash's own forms are unchanged.
- **The checks, as shown.** Each draft stores what it was shown: the names (`create_lices`), the
  piste's name then (`rename_lice`, `delete_lice`), what a delete reaches (`delete_lice`: the
  bouts neither voided nor fought, which lose their piste, and the scoring logins given it, which
  lose it; review B1: a Workshop session has no piste), and the pistes a link copies
  (`link_venue`). Apply reads the Event before its claim and again at the write. A piste gone,
  another Event's or renamed, a count or a copy list changed, or a copy that now clashes is
  `event_changed`. A name taken since is 409 `lice_name_taken` before the claim; a fought bout on
  the piste is 409 `lice_has_started_bouts`, the owner's own refusal (§5.4bis). The page words
  both codes in EN and FR (`applyFailureMessage`), and `apply_draft` passes them in their words
  (`OUR_CONFLICTS`). An owner's 404 after any piste kind's claim (the Event, piste or venue
  deleted since) names it by its id, so Apply says it as `event_changed` instead, in one place
  (`applyRowAction`, review m-1). The tools' refusals say a stored name only through
  `plainText`, and echo what the person asked only when it holds no id.
- **The tools refuse first.** `draft_piste_delete` refuses a piste with a fought bout in words
  before any draft. `draft_venue_link` refuses a venue already linked when it has nothing left to
  copy (review m4), and clashing copies by name. A rename or a delete takes one piste at a time:
  a new draft of its kind replaces the one not applied (m2). The words of a rename and a delete
  say that a piste screen open on the piste stops showing it: the public piste screen finds its
  piste by the name in its address (m1).
- **Ruling 1057's choices.** A link goes through `VenuesService.ensureEventVenueLinked`, which
  adds one venue and never removes; the whole-set reconcile (`setEventVenues`) would delete the
  pistes of a venue another save linked meanwhile (choice 1). What a link copies is the venues
  module's one rule, `venueCopies`, which `seedLices` copies by (review m3). An add is one insert,
  `LicesService.createMany`, at most 50 pistes, after the Event's last one (choice 6). Unlinking a
  venue, and a piste's venue, area, place label or order, stay in MyClash.
- **The races, named.** Two adds at once can share sort orders (`createMany`). A rename between
  Apply's last check and the write is the last writer's. A bout started between Apply's check and
  the owner's is refused by the owner; one started between the owner's check and its delete loses
  its piste (`LicesService.delete`). A piste named as a copy, added between a link's last check
  and its write, makes two pistes of one name, as two organisers saving at once would. Two
  Applies at once (the draft page and Claude, or two admins) can both pass the name check and
  write the same name: the database holds no unique piste name, so Claude's one-name rule is
  best-effort (review m-2).

### 28.5h Tournaments from Claude (S5)

Marie tells Claude "publish the Longsword Open": until then it is a hidden draft, also on a
published Event, and nobody can register. It is a draft in words with a confirmation (§28.5d), and
nothing changes before her "yes" (rulings 1049, 1050, 1058, 1059; design
`docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S5). S5a built the status draft and
the read; S5b a new Tournament's every setting and a Tournament's settings; S5c its delete. Code:
`modules/mcp/tools/tournament-drafts.ts`; the checks live in the draft engine (§26.4),
`organizer-ai-assistant/tournament-status-action.ts`.
S5a raised `MCP_SERVER_VERSION` to `1.13.0`, S5b to `1.14.0`.

| Tool                        | Input (`event`, `tournament` are slugs)                                     | Saves                                                                                                                                 |
| --------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `draft_tournament_status`   | `event`, `tournament`, `status` (`published` or `draft`; any other refuses) | one `set_tournament_status` (type `tournament_status`): the Tournament, its name, the status, `before`, `eventPublic`                 |
| `draft_tournament_settings` | `event`, `tournament`, the settings that change (below)                     | one `update_tournament` (type `tournament_settings`): the Tournament, its name, `changes`, `before`, `clears`, `rulesReset`, `mayEnd` |
| `draft_tournament_delete`   | `event`, `tournament`                                                       | one `delete_tournament` (type `tournament_delete`): the Tournament, its name, `registrations`, `teams`, `bouts` (below)               |

- **Only draft ↔ published** (ruling 1058). The rule is the switch's own (`statusToggle`, §5.5),
  asked at the tool, at the save and at every edit (the draft check), before Apply's claim and at
  its write. Starting, completing and archiving a Tournament stay in MyClash: the tool refuses them
  in words ("do that in MyClash"), and a Tournament already in the status asked.
- **The Tournament by its web address** (`readableTournamentIn`): the gate's admin is a club
  member, so a draft Tournament is found. One gone between the two reads is unknown.
- **The checks, as shown.** The action stores the Tournament's name and the status it had
  (`before`). Apply reads the Tournament before its claim and again at the write. One gone,
  another Event's, renamed, or switched in between is `event_changed`; one started or ended since
  is the owner's own 409 `tournament_status_changed` with its status now (`statusChangedBody`),
  which the page words in EN and FR and `apply_draft` passes. After the claim any misfit is
  `event_changed` in Apply's words. Apply writes through `publishTournament` or
  `unpublishTournament`, which hold to the same rule at their write (§5.5): a Tournament that
  starts between Apply's last check and the write is refused there, and nothing is written.
- **The words** say where the Tournament shows: on the Event's public page; on a draft or test
  Event, "once the Event is published" (`eventPublic`, stored when drafted, by `isPublicEvent`);
  back to draft, it leaves the public page. `eventPublic` is never compared at Apply: Marie may
  publish the Event between the draft and her yes, and the words then came true.
- **One draft per Tournament** (review M4). A new draft of a Tournament's own types
  (`tournament_settings`, `tournament_delete`, `tournament_status`) supersedes only the older
  draft of the same Tournament (`tournament_id`), so "publish the Longsword Open and the Sabre
  Open" keeps two drafts. Its description says so (`TOURNAMENT_DRAFT_NEXT`).
- **`event_info` says each Tournament's settings** (ruling 1059.8), for every reader of the
  list: its status, `kind` and `teamSize`, `format` (the card's name through `cardName`, or
  Custom, and its start, pool rounds, ending, Pool and bracket sizes; null when
  the stored format cannot be read, ruling 69), its ruleset code and version (as the registry
  names it, `normalizeRulesetVersion`), `maxEntrants`, `maxWaitlist` and colour. Names and values
  only, never an id: a name that holds one is `null` (`plainText`), and the Tournament is still
  listed by its slug. The list is
  `listTournaments`': a club member sees the draft Tournaments too (rulings 81-83). The format's
  words have one owner, `events/format-info.ts` (`storedFormatInfo`, `cardName`), which Claude's
  Tournament drafts word their format with too.

**A new Tournament with every setting (S5b, ruling 1059.1).** `draft_tournament`
(`tools/draft-tournament.ts`) takes, beside its name, slug, weapon and ruleset: `rulesetVersion`,
`format` (a card when text, a whole format in `check_format`'s shape when an object), `team`
(`{ size, blindLineUp? }`), `maxEntrants`, `maxWaitlist` and `color` (Create Tournament's own
bounds). It refuses in words before any draft: a format a save refuses (`checkFormat`, the save's
schema and `formatIssues`, with a team's own rule), a slug the Event has, a weapon not in the
catalogue, a ruleset or version the club cannot use (`usableRulesetVersion`, which also gives the
version as the registry names it), then the draft check's own words. The action holds every
setting by Create Tournament's names (`maxEntrants` is `maxParticipants`, the team size
`teamDefaultSize`). ONE builder makes Create Tournament's request from an action
(`organizer-ai-assistant/tournament-create-action.ts`): the draft check, at the save and at every
edit of the actions, parses it with `createTournamentSchema` and `assertFitsKind`, and Apply
passes what that parse answers. Review M6: only a draft whose `source` is `mcp` is read for the
whole set; a draft of the chat or the form is read for its five fields (name, slug, weapon,
ruleset, a card), so a stray cap its model wrote is neither applied nor shown, and a whole format
there is refused. The chat's `ACTION_CONTRACT` is a subset, and says so. Since S5b the in-app
chat's drafts are checked against Create Tournament's schema too (a slug "Sabre Open" saves the
draft failed, in the schema's words); the chat's `create_tournament` tool tells its model the slug
rule (`organizer-chat.tools.ts`). The words say every
setting (`tournament-namers.ts`; the format by its parts and sizes, `FormatInfo`), and the page
says them in EN and FR (`tournament-draft-parts.ts`).

**A Tournament's settings (S5b, ruling 1059.4).** `draft_tournament_settings`
(`tools/tournament-settings-draft.ts`) takes the Tournament's slug and only the settings that
change: `name`, `weapon`, `ruleset`, `rulesetVersion`, `format` (a card on the format now, or a
whole format), `maxEntrants`, `maxWaitlist`, `color` (null clears a cap, the weapon or the colour),
`kind` and `teamSize`. Never the status (its own tool), the logo, the scoring and lock settings,
the penalties, the forfeit rules, the team rules, the seat weapons or the Armoury. The action
(`update_tournament`, type `tournament_settings`,
`organizer-ai-assistant/tournament-settings-action.ts`) holds the Tournament's name, `changes` by
the save's names, `before` (each changed setting's value then, S3's as-shown model) and the words
of what follows. A setting already as asked is no change (a format by the save's own equality,
`sameFormat`, exported from `formatColumnOfSave`); nothing to change refuses.

- **The owner is the pre-check, the trigger is final (review M2).** `updateTournament` takes
  `{ checkOnly: true }`: every check up to `writeTournamentSave`, then null, with no write and no
  follow-up (the format's settle, the restamp). The tool asks it before it drafts, and Apply
  before its claim and again at the write (`tournament-settings-checks.ts`, `settingsMisfit`).
  Before it, a ruleset move of a Tournament that started is asked through the clock
  (`clockLocks(tournamentClockOf(…))`): 409 `tournament_started_ruleset`, so the save's 403
  never reaches the person (review M3). The refusals only a trigger makes are asked through the
  owner's reads: a change of kind once it holds an entrant (`countTournamentEntrants`) or has a
  phase, a switch to team while a League link is requested or approved (0288's
  `league_link_blocks_team`, read by the trigger's own rule), and a format of fewer pool rounds
  than exist (each the trigger's own 409, `kindTriggerRefusal`).
- **The owner's refusals keep their code and words (review M1).** A 409 or a coded 400 of the
  save is `{ conflict: { code: code ?? reason, message } }`, never the rest of its body (a
  `phaseId`); an uncoded 400 (a ruleset or a weapon retired since) and a 404 are "not as shown".
  `apply_draft` passes each by its code, for a draft that holds `update_tournament` only
  (`KIND_CONFLICTS`: each Tournament kind's codes pass for that kind; another kind's owner
  saying one is the generic failure); the page words them as the settings
  screen does (`kindRefusal`, which also reads the trigger codes by `code`; `rulesChangeRefusal`),
  and `tournament_started_ruleset` with its own words (EN, FR).
- **Before the claim**, the Tournament gone, another Event's, renamed, or any changed setting
  moved since it was drafted is `event_changed`. **Apply** saves through `updateTournament` with
  only the changes, in ONE update: a trigger refusing it (a Registration landed after the last
  check) wrote nothing, and `apply_draft` passes it in its own words; the draft closes failed.
- **The words** say each setting before → after (`event_info`'s names), what a change of kind
  clears that the Tournament holds (`clearsOf`, from the save's own `kindColumnsOfSave`: to team,
  the waiting list and a format a team cannot run; to individual, the team size, line-up, team
  rules, seat weapons and Armoury), that the match rules go back to the new ruleset's on a move
  to another code or to a club ruleset's other version (`rulesReset`; a built-in's other version
  keeps them, any registered version, by the save's own predicate `moveKeepsRules` through
  `EventsService.moveKeepsRules`), and that a format change may end the Tournament (`mayEnd`: its
  ending dropped while the phase of its new last part exists, ruling 81; whether that part is
  over is the save's own follow-up). A change that drops a phase the Tournament has is refused
  (`format_drops_phase`).

**A Tournament's delete (S5c, ruling 1059.6).** `draft_tournament_delete` (`tools/tournament-drafts.ts`)
takes the Tournament's slug. The action (`delete_tournament`, type `tournament_delete`,
`organizer-ai-assistant/tournament-delete-action.ts`) holds the Tournament's name and what goes
with it, as counted when drafted by ONE read the tool and Apply share (`tournamentReach`): its
registrations (every status, the waiting list and the withdrawn too), its teams and its bouts
(every bout of its phases). The database deletes those by cascade (`registrations`, `teams` and
`phases` → `matches`, ON DELETE CASCADE); the words name these three only.

- **The Delete button's rules, asked first (review M3).** The owner (`deleteTournament`) refuses a
  Tournament that is running, completed or archived, and one where a bout has left `scheduled`, a
  voided one included. Its one predicate is `events/tournament-delete-rules.ts`
  (`tournamentDeleteRefusal`, `hasRecordedResults`), which the owner, the tool and Apply before its
  claim ask. The tool refuses in words; before the claim Apply refuses with 409s of ours,
  `tournament_started` and `tournament_has_results` (no id), which `apply_draft` passes
  (`KIND_CONFLICTS`, for a delete draft only) and the page words in EN and FR (`applyFailureMessage`). The owner's own 403
  would read as the admin bar's "only admins" (`adminRefusal`).
- **As shown.** Before the claim, the Tournament gone, another Event's, renamed, or any of the
  three counts changed since it was drafted is `event_changed`. After the claim any misfit is
  `event_changed` in Apply's words, and the draft closes failed with nothing written.
- **Apply** deletes through `deleteTournament`, one statement after its checks. The owner's 403 of
  a rule now names it by `code` (`tournamentDeleteForbidden`; its words are unchanged, and the
  Tournaments page shows them): a Tournament or a bout that starts between Apply's last check and
  the owner's is said as the same coded 409, never "only admins", and nothing was written. The
  owner asks the admin bar first, then its rule, so a caller who is not an admin never learns a
  Tournament's status or that it has results; its delete writes only from a planning status
  (`.in('status', PLANNING_STATUSES)`), and a delete that matched no row (the Tournament started
  since its rule was asked) is the same 403 `tournament_started`. One window stays open: a bout
  that STARTS between the owner's `hasRecordedResults` and its delete is deleted with its
  exchanges; closing it needs a trigger or a database function, not this slice. The race, named:
  a registration, a team or a bout that lands between Apply's count and the owner's delete is
  deleted with the Tournament, without a word; nothing counts again in between. A Tournament
  deleted in between is the owner's 404, "the Event changed"; one deleted between the owner's read
  and its delete matches no row and answers the 403 `tournament_started` (no second read, by
  choice).
- **The words** (`readableDeleteTournament`, `tournament-namers.ts`; the page's
  `tournament-draft-parts.ts`): "Delete Sabre Open", then each count that is not 0, in its one or
  many words ("24 registrations are deleted with it", "1 team is deleted with it"; EN, FR).

### 28.5i People from Claude (S6)

Marie pastes 24 fighters into Claude, some with an email address, and says "add them to the Lyon
Open". It is a draft in words with a confirmation (§28.5d), and nothing changes before her "yes"
(rulings 1049, 1050, 1053, 1060, 1061; design
`docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S6). Later she asks "who is on the
Event but in no Tournament?", and says "register them in the Longsword Open", or "take Jean Martin out
of it". Code: `modules/mcp/tools/people-drafts.ts`, `registration-drafts.ts`,
`registration-removal-drafts.ts` and `event-people.ts`; the checks live in the draft engine (§26.4),
`organizer-ai-assistant/people-add-action.ts`, `registrations-add-action.ts` and
`registrations-remove-action.ts`, and who is added or skipped in `persons/people-preview.ts` (§12.8).
S6a raised `MCP_SERVER_VERSION` to `1.15.0`, S6b to `1.16.0`.

| Tool           | Input (`event`, `tournament` are slugs)                                                       | Does                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `draft_people` | `event`, `people`: 1 to 300 of `{ givenName, familyName, club?, hemaRatingsId?, email? }`     | saves one `add_people` (type `people_add`): the people to add, who is skipped and why, the clubs to say         |
| `event_people` | `event`, and when wanted `tournament`, `search`, `limit` (1 to 300, default 100) and `offset` | reads the roster: each person by name and club, with each Tournament they are in and their status or team there |

`draft_registrations` (S6b; `event` and `tournament` are slugs, `people` is 1 to 300 of
`{ name, club?, seed? }`) saves one `register` (type `registrations_add`): the people to enter in one
Tournament, who is left out and how they stand there already, the places left, whether its Pools are
made and whether its bracket is drawn. `draft_unregistrations` (S6b; the same arguments, `people` is 1
to 20 of `{ name, club? }`) saves one `unregister` (type `registrations_remove`): the people to take out
of one Tournament, and the bouts not yet fought that go with them. Their rules are at the end of this
list.

- **An address goes in and never comes out** (ruling 1053). The action says `hasEmail`; the address
  is in a column of its own (`people_emails`, §26.4). No answer, draft, audit row, log line or
  refusal holds one. The tool asks the draft's checks before it saves, because a refused draft is
  stored whole: a name, a club or an id that holds an at sign is refused by the person's place in
  the list ("person 3"), never quoted.
- **On yes, the address goes on the Event's roster**, as a hand add's does, and on the Fighter
  profile made for somebody new to MyClash. The tool says both. The draft's copy is
  wiped by the yes, a no, a newer list, an erasure, or the daily clean-up after a day with no answer
  (§12.1, "Addresses in a people draft"): two days at most.
- **Who is added** is the import's rule (`importDuplicateReason`): the address decides when there is
  one, else the name. Somebody on the Event already, or given twice, is skipped and named with the
  reason. That rule lets one person in twice: on the roster with no address, in the list with one.
  So a person who is added, but whose name somebody on the Event or earlier in the list has (in any
  order, case or accents, `identity/same-name.ts`), is marked `sameName`. The words say that it may be
  the same person, and the tool tells Claude to ask about each one before the yes.
- **Clubs by the manual add's rule** (ruling 1061.4; `persons/club-by-name.ts`): the same name or the
  exact abbreviation, else a new Club to review. The words name each new Club with the known one it
  looks like, because nobody confirms a Club row by row here. They also name each Club found by its
  abbreviation ("ACL is Amicale du Club Test", `knownClubs`). A club with no letter and no digit ("-")
  is no club (`clubOrNone`), at the preview and at Apply.
- **Apply skips and reports** (ruling 1061.6). It reads the Event again: somebody added by hand since
  is skipped, not refused, and only the Event gone makes the draft misfit. One person's failure at
  the write is reported by name and the rest go on. The answer's `report` (`DraftReport`) is names
  only; Claude reads it out, and the draft page shows it after its own Apply.
- **`event_people` asks the roster page's own bar** (`assertEventMember`: any member of the Event's
  club), after the public Event gate. The public Tournament gate (`isInsider`) asks the same role, so
  a member reads the hidden Tournaments too. A person in a team Tournament has their `team` there,
  and the team's `status` when it is out (`teams.out_status`: withdrawn, disqualified); a
  Registration has its `status` (registered, checked_in, waitlist, withdrawn, disqualified). An empty
  list means "in no Tournament". The roster, the Registrations and the team slots are each read
  whole, page after page by id: one cut short would show a registered person as in none.
  `total` counts before `limit` and `offset`. No address, birth date or id is even read into the
  answer, and a stored name that holds an id or an at sign is null.
- **A person is named whole** (ruling 1061.5; `persons/person-by-name.ts`, the one owner): any order,
  case, accents and spaces (`sameNameKey`), never a part of a name. `club` tells two people of one name
  apart ("no club" for the one who has none); two of one name in one club are registered in MyClash.
  Somebody whose name another person of the Event has is shown with their club everywhere, or with "no
  club" (`club: null`): in the draft, its skips, the page and the report. Every problem of the list is
  one refusal, grouped, with the seeds given twice, so Claude corrects it once; the places are counted
  once every name is one person. The owner says what is wrong, and the tool what to do about it. A text
  that holds an id or an at sign is said by its place in the list.
- **Registering enters nobody twice and moves nobody.** Somebody in the Tournament already is skipped
  and said as they stand (registered, checked in, waiting list, withdrawn, disqualified). A team
  Tournament and one that is over refuse. A seed that somebody in the Tournament has (withdrawn and
  disqualified people apart) is said (`seedTaken`) and taken, as MyClash's own door does. More people
  than places left (`placesOf`, `registrations/places-left.ts`, the one owner) refuse with both numbers:
  nobody is put on the waiting list. When the Pools are made already the words say that these people
  are in no Pool: the Pools page lists them as "Unassigned", and a Pool takes one until its first bout
  is fought. When the bracket is drawn already (its phase exists) the words say that they are in no
  bout of it.
- **Apply of a registrations draft** reads the Tournament by its Event and the people by theirs. The
  Tournament gone, renamed or of teams now, somebody gone or renamed, or with another club than the
  one shown, the Pools made or the bracket drawn since, is `event_changed`. A Tournament over is
  `tournament_over`, and fewer places left than people still to enter `tournament_full`: both 409s of
  ours, before the claim, which the page words in EN and FR. It then writes through
  `RegistrationsService.create`, one by one in the order given. Somebody entered since is skipped.
  Whatever stops one person is in the report by name (`notSaved`; `noPlace` when the last place went
  in between), and the rest go on.
- **Taking people out** is "Unassign from" (`AssignmentsService.forceDeleteRegistration`), asked first
  with `checkOnly` for everybody of the list at once: by the tool, before Apply's claim and at its
  write. People are found by name among those entered in the Tournament, the waiting list and the
  withdrawn included. The action holds how many bouts go with each and in all: a bout two of them
  share is counted once in all. The words say that they leave the Tournament, its Pools and its
  bracket, that those bouts are deleted, that they stay on the Event, and that nobody moves up from
  the waiting list into the Tournament. The tool's text adds that deleting the last unfought bout can
  end the Tournament.
- **Who cannot be taken out** is refused by name, in our words and with no id: somebody who fights or
  referees there in a bout that has started or ended (`registration_has_started_bouts`), whom a forfeit
  names (`registration_in_forfeit`), or one of whose bouts has referees while the referee board is
  locked (`referee_board_locked`). The first two are withdrawn in MyClash instead, and the results
  stay. At Apply the three are 409s before the claim, which the page words in EN and FR. A team
  Tournament and one that has ended refuse at the tool.
- **Apply of a removal draft** reads the Tournament by its Event and the entries by the Tournament
  before it asks the owner anything, because the owner's 404 names the id. The Tournament gone,
  renamed, of teams or over now, somebody who left it or is renamed (or has another club than the one
  shown), or another number of bouts, is `event_changed`. It then takes them out one by one. Whoever
  could not be taken out is `notSaved` in the report; a bout of theirs may be deleted already, and the
  page and `apply_draft` say so.
- **The races, named.** A bout made between the check of a removal and somebody's turn goes with them,
  though the words did not count it. Somebody added by hand after Apply read the roster is added a
  second time, as two imports at once would. Two new people of one new Club in two Applies at once can
  make it twice. An address an Apply already holds when an erasure lands is written after it, as an
  import's is.

### 28.5j Pool rounds from Claude (S7)

On Friday Marie tells Claude "prepare round 2 of the Longsword Open in four Pools"; on Saturday, once
round 1 is over, "draw round 2". Each is a draft in words with a confirmation (§28.5d), and nothing
changes before her "yes" (rulings 1049, 1050, 1062; design
`docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S7). Code:
`modules/mcp/tools/pool-round-drafts.ts`, `pool-round-draw-draft.ts`, `pool-round-ties.ts` and
`pool-round-gate.ts`; the kinds live in the draft engine (§26.4), `organizer-ai-assistant/
pool-round-action.ts`, `pool-round-prepare-action.ts` and `pool-round-draw-action.ts`; the owners'
checks in `phases/pool-rounds/` (§11quater.1, "Pool rounds 2 and 3", "The checks"). S7 raised `MCP_SERVER_VERSION` to `1.17.0`.

| Tool                       | Input (`event`, `tournament` are slugs)                                                                                                                              | Saves                                                |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `draft_pool_round_prepare` | `event`, `tournament`, `round` (2 or 3), at most one of `poolCount` or `targetSize`, `lower` (the Lower Pools' own pair)                                             | one `prepare_pool_round` (type `pool_round_prepare`) |
| `draft_pool_round_draw`    | the same, and `how`, `keepMetApart`, `keepClubsApart`, `goesOn` and `goesOnLower` (1 to 500 of `{ name, club? }`), `again`; a size only for a round not prepared yet | one `draw_pool_round` (type `pool_round_draw`)       |

- **The owner is its own pre-check** (ruling 1062.1). The tool asks `checkPrepareRound` or
  `checkDrawRound` (no write, no database function) and stores what it answered: the Pools by number,
  name, seats and level, who goes on by name and id, and the losses (Pools that go, placed bouts that
  go, referee duties that go with them, new bouts with no time, a later round numbered again). Apply
  reads the Tournament by its Event first (gone, another Event's, renamed or over: "changed", and the
  owner is not asked: the owners ask no role), asks the check again, builds the action with the same
  builder, and compares the two whole, through JSON and whatever the key order (`sameAction`). A
  corrected result, a withdrawal, a tie, another number of Pools, a renamed Fighter, a referee put on a
  Pool that goes, or a Tournament published since refuses as "changed"; the draft stays open.
- **A tie is the person's** (rulings 1062.5, M1, M7). The owner refuses `tie_at_cut` part by part;
  the tool answers with everybody level, the places, the level and the Pool, and tells Claude to ask
  and call again with `goesOn` (the only or Upper level) or `goesOnLower`, the `name` alone and the
  club shown beside it in `club`. Every tie of a part is said in one refusal; a name in no tie refuses;
  two of one name need their club; two that no club tells apart, or a name that cannot be shown, are
  picked in MyClash. The picks are indexed by the tie's own part, as the Pools page's
  (`useTiePicks.ts`). A part answered and the next asked says to give again the names of both lists.
- **A draw again** only with `again` (ruling 1062.6), with the round's `drawnAt` as read, and from the
  choices of the last draw (`drawRecordOf`; at random, only those a correction moves change Pool,
  ruling 1436). A bout of the round started, ended or forfeited refuses at the tool and at Apply: no
  count of bouts to discard is ever sent, and the save refuses an action that holds one. The words say
  that seats changed by hand since are lost. A size is refused for a round that has its Pools.
- **The words** say what is so, and only then: who goes on, per level, in order (a club for a name
  another has; one alone in the Lower level by name, with no Pool); the Pools and their seats; how
  and what is kept apart; the losses; who gets a message (each Fighter of the round before still in
  with an account, a team's members; on a draw again only those it moves; nobody for a Tournament
  the public cannot open, which the action holds); and, when a standing bout may get a name, what
  MyClash does with a referee who now fights at that time (ADR-016, 2026-12-13): taken off within
  seconds, the best free referee put in, the admins told; a duty already started stays and the
  admins are told; a bout with no time only shows in red. The tool's `note` says the same.
- **Refusals in our words** (ruling 1062.9). At the tool, the owner's codes are worded by the tool
  (`roundRefusal`); a few that name no id pass in the owner's words; any other is a failure. At
  Apply, `round_not_over`, `round_already_drawn`, `later_round_drawn`,
  `scored_bouts_would_be_discarded` and `round_changed_meanwhile` pass in our words
  (`ROUND_REFUSALS`, `KIND_CONFLICTS`); every other refusal before the claim is "changed". After the
  claim the write's refusal is reworded the same way (`roundWritten`), and no words say that nothing
  was changed: a draw prepares the round before it can refuse.
- **The races, named.** A result corrected in the milliseconds between Apply's last check and the
  write draws the new field, as on the Pools page; a colleague who prepares the round again in that
  window has the draw fill the Pools as they are then. Who sits in which Pool is drawn at the yes,
  as Generate Pools does: the draft says who goes on, not where. The bouts between people who met
  already, and bouts past their programme block, are said by the Pools page after the draw.

### 28.5k Referees from Claude (S8)

On Friday Marie tells Claude "Paul, Anna and Léo referee; Paul is director; Léo only on Saturday, until
16:00", then "fill the referees", then "Marc is director of Pool 3", then "send it to them". Each is a draft
in words with a confirmation (§28.5d), and nothing changes before her "yes" (rulings 1049, 1050, 1063 to
1072; design `docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S8). Code: the tools in
`modules/mcp/tools/` (`event-referees.ts`, `referee-roster-draft.ts`, `pool-crew-draft.ts`,
`auto-assign-draft.ts`, `referee-lock-drafts.ts`); the kinds in the draft engine (§26.4),
`organizer-ai-assistant/`; the owners in `modules/referees/` (§11quater.2). S8 raised `MCP_SERVER_VERSION`
to `1.18.0`.

| Tool                         | Input (`event`, `tournament` are slugs)                                                                          | Saves                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `event_referees`             | `event`                                                                                                          | nothing: it reads, for the organisation's admins        |
| `draft_referee_roster`       | `event`, `people`: 1 to 60 of `{ name, club?, takeOff?, roles?, days? }`; `days`: `[]` or `{ date, from?, to? }` | one `update_referees` (type `referee_roster`)           |
| `draft_pool_crew`            | `event`, `tournament`, `pool`, `places`: 1 to 6 of `{ role, referee }`, `referee` `{ name, club? }` or null      | one `set_pool_crew` (type `pool_crew`)                  |
| `draft_auto_assign_referees` | `event`                                                                                                          | one `auto_assign_referees` (type `referee_auto_assign`) |
| `draft_referee_lock`         | `event`, `sendAnyway?`                                                                                           | one `lock_referee_plan` (type `referee_lock`)           |
| `draft_referee_unlock`       | `event`                                                                                                          | one `unlock_referee_plan` (type `referee_unlock`)       |

- **The owner is its own pre-check** (ruling 1063.1, as 1062). Each tool asks its owner what the write would
  do (`checkRemoveReferee`, `planAvailability`, `checkPoolCrew`, `checkAutoAssign`, `checkLock`,
  `checkUnlock`) and stores the answer by name. One builder makes the action, for the tool and for Apply;
  Apply asks again and compares the two whole (`sameAction`), before the claim and after it. Whatever moved
  refuses as "changed": ask again. Hard rule 8 is the checker's, at the tool, at Apply and in the owner's own
  write; no rule is copied here.
- **No rating.** Claude never reads, says or sets one. A role given, or given back after it was taken away,
  has no rating until the Referees page gives one.
- **The referee list.** Somebody given roles, days or taken off is looked for on the list first, then among
  the Event's people. The words say who comes on the list and the roles they still have from before, the
  roles given, the days before and after and how many duties stay outside them, and who goes with how many
  duties. Apply goes person by person and its `report` names who was not saved. Refused: more than three
  roles, a date outside the Event, somebody to take off who has refereed or who has duties on a locked board.
- **The referees of one Pool.** The places are judged as they are written, each on the Pool as the ones
  before it leave it. The words say who comes, who goes and from how many bouts, the bouts somebody is left
  out of because they fight there and who keeps those, the bouts with nobody, and each Discouraged reason: the
  yes goes over exactly those. Refused: an Impossible place, in the checker's words; two roles of one place
  ("One place of Pool 3 takes Déclarant or Assesseur: give one of them."); somebody given a role in no
  place (a clear of such a role passes, and takes off whoever a place taken out in Staffing left in it:
  the review of slice S8, as `setPoolRole`); a Pool that
  has started, or two places that take the same role: those are set in MyClash. When the first place is
  refused at the write, nothing was written; a later one stops there, and `report.crew` says which places
  stand.
- **Auto-assign.** The words list, by start, each Pool, Swiss round and bracket bout where somebody comes or
  goes or a place stays empty, with the reasons in words; they count the units that stay as they are, the
  duties made by hand and the units that have started. The words and the plan's key come from one read, and
  the write takes the key (§11quater.2). Refused: a plan that changes nobody, and a draft of more than 500
  places, counting the places it holds (each that changes or stays empty), at the tool and at Apply alike
  (the review of slice S8): an Event of 540 places where auto-assign changes two makes a draft.
- **The lock.** The words say how many duties of how many referees are locked, who gets the lock message, who
  does not and why (no account; a Tournament that is not public; nothing still to come), and how many places
  still have nobody. They also say that whoever's bouts moved by 15 minutes or more since they were last told
  gets a message with the new time, named there or not: nobody knows before the lock who that will be
  (review n2). Over an Impossible duty the tool refuses and lists each one in the checker's words. Only when
  the organiser answers "send anyway" does Claude ask again with `sendAnyway: true`: the draft then holds
  exactly those duties by their keys, and a new one, or a new reason on one, refuses. A lock by hand that
  lands in between refuses the draft, and nobody is told twice. `report.lock.notTold` says how many duties
  could not be sent. An unlock names nobody.
- **The notice of ruling 1126** goes with a Pool draft and an auto-assign draft that hold a team MyClash
  cannot fully check, in the chat and in the history (`unchecked-fighters.ts`; a plan says it unit by unit).

Named, not built:

- A Discouraged reason, or another holder of a place, that appears in the instant between Apply's last check
  and the write of a Pool's place is accepted unseen. A swap of two people inside one Pool shows "holds two
  roles", which is true only between its two writes.
- A lock and an Apply of auto-assign in the same instant: the lock does not take the Event's duties lock.
- A person busy in a gap of a Pool is refused for the whole Pool, and may be put on it bout by bout.
- A Swiss duty whose round moves to another piste is another unit: the next lock tells its referee again.
- In MyClash only: taking a single role away, ticking Tournaments, ratings, the Event's own roles, the places
  of Staffing, the rule switches.

### 28.5l Teams from Claude (S9)

Zoé tells Claude "Lyon A is Marc, Paul and Hugo, Anna in reserve, Marc is captain", "move Paul to Paris B and
Tom to Lyon A", "draw the other 18 at random", then "Lyon B is going home". Each is a draft in words with a
confirmation (§28.5d), and nothing changes before her "yes" (rulings 1049, 1050, 1076 to 1078, 1080; design
`docs/superpowers/archive/specs/2026-12-18-mcp-event-setup-design.md` S9). Code: the tools in `modules/mcp/tools/`
(`tournament-teams.ts`, `teams-draft.ts`, `team-delete-draft.ts`, `team-draw-draft.ts`, `team-out-drafts.ts`,
`team-ratings-draft.ts`; `team-gate.ts` is what they ask first); the kinds in the draft engine (§26.4),
`organizer-ai-assistant/`; the owners in `modules/teams/` (§5.2, "Several teams saved at once" and "What a
press will do, asked before it"). S9 raised `MCP_SERVER_VERSION` to `1.19.0`.

| Tool                         | Input (`event`, `tournament` are slugs)                                                               | Saves                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `tournament_teams`           | `event`, `tournament`, `limit?`, `offset?`                                                            | nothing: it reads, for the organisation's members        |
| `draft_teams`                | `event`, `tournament`, `teams`: 1 to 32, new (`create`) or changed, at most 200 people named          | one `save_teams` (type `teams_save`)                     |
| `draft_team_draw`            | `event`, `tournament`, `people` (2 to 200), `order`: `random` or `byRating`, `language`: `en` or `fr` | one `draw_teams` (type `team_draw`)                      |
| `draft_team_delete`          | `event`, `tournament`, `team`                                                                         | one `delete_team` (type `team_delete`)                   |
| `draft_team_out`             | `event`, `tournament`, `team`, `status?`: `withdrawn` or `disqualified`                               | one `set_team_out` (type `team_out`)                     |
| `draft_team_back`            | `event`, `tournament`, `team`                                                                         | one `set_team_out` (type `team_out`)                     |
| `draft_team_ratings_refresh` | `event`, `tournament`                                                                                 | one `refresh_team_ratings` (type `team_ratings_refresh`) |

- **The owner is its own pre-check** (ruling 1080.1, as 1062 and 1063). One builder makes the action, for the
  tool and for Apply; Apply builds it again and compares the two whole. A count that moved is another change: 4
  Matches forfeited in the words and 5 at the yes is "ask again".
- **Changes in, the whole team out** (1080.4, 1080.5). `draft_teams` takes who comes, who goes and who moves;
  whoever is not named stays. The answer and the draft hold the change and the team after it, each empty seat
  too. A seat holder whose seat is taken, and who is named nowhere, is a question. All that is wrong with a list
  is said in one refusal. Somebody who comes onto a drawn team, or changes seat there, may lose a referee duty at
  the time of one of its Matches (0311), and the words say so.
- **A broken team rule** (1077, 1080.6) refuses first, with the rule and who breaks it; `accept` names the rule
  after the organiser's answer, and the draft stores the finding they were shown. A size nobody can accept yet
  is never asked about: another size is. The women rule names nobody, in the answer, in the draft and in a report
  (1080.7).
- **A Team draw** (1078, 1080.10). At random the words are how many people, how many teams, of what size, and who
  is drawn, by name, in name order; who is with whom is dealt after the yes, and nothing in the draft could tell
  it. By rating the draft holds the teams, and never a rating. Both say who of them is on the referee list, and
  whose profile MyClash does not have. Apply answers `report.teams`: each new team by seat, the rules it does not
  meet, who stayed out. That read comes after the write: when it fails, `made` is null and the answer says that
  the teams are drawn and to read them with `tournament_teams`, never that Apply stopped.
- **Out and back** (1076; the owner is §5.2, "A team can be out of its Tournament"). Withdrawn or disqualified is
  asked when it was not said, and never picked. The words are the counts of `checkOut` or `checkBack`, and what
  the last forfeit ends only when it ends something. When it fills the bracket, they also say that whoever comes
  into a bracket Match loses any referee duty they have at that time, and no other duty changes; when that
  bracket holds teams already, that it is filled again. When a bracket that holds teams is not filled again, they
  tell a team that comes back that it still has its seat, as a slot names it, or that it is not put in the
  bracket. A press that fails once the status is written answers the repair, `team_out_stopped` or
  `team_back_stopped` (`STOPPED`); the status is read again to know it. One the owner refused before its write
  answers `teams_changed_meanwhile`.
- **Delete** names who is on the team and the Pools it leaves; a team that a Match or the bracket names is taken
  out instead. **The ratings read again** say how many people, and the report which teams accepted as they are
  have other numbers now.
- **No name after the yes** (1080.8). A failed draft keeps its message, and so does the audit log, where an
  erasure does not look: each refusal after the claim names nobody, and the names are in its `params`.
- **A Tournament that is over** refuses each draft (`teams_over`). The doors of the web ask no Tournament status.

Named, not built:

- Logos, the team rules, the weapon of each number, the Armoury, line-ups and Orders stay in MyClash.
- Somebody on a team that is out joins another one only once they leave the first: the same draft does both.
- The ratings are written, then the teams are judged: when that judgement fails, Apply says that part of it may
  have run. A new draft writes the same ratings again.
- Somebody who comes onto a team between Apply's last check and its delete leaves it without a word.

### 28.6 Connected apps

`GET /api/v1/me/connected-apps` and `DELETE /api/v1/me/connected-apps/:clientId` read and remove
the person's grants at GoTrue (`/user/oauth/grants`), with their own login. The Security page
(`/me/security`, `ConnectedAppsSection.tsx`) lists them. Disconnect ends the refresh tokens; an
access token already issued lives until it expires (§28.3). A client with no grant reads as already
disconnected.

### 28.7 Edge and operations

- **GoTrue env** (`infra/docker-compose.prod.yml`): `GOTRUE_OAUTH_SERVER_ENABLED`,
  `…_ALLOW_DYNAMIC_REGISTRATION`, `…_AUTHORIZATION_PATH=/oauth/consent`, `…_DEFAULT_SCOPE=email`, and
  `GOTRUE_JWT_ISSUER=https://app.${DOMAIN}/auth/v1`.
- **The issuer change touches every login token's `iss`**, not Claude's alone. Nothing in MyClash
  checks `iss` today; if something starts to, it must expect this value.
- **Routers.** `myclash-auth-oauth` (priority 30) sends `/auth/v1/oauth/*` to GoTrue behind its own
  jail. `myclash-auth-discovery` rewrites `/.well-known/oauth-authorization-server/auth/v1` to GoTrue's
  root document. It is one public document with no 401 or 403 to count, so it has no jail.
- **The jail `myclash-fail2ban-oauth`** has the numbers of the auth jail (20 failures in 10 minutes, a
  30-minute ban) and a longer allow-list: `TRAEFIK_OAUTH_BAN_ALLOWLIST` adds Anthropic's egress range
  `160.79.104.0/21` (`infra/scripts/lib/traefik-env.sh`; `MW_F2B_OAUTH` attaches it). Claude
  registers, swaps codes and refreshes tokens for every person from those few addresses, so one
  person's failures must not ban everyone's Claude. It is a jail of its own, so the exemption never
  reaches the password door.
- **The registration cap** (operator ruling 984). Claude registers itself as a client (RFC 7591)
  before it connects, and GoTrue caps nothing there (`GOTRUE_RATE_LIMIT_HEADER` is unset). The router
  `myclash-auth-oauth-register` (priority 40, above the OAuth router's 30) takes the one path
  `/auth/v1/oauth/clients/register` through the same chain plus Traefik's own rate limit
  `myclash-oauth-register-ratelimit`: 30 a minute per address, bursts of 60. It is sized for every
  person's Claude together, because they share Anthropic's addresses: a Connect registers once. It
  still stops one address filling GoTrue's client table. The cap's 429 counts in the OAuth jail, which
  lets Anthropic's range through. It is named literally, so `TRAEFIK_PLUGINS=off` never lifts it.
  `infra:review` pins it in prod and dev; the deep edge probe expects the router to win the path. A
  burst against Traefik v3.7.10 with these labels: 60 registrations answered, the next 10 got 429,
  and the token path was not capped.
- **The e2e** `tests/e2e/48-mcp-connector.spec.ts` plays Claude Code as fighter A: the whole flow
  above, the wall, a refused callback, and Disconnect. It leaves **two OAuth clients per run**
  behind: only GoTrue's admin can delete a client, and an unapproved one grants nothing. It disconnects the
  grant it approved.
- **GoTrue's own endpoints (Review Focus 1, closed by GoTrue v2.198.0).** The wall lives in our API,
  so it cannot reach GoTrue. Since 2.198 GoTrue refuses a connector token on its account endpoints
  (`PUT /user`, identities, grants, factors, `/logout` and the rest): 403 `no_authorization`. Only
  `GET /user` (for now) and `/oauth/userinfo` still answer it. The e2e records both: the refusals,
  and `GET /user` at 200. GoTrue announced it will refuse OAuth client tokens on `/user` in a later
  release; when that step goes red, move to `/oauth/userinfo`.
  `GET /user` still answers a connector token with the full account record (identities,
  `user_metadata`, phone), well beyond the `email` scope, until GoTrue removes it. We probed
  `PUT /user`, `/user/oauth/grants` and `/logout` (each refused) and `GET /user` (200). The
  other endpoints (identities, factors, passkeys, reauthenticate and the rest) are taken from the
  release notes, not probed.

---

## 29. The presentation on the big screen

Before a final, the table referee presents the two sides on the big screen, step by step, from the
scoring pad: red alone, blue alone, both around the VS, the comparison (`docs/HIERARCHY.md`,
**Presentation**). The Start of the bout brings the scoreboard back. Rulings 1822 to 1845; design:
`docs/superpowers/archive/specs/2026-12-26-ceremony-screen-design.md`. Code: `apps/api/src/modules/presentation`,
`packages/ui/src/presentation`, `PresentationControl.tsx` in `apps/web-staff`. Migrations `0359` and `0360`.

### 29.1 Which bouts

`tournaments.presentation_from` says where the presentations begin: `off`, `finals` (the default of every
Tournament), `semis` or `quarters`. Each value holds the ones before it. `canBePresented`
(`@myclash/types/presentation`) is the one owner of "does this setting hold this bout?":

| Value      | Single elimination         | Double elimination, second chance for gold                    | Double elimination, second chance for bronze                |
| ---------- | -------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| `finals`   | the final, the bronze bout | the grand final, its reset, the last bout of the losers' side | the winners' final, the bronze bout when the format has one |
| `semis`    | and the semi-finals        | and the winners' final                                        | and the winners' semi-finals                                |
| `quarters` | and the quarter-finals     | and the winners' semi-finals                                  | and the winners' quarter-finals                             |

A Pool bout, a Swiss bout and a bout outside the bracket are never presented.

- **Presentable now** (`presentableBoutOf`) adds what the bout's row says: both sides are known, the bout is not
  locked, and its Event is not over, because "Stop" is refused there. The display payload, the pad's summary, the piste TV's read, the press and the public read all
  ask it, so the pad and the TV cannot disagree.
- **The setting** is on the Tournament tab of the settings, only for a format that ends with a bracket (§5.2a);
  the wizard does not have it. It is a column, not a rule: it moves no bout's copy of the rules, and it can
  change during the Event.
- **A save that changes it ends the presentations that the new choice leaves out**, and no other
  (`endPresentationsOnChange`, which asks `presentableBoutOf`): from "Final" to "From the semi-finals" during the
  final, the final stays on the screen. The save writes the bouts because a TV hears the `matches` rows and not the
  Tournament's. A save that ends the Event does the same for its bouts. A failure there is logged and does not refuse
  the save: each TV asks again at its next read. The nightly job that ends an Event writes no bout.

### 29.2 The step

`matches.presentation_step` is 1 (red), 2 (blue), 3 (both), 4 (the comparison), or null: not presented.

- **Only a bout that waits for its start, with both its sides, holds a step** (ruling 1829). The trigger
  `matches_step_ends_with_the_wait` clears the step of a bout whose status is not `scheduled`, or that has lost a
  side, whoever writes it: both have many writers. A reset, or a forfeit taken back, does not bring a step back. Nor
  does a semi-final that is corrected: it empties the sides of the final, then fills them, and the referee presses again.
  A side that is replaced in one write leaves the step, and the TV shows the new Fighter.
- **One presentation on a piste at a time** (ruling 1843). The press ends the other presentations of its piste
  in the same write, and the trigger `matches_start_ends_piste_steps` ends them when a bout of the piste starts.
  There is no unique index, because moving a bout to another piste must not fail for a step. A bout with no piste
  stands alone.
- **The press** is `POST matches/:id/presentation-step` with the step it wants, never "one more", so a press sent
  twice changes nothing. Who may press is who may score the Match (`authorizeMatchScoring`), and an over Event is
  refused. Then come three 409s, each with its code: `presentation_side_missing`, `presentation_not_offered` (the
  setting) and `presentation_not_waiting` (the bout has started, or it is locked). Null is "Stop": it skips the
  first two and is taken on a locked bout too, or nobody could end that presentation.
- **The write** is the Postgres function `set_presentation_step`, for the service role alone.
  `pnpm db:presentation-probe` runs it and the two triggers in CI, and `pnpm db:fightbook-race-probe` runs two of the
  races below on two connections.
- **The races.** The press against the Start of the same bout, or against the loss of a side: the press writes only a
  bout still `scheduled` with both its sides, so a press that comes second is refused. Two presses on one piste: they wait on the piste's row, and the last one
  stays. A press on one bout against the Start of another: each skips a row that the other holds (`skip locked`)
  when it ends the piste's other steps, so the two never wait for each other.
- The step is no part of the bout's record: it is not in the audit log, and a restored archive opens on none.

**How a TV hears it.** The step is on the `matches` row, so the live channel of §9.2 already carries it: no new
channel, and no new read rule. A bout hidden from the public is polled, every 5 seconds while it can be presented
and waits for its start (`livePollMs`). **The piste's TV goes to the presented bout** (ruling 1840), also when
another bout is planned before it: `presentedBoutOnLice` is a read of its own, and a bout in play comes before it.
The staff app's piste list does not ask it, and keeps the first planned bout. **A bout that is moved to another piste**
leaves the piste's channel, whose filter reads the new row: the screen also listens to the row of the bout it shows, and
reads its piste again when that bout has another piste, or none.

### 29.3 What the screen says of the two sides

`GET matches/:id/presentation` is public and has the door of the display payload: a hidden bout answers as an
unknown one, 404. It answers `{ shown: false }` for a bout that has started or cannot be presented. It does not ask
for a step: from the moment both sides are known, the answer, the short text included, is open at that address,
before the first press.

| Said of a Fighter | Rule                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Name, club, photo | As the scoreboard has them; the name in its two parts                                                                   |
| The short text    | §29.6                                                                                                                   |
| Bouts won         | Won and fought in this Tournament, Pools and bracket together. A forfeit before the Start is not counted                |
| HEMA Ratings rank | For the Tournament's weapon, by the HEMA Ratings number only, never by the name                                         |
| Medals            | One count: the podium places on MyClash and the medals written on the profile (`medalCountOf`, the profile's own count) |
| Win rate          | The profile's "Global" rate, from 10 counted bouts                                                                      |
| Past meetings     | How often the two met and who won (§11quinquies.8), or nothing when they never met                                      |

A number that does not exist, or could not be read, is left out, with no zero and no dash in its place (ruling 1833). The answer
does not say that a part failed. **A Fighter whose profile the public cannot open** has the name, the club, the
photo, the organiser's text and the bouts won, and nothing else.

**A team** has its name, colour and logo, its bouts won, and its named Slot holders by number, with their photos.
Its past meetings count this Tournament only. It has no rank, medals, win rate or text (rulings 1827, 1838).

**What it never tells:** an id, an email or a bio, and of a team **the declared Order, or whether there is one**.
With a blind line-up the Order is a secret until the reveal, so the code reads no `match_orders` row, no line-up and
no switch. Reserves are left out.

**What is kept in memory** (`PresentationNumbersService`). The reads are many and the route has no login: ranking
one Tournament is some 50 reads, and a career ranks each Tournament of a Fighter.

| Kept                                          | For        | Effect                                                                                  |
| --------------------------------------------- | ---------- | --------------------------------------------------------------------------------------- |
| Each part of an answer, by what it is about   | 15 seconds | All the TVs of a hall share one read. A corrected side is another key                   |
| The final ranking of a **decided** Tournament | 10 minutes | A corrected old result can show 10 minutes late; one that is not decided is asked again |
| The HEMA Ratings rank, by number and weapon   | 10 minutes | The list is new once a night                                                            |

Only the big screen reads these copies: the profile and the Leagues ask the ranking itself. The bout, the names, the
members of a team and the text are read each time, so a last change shows. "Can the public open this profile?" is one of the 15-second parts, and is in
nothing that is kept for longer. A read that fails is not kept.

### 29.4 On the TV

`TVScoreboard` takes a required `presentation` slot, as `teamShow` (§10.2). The three screens of a bout (the
piste's, the bout's, the organisers' popup) hand it `PresentationShow` from the subpath `@myclash/ui/presentation`;
the root barrel carries none of it, and `packages/ui/scripts/check-scan-subpath.mjs` holds that. What each step
shows is in `docs/design/display-kiosk.md`; its movement is §3.4.

- **The step is drawn at the press, from what the scoreboard already holds.** The public read only adds to it. The TV
  asks it as soon as it holds a bout that can be presented, long before the first press. It asks again when a side
  or a team's roster changes, and 5 seconds after a failure. It never draws the numbers of a side that left
  (`read-memory.ts`).
- **The short text has a stricter rule**, because the organiser can hide it at any moment. The TV asks again at every
  start of a presentation, and draws a text only from an answer that it asked for after that start: until then, and while
  that read fails, the name and the numbers stand without it. While a step is on the screen it asks every 10 seconds, and
  takes nothing but the text from that answer, with no movement. So a text that is hidden or replaced changes within some
  10 seconds, with no press. No cache on the way holds a text: §29.3 reads it each time, the route sends no caching
  header, and the TV asks with `no-store`.
- **The clock ends the step too** (`shownStepOf`). The bout and its clock are two requests. As soon as either says that
  the bout has started, the step goes, also when the other failed (`newestClock` of `useLiveMatch`).
- **A read of the bout that fails** is one of two things (`isPassingFailure`). No network, a 408, a 429 or a 5xx says
  nothing of the bout: the step stays, with no time limit, under the chip "Not updating", but only while the bout on the
  screen is the one that was read (the piste's TV goes on to another). Any other refusal ends the
  step at once and shows the error screen, since the public may not see that bout any more.
- **Two reads that land in the wrong order.** `useLiveMatch` drops an answer older than one already taken, so the TV
  does not go back a step. A refusal counts as an answer; a passing failure does not.
- **One case is left** (ruling 1844): the tablet loses the network and the table starts the bout. The server does not
  know, so the TV keeps the presentation until the tablet is back.

### 29.5 On the pad

`PresentationControl` is drawn while the bout is presentable and waits for its start by the tablet's own clock. The tap
on Start takes it away at once, before the server answers and with no network. Its place stays, empty, until the bout
ends, so that "End match" does not move up under the finger.

- **A press never enters the offline queue** (ruling 1830): sent late, it would cover the scoreboard of a bout in play.
  `pressStep` sends it now or not at all, and gives it up after 5 seconds. With no answer, or a server fault, the pad does
  not know what the hall sees, and says that the server did not answer. It goes through `padRequest`, so
  the offline drill stops it. Scoring, the clock and their queue (§10) do not know of it.
- **"Next: declared orders"** (ruling 1846) is "Stop" by another name: step null, and no step of its own. It is on step 4
  of a team bout alone, when the Tournament's line-up is blind (`blindApplies`) and the tablet holds the revealed pair
  (`useBlindOrders`).
- **The page holds the step.** A read of the bout asked before a press was answered gives all it knows but the step
  (`olderThanPress`), so an old answer does not put the old step back.
- One of the three 409s of §29.2, or an Event that is over, makes the pad read the bout, its clock and its lists again,
  and the control goes when the bout has started or cannot be presented any more. No other failure makes it read again.
- A pad has no live channel. A second tablet that was already open shows an old step until it reads the bout again; its
  press names a step, so the TV may go to another step than its user expects, and the next press puts that right.

### 29.6 The Fighter's short text

One line of 80 characters at most, shown on the Fighter's own step (rulings 1825, 1835, 1842).

- **`global_persons.presentation_text`** is the Fighter's own, for every Event. She writes it on her profile page, and no
  approval is asked.
- **`persons.presentation_text` and `persons.presentation_text_hidden`** are the organiser's, for one Event. The profile
  is never written. "Hide" keeps the Event's text under it.
- **Which text counts** has one owner for the organiser's list and the public read (`textSourceOf`, then
  `shownPresentationText`): hidden, else the Event's text, else the profile's, and that one only for a profile the public
  can open.
- **What passes** is `presentationTextOf`: trimmed, no line break, and a text with no visible character is none. Two CHECKs
  repeat the length and the line break. The text is drawn as text, never as markup.
- **The organiser's doors**, for the role `editor` and above: `GET events/:eventId/presentation-texts` lists the Fighters of
  the individual Tournaments that can present a bout; `PUT persons/:id/presentation-text` takes `event` with a text,
  `hidden`, or `profile`. The change is refused on an archived Event. The audit log keeps who chose what, without the
  text.
- **Where it is public:** the public read of §29.3 and the screens that draw it, nothing else. It is not on the public
  profile or in a list; the Fighter's own profile page and the organiser's list are behind a login.
- **Personal data.** "Download my data" carries both texts. An erasure clears both, with the reach of §12.1, and masks them in
  the audit log. "Not me?" in the personal space, which unlinks the account, clears the profile's text. A merge keeps the
  text of the profile that stays, or takes the other's when it has none. The Event archive carries the setting and
  the organiser's texts, so a restored Event shows what it showed. The privacy policy names the text.

---

_End of MyClash Architecture v1.0 specification._
