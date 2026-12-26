# Undo everything on the schedule board

Status: ruled 2026-12-26 (rulings 1860 to 1863). Built the same day. The ruling behind it: "every change on the
board can be undone".

## The story

Alice, an organiser, moves one bout. Then Alice drags all of Pool 3 to the afternoon, and does not like
it. Alice presses Ctrl+Z. Today the Pool stays where it is, and the bout of two steps ago goes back
instead. Twelve kinds of change are not recorded at all.

A second one: Alice drops bout C at 10:00, and bouts A and B move down to make room. Ctrl+Z tries to put
back C alone, on the time that B now holds. The server refuses, and the step is lost.

## What the organiser gets

1. **Ctrl+Z undoes the last thing you did, whole.** If one drop moved three bouts, Undo puts back three.
2. **Every change of the day's plan counts:** drag a bout, a Pool or a round; take off with ×; "Clear
   day"; "Schedule selected"; the run window; free a pinned bout; move, stretch, add, rename, recolour or
   delete a bar; "Running late"; and, from the planner, "Save programme", "Suggest", "Generate" and
   "Reset".
3. **A bar comes back as it was**: its name, its colour, its hours, and the bouts it took with it.
4. **The button says what it will undo**: "Undo: Pool 3 moved". The same for Redo.
5. **Undo remembers 20 changes**, also after a page reload and after you look at another day. If the
   change was on Sunday and you look at Saturday, the board goes to Sunday, so you see it happen.
   Changes older than 24 hours are forgotten.
6. **Redo does the change again.** A new change empties Redo, as in any other program.

## What Undo does not touch

- Scores, results, draws, Pools, crews. Only times, pistes, bout lengths, pins and bars.
- The numbers of the planner's sheet (minutes per bout, break lengths). They are typed in a form, not on
  the board.
- "+ Add lice" and the piste layout. A piste can already be deleted.
- Changes made on another screen, for example a piste changed on the bout's own page.

## The four cases where Undo cannot simply go back

| Case                                                           | What happens                                                                                                                                                         |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bob, another organiser, moved one of the same bouts since      | Nothing goes back. The board says "This was changed since, so nothing moved", with the name of the bout. The step is dropped, and the older ones can still be undone |
| One of the bouts has started since                             | That bout stays. The others go back, also onto the place that bout holds now, and the board says which bout stayed                                                   |
| The old place is taken now by another bout                     | Nothing goes back. The board names the bout that is in the way, as a refused drop does today                                                                         |
| The Pools were drawn again since, so the bouts no longer exist | Nothing goes back, and the board says so                                                                                                                             |

Undo is **your own**: it never undoes what Bob did.

A refused change leaves no step. A change that changed nothing leaves no step.

Fighters and referees get the same messages as for any other move. An undo within a few seconds of the
change is one more move to them.

## How it is built

**One recorder on the server.** Today the browser remembers what it thinks it changed, and forgets the
bouts the server moved. The server knows. Every write door of the board and of the planner goes through
one recorder: it reads the bars and the bout places of the Event, lets the door do its work, reads them
again, and stores only the rows that differ.

- Table `schedule_changes` (0357): `id`, `event_id`, `user_id`, `kind`, `gesture` (the requests of one gesture
  make one change: the break window sends three, "Generate Grid" two), `bars` and `bouts` (each row `{id, from, to}`; `from` or `to` is null
  for a bar that was not there), `created_at`, `undone_at`. RLS on, no read rule: closed to the web
  roles. An archive leaves it out, an erasure deletes it, the daily sweep empties it after a day.
- A bar row holds every column that `save_programme` holds, the colour included. A bout row holds the
  piste, the time, the typed length and the pin.
- `GET /events/:id/schedule/changes`: the caller's own last change, and the last one undone, for the two
  buttons.
- `POST /events/:id/schedule/changes/:changeId/undo` and `/redo`. The browser sends an id, never
  positions, so the server puts back only what it stored.
- One database function `apply_schedule_change` in one transaction: it locks the rows, compares them
  with what the change left, and writes all of them or none. A deleted bar comes back under its own id,
  so Redo can delete it again.
- The checks of an ordinary drop run first: the caller manages the Event, the piste belongs to it, the
  piste is free. The alerts of the moved bouts are refreshed once.
- A door that fails halfway still records what it did move, so Undo can repair it.

**In the browser**, `useScheduleUndo` loses its two lists and its four ways of going back. It reads the
list with the board, and sends one request. The 6-second message stays, for a removal.

**Races, named.**

- Bob moves the same bout between Alice's change and Alice's undo: the comparison in the function sees it.
- A bout starts while the undo is being written: the function reads the status under its lock.
- Ctrl+Z while a change is still being saved: it waits for the change, then undoes that one (as today).
  During the planner's Save, Reset and Generate it does nothing: the board is drawn again after them.
- Two changes to one Event in the same second, by two people: the recorded doors of one Event run one
  after the other, so Bob's row is never in Alice's step. A piste changed on a bout's own page at that
  moment is not a recorded door, and can be.

## Slices, one commit each

1. The table, the function, its probes. Nothing on screen.
2. The recorder, on every door. A test lists the write routes of the schedule and the programme, and
   goes red when a route is neither recorded nor named as left out.
3. The three routes.
4. The board: buttons with their words, Redo, the messages of the four cases, the jump to the day. The
   old lists go.
5. The planner's four actions show in the same list. The questions they ask first stay.

## How we know it works

- Drop C so that A and B move; Ctrl+Z; all three are back.
- Move a bout, drag a Pool, Ctrl+Z: the Pool goes back, the bout does not. Ctrl+Z again: the bout does.
- For each kind of change in the list above: read the board, do it, undo it, read again. The two reads
  are the same. Redo, and it is as after the change.
- Each of the four cases, and each of its messages in English and French.
- Bob's changes are never in Alice's list, and Alice cannot undo one by its id.
- Reload the page, then Undo.
