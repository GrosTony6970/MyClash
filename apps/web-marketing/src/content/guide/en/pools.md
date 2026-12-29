---
title: Make the pools
description: 'Generate the pools of a tournament, adjust them, and show them to the fighters.'
order: 7
section: steps
---

**What you'll do:** split a tournament's fighters into pools, adjust them by hand, and make them
public.

## Generate the pools

1. On your event, open **Pools**. The page is called **Pool management**. Pick your tournament
   from the coloured chips at the top.
2. Choose how to size the pools:
   - **Auto · target size per pool**: you set **Fighters per pool** (8 to start), and MyClash
     works out how many pools that makes.
   - **Manual · choose pool count**: you set the **Number of pools** yourself.
3. Under **Constraints**, leave **School separation** on to keep fighters of the same club apart,
   and **Skill balance** on to make the pools equally strong. [Seeding](/en/guide/seeding) explains how
   the draw works.
4. Click **Generate pools**.

![Two pools of six fighters, with the pool settings on the right](../../../assets/guide/04-pools.png)

The page then opens the **Matches** tab: every bout of every pool. **Standings** shows the
ranking inside each pool as bouts are scored. If the tournament
[compares pools of different sizes](/en/guide/formats), the first number is per bout.

## Adjust by hand

- Drag a fighter onto another pool to move them, or onto the unassigned list to take them out.
  Without dragging, use the list beside their name: it moves them to the pool you pick.
- **+ Add empty pool** adds a pool you fill by hand.
- **Regenerate** draws again after you added or removed fighters. With the same people and the same
  settings, it gives the same pools.

When the pools are right, **Schedule these pools** and **Assign referees** lead to the next two steps.

## Two or three pool rounds

Say you have 40 fighters. They fight in pools on Saturday morning; the best 24 fight again in new
pools in the afternoon; the bracket is on Sunday. Each of those is a **pool round**.

1. In the tournament's settings, open the **Format** tab. Under **Pool rounds**, pick 2 or 3.
   For each round but the last, set **Fighters who go on** (empty: everyone) and how they are
   **Chosen**: **Overall** (the best of all the pools together) or **By Pool place** (every
   winner, then every second, and so on). Pick a **Ranking**: the last round only, or all rounds
   (the average of a fighter's rounds). Click **Save changes**.
2. Generate round 1 as above. The Pools page now shows **Round 1** and **Round 2** above its
   tabs.
3. Open **Round 2**. Set a **Number of Pools** (or a pool size) and click **Prepare round 2**.
   Its pools and bouts exist with nobody in them ("To be decided"). Place them on the schedule and
   give them referees, as any pool. You can do this on Friday.
4. When round 1 is over, choose how the **New Pools** are made (**Balanced**, **By strength** or
   **At random**),
   leave the two boxes ticked to keep apart fighters who already met and clubs, and click **Draw
   round 2**. The names go into the prepared bouts: pistes, times and referees stay. Each fighter
   with an account is told her pool, piste and time, or her place.

![Round 2 prepared, waiting for its draw](../../../assets/guide/04b-pool-rounds.png)

- **A tie at the last place that goes on:** the page names the fighters level, and **Draw round 2**
  waits until you pick who goes on. The alphabet never decides.
- **A result of round 1 corrected after the draw:** nobody moves. The page says that round 2 no
  longer agrees with the results; draw it again to follow them.
- **A fighter leaves before her first bout of the round:** **Replace** on her seat gives it to the
  next fighter in the ranking, with her bouts, pistes and times.
- The pools go on counting: after Pools 1 to 4, round 2 starts at Pool 5. The bracket is filled
  from the last round, once it is over.
- **At random** ignores the ranking: it shuffles those who go on. **Draw round 2** again keeps
  the same shuffle, so a corrected result moves only the fighters it moves.
- **A team tournament** plays pool rounds the same way, with teams instead of fighters: there is no
  box for clubs, and every member of a team with an account is told the team's pool, piste and
  time, or its place. Levels work for teams too: a team that leaves round 2 before its first bout
  is replaced by the next team of the ranking, or, in an upper pool, by the best team of the lower
  pools, whose seat goes to the next team at home. Take the team out on the **Teams** page first,
  then click **Replace** on its seat.

### Levels: a second chance in lower pools

The fighters who do not go on can fight on too, in pools of their own. On the **Format** tab, under
a round's cut, tick **Levels: those who do not go on fight in Lower Pools**. **Upper level:
Fighters** is how many go on to the upper pools; **Lower level: Fighters** how many fight in the
lower pools (empty: everyone else still in). Then pick what the lower pools are for:

- **Places only:** the next round, or the bracket, takes the upper level alone. The bracket fills
  as soon as the upper pools are done, while the lower pools fight on.
- **Seats for the Lower Pools:** a **Number of seats** of the next round, or the bracket's last
  seeds, go to the best of the lower pools. If a fighter withdraws before her first bracket bout,
  her seat goes to the next fighter of her own level.
- **One common table:** the next round, or the bracket, reads both levels as one table.

On the Pools page, **Prepare round 2** then asks for the upper pools (**Number of Pools**) and the
lower ones (**Lower Pools: number of Pools**), and lists them under **Upper level** and **Lower
level**. Each level is drawn apart. A tie waits for your pick line by line: first **For the Upper
Pools**, then **For the Lower Pools**. Every screen says "Upper" or "Lower" beside a pool's name,
and outside the bracket the upper level ranks above the lower one.

If a fighter leaves the upper level before her first bout, **Replace** moves the best of the lower
pools up, as long as none of her lower bouts has started, and gives her lower seat to the best
fighter who went home.

![Round 2 prepared with two levels](../../../assets/guide/04c-pool-levels.png)

## Show the pools to the fighters

There is no separate switch for the pools. Fighters see them as soon as the **tournament** is
public (and the event too). **Notify participants** opens a message to the fighters, already
filled with "Pools are ready".

<aside class="guide-warn">
  <p><strong>Hard to undo.</strong> <strong>Regenerate</strong> and <strong>Delete all pools</strong>
  delete the pools and all their bouts. Once a bout has been scored, a pool can no longer be
  changed: moving a fighter, renaming or deleting it is refused. Only the organisation's owner can
  then throw away scored bouts. Check the pools before the first bout.</p>
</aside>
