# A programme that does not fit in the Event's days

Status: ruled 2026-12-26 (rulings 1855 to 1858). Slice 1 is built; slices 2 and 3 are not. The operator's words: "Stop at the last day, also
propose optimisation, i.e. reduce fight time, reduce break, start early... You name it".

## The story

The Autumn Open runs on Saturday only, 09:00 to 18:00, on 4 pistes. The bouts need a day and a half. The
organiser presses "Generate schedule". Today MyClash makes a "Day 2", says nothing, and "Generate Grid" then
puts real bouts on Sunday, when the hall is not booked. On the board no day tab shows those bouts.

## What the organiser sees

1. MyClash plans the days of the Event, and no other.
2. What the last day cannot hold is not in the programme. A part that starts in time and ends too late keeps a
   bar, cut short. A box above the bars names both and says how much is missing:

   > **This does not fit in the Event's days: 2 h 40 too much.**
   > Cut short: Sabre — Pools, 40 min missing. Left out: Sabre — Bracket, 1 h 05. Left out: Sabre — Finals, 55 min.

3. Under it, the ways to make it fit, the one that changes least first. Each line says what changes, how much
   time it gives, and whether it is enough on its own:

   | Proposal                                                                         | Gives  | Enough alone? |
   | -------------------------------------------------------------------------------- | ------ | ------------- |
   | Start at 08:00, not 09:00                                                        | 1 h 00 | no            |
   | End at 20:00, not 18:00                                                          | 2 h 00 | no            |
   | Lunch of 30 min, not 60                                                          | 0 h 30 | no            |
   | No break between two phases (15 min each today)                                  | 1 h 00 | no            |
   | No rest in the middle of a Pool (10 min today)                                   | 0 h 20 | no            |
   | Pool bouts of 5 min, not 6                                                       | 0 h 50 | no            |
   | **Together: start at 08:00, end at 19:00, lunch of 45 min, Pool bouts of 5 min** | 2 h 45 | **yes**       |

4. One click on a line writes it in the planner's sheet and plans again. The organiser can change each number
   after. Undo is the sheet itself: the old number is typed back.
5. When nothing fits, even everything together, the box says so and names what is left: more pistes, another
   day, or fewer bouts (smaller Pools, a smaller bracket). MyClash changes none of those itself.

## How it works

- `Suggest` already plans from the sheet alone. The part that lays the bars becomes one pure function: the
  sheet, the Tournaments' parts and the count of days in; the bars and what is left out, out.
- A proposal is that function run again with one number changed. So "gives 1 h 00" is what the planner would
  really do, never a separate sum that could disagree with it.
- The days come from the Event's first and last day. An Event with no last day has one day.
- "Generate Grid" refuses nothing. When a bar is on a day the Event does not have (its dates were shortened
  since), it warns and lays nothing on it.
- The numbers a proposal may use, and never goes past:

  | Number                       | Floor or ceiling proposed   |
  | ---------------------------- | --------------------------- |
  | Start of the day             | 08:00 at the earliest       |
  | End of the day               | 20:00 at the latest         |
  | Lunch                        | 30 min at least             |
  | Break between two phases     | 0 min                       |
  | Rest in the middle of a Pool | 5 min at least              |
  | A bout                       | 1 min shorter, at most 20 % |

- The line "together" takes the proposals in the order of the table until it fits, and gives back what it does
  not need from the last one.

## Not in this slice

- Two phases side by side on different pistes. It is the strongest way to gain time, and Generate cannot lay it
  yet: it walks the bars one after the other. Worth its own slice.
- Changing the format of a Tournament.

## Rulings

- **1855** Suggest and Generate stay inside the Event's days. What the last day cannot hold is left out of the
  programme, and the planner names it.
- **1856** MyClash proposes a longer day first (start earlier, end later), then a shorter lunch and shorter
  breaks, then a shorter rest in the middle of a Pool, then shorter bouts.
- **1857** The rest in the middle of a Pool may be proposed shorter, never under 5 minutes.
- **1858** The proposals stay inside 08:00 to 20:00, a lunch of 30 minutes at least, and bouts at most 20 %
  shorter.

## Slices

1. (built) Stop at the last day; the box names what is left out (server and planner).
2. The proposals, one number at a time, with "Apply".
3. The "together" line.
