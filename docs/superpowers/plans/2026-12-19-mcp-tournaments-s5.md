# Tournament settings from Claude — plan (slice S5)

Branch `feat/mcp-event-setup` (ruling 1050), slice S5 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md` (§2, §4 S5, §4b, §5). Rulings 1049
(every change a draft), 1050, 1057 (S4's frame), **1058** (operator, 2026-12-19: Claude also
publishes a Tournament or puts it back to draft, only draft ↔ published), 1059 (this plan's choices).

## In plain words

Marie tells Claude "add a Longsword Open: Pools of 6, two pool rounds, the top 16 to a bracket, 48
places, 10 on the waiting list, ruleset TF v1". Claude shows every setting in words and asks. Later:
"make the Pools 7", "raise the cap to 64", "rename it Longsword Open Feder" (a settings draft that
shows each setting before → after); "publish the Longsword Open" (it appears on the Event's public
page); "delete the Sabre Open" (the words say how many registrations and bouts go with it). What
MyClash refuses in its own settings screen, Claude refuses in words before any draft, and Apply asks
again.

## Code facts (recon 2026-12-19; `recon-setup.md` §B; re-check line numbers)

- Create: `EventsService.createTournament` (`events.service.ts:3147`, admin), `createTournamentSchema`
  (`events/dto/events.dto.ts:392-440`, strict): name, slug, weapon, rulesetCode/Version, format
  (whole `tournamentFormatSchema`, `events/tournament-format.ts:67-90`, whose `superRefine` asks
  `formatIssues`), color (≤32), maxParticipants (1-1000), maxWaitlist (≥0), entrantKind,
  teamDefaultSize (1-10), blindLineUp, plus rules fields Claude never sets. `assertFitsKind`
  (`tournament-kind.ts`): a team runs its four cards only.
- Today's draft: `draft_tournament` (`mcp/tools/draft-tools.ts:68-99`) — name, slug, weapon, ruleset,
  a format CARD id; `create_tournament` is a FORM kind (type `tournament_config`, in
  `ORGANIZER_AI_DRAFT_TYPES` and `ACTION_CONTRACT`); Apply (`organizer-ai-assistant.service.ts`
  `applyAction`) passes name/slug/weapon/rulesetCode/`withCard(DEFAULT_FORMAT, card)` only.
- Edit: `updateTournament` (`:3351`, admin) owns every lock: kind switch once an entrant
  (`kindColumnsOfSave`, 409), `formatColumnOfSave` (`tournament-format.ts:174`: 409
  `tournament_completed`, `format_drops_phase`, `format_round_drawn`, `ranking_card_settled`), the
  ruleset after start (`needsAudit`), the conditional write (`writeTournamentSave` :3733), and a
  format save that may END the Tournament (`settleAfterFormatSave` :3779, ruling 81).
- Delete: `deleteTournament` (`:4250`): 403 when running/completed/archived or a bout past
  `scheduled` (`assertNoRecordedResults`: a voided bout counts); one delete, the cascade takes the
  bouts and registrations. Its refusal is a **403** — `apply-draft.ts`'s `adminRefusal` would word
  any 403 as "only admins".
- Status: the page writes `PATCH tournaments/:id {status}` (`tournaments/page.tsx:182-185`, any
  status); `publishTournament` / `unpublishTournament` (`:4316-4322` → `setTournamentStatus` :4324)
  write from ANY status (the Event had the same flaw until S3's `f1c09c7de`). A Tournament turns
  `running` on its own: a publish draft applied late could write `draft` over `running`. No check
  refuses a publish today. `PUBLIC_TOURNAMENT_STATUSES` (`common/auth/competition-visibility.ts:26`):
  a draft Tournament is hidden, also on a published Event.
- Reads: `event_info` lists only public Tournaments; nothing tells Claude a Tournament's format,
  ruleset, kind, caps or status (handoff "named, not fixed").
- The frame: S4's `LICE_KINDS` registry (`organizer-ai-assistant/lice-actions.ts`: `faults`,
  `misfit`, `apply`; one 404 catch in `applyLiceAction`); `event-actions.ts` (S3) is separate. The
  engine test file `organizer-ai-assistant.lice-drafts.test.ts` is at 386 lines.

## Ruling 1059 — the choices this plan makes

1. **`create_tournament` grows for every source.** The action may hold the whole create set Claude
   sets (entrant kind, team size, blind line-up, a whole format or a card, cap, waitlist, colour,
   ruleset version). One function builds the create DTO from an action; the draft check parses it
   with `createTournamentSchema` (one owner) and `assertFitsKind`; Apply passes that DTO. The in-app
   chat's `ACTION_CONTRACT` is NOT widened (its model keeps sending the card); a PATCHed draft is
   checked the same.
2. **Three Claude-only kinds, three types** (migration 0333): `update_tournament`
   (`tournament_settings`), `delete_tournament` (`tournament_delete`), `set_tournament_status`
   (`tournament_status`).
3. **One registry for Claude's kinds.** `LICE_KINDS` becomes the frame of every Claude kind that
   names a row (pistes, venues, Tournaments): one file of the frame, one file per kind family; the
   service keeps one branch. S3's Event kinds stay where they are.
4. **Settings Claude may change:** name, weapon, ruleset (code and version, only before the
   Tournament starts: after, the audited re-pin is MyClash's), format, cap, waitlist, colour, kind
   and team size (refused once an entrant). Never: status (its own kind), logo, the scoring and
   lock settings, penalties, forfeit rules, team rules, weapons per seat, the Armoury.
5. **Every refusal of the owner is asked first.** The draft tool and Apply before the claim ask the
   owner's own checks (`formatColumnOfSave` read-only part, the kind switch, the ruleset clock),
   never a copy. The owner's 409 codes pass in their own words through `apply_draft` (allow-list)
   and are worded EN/FR on the page (reuse the settings screen's keys).
6. **Delete refuses with a 409 code before the claim** (`tournament_has_results`,
   `tournament_started`), so the person never reads the owner's 403 as "only admins". The words
   count the registrations, the teams and the bouts that go with it; the counts are compared at
   Apply (as shown).
7. **Publish is conditional in the owner.** `publishTournament`/`unpublishTournament` write only from
   the status the rule allows (draft → published, published → draft; one owner
   `tournamentStatusToggle` beside `eventStatusToggle`), 409 `tournament_status_changed`; the page's
   PATCH stays as it is (its dropdown is the organiser's own choice).
8. **Claude can read a Tournament's settings:** an admin's read of the Event's Tournaments, drafts
   included, with format, ruleset, kind, caps and status, names only (Task 6).

## Tasks (one commit each unless a task says two)

### Task 1 — the frame

- Migration 0333 (0332's pattern; fourteen types). `CLAUDE_DRAFT_TYPES`, `ACTION_KIND_TO_DRAFT_TYPE`,
  `ONLY_KIND`, `ID_FIELDS` (`tournamentId`), the web `DraftType` union, EN/FR type labels.
- Ruling 1059.3: the registry generalised (rename and move, no behaviour change; S4's tests stay
  green untouched but for imports); split the 386-line engine test file first.
- DB replay + probes for 0333; the API boots.

### Task 2 — `draft_tournament` grows (kind `create_tournament`)

- The tool takes: name, slug (made from the name by the one slug owner when absent, if one exists
  for Tournaments — find it; else required as today), weapon, ruleset (+ version), `team`
  (`{ size, blindLineUp? }`), a card OR a whole format (`check_format`'s shape), cap, waitlist,
  colour. Refusals in words: `formatIssues` (`RULE_MESSAGES`), `assertFitsKind`, a taken slug, an
  unknown weapon or ruleset or version.
- The action builder and the DTO builder (ruling 1059.1); `validateActionShape` parses the DTO;
  Apply passes it. Words: every setting (kind and size, the format in words — reuse S2's format
  words if one owner exists, else the card's name and the sizes — cap, waitlist, colour, ruleset).
- The in-app chat's drafts of a card keep working (existing tests green); a PATCH with a bad format
  is refused (test).

### Task 3 — `draft_tournament_settings` (kind `update_tournament`)

- Action `{ kind, tournamentId, name (stored), changes, before }` (S3's as-shown model: each changed
  setting with its value when drafted). The tool finds the Tournament by slug (`readableTournamentIn`)
  and builds the changes from the Tournament as it is.
- Before the claim and at Apply: every `before` still holds (else `event_changed`); the owner's
  checks (ruling 1059.5) refuse in their codes. Apply: `updateTournament` with only the changes.
- Words: each setting before → after; a format change that removes a phase or may end the
  Tournament says so (ask the completion owner's own test if it can be asked without writing; else
  "may end it if its last part is over" whenever the change drops the last phase).

### Task 4 — `draft_tournament_delete` (kind `delete_tournament`)

- Action `{ kind, tournamentId, name, registrations, teams, bouts }`. Refusals (ruling 1059.6) at the
  tool, before the claim (coded 409) and after it (`event_changed`); counts as shown. Apply:
  `deleteTournament`. EN/FR words and page words for the codes.

### Task 5 — `draft_tournament_status` (kind `set_tournament_status`) and the owner (two commits)

- Commit A, the owner: `tournamentStatusToggle` (packages/types, beside `eventStatusToggle`);
  `publishTournament` / `unpublishTournament` write only from the allowed status, 409
  `tournament_status_changed` (EN/FR where the page reads it). Tests; falsify.
- Commit B, the kind: action `{ kind, tournamentId, name, status, before }`; the rule at the tool,
  save, before the claim and after; Apply through the owner. Words: "Publish the Longsword Open: it
  shows on the Event's public page" / "Put it back to draft: it leaves the public page". Running,
  completed, archived refuse ("done in MyClash").

### Task 6 — Claude reads a Tournament's settings; version and docs

- `event_info` for an org admin (or a new `tournament_settings` read tool — choose the smaller one
  owner) lists every Tournament with status, kind, team size, format in words, ruleset, cap,
  waitlist, colour; the public answer is unchanged for everyone else. Select string asserted; no id.
- `MCP_SERVER_VERSION` → 1.13.0; ARCHITECTURE §28.5h, §26.4, the Tournament status section.

## Decisions after the cold plan review (2026-12-19) — they override everything above

**The split.** S5a = Task 1 (frame) + Task 5 (status) + Task 6 (read), landed on main alone (it
closes Marie's publish story). S5b = Task 2 (create grows) + Task 3 (settings). S5c = Task 4
(delete). S5b and S5c land together. A review after each group.

- **M1 Refusal codes read `code ?? reason`.** The owner throws some 409s with `reason`
  (`format_drops_phase`, every `entrant-kind-refusal.ts` code). The Tournament misfit turns every
  owner refusal into `{conflict: {code: code ?? reason, message}}`; `ourConflict` reads both keys;
  only `message` passes (a `phaseId` in the body never does).
- **M2 The owner is the pre-check, the trigger is final.** `updateTournament` gains
  `{ checkOnly: true }` (the placement owner's pattern): every check up to `writeTournamentSave`,
  no write, no hook. The tool and Apply before the claim call it. The refusals only a trigger
  makes (`entrant_kind_settled`, `kind_locked_by_phase`, `format_below_rounds`,
  `league_link_blocks_team`) are asked first by the tool through the owner's reads
  (`countTournamentEntrants`, the phases) and stay final at the write. The write is ONE update, so
  a trigger refusal after the claim wrote nothing: Apply answers it in its own words (allow-list)
  and the draft closes failed, never "part may have run". Ruling 1059.4 corrected: no
  `kindColumnsOfSave` refusal exists.
- **M3 No owner 403 reaches the person before the claim.** The ruleset after start (`needsAudit`, 403) is asked first through `clockLocks(tournamentClockOf(...))`: 409 `tournament_started_ruleset`.
  The delete (Task 4) likewise (ruling 1059.6).
- **M4 Supersede per Tournament.** For `tournament_settings`, `tournament_delete`,
  `tournament_status`, `supersedeClaudeDrafts` also matches `tournament_id`, so "publish the
  Longsword Open and the Sabre Open" keeps two drafts. Task 1.
- **M5 Every place a kind touches** (design §5): `ReadableDraftAction`, the namers, EN/FR
  `organizer.aiAssistant.readable.*`, `DraftActionsView` cases, the HTTP tool lists. Files at the cap
  (`DraftActionsView.tsx` 391, `readable-draft.ts` 380, `draft-tools.ts` 395 lines): new code goes in
  new files (`tournament-drafts.ts`, a Tournament draft view component, a Tournament namer file).
- **M6 Only Claude's drafts carry the new create fields** (ruling 1059.1 corrected). The DTO
  builder reads them only when the draft's `source` is `'mcp'`; the chat and the form keep today's
  five fields. The `ACTION_CONTRACT` comment says the contract is a subset of what Claude's drafts hold.
- **M7 Every page that publishes is worded.** The Event page POSTs publish/unpublish
  (`app/org/[slug]/events/[eventId]/page.tsx:232-252`): it words `tournament_status_changed` EN/FR
  and offers only the toggle's status. `applyFailureMessage` calls `kindRefusal` (the existing
  EN/FR words of `named-refusal.ts:47-72`).
- **MINORs, folded:** ONE status rule for the Event and the Tournament (`eventStatusToggle` renamed
  to a shared `statusToggle`, both callers moved) and `event-status-switch.ts` made the one
  conditional switch for both tables; the words list what a kind switch clears (to team: the
  waitlist, an unrunnable format; to individual: team size, line-up, team rules, seat weapons,
  Armoury) and that a ruleset move resets the match rules to the new ruleset's; Task 3's format words:
  a change that drops a phase is refused (`assertKeepsPhases`), "may end the Tournament" is only for
  an ending dropped while the Pools are over and no bracket exists; before → after uses the owner's
  equality (`formatColumnOfSave`'s `unchanged`, exported as `sameFormat`); the publish words say
  "once the Event is published" on a draft Event; the slug stays required (no shared Tournament slug
  owner exists; out of scope); Task 6: `event_info` already lists draft Tournaments to club members
  (`competition-visibility.ts:312`): widen its mapping for every reader (format in words, ruleset,
  kind, team size, cap, waitlist, status), no admin branch, and correct the false comment at
  `event-info.ts:50-51`; the registry's `misfit`/`apply` take the owners (S4's call sites move too);
  the delete names the race of a registration landing between the count and the delete; Commit A
  also fixes `setTournamentStatus` ignoring its read's error.
- **NITs:** the `format` key is a card when a string and a whole format when an object (written in
  the builder); `maxWaitlist` taking fractions is noted, out of scope.

## Every task

S1's draft gate; `saveDraft`; `expectNoRawIds`; select strings and filter args asserted; each guard
falsified; EN/FR (hard rule 6); `gates-select.sh` between commits; the browser suite before landing.

## Out of scope

Teams (S9), the Tournament's scoring and match rules, penalties, forfeit rules, team rules, seat
weapons, the Armoury, logos, starting or completing a Tournament, a ruleset change after start.
