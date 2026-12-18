# Claude lists the Events a person organises — plan

Branch `feat/mcp-organiser-events`, worktree `.claude/worktrees/mcp-organiser`. Ruling **1044**
(operator, 2026-12-18).

## In plain words

The first real Connect from claude.ai (2026-12-18) showed a gap. Claude asked "which Events can I
see?" and got none. The account organises Events, but `whoami` and `my_events` list only the Events
where the person fights, referees, teaches or attends a Workshop. Every organiser tool (referee
swap, the drafts, the Tournament questions) takes an Event slug "from `my_events`". So an organiser
could use them only by typing the slug from memory, and the admin address shows an id, not a slug.

After this change:

- `whoami` and `my_events` also list every Event of each club where the person is an **editor,
  admin or owner**. Such an Event carries the role word **"organiser"**.
- An Event where the person both organises and fights (or referees, …) shows once, with every role.
- A **test** Event of their club is listed too, with `kind: "test"`. The personal space still never
  lists a test Event: this changes Claude's list only, not the web page.
- Read-only, scorekeeper, referee and workshop-lead club members see no more than today.
- A platform super admin who is not a member of a club does not get that club's Events.
- Still no id anywhere in the answer.

## Ruling 1044 (operator, 2026-12-18)

- Organiser Events go into `my_events` (and `whoami`), not a separate tool.
- Who counts: club role **editor and above** (`MANAGE_EVENT_ROLE`, the bar of the referee swap, the
  lowest bar of any organiser tool). Role word "organiser".
- Built now, before the rule-8 lock, on its own branch in a worktree.

## Code facts (recon, 2026-12-18)

- `whoami` (`tools/whoami.ts:24`) and `myEvents` (`tools/my-events.ts:46`) each call
  `deps.meEvents.listMyEvents({ userId, staff: null })` and map its role flags with `ROLE_WORDS`.
- `listMyEvents` (`me/me-events.service.ts:397`) unions competitor, referee, Workshop and
  instructor rows. `mapEvent` (`:1155`) drops every test Event: the personal space never shows one.
- Its sort is inline (`:552`): live (`running`/`published`) first, then newest start date.
- Tournaments are read by `fetchTournamentsForEvents` (`:1087`, private): `id, event_id, slug, name,
weapon, status`, ordered by name.
- Club roles, lowest first: `read_only, scorekeeper, referee, workshop_lead, editor, admin, owner`
  (`packages/types/src/org-role.ts`). `rolesAtLeast(min)` gives the list for an `.in()`.
  `MANAGE_EVENT_ROLE = 'editor'` (`common/auth/event-authz.ts:33`).
- An editor+ member is an insider of every Event of the club (`isInsider`, any role), so every
  Tournament of the Event is visible to them: no per-Tournament gate is needed.
- The HTTP test double gives `MeEventsService` only `listMyEvents` and `getUpcoming`
  (`mcp.http.test-helper.ts:115`): it needs the new method.

## Tasks

### Task 1 — `MeEventsService.listOrganisedEvents(userId)` (one commit)

`apps/api/src/modules/me/me-events.service.ts`:

- `listOrganisedEvents(userId: string): Promise<OrganisedEvent[]>`, with
  `OrganisedEvent = { event: MyEventInfo; tournaments: { slug: string; name: string; weapon: string | null }[] }`.
  1. `organization_members` `.select('organization_id')` `.eq('user_id', userId)`
     `.in('role', rolesAtLeast(MANAGE_EVENT_ROLE))`. No row → `[]`, and no further read.
  2. `events` `.select('id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode')`
     `.in('organization_id', orgIds)`. Test Events are KEPT.
  3. Tournaments through `fetchTournamentsForEvents` (reuse, not a copy).
  4. Sorted by the shared comparator (below).
  - Each failed read throws (a 5xx), never an empty list: a failed read must not read as "you
    organise nothing".
- Split `mapEvent` into `toEventInfo(row)` (the mapping, no filter) and `mapEvent` (drops a test
  Event, then `toEventInfo`). One mapper; the personal space's filter is unchanged.
- Extract the inline sort into an exported `byLiveThenNewest(a: MyEventInfo, b: MyEventInfo)`;
  `listMyEvents` uses it (same order, no behaviour change).

Tests (`me-events.organised.test.ts`, new):

- The membership read: the exact select string, `eq('user_id', …)`, and `in('role', ['editor','admin','owner'])`.
- The events read: the exact select string and `in('organization_id', [the org ids])`.
- A test Event is listed, with `kind: 'test'`.
- No membership → `[]`, and the events table is never read.
- A failed membership read and a failed events read each throw.
- The order: live first, then the newest start date.
- Falsify: remove `rolesAtLeast(...)` filter → the role test goes red; drop the test-kind keep
  (call `mapEvent`) → the test-Event test goes red.

### Task 2 — Claude merges the two lists (one commit)

`apps/api/src/modules/mcp/tools/`:

- `RoleWord` gains `'organiser'`.
- A new leaf `person-events.ts`: `personEvents(caller, deps)` reads `listMyEvents` and
  `listOrganisedEvents` in parallel and merges by Event id. An Event in both keeps its personal
  entry and gains `'organiser'`; an organiser-only Event becomes an entry with `roles: ['organiser']`,
  its Tournaments (`registered: false`, `poolName: null`, `team: null`), and empty `refereeOf` and
  `teaching`. The result is sorted with `byLiveThenNewest`.
- `whoami` and `myEvents` both read `personEvents` (one owner of the merge). Their output shapes do
  not change, beyond the new role word and the extra Events.
- Tool descriptions: `whoami` and `my_events` say they include the Events the person organises.
- `MCP_SERVER_VERSION` 1.7.0 → 1.8.0 (the answer changed); `mcp.http.test.ts` follows.
- The HTTP test double gains `listOrganisedEvents` (default `[]`).

Tests:

- `my-events.test.ts` / `whoami.test.ts`: an organiser-only Event is listed with `['organiser']`;
  an Event in both lists shows once with both role words; the merged order; `expectNoRawIds` on the
  answer (an organiser Event's Tournament ids never reach it).
- Falsify: drop the merge-by-id → the "shows once" test goes red.

### Task 3 — Docs (one commit)

- `docs/ARCHITECTURE.md` §28.5 (`whoami`) and §28.5a (`my_events` row): the organiser Events,
  the editor bar, test Events listed for organisers only, ruling 1044.
- The closing commit deletes this plan.

## Out of scope

- The web personal space (`/me/events`): unchanged.
- The bars of the tools themselves (drafts and Tournament questions stay admin+, the referee swap
  editor+).
- A super admin's view of every club.

## Verification

`gates-select.sh` between commits; the full `mcp-gates.sh` chain before landing; landing as ruling
1013 did (merge `origin/main`, gates, push `HEAD:main` fast-forward, read CI, delete branch and
worktree). The browser suite is not affected (no web change); run it only if the gates say a web
workspace is touched.
