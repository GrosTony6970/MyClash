---
title: Seeding
description: 'Who meets whom: every way MyClash can fill pools, Swiss rounds and brackets, what each needs, and when to pick it.'
order: 15
section: concepts
---

**What you'll learn:** how MyClash decides who meets whom, every choice you have, and which one to pick.

## What seeding is

Eight fighters enter a bracket. If the two best meet in the first round, one of them is out at once, and the
final is dull. Seeding prevents that. You rank the fighters from 1 to 8, and the bracket is built so that 1
and 2 can only meet in the final:

- top half: **1 v 8**, and **4 v 5**;
- bottom half: **2 v 7**, and **3 v 6**.

A fighter's rank in that list is their **seed**. The question is always the same: _where does the list come
from?_ A result, a rating, or a random draw. That is what you choose.

## Every choice at a glance

| Where                                                      | Your choices                                                                                         | If you are not sure                                 |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| [The first pools](#the-first-pools)                        | **School separation**, **Skill balance**                                                             | Leave both on                                       |
| [Pools of teams](#pools-of-teams)                          | **By seed**, **By rating**, **Random draw**                                                          | **By seed**                                         |
| [Later pool rounds](#later-pool-rounds)                    | Who goes on: **Overall**, **By Pool place**. New pools: **Balanced**, **By strength**, **At random** | **Overall**, then **Balanced**                      |
| [Swiss, round 1](#swiss-round-1)                           | **Random draw**, **By HEMA rating**, **By pool ranking**                                             | **Random draw**                                     |
| [The bracket: which list](#the-bracket-which-list)         | **Standard**, **By HEMA rating**, **Random draw**, **By pool rank**, **By Swiss rank**               | **Standard**; after Swiss rounds, **By Swiss rank** |
| [The bracket: from the pools](#the-bracket-from-the-pools) | **Overall rank**, **By Pool place**                                                                  | **By Pool place**                                   |

## The first pools

MyClash first ranks everybody by HEMA rating for the tournament's weapon, best first. Fighters with no
rating come after, by their seed if you gave them one, then in the order they entered. It then deals them
out: with 4 pools, the four best each go to a different pool, then the next four, and so on. This part always
happens. The two boxes improve it:

- **School separation**: keeps fighters of one club apart, as far as it can. If a club brings 6 fighters to 4
  pools, some of them will meet.
- **Skill balance**: swaps a few fighters to bring the average level of the pools closer.

**No ratings at all?** The pools are still dealt evenly, by seed and order of entry.

**The same people give the same pools.** Clicking **Regenerate** changes nothing if neither the fighters nor
the boxes changed. To change a pool, move a fighter by hand (see [Make the pools](/en/guide/pools)).

**To give a fighter a seed**, open **Participants**, choose the tab of the tournament, and type a number in
**Seed** on the fighter's line. It is saved when you leave the box; an empty box means no seed. It counts for
the next draw: pools already made do not move. You rarely need it: it helps when a strong fighter has no HEMA
rating.

## Pools of teams

Under **Spread teams**, choose the order in which the teams are dealt:

- **By seed**: the seed you gave each team on the **Teams** page.
- **By rating**: the average HEMA rating of its members. A team with nobody rated goes last.
- **Random draw**.

## Later pool rounds

A tournament can have two or three rounds of pools (see [The formats](/en/guide/formats)). Two choices then.

**Who goes on.** Say 24 of 40 go on, from 5 pools of 8:

- **Overall**: the best 24, all pools together. Fair if the pools are equally strong. A strong pool can send
  six people, a weak one three.
- **By Pool place**: the five winners, then the five seconds, and so on. Every pool sends about the same
  number. The last places go to the best of the next place.

**How the new pools are made:**

- **Balanced**: the best are spread out, as in round 1. The usual choice.
- **By strength**: the best together in pool 1, the next in pool 2. Close bouts, but the pools are not equal.
- **At random**: the ranking is ignored.

Two boxes, ticked at first, keep apart fighters who already met, and fighters of one club. MyClash does what it
can and tells you how many bouts are repeated.

## Swiss, round 1

Only the first round needs a choice. After it, MyClash pairs fighters who have a similar record.

- **Random draw**: the usual choice, and the fairest when you do not know the fighters.
- **By HEMA rating**: fighters with no rating go last. If most of your fighters have none, this is not fair to
  them. Set **Minimum rated coverage (%)**: with 60, MyClash refuses the draw when fewer than 60% are rated.
  It starts at 0, which refuses nothing.
- **By pool ranking**: after pools. Every pool bout must be finished.

**Pairing inside a group** then says who meets whom, in every round. With 8 fighters:

- **Fold**: the top half against the bottom half: 1 v 5, 2 v 6, 3 v 7, 4 v 8.
- **Adjacent**: neighbours: 1 v 2, 3 v 4, 5 v 6, 7 v 8. Close bouts from the start.

## The bracket: which list

On the **Bracket** page, **Seeding strategy**:

| Choice             | The list comes from                                                             | It needs              | Pick it when                                         |
| ------------------ | ------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------- |
| **Standard**       | The last pool round. With no pools: the seeds you gave, then the order of entry | Nothing               | There are pools. This is the usual case              |
| **By pool rank**   | The last pool round, as **Standard**. But it refuses to work without pools      | Finished pools        | You want to be sure the pools decide                 |
| **By Swiss rank**  | The Swiss standings                                                             | Finished Swiss rounds | The bracket follows Swiss rounds                     |
| **By HEMA rating** | The ratings for the weapon. Fighters with none go last                          | A weapon              | There is only a bracket, and most fighters are rated |
| **Random draw**    | Chance. The draw is kept: filling the bracket again gives the same one          | Nothing               | There is only a bracket, and nobody has a rating     |

**After Swiss rounds,** the page starts on **By Swiss rank**. Leave it there: **Standard** does not read the
Swiss standings and, with no pools, takes the order of entry.

When the tournament has pools, the bracket always waits for the last one to finish, even with **By HEMA
rating** or **Random draw**.

## The bracket: from the pools

When the list comes from the pools, **Auto-populate bracket** asks one more thing.

- **Overall rank**: everybody in one table, best first. Two fighters of the same pool can meet again in the
  first round.
- **By Pool place**: the winners of the pools take the first seeds, then the seconds, then the thirds. MyClash
  also keeps apart, whenever it can, two fighters of the same pool in the first round, and puts a pool's two
  best in opposite halves.

Spectators like **By Pool place**: winning your pool counts, and you do not fight the same person twice in a
row. **Overall rank** rewards a fighter who came second in a very strong pool.

## When the number is not 8, 16 or 32

Take 12 fighters. A bracket needs a power of two, so some of them must fight one bout more. You can show
this in two ways, and **the bouts are the same**:

- **On its own** (the box **Bracket size override** left on Auto): a bracket of 8, with a short round before it, the
  _play-in_. Seeds 5 to 12 fight for four places: 5 v 12, 6 v 11, 7 v 10, 8 v 9. Seeds 1 to 4 wait.
- **With a size of 16**: a bracket of 16 with four empty places. Seeds 1 to 4 have a _bye_: they go through
  without a bout.

A good seed therefore earns a rest. A double elimination has no byes: it always uses the play-in, and who
loses there is out.

## Special cases

- **Two fighters exactly level for the last place.** MyClash never picks. It stops, names them, and asks **Who
  takes the last places?**
- **A pool result is corrected after the bracket was filled.** If no bout of the first round has started, the
  bracket fills again by itself. If one has, nobody moves, and a banner explains what you can do.
- **You change your mind.** **Re-seed Round 1** fills the first round again with the strategy you pick. It is
  refused once a bout of that round has started. With **Random draw**, it draws again.
- **A fighter withdraws before the bracket starts.** Fill or re-seed again: in a single elimination, the next
  fighter of the list takes the place.
- **You know better.** Click a bout's card and put anybody you like on either side.

![The Re-seed Round 1 window, with the strategy to pick](../../../assets/guide/08c-bracket-reseed.png)

## Teams

Teams can use every choice of this page except the Swiss ones, **School separation**, **Skill balance** and the
box that keeps clubs apart. Their rating is the average of their members.
