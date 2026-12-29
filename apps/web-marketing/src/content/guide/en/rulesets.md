---
title: Rulesets
description: 'What a ruleset decides, and the scoring and penalty rulesets MyClash ships.'
order: 17
section: concepts
---

**What you'll learn:** what a ruleset decides, the ones MyClash ships, and when to create your own.

A tournament has two rulesets:

- a **scoring ruleset**: what each hit is worth, how a pool is ranked, and the buttons the
  scoring pad shows;
- a **penalty ruleset**: the list of penalties the pad offers, and the card each repeat earns.

Open **Rulesets** in your organisation menu to see them all.

![The Rulesets page of an organisation](../../../assets/guide/11-rulesets.png)

## The built-in scoring rulesets

- **TF_v1**: a deep hit is worth 2, a shallow hit 1. The pool score is the wins (3 each) plus the
  points scored, divided by the hits received plus a penalty that grows with the doubles (never
  by less than 1). Pools are ranked by that score, then the wins, then the fewest doubles, then the fewest hits received.
- **Wins only**: one target, worth 1. Pools are ranked by wins, then the difference of points, then
  the points scored.
- **Wessex League**: a win gives 3 points, a draw 1. Level? The better hit difference, then the
  fewest doubles.
- **Wessex League (doubles penalty)**: the same, but every second double in a bout costs both fighters
  1 point. The first double of a bout is free.
- **Wessex League (wins only)**: a win gives 1 point, and a pool bout cannot be set to end in a draw.
  Level? The better difference of points, then the fewest doubles. A draw stays possible in rare cases (a
  best-of or a series of duels that ends level, a forfeit your penalty ruleset counts as a draw): it gives 0.

**An example.** Anna wins 3 bouts and draws 1. One of her bouts had 2 doubles. She has 10 points in
**Wessex League**, 9 with the doubles penalty, and 3 with wins only.

The three Wessex League rulesets start from the targets and the afterblow of TF_v1.

### What the hit columns count

- **Hits for** and **Hits against** count how many times each fighter hit _first_. Each hit counts once,
  whatever its target. Doubles do not count.
- **Hit difference** is hits for minus hits against.
- **Hits received**, the column of TF_v1, is another count. In an afterblow, it counts a hit on the
  fighter who struck first, because the afterblow landed on them. The other columns do the opposite: the
  one who struck first gets a hit for, and the other fighter a hit against.

## Your own scoring ruleset

None of them suits you? [Create a scoring ruleset](/en/guide/create-scoring-ruleset) takes you through the form
with an example, and lists what is possible and what is not.

![The form to create a custom scoring ruleset](../../../assets/guide/11-ruleset-new.png)

## Penalty rulesets

The built-in one is **Penalty - Tournois fédéraux FFAMHE**: 28 penalties in 5 groups, counted per
bout. A yellow card costs nothing, a red card costs one point, and a black card loses the bout; a
second black card puts the fighter out of the tournament. Within a group, each repeat earns the
next card of the list, and the last card repeats.

To write your own list, see [Create a penalty ruleset](/en/guide/create-penalty-ruleset).

## Once a ruleset is used

A ruleset that a tournament uses is frozen, so that old results stay true. This goes for scoring and
penalties alike. To change it, click **Clone** and work on the copy.

## Protests

In a tournament's settings, on the **Scoring pad** tab, **Protest limit** caps the protests per
fighter and per bout (empty means no limit). **Penalty offered past the limit** chooses the
penalty the pad offers when a fighter protests once more.

<aside class="guide-warn">
  <p><strong>Hard to undo.</strong> Once a bout of a tournament has started, its ruleset is
  locked. Only the organisation's owner can change it, with <strong>Re-pin ruleset</strong> and a
  public reason.</p>
</aside>
