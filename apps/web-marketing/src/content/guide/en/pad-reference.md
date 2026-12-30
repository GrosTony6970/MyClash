---
title: Pad reference
description: 'Every control of the scoring pad, when it is available, what it allows, and what needs the network.'
order: 23
section: day
---

**What you'll learn:** every control of the scoring pad, in which state of the bout it works, and
what to do when something goes wrong. To train a volunteer, start with the
[Scorekeeper sheet](/en/guide/scorekeeper-sheet).

## Signing in

- The **Staff sign-in** link of your event opens the form with the event already filled in. An
  account's own link also fills in its **Username**: the volunteer types only the **PIN**.
- Without the link, the tablet shows a list of events to pick from.
- The email form below the PIN form is for organisers. Its link opens the organisers' app, not the
  tablet's pistes. With the **Scorekeeper** role or above, they open a bout there and score it on the
  pad, whatever its piste. A volunteer signs in with the PIN.
- **Your pistes** lists the pistes of the account. **Practice going offline**, on that page, runs a
  two-minute drill without network; it is refused while the tablet still has something to send.
- A piste's page shows the bout in progress, the next five bouts under **NEXT**, then all the
  bouts of the piste.

## The bout screen

At the top: **Back to match list**, the bout code, the tournament, the pool or round, the piste, the
gear check of the fighters, and **Match actions**. **Previous / next** opens the bouts before and after this
one on the piste. The theme button switches between Hybrid, Dark and Light.

At the bottom, always in sight: the last entry of the bout, **Undo last entry**, and **End match**. Tap the
last entry to read the whole **Exchange history**. On a large computer screen the history shows with no tap.

**Call** reaches the organisers: pick **Medic**, **Head referee** or **Dispute**, and the piste's
row on their live control room reads **Needs attention** until one of them answers it. The call
needs the network and is never kept to send later: when it says "Not sent: no network. Call by
voice or by phone.", do that.

![The pad while the clock runs](../../../assets/guide/13-pad-running.png)

## What works in which state

| Control                                                   | Not started                    | Clock running | Paused                                                           | Ended                                 |
| --------------------------------------------------------- | ------------------------------ | ------------- | ---------------------------------------------------------------- | ------------------------------------- |
| Main clock button                                         | **Start**                      | **Pause**     | **Resume**                                                       | **Re-open match** (needs the network) |
| **End match** (or **End round**)                          | —                              | yes           | yes                                                              | —                                     |
| **Reset** (the clock only, asks first)                    | —                              | —             | yes, until extra time or sudden death starts (needs the network) | —                                     |
| **Clean hit**, **Afterblow**, **Double**, **No exchange** | off                            | _off_         | yes                                                              | off                                   |
| Penalties                                                 | off                            | yes           | yes                                                              | off                                   |
| Protests                                                  | off                            | yes           | yes                                                              | yes                                   |
| **Undo last entry**                                       | whenever something was entered |               |                                                                  |                                       |
| **Present the Fighters**, before a final                  | yes (needs the network)        | —             | —                                                                | —                                     |

The exchange buttons are off while the clock runs: the referee halts, the scorekeeper pauses,
enters the exchange, and resumes.

**Keys:** the space bar starts and pauses the clock (it never reopens a bout), D enters a double,
U undoes the last entry. Keys do nothing while a dialog is open or a field is being typed in.

_A double tap counts once_: the second tap on the same button is ignored for half a second.

## Present the fighters before a final

On a final, and on the other bouts your organiser chose, **Present the Fighters** (**Present the
teams**) shows above the scores until the bout starts. It drives the hall's screen (see
[Screens at the venue](/en/guide/venue-screens)).

- Tap it once for the first fighter. Then **Next: …** names what comes: the other fighter, the VS,
  the comparison. "On the screen: …" says what the hall sees now.
- **Back** goes one step back. **Stop** brings the scoreboard back.
- Two teams with a blind line-up: once both orders are declared, **Next: declared orders** comes after
  the comparison. It brings the scoreboard back with the two orders. Then press **Start**.
- **Start** ends the presentation at any step, and the buttons go away. Their place stays empty until the
  bout ends.
- After each step the buttons wait half a second, so that a double tap skips nobody.
- The presentation needs the network and is never kept to send later. When a press fails, the
  pad says why. If the server did not answer, tap again.

## Scoring

- **Clean hit** and **Afterblow** buttons are the tournament's: its ruleset gives them, and the organiser can
  change them ([The buttons of the pad](/en/guide/add-tournament#the-buttons-of-the-pad)). A button shows the
  name of its target over its points: _Head +3_. With a ruleset MyClash ships, it shows the points alone.
- The name is saved with the hit, network or not. The **Exchange history** shows it.
- In pools and Swiss rounds, **Double** counts towards the limit shown as **Doubles** x/max. At the
  limit the bout ends as the tournament's settings say: a double loss, a draw, or the score stands.
- **No exchange** asks for the reason: **Out of bounds**, **Simultaneous stop**,
  **No valid hit** or another one.
- Under each fighter: the score, and the score against the point cap. At the cap the score turns
  gold. While exchanges wait to be sent, the pad says how many are not sent yet.
- _With the network, the bout ends by itself when a hit reaches the point cap_: the buttons turn
  off and the result appears. Without network, **End match** turns solid red at the cap: tap it.
  Ending before the cap or the time asks "End the match now?" first.
- The result names the two fighters of the next bout, for you to call.

## Penalties and protests

- **Penalty**, under a fighter's hits, opens the whole list in the place of the hits, with
  **Search penalties**. The clock stays in sight and the space bar still pauses it. **Back to hits**
  closes the list, and so does a card.
- The tournament's usual penalties have their own buttons beside **Penalty**.
- The pad shows the card the fighter will actually get: within a group of the penalty ruleset,
  each repeat earns the next card. A yellow card is given at once; a red or a black card asks
  first (**Issue card**). With the built-in FFAMHE ruleset, red costs one point and black loses
  the bout.
- The hand button records a protest, without a question. When a fighter goes past the
  tournament's protest limit, the pad offers the penalty chosen in the settings
  (**Give the card**).

![A penalty search on the pad](../../../assets/guide/13-pad-penalties.png)

## Match actions

**Match actions** opens the corrections:

- **Swap fighter color** and **Swap fighter side**;
- **Correct the score**: points added to one side, or taken, for the head referee;
- **Decide the winner**: the head referee says who wins, and the score stays;
- **Add time** and **Subtract time**;
- pick an exchange, then **Edit as no exchange** to cancel it (with a **Correction reason**);
- **Forfeit**: the fighter, the reason, and whether they can continue in the tournament, then
  **Record forfeit** (while the bout is running or paused);
- **Direct card**: a card without a penalty of the list, with its reason;
- **Reset match**: wipes the bout; you type RESET MATCH to confirm.

Everything in **Match actions** needs the network, except the direct card, and **Correct the score** while the
bout is open.

![Match actions, open](../../../assets/guide/13-pad-corrections.png)

### Correct the score

The head referee comes to the table: "credit red 2 points". Pick the fighter, or the team, then press **+**
or **−**. The line under it shows the score before and after, for example "Anna: 5 → 7". Then press
**Correct the score**.

- To set a score to a value, press until the line shows that value.
- It changes the score of the bout only. It is never a hit: it is in no statistic of hits, and in the history it
  reads **Score correction**.
- A mistake? **Undo last entry** takes it back while it is the last entry. Later, enter the opposite points.
- _While the bout is open_, it works without network, like a hit. Not before **Start**, and not between two
  rounds.
- _Once the bout has ended_, it needs the network, and the tablet must have sent everything. On a bout that ended
  on time, the fighter who now leads wins at once. If the scores are now level and the bout needs a winner, it
  goes back to the pad.
- **A bout that ended at the point cap** goes back to the pad when the correction takes the winner under the cap.
- **A round or a duel that is closed keeps its winner.** To change who wins the bout, use **Decide the winner**.
- After a double-hit limit that sets both scores to zero, there is nothing to correct.
- MyClash refuses it when a later bout was already fought from this result. Call an organiser.

### Decide the winner

The head referee names the winner, whatever the score says. Pick the winner, type the reason, press the button
with the winner's name, then confirm.

- The score stays as it is, and the bout ends. In a bracket, the winner you picked goes through.
- It decides the whole bout, not one round and not one duel.
- The organisers are told, on their live control room and by phone or email. They read the reason; the public
  does not.
- It needs the network. The tablet first sends what it still holds. If an entry of this bout cannot be sent, the
  pad asks you to settle it first.
- **Re-open match** and **Reset match** cancel the decision. The pad says so first, and the organisers are told
  again.

## Rounds, extra time and sudden death

- In a best-of bout, the header shows the round, **End match** becomes **End round**, and a break
  screen offers to start the next round.
- When the scores are level at the end of time, the pad offers the next step the tournament
  defines: **Extra time** or **Sudden death** (the bout then ends as soon as one fighter leads).
  The pad refuses to end a level bout that must be decided.
- Each time the running clock reaches its limit, the tablet beeps and vibrates. It does not stop the
  bout by itself: the referee halts, and you decide.
- Resuming once the time is up asks first: close, end the bout, or continue anyway.

## Team bouts

A bout between two teams adds a few questions. Who fights is kept on the tablet like a hit, so it works
without network. See [Team tournaments](/en/guide/team-tournaments) for the three kinds of bout.

- **Relay and Survivor.** At the start, the pad asks **Who starts?**: pick one fighter for each team,
  then **Confirm**. To change a fighter, pause, then press **Change fighter** under the team.
- **When a swap is due,** the tablet gives three short pulses and a higher beep than at time up, and
  the button lights up and reads **Swap due**. For a team with no names, press **Swap done**.
- **A series of duels.** Before each duel, the pad asks **Who fights?**, and shows who has already
  fought. **End duel** closes one duel and opens the next. You picked the wrong person?
  **Wrong Fighter**. A fighter who cannot go on? **Duel lost**: the pad says first whether the bout
  goes on or ends.
- **A blind line-up.** Before the start, press **Enter the orders**. The red team's captain enters
  their order, then you hand the tablet to the blue team's captain, who does not see it. Both orders
  then show together. A mistake? **Enter again**. No order at all? **Start without orders**.

![A team bout on the pad: Who starts? asks for one fighter of each team](../../../assets/guide/13-pad-who-starts.png)

## Without wifi

| The bar says                                    | What it means                                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **ONLINE**                                      | All sent.                                                                                                     |
| **SYNCING**                                     | Entries are being sent.                                                                                       |
| **OFFLINE - exchanges queued locally**          | No network: keep scoring, the tablet keeps everything.                                                        |
| **SYNC ERROR**                                  | Sending failed: **Retry**.                                                                                    |
| **MAINTENANCE - exchanges kept on this tablet** | MyClash is closed for a moment. Keep scoring: the tablet keeps everything and sends it later.                 |
| A red message about the account                 | The account is disabled, or its role cannot score. Nothing is lost: tell an organiser.                        |
| Hits not recorded, **Review**                   | The server refused an entry: open **Review** to retry or discard it. Until then, the rest of that bout waits. |

- _Queued without network:_ hits, cards, protests, score corrections of an open bout, the clock (start, pause,
  resume, end), rounds and extra time.
- _Needs the network:_ **Re-open match**, clock **Reset**, unlocking a bout, forfeits, deciding the winner, the
  presentation of a final, and the rest of **Match actions** except the direct card.
- A bout ended offline says "Ended on this tablet. The server has not confirmed it yet." It cannot
  be reopened until the network is back.

![The pad without network](../../../assets/guide/13-pad-offline.png)

### How the tablet keeps your entries

- Every tap is saved on the tablet first, then sent. If the tablet cannot save it, the pad says
  "Not saved on this tablet. Tap it again."
- The entries stay in the browser's storage: reloading the page or signing out keeps them. After a
  sign-in they are sent as soon as a bout is opened, and the sign-in page says how many wait.
- They belong to that browser. A private window or another browser on the same tablet holds its
  own queue, and clearing the browser's data deletes the entries not sent yet.
- The pad asks the browser to keep this storage, so that a tablet short of space does not clear
  it on its own.

### Opening the pad without network

- Once the pad has been opened with the network, the tablet keeps the app: its pages open without
  network, a bout page included. A page the tablet did not keep opens the start page instead, or,
  when even that is gone, a page that says "You're offline" with **Try again**.
- The tablet also keeps a copy of its piste: the bouts, their scores and clocks, and the
  tournament's rules. It refreshes the copy every 5 minutes while a screen of the piste is open.
- Without network, a bout opens from that copy and says so: "No connection. This is the match as
  this tablet read it on…". The score shows **not confirmed**.
- A bout being scored on another tablet is not in the copy: it says "This match is not loaded
  yet. It opens when the network is back."
- Before the event, open the piste list on each tablet with the network on, then run **Practice
  going offline** once.

### How the entries are sent

- In the order they were tapped. The tablet sends after every tap, when a bout or the piste list
  opens, when the network comes back, and every 5 seconds while the bar says **OFFLINE** and the
  wifi is still on.
- An entry sent twice counts once: each one carries its own identity.
- On **SYNC ERROR** the tablet tries again by itself: after 5 seconds, then 10, 20, 40, and then
  once a minute. **Retry** sends at once.
- An entry the server refuses goes to **Review**. It is held there, never deleted: **Retry** it
  once the cause is fixed, or discard it if you already entered it again by hand. The entries of
  that bout wait behind it; other bouts carry on.
- When the session ends, the bar says **SESSION ENDED**: sign in again, and the queue is sent.

### The score on the tablet and the score that counts

- Without network, the pad shows the server's last score plus the entries it still holds,
  calculated with the tournament's ruleset. The score then says "includes … not yet sent".
- Once the entries are sent, the tablet reads the bout again and the server's score replaces its
  own. The server's score is the one that counts.

### How the tablet gets news

The tablet does not receive live updates; it reads again:

- the piste list every 20 seconds, and when the network comes back;
- the bout after every send, and when the network comes back.

So a change made elsewhere (another tablet, an organiser, a schedule move) shows at the next read.
When the organiser changes the rules of a bout, the pad says "The organiser changed the rules of
this match." A new version of the pad installs itself at the next page opened with the network,
without asking.

### The clock without network

- The clock keeps running on the tablet, and Start, Pause, Resume and End are queued like hits.
- A tablet whose date or time is wrong still times the bout right: the server uses how long ago
  each press was made, not the tablet's clock. A press more than a day old is refused.

### What the other screens see

- The public bout page, the live boards and the hall screens show only what reached the server.
  Entries still on a tablet appear as soon as they are sent.
- The organiser's live control room shows each tablet's queue and how many of its entries the
  server refused (they wait in **Review**), and **Sync lagging** when an entry waits over a
  minute, **Sync stuck** over five minutes.
- A tablet checks in every 20 seconds while it has the network. With a bout on its piste and no
  check-in for a minute, its row turns amber and reads "No news for 2 mins"; after five minutes it
  turns red. Its **Last seen** line says when it last checked in.
- Keep one tablet per piste: a clock press that meets the other tablet's press goes to **Review**.
  Nothing stops a second tablet, but both are warned: each pad reads "Another tablet is scoring
  this piste.", and the piste's row on the live control room shows "⚠ 2". A tablet counts while it
  has checked in from the piste in the last minute.

## Locks and who may undo

- A finished pool or bracket locks itself 15 minutes after its last bout (the tournament's
  **Auto-lock** settings). A locked bout shows a banner and refuses scoring and corrections.
- An organiser (**Editor** or above) can always reopen a locked bout. A tablet account can only
  when the tournament's auto-lock is off.
- A tablet account scores only the pistes it is assigned to.

![The result screen after End match](../../../assets/guide/13-pad-ended.png)
