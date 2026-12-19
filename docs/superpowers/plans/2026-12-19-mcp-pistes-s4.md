# Pistes and venues from Claude — plan (slice S4)

Branch `feat/mcp-event-setup` (ruling 1050), slice S4 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md` (§2, §4 S4, §4b, §5). Rulings 1049
(every change a draft), 1050 (approved; one branch), 1057 (this plan's choices, below).

## In plain words

Marie tells Claude "add four pistes: Piste 1 to Piste 4, Piste 1 in red". Claude shows: "I will add
4 pistes to the Lyon Open, after its pistes Main Hall A, Main Hall B: Piste 1 (red), Piste 2, Piste 3,
Piste 4. Shall I?" A "yes" adds them. Later: "rename Piste 4 to Finals piste" (a rename draft), "delete
Piste 3" (the words say "2 bouts lose their piste; 1 scoring login loses it"), and "use our venue
Gymnase Jean Moulin" (the words say which pistes the venue copies in). A piste where a bout has
been fought is never deleted: Claude says so before any draft, and MyClash refuses it at every door.

## Code facts (recon 2026-12-19; `recon-setup.md` §A)

- `LicesService` (`lices/lices.service.ts`): `create` (:44, one row; bar EDITOR via
  `assertCanManageEvent`), `update` (:70), `delete` (:137, bar `assertCanManageLice`, no check of
  what the piste holds). DTO `lices/dto/lices.dto.ts`: name 1-100, colorHex `#rrggbb`, sortOrder ≥ 0.
  No unique piste name in the database. The schedule board adds a piste with
  `sortOrder: lices.length` (`schedule/grid.tsx:647`); no web screen deletes or renames an Event's
  piste (only the venue catalogue's, `venues/page.tsx:570`).
- What a piste's delete reaches (`0001_init.sql`, `0018`, `0179`, `0279`): `matches.lice_id` SET
  NULL; `event_staff_lice_assignments` CASCADE (a scoring login's pistes);
  `referee_assignments.lice_id` CASCADE (lice-scope duties: no code writes one now);
  `scoring_device_sync_reports.lice_id` SET NULL. A workshop session has no piste: 0088 dropped
  `workshop_sessions.lice_id` (it points at a venue and an area).
- A fought bout: `matches/fought-match.ts` (`FOUGHT_STATUSES`, `hasBeenFought`: `started_at` set or
  running/paused/completed). A voided bout may never have run (`matches.service.ts:289-294`).
- Piste names are matched three ways today: `fold` (`mcp/tools/match-by-code.ts:13`, case and
  accents) in `draft_match_schedule`'s `liceByName` (`draft-match-schedule.ts:72-82`);
  `foldLiceName` (`staff.service.ts:116`) for the public piste screen, which finds its piste by the
  name in its address (`staff.service.ts:1181-1203`); `namedBest` (substring).
- Venues (`venues/venues.service.ts`): `setEventVenues` (:407) reconciles the WHOLE set (removes
  venues not listed, deleting their pistes); `ensureEventVenueLinked` (:534) links ONE venue
  idempotently and copies its catalogue (`seedLices`, only a venue that hosts Tournaments, only when
  the Event has none of its pistes yet); it asks no role (its caller does).
- Draft engine (S3's frame): `CLAUDE_DRAFT_TYPES` (dto :19), `ACTION_KIND_TO_DRAFT_TYPE` (service
  :186), `ONLY_KIND` (:207), `ID_FIELDS` (:113), `validateActions` (:923, one action per Claude
  draft), `validateActionShape` (:984), `assertAppliable` (:615, `assertEventDraftFits` before the
  claim), `applyAction` (:777); `event-actions.ts` holds one kind family's checks, reads, Apply and
  words; `NAMERS` (`readable-draft.ts:345`); `ReadableDraftAction` (`packages/types`);
  `DraftActionsView` (web-admin); `apply-draft.ts` `OUR_CONFLICTS` (:50); migration 0331 (the
  CHECK, 0287's pattern). Last migration 0331. MCP server 1.11.0.
- `OrganizerAIAssistantModule` imports neither `LicesModule` nor `VenuesModule`; neither of those
  imports the assistant (no cycle).
- `event_info` (`mcp/tools/event-info.ts`) lists no piste: Claude cannot name one before a rename
  or delete.

## Ruling 1057 — the choices this plan makes (design §4 S4 leaves them open)

1. **`link_venue` goes through `ensureEventVenueLinked`, not `setEventVenues`.** The reconcile
   takes the whole set: a set read a moment before Apply would delete the pistes of a venue another
   save linked in between. The one-venue owner adds and never removes. Cost if wrong: none found;
   unlinking a venue stays in MyClash.
2. **A piste name is unique in its Event, through Claude.** `create_lices` refuses a name the Event
   has or one given twice; `rename_lice` refuses a taken name (case and spaces ignored). Claude names
   pistes by name, so two equal names could never be told apart. MyClash's own forms are unchanged.
   Cost if wrong: Claude refuses a name the schedule board would take.
3. **The started-bout refusal lives in the owner**, `LicesService.delete`: 409
   `lice_has_started_bouts`, at every door (the HTTP DELETE too). Design §4b puts every pre-check
   in `applyAction` or the owner; the owner is the one place no door skips. Cost if wrong: a raw
   API call can no longer delete a piste with a fought bout (no screen does it today).
4. **The delete's words count two things** (amended by B1 below), both stored in the draft and
   compared at Apply: the bouts that lose their piste and the scoring logins that lose it. Any
   count that changed refuses as "changed since shown".
5. **Four draft types, one per kind**, so a draft of one kind never supersedes a draft of another
   (design §4b: a new draft supersedes the same person's older open one of the same type):
   `lices_add` (`create_lices`), `lice_rename` (`rename_lice`), `lice_delete` (`delete_lice`),
   `venue_link` (`link_venue`). One action per draft (`ONE_EVENT_ACTION`'s rule).
6. **`create_lices` is one insert** (a new `LicesService.createMany`), so "nothing ran" stays true
   on a refusal; at most 50 pistes per draft; they go after the Event's last piste in the order
   given. `create` keeps its one-row door.
7. **`event_info` lists the Event's pistes by name** (`pistes: string[]`, in order), the list the
   public piste read gives the same visitors.

## Tasks (one commit each unless a task says two)

### Task 1 — the frame for S4's kinds

- Migration 0332 (0331's pattern: drop `organizer_ai_assistant_drafts_draft_type_allowed` by name,
  no IF EXISTS, add a named CHECK with all eleven types). `CLAUDE_DRAFT_TYPES` gains the four;
  `ACTION_KIND_TO_DRAFT_TYPE`, `ONLY_KIND` gain them; `ID_FIELDS` gains `rename_lice` /
  `delete_lice: ['liceId']`, `link_venue: ['venueId']`. The web `DraftType` union and the EN/FR
  `organizer.aiAssistant.types.*` labels gain the four; the form's `DRAFT_TYPES` array does not.
- A new engine file `lice-actions.ts` (the `event-actions.ts` model): the kinds' checks, reads,
  Apply and words. The service gains one branch each in `validateActionShape`, `assertAppliable`
  and `applyAction`, calling it (the service file is over the cap: no logic in it).
  `OrganizerAIAssistantModule` imports `LicesModule` and `VenuesModule`; the API boots (Nest module
  cycles show only at a real boot: start the built API once and read `/health`).
- DB replay + probes for 0332 (fresh postgres:17 container the implementer names and removes).

### Task 2 — `draft_pistes` (kind `create_lices`)

- Action `{ kind: 'create_lices', lices: [{ name, colorHex: string | null }] }`, 1-50 entries, each
  through the lice DTO's own rules (one owner: export its name and colour rules).
- Checks (`lice-actions.ts`, asked by the tool, at save, before the claim, after it): the shape; no
  name twice in the list; no name the Event already has (read at the tool, before the claim, after
  it). Before the claim a taken name is a 400 in words; after it, `event_changed`.
- Apply: `LicesService.createMany(eventId, lices, userId)` — the owner's editor bar, one insert,
  `sort_order` after the Event's highest (the race: two adds at once can share a sort order; the
  board orders them by name then — name it in the owner).
- Words: `ReadableDraftAction` `{ kind: 'create_lices', pistes: [{ name, color: string | null }] }`;
  the namer reads the stored names; EN/FR "Add pistes: …"; `DraftActionsView` (a colour shows as a
  swatch with its hex as text, never colour alone).
- Tool `draft_pistes(event, pistes: [{ name, color? }])`: the draft gate (maintenance first …),
  the checks, `saveDraft`. HTTP tool list + annotations + read-only mode.

### Task 3 — `draft_piste_rename` (kind `rename_lice`)

- Action `{ kind: 'rename_lice', liceId, before, name }`. The tool finds the piste by name
  (`namedBest`; none → "No piste named X at E. Its pistes: …"; several → "Which one? …"; an exact
  name shared by two → "Two pistes share this name: rename one in MyClash first").
- Checks: the shape; at the tool, before the claim and after it: the piste is still this Event's
  and still named `before` (else `event_changed`), the new name is free (else the 400 / after the
  claim `event_changed`).
- Apply: `LicesService.update(liceId, { name }, userId)`.
- Words: `{ kind: 'rename_lice', before, after }` from the stored values (a deleted piste still
  reads by name, design §4b).

### Task 4 — `draft_piste_delete` (kind `delete_lice`) and the owner's refusal (two commits)

- Commit A, the owner: `LicesService.delete` counts the piste's bouts past `scheduled` and refuses
  with 409 `lice_has_started_bouts` (words with no id). Tests: refuses; deletes a piste with only
  scheduled bouts; the count's select string and filters asserted. The race named: a bout started
  between the count and the delete loses its piste.
- Commit B, the kind: action `{ kind: 'delete_lice', liceId, name, bouts, staffLogins }` (the three counts as read when drafted). The tool finds the piste as in Task 3 and
  refuses a started bout in words before any draft. Before the claim and after it: the piste is
  still this Event's, still named `name`, each count unchanged (else `event_changed`), no started
  bout (before the claim a 400 in words; after it `event_changed`). Apply: `LicesService.delete`.
  `apply-draft.ts` passes `lice_has_started_bouts` in its own words (`OUR_CONFLICTS`, it refuses
  before any write). Words: "Delete piste X: N bouts lose their piste, K scoring logins lose it" (each part only when not 0).

### Task 5 — `draft_venue_link` (kind `link_venue`)

- Action `{ kind: 'link_venue', venueId, venue, copies: string[] }`: the venue's name and the piste
  names its link will copy (empty when the venue hosts no Tournament, its list is empty, or the
  Event already has pistes there — the owner's own rule, read by one helper the tool and Apply
  share).
- The tool finds the venue among the Event's club's venues by name (`namedBest`; none → "No venue
  named X in club C. Its venues: …"; already linked → refusal in words; creating a venue stays in
  MyClash).
- Checks before the claim and after it: the venue is still the club's and named `venue`, still not
  linked, `copies` unchanged (else `event_changed`). Apply: `VenuesService.ensureEventVenueLinked`.
- Words: "Use venue V: copies its pistes A, B, C" or "copies no piste".

### Task 6 — `event_info` lists the pistes; version and docs

- `event_info` gains `pistes` (names, in order; asserted select string).
- `MCP_SERVER_VERSION` → 1.12.0 (and the HTTP test). `docs/ARCHITECTURE.md` §28.5g "Pistes and
  venues from Claude (S4)", the §28.5d writing-tool count, §26.4's Claude-only types, and the
  lices section for the owner's new refusal and `createMany`.

## Every task

- The draft gate of S1 (maintenance first, the Event by slug through the public gate, admin bar,
  an Event over refuses); `saveDraft` (supersede, confirmation); `expectNoRawIds` on every answer;
  names only.
- Every new DB read or write asserts its select string and filter arguments.
- Each guard has a test that goes red without it (falsified, red line in the report).
- `gates-select.sh` between commits; the browser suite before landing (web-admin changes).

## Decisions after the cold plan review (2026-12-19) — they override the tasks above

- **B1 No workshop-session count.** A workshop session has no piste (0088 dropped the column). The
  delete's words and stored counts are two: bouts that lose their piste, scoring logins that lose
  it. Choice 4 of ruling 1057 is amended so.
- **M1 "Fought" is the owner's.** `LicesService.delete` refuses when a bout on the piste is fought
  by `fought-match.ts`'s rule (`started_at` set, or a status in `FOUGHT_STATUSES`; the query built
  from the set, never the strings again). A voided bout blocks nothing. The "lose their piste"
  count leaves voided bouts out.
- **M2 One piste-by-name owner.** `draft_match_schedule`'s `liceByName` moves to one shared module
  that compares `fold(name.trim())`. The unique-name check, rename, delete and the schedule draft
  all use it. Rename and delete match the exact folded name only, never a substring; none → the
  Event's pistes listed.
- **M3 Claude never makes two equal names.** `link_venue` refuses a venue whose copied pistes clash
  with an Event piste, naming the clashes ("rename Piste 1 first"). Pistes that already share a name
  (made in MyClash) are told apart by venue ("Piste 1 (Gymnase Jean Moulin)", "Piste 1 (no
  venue)"); two in one venue with one name refuse, naming the limit.
- **M4 Every new Apply refusal has a code worded on the page.** `lice_has_started_bouts` and
  `lice_name_taken` are 409s with codes, before the claim and in the owner; `applyFailureMessage`
  (`web-admin/src/lib/discard-refusal.ts`) words each in EN and FR, with tests. After the claim, a
  misfit stays `event_changed`; `OUR_CONFLICTS` passes the two codes.
- **MINORs, folded:** the rename and delete words say a piste screen open on the old name stops
  showing it (m1); rename and delete take one piste each, and their tool descriptions say "one at a
  time: apply this one before the next" (m2); the copy rule is a VenuesService method `seedLices`
  itself calls, the tool and Apply call the same (m3); "already linked" refuses only when the venue
  is linked and nothing is left to copy (m4); names are trimmed before their checks, a name shaped
  like an id refuses, stored names are worded through `plainText` (m5); the namers live in
  `lice-actions.ts` and `NAMERS` points at them, and the complexity baseline is re-pointed (m6).
- **NITs, folded:** `event_info` orders pistes by `sort_order`, then `id`; `setEventVenues` deletes
  pistes of a venue only with no bout at all (stricter than the owner's refusal), so "every door"
  holds; the shared sort order of two adds at once is named in `createMany`.

## Out of scope

Creating, editing or deleting a venue; unlinking a venue; a piste's venue area, place label or
order after creation; staff logins (ruling 1048).
