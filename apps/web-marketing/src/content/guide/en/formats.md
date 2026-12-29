---
title: The formats
description: 'Every format a tournament can have: pools, pool rounds, Swiss rounds, single and double elimination. What each does, and how to choose.'
order: 14
section: concepts
---

**What you'll learn:** every format a tournament can have, what happens in each, how to put them together,
and which one to pick.

## The idea

A tournament is a chain. Each link is a format, and the best go from one link to the next. The usual chain:

> **Pools** → **Single elimination** → **Final ranking**

You pick the chain when you create the tournament, on the **Format** step, by clicking a card:

| Card                                         | The chain                            | Good for                                                    |
| -------------------------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| **Pools, then single elimination**           | Pools → bracket                      | Almost every tournament                                     |
| **Pools, then double elimination**           | Pools → bracket with a second chance | A small field, and a long day                               |
| **Pools only**                               | Pools → ranking                      | A club night, a beginners' event                            |
| **Swiss, then single elimination**           | Swiss rounds → bracket               | Many fighters who should all fight the same number of bouts |
| **Bracket only**                             | Bracket                              | Very little time                                            |
| **Two pool rounds, then single elimination** | Pools → new pools → bracket          | A big field over two days                                   |
| **Custom**                                   | Your own                             | Three rounds of pools, Swiss alone, pools then Swiss        |

With **Custom**, you pick a start (pools, Swiss, pools then Swiss, or none) and a bracket (none, single or double).
The only thing refused is a tournament with neither.

The tournament ends by itself when its last link is over: the bracket has a champion, the Swiss rounds are
finished, or the last pool bout is done.

## Pools

Every fighter in a pool meets every other fighter once. A pool of 6 is 15 bouts, and each fighter has 5 of them.
A pool of 8 is 28 bouts.

- **Size**: 3 to 12 fighters. MyClash suggests 8. With 5 or 6, the day is much shorter.
- **Who goes on**: you decide how many, later, when you make the bracket.
- **The ranking** follows the ruleset. With TF_v1: the pool score first, then the wins, then the fewest doubles,
  then the fewest hits received. With Wins only: the wins, then the difference of points, then the points
  scored. [Rulesets](/en/guide/rulesets) says how the others rank.

![Two pools of six fighters](../../../assets/guide/04-pools.png)

One pool stays on one piste. So the number of pools, and not only the number of pistes, decides how long the
pools last.

**Pools of different sizes.** In a pool of 6 a fighter has 5 bouts, in a pool of 5 only 4. Anna wins her 5 bouts and
Ben wins his 4. At 3 points a win, Anna has 15 and Ben 12: Anna is ahead because her pool was bigger. Turn on **Compare
pools of different sizes**, on **Match rules**, and the first number is divided by the bouts each fighter has finished.
Both now show 3, and the next rule of the ranking decides.

- It is off at the start, and it is for pools only: Swiss rounds and the bracket do not use it.
- With the ruleset "Wins only", the table gets one more column, **Wins per bout**.
- TF_v1 does not have it. Its score is already divided by the hits received, so a bigger pool gives no advantage.

## Two or three pool rounds

The best of the first pools fight again, in new pools. On the tournament's **Format** tab, under **Pool rounds**, you
choose for each round how many go on, and how the final table counts: the last round only, or all of them.

A bracket after pool rounds takes only fighters of the last round.

**Upper and lower levels.** Those who do not go on can fight too, in pools of their own. You decide what these lower
pools are worth: a place in the ranking only, a few seats in the next round, or one common table with the upper
level. The steps are in [Make the pools](/en/guide/pools).

## Swiss rounds

Nobody is eliminated. Everybody fights the same number of rounds, and in each round you meet somebody who has done
about as well as you. After a few rounds, the best are at the top.

- **Number of rounds**: 3 to 9. MyClash suggests a number for your field: 3 for 8 fighters, 4 for 16, 5 for 32.
- **Points**: a win gives 3, a draw 1, a loss 0. You can change them until the second round exists.
- **An odd number of fighters**: each round, one of them has no opponent and gets 3 points. It is the lowest-ranked
  who has not had that yet.
- **Nobody meets twice**, as far as it can be avoided.
- **Level on points?** MyClash compares the results of the opponents each one met (_Buchholz_, then
  _Sonneborn-Berger_), then follows the ruleset. The **Configure** tab can change this order.

The next round pairs itself when the last bout of a round ends. Short of time? **Finalise standings** stops early, and
the table stays as it is.

![The Swiss rounds settings of a tournament](../../../assets/guide/12-swiss.png)

## Single elimination

You lose, you are out. The winner goes on to the next round by themself.

- **Size**: up to 128 fighters, with a short round before if there are a few too many.
- **Bronze**: the two who lose the semi-finals fight for third place. This bout always exists from 4 fighters up.
- **The number is not 4, 8, 16 or 32?** Some fighters fight one bout more, or have a bye. See
  [Seeding](/en/guide/seeding), which also says who meets whom.

16 fighters make 16 bouts, bronze included. 8 fighters make 8.

## Double elimination

You must lose twice to be out. After a first loss you go to the _losers bracket_, the repechage. This takes about twice as
many bouts as a single elimination.

**Second chance plays for** decides how far you can come back:

- **Gold**: whoever survives the losers bracket meets the champion of the winners bracket in a **grand final**. Turn on
  **Grand final reset** to be fair to that champion, who has not lost yet: they must then be beaten twice.
- **Bronze**: the final of the winners bracket decides gold and silver. The losers bracket plays for third place. The day
  is shorter.

**Second chance from** says who gets that second chance: **Everyone**, or only the last 32, 16 or 8. Fighters beaten before
that are out at once.

There are no byes. If the number is not a power of two, some fighters play a short round first, and who loses there is
out.

![The settings of a double elimination bracket](../../../assets/guide/12-double-elim.png)

## Which one to pick

- _A club night, a short evening_: **Pools only**. Everybody fights several times, and nobody waits long.
- _A classic open of 16 to 60 fighters_: **Pools, then single elimination**.
- _A big field, two days_: **Two pool rounds, then single elimination**.
- _Everybody should fight the same number of bouts, and you have many fighters_: **Swiss, then single elimination**.
- _One bad bout should not end the day_: **Pools, then double elimination**, with the second chance for bronze.

How long does it take? See [Planning your event](/en/guide/planning).

## Change it later

Open the tournament's settings, **Format** tab. Once a part exists, the cards without it are closed: delete that part first.
A bracket no bout of which has started can still change; MyClash asks first, then deletes it.

## Teams

A team tournament can use pools, pool rounds and single elimination. Double elimination and Swiss rounds take no teams.
