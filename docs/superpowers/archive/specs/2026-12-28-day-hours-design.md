# Day hours: the organiser sets how long each day is

Status: ruled 2026-12-28 (rulings 1875 to 1878). Built 2026-12-28.

## The story

An Event runs from Friday evening to Sunday. Friday opens at 18:00 for gear check, Saturday is 08:00 to 19:00, Sunday
stops at 16:00. Today the planner has one "Day start" and one "Day end". They only guide "Suggest": the organiser can
drop a bout at 22:00, and the calendar always draws 08:00 to 20:00 at least.

## What the organiser gets

1. The planner keeps "Day start" and "Day end": the hours of the Event. New under them: a line per day, "Same as the
   Event" or its own two hours.
2. The calendar draws the hours of the day shown, and nothing else.
3. Nothing can be placed outside: no bout, bar, break or Workshop session. A bout that would END after the last hour
   is outside.
4. A drop outside is refused with a sentence and one button: "Saturday ends at 19:00. This bout would end at 19:18."
   and "End this day at 20:00". The button changes that day only, then the drop can be made again.
5. New hours that would leave something outside are refused. The planner lists what is outside, by day.
6. The Workshops board, the public timetable and the Referees timeline show the same hours. The Workshops board loses its
   own two hour boxes.

## Rules in detail

| Case                                                                      | What happens                                                                                                     |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| "Running late" pushes the last bouts past the end                         | Refused whole, as past midnight today, with the same button                                                      |
| Suggest                                                                   | Lays each day inside its own hours. The proposals "Start at" / "End at" change the hours of the Event            |
| Generate                                                                  | Places what fits. A bout past the end gets no place, waits with the unscheduled ones, and a warning counts them  |
| A break or an admin bar that Generate would push past the end             | Stays where it was, with a warning                                                                               |
| Undo would put a bout back outside, because the hours changed since       | Refused with the reason, as any taken place                                                                      |
| A bout that ran late on the day (started at 18:55, still fought at 19:10) | Untouched: the hours judge the plan, never the clock                                                             |
| Two organisers: A shortens the day while B drops a bout at the end of it  | The checks are two reads and two writes. If both land, the calendar grows to show the bout: hidden never happens |
| An Event with no sheet stored                                             | 08:00 to 19:00, the planner's own defaults                                                                       |

## How it is built

- **Where the hours are**: in the planner's sheet (`event_programme_configs.config_json`), which holds the Event's pair
  already. One new field: `dayHours: [{ dayIndex, start, end }]`. Bars store their day as an index too, so an Event moved
  to other dates keeps its hours. No migration. The archive carries them already.
- **One reader**: `packages/schedule-core/src/day-hours.ts`, pure: `hoursOfDay(sheet, dayIndex)` and
  `minutesOutside(span, hours)`. The API and the three apps read it.
- **One refusal**: `modules/schedule/day-hours-guard.ts`, code `outside_day_hours`, with the day, its hours, what is outside and the
  whole hour that would hold it. Called by `MatchPlacementService.placeMatches` (every door that places a bout), by the
  bar doors of `programme.service.ts` and Undo (`programme/day-hours-doors.ts`), by the session and
  break doors of `workshops.service.ts`.
- **Saving the sheet** (`PUT …/programme/config`): when the hours change, the server reads the bouts, bars and sessions of
  the Event and refuses with the list (`day_hours_not_empty`).
- **The axis**: `computeGridStartHour` and `computeGridEndSlot` take the day's hours in place of 08:00 and 20:00, and still
  grow for something outside.

## Slices

1. Server: the field, the reader, the refusal at every door, the sheet's own refusal, Suggest and Generate by day.
2. The schedule board and the planner: the axis, the sentence, the button, a line per day.
3. The Workshops board, the public timetable, the Referees timeline.

## Decided without asking (say so at the report)

- The end counts, not only the start.
- The hours judge every kind of bar, gear check and the referee meeting included: a 07:30 gear check needs a day that
  starts at 07:30.
- Generate does not refuse a day whole, as ADR-021 planned for midnight: one bout too many would throw away a whole
  programme, and the organiser would not see by how much it is too long.
- What was outside already (the race above) never blocks another change: it may stay or come nearer, not go further.
- A Swiss round is laid from the opening of the day at the earliest. Its bouts that would end after the day are not
  placed: they wait with the unscheduled ones.
- A day that ends at 23:59 is open to midnight: a Workshop from 23:00 to 00:30 may start on it.
- Suggest says "this does not fit" for any day that is too short, not the last one alone: a bar goes no further than its
  day now, so what a first day cannot hold has no place.
- A day that opens after the time of Lunch gets none.
- The Referees board changed nothing: it has no time axis, and lists only the times that hold something.
- A push past the end of the day is sent to the server and refused with the button. The board no longer moves the
  earlier bouts up instead.
- A platform or club staff member has no way around the hours: extending the day is one press.
