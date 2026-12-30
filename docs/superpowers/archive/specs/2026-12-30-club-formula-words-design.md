# The club formula form can write a Wessex-style ruleset

Date: 2026-12-30. Status: the four rulings are the operator's, 2026-12-30; the rest is the session's call,
made under "don't stop, complete all tasks".

## What and why

A club writes its own scoring ruleset in a form: targets, afterblow, a score formula, tie-breakers. The
form could not write what the Wessex League rulesets do (`archive/specs/2026-12-29-wessex-rulesets-design.md`):

- no word counted hits ("Hits given" adds the points of the hits);
- a tie-breaker was one count, never a difference;
- doubles were counted over the whole Pool, never bout by bout.

So a copy of a built-in other than TF_v1 opened with an empty formula.

**Done when** a copy of any built-in opens filled in, and scores and ranks as its original until edited.

## The operator's rulings

| Question              | Ruling                                                                                          |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| Tie-breakers          | More words in the list, each one a column of the table. Not a free formula per tie-breaker      |
| Doubles bout by bout  | A choice in the Double-hit penalty section, plus the rule "every second double costs 1"         |
| "No draws in pools"   | A checkbox, on by default ("Pool bouts can end in a draw")                                      |
| The word "Hits given" | "Points from hits" in the club form and its guide page. The calculation and TF_v1's column stay |

## The words

| Word              | Score formula | Tie-breaker | What it is                                                         |
| ----------------- | ------------- | ----------- | ------------------------------------------------------------------ |
| Hits for          | yes           | yes         | exchanges where the fighter struck first, each once (`countHits`)  |
| Hits against      | yes           | yes         | the same for the opponent                                          |
| Hit difference    | yes           | yes         | hits for − hits against                                            |
| Points scored     | no            | yes         | the points on the board, cards and forfeits included (`ptsScored`) |
| Points conceded   | no            | yes         | the opponent's (`ptsConceded`)                                     |
| Points difference | no            | yes         | the "Differential" column                                          |

The three board words are tie-breakers only: a formula reads the exchanges, and the board holds cards and
forfeit scores too. "Points from hits" and "Points received" stay the formula's words for points.

The table of a ruleset gains the hit columns it uses; Hit difference comes with its two sides. The table of
every other club ruleset does not change.

## Doubles, bout by bout

The penalty is stored as today (a rule's key, or a formula) or as `{ "perBout": <that> }`. With `perBout` the
rule runs on each bout's doubles and the results are added. A new rule, `floor(n/2)`, is "every second double
costs 1". Anna, 1 double in each of 3 bouts: 0. Ben, 3 in one bout: 1.

Nothing stored changes, so no fingerprint changes. `perBout` is a club formula's only: TF_v1 and its forks
refuse it.

## No draws

`has_pool_draws` on `custom_rulesets` and on `custom_ruleset_versions`, true by default. Off, the ruleset says
`hasPoolDraws: false`, and all that "Wessex League (wins only)" has follows: the draw settings are not offered,
and refused by the API. A new Tournament on it starts with sudden death in the Pools. The ruleset's own match
format is refused when it holds a draw.

## A copy of a built-in

| Copy of                         | Score                                                 | Then                              |
| ------------------------------- | ----------------------------------------------------- | --------------------------------- |
| Wessex League                   | victories × 3 + ties × 1                              | hit difference, fewest doubles    |
| Wessex League (doubles penalty) | the same − double-hit penalty (`floor(n/2)` per bout) | hit difference, fewest doubles    |
| Wessex League (wins only)       | victories × 1, no draws                               | points difference, fewest doubles |
| Wins only                       | victories × 1                                         | points difference, points scored  |

A copy of Wins only has one target worth 1, no afterblow and no doubles limit, as its original scores.

## Approaches

- **More words and a "bout by bout" choice. Picked.** Each number stays a column a reader can check, named in
  both languages.
- **A formula per tie-breaker.** More freedom, but each needs its own column with a name the club writes, in one
  language.
- **One word "every second double in a bout".** Smaller, and only the Wessex rule.

## Not in this design

- A Tournament's own changes to these settings: they belong to the ruleset.
- The double-hit penalty of a club formula in a Tournament's settings. It was copied there at the create, and
  only the "Ranking" lamp of a re-pin read it (the scorer and the fingerprint read the ruleset). It is no
  longer copied, and the lamp compares the formulas: a new score formula used to leave it green.
- Swiss. With "ruleset score" picked, "Wins only" ranks by its wins and its difference in one number, and its
  copy by the wins, then the Swiss tie-breakers.

## Accepted when

1. A copy of each of the four built-ins gives the same scores and the same order as its original, over bouts with
   clean hits, afterblows, doubles, draws and a forfeit.
2. Each new tie-breaker word orders two fighters who are level, and the test fails without it.
3. Anna costs 0 and Ben 1 with the rule per bout; both cost 1 with it over the Pool.
4. With the checkbox off, a draw setting is refused, and a Tournament created on the ruleset starts with sudden
   death. A published version keeps its own answer.
5. An export and its import keep the per-bout penalty and the checkbox. A file made before has neither, and reads
   as before.
6. A stored ruleset scores, ranks and is fingerprinted as before. The FAL 2026 golden tests pass unchanged.
7. The form, its help and the guide say all this in English and French.
