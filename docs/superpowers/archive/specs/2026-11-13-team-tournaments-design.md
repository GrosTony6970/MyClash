# Team Tournaments — design

Status: agreed with the operator on 2026-11-13, in a brainstorm. Slice 1a (foundations, no screen)
shipped on branch `feat/team-tournaments`, draft PR #109, in these commits: `f59bdaebe`
`08fea59fd` `861d90852` `6b5ad6181` `c4515bea3` `929d479db` `13bf4c3c7` `b4c9e7178` `0c1d175e7`
`bb57b0db1` `28e36690a`, and the commit that deleted its plan. Slice 1b-1 (the organiser builds
it) is built on the same branch, from `9f9ee1b89` to the commit that closed it. Slice 1b-2 (the
Match runs) is built on the same branch, from `5231a5c71` to `5c4e954d2`, which closes it. Slice 1c
is split in two (ruling 979). Slice 1c-1 (the Tournament finishes) is built on the same branch and
PR, from `79b523ac2` to the commit that closed it. Slice 1c-2, the team gets names, is split in two
(ruling 1104). Slice 1c-2a (names safely) is built, from `102ed91df` to `576d52814`. Slice 1c-2b
(names in use) is built, from `85be90a21` to the commit that wrote this line, which closes it and
moves this design to `archive/specs/` (ruling 1104). Slice 2 is split in two (ruling 1196). Slice 2a
(who is on: the database and the API) is built on the same branch, from "refactor(db): the cascade
probe's lists and delete cases in files of their own" to the commit that closes it. Slice 2b (who
is on: the pad, the screens and the E2E) is built on the same branch, from "refactor(pad): a sheet
entry and a row that holds its bout are named apart from a tap" to the commit that closes it, so
slice 2 is built. Slice 3 is split in two (ruling 1237). Slice 3a (the swap rule and the cue) is
built, 2026-12-03, on branch `feat/team-tournaments`. Slice 3b (survivor) is built, 2026-12-04, on
the same branch. Slice 4 is split in two: 4a (the team page and who scored) and 4b (the TV lines)
are built, 2026-12-04, on the same branch. Slice 5 (blind line-up) is built, 2026-12-05, on the
same branch. Slice 6 is split in two (ruling 1311): 6a (the engine, the database and the API) is
built, 2026-12-05, on the same branch; 6b (the pad, the screens and the E2E) is built, 2026-12-08,
on the same branch. Slice 7 (7a, 7b, 7c) is built on the same branch. Of item 8
("Later, each on request"), only the "team is out" status is built, 2026-12-10, on the same
branch (slice 8 of the track); the rest of item 8 is not built, and this design keeps its
reasoning under "Slices".
`docs/ARCHITECTURE.md` says what the code does now. The decisions in "What the operator decided"
are rulings. The items in "My calls" are proposals the operator has read and not overturned.
Reviewed with `myclash-plan-review`; the record is at the end.

## Context

MyClash runs individual Tournaments only. Every side of a Match, every Pool member, every bracket
slot, every penalty and every standings row is one Registration, which is one person
(`docs/HIERARCHY.md:80`). An Exchange records a colour, red or blue, and never who struck
(`packages/db/migrations/0001_init.sql:461`). No document plans teams and none rules them out.

The operator wants team Tournaments: Fighters grouped in teams, a team as one side of a Match, the
scorekeeper choosing who starts and changing the Fighter between Exchanges, and an organiser rule
that says when the swap happens. The operator did not name a specific event; the feature is wanted
as a general option, used rarely.

## Goals

1. An organiser can run a Tournament whose entrants are teams, through Pools and a single
   elimination bracket, with team standings and a final ranking.
2. For a team that has named members, the scorekeeper records which Fighter is on the piste, online
   and offline. A team with no names is scored as one unit and nobody is asked who is on.
3. The organiser can set a swap rule; the scorekeeper screen signals when a swap is due.
4. Two team fight formats: **relay** (one running score) and **series of duels**.

## Non-goals (for now)

- Team Tournaments in Swiss and double elimination. Later slice.
- Fighters or captains creating teams themselves. The organiser builds teams.
- Personal statistics, profile history and follow alerts from team Matches. For teams with named
  members the data to add them later is recorded (who was on, per Exchange). For a team with no
  names there is nothing to record, by design.
- An organisation-level list of teams reused from Event to Event. A "copy teams from a past
  Tournament" button can come later.
- A "team is out of the Tournament" status and the automatic rules that feed it (decision 7).
- Team Matches in the HEMA Ratings export. That file accepts one person against one person only.
- The detailed design of series of duels and of composition rules. Each gets its own short design
  before its slice.
- Powers for a captain. The captain is a mark for now.

## Anti-goals

- An individual Tournament must not change behaviour. The code it runs through changes in one way
  only, the side-key rename below, and the existing suites hold that.
- No second copy of standings, Pool generation or bracket advance. One owner per behaviour.
- The swap rule must never stop the scorekeeper from recording what happened on the piste.
- No stored counter becomes the truth, and the end of a Match never depends on a line-up row. Who
  is on, points taken and "team is out" are derived from Exchanges (hard rule 1).
- The clock code is not touched. Line-ups live outside the Match timeline.

## What the operator decided

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Both formats: relay and series of duels.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2   | A team has numbered slots. A name on a slot is optional.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2b  | The scorekeeper screen asks who is on the piste **only for a team with at least one named member**. In such a team an unnamed slot shows as "Fighter 2". A team with no names gets no picker; if the Tournament has a swap rule, that side gets one plain "Swap done" button.                                                                                                                                                                                                    |
| 3   | The organiser chooses who swaps: **together** (both leave), **alternating** (one side each time), or **each side on its own** (survivor).                                                                                                                                                                                                                                                                                                                                        |
| 4   | Alternating example, 3 minutes, teams of 3, rule "30 s": red swaps at 0:30, blue at 1:00, red at 1:30, blue at 2:00, red at 2:30.                                                                                                                                                                                                                                                                                                                                                |
| 5   | Survivor: when every Fighter of a team has taken the set number of points, that team has lost and the Match ends at once.                                                                                                                                                                                                                                                                                                                                                        |
| 6   | Teams are decoupled from Registration. A side of a Match is either a Registration or a Team. Confirmed a second time after the review showed the cost (see Approaches).                                                                                                                                                                                                                                                                                                          |
| 7   | A team that leaves mid-Tournament: the organiser records a forfeit on each remaining Match by hand. No "team is out" status in the first slices. The automatic rules (black card, disqualify after N) do not act on teams.                                                                                                                                                                                                                                                       |
| 8   | A team Tournament ends with a public final ranking of teams. It cannot be linked to a League, and the screen says why: League points belong to persons.                                                                                                                                                                                                                                                                                                                          |
| 9   | A team has a colour, and an optional logo, so it is easy to identify.                                                                                                                                                                                                                                                                                                                                                                                                            |
| 10  | Teams are managed from a "Teams" entry in the **Event** menu, beside Persons and Clubs, shown only when the Event has a team Tournament. A team belongs to one Tournament. No organisation-level menu. The team Tournament itself is created where every Tournament is: Event → Tournaments, same wizard.                                                                                                                                                                        |
| 12  | Seven more features, chosen from a list of twelve: **reserves**, **captain**, **composition rules**, **leg score and swap countdown on TV**, **blind line-up**, **who scored for the team**, **public team page**. Details under "Chosen extras".                                                                                                                                                                                                                                |
| 11  | **Rule 8 protects named Fighters only** (ruling 732). A Fighter in a slot with no name is unknown to MyClash, so it cannot stop them being booked as referee while they fight. The operator accepts this limit. The Teams screen marks every slot the rule cannot protect, and the referee board shows a notice on any Match of a team with unnamed Fighters. The limit is written into ADR-016 and into rule 8 of `CLAUDE.md`.                                                  |
| 13  | **The organiser picks how teams are spread over Pools** (ruling 971): by seed (snake), by random draw, or by the average rating of the named members. A team has no club and no rating of its own. Seed and random draw ship in slice 1b-1. Rating needs named members, so it ships in slice 1c with the names.                                                                                                                                                                  |
| 14  | **A black card in a team Match costs the team this Match only** (ruling 972). It has no reach into the Pool or the Tournament, it opens no disqualify review, and the forfeit rules do not change that. It is built in slice 1b-2.                                                                                                                                                                                                                                               |
| 15  | **Naming members, the captain and the reserves move to slice 1c** (ruling 973), with the member-level referee rule and the privacy paths. Naming a Fighter makes three safety rules owe them (rule 8, hiding drafts, deleting a Person). In slice 1b a team has a name, a size, a colour, a logo and a seed. Its slots are numbered and empty.                                                                                                                                   |
| 16  | **Slice 1b is built as two plans on one branch and one pull request** (ruling 974): 1b-1, the organiser builds it, then 1b-2, the Match runs.                                                                                                                                                                                                                                                                                                                                    |
| 17  | **Team logos travel as links in a Tournament archive** (ruling 975); ruling 407 stands. An archive of a whole Event carries them as image files.                                                                                                                                                                                                                                                                                                                                 |
| 18  | **A team's card count starts fresh every Match** (ruling 976). A yellow or red card on a team never counts toward a card in another Match. The scope of the penalty list does not change that: Match, Phase or Tournament. Nothing follows a team from Match to Match. It is built in slice 1b-2.                                                                                                                                                                                |
| 19  | **Slice 1c is split in two on one branch and one pull request** (ruling 979): 1c-1, the Tournament finishes (no names), then 1c-2, the team gets names.                                                                                                                                                                                                                                                                                                                          |
| 20  | **`MatchScoreboard` is deleted** (ruling 980), in its own commit. It ships in the `@myclash/ui` barrel with no caller, and web-admin has almost no bundle budget left.                                                                                                                                                                                                                                                                                                           |
| 21  | **A Tournament cannot switch to Team while it has a live League link** (ruling 981). A link is live when it is requested or approved. The refusal says: "Remove the League link first: League points belong to persons." The League link of a team Tournament is refused too (ruling 729).                                                                                                                                                                                       |
| 22  | **A team's seed sets the order only** (ruling 982). In a bracket the order is the seeded teams in seed order, then the unseeded teams by creation, numbered 1 to N, as in a team Pool. No team drops out, and a gap in the seeds means nothing.                                                                                                                                                                                                                                  |
| 23  | **A Tournament's kind locks once it has a phase** (ruling 1101), not only once it has an entrant: its Pools, a Swiss phase or a bracket. The database refuses the switch (migration 0289). The settings screen says: "Delete the Pools and the bracket first: a tournament keeps its kind once it has Pools or a bracket."                                                                                                                                                       |
| 24  | **Every Fighter gets a bracket place, ranked by seed order** (ruling 1103). With no Pools, the Fighters are ranked 1 to N, like teams: the seeded first, lowest seed first, then the unseeded. A bib number only breaks a tie, and a tie always breaks the same way. Seeds 1, 2, 5, 8 mean "the 4 best", not bracket places 1, 2, 5, 8. Nobody is left out.                                                                                                                      |
| 25  | **Slice 1c-2 is split in two on one branch and one pull request** (ruling 1104): 1c-2a, names safely (slots, captain, reserves, rule 8 by member with one owner of the notice and the bracket included, hidden drafts, delete and force delete, personal export), then 1c-2b, names in use (rating spread, personal schedule and double-booking, check-in and gear, assistant tools, docs, R2, the ledger to 0, the spec to archive).                                            |
| 26  | **A person booked at the same time in two places gets a warning, for everyone** (ruling 1105): a team member as much as a Fighter of two individual Tournaments. It never blocks, and the automatic scheduler does not change. Slice 1c-2b.                                                                                                                                                                                                                                      |
| 27  | **A reserve fights the whole team Match** (ruling 1106), like a seat-holder: they cannot referee elsewhere while it runs. Hard rule 8, no setting. Slice 1c-2a.                                                                                                                                                                                                                                                                                                                  |
| 28  | **A person who holds a team seat cannot simply be deleted** (ruling 1107). A plain delete refuses and names the team. A force delete empties the seat (the seat stays, with no name) and refuses only while a bout of that team is running. Slice 1c-2a.                                                                                                                                                                                                                         |
| 29  | **The known issues of slice 1c-1 are all fixed** (ruling 1108), each its own small fix after the bracket bugs: the database refuses a double elimination or Swiss phase on a team Tournament even in a race, the creator names why a saved draft cannot change kind, the team wording, and the internal tidy-ups.                                                                                                                                                                |
| 30  | **A team's rating is the average of its rated, named seat-holders** (ruling 1109). Reserves do not count. A team with no rated member goes last. Slice 1c-2b.                                                                                                                                                                                                                                                                                                                    |
| 31  | **In the assistant and the MCP tools, the team is the entrant** (ruling 1110): find, stats, rank and summary work per team; "find fighters" also lists the named members under their team; a team bout gives no personal stats. Slice 1c-2b.                                                                                                                                                                                                                                     |
| 32  | **A forfeit taken back after a card was saved stops that card's resend** (ruling 1111): the tablet does not send the card again and forfeit the bout in silence. The card stays on record, and the organiser decides. Slice 1c-2b.                                                                                                                                                                                                                                               |
| 33  | **A person may fight in a team and in an individual Tournament, or in two team Tournaments, of one Event** (ruling 1112). Slice 1c-2a allows it, and nothing warns of a clash yet: the double-booking warning (ruling 1105) is slice 1c-2b.                                                                                                                                                                                                                                      |
| 34  | **The scoring pad's gear panel shows every named member of both teams** with their gear result, in a compact list (ruling 1113). Slice 1c-2b.                                                                                                                                                                                                                                                                                                                                    |
| 35  | **Follow cards and alerts stay individual** (ruling 1114), on purpose: following a person does not follow their team. Slice 1c-2b.                                                                                                                                                                                                                                                                                                                                               |
| 36  | **A team cannot lose a seat that holds a name** (ruling 1115): the cut is refused with a message that says why. A team has at most 10 seats and reserves together. Slice 1c-2a.                                                                                                                                                                                                                                                                                                  |
| 37  | **The code keeps two words for a kind** (ruling 1116): a side is `registration` or `team`, a Tournament is `individual` or `team`. Organisers see neither. One comment in the code says why.                                                                                                                                                                                                                                                                                     |
| 38  | **A single elimination bracket seeded by rating on a team Tournament is left alone** (ruling 1117): the database refuses only a double elimination or Swiss phase.                                                                                                                                                                                                                                                                                                               |
| 39  | **A rating tie breaks in seed order, seeded first** (ruling 1119). A bracket is seeded by rating. Anna and Ben both have 1500. Anna has no seed and bib 2. Ben has seed 3. The tie used to break on seed or else bib, so a bib beat a seed. Now a tie uses the order of ruling 1103: seeded first, lowest seed first, then unseeded. A bib breaks a seed tie. The id breaks the rest. Built in `b667cd161`.                                                                      |
| 40  | **Any named member can be captain** (ruling 1121): a Slot holder or a Reserve. The captain is still only a mark. Slice 1c-2a.                                                                                                                                                                                                                                                                                                                                                    |
| 41  | **The web-admin page budget rises from 470 KiB to 475 KiB** (ruling 1122). It had 651 B left, and slice 1c-2a adds about 20 sentences in English and French. The task that goes over raises the budget and a comment names the ruling. No behaviour is trimmed. Slice 1c-2a.                                                                                                                                                                                                     |
| 42  | **The web-admin page budget rises to 500 KiB** (ruling 1130). It has 1,097 B left. The task that goes over raises the budget and a comment names the ruling. Slice 1c-2b.                                                                                                                                                                                                                                                                                                        |
| 43  | **The schedule board counts a whole Pool, Swiss phase or bracket as one busy block** (ruling 1131), as the person page does. Anna's Pool runs 13:30 to 15:00 on piste 1. Lyon's bout runs 14:10 to 14:25 on piste 3. The board warns that Anna is booked twice. Slice 1c-2b.                                                                                                                                                                                                     |
| 44  | **Taking back any forfeit of a bout, after the card was saved, stops the resend of the card** (ruling 1132). It holds for either team and for any reason. Slice 1c-2b.                                                                                                                                                                                                                                                                                                           |
| 45  | **The assistant panel hides a draft Tournament, as MCP does** (ruling 1133). Slice 1c-2b.                                                                                                                                                                                                                                                                                                                                                                                        |
| 46  | **A team seat shows its average rating** (ruling 1134), to one decimal. The tooltip reads "average of the named seat-holders". Slice 1c-2b.                                                                                                                                                                                                                                                                                                                                      |
| 47  | **A team roster stays as it is now until slice 2** (ruling 1135). When Chloé replaces David after two bouts, the replacement is not tracked per bout yet. Slice 1c-2b.                                                                                                                                                                                                                                                                                                           |
| 48  | **The pad panel lists Slots in order, then Reserves, and marks the Reserves** (ruling 1136). A team with no names shows a "no names yet" chip. Slice 1c-2b.                                                                                                                                                                                                                                                                                                                      |
| 49  | **A member's Team Tournament page rings the team's Pool** (ruling 1137), not the Pool of her own Registration. Slice 1c-2b.                                                                                                                                                                                                                                                                                                                                                      |
| 50  | **Older faults in the code this slice touches are fixed in the same slice** (ruling 1138): the board's person list is read again when it is stale, reads cut at 1,000 rows are paged, a failed read fails, and the panel's words exist in English and French. Slice 1c-2b.                                                                                                                                                                                                       |
| 51  | **Rule 8 and the instructor card move onto the one shared owner of "when is a person busy" now** (ruling 1139). Two API owners disagreed. Slice 1c-2b.                                                                                                                                                                                                                                                                                                                           |
| 52  | **The screen's language rules the whole answer of the assistant panel** (ruling 1140). Marie has a French screen and asks in English: the answer is French. The language guesser goes. Slice 1c-2b.                                                                                                                                                                                                                                                                              |
| 53  | **The two word maps move to `@myclash/types`** (ruling 1141): the status codes and the stat headers, so the panel stops showing raw codes and English headers. Slice 1c-2b.                                                                                                                                                                                                                                                                                                      |
| 54  | **The panel's refusals are in French as well as English, and its times use the Event's wall clock** (ruling 1142). Refusals get a top-level `code` and EN/FR words. Times no longer use `en-US` in the server's zone. Slice 1c-2b.                                                                                                                                                                                                                                               |
| 55  | **A partial read shows what it has and says what is missing** (ruling 1143). Anna's "Next up" reads Events A and B, and B's read fails. It shows A and says B is missing. The answer is `{ items, partial }` with one EN and FR sentence. Slice 1c-2b.                                                                                                                                                                                                                           |
| 56  | **The board warns when one entry's own blocks overlap, one line per entry, like the person page** (ruling 1144). Anna's Pool, stretched to its bar, runs over her own quarter-final; Lyon's Pool runs over Lyon's own bracket bout. Each is one line under the entry's name, so a team of four is one line. Slice 1c-2b.                                                                                                                                                         |
| 57  | **A correction keeps the Fighter** (ruling 1178). Anna's clean hit is corrected into an afterblow: a correction changes the value, never who struck. Fixing "who" is void and tap again. Answers the open question below.                                                                                                                                                                                                                                                        |
| 58  | **A hit on a seat with no name records the seat number only** (ruling 1179). Lyon's seat 3 is empty and a walk-in fights as seat 3: the hit holds the number, no row.                                                                                                                                                                                                                                                                                                            |
| 59  | **Every hit records the person's row and the seat number on the piste** (ruling 1180). Chloé, a Reserve, replaces Ben, seat 2, mid-Match: her hits hold Chloé's row and the number 2.                                                                                                                                                                                                                                                                                            |
| 60  | **A force delete keeps the hits and drops the name** (ruling 1181). Anna fought two bouts and is force-deleted: her hits read "seat 1 (removed)", her personal link is erased, and the score never changes.                                                                                                                                                                                                                                                                      |
| 61  | **Member pages list bouts by who really fought** (ruling 1182, with 1189 and 1194 it replaces 1135). Chloé fought two Lyon bouts, then David replaced her: the two bouts stay Chloé's. The slot stamps and the line-ups say who fought.                                                                                                                                                                                                                                          |
| 62  | **A stamp never blocks the bout** (ruling 1183). An offline tablet stamps Ben's retired row: a row of the right team, live or retired, is accepted as is. A row of another team: the hit is accepted with "who" cleared, and the fault is logged.                                                                                                                                                                                                                                |
| 63  | **A protest records who was on, like a card** (ruling 1184). Lyon protests while Anna is on: the protest holds Anna's row and number.                                                                                                                                                                                                                                                                                                                                            |
| 64  | **The gear panel keeps every named member and marks the two on the piste** (ruling 1185). The list of rulings 1113 and 1136 does not change. Slice 2b.                                                                                                                                                                                                                                                                                                                           |
| 65  | **"Who starts?" is asked each round** (ruling 1186), pre-filled with who was on at the end of the last round. Example: round 2 of a best-of-3 relay. Slice 2b.                                                                                                                                                                                                                                                                                                                   |
| 66  | **A new pick with no hit since the last change rewrites that change** (ruling 1187). Ben is picked by mistake and fixed to Chloé before any hit: one change, not two. Slice 2b.                                                                                                                                                                                                                                                                                                  |
| 67  | **A team bout already running with no line-up gets no popup** (ruling 1188). "Change fighter" sets who is on at the next halt, and the hits until then record no Fighter. Slice 2b.                                                                                                                                                                                                                                                                                              |
| 68  | **Finished bouts by who really fought; a bout not yet played, or running, by today's roster** (ruling 1189). Chloé holds seat 2 and Lyon's next bout is tomorrow: it is on her page.                                                                                                                                                                                                                                                                                             |
| 69  | **Any sheet entry (hit, card or protest) since the last change makes the next change a new one** (ruling 1190). Ben is picked, a card is given, then Chloé is picked before any hit: two changes. Slice 2b.                                                                                                                                                                                                                                                                      |
| 70  | **A Reserve picked at "Who starts?" takes the pre-chosen number** (ruling 1191). Chloé has no seat number: she starts as number 1. Slice 2b.                                                                                                                                                                                                                                                                                                                                     |
| 71  | **A line-up change the server refuses goes to the Review inbox with a reason** (ruling 1192): the bout is locked or reset, or the Event is frozen. It never blocks the bout's hits, and hits never block it.                                                                                                                                                                                                                                                                     |
| 72  | **The colour swap is one statement in the database** (ruling 1193). "Swap colours" on a bout with hits could fail half-way. Migration 0294, `swap_exchange_sides`, swaps the Fighters, every hit's colour and the score deltas at once. Slice 2 reuses it and adds the stamps.                                                                                                                                                                                                   |
| 73  | **A finished team bout with no line-up and no stamp uses the roster at the time** (ruling 1194) on member pages: it ended before any change, by a forfeit, or with a typed result.                                                                                                                                                                                                                                                                                               |
| 74  | **A plain delete of a member who left has its own words** (ruling 1195): "This Person fought for a team in past bouts. A force delete keeps those bouts and removes her name." (EN and FR). The old refusal said she is on a team.                                                                                                                                                                                                                                               |
| 75  | **Slice 2 is split in two** (ruling 1196): 2a is the database and the API, every new request field optional, and deploys first; 2b is the pad, the screens and the E2E.                                                                                                                                                                                                                                                                                                          |
| 76  | **A roster save retires a removed member's row once the team has finished a bout; a force delete deletes the Person's retired rows no hit names** (ruling 1197). The refusal of ruling 1195 has the code `person_fought_for_team`, and its French is final: "Cette personne a combattu pour une équipe lors d’assauts passés. Une suppression forcée conserve ces assauts et retire son nom."                                                                                    |
| 77  | **The fallback of ruling 1194 is judged per team** (ruling 1198). Lyon's line-up is recorded and Paris's is not: Lyon's members by who fought, Paris's by Paris's roster at the time.                                                                                                                                                                                                                                                                                            |
| 78  | **A bracket re-fill voids the bout's line-ups, like a reset** (ruling 1199). It moves Lyon out of a bout that already holds Lyon's "Who starts?" row: that row is voided.                                                                                                                                                                                                                                                                                                        |
| 79  | **A best-of-3 team bout started on an older pad is asked "Who starts?" at round 2, empty, not pre-filled** (ruling 1202). "No popup" (ruling 1188) covers the middle of a running round. Slice 2b.                                                                                                                                                                                                                                                                               |
| 80  | **The pad voids its own kept line-ups as soon as its Reset succeeds** (ruling 1203), even when its next read of the line-ups fails. Slice 2b.                                                                                                                                                                                                                                                                                                                                    |
| 81  | **A Reserve picked when nobody is on takes number 1** (ruling 1204), as "Who starts?" at round N does. A bout started on an older pad, and the first "Change fighter" picks Chloé: nobody leaves. Slice 2b.                                                                                                                                                                                                                                                                      |
| 82  | **Slice 2b stays on the branch until 2a's pull request merges** (ruling 1278). 2a waits in draft PR #115 and 2b is built on the same branch; once #115 merges, main is merged in and 2b goes to a new draft PR.                                                                                                                                                                                                                                                                  |
| 83  | **"Has the clock run since the change?" reads this tablet's own Start and Resume taps** (ruling 1279). A Resume pressed on a second tablet of the same piste is not seen: there is usually one tablet per piste. Slice 2b.                                                                                                                                                                                                                                                       |
| 84  | **Each task runs a short set of gates; the full chain runs after T4, after T8 and before the push** (ruling 1280). The full chain after every task cost about 15 minutes a task.                                                                                                                                                                                                                                                                                                 |
| 85  | **French keeps "Remplaçant" for every Reserve, with no feminine form** (ruling 1281). Chloé is a "Remplaçant" too. Slice 2b.                                                                                                                                                                                                                                                                                                                                                     |
| 86  | **A Reserve keeps the first number she took for the rest of the Match** (ruling 1282). Chloé replaced Anna as number 1; Anna came back; later Chloé replaces Ben (number 2), and she goes on as number 1 again. Rows voided by a reset or a re-fill do not count. Slice 2b.                                                                                                                                                                                                      |
| 87  | **At a halt, a due swap lights its button; Resume asks "Swap first? / Not now"** (ruling 1227). Hits are entered while the clock is halted, so every hit of the halt goes in under the Fighter who fought it, before the swap. Slice 3a.                                                                                                                                                                                                                                         |
| 88  | **"Every 3 exchanges" counts every entry recorded as an Exchange, "no exchange" included** (ruling 1228). Cards and protests are not Exchanges. Slice 3a.                                                                                                                                                                                                                                                                                                                        |
| 89  | **A time rule counts again in each step of extra time, from its start, red first; in sudden death it says nothing** (ruling 1229). An exchange or point rule keeps counting through both. Slice 3a.                                                                                                                                                                                                                                                                              |
| 90  | **Two time thresholds passed with no halt make one swap** (ruling 1230). The rule is "every 30 seconds" and nobody halts between 0:20 and 1:10: at the halt the tablet asks for one swap, not two. Slice 3a.                                                                                                                                                                                                                                                                     |
| 91  | **Survivor does not use the point cap, and hides it; venues and a score counting down are refused with survivor** (ruling 1231). Slice 3b.                                                                                                                                                                                                                                                                                                                                       |
| 92  | **Both teams out on one hit: the higher score wins; a level score follows the phase's rule** (ruling 1232). Slice 3b.                                                                                                                                                                                                                                                                                                                                                            |
| 93  | **With best-of-N rounds, the swap counts and the turns start again each round, red first** (ruling 1233). Slice 3a.                                                                                                                                                                                                                                                                                                                                                              |
| 94  | **Survivor: points past a Fighter's number are lost for a named team and counted for a team with no names; a point with no Fighter counts toward size × N** (ruling 1234). Call 19 stays. Slice 3b.                                                                                                                                                                                                                                                                              |
| 95  | **"Swap done" and "Not now" are known only to the tablet that tapped them, offline included** (ruling 1235). No migration: a second tablet shows the cue once, and one tap clears it. Slice 3a.                                                                                                                                                                                                                                                                                  |
| 96  | **Survivor, the clock runs out: the board decides** (ruling 1236). Slice 3b.                                                                                                                                                                                                                                                                                                                                                                                                     |
| 97  | **The point cap goes up from 50 to 100** (ruling 1237), and slice 3 is split in two: 3a, the rule and the cue; 3b, survivor. Slice 3a.                                                                                                                                                                                                                                                                                                                                           |
| 98  | **Cards do not count in "every 3 exchanges"** (ruling 1258, after 1228): only Exchanges, "no exchange" included. Slice 3a.                                                                                                                                                                                                                                                                                                                                                       |
| 99  | **"Not now" ends that swap** (ruling 1283). Lyon swaps every 3 exchanges. After the 3rd the official taps "Not now"; the next question comes at the 6th. Slice 3a.                                                                                                                                                                                                                                                                                                               |
| 100 | **A card's point counts toward a points swap: the board decides** (ruling 1284). Lyon swaps every 5 points and has 4. A card on Paris gives Lyon its 5th point: the swap is due. Slice 3a.                                                                                                                                                                                                                                                                                       |
| 101 | **The cap of 100 holds for every Tournament, individual and team, on every screen that sets it** (ruling 1285, the reading of 1237). Slice 3a.                                                                                                                                                                                                                                                                                                                                   |
| 102 | **"Count-down" in ruling 1231 is a score that counts down from the cap** (ruling 1286). A clock that counts down is allowed with survivor. Slice 3b.                                                                                                                                                                                                                                                                                                                             |
| 103 | **The swap cue vibrates where the device can, and plays a short tone of its own** (ruling 1287), not the time-up tone: an iPad cannot vibrate. Slice 3a.                                                                                                                                                                                                                                                                                                                         |
| 104 | **A points swap rule on a bout scored in venues is refused at setup** (ruling 1288), as survivor with venues is. On a team Tournament only (slice 3 plan, call 8). Slice 3a.                                                                                                                                                                                                                                                                                                     |
| 105 | **Under survivor the server refuses an End while time is left and no team is out** (ruling 1289), with `time_not_finished`. A tablet still on 3a's bundle holds that End in Review. Slice 3b.                                                                                                                                                                                                                                                                                    |
| 106 | **A survivor bout with no time limit ends only when a team is out**, or by a forfeit, a card, or the organiser's typed result (ruling 1290). Lyon leads 9-3 and nobody is out: "End match" is refused. Slice 3b.                                                                                                                                                                                                                                                                 |
| 107 | **A hit the server took counts until the server's list brings it back** (ruling 1292): the tablet keeps it, so the count does not dip for one round trip. Lyon's 3rd Exchange is sent; "Change fighter" at once answers the swap. Narrowed by ruling 1294. Slice 3a.                                                                                                                                                                                                             |
| 108 | **A clock reading below 0 is sent as 0:00** (ruling 1293), on every bout, individual ones included. A Pause inside the Start's round trip reads a few ms below 0; the server refuses that time, and the hit was held. No upper bound: overtime is kept. Slice 3a.                                                                                                                                                                                                                |
| 109 | **Exact counts, the board as today** (ruling 1294, narrows 1292). The board and its total may read one hit low for a moment, never high; a board with no dip is a later slice. The controller's call within it, told to the operator: a kept hit feeds only the swap cue's counter of Exchanges. Slice 3a.                                                                                                                                                                       |
| 110 | **Slice 3b gets its own fresh review rounds before it is built** (ruling 1291). The slice 3 plan's fourth cold pass found one major fault, in 3b only: the survivor cue lit, but Resume opened no window (two owners of "is a swap due"). It was folded, 3a was built first, and 3b's plan had cold passes of its own. Slice 3b.                                                                                                                                                 |
| 111 | **The survivor cue is exact, as 3a's is** (ruling 1295). Survivor, 5 points each: online, Paris's hit gives Anna her 5th point, and for one round trip the tablet reads 4. The kept copy of a sent hit also holds who took the point and how many; only the survivor swap cue reads it. The gold, "End match", the board and `team_out` stay as they were (ruling 1294). Slice 3b.                                                                                               |
| 112 | **The controller merges 3b's pull request once CI is green** (ruling 1296), with a merge commit, as it merged 3a's on the operator's leave. Slice 3b.                                                                                                                                                                                                                                                                                                                            |
| 113 | **A void after `team_out` that leaves no team out, once nobody can end the bout again: the board decides** (ruling 1297). Lyon is out and Paris wins on `team_out`; the Event finishes; the organiser voids the hit that put Lyon's last Fighter out. The bout goes to the board's leader as a time-limit result, as when the clock runs out (ruling 1236); a level board follows the phase's level rule. Slice 3b.                                                              |
| 114 | **Under survivor the tablet always shows the sudden-death words when it refuses an End on a level board while a team is out** (ruling 1298). A survivor bracket with no time limit: both teams are out on one afterblow, the board is level, and "End match" is refused; the level-board words spoke of time and extra time. The tablet says "Scores are level. Play on until one fighter leads." Slice 3b.                                                                      |
| 115 | **The team Tournaments track takes rulings 1301 to 1399 next** (ruling 1301), with no ruling 1300, as there is no 1200: its blocks 1101-1199 and 1201-1299 ran out. Every other track numbers below 1100, or above 1399. The register row is in `docs/notes/quick-wins-2026-10-08.md`. The track.                                                                                                                                                                                |
| 116 | **A member who fights only in the team Tournament is found on both public lists** (ruling 1246). Chloé fights only in the Team Open, and the public cannot find her. The Team Open's Participants tab lists the teams with their members, and the Event's Participants page lists her with a "Team Open · Lyon" pill, counted as registered. Slice 4a.                                                                                                                           |
| 117 | **Points scored, points taken and the top scorer are public** (ruling 1247). A 15-year-old takes points in a team bout. The public team page and the bout page show the points she scored and took, by name, and the top scorer. Slice 4a.                                                                                                                                                                                                                                       |
| 118 | **The team page is not listed by search engines** (ruling 1248). Anna's club shares the link to Lyon's page; a search for her name does not lead to it. The page tells search engines not to list it. Slice 4a.                                                                                                                                                                                                                                                                  |
| 119 | **Card points are not in "who scored" nor in the leg score** (ruling 1249). A card gives Lyon 1 point. The table shows one line "from cards: 1", so the column still adds up to the board; no member is credited with it. Slice 4.                                                                                                                                                                                                                                               |
| 120 | **At the end of a Match, the public bout page shows the two tables, the TV one line per team, the pad nothing new** (ruling 1250). Lyon beats Paris 15-12: the page under the result shows each team's table, the TV shows the top scorer of each team in one line, and the tablet stays as it is. Slice 4.                                                                                                                                                                      |
| 121 | **The TV after 0:30 with no halt reads "Swap now" until the clock next resumes** (ruling 1251). The rule is "every 30 seconds" and nobody halts at 0:30. The TV reads "Swap now" from 0:30; the referee halts at 0:41, the official swaps, the clock runs again; only then the TV counts down to 1:00. The tablet's "Not now" is known to that tablet only (ruling 1235), so the TV does the same for every team. Slice 4b.                                                      |
| 122 | **"Who scored" on a best-of Match counts the whole Match, by round** (ruling 1299). Lyon beats Paris 2 rounds to 1, 5-3, 2-5, 5-4, and no board shows a Match total. One table per team, each Fighter's points over all rounds with a column per round (R1, R2, R3, then the total), and "Rounds won 2-1" above it. Each round's column, with that round's "from cards", adds up to that round's board. A bout of one round shows one column and no "Rounds won" line. Slice 4a. |
| 123 | **A team bout ended by forfeit after hits shows its tables, and says the board is the forfeit's** (ruling 1302). Paris withdraws at 6-4 and the board reads the forfeit's score. The bout page still shows each team's table, and one muted line: "Ended by forfeit: the board is the forfeit score, not the hits". A black card's forfeit is the same. A forfeit before the first hit keeps no table. Slice 4a.                                                                 |
| 124 | **The controller merges 4a's pull request once CI is green** (ruling 1303), with a merge commit, as it merged 3b's (ruling 1296). Slice 4a.                                                                                                                                                                                                                                                                                                                                      |
| 125 | **On a team bout the TV cuts long names on one line and shortens the Match history, so the board fits 1080p** (ruling 1304). Lyon's Fighter has a long name: it wraps to two lines and pushes "next" off a 1080p screen, and the board is already taller than the screen on every team bout. Her name stays on one line, cut with "…", "next" under it; the leg cuts each name and keeps its score whole; the Match history is shorter on a team bout. Slice 4b.                 |
| 126 | **The two Orders show at once on the tablet, the TV and the public bout page, as soon as both are entered** (ruling 1252). Lyon's captain enters Chloé, Anna, Dan; Paris's captain enters Zoé, Xavier, Yann. The tablet shows both side by side, and the hall TV and the public bout page show them as soon as the server has the pair: the server's commit is the reveal. Nothing of Lyon's Order leaves the tablet before Paris's is entered. Slice 5.                         |
| 127 | **"Enter again" clears both Orders and asks them blind again, before the Start only** (ruling 1253). The official taps the wrong line for Lyon and sees it at the reveal. "Enter again" clears both Orders and asks red's first, hidden; the new pair replaces the old one. After the Start the button is gone, and the server refuses a replacement. Slice 5.                                                                                                                   |
| 128 | **A reload between the two Orders keeps the first one on the tablet, hidden** (ruling 1254). The tablet is reloaded after Lyon's Order is entered. The screen says only "The first order is entered"; Lyon's Order stays on the tablet and is nowhere on the screen. Slice 5.                                                                                                                                                                                                    |
| 129 | **Two offline tablets: the first pair the server receives counts, the second waits in Review** (ruling 1255). Two officials enter a pair each on two tablets with no network. The first pair the server receives counts; the second waits in Review. Slice 5.                                                                                                                                                                                                                    |
| 130 | **One Order for the whole Match; each round starts again at place 1** (ruling 1256). A best-of-3: round 2 starts again with Chloé and Zoé, the two Fighters at place 1, and nobody is asked "Who starts?". Slice 5.                                                                                                                                                                                                                                                              |
| 131 | **"Start without orders" asks the ordinary "Who starts?", and the organiser sees a mark** (ruling 1257). Paris's captain is late. The official taps "Start without orders", picks Anna and Xavier, and the bout starts. The organiser's bout page reads "Started without declared orders". Slice 5.                                                                                                                                                                              |
| 132 | **A reset keeps the Orders** (ruling 1306). After the reveal the bout started on the wrong piste, and the official resets it. The Orders stay: at the new Start, Chloé and Zoé go on again, and "Enter again" is offered until that Start. Slice 5.                                                                                                                                                                                                                              |
| 133 | **Duels won decide the Match** (ruling 1238). Lyon meets Paris in a series of 3 duels. Anna wins duel 1, 5–4; Ben loses duel 2, 0–5; Chloé wins duel 3, 5–2. Lyon has 10 points to Paris's 11, and wins the Match, 2 duels to 1. Slice 6a.                                                                                                                                                                                                                                       |
| 134 | **The organiser sets the number of duels per phase, 1 to 10, by default the team size; duel N is seat N against seat N** (ruling 1239). Marc sets 3 duels for the Pools of Team Longsword, whose teams have 3 seats. Duel 1 is Anna (seat 1) against Xavier (seat 1), duel 2 is Ben against Yann, duel 3 is Chloé against Zoé. Slice 6.                                                                                                                                          |
| 135 | **Pools fight all duels; a bracket stops when the Match is decided; the organiser chooses per phase** (ruling 1240). Lyon leads Paris 2–0 of 3 duels. In a Pool, duel 3 is still fought. In the semi-final, the bout ends and Lyon goes through. "Fight all duels" is on for the Pools and off for the bracket at first. Slice 6.                                                                                                                                                |
| 136 | **A level series is drawn in a Pool; in a bracket, one extra duel, one Fighter per team, under the phase's level rules** (ruling 1241). A Pool bout of 4 duels ends 2–2: it is a draw. In the bracket Lyon and Paris end 2–2 of 4 duels: the tablet offers "Start the extra duel", which goes to extra time, then to sudden death, as a single bracket bout does. Slice 6.                                                                                                       |
| 137 | **Seat order by default; the official confirms or changes each Fighter at the start of each duel** (ruling 1242). At the Start the tablet asks "Who fights? Duel 1 of 3", with Anna and Xavier already chosen, and the official taps Confirm. With a declared Order, duel N's first choice is the Fighter at place N. Slice 6b.                                                                                                                                                  |
| 138 | **A missing or hurt Fighter loses the duel and the Match goes on; a Reserve may take a duel not yet started; nobody fights twice** (ruling 1243). Ben is hurt in duel 2: the official taps "Duel lost" for Lyon, and the bout goes on with duel 3. Chloé is unwell before duel 3: David, a Reserve, takes it as number 3. Anna fought duel 1 and cannot fight duel 2. Slice 6.                                                                                                   |
| 139 | **Cards count per Fighter inside the series** (ruling 1244; it narrows ruling 976 for duels). Anna takes a yellow card in duel 1. Ben takes a yellow card for the same offence in duel 2: Ben's card is a first offence. A black card still costs Lyon the whole Match (ruling 972). Slice 6.                                                                                                                                                                                    |
| 140 | **Duels are not sent to HEMA Ratings for now, and the screen says so** (ruling 1245). Marc turns duels on, and a line reads "Duels are not sent to HEMA Ratings". The export already skips team Tournaments. To be looked at again after the first live test. Slice 6b.                                                                                                                                                                                                          |
| 141 | **Any member may fight the extra duel, also one who fought, or a Reserve** (ruling 1308). Lyon and Paris end 2–2 of 4 duels, and every Fighter of both teams has fought. Lyon chooses Anna again for the extra duel. "Nobody fights twice" (ruling 1243) covers the series' own duels only. Slice 6b.                                                                                                                                                                            |
| 142 | **"Wrong Fighter" at a halt in a running duel, to a member who has not fought** (ruling 1309). The official confirmed Ben for duel 2, but Chloé is on the piste; he sees it after the first hit. At a halt he taps "Wrong Fighter" and picks Chloé. Duel 2 is Chloé's, Ben can fight duel 3, and the first hit still names Ben (ruling 1178). Accepted risk: the tablet cannot tell it from a Reserve brought in mid-duel. Slice 6b.                                             |
| 143 | **A lost duel keeps its hits; a duel never fought is 0–0 with its winner; with both Fighters missing, the duel is drawn 0–0** (ruling 1310). Ben is hurt at 3–3 in duel 2: duel 2 stays 3–3, and Paris wins it. Nantes has nobody for seat 3: the tablet offers "Duel lost: no Fighter", and Lyon wins duel 3, 0–0. A duel has no forfeit score. Slice 6. The extra duel differs: see 6a's "Calls made in review" (`duel_lost_both_extra`).                                      |
| 144 | **Team rules come in parts: sizes, Reserves, Clubs and ratings first; women next; age is not built** (ruling 1218). Marc wants teams of 3, at most one Reserve, one Club, a total rating of at most 4500 and one woman. MyClash holds the sizes, Clubs and ratings already; the gender is almost always empty. Slice 7a builds the first four, slice 7b the women rule.                                                                                                          |
| 145 | **Refuse only at the roster save, and only when no filling of the empty seats can fix it; elsewhere warn with the names; the pad never refuses** (ruling 1219). Nantes names two Fighters and leaves seat 3 empty: the save is taken, "Not complete". The Pools are drawn while Lyon breaks a rule: a banner names Lyon, and Generate still works. A Reserve who comes on is never refused. Slice 7a.                                                                            |
| 146 | **"Accept as it is", per team and rule: recorded, shown as a chip, cancelled when the roster changes** (ruling 1220). Zoé's rating is wrong, and Paris is 40 over the cap. Marc accepts Paris: the chip says "Accepted by the organiser". He later swaps Yann for Victor: the acceptance was for the old roster, so the save is refused again. Slice 7a.                                                                                                                         |
| 147 | **The organiser types what an unrated Fighter counts as, in the rule** (ruling 1221), also for a rating older than two years. Paul has no rating, and the rule says "an unrated Fighter counts as 1200": Paul adds 1200 to Lyon's total. Slice 7a.                                                                                                                                                                                                                               |
| 148 | **The cap is judged ahead, on the strongest line-up the team could field; "at least N" rules read Slot holders only** (ruling 1222). David, Lyon's Reserve, may come on mid-Match on an offline tablet, so his rating counts in the cap before he fights. The rating range of each member reads Slot holders only too (slice 7 plan, call 32). Refined by rulings 1315 and 1316. Slice 7a.                                                                                       |
| 149 | **The rating of the day the Fighter is named; "Refresh ratings" reads them again, off once there are Pools or a bracket** (ruling 1223). Anna is 1490 on Monday when Marc names her. HEMA Ratings moves her to 1520 on Friday: Lyon's total does not move until Marc presses "Refresh ratings". Once the Pools or the bracket hold teams, the ratings stay as they were. Slice 7a.                                                                                               |
| 150 | **The women rule reads the gender of the Person of the Event; the Person form gets the field; the Fighter corrects it on her profile; unknown never counts and reads "cannot check"; privacy first** (ruling 1224). Zoé's entry holds no gender: Paris shows "Missing data", not "Breaks a rule". Slice 7b.                                                                                                                                                                      |
| 151 | **A weapon per seat is a label, built after the series of duels** (ruling 1225). Marc wants seat 1 longsword and seat 2 rapier. Real scoring per weapon waited for slice 6. Ruling 1317 refines it. Slice 7c.                                                                                                                                                                                                                                                                    |
| 152 | **The Club rules read Slot holders only, always** (ruling 1315). Under "3 of one Club on the seats", Lyon names Anna, Ben and Chloé of one Club on its 3 seats, and David of another Club as its Reserve. David may come on mid-Match, and the tablet never refuses him: Lyon stays legal. The Club rules never read Reserves, whatever N is. Slice 7a.                                                                                                                          |
| 153 | **The cap counts the best `max(team size, most duels of any phase)` named members; the settings say how many** (ruling 1316, refines 1222). Lyon has 3 seats and a Reserve, and the bracket fights 4 duels: David fights duel 4. The cap adds Lyon's 4 best ratings, not 3, and the settings say "The cap adds each team's 4 best ratings". Slice 7a.                                                                                                                            |
| 154 | **7c is the weapon label only; real scoring per weapon goes to "Later, on request"** (ruling 1317, refines 1225). Slice 6 shipped with no weapon per duel. Seat 2 reads "rapier" on the Teams screen, "Who starts?", "Who fights?" and the TV, but duel 2 is scored by the Tournament's one ruleset, and the rating rules read the Tournament's one weapon. Slice 7c.                                                                                                            |
| 155 | **Gender is hidden on the public profile by default; the Fighter may show it** (ruling 1318). Zoé sets "woman" on her profile so that Paris meets the women rule. Her public profile shows it only if she turns it on, as for the birth date. The privacy text of slice 7b says so. Slice 7b.                                                                                                                                                                                    |
| 156 | **The women rule reads the entry's gender, else the profile's, only through a claimed link; nothing is copied** (ruling 1319). Zoé corrects her gender on her profile; her entry holds none, and she claimed it: the rule reads her profile. An entry linked to a profile by name and Club alone never lends that profile's gender. Slice 7b.                                                                                                                                    |
| 157 | **Keep "Other"** (ruling 1322). Sam is non-binary and fights for Paris. Marc marks Sam "Other": Sam is known and counts as no woman, so Paris with two men and Sam, under "at least 1 woman", breaks the rule. A gender has three values and "not said". Slice 7b.                                                                                                                                                                                                               |
| 158 | **The CSV import refuses a gender it cannot read** (ruling 1323). Marc imports 40 people; three rows say "Mixte" in the gender column. Those three rows are refused until he fixes the file, as a birth date the import cannot read. An empty cell is "not said". Slice 7b.                                                                                                                                                                                                      |
| 159 | **No profile line in the Person dialog** (ruling 1324). Zoé's entry says "Not said"; her claimed profile says "Woman", so Paris meets the rule. Marc opens her Person dialog and sees "Not said": the dialog shows the entry's own value, never the profile's. Slice 7b.                                                                                                                                                                                                         |
| 160 | **The French words: « Femme », « Homme », « Autre », « Non précisé »** (ruling 1325). The stored values stay `woman`, `man`, `other` and null; a screen words them. Slice 7b.                                                                                                                                                                                                                                                                                                    |
| 161 | **A profile MyClash mints from an entry carries no gender** (ruling 1326). Marc types "Woman" on Zoé's entry, and MyClash makes her a profile from it. The profile holds no gender: one organiser's value never counts at another organiser's Event. Only the Fighter or a super admin sets a profile's gender. Slice 7b.                                                                                                                                                        |
| 162 | **Migration 0305 clears every profile gender stored before 7b** (ruling 1327). No Fighter could type one before 7b, so each was typed by an organiser, a super admin or a merge; kept, it would lend after her sign-in. Zoé sets hers again on her profile. Slice 7b.                                                                                                                                                                                                            |
| 163 | **The privacy text of 7b, approved as written** (ruling 1328). The operator approved the draft spec; it was published word for word and the privacy version bumped, so every account accepts again (ruling 1265). Slice 7b.                                                                                                                                                                                                                                                      |

```text
Decision 4, drawn:
       0:00   0:30   1:00   1:30   2:00   2:30   3:00
Red    Anna  |Ben           |Chloé        |Anna  |
Blue   Xavier       |Yann          |Zoé          |
```

## My calls (not yet confirmed by the operator)

Each is a proposal with its reason. Correct any of them.

1. **A Tournament is individual or team, chosen at creation.** It locks once the first entrant
   or the first phase exists (the phase since ruling 1101, decision 23). Mixing the two would need
   every screen to handle both in one list.
2. **Order of work: relay first, duels last.** The request describes relay in detail; duels reuse it.
3. **After the last slot, the order returns to the first slot** (Anna at 2:30 in decision 4).
4. **Alternating starts with red.** Matches decision 4. Cheap to turn into a setting later.
5. **The rule proposes, the scorekeeper confirms.** When a swap is due the screen signals it and
   proposes the next slot in order. The scorekeeper confirms, picks another slot, or dismisses.
6. **A swap happens only while the clock is halted.** A time rule that fires during an action waits
   for the next halt. The manual "Change fighter" button always works at a halt, rule or no rule.
7. **Which counts go with which mode.** Together: exchanges, points or seconds. Alternating:
   exchanges or seconds. Each side on its own: points taken only. The other pairings give the same
   result as "together", so they are not offered.
8. **"Together" on points uses the running score.** Rule "5": the first leg ends when either team
   reaches 5, the second at 10, the third at 15.
9. **A named slot holds a Person of the Event.** No free-text names (public repo, personal data
   rules). A person sits in at most one team per Tournament, with the same reach as
   `UNIQUE(tournament_id, person_id)` on Registrations today. A team member holds no Registration
   in that Tournament.
10. **Team size is set per team**, pre-filled from a default on the Tournament. A team's size and
    slots cannot change from the Teams screen while one of its Matches is running. The one change
    allowed during a Match is a reserve coming on at a halt, from the scorekeeper screen.
11. **Rule 8 (referees): every named member of both teams is fighting for the whole team Match.**
    The reach is the same as for an individual Fighter today: the checker knows a person by their
    Global Person (`apps/api/src/modules/referees/event-commitments.ts:83`), so a member whose
    Person is not linked to one is as invisible as an unnamed slot. Both cases get the mark and the
    notice of decision 11.
12. **A card in a team Match goes to the team**, and records which slot was on the piste. Its effect
    stops at that Match (decision 7), so the Tournament-level penalty review gets no team form.
    Ruling 972 settles the black card (decision 14): the team loses this Match only. The slot part
    waits for slot stamps in slice 2. Every slot is unnamed until slice 1c, and no column holds a
    slot yet.
13. **A team forfeits as a whole**, one Match at a time (decision 7). The "replacement" link on a
    forfeit stays individual-only.
14. **The organiser cannot add a Registration to a team Tournament, nor a Team to an individual
    one.** No self sign-up exists today; the organiser's two routes are the only writers
    (`apps/api/src/modules/registrations/registrations.service.ts:167`, `:255`).
15. **If the scorekeeper dismisses a survivor swap, the Fighter stays on** and keeps taking points.
    The team is out only when every slot has taken its number. Follows from anti-goal 3.
16. **A named member is "fighting" in more places, from slice 1c-2b** (rulings 1104 and 1105):
    their personal schedule shows the team's Matches, and the schedule board's double-booking check
    sees them (a member who also fights an individual Match at the same time). Slice 1c-2a builds
    neither. Bout alerts stay a non-goal.
17. **A member can be replaced during the Tournament** (injury, substitute). Past Exchanges keep
    pointing at the member who really fought. So an Exchange stamps the slot _row_, not the slot
    number; replacing a member retires the old row and opens a new one at the same number.
18. **A line-up row is "side X, turn N, slot S"** (since: team, row and number,
    decision 59). Changing the Fighter writes turn N+1. Fixing a wrong tap rewrites the slot of the same turn. Two tablets sending the same turn give one row,
    and the tap made later wins, not the one that arrives later. "Later" is the time as the server
    places it, corrected for a tablet whose clock is off, the same way a late clock press is placed
    today (`apps/api/src/modules/matches/late-press.ts:99`).
    Nothing is undone, as for a clock press today (`apps/web-staff/src/offline/db.ts:38`).
19. **Survivor details, to confirm again in slice 3's plan.** Points taken are what the other
    side's score gained from Exchanges; a double or an afterblow counts for each side what the
    other gained. Card points do not count: a card is not a hit. A team with names is out when
    every slot has taken N. **A team with no names is out when it has taken size × N points in
    total**; "Swap done" only clears the cue. Survivor cannot be combined with best-of-N rounds;
    the server refuses the pair. Teams of different sizes may meet; the larger team has more lives,
    and that is the organiser's choice.
20. **Team colour: one of the 15 colour names the Tournament colour already uses**
    (`TOURNAMENT_COLORS`, `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/_lib/tournament-colors.ts:14`;
    rendered through `packages/ui/src/utils/color-token.ts`). Optional, like the Tournament's. No
    colour means no chip. It shows beside the team name in lists, standings, the bracket, the
    schedule, TV and public pages.
21. **On the scorekeeper screen the two sides stay red and blue.** Those colours mean "which side
    scored", and two teams may pick the same colour. The team colour is a chip next to the name.
22. **Team logo: optional, same upload path as the Tournament logo** (`tournaments.logo_url`
    pattern, PNG/JPEG/WebP). No logo means no image, not a placeholder.
23. **The engine's side fields are renamed, not reused.** `redRegistrationId`, `blueRegistrationId`
    and `winnerRegistrationId` in `packages/rules` and `packages/rulesets` become `redSideId`,
    `blueSideId` and `winnerSideId`. A field named "registration" that holds a team id would be a
    lie the next reader trusts. Checked with `principal-engineer` on 2026-11-13, who confirmed it
    with two corrections, both taken:
    - The rename follows the engine's **answers** up to the line that writes them to the database
      (`apps/api/src/modules/matches/scoring.service.ts:232`, `:254`, `:840`), not only its inputs.
      After the rename each of those lines fails to compile until it is visited.
    - The fields that key an **entrant** (`StandingsRow.registrationId`, a Pool seat, a bracket
      seed) are not renamed in 1a. No team reaches them before 1b; each is renamed in the slice
      that first sends a team through it. Swiss is left alone.
      One person's history (`packages/rules/src/results/fighter-career.ts`) keeps its own names.
24. **"Is a swap due" lives in a new `@myclash/types/team-swap` subpath, not in `@myclash/rules`**
    (slice 3 plan, call 4). `docs/ARCHITECTURE.md` §7.3 lets into the pad only a function the
    server also calls on the same input, or a constant. The server acts on no cue, so a rules
    export fails that test. The function is plain arithmetic over numbers the caller already
    holds, so it gives the pad no new power over a score. Slice 4's TV can read it too. Built in
    slice 3a as `swapDue`; the "Is a swap due?" item under "One owner" below says so.
25. **The bout's Start forgets the answered swaps** (slice 3 plan, call 13). The tablet deletes its
    answers for the bout in the Start's own transaction. A Reset, a bracket re-fill and a fresh
    bout all pass through a new Start. "Start round N" is not a Start, and its round counts on its
    own anyway.
26. **One swap per side** (slice 3 plan, call 14). Ruling 1230 is read per side: when two
    thresholds of one side pass with no halt, that side is asked once (Anna to Ben, never Anna to
    Chloé). Under "one team at a time", red's 0:30 and blue's 1:00 passing with no halt are two
    sides, each asked once, in one window.
27. **The light and the question** (slice 3 plan, call 17; ruling 1227). At a halt, a side with a
    due swap shows "Swap due". A named side's "Change fighter" lights and proposes the next
    Fighter. A side with no names gets a "Swap done" button, enabled only at a halt while a swap is
    due on that side. At Resume a window "Swap due" lists each due side. "Swap" writes the changes,
    then resumes. "Not now" keeps who is on, then resumes (ruling 1283). "Back" writes nothing and
    presses nothing. The answer is written in the same transaction as the change.
28. **"Count-down" in ruling 1231 is the score that counts down from the cap**
    (`scoringDirection: 'reverse_zero_loses'`; slice 3 plan, call 21), not the clock's display.
    The clock's mode is display only and the default of every Tournament.
29. **Survivor's helpers live in `@myclash/rules`** (slice 3 plan, call 18). The server calls them
    and the pad calls them on its own rows, so each passes `docs/ARCHITECTURE.md` §7.3's test and
    gets a row there when it joins the `/pad` door. `survivorRefusal` is the one owner of
    survivor's legality: survivor is refused with best-of-N rounds, with venues and with a score
    that counts down. `survivorInForce` is the one test of call 30: the rule is "each on its own",
    both sides are teams, and `survivorRefusal` refuses nothing (which refuses best-of above 1 in
    any phase, so every phase plays one round).
30. **Survivor is on the score, not the config** (slice 3 plan, call 19). The scorer adds a
    `survivor` part to a Match's score only when survivor is in force. An individual Match, a team
    Match without survivor and a best-of-N Match get no such part, so their score stays the object
    it was, and the TF_v1 reference data cannot move.
31. **When a team is out** (slice 3 plan, call 20; ruling 1234). Out = the sum over the numbers 1
    to size of the points each number took, each capped at N, plus the points taken with no number,
    reaches size × N. All points stamped: every Slot has taken N. None stamped: size × N in total.
    A number above the team's size counts as no number. Nothing asks "does the team have names?",
    which would change when the roster is edited after the Match.
32. **Survivor's own cue** (slice 3 plan, call 22). A named side's swap is due while the Slot on the
    piste has taken at least N, answered per number. A side with nobody known on the piste, and a
    side with no names, is due at each multiple of N taken in total, answered per multiple. The
    proposal skips the numbers already used up; with every other number used up, nothing is
    pre-chosen. Picking a used-up Fighter is allowed.

## Chosen extras (decision 12)

Added after the review passes. Each lands in a later slice with its own plan and its own review.
The behaviour below is my proposal for each; the operator chose the feature, not these details.

| Extra                       | What it does                                                                                                                                                                   | My calls                                                                                                                                                                                                                                                                                                                                                                                                                              | Slice          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| **Captain**                 | One named member of a team is marked captain. Shown on the Teams screen, the team page and the TV.                                                                             | No powers yet. At most one per team. Any named member can be captain, a seat-holder or a reserve (ruling 1121).                                                                                                                                                                                                                                                                                                                       | 1c             |
| **Reserves**                | A team of 3 can bring a 4th Fighter.                                                                                                                                           | A reserve is always a named Person, attached to the team with no slot number. The team size stays 3. At a halt, "Change fighter" also lists the reserves; a reserve who comes on **takes the number of the Fighter who leaves**, for the rest of that Match. Survivor counts per slot number, so a reserve inherits the points already taken on that number and adds no life.                                                         | data 1c, use 2 |
| **Public team page**        | A page for a team inside its Tournament: colour, logo, captain, named members, its Matches and results. Linked from standings, bracket and schedule.                           | Lives at `/e/<event>/t/<tournament>/team/<team-slug>`, so a team gets a slug (no raw id in a URL or on screen). Hidden while the Tournament is a draft, by the same rule as the roster. A member with a public profile links to it.                                                                                                                                                                                                   | 4              |
| **Who scored for the team** | Inside a team: points scored and points taken per member, and the top scorer. On the team page and at the end of each Match.                                                   | Teams with names only. Worked out on read from the slot stamps on Exchanges; nothing stored. It stays inside the team: a person's own profile and career statistics are still a non-goal.                                                                                                                                                                                                                                             | 4              |
| **Leg score and countdown** | The TV shows the running total and, under it, the current leg: "Anna 3 – Xavier 1". With a swap rule it also shows "swap in 0:12" and "next: Ben".                             | A leg runs from the last line-up change of either side to now. Leg score: teams with names only. Countdown: every team, for time rules; for exchange and point rules it reads "swap in 2 exchanges" or "swap at 10". "Next" follows the slot order, or the declared order under blind line-up.                                                                                                                                        | 4              |
| **Blind line-up**           | Each team fixes its order before the Match and the two orders are revealed together.                                                                                           | A switch on the Tournament. Teams with names only. With no captain accounts yet, the scorekeeper enters red's order, the screen hides it, then blue's, then shows both. **Nothing leaves the tablet until both are entered**, so no screen or feed can leak one order early. It replaces "Who starts?". During the Match the picker proposes the declared order; the scorekeeper can still pick someone else (injury), as everywhere. | 5              |
| **Composition rules**       | The organiser sets what a legal team is, and MyClash refuses a team that breaks it. Examples given: one weapon per slot, at least one woman, a cap on the team's total rating. | Gets its **own design first**. Each rule needs a ruling. "One weapon per slot" may mean different buttons and scoring per leg, which reaches the ruleset. "At least one woman" reads a person's gender, which is personal data. Whitelisted rule kinds with numbers, never a formula typed by the organiser (hard rule 5).                                                                                                            | 7              |

**Considered and not chosen:** team from a Club, team timeouts (would touch the clock), starting
score (points with no Exchange behind them, against hard rule 1 without a ruling), a medal on each
member's profile, follow a team.

## Approaches considered

**A. A team holds a Registration.** Registration becomes "one person or one team". Least to build;
calculating code (scoring, scheduling, standings, brackets) is untouched because the id is never
empty. Rejected twice by the operator: a Registration with no person is a state the app has never
seen, about 69 API files read a name through a Registration, some Event-wide, and the tests there
are weak (the doubles do not check what is read).

**B. Teams decoupled — chosen.** Registration keeps its meaning. A side is a Registration or a
Team. Its true cost, as the review found:

- Nine links gain a team twin and each writer gains a branch.
- **A missed place is not safe.** Code that calculates compares side ids. With both ids empty, a
  team card scores for both teams (`apps/api/src/modules/matches/scoring.service.ts:628`,
  `apps/web-staff/src/offline/pending-events.ts:309`), and the schedule run treats all team Matches
  as one Fighter (`apps/api/src/modules/schedule/match-scheduler.ts:267`).
- So every Match gets **one side key that is never empty**, and every comparison uses it. That
  changes the id compared in code individual Tournaments also run through. That code has direct
  suites (the TF_v1 reference, `compute-rows.test.ts`, `bracket-advance.service.test.ts`, the
  scorekeeper suites); this is why B's risk is acceptable.
- The guard is the ledger test (slice 1a), not the empty state.

**C. A team fight as a folder of ordinary Matches.** Rejected: cannot do relay, and cannot do
unnamed slots, because an ordinary Match needs two known persons.

## Design

### Words (`docs/HIERARCHY.md`)

Registration keeps its meaning: one person entered in one Tournament. Two existing definitions must
widen, and the operator's approval of this design covers that change (CLAUDE.md: ask before
deviating from HIERARCHY):

- **Match** — today "a single fight between two registrations" (`:97`, and the diagram at `:80`).
  Becomes "a single fight between two sides".
- **Fighter** — today "holds a Registration" (`:117`). Becomes "holds a Registration, or a slot in
  a Team".

Seven words are new:

| Word        | Meaning                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| **Team**    | A named group entered in one team Tournament. Has a size and numbered slots.                                       |
| **Slot**    | One numbered place in a Team. Holds a Person of the Event, or nobody.                                              |
| **Side**    | One of the two parties of a Match: a Registration or a Team.                                                       |
| **Line-up** | Which slot of each team is on the piste at a given moment (since: which member, decision 59).                      |
| **Captain** | The one named member of a Team (a Slot holder or a Reserve) marked as its captain. A mark, not a role with powers. |
| **Reserve** | A named Person attached to a Team with no slot number, who can take a number during a Match.                       |
| **Leg**     | A stretch of a relay Match between two line-up changes.                                                            |

An ADR (`docs/decisions/ADR-022-team-is-a-second-kind-of-side.md`) records decision 6, the side
key, and why.

### Data

- `tournaments.entrant_kind`: `individual` (default) or `team`. `tournaments.team_default_size`.
- New tables `teams` (tournament, name, slug, size, seed, colour name, optional logo) and
  `team_slots` (team, position, optional person, captain mark, retired-at). A row with a person and
  no position is a reserve. One person per Tournament at most, and one captain per team at most,
  both in the database. No `team_slots` row is written before slice 1c (ruling 973). Until then a
  team's size is the truth.
- New table `match_lineups` (match, side, turn, optional slot row, client id, time, staff account),
  unique on (match, side, turn); built keyed by team, with the number (decision 59). **Not**
  rows in `match_events`: the repair of a lost Start reads the last timeline row of any type (`apps/api/src/modules/matches/late-press.ts:235`,
  `clock.service.ts:444`), and a line-up row after every Start would defeat it.
- All three new tables: RLS policy in the same migration (hard rule 4), read exactly as a
  Registration of the same Tournament is, so hidden while the Tournament is a draft
  (`0203_draft_tournament_row_hidden.sql:39`), and written by the API only. Each is added to the
  archive registry and to the personal-data export coverage, which the existing guards force
  (`apps/api/src/modules/privacy/subject-export.coverage.test.ts:61`). `match_lineups` joins the
  realtime publication so the TV follows a swap (precedent: `0167_realtime_match_penalties.sql`).
- **A team twin beside each Registration link**, with a check "a Registration or a Team, never
  both". Nine links: `pool_members`; `bracket_slots` (a, b); `matches` (red, blue, winner);
  `match_penalties`; `match_forfeits` (forfeiting, winner). `pool_members.registration_id`, the
  penalty link and the two forfeit links are `NOT NULL` today and become nullable under that check.
  No twin for `tournament_penalty_reviews` (call 12) nor for the forfeit "replacement" (call 13).
  The forfeit's stored snapshot also carries a winner id
  (`apps/api/src/modules/matches/match-forfeits.service.ts:642`) and gains the side form.
- New foreign keys follow the deferred-delete rule of `0237_cascade_deletes_check_at_commit.sql`.
- **One database trigger holds the kind.** It refuses a Registration in a team Tournament, a Team
  in an individual one, and a change of kind once an entrant exists. Three writers race here (add
  Registration, add Team, change kind); the trigger is the one judge, the API messages come second.
- Who is on: `exchanges.red_slot_id` and `exchanges.blue_slot_id` (slot rows), stamped by the
  scorekeeper screen when the Exchange is tapped (call 17). Set only for a side whose team has
  named members (decision 2b); empty otherwise.
- The swap rule lives in the match format config, like `bestOf` and `maxDoubleHits`:
  `teamSwap?: { count: 'exchanges' | 'points' | 'seconds', every: number, who: 'together' | 'alternating' | 'own' }`.
  **Absent when unused, never `null`:** the ruleset fingerprint hashes the normalised config
  (`packages/rulesets/src/content-hash.ts:86`), and a present key would change the fingerprint of
  every ruleset. A whitelisted enum plus a number, no formula (hard rule 5). Each Match keeps its
  frozen copy: `match_rules` copies the whole `ruleset_config` (`0229_match_rules.sql:159`).

### One owner for each new behaviour

- **The side key.** `sideKey(registrationId, teamId)` in `packages/types` gives the one id of a
  side: the Registration id or the Team id, never empty for a Match that has its sides. It lives
  in `packages/types` because the API and the scorekeeper screen both need it and the engine never
  calls it: the engine receives ids already resolved. Every comparison of sides uses it: the
  scorer's card matching, the scorekeeper screen's pending score, the scheduler's "who is busy",
  standings, bracket advance, forfeits. In the engine packages the fields are renamed (call 23);
  the database columns keep their names, because those really do hold Registrations.
- **The side resolver.** One function in the API turns a side into what a screen prints: kind,
  name, colour, logo. It calls `sideKey`. It lands in slice 1b with its first callers, not in 1a:
  about fourteen copies of "name of a side" exist today
  (`apps/api/src/modules/staff/lice-matches.ts:88` and its twins), and a new owner that nobody
  calls yet would be a fifteenth.
- **"Is a swap due?"** One pure function, `swapDue`, in the subpath `@myclash/types/team-swap`
  (call 24 above; slice 3 plan, call 4), not in `@myclash/rules`. It runs offline. Its subpath
  takes four values from `@myclash/rules` (slice 3b): `survivorRefusal` and `teamIsOut`, which
  `swapRuleRefusal` and `swapDue` ask, and `survivorInForce` and `pointsTaken`, re-exported for the
  pad's tally. Each value has its own row in `docs/ARCHITECTURE.md` §7.3. The thresholds
  are multiples of the rule's number on a counter of the period (its active time, its Exchanges,
  the board), so the answer needs no line-up row. Which swaps were already answered is the
  tablet's own memory (`swap-answers/<matchId>`), not the line-up rows. The light, the beep and
  the question at Resume all ask it, and slice 4's TV can too.
- **"Is a team out?"** `roundOutcome` (`packages/rules/src/match-format.ts:924`) stays the one
  place that decides an ending, with a new end reason `team_out`. Today it reads a finished score
  only. It gains one input, the points taken per slot and in total, worked out by one pure function
  from the Exchanges. It has five call sites, and each passes it
  (`apps/web-staff/src/offline/pad-series.ts:296` and `:354`, `components/end-guard.ts:56`,
  `packages/rulesets/src/match-format.ts:341`, `packages/rules/src/match-format.ts:908`). Survivor
  is refused with best-of-N, so "the round is over" and "the Match is over" are the same thing
  wherever `team_out` can fire. No `default:` branch is added to absorb the new reason; the compile
  errors are the checklist.
- **Standings, Pool generation, bracket advance** keep one copy each, fed side keys.

### People and privacy

Four paths reach people through Registrations only, and would miss a team member. Each gains a team
branch in slice 1c:

- **Hidden people of a draft Tournament.** The rule that keeps them out of public lookups reads
  Registrations (`apps/api/src/common/auth/hidden-entrants.ts:43`). Named slots feed it too.
- **Deleting a Person.** The check for Matches that block the delete is Registration-keyed
  (`apps/api/src/modules/registrations/assignments.service.ts:296`, `:529`). A named slot in a team
  that has fought blocks it the same way.
- **The Tournament archive** collects persons through Registrations
  (`apps/api/src/modules/exports/archive.tables.ts:153`). This one lands in slice 1a with the
  tables: the archive's own guard goes red otherwise.
- **The personal data export** reaches fought Matches through Registrations
  (`apps/api/src/modules/privacy/subject-export.service.ts:103`).

The merge of two Global Persons needs nothing: a slot holds an Event Person.

A team logo is a link, not a file. An archive of one Tournament carries the link, and ruling 407
stands. An archive of a whole Event carries the logo as an image file (decision 17, ruling 975).

### Routes and access

- Team routes are nested under the Tournament (`tournaments/:id/teams/…`), so the archived-Event
  lock resolves them (`apps/api/src/common/event-readonly/resolve-event-id.ts:51`).
- Each new route names its refuser, and the API-wide route test must stay closed with no new
  exemption (`apps/api/src/common/testing/route-authz-ledger.ts`). Teams and slots: the organiser
  or the Tournament admin. Line-up writes: a scorekeeper account of that Event, through the same
  door as a late clock press (`apps/api/src/modules/matches/matches.controller.ts:578`).
- The League link is refused at both of its doors (`apps/api/src/modules/leagues/leagues.service.ts:895`, `:1385`).

### What each person sees

#### Organiser (web-admin): the Tournament creator

The creator is the four-step wizard in `tournaments/new/_wizard/`. It stays four steps.

| Step           | Today                                                                                               | Change for a team Tournament                                                                                                                                                                                                                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Basics       | name, slug, weapon, ruleset, penalty list and forfeit rules, colour, max participants, max waitlist | New first choice: **Individual** or **Team**. On Team: a "default team size" field appears; "max participants" reads "max teams" and is enforced when a team is created; "max waitlist" is hidden (teams have no waitlist); the automatic forfeit rules are hidden and one line says they do not act on teams yet (decision 7). |
| 2 Match format | point cap, clock, time limits, best-of, max doubles                                                 | Slice 1: nothing. Slice 3: the swap rule (three fields). Slice 4: relay or series of duels.                                                                                                                                                                                                                                     |
| 3 Display      | logo, side colours, buttons                                                                         | Nothing.                                                                                                                                                                                                                                                                                                                        |
| 4 Advanced     | locks, publish                                                                                      | Nothing.                                                                                                                                                                                                                                                                                                                        |

- The create request is validated by a strict schema (`createTournamentSchema`,
  `apps/api/src/modules/events/dto/events.dto.ts:327`). The two new fields (kind, default team
  size) must be added there, or the create is refused with a 400. Same for the update schema, so a
  draft resumed in the wizard keeps its kind.
- The kind can change while the Tournament has no entrant. After that the trigger refuses it and
  the settings page shows the kind as fixed, with the reason.
- A hidden field is not sent. It is never shown greyed-out with a value still going to the server.
- The Tournaments list shows a "Team" badge on a team Tournament.

#### Organiser (web-admin): the rest

- A "Teams" entry in the Event menu (`apps/web-admin/src/components/event-nav-groups.ts`), beside
  Persons and Clubs, shown only when the Event has a team Tournament (decision 10). The screen lists
  the teams of each team Tournament: create a team (name, size, colour, optional logo), fill slots
  from the Event's Persons or leave them empty. Empty teams are allowed, so Pools can be built early.
- Pools and bracket generation take teams. Standings and the final ranking list teams.
- When the organiser generates Pools of teams, they pick how the teams are spread (decision 13,
  ruling 971). Slice 1b offers seed (snake) and random draw. Slice 1c adds rating, with named
  members.
- Match format tab: the swap rule (three fields), shown on team Tournaments only.

#### Scorekeeper (web-staff)

```text
┌──── ● Lyon Blades (has names) ─────┬──── ● Paris Steel (no names) ──────┐
│ on piste: Anna Martin              │                                    │
│ [ Change fighter ]                 │ [ Swap done ]  (only with a rule)  │
│            ...scoring buttons as today, clock in the middle...          │
└────────────────────────────────────┴────────────────────────────────────┘
  ● = team colour chip. The columns themselves stay red and blue.
```

- **A team with names.** Pressing Start first asks "Who starts?" for that side, slot 1 pre-chosen.
  "Change fighter" is live while the clock is halted and proposes the next slot.
- **A team with no names.** No question at Start and no picker. With a swap rule, one "Swap done"
  button, live while the clock is halted; it clears the cue. With no rule, nothing extra.
- A Match can mix the two: one side with names, the other without.
- When the rule says a swap is due: a cue like the existing time-up cue. At the next halt the
  picker opens with the next slot pre-chosen, or "Swap done" is highlighted.
- Everything above works with no network. The tablet's kept copy of a bout holds only bout, clock,
  Exchanges and penalties today (`apps/web-staff/src/offline/kept-bout.ts:27`); it gains the two
  teams, their slots and the line-up list, so a screen reloaded offline still knows who is on.
- A card on a team changes the row the tablet queues (`apps/web-staff/src/offline/db.ts:157`).
  That lands in slice 1b, with team penalties, not in slice 2.

#### Public and TV (web-public, `TVScoreboard`)

- Team name, colour chip and logo where the Fighter name is today. For a team with names, the
  Fighter on the piste under it; a swap shows live through the realtime feed on `match_lineups`.

#### Referee board

- A named team member cannot be booked to referee during their team's Match (call 11).
- The notice below ships in slice 1b-1. The block on a named member ships in slice 1c.
- Any Match of a team that has an unnamed slot, or a member the check cannot see, carries a notice:
  MyClash cannot check these Fighters (decision 11). The notice blocks nothing. It is a note on
  the Match, not a fourth level beside Impossible, Discouraged and Fine (ADR-016).

### Races named

- **Line-up change against an Exchange tapped offline.** The Exchange carries its own slot stamp,
  and survivor for a team with no names counts points only. So the score and the end of a Match
  never depend on the order in which queued rows reach the server. Line-up rows serve display.
- **Two tablets on one Match, or one tablet back online late.** A line-up row is unique on (match,
  side, turn): the same turn sent twice is one row. Its slot is set by the tap with the later time.
  Every queued row carries the time of the tap and the time it was sent
  (`apps/web-staff/src/offline/sync.ts:306`), and the server places it as it places a late clock
  press, so an old tap replayed after a correction does not overwrite it, even from a tablet whose
  clock is off.
- **Add a Registration, add a Team, change the kind.** One database trigger judges all three.

## Slices

Each slice is usable alone and lands as several single-concern commits.

1. **Teams enter a Tournament**, in three parts.
   - **1a, foundations, no screen changes.** Words in HIERARCHY and ADR-022. The limit of rule 8
     written into ADR-016 and `CLAUDE.md` (decision 11). The side-key rename in
     the engine packages, as one commit that changes names and no value. The schema (tables, ten
     twins, trigger, policies). `sideKey`, used where the API feeds the engine and where it writes
     the engine's winner back. The **ledger gate**. **Shipped** on branch `feat/team-tournaments`
     (draft PR #109), with a bout waiting for a Fighter refused Start, hits, cards and colour swap
     (operator, 2026-11-24). Its plan is deleted; what it left for later is in the 1b and 1c
     lists below.
   - **1b, an organiser can run Pools.** The side resolver. The Tournament creator, the Teams screen with colour and
     logo, Pool generation, standings, team cards and forfeits Match by Match, team names on the
     schedule, the scorekeeper screen, TV and public pages. A team Match is scored as one unit.
     This paragraph and the lists below are the whole of 1b, 1b-1 plus 1b-2. The operator split 1b
     into two plans on the same branch and pull request (ruling 974):
     - **1b-1, the organiser builds it.** Create a team Tournament, the Teams screen (name, size,
       colour, logo, seed; slots numbered and empty), Pools of teams spread by seed or random draw
       (ruling 971), team standings, team names in web-admin's Pool, schedule, overview and referee
       screens, the scheduler, and the referee notice (decision 11, ruling 732: the notice moves
       here from 1c; every slot is unnamed in 1b-1, so the member-level check has nobody to
       protect yet). The pad, TV and public pages do not change behaviour. Bracket, Swiss and
       double elimination refuse a team Tournament. **Built** on branch `feat/team-tournaments`,
       from `9f9ee1b89` to the commit that closed it.
     - **1b-2, the Match runs.** The pad, online and offline, the offline queue, cards (ruling
       972), forfeits, protests, the time-limit result, colour swap of team ids, TV, public pages,
       the staff, lice and live-state names, the stats functions, the admin bout page and live
       board, and the offline specs 06, 08 and 40. **Built** on branch `feat/team-tournaments`,
       from `5231a5c71` to the commit that closed it.
     - **Moved from 1b to 1c** (ruling 973): names, the captain mark, the reserves' data, the
       spread of teams by rating, and the `deletePerson` check of team slots.

     Also owed by 1b, carried over from slice 1a (and, where marked, from 1b-1). Each item names
     the plan that does it:
     - (1b-1, done) The side resolver: no reader called it in 1a. Its first callers land in 1b-1.
       Done in `900e71963`: `apps/api/src/modules/matches/side-label.ts`.
     - (1b-1, done) The team logo column, with its upload route; the archive's guard refuses a
       `_url` column nothing carries (`packages/db/migrations/0281_team_tables.sql:13-14`). Done:
       the column in `0283_team_logo_and_twin_indexes.sql` (`0759f0d48`), the route
       `POST tournaments/:tournamentId/teams/:teamId/logo` in `teams.controller.ts` (`7063ee8f3`).
     - (1b-1, done) Standings take the side key. Done in `248077564` and `e58cc1f13`:
       `apps/api/src/modules/pool-standings/` (`compute-rows.ts`, `pool-rows.ts`,
       `pool-standings.team.test.ts`).
     - (1b-2, done) The time-limit result takes the side key, and the clock's read list gains the
       team columns (`clock.service.ts:157` `BOUT_COLUMNS`, `time-limit-result.ts:139-147`). Done
       in `1bd1af957`: `time-limit-result.ts` writes the leader through `winnerColumns`, and
       `BOUT_COLUMNS` in `clock.service.ts` and `level-step.ts` read the team columns.
     - (1b-1, done) The kind race probed under forced overlap, with the teams routes
       (`0281_team_tables.sql:147` `entrant_kind_holds`, `scripts/lib/team-tables-probe.mjs`). Done
       in `0759f0d48` and `7f56dda66`: `scripts/lib/team-kind-race.mjs`, run by
       `scripts/db-cascade-probe.mjs`.
     - (1b-1, done) Indexes on the ten twin columns, with their first readers; `db:review` does not
       warn about them, it reads only `create table` lines (`0282_team_twins.sql:54`). Done in
       `0759f0d48`: `0283_team_logo_and_twin_indexes.sql`.
     - (1b-1, done) An index for the team → team_slots delete cascade (`0281_team_tables.sql:100`,
       `team_slots_team_fkey`). Done in `0759f0d48`: `team_slots_team_id_tournament_id_idx` in
       `0283_team_logo_and_twin_indexes.sql`.
     - (1b-2, done) The forfeit snapshot's JSON paths map `winner_registration_id` only; the
       `winner_team_id` paths come with the forfeit code
       (`apps/api/src/modules/exports/archive.tables.ts:439-440`). Done in `eafb43e8f`: the two
       `winner_team_id` paths map to `teams` (`archive.tables.ts:441-442`).
     - (1b-2, done) The colour swap swaps the Registration ids only (`matches.service.ts:968-969`,
       `swapFighterColor`). Done in `f6ec032cf`: the swap moves each side whole, Registration and
       team (`matches.service.ts:978-984`).
     - (1b-2, done) The forfeit panel would send a null id for a team bout
       (`ForfeitPanel.tsx:67`). Done in `2fe27ea36`: a team bout sends `forfeitingTeamId`
       (`apps/web-staff/src/lib/forfeit-body.ts`) and is asked nothing of continuing.
     - (1b-2, done) The protest tap, ScoringColumn and DirectCardPanel null branches say "waiting
       for a Fighter" on a team bout (`protest-tap.ts:70`, `ScoringColumn.tsx:194`,
       `DirectCardPanel.tsx:154`). Done in `56a592cab`: each takes the corner's side from `sideOf`
       (`apps/web-staff/src/lib/bout-sides.ts`), so a team's side is a known side.
     - (1b-2, done) TVScoreboard compares a nullable Registration id with `===`
       (`TVScoreboard.tsx:470`). Done in `c51e63f4a` (`isRowOfSide`, where null is nobody) and
       `ab2feec74` (the TV places each column's cards with it).
     - (1b-2, done) The winner writers that write `winner_registration_id` only:
       `matches.service.ts:281` (`setStatus`), `fighter-reconcile.ts:162`, `fighter-bouts.ts:142`,
       `:182`, `:268`, `time-limit-result.ts:147`, `match-forfeits.service.ts:239`, and the test
       harness `double-elim-simulation.harness.ts:133`. Done: each writes through `winnerColumns`,
       `setStatus` through `status-winner.ts` in `b2501e5a3`, the forfeit writers
       (`fighter-reconcile.ts`, `fighter-bouts.ts`, `match-forfeits.service.ts`) in `653b62b02`,
       the time-limit result in `1bd1af957`. The harness (`double-elim-simulation.harness.ts:133`)
       stays individual-only: double elimination refuses a team Tournament (1b-1), and the
       side-readers gate does not scan `*.harness.ts`.
     - (1b-2, done) `MatchContext.redTeamId` / `blueTeamId` are filled and read by nobody
       (`penalties.service.ts:1437-1438`, `:1964-1965`). Done in `469d8bb89`: the card door judges
       a card's side against them (`isCardSideOfBout`,
       `apps/api/src/modules/penalties/card-side.ts`).
     - (1b-1, done) A cascade probe case: deleting a Team that a bout or a forfeit names is refused
       (23503) (`scripts/db-cascade-probe.mjs`). Done in `0759f0d48`.
     - (1b-1, done) "Neither" probe cases for `match_penalties_one_side` and
       `match_forfeits_forfeiting_one_kind` (`scripts/lib/team-tables-probe.mjs`). Done in
       `0759f0d48`: "a card for neither" and "a forfeit by neither".
     - (1b-2, done) The offline specs `tests/e2e/06-offline-sync.spec.ts`,
       `08-offline-custom-ruleset.spec.ts` and `40-offline-bout.spec.ts`, skipped for 1a (operator,
       2026-11-24, ruling 961). They run once, at the end of 1b-2, on a test stack. Done: 40 gains
       a team bout in `eb409bd9c`, 06 a queued team card in `eaf8ebe94`, and 08 is unchanged. The
       pad's offline drill carries a team bout's cards in `77d6c9460`. The specs ran on a local
       isolated stack (ruling 977), on 2026-11-26: 06 2/2, 08 1/1, 40 2/2, with the team cases.
     - (1b-1 and 1b-2, done) The `not-yet 1b` lines of `scripts/side-readers-ledger.json` (gate
       `quality:side-readers`). Each plan clears the lines of the files it visits. 1b-1 cleared 21
       lines: the ledger held 121 `not-yet` lines when 1b-1 began (85 marked 1b, 36 marked 1c) and
       100 when it closed (64 marked 1b, 36 marked 1c). 1b-2 cleared the 64 lines marked 1b: it
       visited 62, and moved 2 to 1c (the public bracket, listed under 1c). The ledger holds 38
       `not-yet` lines now, all marked 1c.
     - (1b-2, from 1b-1, done) The web-admin Pool seat and board seat shapes move to
       `@myclash/types`, beside `PoolStandingsRow`. Three hand copies today:
       `apps/web-admin/app/org/[slug]/events/[eventId]/pools/pool-seats.ts:13-28`,
       `referees/page.tsx:166-181` and `referees/_components/useAssignmentBoard.ts:78-93`. Done in
       `391fc280f`: `PoolSeat` and `AssignmentBoardMember` in
       `packages/types/src/pool-standings.ts`.
     - (1b-2, from 1b-1, done) `apps/web-admin/src/components/statistics/types.ts:110` copies the
       event-stats answer by hand. Done in `ddf658810`: the statistics standings row is the shared
       `PoolStandingsRow`.

   - **1c, the rest of a Tournament, in two parts** (ruling 979). Both are built on the same branch
     and the same pull request. The ledger's 38 `not-yet` lines split 25 for 1c-1 and 13 for 1c-2.

     **1c-1, the Tournament finishes (BUILT on branch `feat/team-tournaments`, from `79b523ac2` to
     the commit that wrote this line).** It needs no names; teams stay unnamed (ruling 973). A team
     Tournament runs its Pools, then a single elimination bracket, and ends with a champion, a final
     ranking and a podium. It held these items, all done:
     - Done: single elimination for teams, final ranking and podium (admin and public). A team's
       seed sets the bracket order only (ruling 982). Commits `b6c41ad57`, `2219d3d88`, `a5eeb2c55`,
       `7880fccda`, `952fba30a`, `508dc3a86`, `e9d49ec07`, `2feae364c`, `af113ed78`, `72e87dc1c`.
     - Done: the League link refused for a team Tournament, and the switch to Team refused while a
       League link is live (rulings 729 and 981). Migration 0288 in `1d2cdaf6d`; the doors in
       `096bcf5ab` and `631a23366`.
     - Done: a Tournament's kind locks once it has a phase (ruling 1101, decision 23). Migration
       0289 in `b1bbab719`; the named 409 and the settings sentence in `cf21544ab`.
     - Done: HEMA Ratings export skips team Tournaments and says so (`76661b984`). The archive
       reports name a team side (`b60af582d`).
     - Done: `clearDependentPairing` clears both columns of a side, so an emptied team bout keeps
       its team ids (`2219d3d88`).
     - Done (from 1b-1): `generateBracket` checks the Tournament's kind for every caller, the
       `'system'` default included (`a5eeb2c55`).
     - Done (from 1b-1): the AI assistant's `generate_pools` takes a team spread (`1f7c4d459`).
     - Done (from 1b-2): the public bracket, its podium and its forfeit read and send a side
       (`952fba30a`, `72e87dc1c`, `2feae364c`).
     - Done (from 1b-2): the EN toast `admin.common.missingRegistrationId` reads "Missing
       registration for this side".
     - Done (from 1b-2): `MatchScoreboard` is deleted (ruling 980, `fa3337fdf`).
     - Done (from 1b-2): the lice and pad screens use `TeamChip` (`f99e74e73`).
     - Done (from 1b-2): `teamCount` and `fighterCount` have a plural form, and the public Pool
       heading finds a team (`72e87dc1c`).
     - Done (from 1b-2): the two owners of "the side this body names" are one, `named-side.ts`
       (`39689ecd3`).
     - Done (from 1b-2, parked): R1, the scope filters of the black-card repair now have a test
       (`9349df9c8`). R3, the TV and the pad draw a team with `TeamChip` (`f99e74e73`).
     - Done: the 25 `not-yet` lines of `scripts/side-readers-ledger.json` that sat in the files
       above. 13 `not-yet` lines are left, all tagged `1c: (1c-2)`.

     **1c-2, the team gets names.** Naming a Fighter makes three safety rules owe them (rule 8,
     hiding drafts, deleting a Person), so these items go together. It holds:
     - Names on slots, the captain mark and the reserves' data (ruling 973).
     - The spread of teams by rating (ruling 971). Rating needs named members.
     - The member-level referee rule, with its mark on the Teams screen (the notice ships in 1b-1).
     - Personal schedule and the double-booking check for named members.
     - Check-in and gear for named members.
     - The four people and privacy paths.
     - `deletePerson` checks Registrations only: a Person who holds a team slot fails at commit with
       a raw foreign-key error (`apps/api/src/modules/persons/persons.service.ts:267-282`).
     - (From 1b-1) The AI assistant's Tournament queries read sides by Registration
       (`apps/api/src/modules/tournament-query/tournament-query.tools.service.ts`). They find
       Fighters, so they need names.
     - (From 1b-2, parked) R2: card 2 is given on a bout that card 1 already forfeited, and its
       answer is lost. The organiser takes back card 1's forfeit. Then card 2's resend forfeits
       again, because card 1's forfeit is older than card 2. The case is rare and the re-forfeit is
       silent.
     - The 6 other `not-yet` lines of `scripts/side-readers-ledger.json`.

     Ruling 1104 splits 1c-2 into 1c-2a and 1c-2b (decision 25). **1c-2a, names safely, is built**
     (commits `102ed91df` to `576d52814` on `feat/team-tournaments`). Its items, in order:
     - The roster write: migration 0291, one atomic write of a team's members.
     - The members route and the Team wire.
     - Rule 8 by member on the referee board.
     - The "cannot check" notice everywhere, from one owner: Pools, bracket, assistant and chat
       drafts, the Pools page and the bracket page.
     - The schedule board's copy of rule 8.
     - Hidden draft entrants.
     - Person delete and force delete.
     - The personal data export.
     - The Teams dialog names the members.
     - The archive test and an end-to-end case.
     - Close.

     **1c-2b, names in use, is BUILT** (rulings 1130 to 1144), on `feat/team-tournaments` from
     `85be90a21` to the commit that wrote this line, which closes it. The side-readers ledger has
     no `not-yet` line left. Its tasks, in order, all done:
     - T0: the rulings and this list.
     - T1: taking back a forfeit after the card was saved stops the card's resend.
     - T2: a team's rating spreads the Pools and seeds the bracket.
     - T3: "By rating" for teams on the Pools page, and the average on the team seat.
     - T4: the assistant, chat and MCP take the rating spread, and the readable draft names it.
     - T5: a failed read fails the schedule and "my events".
     - T6: "my events" bout counts, and the desk and gear reads, go past 1,000 rows.
     - T7: a member's schedule shows her team's Matches.
     - T8: "my events" flags a member's team Tournament, Pool and bouts, and her page rings her
       team's Pool.
     - T9: the desk's next bout and the gear table's weapons work for members.
     - T10: the pad's gear panel names every member of both teams.
     - T11: one owner of a person's busy blocks, and the person page uses it.
     - T12: rule 8 and the instructor card read the shared busy blocks.
     - T13: the schedule board's reads page past 1,000 rows.
     - T14: the board's person list names every side and is read again when stale.
     - T15: the board warns when one person is booked in two places.
     - T16: the assistant panel hides a draft Tournament, as MCP does.
     - T17: the status and stat-header word maps move to `@myclash/types`.
     - T18: the panel answers in the screen's language.
     - T19: the panel's times use the Event's clock.
     - T20: the panel's refusals are in French as well.
     - T21: in a team Tournament the team is the entrant.
     - T22: close.
2. **Who is on, for teams with names.** "Who starts?", "Change fighter", slot stamps on Exchanges,
   `match_lineups`, the new offline queue kind, the kept line-up, Fighter on piste on TV and public
   pages. A team with no names is untouched by this slice. It is built in two parts
   (ruling 1196), each with its own plan. 2a deploys first: every new request field is optional, so
   a pad of before 2b keeps working.

   **2a, the database and the API, is BUILT** (rulings 1178-1199, 1202-1204, and 1271-1275 from
   its review rounds), on `feat/team-tournaments` from "refactor(db): the cascade probe's lists and
   delete cases in files of their own" to the commit that closes it. Its migrations are 0296, 0297,
   0298 and 0300 (0299 is a fix of the identity work beside it). Its tasks, in order, all done, each
   with its review fixups:
   - T00: the cascade probe's lists and delete cases move to files of their own.
   - T0: the rulings and this list.
   - T1: `match_lineups`, its read rule, live feed and later-tap-wins write (migration 0296).
   - T2: slot stamps on hits, cards and protests, and the colour swap swaps them (0297).
   - T3: the roster write keeps unchanged rows and retires history (0298).
   - T4: one owner of who is on, `@myclash/types/lineups`.
   - T5: the roster reader carries each member's row id.
   - T6: a force delete keeps the hits and drops the name (ruling 1181).
   - T7: a plain delete of a member who left says so (ruling 1195).
   - T8: a hit records who was on, and a correction keeps it (rulings 1178, 1180, 1183).
   - T9: a card and a protest record who was on (ruling 1184).
   - T10: the line-up doors.
   - T11: a reset voids the bout's line-ups.
   - T12: the bout summary names both teams' members.
   - T13: the TV payload says who is on.
   - T14: the gear wire names each member's row.
   - T15: the archive carries line-ups.
   - T16: a member's pages list the bouts she really fought (rulings 1182, 1189, 1194, 1198).
   - T17: a bracket re-fill voids the bout's line-ups (ruling 1199, migration 0300).
   - T18: close.

   **2b, the pad, the screens and the E2E, is BUILT** (rulings 1185-1188, 1190-1192, 1202-1204, 1226, and
   1278-1282 from its build), on `feat/team-tournaments` from "refactor(pad): a sheet entry and a
   row that holds its bout are named apart from a tap" to the commit that closes it. It needs 2a
   deployed. No migration. Ruling 1226 narrows decision 66: a re-pick rewrites a change only
   before the clock has run since it, read from this tablet's own Start and Resume taps (decision
   83). A Reserve's number (decisions 70, 81 and 86) is decided where the change is written, in the
   same transaction as its turn: the dialog's number is a preview. Left, named and not fixed: a hit queued
   before a colour swap and sent after it names the corners as they were (as the first striker
   already does). Its tasks, in order, all done, each with its review fixups:
   - T1: a sheet entry, and a row that holds its bout, are named apart from a tap.
   - T2: the tablet keeps both teams' members and the line-up list.
   - T3: a change of fighter is its own queue row, never held by a hit and never holding one.
   - T4: a hit, a card and a protest take who is on at the tap.
   - T5: "Who starts?" at Start and at each round (rulings 1186, 1191).
   - T6: "Change fighter" with Reserves; a re-pick rewrites the change (rulings 1187, 1188, 1190).
   - T7: the scoring screen names the Fighter on the piste.
   - T8: the gear panel marks the two on the piste (ruling 1185).
   - T9: the TV and the live board follow who is on.
   - T10: the live bout page names the Fighter on the piste.
   - T11: the end-to-end cases, offline and on two sides.
   - T12: close.

3. **Swap rules.** The "is a swap due" function, the cue, "Swap done", survivor end, and the
   `teamSwap` setting in **all** its homes:
   - the rules interface (`packages/rules/src/match-format.ts:127`) and the Zod schema
     (`packages/rulesets/src/match-format.ts:178`);
   - the shape check that would otherwise drop a config holding only this key
     (`packages/rulesets/src/match-format.ts:242`);
   - the strict API schema (`apps/api/src/modules/events/dto/events.dto.ts:281`). The refusals
     that read the whole format (a points rule with venues in 3a; survivor with best-of in 3b) are
     not on it: `swapRuleRefusal` (`@myclash/types/team-swap`) judges the format after the merge;
   - the rules-lock list and its `en`/`fr` labels (`packages/types/src/rules-change.ts:42`);
   - the Tournament form and the club ruleset form
     (`apps/web-admin/src/components/rulesets/RulesetMatchFormatBox.tsx`).

   Slice 3 is split in two (ruling 1237), each part with its own draft pull request from
   `feat/team-tournaments`. **3a, the rule and the cue, is BUILT** (rulings 1227-1230, 1233, 1235,
   1237, 1258, 1283-1288, 1291, 1292-1294), built 2026-12-03, branch `feat/team-tournaments`. It
   touches no score and no end of a Match, so it deploys alone: with `own` not yet a choice, no
   Tournament can ask for an end the engine does not know. No migration. `docs/ARCHITECTURE.md`
   §7.4 ("The swap rule") and §10.2 ("The swap cue on the tablet") say what the code does. What
   shipped differs from the plan in these places:
   - `answerThen` is the one Confirm of every occasion ("Who starts?", "Change fighter", the
     round, and "Swap" in the window). There is no `answerSwapThen`.
   - The swap fields live in `apps/web-admin/src/components/TeamSwapControl.tsx`, which the club
     ruleset box shares, and `_shared/TeamSwapFields.tsx` mounts them on a Tournament's screens.
     The bounds of `every` are one constant, `@myclash/rulesets/team-swap-bounds`.
   - The pad's tap procedures (no React) live in `hooks/fighter-picker-taps.ts`;
     `useFighterPicker` re-exports them.
   - A named team's "Change fighter" reads "Swap due" when lit. `OnPisteLine` gains no line.
     "Swap done" has a slot of its own under the team's name.
   - The beep is armed only after the screen has seen a Start or a Resume. A tablet reloaded
     while the clock runs gives no beep until the next Resume (named cost).
   - A hit the server took is kept on the tablet until its list brings it back (rulings 1292,
     1294): `offline/sent-rows.ts`, `offline/sent-store.ts`, the `synced.sent` body. Only the swap
     cue's counter of Exchanges reads it (`swapExchanges`, `lib/swap-cue.ts`, which counts by the
     round rules `offline/pad-series.ts` exports). The board, the tally and every decision read as
     before.
   - A clock reading below 0 is sent as 0:00, on every bout (`clockOnWire`,
     `offline/clock-on-wire.ts`, ruling 1293).
   - Spec 53 gained tests 4-6 (the clock floor, a hit sent and not yet in the list, the answers
     forgotten with neither team named); its helpers live in `tests/e2e/_swap.ts`.
   - A move to a built-in's other version, or a re-pin to it, keeps a Tournament's "no swap
     rule": a rule in the built-in's defaults does not come back (`settingsAfterMove`).

   Its tasks, in order:
   - T0: the rulings, the word "Swap rule" and this list.
   - T1: the swap rule is a match format setting, absent when unused.
   - T2: the settings save takes and removes a swap rule (ruling 1288 on a team Tournament).
   - T3: the point cap goes up to 100 (rulings 1237, 1285).
   - T4: a change of the swap rule is a named rules change.
   - T5: "is a swap due", one owner for the pad and slice 4's TV (`@myclash/types/team-swap`).
   - T6: the tablet counts a period's Exchanges and keeps the answered swaps.
   - T7: the beep, the lit button and "Swap done" (ruling 1287).
   - T8: Resume asks "Swap due", and a change answers the swap (rulings 1227, 1283).
   - T9: the organiser sets the swap rule.
   - T10: the end-to-end cases: the cue offline, and the rule saved.
   - T11: close 3a.
   - FX1-FX4, then the closing fix wave: the review waves (rulings 1292-1294, the swap
     counter's kept hits, the clock floor, the version move).

   **3b, survivor, is BUILT** (rulings 1231, 1232, 1234, 1236, 1289, 1290, 1294, 1295, 1297,
   1298), built 2026-12-04, branch `feat/team-tournaments`, after 3a merged and after its own
   three review rounds (ruling 1291). Under "each team on its own, N points" a Fighter is used up
   after N points taken, a team is out when every Fighter is, and the server ends the bout at once
   (`team_out`); the pad predicts. No migration. `docs/ARCHITECTURE.md` §7.3 (the `/pad` rows),
   §7.4 ("The swap rule"), the clock and correction paragraph of the scoring section, and §10.2
   ("Survivor's cue", "Survivor's End on the tablet") say what the code does. What shipped differs
   from the plan in these places:
   - `survivorInForce` takes the format and `{ bothTeams }`, not the phase: "one round per bout"
     is `survivorRefusal`'s check, which refuses best-of above 1 in any phase at once.
   - The tablet's survivor tally has a hook of its own, `useTallyBout`, beside the series.
   - "Who holds number p" and "the number after p" are split out of `proposedNext` (`holderOf`,
     `numberAfter`, `@myclash/types/lineups`), so the proposal can skip the numbers used up. The
     price of one row and the size of a side have one owner each, `offline/pad-tally.ts`
     (`takenRowOf`, `teamSizeOf`), for the tally and the cue.
   - `endRefusalMessage` moved to `lib/end-refusal-copy.ts` (size).
   - `endIsEarly` answers false for every survivor End: the End the pad lets through there (a team
     out, the doubles limit, or time run out) is one the server decides at once.
   - The End's refusal under survivor reads "No team is out yet. Keep fighting." (FR draft), with
     no word about time: it also answers a bout with no time limit (ruling 1290).
   - The result chart hides its cap line by `survivorInForce` from the `@myclash/types` root:
     `packages/ui` imports no `team-swap` subpath (it is bundled whole by every app).
   - The bout screen's End handlers read the time through `clockAtTap`, and `endMatch` sits above
     the prop that calls it, so the React Compiler analyses `MatchView` again.
   - Spec 54 holds the end-to-end cases; its helpers live in `tests/e2e/_survivor.ts`.

   Its tasks, in order:
   - S0: the word "Survivor".
   - S1: the scorer counts the points each Slot took.
   - S2: the scorer reads the stamps and the team sizes.
   - S3: `team_out` ends a Match, names its winner, and a correction decides it again (rulings
     1232, 1236, 1289, 1290).
   - S4: survivor is offered, and refused where it cannot work (rulings 1231, 1286).
   - S5: the tablet's rows carry who took each point.
   - S6: survivor's cue, the gold and the End.
   - S7: the end-to-end cases and close 3b.

4. **The team on show.** The public team page, who scored for the team, the leg score, the swap
   countdown and "next" on TV. Needs slices 1 to 3. Rulings 1246-1251, 1299 and 1302-1304 (rows
   116-125).
   Split in two: 4b starts only when 4a is merged, as it reads 4a's "who scored".

   **4a, the team page and who scored, is BUILT** (rulings 1246-1249, 1250 for the bout page,
   1299, 1302), built 2026-12-04, branch `feat/team-tournaments`. Nothing new is stored, and no
   migration. `docs/ARCHITECTURE.md` §5.2 ("A team on show"), §7.1 ("A team bout's score says what
   each Exchange gave"), §9.2 and §14.3 say what the code does. What shipped differs from the plan
   in these places:
   - A Pool card of the Pool list and the "Overall" standings draw a team's name as text: the card
     is one link, and an Overall row's name sits inside the button that opens its line, so a team
     link there would nest (call 6's reason). The "Per pool" standings, the final ranking, the
     Podium tab, the Teams tab, the bout page and the Event's Participants page link the team page.
   - On a bout of rounds, the bout page's table has a column per round, the total, and one Taken
     column, a total; ruling 1299 names the scored columns only. A bout of one round keeps the
     totals layout. "From cards" is a footer row, per round.
   - The line above each team's table reads "Rounds won {own}–{other}": the team's own rounds
     first, as the table is the team's.
   - The team page's bouts list shows the rounds each side won on a best-of bout
     (`ownRoundsWon`, `opponentRoundsWon`), not the board of its last round.
   - The team page's wire carries the Tournament's name and status (`PublicTeamPage.tournament`):
     the page's way back and its Share rule.
   - The Event's Participants page and `publicRolesOf` read teams for team Tournaments only
     (`entrant_kind`): the same answer, and no extra read on an Event with no team Tournament.
   - The team page has no `loading.tsx`: the Event's covers it. So a draft's team page answers
     "Page not found" with HTTP 200, streamed under the Event's loading boundary. That is true of
     every page under `/e/` (pre-existing); the API answers 404, and the page still tells search
     engines not to list it.
   - Spec 55 holds the end-to-end cases (`tests/e2e/55-team-page.spec.ts`).
   - The A7 falsifier "TeamsPanel on an individual Tournament" ran at the page level: it turned the
     page's individual case red, not the standings snapshot the plan named, which renders
     `StandingsTable` and `MedalPodium` alone and cannot see the panel.
   - The Podium tab's team link is a plain `<a>` (`packages/ui` cannot import `next/link`): a click
     reloads the whole page.
   - "Who scored" is keyed on the Person behind a stamp's member row, not on the member row (the
     plan's call 15): since 0298 a person renumbered between bouts holds two member rows, and the
     team page counts her once (closing review, 1a I1).

   Its tasks, in order, all done, each with its review fixups:
   - A0: slice 4's rulings in the design, and the 4a/4b split.
   - A1: the scorer prices each Exchange of a team bout.
   - A2: the sheet's reads and its cards, split from the scorer (no behaviour change).
   - A3: who scored for a team bout.
   - A4: the public teams of a Tournament, and a team's page.
   - A5: member links on the team page, and the privacy cases.
   - A6: the team page.
   - A7: the Teams tab and the team links.
   - A8: the bout page links its teams and shows who scored.
   - A9: the Event's Participants page lists team members (ruling 1246).
   - A10: the end-to-end cases and close 4a.

   **4b, the TV lines, is BUILT** (rulings 1249 for the leg, 1250 for the TV, 1251, 1282, 1302 for
   the TV, 1304), built 2026-12-04, branch
   `feat/team-tournaments`. Nothing new is stored, no migration, and the tablet shows nothing new.
   `docs/ARCHITECTURE.md` §7.3, §9.2 ("What the TV reads of a team bout", "The TV's one 'who
   scored' read") and §10.2 ("The team lines on the TV") say what the code does;
   `docs/design/display-kiosk.md` says how it looks. What shipped differs from the plan in these
   places:
   - The clock's events mark the reset that opens a new round (`opensRound: true`, from
     `roundZeros`), in a commit of its own before B4: the server does not send the `round_advance`
     row, so the TV could not tell a round's zero from the referee's Reset. Every answer that
     returns the clock state carries the mark, the presses' answers too; the TV reads it from
     `GET matches/:id/clock`, and the pad ignores it. No API sends the teams without the mark (both
     are 4b), so there is no "old API reads every reset as the referee's" case.
   - An API of before 4b: the plan said the TV would still show a time countdown, with no step of
     extra time. Built, it draws no team line at all: with no `redTeam` the bout is not between
     two teams for the TV (`bothTeams`). The TV counts the steps of extra time from the clock's
     `level_resolution` rows (`levelStepsIn`, `packages/ui/src/team-show/answers.ts`), so the
     `ClockSnapshot.levelResolutionSteps` the plan added to the TV's wire type is not there.
   - One roster read per refresh (call 27) is two round trips of the shared pager, which stops
     only on an empty page; the pad's summary pays the same (`docs/ARCHITECTURE.md` §9.2).
   - The clock is cut into segments at a reset, a step of extra time and a correction of the
     time, not at a reset only. The leg starts again at a reset only.
   - The leg's start (call 30 (3) said "at or after the start, or unknown"): in the start's
     segment, a hit counts when it sits nearer the start than the stop before it, or the
     segment's head when no halt came before (`packages/ui/src/team-show/leg.ts`), the answers'
     own rule for two folds.
   - A row with no clock position is placed by the server's time of the row (`recorded_at`), not
     always after the resume.
   - An edited hit counts at a resume with the version recorded before it (the first version when
     none was), not with its value now. Named, display only: a hit entered before a resume but
     recorded after it (queued offline), then edited, counts at that resume with its first version.
   - The plan named, on where a row sits, a hit queued offline across a reset and a void after a
     resume. Built, more limits are named: a hit queued offline across a step of extra time or a
     correction too; a correction made while the clock runs; a colour swap in mid-bout under "one
     team at a time"; a Fighter out and straight back in at one halt. `docs/ARCHITECTURE.md` §10.2
     ("Named, display only") lists them all.
   - A void after a resume can bring "Swap now" back until the next resume: an Exchange keeps no
     time of its void. Named, display only, no migration; the plan's call 24 said otherwise and
     was corrected.
   - `swapCountdown`'s points answer is the points earned, as `swapPoints` counts them; the TV
     turns it into the number a board that counts down shows. "Swap in N points" is not built: the
     cap is always there.
   - The countdown under "one team at a time" names the team ("Lyon: swap in 0:12"), not "red":
     the corners' colours are the organiser's. When both sides' swaps are due (nobody halted at
     two thresholds), it names each due side, "Lyon: Swap now" and "Paris: Swap now", in the
     columns' order, not the first one only (closing review).
   - Under survivor, a side whose roster, or the bout's line-ups, the server could not read shows
     no count and answers no swap until a read comes back (`tvCorners`), as its leg and "next"
     already did. The plan's call 25 counted it as a side with nobody on, or with no size, so a lost
     read could show "Swap now" (closing review): a lost read is never "nobody on" or "no names"
     (2b).
   - The small lines in a side's colour (survivor's count, the countdown's team name, the top
     scorer) take that colour lightened to 4.5:1 on the stage (`legibleOn(hex, 'dark', 'small')`),
     not the score's 3:1: at `text-stage-club` they are large text only on a 1920 px screen. The
     default red read 4.17:1 and blue 3.90:1 on the stage (closing review; known deviation D36).
   - A side read of the board that fails keeps its held rows for the same bout only
     (`packages/ui/src/hooks/side-rows.ts`): the piste TV moved to the next bout and drew the last
     bout's hits under it when that bout's first read of its hits failed (closing review; it
     reached the chart and the Match history too).
   - Ruling 1304 (row 125): long names are cut on one line, and a team bout's Match history is
     shorter (`max-h-[18vh]`, not `42vh`). Two long team names with both header pills still run
     about 110 px past a 1080p screen, and a 1366×768 or 1280×720 screen further (older; the
     operator's call later).
   - The TV's "who scored" key is a twin of the bout page's `scorersBoard`, not one owner: the
     TV's payload has no closed-round snapshots, so its key counts every Exchange row instead. An
     API without the route (404) draws no line and warns.
   - web-staff grew 500 B gzip over 4b (333,046 B after 4a, 333,546 B after the closing fixes),
     where the plan said "unmoved": `@myclash/ui`'s root barrel ships whole to it, so
     `TVScoreboard`'s mount code for the required `teamShow` (196 B, B5), the verdict slot's mount
     (B6) and the closing fixes' `side-rows.ts` and `legibleOn` parameter reach it. web-public's
     every-page load is 372,875 B after the closing fixes (885 B left).
   - The markup test of an individual bout is an inline snapshot: the repo's source-bytes test
     refuses a snapshot file.
   - Spec 56 (`tests/e2e/56-team-tv.spec.ts`) runs axe on the TV lines at 1920×1080 and at
     1280×720, where `text-stage-club` is small text. Its third break, "read who scored before
     completion", cannot go red on the stack: the verdict slot mounts only when the clock reads
     ended. On a hit at the cap the server completes the bout first, then ends its clock. On the
     referee's End it writes the clock row first and completes the bout just after
     (`ClockService.record`), a window milliseconds wide that a run cannot hit on purpose. The unit
     test (`packages/ui/src/team-show/top-scorer.test.tsx`) holds that guard.

   Its tasks, in order, all done, each with its review fixups:
   - B1: the swap helpers the TV needs move to `@myclash/types` (no behaviour change).
   - B2: "when is the next swap", beside "is a swap due".
   - B3: the TV payload carries the teams and who was on.
   - B4: the leg, the TV's answers and its survivor count, in `@myclash/ui/team-show`.
   - B5: the TV lines.
   - B6: the top scorer under the verdict (ruling 1250).
   - B7: the end-to-end cases and close 4b.

5. **Blind line-up.** The Tournament switch, the hidden entry of the two orders on the scorekeeper
   screen, the picker following the declared order. Needs slice 2. Works with no network.

   **Slice 5 is BUILT** (rulings 1252-1257, 1306), 2026-12-05, branch `feat/team-tournaments`,
   one pull request (no 5a/5b split), migration 0301. `docs/ARCHITECTURE.md` §5.2
   (`match_orders`), §7.3, §7.4, §9.2 ("Who listens to `match_orders`") and §10.2 ("Blind
   line-up", and "The declared pair before the Start" under "The team lines on the TV") say what
   the code does; `docs/design/web-staff.md` and `docs/design/display-kiosk.md` say how it looks.
   What shipped differs from the plan in these places:
   - **The Start waits behind fewer unsent pairs** (plan call 31, amended by the controller after
     the T8 review). The plan made a Start wait behind any unsent pair of its bout. Built, it
     waits only behind an unsent pair that names `replaces` ("Enter again"), the only pair the
     server refuses after a Start. A first pair and a skip make nothing wait: the server stores a
     first pair after the Start, and writes the skip's mark whatever the bout's status. So a door
     that keeps answering 5xx holds a Start only behind an "Enter again" pair.
   - **Every refused pair is Discard only** (call 17, after review pass 2; the T0 text said this
     of the second pair only). A Retry would put a refused pair back in the queue, and the
     tablet's "next" would follow it again while the TV follows the server's. The inbox's Retry
     and the bar's are refused for every `orders` row (`canSendAgain`), and so is a Retry through
     the store (`requeueRejectedEntry`), which also closes an older gap: a single-row Retry of a
     row `canSendAgain` refuses. `match_locked`, `event_results_frozen`, `FORBIDDEN` and
     `match_not_found` on a pair say "ask an organiser", not "enter them again".
   - **The bar's words** are one sentence true of both kinds of held row: "A change of fighter or
     the orders were not recorded. Open Review" (`pad.lice.entryRefused`), with no new count.
   - **"Enter again" on a pair still queued** (T10 review, the controller's option b). The plan
     named the pair the screen showed. Built, a kept pair (the server's) is named itself, and a
     pair still queued on this tablet passes on what it named: kept K, "Enter again", Q1 queued
     offline, "Enter again" on Q1, then Q2 names K, never Q1, which the server never held.
   - **The pair the tablet follows** prefers the kept pair, unless the queued one replaces it (T9
     review): a queued pair the server will refuse never decides a Reserve's written number
     (ruling 1178). A stored pair of another shape is none, never a throw.
   - **Call 8 covers both windows.** A member's row that goes between the door's check and the
     function's own read fails the call `orders_incomplete`; one that goes before the commit
     fails it 23503. In both, the door checks the rows again and calls once more when the check
     now clears a row; never more than two calls. The door takes `teams` and `skip` as null, as
     the pad sends them.
   - **The reveal's "Start" reads the pair at its tap** (T11 review I-1): place 1 comes from the
     pair the tablet follows then, never from the pair the screen showed, so a refused pair never
     puts Fighters on; with no pair left, nothing is pressed and the tablet says "Not saved on
     this tablet. Tap it again." (the reveal's "Start" and the clock's Start alike; closing
     review). A later read refreshes or closes the reveal, and a step's own read after its
     Confirm goes the same way (closing review): after blue's Confirm, a kept pair found in place
     of the pair just queued is shown with the "already entered" words, and a queued pair whose
     teams no longer match the bout closes the dialog.
   - **Every button of a step but Close ignores a tap for 500 ms** after its step appears (the
     controller's call after the T11 review, widened in the closing fix wave): the main button
     sits last, so a double tap or a second Enter acted on the next step, and a double tap on
     "Enter again" landed on "Start without orders". The time is the page's clock
     (`performance.now()`), which a clock correction does not move, and a held key's repeats are
     ignored. The browser spec also found that one Enter on "Next" confirmed the second Order
     unseen (React reused the button node); the footer is keyed by step.
   - **At a round break the TV names place 1** (the controller's call after closing review 3).
     The plan's "next" was the next change's proposal. At a round break of a team with an Order,
     "Start round N" puts place 1 on with nobody asked (ruling 1256), so the TV's "next" names
     place 1 (`placeOneOf`), unless she is on already.
   - **The TV's pair wraps** (the controller's call after the T12 screenshots). The plan cut each
     team's line on one line, as ruling 1304 cuts the running board's: ordinary full names then
     showed 3 of 5. On the idle board each name stays whole and the lines wrap at the
     separators: six lines per team at 1080p; four, the last cut with "…", on a screen under
     1000 px high. The running board keeps the one-line cut.
   - **The public page polls a hidden bout** (T12-T14 review I-1): the anonymous channel carries
     no row of a bout hidden from the public, so a club member's page polls the orders door at the
     page's fallback cadence, as `bout-poll.ts` does (ruling 92).
   - **No place numerals on the public list** (the controller's call): "2. Fighter 3" mixed a
     place and a number. The lines' order is the sequence; the list keeps `role="list"`.
   - **The archive's uuid choice is one field** (`clientUuid: 'fresh' | 'pair'`), not a second
     option beside `freshClientUuid`, so a table cannot ask for both.
   - **The organiser's line** is under `organizer.matchDetail`: no `organizer.matches` namespace
     exists. The archive's table label is two more words (`organizer.archive.tables.matchOrders`).
   - **A pair lists its teams by team id**, not red first: the door reads by bout id and knows no
     colour. Every reader finds a team by its id (`orderOf`); the TV and the public page place
     each list by the bout's colours.
   - **A side cleared while an Order is entered closes the dialog** (no team to list). Both
     sides cleared at once hide the "Orders" button and close an open dialog (closing fix wave);
     the draft stays (named below).
   - **The probe** of the write is four files (`orders-write-probe.mjs`, `-kit`, `-race`,
     `-bounds`), and the both-or-none case uses a probe-only CHECK inside the rolled-back
     transaction, so a valid pair fails on its second team. Spec 57 has two helper files; its
     step 7 uses a semi-final and a final (a bracket of four has no quarter-final).

   **Named, not fixed** (each display only or a skew of a deploy; no score and no stamp follows
   from any):
   - An old pad on a blind bout asks "Who starts?" openly, and can start a bout whose Orders
     another tablet declared; its line-ups are the truth. A TV of before slice 5 shows "next" in
     the Slot order until it reloads.
   - After "Enter again" the TV and the public page keep the old pair until the new one lands. A
     second tablet's open dialog closes at its next bout read, not live.
   - The skip mark stays after a reset and after a later pair: it records that a Start happened
     without orders. A skip that lands on a locked bout is held `match_locked`, Discard only, and
     its mark is lost. A skip that lands on a completed bout is taken: it writes the bout row
     once, which restarts that bout's auto-lock wait once and moves the League's "last changed"
     time of its Tournament once.
   - A half Order entered during a drill is entered again after the drill. With two tabs open
     during a drill, the tab that did not start the drill reads the other's draft as dead (each
     tab keeps its own drill end, older than this slice): it deletes or overwrites that draft.
   - A re-fill that clears a side and fills the same team back reaches a tablet at its next bout
     read; a Start tapped before that read writes place 1 from the voided pair. The line-ups stay
     the truth.
   - "Enter again" on a pair the server holds, then "Start without orders": the server's pair
     stays live, and the tablet follows it again once its draft is gone. "Enter again" while a
     queued pair's answer is in flight ends on the pair the server holds: the draft names the
     older pair, the answer lands, the entry closes with "already entered", and the official
     enters again from there.
   - A read that lands after another tablet's commit but before this tablet's send answer writes
     nothing: this tablet keeps its own pair, voided on the server, until its next read. A
     proposal or a Reserve's number may follow it until then.
   - A server that keeps answering 5xx on the orders door holds a Start only behind an "Enter
     again" pair. With such a door, a first pair can land after the bout is locked: it is held
     `match_locked`, and the TV never shows that bout's pair.
   - A draft that cannot be read at the Start loses its skip mark: the Start goes, and the line
     names the bout only.
   - Both sides of a bout cleared: the button and the dialog go, but the draft stays until a
     later read with teams or `forgetBout`.
   - A skip taken while its Start is refused (closing review 2): the skip row and the Start row
     are judged apart, so a Start refused `clock_press_too_old` and discarded leaves the mark,
     and a bout later started with orders shows "Started without declared orders".
   - Every bout of Fighters keeps an `orders/<id>` row on the tablet that holds `null`.
   - One Person on two numbers through two rows (a retired row and a live one, from a stale
     roster): the function checks named rows distinct, not Persons. The pad lists live members
     only, so only a stale tablet can send it.
   - The public page's hidden-bout poll also runs with a dead socket beside the fallback poll,
     and keeps going while the bout runs (club members on hidden bouts only).
   - For the operator, older than the track: `anon` can read `by_user_id` and `staff_account_id`
     on `match_lineups`, `match_protests` and `match_orders` (internal ids, no names); a column
     projection would be its own slice. The read rules of these tables do not read `event_kind`,
     so a test Event's published rows answer `anon` through PostgREST where the API's pages hide
     them.
   - The idle hall-TV board fails axe contrast at 720p, older than slice 5 (known deviation D43);
     `tests/a11y/tv-declared-orders.spec.ts` scans the pair's lines only.

   Its tasks, in order, all done, each with its review fixups:
   - T0: the rulings (1252-1257, 1306), the word "Order" and this list.
   - T1: a team Match's declared orders, the skip mark and the blind line-up switch (migration
     0301).
   - T2: the declared orders join the archive; a reset keeps them (ruling 1306).
   - T3: the blind line-up switch of a team Tournament.
   - T4: the orders door, POST and GET `matches/:id/orders`.
   - T5: the summary and the TV payload carry the switch and the declared pair.
   - T6: "next" and a Reserve's number follow the declared order.
   - T7: the pad reads the switch and keeps the declared pair.
   - T8: the eighth kind of queued row, the declared orders, sent and held in Review (ruling 1255).
   - T9: the tablet's "next" and a Reserve's number read the declared order.
   - T10: the half order stays on the tablet, hidden (ruling 1254).
   - T11: the blind entry at the Start, the reveal, "Enter again" and "Start without orders"
     (rulings 1252, 1253, 1256, 1257).
   - T12: the TV shows the declared pair before the Start.
   - T13: the public bout page reveals the declared pair.
   - T14: "Started without declared orders" on the organiser's bout page.
   - T15: the end-to-end cases, on the isolated stack.
   - T16: close.

   Two decisions of the plan, not rulings: a refused pair, held in Review, offers Discard only and
   holds nothing of the bout (its cure is to enter the Orders again; built, every refused pair,
   above); and an official who closes "Who starts?" after "Start without orders" records nothing,
   so the captain may still come.

6. **Series of duels.** Own short design first. Expected to reuse best-of-N rounds: one duel is one
   round with a fixed slot per side.

   Two pull requests (ruling 1311): 6a, the engine, the database and the API; then 6b, the pad,
   the screens and the end-to-end cases. The controller marks each one ready and merges it, with a
   merge commit, once CI and CodeQL are green. No screen can turn duels on before 6b's B11: the
   tablets must be deployed first.

   6a's tasks, in order:
   - T0: the rulings (1238-1245, 1308-1310), the word "Duel" and this list.
   - T1: the duels key in the match format, closed to every door.
   - T2: the series plan; duels are fought all, stopped when decided, or extended by the extra
     duel (rulings 1238, 1240, 1241).
   - T3: the duels key in the rules lock.
   - T4: duels refuse a swap rule, best-of and an individual Tournament.
   - T5: the duel of a line-up row (migration 0302).
   - T6: the "Duel lost" door; a lost duel is closed by the official (rulings 1243, 1310).
   - T7: the pair of a duel, and the card ladder per Fighter (ruling 1244).
   - T8: a duel bout's points, in the Pool standings and on the team page.
   - T9: the TV payload and "who scored" carry the duels.
   - T10: close 6a.

   **6a is BUILT** (rulings 1238-1245, 1308-1310, 1312), 2026-12-05, branch
   `feat/team-tournaments`, from "docs(team): slice 6's rulings in the design, the word duel, and
   the slice's task list" to the commit that wrote this line, migration 0302. `docs/ARCHITECTURE.md`
   §5.2 (`match_lineups.duel`), §7.3 and §7.4 ("A series of duels") say what the code does. No
   screen turns duels on: the Tournament's door does not take the key until 6b's B11. What shipped
   differs from the plan in these places:
   - **Two size fixes, P1 and P2, between T3 and T4.** The rules-lock code left the root barrel of
     `@myclash/types` for its own subpaths (a build check guards it), and the rules-lock words left
     the public and pad dictionaries (a test fails on a client reader of them). Together they took
     about 5 KB gzip off every public page and every pad page, which the slice's words needed.
   - **Ruling 1312 replaced the plan's fixed gate set**: each commit runs only the gates its diff
     can break (`gates-select.sh`, now in the `myclash-gates` skill); the full chain runs at the
     checkpoints.
   - **The controller's calls, as the plan made them**: a bracket stops once the lead cannot be
     caught, so a drawn duel can decide (call 8); a club ruleset holds no duels (call 21); a forfeit
     at a break adds its score as a duel, except under `keep_current` (call 24); an override never
     enters the points, even while a duel is open (call 25; the closing review made the open duel
     follow it); the standings follow the Tournament's format (call 26).
   - **Calls made in review**:
     - A clinch on a duel with no winner takes the end reason of the last duel won (T2): Lyon 2–0
       after a drawn duel 3 at the doubles ceiling ends Lyon's, never `max_doubles`.
     - "Nobody" in a bracket's extra duel is refused, `duel_lost_both_extra`, unless the phase's
       chain holds a `draw` (T6). The plan had named it as a drawn bout the organiser settles. The
       refusal is asked after the bout's state, so a second press on a closed extra duel answers
       `bout_completed`.
     - `duelsRefusal` does not read the Swiss best-of (T4): no team bout is Swiss.
     - The first press wins (T6): the bout write of an "End round" or a "Duel lost" is filtered on
       the state it read, and the second press is asked every rule again.
     - An unstamped card in the extra duel is keyed `duel:<n>` whatever the team's seats (T10), as
       "who scored" shows no number there.
     - A team Tournament whose format holds duels is refused the change to individual,
       `duels_on_individual` (closing review). The change of kind writes no format, so the duels
       stayed stored before. The organiser removes the duels first.
   - **Named, not fixed**:
     - The advance writes the new round before the recompute puts the row at the new duel's score.
       A team page read in that moment counts the last duel twice (T8 review).
     - That moment can be stored (closing review). A whole-Match forfeit under `keep_current` that
       lands in it copies the last duel's score into the completed bout. The Pool standings and the
       team page then count the last duel twice. A failed recompute holds the moment open until the
       next hit.
     - A late "Duel lost" names a colour, not a team (closing review). A colour swap that lands
       before it gives the duel to the team the official named as lost. 6b's pad may send the team
       instead (B4).

   6b's tasks, in order (detailed after 6a merges):
   - B1: duel N's default Fighter, one owner for the pad and the TV (ruling 1242).
   - B2: "Who fights?" at every duel's Start (rulings 1243, 1308).
   - B3: "Wrong Fighter" at a halt in a running duel (ruling 1309).
   - B4: "Duel lost" and "Duel lost: no Fighter" (ruling 1310).
   - B5: the pad's series under the duel plan.
   - B6: the pad's card ladder per Fighter.
   - B7: the duel words on the tablet.
   - B8: the TV's duel pill, strip and "next".
   - B9: the public bout page lists every duel.
   - B10: the lists print duels won.
   - B11: the organiser turns duels on, the last code task (ruling 1245).
   - B12: the end-to-end cases, on the isolated stack.
   - B13: close slice 6.

   **6b is BUILT** (rulings 1238-1245, 1308-1310, 1312-1314), 2026-12-08, branch
   `feat/team-tournaments`, from "feat(types): one plan of a bout for the pad and the screens" to
   the commit that wrote this line, migration 0303. `docs/ARCHITECTURE.md` §7.3, §7.4 ("A series
   of duels"), §9.2 and §10.2 ("A series of duels on the tablet and the TV") say what the code
   does; `docs/design/web-staff.md` the look of "Who fights?", "Wrong Fighter" and "Duel lost".
   What shipped differs from the list above in these places:
   - **19 commits, not 13.** B1, B2, B10 and B11 were each split in one concern per commit (call
     41): B1a (one plan of a bout on every screen, `boutPlanOf`) and B1b (the default Fighter);
     B2a (a line-up row carries its duel) and B2b (the dialog); B10a, B10b, B10c and B10d (the
     view, the API's lists, their screens, a person's pages); B11a (the seats warning) and B11b
     (the switch, still the last code task).
   - **One migration, not none** (call 43): 0303 re-creates the admin Pool view
     (`vw_tournament_query_matches`) with each bout's round wins, so the Pool tab can print duels
     won.
   - **One rule for every screen that shows a duel bout** (call 44): a running duel bout shows the
     running duel's points and the pill "Duel 2 of 3 · 1–0"; a finished one, and every list that
     is not live, its duels won. Its owners (`boardOf`, `liveBoardOf`) sit on their own subpath,
     `@myclash/types/screen-board`, apart from the server's sums: beside them they had put about
     220 B gzip of server code on every public page.
   - **The controller's calls made while 6b was detailed and reviewed**: the pad reads a series
     of duels from the bout's own copy only (call 42); a duel bout read with no phase fights every
     duel and opens no extra duel (call 45); a duel number with no member goes to a Reserve who has
     not fought, else the first seat whose holder has not fought (call 46); an empty seat of a
     named team is offered only in its own duel and the extra duel (call 47); a late "Duel lost"
     still names a colour, not a team (call 32: every queued row names a colour).
   - **A gap of the plan, closed**: the archive's rankings counted a duel bout's last duel; they
     now add its points by the standings' owner, `boutPoints` (B10d).
   - **Fixed on the way, older than 6b**: a referee's history named a team bout's sides
     "Unknown" with no winner (B11b); some of a person's page reads were not read in pieces and
     dropped their errors (B11b, B12).
   - **Calls made in review**: a stored series is read through a typed guard on the Teams screen,
     so a hand-edited archive cannot crash it (`teamDuelsOf`, B12); a part of a series saved onto a
     format that holds none answers 409 "changed since read", worded on the screen (B12); a running
     bout locks the duels as a completed one does (B12); the pad's series verdict has one owner,
     asked by the view and by the screen's memory (`seriesVerdict`, B13); the seats warning keeps
     its empty live region in the page, so its first line is announced (B13); no length hint for
     one duel (`t()` has no plurals).
   - **Named, not fixed** (beside the slice's list in the plan):
     - Confirm in "Who fights?" writes the pick, then the Start, in two transactions after the
       picker closes. A reload in those few milliseconds, while the break is still on screen, can
       lose the tap; nothing the screen showed as done is lost. Older than 6b (ruling 1186). One
       transaction for both would close it.
     - A tablet with no copy of a duel bout's rules shows it as a best-of of the duel count until
       a read brings the copy (call 42). The server decides every press.
     - A member marked "fought" by a read that lands while the picker is open can still be
       confirmed, and the server takes it (call 14). Two tablets on one duel bout: the pair is the
       last line-up turn, the duel's result the first press (ruling 1279).
     - The TV strip shows the last three duels (call 33); the public bout page lists the duels of
       a completed bout only (call 35).
     - The assistant reads a duel bout's last duel as its score (it reads `red_score` from the
       view; the round wins are there since 0303).
     - Duels in HEMA Ratings (ruling 1245: after the first live test).

7. **Composition rules.** Own design first; each rule needs a ruling. The screens call them "Team
   rules" (`docs/HIERARCHY.md`).

   Three parts, three pull requests (rulings 1218, 1225, 1317): 7a, sizes, Reserves, Clubs,
   ratings and the accepted team; then 7b, women; then 7c, a weapon label per seat. Each part goes
   to a new draft pull request. 7b and 7c are detailed at their own base, after 7a merges.

   7a's tasks, in order:
   - T0: the rulings (1218-1225, 1315-1319), the words Team rule and Accepted team, and this list.
   - T1: the team rules list and its one reader, `@myclash/types/team-rules`.
   - T2: migration 0304: team rules on the Tournament, two closed tables, the roster write that
     freezes ratings and keeps acceptances, and the refresh write; erasure deletes the frozen
     ratings (rulings 1220, 1223).
   - T3: the evaluator, one judge per kind, and the Zod schema of the list (rulings 1221, 1222,
     1315, 1316).
   - T4: the Teams list judges each team.
   - T5: the Tournament takes its team rules.
   - T6: the members write and the create judge the roster; ratings are frozen in the same call;
     an acceptance rides with the save (rulings 1219, 1220, 1223).
   - T7: "Accept as it is" on a team (ruling 1220).
   - T8: "Refresh ratings" (ruling 1223).
   - T9: the "Team rules" tab in the Tournament settings, and the line that names the teams a
     settings save breaks.
   - T10: the Teams screen shows each team's verdict, and "Refresh ratings".
   - T11: a refused save says why and offers "Save and accept"; "Accept as it is" on a row.
   - T12: the readiness row "Team rules" (ruling 1219).
   - T13: the Pools and bracket pages name the teams that break a rule (ruling 1219).
   - T14: the drafts name the teams that break a rule (ruling 1219).
   - T15: team rules end to end, on the isolated stack; the offline set again.
   - T16: close 7a.

   **7a is BUILT** (rulings 1218-1223, 1315, 1316), 2026-12-09, branch `feat/team-tournaments`,
   from "docs(team): slice 7's rulings in the design, the words team rule and accepted team, the
   task list" to the commit that wrote this line, migration 0304. `docs/ARCHITECTURE.md` §5.2
   ("Team rules"), §7.4 and §11quinquies.1 say what the code does; `docs/design/web-admin.md` the
   look of the Team rules tab, the chips and the dialog. What shipped differs from the plan in
   these places:
   - **A side fix, P1, between T4 and T5.** The error page of each app (`app/global-error.tsx`)
     imported the root of `@myclash/i18n`. So every app's dictionary, EN and FR, loaded on every
     page: about 188 KB gzip on each public page and 235 KB on each pad page. The budget did not
     weigh that chunk. Now each error page loads its own words, the budget weighs the error page's
     chunks, and a check refuses a value import of the root in a client module
     (`scripts/lib/i18n-root-in-client.mjs`). So 7a edits web-public and web-staff after all:
     their error pages, and three public modules that now import `@myclash/i18n/runtime`. The
     budgets were then measured again (gzip, every page): web-public 370,464, web-staff 335,234,
     web-admin 492,880. At the close: web-public 370,460, web-staff 335,233 (chunk noise; no
     organiser word in their chunks), web-admin 495,414 of 512,000.
   - **The controller's calls of review pass 3, as the plan made them**: "Refresh ratings" writes
     through one database function that writes only members still on their team (call 37); the
     five chips use the existing `StatusBadge` tones (call 38); the refusal of a default size
     outside the size rule names the way out on each tab (call 39); the bounds have one owner,
     `TEAM_RULE_BOUNDS`, and a refused bound is never the server's English (call 40); the Teams
     list's wire test runs the real service (call 41).
   - **Call 42, made in the T8 review: "no snapshot" is "ratings not read", on both doors.** The
     plan had named it: before the first HEMA Ratings sync of a stack, a save froze every member
     "unrated". The review found that "Refresh ratings" then wrote "unrated" over every frozen
     rating, answered success, and could not be undone after the draw. Now the refresh answers
     409 `hema_ratings_not_synced`, and a save writes no rating and says `ratingsNotRead`. The
     named item is closed. The end-to-end story seeds a snapshot (`E2E_HEMA_SNAPSHOT`,
     `tests/e2e/README.md`).
   - **Calls made in the task reviews**:
     - The force delete's release locks the Person's teams `for update`, in id order, then
       deletes her frozen ratings in its own transaction (T2, T3). A step that failed between the
       release and the Person delete left a rating of a Person on no team, and a Tournament
       archive taken then could not be restored.
     - An acceptance that still holds is not written again, on both doors: no row, no audit line
       (T7).
     - The settings page of an individual Tournament reads no team list after a save (T9).
     - "Save and accept" goes away at any edit of the dialog's form (T11): an acceptance is sent
       only for the roster whose findings the organiser saw. "Accept as it is" sends the kinds
       the API marks `acceptable` and not yet accepted.
     - The readiness row reads `team_rules` with the Event's Tournament rows and adds no read; it
       is omitted for a Tournament with no team (T12).
     - The drafts read `team_rules` with the Tournament rows the draft reader already reads: no
       read more for any draft, individual or team (T14). The MCP server is version 1.5.0.
     - A Basics save always sends the default size, so a stored default size outside the size
       rule refuses a Basics save of the name too; the words name the way out (T5, accepted).
   - **Calls of the closing review** (2026-12-09):
     - Call 43: one Tournament read stays on the Teams list and one on a roster save, also with
       no rule: the rules must be read to know there are none (Call 17 as designed). The roster
       save's second read, for its answer, is gone: the answer is judged on the check's own read.
     - Call 44: a team Tournament with no rule gets no `teamsBreakingRules` key in the drafts and
       the MCP answer (amends Call 25). An absent key means "no rule"; `[]` means "rules exist and
       every team meets them".
     - Call 45: both accept doors write the same audit line, "Save and accept" on the roster save
       and "Accept as it is", through one helper, `{ team, kinds }`, best effort, no person.
   - **Each task's review fixes landed as `fixup!` commits of that task.**
   - **Named, not fixed** (beside the plan's list):
     - When the judgement after "Refresh ratings" fails once the database call has committed, the
       route answers 500 though the ratings were written. A retry is harmless, but it answers
       `acceptedMoved: []` (T8).
     - The reads 7a adds, accepted (T9, T10, Call 43). The Teams list reads the Tournament once,
       and so does a roster save, with no rule too. Each taken settings save reads the
       Tournament again for the page header, on any Tournament, individual too. On a team
       Tournament, the line that names the teams a save now breaks (`TeamsNowBreaking`) reads it
       once more. Only a Tournament with a rule then reads its Teams list.
     - A failed read of the rosters, ratings or acceptances fails the whole readiness panel, as
       its other reads do (closing review).
     - The shared editor check answers a deleted Tournament with a 404 whose English line holds
       its id, on every Tournament route; older than 7a. The Teams screen words a 404 of "Refresh
       ratings" and "Accept as it is" by its status (closing review).
     - A force delete, a save on a team of another Tournament and a refresh, within the same
       milliseconds, can put a deleted rating back (0304's header).
     - The rules ride in the public Tournament JSON; they name no person.
     - A rating rule added after the draw, and a HEMA Ratings outage at a save after the draw,
       leave members "Missing data": "Refresh ratings" is refused then, and the organiser accepts.

   7b's tasks (rulings 1224, 1265, 1318, 1319, 1322-1327), detailed at `1f14732fd`; two
   migrations, 0305 and 0306 (Call 46):
   - B1: 7b's words and task list; the privacy text drafted as a spec for the operator.
   - B2: migration 0305, gender is one of three values; one owner of the spellings; every writer
     and the archive restore send one (rulings 1323, 1326, 1327).
   - B3: the gender field on the Person form; the super admin's card words the value (rulings
     1324, 1325).
   - B4: the Fighter sets her gender on her profile, hidden from the public by default (ruling
     1318).
   - B5: migration 0306, the women rule, its judge, the gender read through a claimed link, its
     block and its words (ruling 1319).
   - B6: a women finding only for the organisers (Call 12).
   - B7: the privacy text published and its version bumped (ruling 1265), once the operator
     approves the text.
   - B8: 7b end to end, the offline set, close 7b.

   **7b is BUILT** (rulings 1224, 1265, 1318, 1319, 1322-1332), 2026-12-09, branch
   `feat/team-tournaments`, from "docs(team): 7b's words and task list; the privacy text drafted as
   a spec for the operator" to the commit that wrote this line, migrations 0305 and 0306. `docs/ARCHITECTURE.md` §5.2 ("Team rules": the women kind,
   the gender a women rule reads, C12), §11quinquies.1 ("Gender") and §12.8 (the gender cell) say
   what the code does; `docs/design/web-admin.md` the women block, the gender select and the
   withheld line; `docs/design/web-public.md` the Fighter's gender field. What shipped differs from
   the plan in these places:
   - **The operator's rulings of the review passes**: 1326 (a minted profile carries no gender,
     Call 58 rewritten) and 1327 (0305 clears every profile gender), then 1328 (the privacy text
     approved as written; B7 published it word for word, version 2026-12-09). In the closing fix
     wave, 1329: an organiser's "+ Create new club X" makes Club X unless a Club of the same name
     exists (trimmed, no case, no accents, and since 1330 each run of white space inside the name
     one space) or, since 1331, a Club whose abbreviation is exactly the typed text; a look-alike
     is another Club. The CSV import keeps its
     fuzzy match.
   - **Calls made in the task reviews**: the web-admin `GenderSelect` carries its own `aria-label`
     (B3); the hint names the platform team (B3, B4); the web-public form moved into
     `profile-form.ts` with its fill tested (B4); the women judge's gender read takes the Slot
     holders only (B7 fixup of B5); a women case of "Accept as it is" (B7 fixup of B5).
   - **The isolated stack, for spec 60 (B8).** The stack had no fighter accounts: two invented
     ones were made on it, each with a claimed profile and a club organisation of its own (the
     API's password login lets in only an account with an organiser role somewhere). Its public
     app called the API cross-origin, and the API's CORS allows GET, HEAD and POST only, so the
     profile save (a PATCH) failed there. The stack now serves `/api/v1` on the public host, as
     production does (`app.${DOMAIN}`). The development stack (`infra/docker-compose.dev.yml`)
     still points the public app at `api.myclash.localhost`: its profile save fails the same way
     (named).
   - **Each task's review fixes landed as `fixup!` commits of that task.**
   - **Named, not fixed** (beside the plan's list):
     - `FormField` gives its hint no id, so a screen reader does not read the Person dialog's
       gender hint (B3).
     - The public profile page never draws a gender, even one the Fighter shows (B4; older than
       7b).
     - A member below `editor` sees empty contact fields, now the gender too, in the Person
       dialog (Call 52; older than 7b).
     - Between 0305 and the new API's start, the old API refuses a free-text gender, and the old
       resolver can still copy an entry's value onto a profile it mints (Race 17). The operator's
       wipe and redeploy avoids both; an in-place deploy does not.
     - C12 hides the kind and the numbers, not the fact: the chip and the public Tournament list
       (its rules) let a member infer which rule breaks. Sharper under a rule equal to the number
       of seats ("3 women on 3 seats"): "Meets the rules" tells a scorekeeper that every Slot
       holder is recorded as a woman (B6 review m1).
     - A super admin's Global Profiles import with "overwrite" can replace a Fighter's own profile
       gender, never clear it: a file with no gender column, or a blank gender cell, leaves it as
       it is (FW7b A3). That is the operator's ruling 1332, not a limit: no import clears a
       gender, while a blank birth date, address or Club in the same row still clears. Merge
       records in the audit log keep the profile genders from before 7b until an account is
       erased.
     - A reverted Fighter merge leaves the source profile's gender on the surviving profile: the
       revert gives back the HEMA Ratings number only (0299).
     - The public hint under the Fighter's gender and the privacy text say the organisers "see"
       it. For a profile's value no organiser screen carries it; an organiser only infers it from
       a team rule's verdict. The words err toward disclosure, and the privacy text is approved
       (ruling 1328).
     - The "no extra read" checks of a Tournament with no women rule count `from()` calls, not
       `.rpc()` ones; 7b adds no `.rpc()` (counted by reading).
     - Ruling 1329's same-name test does not unfold ligatures as `unaccent` does ("Cœur" and
       "Coeur" make two Clubs), and it reads the five best rows of `find_club_by_name`: five or
       more Clubs tying at score 1.0 could push the same name out of them, and a second Club of
       that name is made.
     - The add dialog's Club field hides archived Clubs, but `find_club_by_name` does not filter
       them out: "+ Create new club X" beside an archived Club named X (or abbreviated X) puts the
       Person in that archived Club. Older than 7b: the fuzzy resolver did the same with any
       look-alike (re-review N3).

   7c's tasks (rulings 1225, 1317):
   - C1: the seat weapons list on the Tournament.
   - C2: the seat weapons in the Team rules tab and on the Teams screen.
   - C3: the label on "Who starts?" and "Who fights?".
   - C4: the label on the hall TV.
   - C5: 7c end to end, the offline set, close 7c.

   **7c is BUILT** (rulings 1225, 1317, 1334), 2026-12-10, branch `feat/team-tournaments`, from
   "feat(db, types, api): 0307, a weapon per seat on the tournament; one reader of the list" to the
   commit that wrote this line, migration 0307. `docs/ARCHITECTURE.md` §5.2 ("Seat weapons"),
   §7 ("A seat weapon changes no score"), §10 (the kept bout) and §10.2 (the TV's team lines) say
   what the code does; `docs/design/web-admin.md` the block and the Teams line,
   `docs/design/web-staff.md` the label in the picker and in the blind Order dialog,
   `docs/design/display-kiosk.md` the corner's line. What shipped differs from the plan in these
   places:
   - **Ruling 1334**, the operator's answer to the plan's one question: a label per number, as
     ruled. Each Fighter shows the label of the number he fights as, so one duel may show two
     weapons, and no help line says so.
   - **Six tasks, not five**: C5 ran the end-to-end spec and the offline set, and C6 closed 7c in
     the docs.
   - **A failed read of the weapon catalog is a scrubbed 500, never a 503** (C1): the pad reads a
     503 as offline. FightBook's `catalogWeapons` now calls the one match rule,
     `catalogWeaponNames`, and answers the same 500 where it threw a plain error. An empty list
     reads nothing (C1 review).
   - **`seatWeaponOf` is total over any first argument** (C4 review): it reads through
     `seatWeaponsOf`, because the tablet's kept copy is cast, not parsed.
   - **The pad reads a kept list through `seatWeaponsField`** (C3 review, hard rule 3): a damaged
     kept value shows no label; it no longer throws on every team bout screen offline.
   - **The Team rules tab** (C2 and its review): the number of pickers counts the stored list's
     length as well as the picks, so a picker no longer goes away when its stored number is set to
     None; the stored `{ form, seats }` is a state, not a ref (a ref read while rendering breaks
     React's rules); "Add a number" asks for a number, not a count of presses; the weapon warning
     of the tab reads the stored rules.
   - **The pad's look** (C3 review, then the closing fix wave): `WeaponMark` is a fixed column
     (`w-28 shrink-0 break-words`) in which a long name wraps, whole on screen, with no `title`: a
     touch tablet cannot hover to read a cut name. On a side whose list holds a label, a number
     with none draws the column empty, so the blind Order's selects line up. In the blind Order
     dialog the label sits beside "Number N" on an entry line and under it on the reveal, where a
     name too long for the line pushes both under it.
   - **The "no added read" tests pin their tables as literals** (C3 and C4 reviews), not as two
     runs of the changed code compared.
   - **Spec 61 measures a second hall TV**, a survivor bout with the label, "next" and "1 of 3
     out" in one corner: it fits a 1080p screen, with 5 px to spare.
   - **Each task's review fixes landed as `fixup!` commits of that task.**
   - **Named, not fixed** (beside the plan's list):
     - The hall TV's corner has 5 px left on a 1080p screen with short team names: one more quiet
       line would go past it.
     - The TV payload's raw `tournament` object carries the raw `seat_weapons` (C4 review). Nothing
       reads it; a reader uses the shaped `seatWeapons`.

   **Slice 7 is whole** (7a, 7b, 7c).

8. Later, each on request: a real "team is out" status with the automatic rules, Swiss and double
   elimination, personal statistics, bout alerts for members, captain sign-up and captain powers,
   and real scoring per weapon on a seat: each duel's ruleset, buttons and rating weapon (ruling
   1317).

   **The "team is out" status is BUILT in slice 8** (rulings 1337-1351, 1354, 1363-1367, 1369,
   1370; rulings 1352, 1353, 1355's bye part and 1356-1362 are withdrawn by 1364, so no bye is
   built; 1354 stands; 1368 is withdrawn by 1370; migration 0308). The organiser's hand is
   the only cause (ruling 1338): no automatic rule puts a team out, and the rules that follow the
   status are built (its unfought Pool Matches are forfeited, the bracket seeding gives its seat to
   a team still in, the counts leave it out). Decision 7 stays as the record of its time.
   `docs/ARCHITECTURE.md` §5.2, "A team can be out of its Tournament", says what the code does.
   What differs from the slice plan:
   - Ruling 1365 came during the build: an entrant out before the bracket phase was made gives its
     seat before one out since. It applies to Fighters and teams, on every seeding path of a
     single-elimination bracket. Ruling 1368 (leave an entrant out before the bracket out of a
     fill by rating, draw or seed) was withdrawn by 1370: on main that empty place is a `seed`
     side whose bout waits, not a bye, so no place is left empty by an out entrant.
   - Rulings 1366 and 1367 came during the build: the cap counts only the teams still in, and a
     Bring back while the Tournament is full is refused (`team_back_full`); the participants count
     and list leave an out team's members out. The drafts' "teams breaking a rule" line leaves an
     out team out, as the readiness row does (ruling 1347).
   - The "made the bracket" line of the overall Pool standings does not change: it counts every
     row, out entrants included. The plan's `qualificationCutIndex` is not built (named).
   - The MCP summary and `rank_fighters` still count every team, as they count every Fighter
     (named).
   - Each badge reads the status through `teamOutStatusOf`: an answer with no status, or a word
     the page does not know, draws no badge and never breaks the page.
   - Slice 9 closed the Generate window (ruling 1375): every writer of Pool bouts follows the out
     entrants after its write (`docs/ARCHITECTURE.md` §5.2).

The captain mark and the reserves' data land in slice 1c, with the names (ruling 973); a reserve
coming on lands in slice 2.

### Size estimate, in commits

An estimate, not a promise. Basis: one commit per single concern (hard rule 9), and what this repo
spent on comparable work, counted from `git log` on 2026-11-13: FightBook's four slices took 123
commits, Swiss took 148, best-of-N rounds took 62. Each figure below includes the plan, the review
fixes and the follow-up fixes, which were about a third of those totals.

| Slice                   | Commits                    | First thing it gives                                         |
| ----------------------- | -------------------------- | ------------------------------------------------------------ |
| 1a foundations          | about 20                   | Nothing visible. The base everything stands on.              |
| 1b Pools                | about 38                   | An organiser can create a team Tournament and run its Pools. |
| 1c rest of a Tournament | about 28                   | Bracket, final ranking, referee rule, privacy paths.         |
| 2 who is on             | about 32                   | "Who starts?", "Change fighter", reserves.                   |
| 3 swap rules            | about 32                   | The three swap modes and survivor.                           |
| 4 the team on show      | about 22                   | Team page, who scored, leg score, countdown.                 |
| 5 blind line-up         | about 18                   | The two orders revealed together.                            |
| **1a to 5**             | **about 190** (160 to 230) |                                                              |
| 6 series of duels       | 25 to 35                   | Not designed yet.                                            |
| 7 composition rules     | 20 to 40                   | Not designed yet; depends on which rules.                    |
| **Everything**          | **about 250** (210 to 300) |                                                              |

The 1b row is now two plans, 1b-1 and 1b-2 (ruling 974). Slice 1c also carries names, the captain
and the reserves (ruling 973). The numbers in this table are not re-estimated.

The first point where the feature can be tried at a live test event is the end of 1b-2, after about
60 commits.

### The ledger test (slice 1a)

It answers "has every place that reads a Match side been visited?".

- It scans apps, packages **and migrations** for every spelling of a side link: the column names,
  their camelCase forms, and the foreign-key embed names used in read strings
  (for example `apps/api/src/modules/staff/lice-matches.ts:32`, SQL such as
  `packages/db/migrations/0189_blow_value_stats_any_value.sql:82`, shared code such as
  `packages/ui/src/components/TVScoreboard.tsx:453`).
- About 410 files mention a side link today, tests included; about 200 are not tests. Each of
  those is listed with a verdict and its count of hits: "uses the side key", "individual only, on
  purpose" with the reason, or "not yet" with the slice that will visit it.
- A file that is not listed fails. A listed file whose count changed fails until someone re-reads
  it. "Not yet" is a ratchet, as in the route ledger
  (`apps/api/src/common/testing/route-authz-ledger.ts:25`): its size is pinned and may only shrink,
  to zero by the end of slice 1c.
- A second rule covers the failure the principal engineer named: in the apps, a value put into a
  `redSideId`, `blueSideId` or `winnerSideId` must come from `sideKey(…)` or from another side id.
  A raw `red_registration_id` there compiles, and gives a team a score of zero with no error.
- It is falsified by **adding** a new reader and seeing red, and the count of scanned files is
  pinned, so a scan that silently reads nothing cannot pass.
- It spans apps, packages and migrations, so it is a root gate with its four registrations
  (script, `ci.yml` step, `CI_GATES`, `CONTRIBUTING.md`).

## Critical files

- Vocabulary and decision: `docs/HIERARCHY.md`, `docs/ARCHITECTURE.md` (data model, §7.3),
  `docs/decisions/`.
- Schema: `packages/db/migrations/` (next number = max + 1).
- Engine: `packages/rules/src/domain.ts`, `packages/rules/src/match-format.ts`,
  `packages/rules/src/pad.ts`, `packages/rulesets/src/match-format.ts`,
  `packages/rulesets/src/content-hash.ts`, `packages/types/src/rules-change.ts`.
- API writers: `apps/api/src/modules/phases/phases.service.ts` (`generatePools`,
  `generateBracket`), `phases/bracket-advance.service.ts`, `pool-standings/compute-rows.ts`,
  `penalties/penalties.service.ts`, `matches/match-forfeits.service.ts`,
  `matches/scoring.service.ts`, `schedule/match-scheduler.ts`, `matches/dto/matches.dto.ts`
  (strict), `events/dto/events.dto.ts` (strict).
- Referee rule, two copies today: `apps/api/src/modules/referees/event-commitments.ts`
  (`fightersOf`) and `apps/web-admin/app/org/[slug]/events/[eventId]/schedule/referee-conflict-rows.ts`.
- Names on screens: `apps/api/src/modules/staff/staff.service.ts`, `staff/lice-matches.ts`, match
  summaries, `packages/ui/src/components/TVScoreboard.tsx`.
- Members as fighters: `apps/api/src/modules/persons/public-schedule.service.ts`,
  `apps/web-admin/app/org/[slug]/events/[eventId]/schedule/conflict-detection.ts`.
- People and privacy: `apps/api/src/common/auth/hidden-entrants.ts`,
  `registrations/assignments.service.ts`, `exports/archive.tables.ts`,
  `privacy/subject-export.service.ts`.
- Final ranking and League: `apps/api/src/modules/tournament-placement/tournament-placement.service.ts`,
  `apps/api/src/modules/leagues/leagues.service.ts`.
- Must NOT gain a team path (decision 7): `apps/api/src/modules/matches/fighter-status.service.ts`,
  migration `0240_fighter_status_settle.sql`. Must NOT change in its logic: the clock
  (`matches/clock.service.ts`, `matches/late-press.ts`, `packages/rules/src/clock.ts`). Its list
  of columns read from a bout (`BOUT_COLUMNS`, `clock.service.ts:156`) gains the team columns in
  slice 1b; that is a read list, not clock logic.
- Scorekeeper screen: `apps/web-staff/src/components/MatchView.tsx`, `ScoringCenterControls.tsx`,
  `ScoringColumn.tsx`, `MatchHeader.tsx`, `src/offline/db.ts`, `src/offline/sync.ts`,
  `src/offline/kept-bout.ts`, `src/offline/pending-events.ts`, `src/lib/time-up.ts`.
- Teams screen: `apps/web-admin/src/components/event-nav-groups.ts`, a new
  `events/[eventId]/teams/page.tsx`, `tournaments/_lib/tournament-colors.ts`, the Tournament logo
  upload as the model.
- Creator: `tournaments/new/_wizard/Step1Basics.tsx`, `Step2MatchFormat.tsx`,
  `tournaments/[tournamentId]/settings/_components/MatchFormatTab.tsx`,
  `tournaments/_shared/match-format-form.ts`.
- i18n: every new string in `en` and `fr` (hard rule 6).

## Left to the builder

- Exact column names, migration split, and RLS policy text.
- Where the side resolver lives and its exact shape.
- Whether "Who starts?" is a dialog or an inline step, within `DESIGN.md` and `docs/design/`.

## Open questions for the slice plans

- ~~Does a corrected Exchange keep its slot stamp, or can the correction change it? (slice 2)~~ It
  keeps it (ruling 1178).
- Does `pnpm db:cascade-probe` pick up new foreign keys by itself? UNVERIFIED; run it after the
  slice 1a migration and read its count.

## Verification

- **Hard rule 2.** The TF_v1 golden test stays green, byte for byte. Its fixture does not carry the
  renamed fields (checked: no "registration" in `packages/rulesets/test/fixtures/fal2026.json` nor
  in `tf_v1.fal2026.test.ts`), so the fixture is not edited.
- **The side-key rename (1a)** is one commit whose diff changes names and no value. The suites of
  `packages/rules`, `packages/rulesets`, `apps/api` and `apps/web-staff` pass before and after it.
- **Individual Tournaments unchanged.** After the rename, slices 1 to 3 edit no expectation in the
  existing suites for standings, Pool generation, bracket advance and scoring
  (`pool-standings/compute-rows.test.ts`, `phases/phases.service.test.ts`,
  `phases/bracket-advance.service.test.ts`, the scorekeeper suites). The check is a command:
  `git diff <rename-commit>..HEAD` on those files shows no changed assertion.
- **Each team branch has a falsifier.** Delete the branch, see its test go red, and compare the
  collected-test count with the baseline so a file that stopped loading is not read as a red.
  Named cases: a team card scores for one side only; two team Matches of different teams are
  scheduled side by side on two pistes; a named team member is refused as referee during their
  team's Match; a hidden draft team's member is not found by a public lookup; the referee board
  shows the notice for a team with an unnamed slot and does not show it for a team whose members
  are all named and known to the check.
- **A test over a database read asserts the read string**, so dropping a team column from it turns
  the test red.
- **Ruleset fingerprint.** A test proves the fingerprint of an individual ruleset is the same with
  the `teamSwap` field in the schema as without it.
- **Creator.** The wizard creates a team Tournament and a resumed draft keeps its kind. The trigger
  refuses a change of kind once an entrant exists, a Registration in a team Tournament, and a Team
  in an individual one. A team beyond "max teams" is refused.
- **Schema.** `pnpm db:migrations:replay`, then a read of the migrated schema that lists the nine
  checks and the trigger by name. A replay alone does not prove a CHECK landed.
- **Offline (hard rule 3).** The offline E2E suite stays green. New offline specs: slice 2, a
  line-up change made with no network reaches the server once, and a screen reloaded offline still
  shows who is on; slice 3, a swap cue fires with no network.
- **Slice 2.** A Match between a team with names and a team with no names asks "Who starts?" for
  the first side only and stamps a slot on that side only. A lost Start is still repaired when a
  line-up was written after it.
- **Slice 3.** Table-driven tests for "is a swap due": decision 4's timeline exactly, legs on
  points (5, 10, 15), survivor out by slots, survivor out at size × N for a team with no names.
- **Reserves (slice 2).** A reserve who comes on takes the leaving Fighter's number; in survivor
  the team's lives do not grow; the Exchanges before and after the change point at two persons.
- **Slice 4.** The team page of a draft Tournament answers "not found" to the public. "Who
  scored" for a known list of Exchanges gives the expected per-member table, and deleting the slot
  stamp from the read turns the test red.
- **Slice 5.** With blind line-up on, no request leaves the tablet between the entry of the first
  order and the entry of the second; the test asserts the sent requests, not the screen.
- **Gates.** The full chain through the `myclash-gates` skill before each push, with the i18n and
  API tests run directly and not through turbo. Large edited files re-point the complexity baseline.
- **Concurrent sessions.** `git log --oneline -1` before staging, `git fetch` before pushing,
  explicit paths only.

## Next

1. Slice 1a shipped on branch `feat/team-tournaments` (PR #109, merged with 1b and 1c-1 and
   1c-2a); its commits are named in the status line at the top, and its carry-over is listed
   under 1b and 1c in "Slices".
2. Slice 1b-1 is built on the same branch; what it left is listed under 1b-2 and 1c in "Slices".
3. Slice 1b-2, the Match runs, is built on the same branch; what it left is listed under 1c in
   "Slices". Slice 1b is finished.
4. Slice 1c is split in two (ruling 979). Slice 1c-1, the Tournament finishes, is built on the
   same branch and the same pull request #109; what it left is listed under 1c-2 in "Slices".
   Slice 1c-2, the team gets names, is built in two parts, 1c-2a and 1c-2b (ruling 1104). The
   commit that closed 1c-2b moved this design to `archive/specs/` (ruling 1104). 1c-2b merged in
   PR #112.
5. Slice 2, who is on, is built in two parts, 2a and 2b (ruling 1196), on the same branch: 2a
   merged in PR #115, then 2b in PR #116 (ruling 1278).
6. Slice 3 is built in two parts (ruling 1237): 3a, the swap rule and the cue, merged in PR #119;
   3b, survivor, in PR #120.
7. Slice 4 is built in two parts: 4a, the team page and who scored, merged in PR #121; 4b, the TV
   lines, merged in PR #122.
8. Slice 5, blind line-up, is built on the same branch in one part and is not merged yet.
9. Slices 6 to 8 keep their reasoning here; each gets its own plan and its own review before it is
   built.
10. No code before the operator says so.

## Review record

`myclash-plan-review`, 2026-11-13.

- Pass 1: 1 BLOCKER, 8 MAJOR, 5 MINOR, all folded into this text. The BLOCKER was the claim that a
  missed reader degrades safely; decision 6 was put to the operator again with the corrected facts
  and confirmed.
- Pass 2: 1 BLOCKER, `accepted-as-is` by the operator with a mitigation (rule 8 and unnamed
  Fighters, decision 11); 4 MINOR and 1 NIT, folded in.
- Pass 3: 0 BLOCKER, 0 MAJOR; 2 MINOR and 1 NIT, folded in. CONVERGED with open questions, listed
  above.
- **Not reviewed:** the seven extras of decision 12 were added after pass 3. Each is reviewed with
  the plan of its own slice.
