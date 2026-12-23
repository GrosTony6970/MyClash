# Set up a whole Event from Claude — design

Track of the MCP connector. Rulings **1045** (chat apply), **1045b** (reject on "no"), **1047**
(one plan for everything), **1048** (staff logins stay in MyClash), **1049** (every change is a
draft), **1050** (approved; one branch `feat/mcp-event-setup`), **1051** (four side fixes),
**1052** (Event slug unique across MyClash), **1053** (emails through Claude, wiped after).
Operator, 2026-12-18. Built on recon of 2026-12-18 and a cold review (§4b).

Status: **built, S1 to S9, by 2026-12-23**; `docs/ARCHITECTURE.md` §28.5 says what the code does now.

## 1. In plain words

An organiser connects Claude and says, in her own words, what she wants: "create the Lyon Open,
13-14 February, in Lyon", "add four pistes", "a Longsword Open, Pools of 6 then a top 16",
"register these 24 fighters", "draw the Pools", "put the referees on", "publish it". For each
change, Claude shows what MyClash will do, in words, and asks. She answers in the chat. "Yes"
makes the change. "No" throws it away. She never has to open MyClash to approve, though every
change Claude made shows in the Event's draft history there, in English and French.

She can also ask Claude about MyClash itself: "can I run Pools of 8, then the top 4 of each
Pool in a second round?" Claude answers from the same rules MyClash checks, so the answer
cannot drift from what MyClash accepts.

What stays in MyClash only: staff logins for the scoring pads (their PIN is the organiser's
secret, chosen and typed by her, never readable back — ruling 1048; Claude says where to do it),
club sign-up, photos and logos, and anything a Tournament does on the day (scoring).

## 2. The one pattern every change follows

1. A **draft tool** reads what it needs, refuses in words what MyClash would refuse, and saves
   ONE draft (`organizer_ai_assistant_drafts`, `source: 'mcp'`). It answers the draft **in
   words** (`readable`, no id) and a sealed one-time `confirmation`. No link.
2. Claude shows the words and asks. It never applies or rejects without the person's answer
   (tool descriptions say so; the apply tool is `destructiveHint: true`, so claude.ai asks the
   person to allow it too).
3. **`apply_draft(confirmation)`** applies it through the draft engine's `applyDraft`, the same
   Apply the MyClash page runs. **`reject_draft(confirmation)`** marks it rejected.
4. The confirmation is good 10 minutes, for this person and this Claude app, for this draft as it
   was shown (`updated_at`). A changed, applied or rejected draft refuses: "show it again".

The one exception: **creating the Event**. A draft belongs to an Event (`event_id NOT NULL`),
and there is none yet. `draft_event` validates and answers the words and a confirmation that
carries the Event itself (a few fields, sealed); `apply_draft` creates it. Nothing is saved
before the yes; the creation writes an audit row naming the app.

### Gates every writing tool runs (the order of today's draft gate)

1. **Maintenance first**, before any read (`maintenanceRefusal`). The HTTP read-only interceptor
   lets the MCP door through whole, so the tool must ask itself.
2. The Event by slug through the public Event gate (`readableEventBySlug`); a hidden one is
   unknown.
3. The bar: **admin or owner** of the Event's club, for every draft and its Apply (today's bar,
   `assertDraftAccess`, call R). Several owner doors sit at editor (pistes, people,
   registrations, Match crew); through Claude they stay admin: one bar for every Claude change,
   no per-kind bar to get wrong. (Cost if wrong: an editor cannot use Claude to register people;
   they still can in MyClash.)
4. An Event that is **over or archived** refuses (`isOver`). The HTTP guard that refuses writes to
   an archived Event finds the Event in the URL path and so never runs for a tool: the gate must
   refuse it itself. This also holds at Apply (Apply re-reads the Event).
5. One Claude write per Event at a time (`runOnePerEvent`), around the Apply.

### What Claude answers never holds

A raw id at any depth (`expectNoRawIds`), an email, a birth date or a PIN. People are named by
name (and club when two share a name); a name that matches several asks "Which one?" with their
clubs (`namedBest`, the referee preview's pattern).

## 3. What exists, and what each slice adds

| Step (organiser guide order)                                               | Today                      | Slice               |
| -------------------------------------------------------------------------- | -------------------------- | ------------------- |
| Apply / reject a draft in the chat                                         | link to MyClash            | **S1**              |
| Questions about MyClash: formats, Pool sizes, rulesets                     | —                          | **S2**              |
| Create the Event; edit its settings; publish / back to draft               | —                          | **S3**              |
| Pistes (create, rename, delete); link a club venue                         | —                          | **S4**              |
| Tournament: full settings at creation; edit; delete                        | create only, card only     | **S5**              |
| People: add to the Event; register in / take out of a Tournament           | —                          | **S6**              |
| Draw Pools; pool rounds 2-3 (prepare, draw); bracket; schedule             | round 1, bracket, schedule | **S7**              |
| Referees: roster and skills; Pool crews; auto-assign; lock ("send anyway") | one Match swap             | **S8**              |
| Teams of a team Tournament                                                 | —                          | **S9**              |
| Staff logins                                                               | —                          | never (ruling 1048) |

Each slice is its own branch and worktree, landed on `main` when green (ruling 1013's way),
before the next starts. Its tasks are planned in detail at its start from this design.

## 4. The slices

### S1 — Chat apply (built; ARCHITECTURE §28.5d)

- Confirmation kinds: `'referee'`, `'draft'` (`draftId`, `eventId`, `updatedAt`), and `'event'`
  (S3). A token of one kind never opens another.
- `applyDraft` / the reject take `expectedUpdatedAt` (a changed draft refuses before any claim)
  and `auditExtra` (`via: 'mcp'`, the app's name).
- The four draft tools answer a confirmation, no link; `apply_draft`, `reject_draft`.
- The draft gate also refuses an archived Event (gate 4) — check `isOver` covers `archived`; if
  not, add it there (one owner).
- `draftLink` and the `domain` plumbing go if nothing else reads them.

### S2 — MyClash help (read-only; built, ARCHITECTURE §28.5e)

- `myclash_formats`: the format cards (`FORMAT_CARDS`, `TEAM_CARDS`), the Pool size range
  (`POOL_SIZES`), the bracket sizes (`BRACKET_SIZE_CHOICES`), pool rounds 1-3 and cut kinds, the
  rankings — read from `packages/types`, never restated.
- `check_format`: takes a format as Claude understood it (the `tournamentFormatSchema` shape:
  start, poolRounds, cuts, ranking, ending, poolSize, bracketSize; team or individual) and
  answers `formatIssues` in words (`RULE_MESSAGES`), or "MyClash can run this".
- `list_rulesets(event?)`: built-ins, and with an Event the ones its club may use
  (`selectable-rulesets.service`, admin bar for the club's own).
- The organiser guide's text is NOT read by the API (it lives in the marketing site; shipping it
  into the API image is a Docker change). The tools answer the guide page's public address for
  "how do I…" questions.

### S3 — The Event (built; ARCHITECTURE §28.5f, §5.4bis, §5.5)

- `draft_event(club?, name, slug?, startDate, endDate, city?, country?, timezone?, kind?)`:
  - The club: the person must be admin or owner there. With one such club it is that one; with
    several, `club` (name or slug) is required, and a missing one answers "Which club?" with
    their names.
  - Validated with `createEventSchema` (one owner): slug free in the club (409 → words),
    end ≥ start, a real IANA zone. A missing slug is made from the name, the way the web form
    makes it (find that owner; never a second slug rule).
  - Answers the words and an `'event'` confirmation. `apply_draft` runs `createEvent` and writes
    the audit row. Status `draft`.
- Draft kind `update_event`: name, dates, place, time zone, kind (standard / club / test),
  photo mode. Applies `updateEvent` with only those fields (never `status`, `archived`, logo,
  AI cap). A kind change rated ↔ unrated recomputes leagues: the draft's words say so.
- Draft kind `set_event_status`: `published` (runs `publishEvent`, with its first-publish
  announcement — the words say who is told) or back to `draft` (`unpublishEvent`). Completing
  and archiving an Event stay in MyClash (they close Tournaments and lock the Event).

### S4 — Pistes and venues (built; ARCHITECTURE §28.5g, §5.4bis, §26.4; ruling 1057)

- Draft kinds `create_lices` (names, optional colours, in order), `rename_lice`, `delete_lice`.
  The owner deletes a piste with bouts silently (`ON DELETE SET NULL`): the draft's words name how
  many bouts lose their piste, and the tool refuses a piste with a bout started.
- Draft kind `link_venue`: one of the club's venues to the Event (`setEventVenues`, which copies
  the venue's pistes). Creating a venue (a club-level thing) stays in MyClash.
- As built (ruling 1057): the link goes through `ensureEventVenueLinked` (one venue, never the
  whole-set reconcile); a fought bout (`fought-match.ts`) blocks a delete in the owner, at every
  door; piste names are unique in an Event through Claude; the delete counts bouts and scoring
  logins (a workshop session has no piste since 0088).

### S5 — Tournament settings (built; ARCHITECTURE §28.5h, §26.4, §5.5; rulings 1058, 1059)

As built: S5 also publishes a Tournament or puts it back to draft (ruling 1058, only draft ↔
published, a conditional write shared with the Event's switch); the new create fields come only
from Claude's drafts; the owner is its own pre-check (`updateTournament` with `checkOnly`), the
triggers stay final; a delete asks the admin bar first and deletes only from a planning status.

- `create_tournament` grows to the whole `createTournamentSchema` an organiser sets before the
  day: entrant kind (team, team size), the full format (Pool size, rounds and cuts, ranking,
  ending, bracket size — checked by `formatIssues` before saving), cap and waitlist, colour,
  ruleset and version.
- Draft kind `update_tournament`: rename and the same settings, through `updateTournament`, which
  owns every lock (`tournament_completed`, `format_drops_phase`, `format_round_drawn`,
  `ranking_card_settled`, the ruleset after start). The draft tool asks the same checks first so
  a refusal comes before the save; Apply asks again. A format save that ends the Tournament
  (`settleAfterFormatSave`) is said in the words.
- Draft kind `delete_tournament`: refused once running or a bout is past scheduled (the owner's
  rule, asked first).

### S6 — People and registrations (built; ARCHITECTURE §28.5i, §26.4, §12.1; rulings 1053, 1060, 1061)

As built: the addresses of an `add_people` draft live in a column of their own, never in the
actions, and the database refuses them on a closed draft; an `add_people` draft nobody answered for a
day is closed (ruling 1060), and an erasure closes any open draft that holds the person's address.
Clubs follow the manual add's rule, not the import's look-alike (rulings 1329-1331). Names are matched
whole, and two people of one name are shown with their Club. Every bulk kind skips, goes on and
reports by name.

- Draft kind `add_people`: up to 300 people, each a name (given + family), optional club, optional
  HEMA Ratings id, optional email. Applied through the import's commit core (`importCsv`'s row
  path, not the CSV parser): a duplicate is skipped and reported, never an error that stops the
  rest. A Global Person is matched by the resolver as the import does. The words list who is
  added, who already is on the Event, and new clubs to review. Emails are never echoed back.
- Draft kind `register`: named people of the Event into a Tournament (individual), with an
  optional seed. Refuses a team Tournament (S9), a full Tournament (says how many places are
  left), a name not on the Event ("add them first?"), a name that matches several.
- Draft kind `unregister`: through `force-delete` (refuses a played bout; deletes the unplayed
  ones, which the words count), never the plain delete that fails with a database error.
- An Event roster read by name (`event_people`, read-only): who is on the Event and in which
  Tournament, by name and club, so Claude can check a list against it.

### S7 — Pools, rounds, bracket, schedule (built; ARCHITECTURE §28.5j, §28.5d, §26.4, §11quater.1 "Pool rounds 2 and 3"; ruling 1062)

As built: the owners are their own pre-check: `checkPrepareRound` and `checkDrawRound` run the
write's plan and send nothing, and a draft stores what they answered, by name and by id; Apply asks
again and compares the two whole, so whatever moved in between is "changed". A tie is the person's to
answer, by name and per level: Claude never picks. A drawn round is drawn again only with `again`,
never over a bout that started, ended or was forfeited, and no count of bouts to discard is ever
sent. The words say what goes (Pools, placed bouts, referee duties), who is told, and what MyClash does
with a referee who now fights. `draft_pools` and `draft_bracket` start from the sizes of the format
and refuse a phase it has not, before the save; `draft_bracket` judges the type Generate builds
(live bug L1). Two live bugs on the way: a draw that left no Pool (L2) and the only Upper Pool deleted
alone are refused.

- `draft_pools` exists (round 1). Draft kinds `prepare_pool_round` and `draw_pool_round` for
  rounds 2-3 (the bout-writes doors), refusing what they refuse (round not ready, cut unsettled).
- `draft_bracket` and `draft_match_schedule` exist; S7 only checks their words and refusals
  against the new format fields of S5.

### S8 — Referees (built; ARCHITECTURE §28.5k, §11quater.2, §26.4, §11ter.3; rulings 1063 to 1075)

As built: the owners are their own pre-check, as in S7. `event_referees` reads the list. A Pool's crew is one
crew, role by role (ruling 1064), and what has started keeps its referee (1068), so the owners were mended
first. The draft kinds are `update_referees`, `set_pool_crew`, `auto_assign_referees`, `lock_referee_plan`
and `unlock_referee_plan`. A list draft never takes a single role away. A Pool draft goes through
`setPoolRole`, whose places may each take several roles; it refuses a Pool that has started. "Send anyway" is
an argument of the lock's tool, given only after the organiser's answer.

- Draft type `referee_roster`: add / remove named people as referees, with their roles (a role is
  a skill id; named by the skill's name), and availability by day. Through
  `ensureEventReferee`, `removeEventReferee`, `upsert` (qualifications), `updateAvailability`.
- Draft type `pool_crew`: the roles of one Pool, through `setPoolRole` (refused once a bout has
  started; skips the bouts the person fights).
- Draft kind `auto_assign_referees`: the auto-assign preview's proposal, applied through
  `applyPreview` (never a Discouraged candidate). The words list each duty and each empty slot
  with its reasons.
- Draft kind `lock_referee_plan`: the lock, with "send anyway" over exactly the Impossible duties
  the words listed (ruling 138); and `unlock_referee_plan`.
- Hard rule 8 is the checker's, at every one of these doors; nothing here judges a referee.

### S9 — Teams (built; ARCHITECTURE §28.5l, §26.4, §5.2; rulings 1076 to 1081)

As built: everything on the Teams tab but the logos (ruling 1076). `tournament_teams` reads the teams. The
draft kinds are `save_teams` (teams made or changed, one list, all or none: a swap of two people is one draft),
`draw_teams`, `delete_team`, `set_team_out` (out as withdrawn or disqualified, and back) and
`refresh_team_ratings`. The owners are their own pre-check, as in S7 and S8, and were mended first: a stale
roster save is refused, an acceptance is of the finding shown, and the size lock asks whether a Match was
fought.

- A broken team rule is asked about before anything is drafted (ruling 1077).
- A draw at random says how many, of what size and who, and is dealt after the yes; there is no preview of the
  teams (ruling 1078). By rating, the teams are shown.
- A team is taken out with its forfeits counted, and brought back with what comes back and what does not.
- What a person's HEMA Ratings are read and stored for is on the privacy page (rulings 1079, 1081).

## 4b. Decisions after the cold review (2026-12-18) — they override §2-§4 where they differ

- **Refusals at Apply are an allow-list.** `apply_draft` passes on only known refusals:
  `draft_closed`, the "changed since shown" refusal, `schedule_collision`, the admin 403, and the
  shape/validation errors raised BEFORE the claim (those name no id). Every other exception,
  including an owner's `BadRequestException` after the claim (some name ids:
  `phases.service.ts:942`, `registration-authz.ts:93`, `getDraftRow`), is the generic failure.
  Tested with an owner message that holds an id.
- **A new Claude draft supersedes the older one.** When a draft tool saves, the same person's
  older open `source: 'mcp'` drafts of the same draft type at that Event are marked rejected (the
  page and the history say so). An expired confirmation therefore never leaves an appliable stale
  draft behind; "show it again" = call the draft tool again.
- **Reject matches what was shown:** the reject write also matches `updated_at` (today it does
  not, `service.ts:420-430`).
- **`domain` stays** (S2 answers the guide's public address from it); only `draftLink` goes.
- **Gate 4 is the tool's own:** `applyDraft` reads no Event status; `apply_draft` re-reads the
  Event (`isOver`, which covers archived) inside `runOnePerEvent` before calling it.
- **The new kinds are Claude-only.** `ORGANIZER_AI_DRAFT_TYPES` stays the in-app form's list;
  Claude's kinds live in their own list, so the in-app AI cannot draft "delete Tournament" from
  free text (`ACTION_CONTRACT` is exhaustive over the form list only).
- **Every pre-check also runs at Apply,** inside `applyAction` or the owning service: a piste with
  a started bout (S4), the person on the Event roster (the first line of the owner's
  `create` and `addToWaitlist`, `assertOnEventRoster`) (S6).
- **Bulk kinds never stop half-way:** `register` skips people already entered and reports them,
  as the import skips duplicates; a full Tournament is checked once before any insert (the owner's
  count-then-insert race is accepted and named). `referee_roster` carries an op per row and the
  same skip-and-report rule.
- **Auto-assign applies the plan shown:** the draft stores the proposal; Apply runs the preview
  again and refuses when it differs ("the plan changed, here is the new one"), else writes it.
- **History keeps names:** each action stores its targets' names beside their ids, so a deleted
  piste or a removed fighter still reads by name.
- **An Event confirmation replayed** answers "already created", never the generic failure.
- **Ruling 1052 — an Event's web address is unique across MyClash** (S3): `createEvent` and
  `updateEvent` refuse a slug any Event uses, in MyClash and through Claude, with a suggestion;
  a migration adds a global unique index. Today slugs are unique per club only (`0001_init.sql:175`)
  while every read by slug is global (`readable-event.ts:62-67`, `events.service.ts:738-743`): two
  equal slugs break both public pages (a 500). Before the migration, find existing duplicates and
  report them to the operator; the migration must fail loudly on one, never rename silently.
- **Ruling 1053 — Claude takes emails** (S6), and the draft's copy is wiped once the draft is
  applied or rejected (or superseded). Until then the privacy tools reach it: a person's data
  export and erasure cover an open draft that holds their email. The slug owner: the web form's
  `slugify` (`apps/web-admin/app/org/[slug]/events/new/page.tsx:76`) moves to `packages/` first.
- The import's row loop is split out of `importCsv` (`persons.service.ts:414-526`) so `add_people`
  reuses it; its report's masked `existingEmail` never reaches Claude.
- Each "no" writes a Platform log line (`admin-platform-log.service.ts:436-440`): accepted.

## 5. Every new draft kind touches (from recon)

The `draft_type` CHECK (a migration when the kind needs a new type), `ORGANIZER_AI_DRAFT_TYPES`,
`ACTION_KIND_TO_DRAFT_TYPE`, `ID_FIELDS`, `validateActions` / `validateActionShape`,
`ACTION_CONTRACT`, `applyAction`, `ReadableDraftAction` (packages/types), `NAMERS`
(`readable-draft.ts`), the EN and FR words (`organizer.aiAssistant.readable.*`),
`DraftActionsView`, the web `DraftType`, the MCP draft tool and its registration, tests. So the
in-app history shows every kind in both languages (ruling 1049), and the in-app assistant could
propose the same kinds later without new apply code.

## 6. Found on the way (reported, not fixed by this track unless the operator says so)

- The organiser guide says a team Tournament has three format cards; the code has four
  (`apps/web-marketing/src/content/guide/en/add-tournament.md:31-32`).
- A PIN reset does not end a scoring pad's open session (`staff-jwt.service.ts`: the token's
  issue time is never compared).
- Taking a fighter out with bouts through `DELETE registrations/:id` fails with a database error;
  `force-delete` is the friendly door.
- A Registration can be added to a completed Event (no completed-Event block on that door).
- The in-app assistant's `assign_referee` Apply inserts the row directly: no slot-config skill
  check, not the `replace_match_referee_role` path the other doors use.
- Creating or editing an Event, a Person, a Registration, a piste or a venue writes no audit row.

## 7. Verification, per slice

Hard rule 10: each kind has tests that go red without its guard (falsified); every new read
asserts its select string; `expectNoRawIds` on every answer; the HTTP test lists each tool with
its annotations; read-only mode refuses each writing tool. `gates-select.sh` between commits, the
full chain before landing, the browser suite when a web workspace changes (every slice from S3
on touches `DraftActionsView`). A manual check on production after each slice: the operator says
the sentence, Claude shows it, "yes", MyClash shows the change.
