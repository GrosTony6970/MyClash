---
title: Add a tournament
description: 'Add a tournament to your event: weapon, ruleset, match format.'
order: 5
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
   - **Start from**, at the top: pick a tournament your club already ran, and the three steps fill with
     its format, its bout rules, its caps and its referee places. Its venues, fighters, pools and bouts
     do not come. With **Nothing**, you start from the usual settings. The list shows once your club has
     a tournament, and only until the draft is saved.
   - **Individual fighters** or **Teams**, then the **Name**. The **URL slug** is made from the
     name, and the **Weapon** is guessed from it. Check both.
     For teams, see [Team tournaments](/en/guide/team-tournaments).
   - **Tournament color**: a small dot beside the name, on every screen of your workspace.
   - **Max participants** and **Max waitlist**, if you want a cap. A waitlist cap means nothing
     without a participant cap.
   - When you click **Next** here, the tournament is already saved as a draft.
2. **Format**: what the tournament runs, picked on a card with a small drawing.
   - **Pools, then single elimination** (the usual one), **Pools, then double elimination**,
     **Pools only**, **Swiss, then single elimination**, **Bracket only**, or **Two pool rounds,
     then single elimination**. **Custom** builds your own: a start (Pools, Swiss, Pools then
     Swiss, or none) and a bracket (none, single or double elimination). A team tournament has
     four cards: Pools then single elimination, Pools only, Bracket only, Two pool rounds then
     single elimination.
   - **Pool size** and **Bracket size**: what **Generate pools** and **Generate bracket** start
     from. Leave them empty and the page chooses.
   - Then the venue of each part of the format.
   - The pages follow the format: the menu shows only what the format has, the bracket page builds its
     bracket, and anything else is refused with a link back here. Once the pools or the bracket exist,
     the cards without it are closed, with the reason. A bracket no bout of which has started can
     still change: saving asks first, and deletes it.

   ![The format cards of the new tournament form](../../../assets/guide/04d-format-cards.png)

3. **Match rules**
   - **Ruleset** comes first: how a bout is scored. It starts on **TF_v1**, and a pick applies at
     once, because each ruleset brings its own match rules.
   - **Penalty ruleset**: the list of penalties the scoring pad offers. With **None**, your event's
     list applies, or the built-in FFAMHE 2026 list if the event has none.
   - Then the point cap, the clock, the time and rounds of each format, double hits and afterblows.
     For a team tournament, pick first how a team bout runs: **Relay**, **Survivor** or **Series of
     duels**.
   - **Compare pools of different sizes**, at the end of **Scoring**, ranks the pools per bout. Every
     ruleset has it but TF_v1. [The formats](/en/guide/formats) explains it with an example. Like the other
     rules, it locks once a bout has started.
   - Tick **Publish on finish** if you want it public right away, then click **Finish**. The
     tournament's settings open.

   ![The third step of the new tournament form, Match rules](../../../assets/guide/02-tournament-match-rules.png)

**Cancel** asks what to do with the draft: delete it, or keep it for later. A draft you kept shows
**Resume setup** in the list.

## Change the settings later

Every tournament has a settings page with the same three tabs, plus **Scoring pad** (the side colors
and the buttons of the pad), **Ruleset values**, **Auto-lock** and **Recap**. The tournament's logo
is on the **Tournament** tab, and its forfeit rules are on **Match rules**. The **Tournament** tab also
says which bouts can be presented on the hall's screen (see
[Screens at the venue](/en/guide/venue-screens)).
Change what you need and click **Save changes**.

To remove a tournament, use **Delete** in the list. MyClash says first what goes with it, and offers
**Archive it instead**, which keeps everything and takes the tournament off the public pages.

![The settings page of a tournament](../../../assets/guide/02-tournament-settings.png)

## The buttons of the pad

A tournament takes its buttons from its ruleset. To change them for this tournament only, open its settings,
tab **Scoring pad**. There are two lists: **Clean hit buttons**, and **Afterblow buttons** when the ruleset has
the afterblow. The sample beside them follows what you type.

![The Scoring pad tab: the clean hit buttons and the afterblow buttons, with their names, their points and the On pad box, beside a sample of the pad](../../../assets/guide/02-tournament-pad-buttons.png)

- **Target**: the name on the button, over the points. Empty, the pad shows the points alone. An afterblow
  button has a second name, **Afterblow target**, for the place the afterblow landed.
- **Point value**: a whole number from 1 to 10. An afterblow has two: **Attacker point**, and **Defender point**, which
  may also be 0. A wrong
  number shows its reason, and nothing is saved.
- **On pad**: untick it to hide a button without losing it.

Four things to watch:

- **Two buttons with the same points need two names.** Without them, the scorekeeper cannot tell them apart, and
  neither can the statistics.
- **Another ruleset replaces your buttons** by its own. Change the ruleset first, the buttons after.
- **The points lock once a bout has started**, like the other scoring rules. The names do not. But a bout already
  started keeps the names it started with, and a hit already saved keeps the name it was saved with.
- **A tournament scored in venues** shows one **+1** button for each fighter, whatever this list says.

<aside class="guide-warn">
  <p><strong>Hard to undo.</strong> The tournament's URL slug is locked once it is created. And
  once a bout has started, the ruleset and the scoring rules can no longer be changed freely:
  only the organisation's owner can, with <strong>Re-pin ruleset</strong> and a public reason.
  Settle the rules before the first bout.</p>
</aside>
