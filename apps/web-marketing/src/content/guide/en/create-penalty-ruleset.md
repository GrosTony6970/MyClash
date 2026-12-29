---
title: Create a penalty ruleset
description: 'Your own list of penalties: the cards, what they cost, what a forfeit does, a full example, and the limits.'
order: 19
section: concepts
---

**What you'll learn:** how to write your own list of penalties, and what it can and cannot do.

A penalty ruleset says which faults the scoring pad offers, which card each one earns, what a card costs,
and what happens when a fighter forfeits. If you create none, your tournaments use the built-in FFAMHE
list.

You need the **Admin** role, or **Owner**.

## The idea: groups and repeats

Penalties are sorted into **groups**. Inside a group, each new fault earns the next card.

Take a group with two penalties, "Leaving the piste" and "Late to the piste", each with a yellow card, then
a red one. Anna leaves the piste: yellow. Later in the same bout she comes back late: that is her second
fault _of the group_, so she gets the red card. The last card of a line repeats for ever.

Put two faults in the same group if they should add up. Put them in two groups if they should not.

## Step by step

In your organisation's menu, open **Rulesets**, then **Penalty rulesets**. Click **New penalty ruleset**. To
start from the built-in list, open **Discover** and click **Adopt** on it: you get a copy you can change.

**1. Name it.** Fill in **Name**, and a short **Code** such as `club_penalties`. **Code** and **Version**
cannot change after you save.

**2. Choose how long faults add up**, with **Accumulation scope**:

- **Per match**: each bout starts from zero.
- **Per tournament**: a yellow card in the first pool bout still counts in the final.
- **Per phase**: a yellow card counts until the end of the pools, or of the Swiss rounds, or of the bracket.
  The next part starts from zero, and so does a new pool round.

In a team tournament, the count always starts again at each bout.

**3. Price the cards**, under **Card costs & forfeit scope**. The number is added to the score of the fighter
who gets the card. So −1 takes one point from them, and 0 costs nothing. The opponent gains nothing. The
usual values are 0 for yellow, −1 for red and 0 for black.

**4. Say what a black card does**, the first time and the second time:

- **End of match**: the fighter loses the bout.
- **End of tournament**: the fighter is out of the tournament.
- **No forfeit**: the card is recorded, and the bout goes on.

![The cost of each card, and what the first and the second black card do](../../../assets/guide/19-penalty-costs.png)

**5. Set the forfeits.** For an injury, a withdrawal and bad conduct, choose what the bout counts as, and
what happens to the fighter afterwards. You can also disqualify a fighter after a number of forfeits. The
values already there suit most clubs: an injury keeps the score of the moment, the other two are a 0–6 loss.

![The forfeit rules, for each of the three reasons](../../../assets/guide/19-penalty-forfeits.png)

**6. Add the penalties**, under **Entries**. Here is a small list to copy:

| Group | Ref | Short name        | Cards            |
| ----- | --- | ----------------- | ---------------- |
| 1     | 1-1 | Leaving the piste | Yellow, then red |
| 1     | 1-2 | Late to the piste | Yellow, then red |
| 2     | 2-1 | Dangerous action  | Red, then black  |

1. Click **Add group**. It comes with one empty line, with one yellow card. Give the group a name if you like,
   for example "Conduct": the scoring pad shows it.
2. Fill in **Ref**, **Short name** and **Description**. The short name is what the scorekeeper sees.
3. Add cards with **+Y**, **+R** and **+B**. The **−** takes the last one off. For the first line, click
   **+R** once.
4. Click **Add entry** for the second line of the group, then **Add group** for the third.

![The list of the example: two groups, three penalties and their cards](../../../assets/guide/19-penalty-entries.png)

Drag a line by its handle to change its place or its group.

**7. Save** with **New penalty ruleset**. It is ready at once. Pick it in a tournament, on **Match rules**,
under **Penalty ruleset**.

**The Ref column.** Each reference must be different in the whole list, with 20 letters, digits, dashes or
underscores at most: no dot and no space. If one is wrong, MyClash says which one and saves nothing.

## Possible, and not possible

| Possible                                                     | Not possible                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| As many groups and penalties as you need                     | A fourth colour of card                                                   |
| Any sequence of cards: yellow-yellow-red, straight to black… | A price for one penalty only: the price goes with the colour              |
| A price for each colour, or none                             | Giving points to the opponent                                             |
| Faults that add up over a bout, a phase or the tournament    | A different count for one penalty only                                    |
| Your own rules for injury, withdrawal and bad conduct        | Changing the list once an event or a tournament uses it: clone it instead |
| Starting from a copy of the FFAMHE list, naming your groups  | Changing the code or the version after the first save                     |

How many protests a fighter has is not in this list: it is a setting of each tournament (see
[Rulesets](/en/guide/rulesets)).

## Afterwards

- **Change it.** As long as nothing uses it, click **Edit**. After that it is frozen: click **Clone**, give the
  copy a new code, and change the copy.
- **Share it.** With **Visible to other organisations** ticked, other clubs see it at once, and can make their
  own copy. Nobody reviews it first.
- **During the tournament,** the list is locked as soon as the tournament has started. Choose it before the
  first bout.
