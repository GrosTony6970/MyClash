# Wessex League rulesets

Date: 2026-12-29. Status: approved by the operator, 2026-12-29.

## What and why

The operator wants to run Tournaments under the Wessex League's rules. MyClash ships two scoring
rulesets, TF_v1 and Points Cap, and neither ranks a Pool the Wessex way. A club cannot write it
either: a tie-breaker of the club formula form is one count, never the difference of two.

This design adds three built-in scoring rulesets, a per-Tournament switch for Pools of different
sizes that every ruleset but TF_v1 offers, and renames Points Cap.

Source of the first two: the operator's text, and the "Wessex League" ranking of HEMA Scorecard, the
software the league's events used (`_Wessex_calculateScore`, `includes/functions/scoring_functions.php`
of github.com/SeanFranklin/hemaScorecard). The third is the operator's text alone.

## The three rulesets

| Name                            | Code                    | Score                                          | Tie-breaker 1  | Tie-breaker 2 |
| ------------------------------- | ----------------------- | ---------------------------------------------- | -------------- | ------------- |
| Wessex League                   | `Wessex_League`         | 3 × wins + draws                               | hit difference | fewer doubles |
| Wessex League (doubles penalty) | `Wessex_League_Doubles` | the same − 1 for every second double in a bout | hit difference | fewer doubles |
| Wessex League (wins only)       | `Wessex_League_Wins`    | 1 × wins                                       | net points     | fewer doubles |

Each starts at version 1.0.0, with today's end decision (`EDITION_2026_10`).

**Win, draw, loss** come from the bout's own result (`boutOutcomes`), never from comparing scores. A
double loss is a loss for both: 0 points.

**Doubles penalty** is counted bout by bout: `floor(doubles in the bout / 2)`. Three doubles in one
bout cost 1. One double in each of three bouts costs nothing. A score can go below zero.

**Hit difference** = hits for − hits against. Each hit counts once, whatever its target is worth.

- A clean hit is one "for" the fighter who struck, and one "against" the other.
- An afterblow exchange counts the same way, for the fighter who struck first.
- A double, a voided exchange, a penalty card and a forfeit count for nobody.
- In venues mode an afterblow counts for nobody, as everywhere else in MyClash.

This is not the existing "Hits received" column. That one follows TF_v1: in an afterblow, the first
striker is the one counted as hit. TF_v1's numbers do not change. The new counts get their own
columns and their own names.

**Net points** is the existing "Differential" column: the points on the board for, minus against. It
holds penalty cards and forfeit scores.

**Example.** Anna wins 3 bouts and draws 1. One of the bouts had 2 doubles.
Wessex League: 10. With the doubles penalty: 9. Wins only: 3, as a draw gives nothing there.

## Pools of different sizes

A switch on the Match rules tab and in the wizard's Match rules step: **Compare pools of different
sizes**. It starts off, and every ruleset whose score is a total has it (operator, 2026-12-29: "available
for everyone").

| Ruleset                             | Switch | With the switch on, a Pool ranks first by |
| ----------------------------------- | ------ | ----------------------------------------- |
| The three Wessex League rulesets    | yes    | score per bout                            |
| Wins only (Points Cap until now)    | yes    | wins per bout, in a column of its own     |
| A club's own formula ruleset        | yes    | score per bout                            |
| TF_v1, and a "Customise" fork of it | no     | not offered                               |

- Off: nothing changes. The first number is the plain total.
- On: the first number is divided by the bouts the fighter has finished. Anna, 15 in 5 bouts, and Ben,
  12 in 4 bouts, both show 3.0000. With no finished bout, it is 0.

**Why not TF_v1.** Its score is already a division, by the hits received, so a bigger Pool gives no
advantage. Anna wins 5 bouts of 5 and Ben 4 of 4, each bout with 3 points scored and 1 hit received. Anna
has (15 + 15) / 5 = 6 and Ben (12 + 12) / 4 = 6. Divided again by the bouts, Anna would have 1.2 and Ben
1.5: the switch would create the unfairness it is there to remove.

**A club formula can be a division too**, a copy of TF_v1 for one. MyClash does not guess: the switch is
offered, and its help text says to leave it off when the formula already divides by the hits.

The switch is for Pools. A Swiss phase and a bracket do not read it.

HEMA Scorecard multiplies by a reference Pool size instead. The order is the same, and an organiser has
no reference size to choose. The tie-breakers stay plain totals in both cases, as in Scorecard.

It is a rule of the Tournament: it is stored in `tournaments.ruleset_config`, it locks with the other
match rules, a change after that goes through the audited settings save, and it is part of the
Tournament's rules fingerprint. The fingerprint of every existing Tournament stays the same.

## No draw in the wins-only ruleset

The settings of `Wessex_League_Wins` that record a draw are refused for Pools and Swiss rounds. The
editor says why in place, and the API answers 400.

- **Level at time.** A new Tournament starts with sudden death. The organiser may put extra time before
  it. A "draw" step is refused.
- **The doubles limit.** Its "draw" result (`draw_zero_scores`) and its "the result stands" result
  (`result_stands`, level when the limit is reached at 3-3) are refused. The start value, a double
  loss, is the only one left.

Three rare draws stay possible (operator, 2026-12-29). Each gives 0 points to both sides, and the table
shows it in its Draws column:

- a best-of bout whose rounds are spent level, after a round both lost on doubles;
- a series of duels that ends level (ruling 1241 stands);
- a forfeit that the penalty ruleset counts as a draw.

## Swiss phases

A Swiss phase ranks by its own Swiss points first (3 for a win, 1 for a draw), whatever the ruleset, and
the organiser can pick "ruleset score" instead. That does not change: the three rulesets lead a Swiss
table only when the organiser picks their score.

## The bout itself

Nothing changes in how a bout is scored or ends. The three rulesets use the shared match format: point
cap, clock, best-of, doubles limit, venues, series of duels. The scoring pad has no new code, so offline
scoring is untouched.

The Wessex League's target values and afterblow rule were not found. The three rulesets therefore start
from TF_v1's: deep 2, shallow 1, afterblow worth 1, deductive. The Tournament's settings can change them
where they already can for other rulesets.

## Standings columns

- The two first rulesets: Score, Wins, Losses, Draws, Forfeits, Hits for, Hits against, Hit
  difference, Doubles.
- Wins only: Score, Wins, Losses, Draws, Forfeits, Points scored, Points conceded, Differential,
  Doubles.

Every new column name and its help text exists in English and French.

## Points Cap becomes "Wins only"

Points Cap ranks a Pool by wins, then the difference of points, then the points scored. Its name
describes the end of a bout instead, which every ruleset shares. Its display name becomes **Wins only**,
in the pickers, on the public pages and in the guide (English and French).

Its code stays `Generic_PointsCap`: Tournaments and bouts store it. Its rules do not change.

## Approaches considered

- **A. Three built-ins on one shared engine. Picked.** Clear names, fixed rules, the maths written once.
- **B. One built-in with options.** Shorter list, but two Tournaments with the same ruleset name could
  rank differently.
- **C. Extend the club formula form.** Also picked, as a second project with its own design: clubs
  write such rulesets themselves. It is not in this one.

## Not in this design

- The club formula form (approach C). Until it ships, a club's copy of one of the three is a formula
  ruleset with no hit difference, and the organiser writes its formula, as for a copy of Points Cap today.
- The Wessex season table (22, 18, 14 points and so on by final place). That is a League setting.
- Any change to TF_v1.
- Setting the switch from Claude's connector. The connector sets no match rule today; it lists the three
  rulesets and can create a Tournament on them.

## Constraints for the builder

- The scoring is pure and lives with the other built-ins in `packages/rulesets`, registered in
  `BUILT_IN_RULESETS`. The three share one engine; they differ by data.
- The division has one owner, after the ruleset's own score and before the ranking, so no engine and no
  stored formula knows about it.
- `validateTournamentRulesetConfig` parses every code but `Generic_PointsCap` with TF_v1's schema, a
  club formula included. The three need their own schema, and the switch must survive the parse of Wins
  only and of a club formula, or it is dropped in silence.
- The switch also has to pass through: the strict request schema (`tournamentRulesetConfigSchema`), the
  static defaults (`RULESET_DEFAULTS`), the fingerprint (`scoringCanonicalOf` copies named fields into
  `canonicalizeScoringBehaviour`; the key is absent when the switch is off), the rules the screens read
  (`EffectiveRules`), and the public notice of a rules change (`SCORING_CHANGE_PATHS`).
- Each built-in needs its `is_system` mirror row in `custom_rulesets`: the ruleset catalogue and the
  Clone button read it. The API writes as `service_role`, which the trigger of migration 0224 lets
  through, so a missing row fails no create: a test must look for the rows themselves. One migration
  adds the three rows and renames Points Cap's.
- A platform admin edits the starting match format of the three, and nothing else, as for Points Cap.
  An unknown code opens the club formula editor today, and its `tf_config` is checked with TF_v1's
  schema: both need the three codes. The refused draws are refused there too.
- What a ruleset offers is declared in its metadata, as `hasVenues` is. No screen tests a ruleset code
  for the switch or for the refused draw.
- The level-chain judgement keeps its one owner (`packages/types/src/level-chains.ts`), which the editor
  and the API both ask.
- Several Pool rounds and Leagues read the same score and ranking chain. They need tests, not new rules.

## Accepted when

1. The three rulesets are offered in the wizard and in the Match rules tab, and a Tournament can be
   created on each.
2. A Pool ranks by the table above, with a test for each tie-breaker that fails without it.
3. Anna's example gives 10, 9 and 3. Three doubles in one bout cost 1; one in each of three bouts cost 0.
4. A deep hit counts 1 in the hit difference. An afterblow exchange counts for the first striker.
5. With the switch on, 5 wins in 5 bouts and 4 wins in 4 bouts are level on the first number in the
   overall table; with it off, they are not. Tested on a Wessex ruleset, on Wins only and on a club
   formula. TF_v1 does not offer the switch, and the API refuses it there.
6. Turning the switch on changes the Tournament's fingerprint. No existing fingerprint changes.
7. On the wins-only ruleset, a "draw" level step and the two refused doubles results are refused for
   Pools and Swiss rounds, by the editor and by the API. A bout that still ends level gives 0 points to
   both and counts in the Draws column.
8. "Points Cap" shows nowhere a user reads.
9. The FAL 2026 golden tests and the offline tests pass unchanged.

## Left to the builder

File layout, the exact words of labels and help texts, the names of the metadata fields and of the
config key, and the order of the commits.
