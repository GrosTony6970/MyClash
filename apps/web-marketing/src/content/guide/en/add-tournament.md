---
title: Add a tournament
description: 'Add a tournament to your event: weapon, ruleset, match format.'
order: 3
section: steps
---

**What you'll do:** add a tournament to your event and choose its weapon, ruleset and match
format.

An event holds one or more tournaments: for example a longsword tournament and a sabre one.

## Create the tournament

On your event, open **Tournaments** and click **Create tournament**. The form has three steps:
**Tournament**, **Format**, **Match rules**.

![The first step of the new tournament form, Tournament](../../../assets/guide/02-tournament-form.png)

1. **Tournament**
   - **Individual fighters** or **Teams**, then the **Name**. The **URL slug** is made from the
     name, and the **Weapon** is guessed from it. Check both.
   - **Max participants** and **Max waitlist**, if you want a cap. A waitlist cap means nothing
     without a participant cap.
   - When you click **Next** here, the tournament is already saved as a draft.
2. **Format**: the venue where the pools, the Swiss rounds and the bracket run.
3. **Match rules**
   - **Ruleset** comes first: how a bout is scored. It starts on **TF_v1**, and a pick applies at
     once, because each ruleset brings its own match rules.
   - **Penalty ruleset**: the list of penalties the scoring pad offers. With **None**, your event's
     list applies, or the built-in FFAMHE 2026 list if the event has none.
   - Then the point cap, the clock, the time and rounds of each phase, double hits and afterblows.
     For a team tournament, pick first how a team bout runs: **Relay**, **Survivor** or **Series of
     duels**.
   - Tick **Publish on finish** if you want it public right away, then click **Finish**. The
     tournament's settings open.

**Cancel** asks what to do with the draft: delete it, or keep it for later. A draft you kept shows
**Resume setup** in the list.

## Change the settings later

Every tournament has a settings page with the same three tabs, plus **Scoring pad** (the side colors
and the buttons of the pad), **Ruleset values**, **Auto-lock** and **Recap**. The tournament's logo
is on the **Tournament** tab, and its forfeit rules are on **Match rules**.
Change what you need and click **Save changes**.

![The settings page of a tournament](../../../assets/guide/02-tournament-settings.png)

<aside class="guide-warn">
  <p><strong>Hard to undo.</strong> The tournament's URL slug is locked once it is created. And
  once a bout has started, the ruleset and the scoring rules can no longer be changed freely:
  only the organisation's owner can, with <strong>Re-pin ruleset</strong> and a public reason.
  Settle the rules before the first bout.</p>
</aside>
