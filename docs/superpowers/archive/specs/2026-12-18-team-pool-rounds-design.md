# Pool rounds for team Tournaments (the armoury track, slice 6)

Status: built. Written 2026-12-18 with the operator (rulings 1427 to 1436); part 1 shipped in
`77578e1e1..52ece15c2`, part 2 (migration 0328, levels, reserves and "move up" for teams, spec 74)
the same day. `docs/ARCHITECTURE.md` ("A round seats either kind") says what the code does now.
The armoury's own design is archived at
`docs/superpowers/archive/specs/2026-12-13-multi-weapon-tournament-design.md` (its D14, ruling 1415,
promised this slice). The individual pool rounds it extends are in
`docs/superpowers/archive/specs/2026-12-13-pool-rounds-design.md` (ADR-023).

## In plain words

Lyon AMHE runs its team relay with 8 teams. Today MyClash gives a team Tournament one series of
Pools, then a bracket. An individual Tournament can play two or three series ("pool rounds"): after
round 1, everyone goes on, or the best go on (a cut), or the rest fight on in lower Pools (levels).

After this slice a team Tournament can do all of that. The organiser picks the format per
Tournament, as she does for individuals. Round 2 is placed from the round 1 ranking (balanced or by
strength), or at random. "At random" is new, and individuals get it too.

## Why

The operator wants organisers to choose the format that suits their event, for team Tournaments
too: a second round for better bracket seeds, a cut, or more fights for every team (2026-12-18).
The individual machinery exists and is tested; teams were left out only because each writer of a
round seats Fighters (`registration_id`), never teams (decision 18 of the pool-rounds design).

## Goals

1. A team Tournament can have 1 to 3 pool rounds, with everything an individual one has: everyone
   goes on, a cut (overall or by Pool place, with the organiser's pick at a tie), levels (Upper and
   Lower), reserves and "move up", the ranking cards, the bracket after the last round.
2. Rounds 2 and 3 are placed balanced, by strength, or at random, for both kinds of Tournament.
3. The members of each team are told where their team fights in round 2, or their team's place, as
   a Fighter is told today.
4. Every behaviour has one owner: each writer seats either kind, chosen by the Tournament's kind.
5. An individual Tournament works as today, but for the new "at random".

## Non-goals

- Swiss start and double elimination for team Tournaments. Both stay refused.
- A new way to place round 1 of a team Tournament. Seed, rating and random stay as they are.
- "Keep clubs apart" for teams: a team has no club (`teams` has no `club_id`, 0281).
- More than two levels; a number of referees per round (as for individuals).

## Anti-goals (a failure even if it works)

- A round 2 team bout that names Fighters, or a team Pool seat that holds a Registration.
- A team bout that had names getting other names in place: the rule "a bout with names is never
  renamed, it is replaced" must hold for team bouts as it holds for individual ones.
- An individual round that changes in any way but the new "at random".
- A second copy of a writer, one per kind.

## What the operator decided

| Ruling | Decision                                                                                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1427   | A team Tournament gets what an individual one has across pool rounds: 1 to 3 rounds; everyone goes on, a cut, or levels; reserves and "move up"; the ranking cards.                                    |
| 1428   | Rounds 2 and 3 are placed from the ranking after the round before (balanced or by strength), or at random.                                                                                             |
| 1429   | "At random" is offered to individual Tournaments too.                                                                                                                                                  |
| 1430   | One writer per job: each piece that seats Fighters learns the team columns, chosen by the Tournament's kind. No team copy.                                                                             |
| 1431   | Two pushes. Part 1: the rounds, everyone or a cut, preparing and drawing, "at random", the message, the Armoury, the format screens. Part 2: levels, reserves and "move up".                           |
| 1432   | Team Tournaments get the "two pool rounds" format card and Custom; Swiss and double elimination stay off.                                                                                              |
| 1433   | No "keep clubs apart" box for a team Tournament; "keep apart those who already met" is on by default for both kinds.                                                                                   |
| 1434   | At the draw of round 2 or 3, each member of a team is told their team's Pool, piste and time, or their team's place, as a Fighter is told. The Armoury's pre-ticked bouts read the round being fought. |
| 1435   | No guard between the two parts: levels open for teams with part 1; part 2 follows.                                                                                                                     |
| 1436   | "Draw again" on a round placed at random keeps the first shuffle: only those a correction moves change seat and are told.                                                                              |

## Approaches

1. **Teach each Fighter-only piece about teams (picked).** Each writer and reader of a round takes
   the Tournament's kind (`storedKind`, `events/tournament-kind.ts`) and uses the team columns
   through the helpers round 1 already uses (`poolEntrantColumns`, `poolBoutSides` in
   `phases/pool-entrant.ts`; `seatColumns`, `clearedSeat` in `phases/seat-columns.ts`; `sideKey`
   in `@myclash/types`). Three database functions are rewritten; their individual probes must stay
   green.
2. **A team copy beside each piece.** Faster to start, touches nothing individuals use, but every
   rule (the cut, the reserve, "had names") would live twice and drift. Dropped: "one owner per
   behaviour" (CLAUDE.md).

## How it works today (from the code, 2026-12-18)

Already kind-agnostic, keyed by side (no change expected, but each needs a team test):

- Pool rankings: `PoolStandingsService.getPoolStandings` keys rows by `sideKey`
  (`pool-standings.service.ts:174-192`, `compute-rows.ts:58-78`); a team bout's points are the sum
  of its duels.
- The order across rounds and the cut: `rankAcrossRounds`
  (`packages/rules/src/results/pool-rounds-ranking.ts`), `roundCut` (`pool-rounds/round-cut.ts`),
  `stepField`.
- The bracket after the last round: `loadPoolSeedingContext` (`phases.service.ts:1462-1474`),
  `last-round-seeding.ts`; `assertTeamBracket` allows `by-pool-rank`.
- The final places and the auto-finish: `tournament-placement.service.ts`, `format-progress/`.
- The public pages: `PoolsCompositionView.tsx` (a `teams` prop), `pool-sections.ts`,
  `StandingsView.tsx`.
- `outSinceByEntrantOf(db, t, kind)` (`phases/out-entrants.ts:36`) already reads teams for
  `'team'`.

Fighter-only today:

- The rule: `tournaments_team_format` (`0322_format_phases.sql:179-183`, `poolRounds = 1`);
  `teamFormatIssue` and `TEAM_CARDS` (`packages/types/src/format-cards.ts:54, 147-155`);
  `assertFitsKind` (`events/tournament-kind.ts:94-101`, and the format cleared on a switch to team,
  `:150`); the screens force one round (`Step2Format.tsx:41`, `TournamentVenuesEditor.tsx:109`,
  `pools/page.tsx` near `:171`); no Custom for a team (`FormatFields.tsx:55`).
- The writers: `write_pool_round` (`0320_pool_tiers.sql:62-234`) seats `pool_members.registration_id`
  and writes `red/blue_registration_id`, and decides "the bout had names" from those two columns
  only (`:199`). `replace_pool_seat` / `pool_seat_replace_refusal` (0316, 0318) and
  `move_up_pool_seat` (0321) are Registration-only.
- The services: `prepare-round.service.ts:39` and `round-states.ts:63` count Registrations (a team
  Tournament counts 0, so "Prepare" refuses); `draw-round.service.ts:111`, `reserve.service.ts:197`,
  `round-states.ts:65`, `cut-line.ts:33` read the out entrants as `'individual'`;
  `draw-round-reads.ts:40-48` reads who met from the Registration columns only (for teams "keep met
  apart" would do nothing, in silence); `clubsOf` reads Registrations; `round-states.ts:40, 202`,
  `reserve.service.ts:294-305`, `pool-tiers.ts:29-39` read seats by `registration_id`;
  `entrant-reads.ts` `countBracketEntrants` counts every team that is in (not those of the last
  round) and `entrantsAfterRounds` reads `registration_id`; `phases.service.ts` near `:3340`
  (`listUnassignedEntrants`) ignores `round` for teams.
- The message: `notifications/event-handlers/pool-round-notice.ts` reads Registrations and Persons.
- A team member's "My events" card names a Pool of any round (`me/my-team-seats.ts:72-89`, the
  last row wins); an archive restore maps a round's stored draw through Registrations only
  (`exports/archive.tables.ts:326-330`). Both found by the plan review.
- The Armoury: `armoury/proposed-bouts.ts:56` assumes one round.
- The screen: `pools/_rounds/RoundPanel.tsx` (`:22` defaults, `:358-389` the two ways and the two
  boxes); words say "Fighters" (`organizer.pools.rounds.goOn`, `organizer.ts:1247`; the plan line
  `:3681`).
- The record of it: `scripts/side-readers-ledger.json` marks these readers `individual-only`
  "because pool rounds are individual only".

## The design

### The format (part 1)

- A new migration relaxes `tournaments_team_format`: it keeps "no Swiss start" and "no double
  elimination" and drops `poolRounds = 1`. The individual CHECKs on rounds and levels apply to both
  kinds. Levels therefore open for teams in part 1, before the reserve and "move up" writers seat
  teams: no guard is built for that gap (ruling 1435); part 2 follows part 1.
- `teamFormatIssue` no longer answers `'poolRounds'`. `TEAM_CARDS` gains `two-rounds-single`. A team
  Tournament gets Custom, with the Swiss start and double elimination not offered.
- `assertFitsKind`'s message drops "one pool round"; the format kept on a switch to team is any
  format with no Swiss and no double elimination.
- The three `team ? 1` lines read the format's rounds.

### Preparing and drawing a round (part 1)

- Every count, seat read and out read of a round takes the Tournament's kind: teams that are in
  (as round 1 reads them, `readTeamsForDraw`) for a team Tournament.
- `write_pool_round` seats `team_id` and writes `red/blue_team_id` for a team Tournament, chosen by
  the Tournament's `entrant_kind` inside the function (not by a parameter the caller could get
  wrong). "The bout had names" reads all four side columns.
- "Who already met" reads the team columns for a team Tournament. `clubsOf` gives no club for a
  team, and the "keep clubs apart" box is not shown, nor sent as true, for a team Tournament.
- A tie at the cut: the organiser picks, as today (`tie_at_cut`, `tiePicks`).

### "At random" (part 1, both kinds)

- `how` gains `'random'` (`pool-rounds.dto.ts:44`, `round-draw.ts` `RoundDrawInput['how']`).
- At random: the field that goes on is shuffled with a seed the server draws, then dealt as
  "balanced" deals the ranking. The boxes still apply after the deal ("keep met apart", and "keep
  clubs apart" for individuals), as they do for the other two ways.
- The seed is kept with the round's draw. "Draw again" deals the same shuffle (ruling 1436): only
  those a correction moves change seat, and only they are told, as with the other two ways. A fresh
  shuffle needs the round cleared and drawn from scratch.
- With levels (part 2), at random applies inside each level, as balanced and by strength do.
- The ranking after the round does not change: "at random" only places.

### The message at the draw (part 1)

- To each member of a team that goes on: the team's Pool, piste and time of its first bout. To each
  member of a team that is still in but did not go on: the team's place. A team that is out: nobody
  is told. "Again" and a reserve's seat tell only those whose seat changed, as today.
- A member is a Person on a live seat or reserve of the team's roster when the round is drawn.

### The Armoury (part 1)

- The bouts pre-ticked on a new call are the next unfought bout of each Pool of the round being
  fought (the highest drawn round with bouts left).

### Levels, reserves and "move up" (part 2)

- The levels in the format and on the Pool, and who goes on by levels, apply to teams unchanged.
- `replace_pool_seat`, its refusal, and `move_up_pool_seat` seat a team for a team Tournament, by
  the same rule as for a Fighter: a reserve team takes the seat of a team that went out after the
  draw; a Lower team can be moved up.
- `pool-tiers.ts` and the reserve reads read the team seats.

### The screens and the words

- `RoundPanel`: three ways (balanced, by strength, at random) for both kinds; for a team Tournament,
  no "keep clubs apart" box. The words that say "Fighters" get a team twin (whole keys, EN and FR,
  no composed key).
- The organiser guide's pool-rounds page says what teams can do.

### The record

- `scripts/side-readers-ledger.json`: each reader made kind-aware moves from `individual-only` to
  `side-key` in the commit that changes it.
- `docs/ARCHITECTURE.md` (pool rounds; team Tournaments) and `docs/HIERARCHY.md` if a word changes.

## Done when

Part 1:

1. A team Tournament can be saved with 2 or 3 pool rounds and a cut; the database refuses a team
   Tournament with a Swiss start or double elimination (probe).
2. Round 2 of a team Tournament can be prepared before round 1 ends and drawn after it: its Pools
   hold teams, its bouts name teams, never a Registration (probe on `write_pool_round` for both
   kinds; the individual probes stay green).
3. A team bout that had names is replaced, not renamed, when a round is drawn again (probe).
4. "Keep met apart" keeps apart two teams that met in round 1 (unit test with seeded team bouts).
5. At random places the field shuffled, for both kinds (unit test on `drawRound`; API test that the
   seed is drawn by the server).
6. Each member of a team is told at the draw; nobody of a team that is out (unit test).
7. The bracket after round 2 seeds from the ranking across rounds, by team (API test).
8. An end-to-end spec: a team Tournament of 8 teams, 2 rounds, a cut to 4, round 2 drawn, a bracket
   of 4, the final places on the public page.

Part 2:

9. Levels for a team Tournament: Upper and Lower Pools of teams, the bracket by places only or by
   the way back (probe, API test).
10. A reserve team takes a seat; a Lower team is moved up (probes on both functions for both
    kinds).
11. An end-to-end spec with levels for teams.

## Left to the builder

- The plan's task order inside each part, the migration numbers (max + 1 at build time), the file
  split, and test names.
- Where the round's seed is stored (as round 1's `drawSeed` in the phase's `config_json`, or
  beside it), provided "Draw again" reads it back (ruling 1436).
- Whether `listUnassignedEntrants` and `countBracketEntrants` need a change for part 1 or only for
  part 2: the builder reads them against a team Tournament with a cut and decides, with a test.
- The exact team twins of the "Fighters" words.

## Risks

- `write_pool_round` is the one writer of every round of every individual Tournament. Its rewrite
  must keep each individual probe green; the probes run on the real database (`db-probes.sh`), not
  on migration text.
- A team bout's duels, line-ups and orders hang off triggers on `matches` (0300, 0311, 0317). Round 1
  writes team bouts the same way; the builder proves on the stack that a round 2 team bout scores
  like a round 1 one.
