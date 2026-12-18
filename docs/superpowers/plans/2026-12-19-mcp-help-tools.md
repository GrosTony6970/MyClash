# Ask Claude about MyClash — plan (slice S2)

Branch `feat/mcp-event-setup` (ruling 1050), slice S2 of
`docs/superpowers/specs/2026-12-18-mcp-event-setup-design.md` (§4 S2). Read-only tools: nothing is
written, so no draft and no confirmation.

## In plain words

An organiser asks Claude "can I run Pools of 8, then the top 4 of each Pool in a second round,
then a bracket of 16?" or "which rulesets can I use at the Lyon Open?". Claude answers from the
rules MyClash itself checks when the format is saved, so the answer cannot drift from the app.
For a "how do I…" question it gets the organiser guide's address.

## Code facts (2026-12-19)

- Format cards: `FORMAT_CARDS` (6, `{id, start, poolRounds, ending}`), `TEAM_CARDS` (4),
  `cardOf`, `teamFormatIssue` (`packages/types/src/format-cards.ts`).
- Format rules: `FORMAT_STARTS`, `FORMAT_ENDINGS`, `DEFAULT_FORMAT`, `POOL_TARGET_DEFAULT` (8),
  `POOL_SIZES` (3-12), `BRACKET_SIZE_CHOICES` (4..128), `formatIssues` →
  `FormatIssue { rule: FormatRule, … }` (`packages/types/src/tournament-format.ts`).
- The words of each rule: `RULE_MESSAGES` — a PRIVATE const of
  `apps/api/src/modules/events/tournament-format.ts:54`, beside `tournamentFormatSchema` (the
  strict zod schema of a stored format, with a `superRefine` on the cuts' length). Export it; never
  restate a sentence.
- Rulesets: `SelectableRulesetsService.listForOrganization` (`rulesets/selectable-rulesets.service.ts:52`,
  behind `GET /rulesets/for-event/:eventId`, admin) lists built-ins + the club's own + public
  custom ones; `RulesetSummary` (`rulesets/ruleset-summary.ts`). The public `GET /rulesets` lists
  the registry's built-ins (find its service method and reuse it).
- The organiser guide: `apps/web-marketing/src/content/guide/{en,fr}/*.md`, served at
  `https://${DOMAIN}/guide/<page>/` (French, `pages/guide/[...slug].astro`) and
  `https://${DOMAIN}/en/guide/<page>/` (English) — check the exact form (trailing slash, index).
  `deps.domain` is already in `McpToolDeps` (kept by S1 for this).

## Tasks

### Task 1 — `myclash_formats` and `check_format` (one commit)

- Export `RULE_MESSAGES` (or a `formatIssueWords(format)` beside it) from
  `events/tournament-format.ts`: the one owner of the sentences.
- `myclash_formats` (no input): the cards (`id`, a plain name, `start`, `poolRounds`, `ending`,
  `team`: whether `TEAM_CARDS` holds it), the starts and endings, pool rounds 1-3, the cut kinds
  (`overall`, `by-pool-place`) and the level options, the rankings, the Pool size range and the
  default target, the bracket sizes, and the guide's address for formats in both languages. Every
  value read from `packages/types`, none restated.
- `check_format(format, team?)`: `format` takes the stored format's shape
  (`tournamentFormatSchema`'s fields). The tool runs `tournamentFormatSchema.safeParse` and
  `formatIssues` (and `teamFormatIssue` when `team`), and answers
  `{ runs: boolean, card: <card id> | 'custom', issues: string[] }` — the issues in
  `RULE_MESSAGES`' words and the schema's own messages, never a zod path dump. An input the SDK
  refuses (wrong types) is the SDK's error, as for every tool.
- Both `readOnlyHint: true`, `openWorldHint: false`; any signed-in person (no Event, no bar).
- Tests: every card and size comes from the owner (change an owner value in a test double or
  assert equality with the imports); `check_format` answers each `FormatRule`'s sentence, the
  team refusal, the cuts-length refusal, and `runs: true` for each card's format; no raw id;
  falsify.

### Task 2 — `list_rulesets(event?)` and the guide address (one commit)

- Without `event`: the built-ins (the public route's owner). With `event` (slug): the Event
  through the public Event gate (`readableEventBySlug`), then the admin bar of its club (the
  route's bar; a refusal in words: "Only the organisation's admins can see the rulesets of
  (Event)."), then `listForOrganization`. Each ruleset: `code`, `version`, `label`, `custom`; no
  id (a custom ruleset's id never leaves; `expectNoRawIds`).
- A small leaf `guide-address.ts`: the guide's address for a page and a language from
  `deps.domain`, one owner for both tools; a test pins every page it names to a file under
  `apps/web-marketing/src/content/guide/{en,fr}/` (add the reader to `gates-select.sh`'s readers
  list if the gate's check asks for it). With no `DOMAIN`, the address is left out (a tool still
  answers).
- `readOnlyHint: true`. Tests: the bar's refusal, the hidden Event's refusal, the select/args of
  every read, no raw id; falsify.

### Task 3 — wiring and docs (one commit)

- Register the three tools; `MCP_SERVER_VERSION` → next minor; the HTTP tool-list test.
- `docs/ARCHITECTURE.md` §28: a new §28.5e "The help tools (S2)". The closing commit of S2
  deletes this plan.

## Verification

`gates-select.sh` between commits; S1 and S2 land together or S2 after S1, by the same landing
(merge `origin/main`, full chain, push `HEAD:main`, read CI).
