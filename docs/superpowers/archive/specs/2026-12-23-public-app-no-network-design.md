# The public app opens with no network — design

Date: 2026-12-23. Status: approved by the operator on 2026-12-23, **built on 2026-12-24**. Rulings 1760 to 1763
(`docs/notes/quick-wins-2026-10-08.md`). `docs/ARCHITECTURE.md` §2.1 says what the code does now; the closing
notes at the end say where it differs from this text.

## In plain words

Three hundred phones are on the hall wifi. Bob opens MyClash from his home screen at the check-in
desk, and the browser shows its own error page. His pass and his schedule are already saved on his
phone, but the page that would draw them cannot load.

After this work:

- **His pass and his schedule open with no network**, as they were when he last saw them.
- **The Event's pages he already opened also open**, under a line that says how old they are:

  ```
  ┌────────────────────────────────────────────────┐
  │ No network. This page is as it was at 10:42.   │
  │                                     [ Retry ]  │
  ├────────────────────────────────────────────────┤
  │ Longsword Open                                 │
  │ Pool 3 · Piste 2 · 11:00 …                     │
  └────────────────────────────────────────────────┘
  ```

- **The live scores are never shown from a copy.** The live board and a bout's page say "The live
  scores need the network".
- **A page he never opened says "No network"** in his language, with links to his pass and his
  schedule. He never sees the browser's error page.
- **When he signs out, the copies go.** The next person on that phone sees nothing of his.

## Context — how it works today

- The public app's worker handles phone alerts only (`apps/web-public/public/sw.js`, 37 lines: a
  `push` and a `notificationclick` handler). It keeps nothing and answers no request.
- That worker is registered from the alert settings page only
  (`apps/web-public/app/notifications/NotificationSettingsClient.tsx`). A phone that never opened
  that page has no worker.
- `docs/ARCHITECTURE.md` §2.1 says: "The public app has no offline copy: installing it gives a
  home-screen icon and a window with no address bar, nothing more."
- Two things are already kept on the phone, in its local storage, so that they work "in a sports
  hall with no signal": the pass token (`apps/web-public/src/lib/event-pass.ts`) and a copy of the
  person's schedule with the time it was read (`apps/web-public/src/components/me/schedule-copy.ts`,
  shown as "Updated 10:42 · offline"). Both need their page to load first.
- The pass token is removed only when it expires (`clearStoredPass` has one caller). It stays on the
  phone after a sign-out: the next person who opens the pass page sees the QR code of the one before.
- The personal space's pages need more than their page. Its home starts with an API read
  (`/api/v1/me/personal-space`, `app/me/PersonalSpaceDashboard.tsx`). Its Event page and its
  schedule page start with the list of the person's Events (`useMyEvents`,
  `src/components/me/hooks.ts`); the schedule's copy is kept under the Event's id, which only that
  read gives. A failed read shows "could not load".
- The home-screen icon opens `/` (`public/manifest.json`, `start_url`), the list of Events.
- An Event's pages arrive in pieces (`app/e/[eventSlug]/loading.tsx`). The first piece always says
  200; a redirect, a "not found" or an error comes later, inside the page. So the status does not
  say that a page is good, and a page that stalls half-way has already started to show.
- A sign-out does not always land on the login page: the site header's lands on `/`, a deleted
  account on `/?account_deleted=1`, "this is not me" on the Event's home.
- "A person leaves this phone" has one step, `forgetSchedules()`: it runs at sign-out, at a deleted
  account, at "this is not me", when a visitor picks a name and at each sign-in.
- Most pages of an Event are built on the server (home, Tournaments, a Tournament's page, its
  statistics, a team's page, both programmes, participants, Workshops list, photos). The pass, both
  "my schedule" pages, the live board, a person's page and a Workshop's own page are built in the
  browser from API reads.
- The staff app has a full worker (`apps/web-staff/public/sw.js`): one cache per deploy, fixed pages
  kept at install, the static files a page names kept with it (`staticFilesOf`), and the worker's
  version taken from the commit the server runs (`served-commit.ts`, `worker-registration.ts`). It
  is under hard rule 3.
- Both workers are plain scripts with no build. Their tests run the file in a context of its own
  (`apps/web-public/src/lib/push-worker.test.ts`).

## What the operator decided (2026-12-23)

| #        | Story                                                                                                                                    | Decision                                                                                                                                                        |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A (1760) | Bob opens MyClash at the desk with no network, and gets the browser's error page.                                                        | **The pass, "my schedule" and the Event's pages he saw open with no network**, each marked with its time. Frozen standings on those pages are accepted.         |
| B (1761) | Bob had the live board open at 10:42 ("Martin 4, Dupont 2"). At 10:55 he opens it again, or that bout's page, no wifi.                   | **"The live scores need the network."** The live board and a bout's page are never shown from a copy.                                                           |
| C (1762) | The hall wifi is slow, not dead. A Tournament page starts to arrive, then stalls. A browser cannot swap a page that has started to show. | **On the kept pages the phone waits for the whole page**, and shows the copy after 5 seconds. Those pages lose their loading skeleton when the network is good. |

The numbers in brackets are the rulings, in the register.

## Goals

- With no network, a page the phone holds opens in under a second, and says how old it is.
- With no network, any other page says so in the reader's language and offers the pass and the
  schedule.
- The pass shows its QR code at the desk on a cold open.
- A person's copies are gone when that person leaves the phone.

## Non-goals

- Any action with no network: booking a Workshop, sending a photo, following someone, signing in.
- The live board, a bout's page, a piste's page, the TV screens: never from a copy (decision B).
- A person's page and a Workshop's own page: they load their data in the browser. They say "needs
  the network" in this work; keeping their data is a later slice, named here.
- The staff app and its worker: not touched.
- The organiser's app.

## Anti-goals (a failure even if it works)

- A copy shown with nothing that says it is a copy.
- A score or a "live now" block shown from a copy as if it were live.
- One person's page shown to the next person on the phone.
- A reader held on an old page while the network works.
- Phone alerts that stop working: the two handlers of today stay as they are.

## Approaches

1. **The public app's own worker file, extended** (chosen). It keeps the last copy of the pages a
   reader opened, which is another job than the pad's worker does (that one keeps a whole app at
   install, for a fixed list of pages). The pad's worker is not touched. The one helper both need,
   `staticFilesOf` (about ten lines), is copied with its own test; the copy is named in both files'
   headers.
2. One shared worker core that both apps load. It puts the pad's offline scoring (hard rule 3)
   behind a change made for another app, for about ten shared lines.
3. A library (Workbox, Serwist). A new dependency and a second way to write a worker in this repo.

## Design

### Which pages are kept

One list of address patterns in the worker, with a test that walks the app's page files, so a new
page must be placed in one of the three groups or the test goes red:

| Group             | Pages                                                                                                                                                                                                                                                                                                                       | With no network                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Kept              | `/` (the list of Events: the home-screen icon opens it); `/e/<slug>` and its home, Tournaments list, a Tournament's page, its statistics, a team's page, both programmes, participants, Workshops list, photos; the pass; both "my schedule" pages; the personal space's Event page                                         | The copy, under the banner               |
| Needs the network | The live board, a bout's page, a piste's page, a person's page and the people list, a Workshop's own page, the photo upload page, the personal space's home and its other pages, `/profile`, `/notifications`, the fighters, leagues, organisers and clubs pages; the login and account pages, the claim and feedback forms | The "No network" page, naming what it is |
| Never touched     | The TV screens, `/oauth`, every request that is not a page or a static file (the API, the realtime socket)                                                                                                                                                                                                                  | The worker does not answer               |

The login pages and the forms are in the second group so that a reader who taps "Sign in" on a kept
page gets the "No network" page, not the browser's error page: an installed iPhone app has no back
button there. They are never kept.

### What the worker does with a page request

- **Kept group** (decision C): ask the network first, and wait for the whole page before showing
  anything. A whole page that is good is shown and kept, with the time it was kept and the static
  files it names. When the whole page has not arrived after 5 seconds, or the request failed, the
  copy is shown if there is one; with no copy, the phone goes on waiting for the network, and shows
  the "No network" page only when the request fails.
- **A good page** carries one mark in its HTML, written by the page when it rendered its real
  content. An error page, a "not found" and a redirect do not carry it. A whole page without the
  mark is shown and not kept, and it does not replace a copy. The status cannot say this (see
  Context).
- **Needs the network**: the network, else the "No network" page.
- **Static files** (`/_next/static/…`): the kept file first, else the network, and keep it. Their
  names hold a hash, so a kept one is never wrong.
- A move between pages inside the app is asked by Next as data, not as a page. With no network that
  request fails and Next loads the address as a page, which the worker then answers. The builder
  proves this on a production build with the server stopped, after reading the guide for this Next
  version (`apps/web-public/AGENTS.md`).

### The banner

One client component in the root layout. It shows when the page on screen came from the phone's
copy, and only then: the worker tells the page, for that page load, that it served a copy and when
it was kept. The time is the phone's clock at the moment of keeping, worded like the schedule's
"Updated 10:42". "Retry" loads the address again.

Parts of a kept page that load their own data in the browser (the "Live now" block of the Event
home, for one) get no answer and show their own "no network" state, never an old value. The builder
opens each kept page with no network and lists what each such part shows; one that shows an old
value or a broken state is fixed in the slice that keeps its page.

### The "No network" page

One page, kept when the worker installs, in the language the phone had then. It reads the address
that was asked: for an address under an Event it offers "My pass" and "My schedule" of that Event;
it always offers "Retry". For a live page it says "The live scores need the network."

It also lists the Events this phone holds something for: each Event with a stored pass, a kept
schedule or a place in the kept list of the person's Events, with its two links. A reader who lands
on it from an address with no Event still reaches a pass.

### The signed-in person's schedule

The personal space's Event page and its schedule page start with the list of the person's Events.
That read gets a copy on the phone, like the schedule's own: kept when it succeeds, read when the
network gives no answer, with its time. It is personal data: it is removed when the person leaves,
by the same step. With it, a signed-in fighter's schedule opens cold. The personal space's home is
not kept: its "No network" page lists the person's Events from that copy.

### When a person leaves

`forgetSchedules()` is the one step, and it stays the one step. It also:

- tells the worker to remove every kept page;
- removes the kept list of the person's Events;
- removes every stored pass token. Today a token outlives a sign-out, and with this work the next
  person could open the pass page with no network and show the QR code of the one before. The cost:
  a person who signs out and in again gets a new pass at the next visit with a network, and the old
  QR code stops working. The desk's search by name is the way through, as it is today.

The static files stay (they are the app, not a person's data). The same happens at each sign-in, as
for the schedules today.

The race: a page asked before the person left can arrive after the removal and be kept. The worker
closes it itself: each removal starts a new round, and a page whose request started in an older
round is shown and not kept. Nothing relies on where a sign-out lands.

### Deploys and age

- The worker's address carries the commit the server runs, as the staff app's does, so a deploy
  brings a new worker.
- A new worker does **not** remove the kept pages or their static files. A page kept before the
  deploy still opens with no network, with the scripts it was kept with. With a network, the fresh
  page takes its place. The operator deploys during a test Event; losing every copy at each deploy
  would undo the feature on the day.
- A kept page older than 7 days is removed, and so are static files no kept page names. That check
  runs when the worker starts.
- The worker file itself must be served so that a phone always gets the new one. The builder reads
  how the staff app's is served and matches it.

### The worker on every page

The root layout registers the worker on every page except the TV screens. The alert settings page
keeps asking for the permission and the push address; it no longer registers the worker itself
(one owner). `phone-alerts.ts` reads the registration as it does today.

## My calls (the operator did not rule on these — check them)

1. The wait before the copy is 5 seconds.
2. Kept pages survive a deploy.
3. A kept page is removed after 7 days.
4. The personal space's Event page and schedule are kept, with a phone copy of the list of the
   person's Events. Its home and its other pages (profile, settings, FightBook, follows, leagues)
   need the network.
5. The fighters directory, a fighter's page and the leagues pages need the network.
6. A person's page and a Workshop's own page need the network in this work.
7. The banner's time is the phone's clock, like the schedule's "Updated 10:42".
8. The privacy page says what the phone keeps, in both languages, with a new version of the text: every
   account accepts it again (ruling 1763).
9. A stored pass is removed when its person leaves the phone.
10. `/`, the list of Events, is kept: the home-screen icon opens it.
11. The login pages and the forms show the "No network" page with no network. They are never kept.
12. The "No network" page lists the Events this phone holds a pass or a schedule for.

## Slices

One commit each.

1. **The worker on every page, and the "No network" page**, with its list of the Events the phone
   holds. No page is kept yet; the browser's error page is gone. `ARCHITECTURE.md` §2.1.
2. **A person who leaves takes the pass with them.** `forgetSchedules()` removes the stored pass
   tokens. This closes a gap that exists today, before any page is kept.
3. **The pass and "my schedule" open cold.** Their pages and static files are kept; the phone copy
   of the list of the person's Events; the removal of both when a person leaves, with the worker's
   rounds; the banner.
4. **The Event's pages.** The kept list of the table, the wait for the whole page, the mark of a
   good page, the 5-second rule, the page-file test.
5. **Deploys and age.** Kept pages survive a new worker; the 7-day removal.
6. **Close**: `myclash.md` (competitors and spectators), the privacy line, the ruling rows, this
   file to the archive.

## Verification

- The worker's pure parts (which group an address is in, the static files of a page, what is old)
  have unit tests that run the file, as `push-worker.test.ts` does. The two push handlers keep
  their tests.
- One browser test on a production build: open the Event home, the pass and the schedule with a
  network; cut the network; open each again from a cold start and read the banner; open the live
  board and read "needs the network"; sign out and check that no page, no pass and no list of
  Events is left.
- The worker's tests also cover: a whole page without the mark is not kept and replaces no copy; a
  page that has not all arrived after 5 seconds gives the copy; a page asked before a removal and
  arriving after it is not kept.
- A signed-in fighter's schedule opens from a cold start with no network.
- The same by hand on one Android phone and one iPhone, installed to the home screen.
- Each guarding test is seen red with its rule removed, then restored with `git restore`.
- Between commits `gates-select.sh`; before the push the full `myclash-gates` chain, once. The pad's
  offline tests (hard rule 3) run before the push although the pad is not changed: they share the
  browser suite.

## Left to the builder

- How the worker tells a page that it served a copy, and when it was kept.
- How the kept time is stored with a kept page.
- The names of the caches and of the "No network" page's address.
- How the 5-second rule is tested without a slow test.

## Closing notes (2026-12-24)

What the build changed, and why. Each point was found by a review that read the code, by a test, or by a
production build with its network cut.

- **A tap brings no page.** Next asks for data, so a page reached by a tap is asked for once more, behind, to keep it.
  Each is one more page for the server to draw, so that is done every 10 minutes at most, not at each tap. It showed that
  all these pages shared one count of 120 reads a minute at the API: they are no longer counted (ruling 1764).
- **A tap has no time limit in Next.** The 5-second rule needed a second half: with a copy on the phone, the worker
  fails a tap whose answer has not all come. A reader who had turned away was pulled back to it, so the page
  he is on is told to the worker, by browser tab. Proved in Chromium and in WebKit.
- **"The page is good" is more than its status and its mark.** Most loaders turned a failed read into an empty list. Each
  now says that it failed, and the page is not kept.
- **A sign-out on slow wifi** ended its own request, and the login stayed. It goes on behind the next page now.
- **A sign-out with no network** left the login in the browser: with the wifi back, the next person was signed in as
  the one before. The phone notes that the sign-out is owed, and does it before a page shows anything (2026-12-25).
- **The staff app's and the organiser's sign-ins count.** They share the login: an account the phone does not know is a
  departure, and a guest is noted as the phone's owner.
- **The tabs of a Tournament that read in the browser** said "not decided yet" when their read failed. They say that they
  could not load.
- **Not in a copy**: a Tournament's standings, Pool matches, final ranking and Statistics tab, which the browser reads. A copy
  of a running Tournament opens on Standings, which says that it could not load. Ruling 1760 accepts frozen standings:
  keeping their answers is a later slice, if the operator wants it.
- **The privacy text named less than the phone keeps.** Which people and groups a reader had open, and when they last
  read their messages, never left the phone. Every `myclash:` key of a person goes with them now.
- **Known limits.** A tap whose request really fails after the reader turned away still loads its page (Next does that); so
  does one still waiting while Back loads a whole page, in WebKit. A copy outlives the right to see it (a Tournament back to draft) for 7 days at most. A page is kept in
  the language it was loaded in. The banner tells the age of the page, and the schedule under it tells its own. A cold
  schedule of the personal space has no breaks (`useProgramme` keeps no copy). After a deploy met on bad wifi, the "No network" page of the version before can
  register that version again until the next page. A second tab left open during a sign-out on
  wifi that hangs can ask for her things again. A person's page and a Workshop's own page need the network.
- **By hand, by the operator**: one Android phone and one iPhone, installed to the home screen.
