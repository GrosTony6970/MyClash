---
title: Create a scoring ruleset
description: 'Every part of the form, a full example to copy, and what a scoring ruleset can and cannot do.'
order: 18
section: concepts
---

**What you'll learn:** how to write your own scoring ruleset, step by step, and what it can and cannot
do.

A scoring ruleset answers three questions: what is a hit worth, how does a pool rank its fighters, and
who is ahead when two of them are level. The rulesets MyClash ships are described in
[Rulesets](/en/guide/rulesets). Create your own only if none of them fits.

You need the **Admin** role, or **Owner**.

## The example of this page

A club wants a simple rule: a hit to the head is worth 3, to the torso 2, to an arm or a leg 1. In the
pools, each win gives 3 points. The points of the hits are added, and each double hit costs one.

> Score = wins × 3 + points from hits − double hits

## Step by step

In your organisation's menu, open **Rulesets**, then **Scoring rulesets**. Click **New ruleset**. To start
from an existing one, click **Clone** beside it instead. A clone of any ruleset MyClash ships opens with
its formula and its tie-breakers filled in, and ranks its pools exactly like it until you change something.

**1. Name it.** Fill in **Name** and **Description**. Leave **Version** at 1.0.0.

**2. Set the targets.** Each target becomes a button on the scoring pad, with its name over its points. Rename
the first two **Head**, 3 points, and **Torso**, 2 points. Click **Add target** for **Limb**, 1 point.

![Three targets: Head 3 points, Torso 2, Limb 1](../../../assets/guide/18-scoring-targets.png)

**3. Decide on the afterblow.** Tick **This ruleset uses afterblow** if your referees count it. Then
choose:

- **Retaliation value**: **Fixed value** gives the same points wherever the afterblow lands. **Value of the
  target hit** gives the points of the target.
- **Default afterblow mode**: with **Full**, both fighters keep their points. With **Deductive**, the
  afterblow is taken off the first hit, never below 0, and the other fighter scores nothing.

![The afterblow settings: a fixed value of 1, in Full mode](../../../assets/guide/18-scoring-afterblow.png)

A hit to the head worth 3, with an afterblow worth 1, gives 3–1 in **Full** and 2–0 in **Deductive**.

The afterblow also decides how many buttons the pad gets. With the three targets of the example:

| Afterblow                   | Buttons on the pad                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| None                        | 3 clean hits: Head +3, Torso +2, Limb +1                                                     |
| **Fixed value**             | the same 3, and 3 afterblows, one for each target of the first hit                           |
| **Value of the target hit** | the same 3, and 9 afterblows: each first hit with each afterblow. "Torso Limb" names the two |

Eight targets would give 64 afterblow buttons. Keep few targets if you count the afterblow at the value of the
target hit, or hide the buttons you do not need ([The buttons of the
pad](/en/guide/add-tournament#the-buttons-of-the-pad)).

**4. Leave the constants alone.** **Constants** and **Double-hit penalty** hold numbers that your formula
may use. They do nothing until you put them in the formula. The example does not need them.

**5. Build the formula.** Under **Score formula**, you build by clicking. Each click adds a word at the end
of the line. Click a word in the line to take it out; **Clear** empties the line.

For the example, click in this order:

1. **Victories**, then **\***
2. type 3 in the number box, then **Add number**
3. **+**, then **Points from hits**
4. **-**, then **Double hits**

![The finished formula: Victories × 3 + Points from hits − Double hits, with the words and the signs to click](../../../assets/guide/18-scoring-formula.png)

The line under it reads the formula back to you. **Sample scores**, higher on the page, shows four
invented fighters with their score: check that the order looks right.

![The sample scores: four invented fighters, the best first](../../../assets/guide/18-scoring-check.png)

**6. Say who wins a tie.** Under **Tie-breakers**, the first line parts two fighters with the same score, the
second is used if they are still level, and so on. Keep **Victories**, **Highest**. Click **Add
tie-breaker**, choose **Double hits**, and click **Highest** to turn it into **Lowest**.

![Two tie-breakers: the most victories, then the fewest double hits](../../../assets/guide/18-scoring-ties.png)

**7. Save** with **New ruleset**. It is ready at once. Pick it in a tournament, on **Match rules**, under
**Ruleset**.

## What MyClash records of a hit

Each hit keeps its points **and the names on its button**. You read them again in the hit history, on the public
page of the bout, in the statistics and in the table of the hits you download. So give two different names to
two targets worth the same: with only +1 and +1, nobody can tell an arm from a leg afterwards.

The rulesets MyClash ships record the points only: their buttons show **+2** and **+1**, with no name. You can
name them for one tournament ([The buttons of the pad](/en/guide/add-tournament#the-buttons-of-the-pad)).

## The words of the formula

| Word                                | What it counts                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Victories**, **Ties**, **Losses** | The bouts won, drawn and lost                                                                                               |
| **Points from hits**                | The _points_ of the fighter's hits. A hit to the head adds 3                                                                |
| **Points received**                 | The points of the opponents' hits on the fighter                                                                            |
| **Hits for**, **Hits against**      | How many _times_ the fighter struck first, and how many times the opponents did. Each hit counts once, whatever it is worth |
| **Hit difference**                  | Hits for, minus hits against                                                                                                |
| **Hits received**                   | TF_v1's count of the times the fighter was hit. In an afterblow, it is the one who struck first who counts as hit           |
| **Double hits**                     | The doubles the fighter took part in                                                                                        |
| **Double-hit penalty**              | What the doubles cost, by the rule you choose in the section of the same name                                               |

Three things to know:

- Multiplications and divisions come first, then additions and subtractions, as at school. Use brackets to
  change that.
- **at least** sets a floor: "Hits received at least 1" is never less than 1. Put it in brackets under a
  division.
- A division by zero does not fail: the top of the division is kept as it is.

**The double-hit penalty.** Instead of one point per double, you can make each double cost more than the
last. Pick a rule in the section, then use the word **Double-hit penalty** in the formula.

| Rule         | 1 double | 2 doubles | 3 doubles | 4 doubles |
| ------------ | -------- | --------- | --------- | --------- |
| `n`          | 1        | 2         | 3         | 4         |
| `n*(n-1)/3`  | 0        | 0.67      | 2         | 4         |
| `n*(n-1)/2`  | 0        | 1         | 3         | 6         |
| `floor(n/2)` | 0        | 1         | 1         | 2         |
| `0`          | 0        | 0         | 0         | 0         |

`n*(n-1)/3` is the federal rule, the one TF_v1 uses. `floor(n/2)` is the Wessex League's: every second double
costs 1.

**Count the doubles** says which doubles the rule counts together. Anna has one double in each of three bouts.
Ben has three doubles in one bout. With `floor(n/2)`:

| Count the doubles       | Anna loses | Ben loses |
| ----------------------- | ---------- | --------- |
| **Over the whole pool** | 1          | 1         |
| **Bout by bout**        | 0          | 1         |

## The words of the tie-breakers

A tie-breaker can use the words above, except **Points received** and **Double-hit penalty**. It can also use
the points on the board, where cards and forfeits count: **Points scored**, **Points conceded** and **Points
difference**. Each one is a column of the overall standings, so everybody can check why a fighter is ahead. Two
columns have another title there: **Points from hits** is **Hits given**, and **Points difference** is
**Differential**.

## A ruleset with no draws

Untick **Pool bouts can end in a draw** if your rules want a winner in every bout. A new tournament then plays
sudden death when a pool bout is level at time, and MyClash refuses the settings that record a draw.

## Pools of different sizes

A tournament on your ruleset can turn on **Compare pools of different sizes**: the score is then divided by
the bouts each fighter has finished ([The formats](/en/guide/formats) shows why). Whether to use it depends on
your formula:

- **Yes, when the score is a total.** With `wins × 3 + points from hits − double hits`, more bouts give more
  points, so a bigger pool is an advantage.
- **No, when the formula already divides by the hits.** With `points from hits ÷ hits received`, a bigger pool
  gives no advantage. Dividing again would favour the smaller one.

## The other defaults

**Match-format defaults** holds the values a new tournament starts with: point cap, clock, time of each bout,
number of rounds, limit of double hits. They are only a starting point: each tournament can change them.

## Possible, and not possible

| Possible                                                                  | Not possible                                                                          |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| From 1 to 8 targets, each worth 1 to 10 whole points                      | Half points, or a target worth 0                                                      |
| No afterblow, a fixed one, or one worth the target it hits                | A different afterblow rule for each target                                            |
| A formula with the words above, numbers, + − × ÷, brackets and "at least" | "If … then …", a square root, or words of your own                                    |
| A double that costs more each time, over the pool or bout by bout         | A formula that reads the clock, the age, the club or the rating of a fighter          |
| Up to 16 tie-breakers, in your order                                      | A calculation of your own as a tie-breaker                                            |
| Default values for the clock, the point cap and the rounds                | Points for cards: they are in the [penalty ruleset](/en/guide/create-penalty-ruleset) |
| Use it at once, without asking anybody                                    | Edit it once a tournament uses it: clone it instead                                   |

You build a formula by clicking and never type code, so a mistake cannot break anything: MyClash refuses a
formula it cannot read.

## Afterwards

- **Change it.** As long as no tournament uses it, click **Edit**. After that it is frozen, so that old
  results stay true. Click **Clone**, change the copy, and pick the copy in your next tournament.
- **Share it.** **Submit for review** asks the MyClash team to offer it to the other clubs. Your own
  tournaments do not wait for the answer.
- **Copy it elsewhere.** **Export** saves it as a file, and **Import** reads it back.
- **Delete it.** A ruleset that a tournament uses is archived instead: it leaves your list, and the
  tournament keeps it.
