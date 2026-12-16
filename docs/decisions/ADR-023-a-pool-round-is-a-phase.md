# ADR-023 — A pool round is a phase, and one owner ranks the rounds

**Date:** 2026-12-15
**Status:** Accepted

## Context

Marie has 40 Fighters. On Saturday morning they fight in 4 Pools; she wants the best 24 to fight
again in new Pools in the afternoon, and a bracket on Sunday. Until S2 part 2 MyClash refused a second
pool round: a Tournament had one Pool phase, and every screen, export and count read "the" Pool
phase.

The design (`docs/superpowers/archive/specs/2026-12-13-pool-rounds-design.md`, approved 2026-12-13) gives a
Tournament one, two or three pool rounds, a cut after each (a number, chosen "Overall" or "By Pool
place"), and a ranking card. Three questions had to be settled: where a round lives in the data, how
a Fighter's rounds make one ranking, and what may happen at the same time.

## Decision

**A pool round is a phase.** `phases.round` (1 to 3) on a Pool phase, one Pool phase per Tournament and
round (`phases_one_pool_phase_per_round`, migration 0313), and `tournaments.format_json` for the rounds,
the cuts and the card (S3 adds the start, the ending and the sizes: ADR-024, the format owns the
phases). A Tournament with no format has one round, so every Tournament made by a script,
the assistant or MCP stays as it was. The Pools go on counting: round 2 starts at Pool 5 after Pools 1
to 4, and its bout codes follow.

**One function reads the Pool phases** (`poolPhasesOf`, `phases/pool-phases.ts`); a test refuses any
other read of "the" Pool phase (`pool-phase-reads.test.ts`). The round is a required argument of the
standings read, so the compiler named every caller when it came.

**One owner ranks the rounds** (`rankAcrossRounds`, `@myclash/rules/results`): it takes each round's
overall table and the card, and gives one order. Who goes on (`whoGoesOn` through `roundCut`), the
bracket's seats (`lastRoundSeeds`), the final places (`TournamentPlacementService`, which both final
ranking pages, the League, the careers, the statistics and the recap read) and the cut line read that
order. It sits above the ruleset: scores still come from the exchanges (hard rule 1), and TF_v1 does not
change (hard rule 2).

| Card                    | The order                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| Last round only         | The last round by its table; below, those cut after the round before, by that round's table. |
| All rounds, stage first | The same groups; inside each, by the average of each Fighter's rounds.                       |
| All rounds, score first | By the average of each Fighter's rounds, everybody together.                                 |

**The average, not the sum.** A Fighter's rounds are averaged column by column, and the ruleset's own
ranking chain reads the averages. Two rounds fought alike give the numbers of one round back. A round counts in no
average until a bout of it has started (the operator, 2026-12-15): drawn and not fought, its zeros
would halve every Fighter's figures on the standings. Adding
the bouts instead was rejected: in TF v1 the cost of double hits grows faster than their number, so a
Fighter who went on and fought exactly as well would fall by about 20 % (the example given to the
operator). One way to count serves both "all rounds" cards.

**A round is prepared, then drawn.** Prepare makes the round's Pools and their bouts with nobody in
them, so they hold pistes, times and referees on Friday. Draw puts the names in, in one database
function (`write_pool_round`, migration 0315): it keeps every Pool, piste, time and referee, or writes
nothing. Balanced or by strength, it then swaps Fighters to part clubs and pairs that already met, and
takes every swap that still lowers that cost; it never refuses, and it names the repeated bouts left.

## The two ways rejected

- **One Pool phase holding every round.** A screen that forgot about rounds would mix them in silence:
  the same Fighter twice in one table, with every test green. With one phase per round, a forgotten
  reader fails with an error, or is caught by the read test.
- **A second, linked Tournament per round.** Two entries and two League results per Fighter, and a
  link every surface would have to follow.

## The races, named

- **Two organisers draw at once:** the second waits for the round's lock, finds the round drawn, and
  is refused (`round_already_drawn`). Two who prepare at once: the database refuses the second phase of
  the same round.
- **A round 1 bout reopened after round 2 is drawn:** the Pools page compares the round with the
  ranking at each read, and says that round 2 no longer agrees. Nobody moves until Marie draws again.
- **A format lowered while a round is drawn:** the database refuses a round above the format, and a
  format below the rounds that exist (0313).
- **One reserve into two seats at once:** the reserve takes a seat under the phase's lock
  (`replace_pool_seat`, migration 0316), so the second is refused (`reserve_taken`).
- **A write of round 2 and one of round 3 at once:** each round write locks its phase and then
  renumbers the prepared rounds after it, so two could hold one phase each and wait for the other.
  Both take one advisory lock of the Tournament's pool rounds first (0318): they queue.
- **A reserve after the round ended:** the round is over once every bout is completed or voided,
  and its results may have filled the bracket. Replace is refused then (`round_over`, 0318). The
  round's last other bout saved at the same moment still passes: a result takes no round lock,
  and putting one on every result save would slow the pad (hard rule 3).
- **A seat edit after the draw** stays inside its own round: a Fighter's seats of other rounds are not
  read as hers.

## Consequences

- A Tournament with no bracket is decided only by its last round, drawn and over: after round 1 of 2
  nobody is crowned and no League point is given.
- The bracket is filled from the last round only, and is never larger than it.
- Swiss and several pool rounds do not mix: a Tournament with a Swiss phase keeps one round.
- Team Tournaments keep one round (decision 18).
- Part 3 (levels) adds to the format and to the same owner; nothing here is undone by it.

## Amendment — levels (S2 part 3, 2026-12-16)

Marie wants the Fighters who do not go on to fight on too: Upper Pools for the best, Lower Pools
for the next ones. **The levels live in the cut and on the Pool.** A cut's `tiers` (`lower`, and
`back`: what the Lower Pools lead to at the step after: places only, a number of seats, or one
common table) says the next round has Lower Pools; `pools.tier` (migration 0320) says which level a
Pool is. A round with levels is still one Pool phase, so everything above holds.

**The same owners.** `rankAcrossRounds` reads each round's levels: the stage is the round reached,
then the level, and "score first" orders like "stage first" once a round has levels (decision 57).
Who goes on is one function, `stepField`, that reads the step in parts (the Upper level, then the
Lower), each with its own tie line; the draw, the cut lines, the agreement check and the bracket
read it. A level of a later round is drawn apart from the other.

**Races, added.** A seat left in the Upper level moves the best Lower Fighter up and gives her
Lower seat to the best Fighter who went home, in one database function under the phase's lock
(`move_up_pool_seat`, 0321): both seats change, or neither. A draw on ids that are not the round's
own is refused (0319).

**Not in this part** (the design's "Not in this slice"): more than two levels.
