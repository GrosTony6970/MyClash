---
title: The bracket
description: 'Generate the elimination bracket and fill it from the pool standings.'
order: 11
section: steps
---

**What you'll do:** create the elimination bracket and fill it with the best fighters from the
pools.

## Generate the bracket

1. On your event, open **Bracket**. The page is called **Bracket management**.
2. Check the settings, or leave them as they are:
   - **Format** says single or double elimination. You read it here; you change it in the tournament's
     settings, on the **Format** tab.
   - **Qualify count (top N from pools)**: how many fighters go on. Empty, MyClash decides.
   - **Bracket size override**: a bigger bracket than the number of fighters gives byes to the best.
   - **Seeding strategy**: who meets whom in the first round. Keep the choice you find: **Standard**
     after pools, **By Swiss rank** after Swiss rounds. See [Seeding](/en/guide/seeding).
3. Click **Generate bracket**. You can do it before the pools are over: the names come later.

![The bracket configuration, before the bracket exists: qualify count, size and seeding strategy](../../../assets/guide/08a-bracket-choices.png)

While the pools run, the page says how many pool bouts are left before it can fill.

## Fill it from the pools

When the pools are over, click **Auto-populate bracket**. Choose **Overall rank** (the best of all
pools) or **By Pool place** (pool by pool: every pool's winner, then every pool's second, and so
on). MyClash places the fighters in the first round from the pool standings.

**Level at the last place?** Two fighters can be equal on every tie-break, with one place left. MyClash
never picks one for you: the fill stops and names them. Tick who goes in (let them fight for it first,
if you like), then click **Save and fill the bracket**.

**By Pool place** keeps two fighters of the same pool apart in the first round, and puts a pool's
two best in opposite halves of the bracket, whenever it can. If a fighter withdraws, the next
fighter of her pool moves up, so each pool keeps its share of the places. This happens at the fill
when the pools end, at **Auto-populate bracket** and at **Re-seed Round 1**. The automatic fill
after a changed pool result keeps a withdrawn fighter who already holds a place. A pool winner
always seeds above every pool second, so with very uneven pools one first-round bout can still be
two fighters of the same pool.

A fighter who is in no pool is not placed by either choice. **Re-seed Round 1** with **By HEMA
rating** or **Random draw** ignores the pools and ranks every fighter still in. When nobody is
left for a place, the bracket page says how many first-round places hold nobody. Their bouts wait
until you place someone there by hand.

Every fighter who holds a place in the bracket, in any round, one you placed by hand included, is
marked **In the bracket** on the pools' **Standings** tab and on the public standings.

![Bracket management: the configuration and the podium waiting for its fighters](../../../assets/guide/08-bracket.png)

The bouts of the bracket are then scored on the pad like the pool bouts. Each winner moves on to
the next round by themself.

## Change one bout

Click a bout's card. The window **Change this slot** lets you put another fighter on either side, pick
the piste and name the referees. **Open the bout's page** leads to its hits and its corrections.
**Score**, on the card itself, opens the pad. Once the bout has started, its two fighters can no longer
be changed.

![The window of one bout: a fighter for each side, the piste, and the forfeit](../../../assets/guide/08b-bracket-bout.png)

## When a pool result changes

If a pool result changes after the bracket was filled, a banner says so and proposes the fix.
**Re-seed Round 1** fills the first round again, as **Auto-populate bracket** does, with the
strategy you pick and the fill choice you made last. It is refused while a pool is still running,
and once a bout of the first round has started.

<aside class="guide-warn">
  <p><strong>Hard to undo.</strong> <strong>Regenerate bracket</strong> and
  <strong>Delete bracket</strong> delete every bout of the bracket, with its exchanges, cards and
  referee assignments. Once a bout has been fought, only the organisation's owner can still do
  it.</p>
</aside>
