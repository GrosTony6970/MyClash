# People and registrations from Claude — plan (slice S6)

Branch `feat/mcp-event-setup` (ruling 1050), slice S6 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md` (§2, §4 S6, §4b, §5). Rulings 1049
(every change a draft), 1050, **1053** (Claude takes emails; the draft's copy is wiped), **1060**
(operator, 2026-12-20: a people draft nobody answered is closed after one day, its addresses wiped),
1061 (this plan's choices).

## In plain words

Marie pastes 24 fighters into Claude, some with an email address, and says "add them to the Lyon
Open". Claude answers: 21 to add, 2 already on the Event, 1 given twice; "AMHE Lyon" is a new club,
close to "Lyon AMHE" that MyClash knows. She says yes: the 21 are added. Claude never repeats an
address. Then "register them in the Longsword Open": Claude says who, and how many places are left.
Later "take Jean Martin out of the Longsword Open": Claude says that 3 bouts not yet fought are
deleted with it. And "who is on the Event but in no Tournament?": Claude reads the roster by name.

On a yes, an address goes on the Event's roster, as a hand add's does. The draft's own copy is wiped
by the yes, a no, a newer list, the daily clean-up when nobody answered for a day, or one of the
people erasing their account.

## Code facts (recon 2026-12-20, read at `3db410f18`)

- Import: `PersonsService.importCsv` (`persons/persons.service.ts:414-526`): parse, then one loop —
  `importDuplicateReason` (`duplicate-guard.ts:60`: the email decides when there is one, else the
  name), `pickedFor`, `clubsOfRow`, the insert, `giveProfile` (the resolver). Its report holds
  `existingEmail` (masked) and `raw` (the row, email included). The file is 1156 lines.
- Two club rules: the import takes the first look-alike (`resolveOrCreateClub`, trigram 0.4); the
  manual add takes the same name or the exact abbreviation, else makes a new unverified club
  (`resolveOrCreateClubByName`, rulings 1329-1331, after a fighter landed in a look-alike club).
- The draft page's Apply is refused on a completed Event (`@BlockOnCompletedEvent` on
  `POST :draftId/apply`), and `apply_draft` asks `isOver`: no kind asks it again.
- Register: `RegistrationsService.create` (`registrations.service.ts:157`): the profile, the cap
  (`tournament_full`, `reason` key, per insert), the next bib number, the insert; a second entry is a
  400; a team Tournament is refused by the kind trigger. That the person is on this Event's roster is
  asked only by the controller (`assertCanRegister`, `registration-authz.ts:93`).
- Unregister: `AssignmentsService.forceDeleteRegistration` (`assignments.service.ts:427`): a forfeit
  (409 `registration_in_forfeit`), a fought bout the person fights OR referees in that Tournament
  (409 with the registration id in its message and no `code`), a locked referee board with a crew on
  one of the bouts (409 `referee_board_locked`), then deletes the unplayed bouts, then the entry. No
  check-only way.
- Drafts: `organizer_ai_assistant_drafts`; three writes close one: the claim (`claimDraft`), the
  reject (`updateDraft`) and the supersede (`supersedeClaudeDrafts`, one bulk update). `draftView`
  answers the raw `proposedActions` to the page. `applyDraft` returns `appliedResults`; the page and
  `apply_draft` both ignore them.
- Privacy: `ErasureService.redactSubject(uid)` (by the account's proven address, `verifiedAddress`)
  and `anonymiseGlobalPerson`; `SubjectExportService.fetchDirect` selects `*` of every draft the
  person wrote (`actor_user_id`). `erasure.service.ts` is 399 lines, `subject-export.service.ts` 393.
- Retention: `RetentionService.runSweep`, daily 05:00 UTC; claim tokens are swept with no horizon.
- PostgREST cuts a read at 1000 rows: `readEveryRowById` is the owner of a whole read.

## Ruling 1061 — the choices this plan makes

1. **The addresses never enter the actions.** A new nullable column `people_emails jsonb` holds them,
   one entry per person of the action, in order (`null`: none). `proposed_actions_json`, the API's
   answers and the history never carry an address; a person with one has `hasEmail: true`, so the
   words can still count them after the wipe. Wiping is `people_emails: null` in the same write that
   closes the draft. A CHECK makes it a rule of the database: addresses only on a `people_add` draft
   that is open (`status IN ('draft','ready','failed')` and `applied_at IS NULL`).
2. **A draft its check refused keeps no address**: it can never be applied, so it is saved without.
3. **A people draft's actions cannot be edited** (PATCH `proposedActions` → 400 "ask for a new
   draft"): an edit would shift the addresses onto other people. No screen edits actions (ruling 993).
4. **Clubs by the manual add's rule**, not the import's look-alike: the same name or the exact
   abbreviation, else a new club to review. The words name each new club and the known one it looks
   like. Why: nobody confirms a club row by row here, and ruling 1329 closed that bug for the add.
5. **Names are matched whole** (case, accents, spaces; given-family or family-given), never as a part
   of another: in a list of 24 nobody sees that "Jean Martin" became "Jean Martin-Dupont". Several of
   one name: "Which one?" with their clubs. Every problem of a list is said in one refusal.
6. **Bulk kinds skip and report.** `add_people` (1-300), `register` (1-300) and `unregister` (1-20)
   each hold one Tournament's or one Event's list. One person's refusal at the write is reported by
   name and the rest go on. The report is one shape (`DraftReport`), shown by Claude and by the page.
7. **The roster check moves into the owner**: `RegistrationsService.create` and `addToWaitlist` refuse
   a person of another Event; the controller keeps the role bar (`assertCanManageTournament`).
8. **`register` refuses on a Tournament that is completed or archived.**
9. **`event_people`** asks the roster page's own bar (`assertEventMember`: any member of the club).
10. **Erasure closes the whole draft** that holds the address, in one conditional write: no
    read-change-write race with an Apply, and Marie's yes answers "ask again". Rare, and safe.

## Order and landings

S6a = Tasks 1-4 (people), landed on `main` alone. S6b = Tasks 5-7 (registrations), landed after. A
review after each group.

## Tasks (one commit each unless a task says two)

### Task 1 — the frame: migration 0334, the address column, the report

- `0334`: drop and add the `draft_type` CHECK by name (0333's pattern; + `people_add`,
  `registrations_add`, `registrations_remove`); `ADD COLUMN people_emails jsonb`; the named CHECK of
  ruling 1061.1. RLS unchanged (the table is closed to every web role). Replay, probes (a claim that
  keeps the addresses is refused; an open draft may hold them; another type may not), `db:review`.
- `CLAUDE_DRAFT_TYPES`, `ACTION_KIND_TO_DRAFT_TYPE` (`add_people`, `register`, `unregister`),
  `ONLY_KIND`, `ID_FIELDS` (`tournamentId` for the last two), `PER_TOURNAMENT_TYPES` (the last two),
  web `DraftType`, EN/FR type labels. The ids inside a list (`personId`, `registrationId`) are checked
  by the kind's `faults`: `checkIds` reads top-level fields only.
- The engine, in a new leaf `organizer-ai-assistant/draft-emails.ts`: split the addresses out of an
  `add_people` action at the save; put them back, in memory only, in `applyDraft` after the row is
  read; `people_emails: null` in the claim, the reject and the supersede. `updateDraft` refuses an
  edit of a people draft's actions.
- `DraftReport` (`packages/types`): `{ done, skipped, notSaved, withoutProfile?, newClubs? }`, names
  only. `apply_draft` answers it as `report` for these kinds; `apply` results of the other kinds stay
  unread.
- Tests assert the three closing writes' whole payload, that no stored action, no answer, no audit
  payload and no `validation_state` holds an address (deep search for `@`), and the edit refusal.

### Task 2 — `draft_people` (kind `add_people`) — two commits

- Commit A, the owner: the row loop of `importCsv` becomes one method that takes rows and how a row's
  club is found; `importCsv` behaves as before (its tests untouched and green). New
  `addPeople(eventId, people, actorUserId)` runs it with `resolveOrCreateClubByName` and answers a
  `DraftReport`: never `existingEmail`, never `raw`.
- Commit B, the kind. A leaf `persons/people-preview.ts` (functions over `db`, as S4's: the tool deps
  have no `PersonsService`) says, for a list: who is added, who is skipped and why
  (`importDuplicateReason`), whose name another person of the Event already has (added all the same,
  because the address decides: the words warn), and each club: known, or new with the closest known
  name. The club rule itself has ONE owner, shared with `resolveOrCreateClubByName`.
- Action `{ kind, people: [{ givenName, familyName, club?, hemaRatingsId?, hasEmail? }], skipped,
newClubs }`: only the people to add. `faults`: 1-300; names by `createPersonSchema`'s own rule, no
  uuid; the address by the import's own rule (export it), never echoed in a fault: "The email of Marie
  Dupont is not an address". Nobody left to add: a refusal, no draft.
- `misfit`: none but the Event gone; a person added by hand since is skipped and reported at Apply.
- Tool `draft_people(event, people)`. The description: pass an address only when the person gave it;
  MyClash keeps it only until the answer, one day at most, and never shows it back; tell the person
  who is skipped, each new club and its look-alike; a long list goes in several drafts, each applied
  before the next. Words EN/FR in a new component file (`DraftActionsView.tsx` is at 394 lines).
- The page: after Apply, the report in words beside `applySuccess` (skipped, not saved, new clubs).

### Task 3 — the privacy reach (rulings 1053, 1060) — two commits

- A leaf `privacy/draft-addresses.ts`, the one owner of "an open draft that holds this address"
  (`.contains('people_emails', JSON.stringify([address]))`, lower-cased as stored).
- Commit A, erasure and export. `redactSubject`: first, every open draft holding the proven address is
  rejected and wiped (one conditional write), counted in the receipt. `anonymiseGlobalPerson`: the
  same for the addresses of the profile and of the rows linked to it, read BEFORE they are cleared (a
  retry could not find them after). Export: the person's own entry in such a draft (name, club, HEMA
  id, address, Event, date), never the other people's. And the organiser's own export of the drafts
  they wrote leaves out `people_emails` and the people's names (Art. 15(4): other people's data).
- Commit B, ruling 1060: `runSweep` rejects and wipes each open `people_add` draft holding addresses
  created more than one day ago. The draft keeps why in `error` as a code (`people_draft_unanswered`,
  `people_draft_erased`); the draft page words both, EN/FR.

### Task 4 — `event_people`, version, docs

- Tool `event_people(event, tournament?, search?, limit?, offset?)`, read-only: each person of the
  Event by name and club, with each Tournament they are in and how (registered, checked in, waiting
  list, withdrawn; a team Tournament by the team's name). `total` before the cap; `limit` 1-300. Whole
  reads (`readEveryRowById`), names through `plainText`. No address, no birth date, no id.
- `MCP_SERVER_VERSION` 1.15.0; ARCHITECTURE: new §28.5i, §26.4 (types, the address column and its
  CHECK), the persons section, the privacy section (erasure, export, the sweep).

### Task 5 — the registration owners

- Ruling 1061.7: the roster check in `create` and `addToWaitlist`, the same 400 for a person of
  another Event and for no such person; `assertCanRegister` and its test go.
- `forceDeleteRegistration(id, { checkOnly: true })`: every check, no write, and the ids of the bouts
  the delete takes; the fought-bout 409 gains a `code` (`registration_has_started_bouts`); its message
  and `blockingMatches` stay for the page.

### Task 6 — `draft_registrations` (kind `register`)

- One owner of a person by name at an Event, `persons/person-by-name.ts` (ruling 1061.5; the model is
  `lices/lice-by-name.ts`).
- Action `{ kind, tournamentId, name, entrants: [{ personId, name, seed? }], skipped, placesLeft }`.
  `faults`: 1-300, uuid ids, no person twice, a seed ≥ 1 given once. The tool refuses in words: a team
  Tournament (its teams are set in MyClash), an ended Tournament, names not on the Event ("add them
  first with draft_people"), several of one name, more people than places left (says how many).
  Already entered: skipped, and said as they stand (registered, waiting list, withdrawn).
- `misfit` (before the claim and after): the Tournament gone, renamed or now of teams → changed; the
  Tournament over → its own 409; a person gone or renamed → changed; fewer places than
  people still to enter → 409 `tournament_full`. A person entered since is skipped and reported.
- Apply: the owner's `create`, one by one in the order given; a refusal of one is reported.

### Task 7 — `draft_unregistrations` (kind `unregister`), docs, close

- Action `{ kind, tournamentId, name, entrants: [{ registrationId, name, bouts }], bouts }`: `bouts` is
  the count of different bouts deleted. The tool asks `checkOnly` for each and refuses by name whoever
  cannot go: a bout started or ended ("withdraw them in MyClash": the results stay), a forfeit, a
  locked referee board.
- `misfit`: `checkOnly` again; its 409s by code in our own words; another count or name → changed.
- Words: they leave the Tournament, its Pools and its bracket; N bouts not yet fought are deleted.
  The description adds that deleting the last unfought bout can end the Tournament.
- `OUR_CONFLICTS` scoped per kind; EN/FR on the page for every code; `MCP_SERVER_VERSION` 1.16.0;
  §28.5i extended; the design's S6 heading "built"; this plan and every citation of it deleted.

## Decisions after the cold plan review (2026-12-20) — they override everything above

The review found 0 BLOCKER, 7 MAJOR, 12 MINOR. All folded; the facts were checked in the code.

Before S6a:

- **M1 No address in another field.** `faults` refuses an `@` in a given name, a family name, a club or
  a HEMA Ratings id, and caps the id, in words that give the place in the list ("person 3"), never the
  text. The tool asks `faults` BEFORE `saveDraft`: a `failed` draft is stored whole. The tool's
  schema takes the address as a plain capped string, so our fault words it, not the SDK.
- **M4 Ruling 1060 runs with the retention switch off**: before the `enabled` check (test with
  `enabled: false`). It closes EVERY open `people_add` draft older than a day, addresses or not.
- **M5 True words.** The tool says: "On yes, the address goes on the Event's roster. The draft's copy
  is wiped at the answer, or within two days without one" (a daily job with a one-day limit).
- **M6 Nothing leaves a bulk `apply` after its first write.** Each loop catches EVERY throw per person
  (404 and database faults too), logs its reason with no name, and reports the person. Else
  `applyRowAction` would turn a 404 in the middle into "nothing was written". Tests: a 404 and a 500
  in the middle of the list.
- **M7 The organiser's own export** goes through one scrub for all THREE types, built in Task 3:
  `people_emails`, `proposed_actions_json`, `validation_state`, `error` and `summary` left out.
- **One neutral closing code**, not two: `people_draft_closed`, worded EN/FR "MyClash closed this draft
  and removed its addresses. Ask for a new one." Why one: "erased" on a draft of one person would tell
  Marie who left. `closedReason` reads it, so her yes hears the same; the Platform log words it and
  names nobody as the one who rejected it.
- **Anonymisation** reads the addresses per profile, inside `anonymiseProfile`, before its two updates:
  the profiles merged into it are covered too.
- **`DraftReport`** also lists who cannot be matched at other Events (no club, HEMA Ratings id or
  address), as the import does. `resolveOrCreateClubByName` answers `{ id, created }`.
- **The roster is read whole** (`readEveryRowById`) by the import, `addPeople` and the preview: one read
  stops at 1000 people, and the next import would add the rest twice. Its own commit, first.
- An all-null address list is stored as SQL NULL.
- **Line caps:** `erasure.service.ts` is at 400 and not in the baseline, `subject-export.service.ts` at
  394, `createDraftFromAction` at 50, `anonymiseGlobalPerson` at 49, `forceDeleteRegistration` at 47:
  new code goes in leaves, and something moves out of a full file first. No new baseline entry.

Before S6b:

- **M2 An edited draft cannot reach another Event.** The actions of all three types cannot be edited
  (ruling 1061.3 widened). `misfit` reads the Tournament by `event_id` and the entries by
  `tournament_id`, BEFORE `checkOnly` (the owner's 404 names the id): an id not found is "changed".
- **M3 Bib numbers.** `nextBibNumber` sorts descending with NULLs first, so one person on the waiting
  list makes the next bib 1 for everybody. `nullsFirst: false`, the order argument asserted. Its own
  commit before Task 6.
- **The roster check is the first line** of `create` and `addToWaitlist`: the profile step before it
  can make a profile for another Event's person and answers a 404. The controller's cases of
  `assertCanRegister` are rewritten against the service, not dropped.
- **Places left has one owner**, read by `create`, the tool and `misfit`. Its 409 has no message: the
  report words it by its `reason`.
- **The waiting list on a delete.** `forceDeleteRegistration` leaves a gap in the queue, which then
  reads as full too early; `delete` closes it. One helper, both doors. Its own commit. The words say
  that nobody moves up from the waiting list.
- `register` after the Pools are drawn: the words say the people are in no Pool yet.
- The `checkOnly` calls of one draft run in parallel.

## Every task

S1's draft gate; `saveDraft`; `expectNoRawIds`, and for this slice no `@` at any depth; select strings
and filter arguments asserted; each guard falsified; EN/FR (hard rule 6); made-up people in fixtures
(hard rule 7); `gates-select.sh` between commits; the browser suite before landing.

## Named, not built

- 300 people take the import's time, about ten seconds; the import has the same cost and no cap.
- An address that reaches an Apply already running when the erasure lands is written after it, as an
  import's is (`erasure.service.ts`, the race it names).
- The names in a draft's history stay after an account's erasure, as they do on results and in the
  audit log; only the address goes.

## Out of scope

Teams (S9), the waiting list from Claude, a withdrawal or a check-in from Claude, editing or deleting
a person of the Event, birth dates and gender, photos, the CSV file itself.
