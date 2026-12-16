# S3 — the format cards (design)

Status: SHIPPED 2026-12-16 (S3, Tasks 1 to 12, from `35c887414`; ADR-024). What the code does now is in
`docs/ARCHITECTURE.md` §5.2 ("The format owns the phases"); this spec explains why. Rulings 2, 3, 5,
16, 19 (2026-12-07), 63 to 66 (2026-12-16) and the S3 outline of the wizard plan. Checked against
`5118d511e`. Since: the bracket size is one Generate bracket takes (`BRACKET_SIZE_CHOICES`, 4 to 128),
not any number from 2 to 256 as the table below says.

## The story

Marie creates a Tournament. On the Format step she sees six cards, each with a small drawing:

1. **Pools, then single elimination** (the ordinary case)
2. **Pools, then double elimination**
3. **Pools only**
4. **Swiss, then single elimination**
5. **Bracket only**
6. **Two pool rounds, then single elimination**

and **Custom**. She picks one. The fields below it follow: the pool rounds and their cuts (S2) show
only for a format with Pools; a bracket size shows only for a format with a bracket. On the Pools
page, "Generate pools" starts from the format's pool size; on the Bracket page, "Generate bracket"
builds the format's bracket (single or double) and starts from its size. The menu shows no Swiss
entry when no Tournament of the Event has Swiss. If she tries to generate a phase the format does
not have, the page says so: "This Tournament's format has no Swiss phase. Add it to the format
first." Until a phase exists, she may change that part of the format (ruling 19).

A Tournament made by a script, MCP or the assistant without a format is "Pools, then single
elimination".

A team Tournament is offered three cards: Pools then single elimination, Pools only, Bracket only.

## What is stored

`tournaments.format_json` (0313) grows. `TournamentFormat` (`@myclash/types/tournament-format`):

| field         | values                                     | new | meaning                                                  |
| ------------- | ------------------------------------------ | --- | -------------------------------------------------------- |
| `start`       | `pools` · `swiss` · `pools-swiss` · `none` | yes | the phases before the bracket                            |
| `poolRounds`  | 1 · 2 · 3                                  |     | 1 unless `start` is `pools`                              |
| `cuts`        | S2's cuts (with levels)                    |     | one per round but the last                               |
| `ranking`     | S2's three cards                           |     |                                                          |
| `ending`      | `none` · `single_elim` · `double_elim`     | yes | the bracket                                              |
| `poolSize`    | integer 3..12 or null                      | yes | what "Generate pools" starts from (null: the page's own) |
| `bracketSize` | integer 2..256 or null                     | yes | what "Generate bracket" starts from (null: the page's)   |

The picked card is never stored: `cardOf(format)` compares `start`, `poolRounds` and `ending` with
the six cards; no match is Custom. Cuts, ranking and the two sizes are details of any card.

**Null and older shapes.** Null reads as `DEFAULT_FORMAT`: Pools (one round), then single
elimination, sizes null (replaces `ONE_ROUND`). A stored value without `start`/`ending` (an archive
made before S3) reads `start: 'pools'`, `ending: 'single_elim'`, sizes null — as a part 2 cut reads
`tiers: null` today. When an archive's phases do not fit the format it brings (or its absence), the
restore widens that format only as far as its phases need (one function, `formatOfPhases`): a
double elimination makes the ending double, a Swiss phase adds Swiss to the start. It never
narrows: an archive taken mid-pools keeps its bracket to come.

## One owner: what a kind and a format may run

A pure module on the `@myclash/types/tournament-format` subpath (no Zod, screens import it):

- `FORMAT_CARDS`: the six cards, each `{ id, start, poolRounds, ending }`; `TEAM_CARDS`: three ids.
- `cardOf(format)`: a card id or `'custom'`.
- `phaseTypesOf(format)`: the phase types it runs (`pool`, `swiss`, `single_elim`, `double_elim`).
- `formatIssues` grows (one owner of the save's rules, as S2): `format_empty` (no start and no
  ending), `rounds_need_pools` (2-3 rounds with a start other than Pools). The team rule is its own
  function, `teamFormatIssue` (`team_format`: start Pools or none, one round, ending none or
  single), which the API's `assertFitsKind` asks on create and on save alike.
- `formatUses(format)`: `{ pools, swiss, bracket, doubleElim }` — the one answer every "hide" reads.

It replaces `PHASE_TYPES` in `bracket/bracket-kind.ts:21-24`. The API's team refusals
(`team-bracket-ranking.ts:20-45`, `swiss.service.ts:331-339`) stay as the kind's own refusal, and
come first; the format's refusal follows, before anything is written or deleted. The Zod save schema (`events/tournament-format.ts:56-74`) grows
with the new fields and stays pinned to the interface by `TournamentFormatSchemaIsTheContract`.

## Refusal

**API, before any write.** Each door that makes a phase asks `phaseTypesOf(format)` first and
throws 409 `{ reason: 'phase_not_in_format', phase }` (the `reason` key every named 409 of this kind
uses, as the trigger's refusal does too):

- `generatePools` (`phases.service.ts:337`), `addEmptyPool` (:3454), `prepareRound`
  (`prepare-round.service.ts:31`; already refuses a round above the format), `drawRound`
  (`draw-round.service.ts:60`, through prepare);
- `generateBracket` (`phases.service.ts:627`): the type is the format's ending; a sent type that
  differs is refused;
- `generateSwiss` (`swiss.service.ts:51`).

Each page words the code (EN/FR) with a link to the Format tab ("Add it to the format first").

**Format save.** Changing `start` or `ending` so that a phase that exists is no longer in the format
is refused 409 `format_drops_phase` `{ phase }` (decision 19); the screen closes that part, with its
reason, as S2 closes a drawn round's cut. One exception (ruling 66): while no bout of the bracket has
started, the Format tab may change the ending anyway; it asks, deletes the empty bracket through the
bracket's own delete (which still refuses a scored bout), then saves. The save itself never deletes.

**Database backstop (migration 0322), for the real race** (one organiser removes the bracket from
the format while another generates it):

- `format_phase_types(jsonb) returns text[]`: the SQL twin of `phaseTypesOf`, immutable.
- `phase_fits_entrant_kind()` (0313:70-111) grows: a phase whose type is not in
  `format_phase_types(format_json)` raises `phase_not_in_format:`; it already holds the Tournament
  FOR SHARE, so the two writes are ordered (the 0289 pattern).
- `format_fits_phases()` (0313:125-167) grows: a format that drops the type of a phase that exists
  raises `format_drops_phase:`.
- `tournaments_format_shape` checks `start` and `ending` among their values (absent allowed: an
  older shape); `tournaments_team_one_pool_round` grows into `tournaments_team_format` (no Swiss
  start, no double elimination).
- Pinned to TypeScript: a fixture `packages/types/fixtures/format-cards.json` written from `FORMAT_CARDS` (a unit
  test checks it equals the module), read by a probe in `scripts/lib/` imported by
  `scripts/db-cascade-probe.mjs` (no new CI gate), which inserts each card's phases and one phase
  outside each card.

## Default at creation

`createTournamentSchema` (`events.dto.ts:385-428`) takes an optional `format` (the same schema); none
stores nothing, which reads as `DEFAULT_FORMAT`. MCP `draft_tournament` (`draft-tools.ts:312-330`)
and the assistant's `create_tournament` (`organizer-chat.tools.ts:89`, action spec
`organizer-ai-assistant.service.ts:809`) take an optional card id; Custom is not offered there.

## The screens

- **Format step and Format tab** (one form, S1): the cards first (`ChoiceCards`, which already takes
  a `picture`, `ChoiceCards.tsx:18-19`), then Custom's own fields (start, rounds, ending) when Custom
  is picked, then S2's fields where the format has Pools, then the sizes. Picking a card writes
  `start`, `poolRounds` (cuts resized by `withRounds`) and `ending`; it keeps the cuts it can, the
  ranking and the sizes. A card a phase rules out is shown closed, with its reason.
- **Pools page**: "Generate pools" starts from `poolSize`; with no Pools in the format the page says
  so and offers the Format tab. **Bracket page**: no type picker; it shows the format's type; the
  size starts from `bracketSize`; "Seed from Swiss" is offered when the format starts with Swiss
  (the API has `by-swiss-rank`). **Swiss page**: refuses with the same sentence when the format has
  no Swiss.
- **Hide** (one function, `formatUses`): the per-phase grid's columns and the venue rows
  (`PhaseVenuePicks`) of a phase the format lacks; the Tournament picker of the Pools, Swiss and
  Bracket pages leaves out Tournaments without that phase; an Event menu entry
  (`event-nav-groups.ts:129-151`) hides when no Tournament of the Event uses it (as `teamsOnly`,
  :346-352); an Event with no Tournament shows every entry. Hidden values stay stored: a save keeps
  them as they are.

## The drawing (decision 16)

`FormatDiagram` in web-admin (never the `@myclash/ui` root barrel): an SVG made from fixed pieces per
stage — a pool grid per round (two stacked grids for a round with levels), Swiss rows, a small
single-elimination tree with its bronze bout dashed (always there, `single-elim.ts:273-296`), a
double-elimination tree with its lower branch — joined by arrows; theme tokens only; an
`aria-label` built from the format's own words (EN/FR). It draws the Custom card's current format
too, so no drawing can disagree with the format. It is not `BracketView`, which draws real bouts.
`DESIGN.md` gains the rule "a diagram that explains a choice is information, not ornament" beside
"The FoilMark is the only ornament" (:455, :518), shown on `/admin/design-system`.

## My calls (not asked; say so if one is wrong)

1. The format holds `poolSize` and `bracketSize` as the screens' starting values (decision 3,
   "pre-fill"); a different number typed at Generate is the phase's own, as today, and the format
   keeps its value. S4's estimate reads them.
2. A team Tournament gets no Custom card: its three cards are every mix a team can run.
3. MCP and the assistant pick a card by id, never Custom.
4. The bracket page shows the format's type instead of a picker; double elimination's own options
   (bronze, grand-final reset, second chance) stay on the bracket page.
5. An older stored shape reads as Pools then single elimination; the archive restore widens it only
   as far as the phases it brings need.
6. An Event with no Tournament shows every phase entry in its menu (nothing to hide by).
7. The decision gets its own ADR-024 ("the format owns the phases").
8. Swiss's own settings stay on the Swiss page; the format holds none.

## Not in this slice

The programme before the draw and "finished after the last pool bout" (S4). Pool rounds for teams
(decision 18). More than two levels.

## Tests (each seen red)

- The module: every card's `phaseTypesOf`, `cardOf` round-trips each card and gives Custom for a
  mix, `formatIssues` per new rule, `formatUses`.
- The API: each phase door refuses a type outside the format (409 code), the format save refuses a
  dropped phase, the create stores a sent format and none for none.
- The database: the probe over every card (in the cascade probe), the shape CHECKs read back after
  the replay on Postgres 17.
- The screens: the cards (EN/FR), Custom's fields, the closed card, the hidden columns and menu
  entries, the pages' refusal sentence.
- The browser: E2E helpers that make Swiss, double elimination or a bracket after Swiss send their
  format (`_swiss.ts:339`, `_tournament.ts:59`, `_pad.ts:39`, specs 09, 13, 22, 62, 65); one new
  spec picks each card in the wizard and generates its phases; the offline specs (hard rule 3).
