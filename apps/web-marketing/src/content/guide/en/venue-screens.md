---
title: Screens at the venue
description: 'The screens you can put on a TV or a projector at the venue, how to open them, and what each one shows.'
order: 20
section: day
---

**What you'll learn:** which screen to put where, where to find its address, and what to check
before the day. Every screen is a web page: open it in the browser of the computer or TV that
drives the screen.

## The piste screen: one per piste

The main screen, for the audience and the fighters. It shows the bout on that piste: both
fighters with their club, the score in large type, the cards, the clock, the exchanges, and the
next bout. When a bout ends, it moves to the next bout on that piste by itself after a few
seconds. With nothing left on the piste it shows **Waiting for next match...**.

- **Address:** `app.myclash.fr/e/<your event>/lice/<piste>/display`. It is public.
- **Where to find it:** open **Event Staff**. On a tablet account that has pistes, **External
  display URLs** lists **Display for** each piste, with **Copy URL**. Or open **Live**, open a
  piste's row, and click **Piste kiosk ↗**.
- **Its controls** appear when you move the mouse or touch the screen, and hide again after a few
  seconds: **Switch piste**, **⇄ Swap sides** (puts red and blue the other way round, for a
  screen that faces the piste from the other side), **Fullscreen**, and **All displays**.
- It updates live. If the connection drops, it keeps the last picture and shows **Not updating**
  (or **Slower updates**) until it catches up.

## The list of screens

`app.myclash.fr/e/<your event>/display` opens **Displays**: the bouts **Now live**, and **Choose
a piste** with **Open display** for each piste. Open it on the computer by the TV and pick the
piste there. Its address is on **Event Staff**, in the **Staff sign-in** panel: **All displays
(piste picker)**, with **Copy URL**.

## A bout on a second screen, from the pad

When you open the scoring pad from your workspace (click **Score** on a bout in **Pools** or
**Bracket**, or a bout in **Schedule**), the pad shows **↗ External display**. It opens the bout's scoreboard in a new
window: drag it to the second screen and click **Fullscreen**. Here **⇄ Swap sides** is on by
default, for a screen that faces the audience. The window follows the pad to the next bout.

![The scoreboard that External display opens, sides swapped: the bout on Piste 1, paused before its first hit, with the next bout at the top right. The piste screen looks the same.](../../../assets/guide/15-venue-scoreboard.png)

A scorekeeper who signed in with a PIN does not have this button: use the piste screen. In
**Live**, a piste's row also has **TV ↗**, which opens the same scoreboard.

## Before a final: present the two fighters

While the referee speaks to the hall, the scorekeeper shows the two fighters on the piste screen,
one step at a time:

1. the red fighter alone: the photo, the name, the club, a short text, and up to four numbers
   (bouts won in this tournament, HEMA Ratings rank, medals, win rate);
2. the blue fighter alone, the same way;
3. both around a **VS**, with how many times they have met;
4. their numbers face to face.

Two teams are presented the same way, with their logos, the bouts they won and the names of their
fighters.

- **You choose which bouts.** In the tournament's settings, on the **Tournament** tab: **Present the
  Fighters on the big screen**. It starts on **Final and bronze bout**; the other choices are **Off**,
  **From the semi-finals** and **From the quarter-finals**. Only a tournament with a bracket has it.
- **The scorekeeper presses.** Before the start of the bout, the pad shows **Present the Fighters**.
  Then the main button says what comes next (**Next: …**), **Back** goes one step back, and **Stop**
  brings the scoreboard back. **Start** ends the presentation at any step. Nothing moves on by itself.
- **The piste screen goes to that bout by itself,** also when another one is planned before it. A bout
  being fought always comes first.
- **It needs the network.** Without it the buttons are off, and scoring goes on as usual. If the
  tablet loses the network during a presentation and the bout starts, the screen keeps the
  presentation until the tablet is back.
- **What is missing is not shown.** Without a photo, the screen shows the initials. The win rate
  shows from 10 bouts.

### The fighters' short texts

A fighter writes one line on their own profile (see [For your fighters](/en/guide/for-fighters)). It
shows without anyone approving it, so read the texts before the day.

Open **Participants**, then **Big screen texts** (_Editor_ or above). It lists the fighters of the
tournaments that can present a bout, with the text the screen will show, and appears once such a
tournament has a fighter. A team has no text. For each fighter:

- **Change for this Event** writes another text, also for a fighter who has none;
- **Hide** shows no text;
- **Use the profile's text** goes back to the fighter's own.

What you change is for your event only: the fighter's profile stays as it is. You can do it during
the presentation too: a text on the screen goes or changes within some ten seconds.

## The wall: every piste at once

For your own table: one row per piste, the pistes that need you first, with the score, the state
of the bout, the clock and how late the piste runs. It refreshes every few seconds.

- **Address:** `admin.myclash.fr/display/wall/<event number>`. The event number is the long code
  after `/events/` in your workspace address. No button leads to this screen: type it.
- It needs a sign-in to your workspace with the **Scorekeeper** role or above.

![The wall: Piste 1 with a bout paused, Piste 2 with a bout scheduled](../../../assets/guide/15-live-wall.png)

## For phones: the Live page

`app.myclash.fr/e/<your event>/live` shows each piste, the bout on it and the next one. It is
made for spectators' phones, not for a TV. While the event runs, its page shows a **Live now**
button that leads there.

## Before the day

- **A test or draft event is hidden.** Its public screens show a page that is not found, unless the browser is
  signed in to MyClash with an account of your organisation: sign in at `app.myclash.fr` first.
- **A screen shows what the server knows.** A tablet that scores without network sends its hits
  when the network comes back; the screen shows them then.
- **Try each screen on the real TV,** with the venue's network, before the first bout. Give the
  screens a reliable connection: when it drops, the picture freezes.
