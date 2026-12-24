# The Public App With No Network Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** with no network, the pass, "my schedule" and the Event's pages a reader already opened still open, each with its age; any other page says "No network"; and nothing stays on the phone when its person leaves.

**Architecture:** the public app's one worker (`public/sw.js`) learns to answer page requests: it keeps the last whole copy of the pages in one list, and serves it when the network fails or stalls. A served copy carries its time on the `<html>` element, and one banner in the root layout reads it. The one step "a person leaves this phone" also removes the pages, the stored passes and the kept list of Events.

**Tech Stack:** a plain service worker script, Next.js 16.5 (web-public), React 19, Vitest (`node:vm`), Playwright, `@myclash/i18n`.

**Spec:** `docs/superpowers/specs/2026-12-23-public-app-no-network-design.md`

## In plain words

Bob opens MyClash at the check-in desk. The hall wifi is dead, and the browser shows its own error page. His pass is on his phone, but the page that draws it cannot load.

**Slice 1: "No network", in our words.** Every phone that visits MyClash gets our worker. With no network, any page says "No network", in the reader's language, with Retry, and with "My pass" and "My schedule" for each Event the phone holds something of. For a live board or a bout it says "The live scores need the network". Nothing is kept yet.

**Slice 2: a person who leaves takes the pass along.** Today the pass's QR code stays after a sign-out, and the next person on that phone can show it at the desk. It goes with the rest now. The cost: who signs out and in again gets a new pass, and the old code stops working.

**Slice 3: the pass and "my schedule" open cold.** With no network, from a closed app, both open as they were, under a line: "No network. This page is as it was at 10:42."

Bob gets to his pass by taps, not by typing an address. A tap brings data, not a page, so there is nothing to keep. So each time he reaches one of these pages, the phone asks for the whole page once more, behind his back, and keeps it. The cost: one more page drawn by our server for each page of the list reached by a tap.

**Slice 4: the Event's pages.** The same for the list of Events, an Event's home, its Tournaments, the programme, the participants and so on, if the reader opened them before. When a page he opens by its address stalls, the phone waits 5 seconds for the whole of it, then shows the copy. The "Live now" block of a copy shows no score.

**Slice 5: a tap on slow wifi.** The same 5 seconds for a tap, which our code sees as another kind of request.

**Slice 6: deploys and age.** A deploy in the middle of an Event loses no copy. A copy older than 7 days goes.

**Slice 7: the papers**, with a paragraph in the privacy text, which gets a new version: everybody accepts it once (ruling 1763).

What does not change: the pad and its worker, phone alerts, every page when the network is good (except the loading spinner of the kept pages: ruling 1762).

```
item 8  [ 0 papers ]->[ 1 "No network" ]->[ 2 pass leaves ]->[ 3 pass+schedule cold ]->[ 4 Event pages ]->[ 5 slow taps ]->[ 6 deploys, age ]->[ 7 close ]
```

## Global Constraints

- The pad's worker (`apps/web-staff/public/sw.js`) and its helpers are not edited. `staticFilesOf` is copied, and both headers name the copy. The header of the pad's file is a comment: that one line is the only change, and the four offline tests of hard rule 3 run before the push.
- `push` and `notificationclick` stay byte for byte; `push-worker.test.ts` stays green.
- The worker answers only: `GET` navigations of its own origin outside the "never touched" group; `GET /_next/static/…`; and a tap to an address of the kept group (Task 5: Next's page data, header `RSC: 1`, no prefetch header). Every other request is left alone: no `respondWith`.
- **A tap on a stalled network** (ruling 1762; Task 5 alone): Next loads the address as a page only when its data request FAILS, and it has no time limit (`fetch-server-response.js`). So for a tap to an address of the kept group the worker always answers. With a copy, it lets the network's own answer through once a clone of it has arrived whole, else at 5 seconds it answers `Response.error()`; Next loads the address and the copy comes at once (that address skips its own 5 seconds, one time). With no copy, the network's answer passes unchanged, with no limit. A refresh of the page on screen is never raced.
- **A page reached by a tap, or the first page of a first visit, is kept too.** `WholePage` asks the worker to keep the address on screen, unless the page arrived as a navigation the worker answered: `performance.getEntriesByType('navigation')[0].workerStart > 0`, on the first pathname. The worker fetches it as a page, with the reader's login, under the same checks and the same round. It ignores the request when its copy is younger than one minute, and holds one request per address at a time, within one round: a removal clears that list too.
- **A page on screen never reloads itself when the network is gone.** `router.refresh()` becomes a full page load when its request fails, and the worker would answer the same copy, again and again. Whoever refreshes on a timer first makes a small API read, and refreshes only when that read has answered.
- Three groups, one owner: `groupOf(pathname)` in the worker answers `'kept' | 'online' | 'untouched'`. An address it does not know is `'online'`: a new page is never kept by accident. `'untouched'` holds the TV screens, `/oauth`, and what the app's host serves that is no page: `/api`, `/auth/v1`, `/rest/v1`, `/storage/v1`, `/realtime/v1`, `/.well-known`, `/robots.txt`, `/sitemap.xml` (`infra/docker-compose.prod.yml`). The display hub `/e/<slug>/display` needs the network.
- The kept address is the path alone. `/` keeps its `tab` too, and nothing else of its query. For `/pass?t=…` the worker keeps a fresh read of `/pass`: Next writes the address, token included, into the page.
- A copy is kept only when the answer is `ok`, is no redirect (`redirected` false, type `basic`), arrived whole, and holds the mark `data-whole-page="yes"` as HTML. The page data that Next inlines spells it another way (`"data-whole-page":"yes"`), so an error drawn in place of a page never matches.
- **The mark says that no read failed.** Several pages draw a failed read as a normal page ("temporarily unavailable", an empty list, "0/0"). Each loader of a kept page says when its read failed (null, never `[]`), and the mark is drawn only when none did. A page drawn in the browser (the pass, the guest schedule, both `/me` pages) reads nothing on the server: its mark stands above its states.
- The wait is `COPY_AFTER_MS = 5_000`, and only when a copy exists. With none, the phone waits for the network.
- The kept time travels on the stored answer as the header `x-kept-at` (ms). A served copy gets `data-kept-at="<ms>"` on its `<html>`. The page reads it ONCE, when its script loads (React may redraw `<html>` and drop it), and ties it to the first address: after an in-app move `keptAt()` is null.
- Cache names: `myclash-public-pages`, `myclash-public-static`, `myclash-public-offline`. None holds the version: a deploy must lose no copy.
- The worker's address is `/sw.js?v=<commit served>` (`servedCommit`, as the pad's). `v=dev` in development: that worker shows alerts and answers no request, because dev script names hold no hash.
- A removal: the page deletes the pages cache itself and tells the worker (`controller ?? registration.active`), which deletes it too and starts a new round. A page asked in an older round is shown and not kept. The worker opens the cache at each use: a handle kept in memory would write to a deleted one.
- `forgetSchedules()` stays the one step for "a person leaves". One caller is missing today and is added: a new password that signs in (`app/reset-password/page.tsx`). It writes one key of its own (a time), and the other tabs listen for that key alone: a schedule removed by a 401 is not a departure, and a phone that holds nothing would send no event.
- The top level of `public/sw.js` reads no browser global but `self.addEventListener`: `push-worker.test.ts` runs the file with `{ self }` alone.
- **Two pages show a schedule, with two copies.** A guest's is kept under the Event's address and opens at `/e/<slug>/my-schedule`; a signed-in person's is kept under the Event's id and opens at `/me/events/<slug>/schedule`. A copy under an id is linked once the kept list of her Events gives its address (Task 3), and no page ever shows an id.
- On the "No network" page every link is a plain `<a>` and Retry is a reload, never `<Link>`: Next holds that page's own tree under the asked address, so an in-app move to the same address would show it again.
- Every string in `publicApp.noNetwork`, `en` and `fr`. A time is worded like the schedule's "Updated 10:42", on the phone's clock.
- `experimental.useOffline` stays off: with it, a failed in-app move waits for ever in place of loading the address, and the worker would never be asked.
- The page-load budget of web-public is 390 KiB and has about 8 KB left: the banner and the registration together stay under 2 KB gzip.
- No migration, no route in the API. Pins do not move.
- One slice, one commit. 400 lines a file, 50 a function.

## Review Focus

1. **A captive portal answers every page with its own login page** (200, HTML, another origin or ours): it is shown, and never replaces a copy. (Task 3)
2. **An emailed pass, `/e/x/pass?t=<token>`**: the token is no part of the kept address, and the page kept from it opens as `/e/x/pass`. (Task 3)
3. **The browser refuses storage** (a private window, a full phone): every page still loads from the network, and the console says why. (Tasks 1, 3)
4. **A signed-in reader's kept Event page, then a sign-out on another tab**: the copy goes. (Task 3)
5. **The API answers 503 while the page is drawn**: the hollow page does not replace a good copy. (Tasks 3, 4)
6. **Wifi that hangs and never fails**, on the personal space: the shell and the list of Events do not wait for an answer. (Task 3)
7. **A copy whose script file is missing** (removed, or never kept): the page is not kept without its files, so it never opens as a dead page. (Tasks 3, 6)

## Files (under `apps/web-public/` unless it says otherwise)

| File                                                                                    | Role                                                                                      | Task   |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| `public/sw.js`                                                                          | The worker: alerts as today, then groups, strategies, rounds, age                         | 1 to 6 |
| `src/lib/public-worker.fixtures.ts`, `public-worker.*.test.ts` (new)                    | A made-up browser for the file (as `sw.fixtures.ts` of the pad), and its tests by subject | 1 to 6 |
| `src/lib/served-commit.ts` (new)                                                        | The version of the worker                                                                 | 1      |
| `src/components/WorkerRegistration.tsx` (new), `app/layout.tsx`                         | The script on every page but the TV screens                                               | 1      |
| `app/notifications/NotificationSettingsClient.tsx`, `src/lib/phone-alerts.ts` (comment) | Waits for the registration of the layout; registers nothing itself                        | 1      |
| `app/offline/page.tsx`, `src/lib/held-events.ts` (new)                                  | The "No network" page, and the Events this phone holds something for                      | 1, 3   |
| `src/lib/event-pass.ts`, `src/components/me/schedule-copy.ts`                           | `clearStoredPasses()`; the one step calls it, and `forgetKeptPages()`                     | 2, 3   |
| `src/lib/kept-pages.ts` (new)                                                           | `forgetKeptPages()`, `keptAt()`: what a page asks of the worker's caches                  | 3      |
| `src/components/KeptPageBanner.tsx`, `src/components/WholePage.tsx` (new)               | The banner; the mark of a good page                                                       | 3      |
| `src/components/me/my-events-copy.ts` (new), `src/components/me/hooks.ts`               | The phone's copy of the person's Events, in `useMyEvents`                                 | 3      |
| The pages of the kept group                                                             | `<WholePage />` in their real content; `LiveNow` of a copy shows no score                 | 3, 4   |
| `src/lib/public-worker.pages.test.ts` (new)                                             | Walks `app/**/page.tsx`: each page is in one group, each kept page holds the mark         | 4      |
| `tests/e2e/75-public-no-network.spec.ts` (new)                                          | On a production build: cold opens, the banner, the live board, the sign-out               | 3, 4   |
| `apps/web-staff/public/sw.js` (one header line)                                         | Names the copied helper                                                                   | 1      |

---

### Task 0: The papers

- [ ] Register section with rows 1760 to 1763; the spec's status, numbers and the corrections of this plan's review. `pnpm quality:docs-drift`. Commit `docs(specs): the plan of the public app with no network, and rulings 1760 to 1763`.

---

### Task 1: The worker on every page, and the "No network" page

**Interfaces — Produces:**

```ts
// public/sw.js (plain script; the tests read these from its context)
function groupOf(pathname: string): 'kept' | 'online' | 'untouched';
function staticFilesOf(html: string): string[];
// src/lib
export function servedCommit(): string; // 'dev' in development
export function WorkerRegistration(props: { version: string }): null; // src/components
export function workerReady(): Promise<ServiceWorkerRegistration | null>; // 10 seconds at most
/** `scheduleHref`: the page that shows the schedule this phone holds; null when it holds none. */
export interface HeldEvent {
  slug: string;
  /** Task 3: from the kept list of her Events. */
  name?: string;
  pass: boolean;
  scheduleHref: string | null;
}
export function heldEvents(): HeldEvent[];
```

- [ ] **Step 1: Failing worker tests**, `public-worker.offline.test.ts`: at install the page `/offline` and each static file it names are kept; the page is kept only with every file it names, so a deploy met on bad wifi leaves the page before; the install waits 5 seconds at most and never fails; what it left undone is finished after the next page the network gives; a full phone is not asked again and again; a navigation of the `online` group answers the network's page, and `/offline`'s copy when the request fails; every address of the untouched list, a `POST`, an image that is not our logo and a prefetch get no answer from the worker; `/_next/static/x.js` is served from its copy, else asked and kept; storage that refuses to open leaves each request to the network, with a warning; `v=dev` answers nothing; activate claims the open pages and removes no cache of the pages family.
- [ ] **Step 2:** The worker. Green. `push-worker.test.ts` green, unchanged.
- [ ] **Step 3: Failing tests** for `served-commit` and `worker-registration`: the address holds the commit, cleaned to `[\w.-]`, 8 characters; a TV route gets no script (`isDisplayRoute`, read in the browser: the layout does not know the path); a missing `serviceWorker` does nothing.
- [ ] **Step 4:** `WorkerRegistration` in the root layout. The alerts page waits for `navigator.serviceWorker.ready`, behind the same guards, and its own `register` goes. A browser with no worker after 10 seconds reads "not supported", never a spinner (fake timers).
- [ ] **Step 5: Failing tests** for `held-events` (a stored pass, a guest's schedule, both, a schedule under an id: not listed, a broken entry, no storage) and for the page: Retry; "The live scores need the network" for `/e/x/live`, `/e/x/match/y`, `/e/x/lice/z`; the asked Event's two links first; the held Events; none held. The Event is read from the path, after mount: the page is served under any address, and `useParams` gives nothing there. The root footer reads another path than the server did: React lets an element it did not expect stand at the top of a page, so nothing is drawn again (proved on a production build). No hydration error.
- [ ] **Step 6:** The page and the words, `en` and `fr`: "No network", "The live scores need the network.", "This page needs the network.", "My pass", "My schedule", "On this phone". Green.
- [ ] **Step 7:** `docs/ARCHITECTURE.md` §2.1. Production build with the server stopped, by hand: an in-app link to a page that needs the network loads the address and shows our page (the claim of the spec's Context). Breaks, `gates-select`, review, fix wave.
- [ ] **Step 8:** Commit `feat(public): with no network, every page says so in our words`.

---

### Task 2: A person who leaves takes the pass along

- [ ] **Step 1: Failing test**, in `schedule-state.test.ts` (it pins the doors as text) and `event-pass.test.ts`: the new door at `reset-password`; a departure in another tab is seen; `forgetSchedules()` removes every `mc_event_pass:` entry and no other key; storage that throws is no error; a pass issued while she left is not written back (the answer of a request sent before `departuresSoFar()` moved).
- [ ] **Step 2:** `clearStoredPasses(store)` in `event-pass.ts`; the one step calls it; `useOwnPass` compares `departuresSoFar()`. Green.
- [ ] **Step 3:** Browser story: a stored pass, a sign-out from the header, the pass page asks for a new pass. Breaks, gates, review.
- [ ] **Step 4:** Commit `fix(public): a pass leaves the phone with its person`.

---

### Task 3: The pass and "my schedule" open cold

**Interfaces — Produces:**

```ts
export function forgetKeptPages(): void; // never throws, not awaited by its caller
export function keptAt(): number | null; // of the page load on screen, from <html data-kept-at>
export function WholePage(): ReactNode; // <span hidden data-whole-page="yes" />
export function KeptPageBanner(): ReactNode;
export function keepMyEvents(events: MyEvent[], now: number): void;
export function keptMyEvents(): { events: MyEvent[]; fetchedAt: number } | null;
export function forgetMyEvents(): void;
```

- [ ] **Step 1: Failing worker tests**, `public-worker.kept.test.ts`: a whole good page is shown and kept with `x-kept-at` and with every static file it names; no mark, a redirect, a 404, a 500, a cut body and an opaque answer are shown and not kept, and replace no copy; a page whose static file cannot be kept is not kept; the network failing gives the copy with `data-kept-at` on `<html>`, else `/offline`; a page asked before a removal and landing after it is shown and not kept; the pass and both schedules are kept under their path with no query; `/me/…` pages of the group are kept; a `keep` message for a page reached by a tap, one for the first page of a visit, one that lands after a removal, one for a page not in the group; no kept text holds an emailed token; a second `keep` within a minute asks nothing, and two at once ask once.
- [ ] **Step 2:** The kept strategy, for `/e/<slug>/pass`, `/e/<slug>/my-schedule`, `/me/events/<slug>`, `/me/events/<slug>/schedule`. Green.
- [ ] **Step 3: Failing tests**: the banner shows for a copy with its time and Retry, and is gone after an in-app move to another page; `forgetSchedules()` deletes the pages cache, posts the message, removes the kept Events; `useMyEvents` paints the copy first, then reads with the 20-second limit of `watch-schedule.ts`; a 401 removes the copy; a 5xx keeps and shows it (as `scheduleAfterRead`); nothing is kept after a departure; `keptAt()` survives the attribute being removed and is null after a move; with `/me` and `/me/events` that never answer, a kept `/me` page shows its schedule.
- [ ] **Step 4:** `WholePage` in the four pages, above their states. The two `/me` pages draw their content in the browser only (`PublicPersonalShell` holds it back until `/me` answers), so their mark stands in `app/me/layout.tsx`, outside the shell. On a kept page the shell is ready at once and reads `/me` behind (`check-infra-review.mjs` pins two of its lines). The banner in the root layout, above the page. `heldEvents` reads the kept Events for their names, and for the address of a schedule kept under an id, for the asked Event too (guest only, personal only, both, an id with no kept list). Green.
- [ ] **Step 5:** The production-build story, `tests/e2e/75-public-no-network.spec.ts`, on the local stack: reach the pass and both schedules BY TAPS from `/` (and from `/me` alone for a signed-in fighter, whose cold `/me` then links her schedule), and the pass once more as the first page of a fresh browser; close the page, cut the network, open each cold, read the banner; sign out with a network, cut it, open the pass: "No network", no QR code, no kept page, no kept Event. These specs do not run on a push: by hand, before the one push. Measure the bundle here, not at the end.
- [ ] **Step 6:** Breaks, gates, review. Commit `feat(public): the pass and my schedule open with no network`.

---

### Task 4: The Event's pages

- [ ] **Step 1: Failing tests**: the page-file walk (an explicit map of every `app/**/page.tsx` to its group, compared with the disk both ways and with `groupOf`; `isDisplayRoute` agrees with "untouched"); a table of each kept page with each of its reads: one read fails at a time, the others good, and the page holds no mark (with every read failing, the first one stops the page and the test proves nothing); all good, it holds it; the 5-second rule with fake timers: a copy at 5,000 ms and not at 4,999, no copy means wait, a page that lands after its copy was shown is kept for the next time; `/e/<slug>` with no network goes to `/e/<slug>/home` by a redirect; `/e/x/home?utm=…` is the copy of `/e/x/home`.
- [ ] **Step 2:** The rest of the kept list; `<WholePage />` in each page's real content, or in the component that reads; the loaders of `home/_lib/public-event-data.ts`, the participants page, the Workshops, the Tournaments list, the Tournament page (recap, participants, `tournament-teams.ts`), both programmes, `photo-tags.ts`, the statistics and `PublicEventsBrowser` say when a read failed. "None" and "failed" are two answers. Green.
- [ ] **Step 3: Each part of a kept page that reads in the browser**, opened with no network and listed in the commit message: `LiveNow` on the Event home, `BracketLive`, `StandingsTable`, `FinalRankingTab`, `PoolMatchesView`, `SwissRoundsView`, the statistics, and `TeamPageRefresh`, which would load the page again every 10 seconds. The live block is drawn by the server with scores: in a copy it says "The live scores need the network", until its own read lands; a rule on `html[data-kept-at]` hides it before any script runs (proved with JavaScript off). A part that shows an old value as if it were live, or a broken state, is fixed here with its test.
- [ ] **Step 4:** The e2e story grows: the home, a Tournament, the participants, `/`; the live board and a bout say "The live scores need the network"; a stalled page gives the copy; a kept team page stays 30 seconds with no network and loads once.
- [ ] **Step 5:** Breaks, gates, review. Commit `feat(public): an Event's pages open with no network, as they were`.

---

### Task 5: A tap on a stalled network

- [ ] **Step 1: Failing worker tests**, `public-worker.taps.test.ts` (fake timers): headers at 0 s and a body that never ends give the error at 5 s; the whole answer at 4.9 s passes as it came; the page load that follows gives the copy at once, one time only; with no copy, no limit; a prefetch and a refresh are never raced.
- [ ] **Step 2:** The race. How a refresh is told from a tap (`request.referrer` has the path of the request) is proved first, on a production build, in Chromium and in WebKit. If it does not hold there, a refresh says so itself: its two callers (`TeamPageRefresh`, the language button) tell the worker first, and it lets the next data request of that path pass with no limit. The check of the network before a refresh stays either way.
- [ ] **Step 3:** The e2e story grows: a stalled tap to a kept page gives the copy in about 5 seconds. Breaks, gates, review.
- [ ] **Step 4:** Commit `feat(public): a tap on a stalled network gives the kept page after 5 seconds`.

---

### Task 6: Deploys and age

- [ ] **Step 1: Failing tests**, `public-worker.age.test.ts`: a new worker keeps the pages, their files, and replaces `/offline`; a page 7 days and 1 ms old goes, one of 7 days stays; a static file no kept page nor `/offline` names goes, one named by a kept stylesheet stays (the fonts of accented names are named in CSS only), and one named by a page kept while the check runs stays (the check, a keep and an install never interleave, two workers included: one lock, `navigator.locks`).
- [ ] **Step 2:** The check at activate and at the worker's first navigation. Green.
- [ ] **Step 3:** The deploy by hand on the local stack: a page kept under one commit opens with no network after a worker of another commit took over.
- [ ] **Step 4:** Breaks, gates, review. Commit `feat(public): a kept page survives a deploy, and goes after 7 days`.

---

### Task 7: Close

- [ ] `myclash.md` (competitors, spectators), `docs/ARCHITECTURE.md` §2.1, `docs/design/web-public.md` (the head line that says the worker only shows alerts, the banner, the "No network" page), the privacy page in both languages: section 9 lists cookies only, so a paragraph after its table says what the phone keeps and when it goes; `packages/types/src/legal.ts` gets the new version, with its comment: every account accepts again (ruling 1763). Spec to the archive with its closing notes (a cold `/me` schedule has no breaks: `useProgramme` keeps no copy; with no network the language button gives the copy back in the language it was kept in), plan deleted.
- [ ] Independent review of the whole item. Hand check on an Android phone and an iPhone: the operator's phones, so it is named in the report as his to do.
- [ ] Report, handoff, memory. Then the one push: the prompt's step 3, on his word.
