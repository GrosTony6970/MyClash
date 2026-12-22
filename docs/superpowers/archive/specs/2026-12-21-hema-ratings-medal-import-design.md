# Medals from HEMA Ratings: the Fighter picks what to import — design

Date: 2026-12-21. Status: **approved by the operator as written, 2026-12-22, "My calls"
included (ruling 1507).** Built on 2026-12-22; `docs/ARCHITECTURE.md` §11.1 and §11.2 say what
the code does now.
Repo state when written: `e7eb2c5d4` on `main`. An independent reader checked this draft against
the code; its answers are folded in.

Findings named C1, C2, C5 and C9 come from the operator's review of the oldest code (2026-12-21).
All four are about reading a HEMA Ratings rating for a Tournament's weapon.

## Context

A Fighter's MyClash profile shows medals from two sources: placements earned in Tournaments run in
MyClash, and "Imported medals" the Fighter types by hand (competition, year, rank, weapon). Typing
eight years of podiums is slow, so most profiles show few of them.

HEMA Ratings already holds the bouts. Each fighter page lists every fight with its Division, its
Stage ("Gold Medal Match", "Pools" …) and its Outcome. The operator asked whether MyClash can read
that and turn it into medals.

**It can.** Measured on two public fighter pages on 2026-12-21, with no JavaScript run:

- The "Match results" sections are collapsed on screen but present in the page's source. No click
  is needed.
- MyClash already downloads this same page for each tracked fighter
  (`fetchHemaRatingsProfile`, `apps/api/src/modules/hema-ratings/hema-ratings.service.ts:34`) and
  reads only the ratings table.
- Two pages, 2026-12-22: every section held as many fights as its title announces.

**The difficulty is the Stage column.** Each event's organiser types it freely. The same round is
written `Semifinals`, `Semifinal`, `semi Final`, `1/2` or `Final 1/2`. A first draft that read
"starts with Final" as a final took a lost quarter-final (`Final 1/4`) for a silver medal.

## What the operator decided (2026-12-21)

| Ruling | Story                                                                                                                                                        | What was decided                                                                                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1501   | A Fighter opens their profile and MyClash has found four medals on HEMA Ratings. They could appear on their own, or the Fighter could tick the ones to keep. | **The Fighter chooses what they import.** Nothing is written without their choice.                                                                                                                  |
| 1502   | (2026-12-22) Ana has no box for her own HEMA Ratings number; only a super admin or an organiser can set it.                                                  | **Add the box to the Fighter's own profile, with help on how to find the number on hemaratings.com.** Digits only; a number already on another profile gets the existing refusal, in `en` and `fr`. |
| 1503   | (2026-12-22) Ana lost her semi-final at an event that ran no bronze match.                                                                                   | **Show it, not ticked**, as a possible bronze with "Check this one" and a line that says the event lists no bronze match.                                                                           |
| 1504   | (2026-12-22) Ben's gold from a MyClash Tournament is also on HEMA Ratings.                                                                                   | **Show it, not ticked**, marked "may already count from MyClash", when the event name and year match one of his MyClash Events.                                                                     |
| 1505   | (2026-12-22) Reading bout results is a new use of the HEMA Ratings page.                                                                                     | **Permission: already agreed.** The operator has it, or judges none is needed.                                                                                                                      |
| 1506   | (2026-12-22) The medal save deletes, then writes; a failed write loses every medal.                                                                          | **Fix it in this track, as its own slice.**                                                                                                                                                         |

## Still open — the operator's rulings

None.

## Goals

- A Fighter with a HEMA Ratings number on their profile sees a list of the medals MyClash can read
  from their page, and adds the ones they choose to their imported medals.
- Each line says why MyClash proposes it: the stage text as the organiser wrote it, and the outcome.
- A medal MyClash is not sure about is shown as unsure, never as fact.
- The round reader is one function with a test built from real stage texts.

## Not in this design

- No medal is added without the Fighter's choice (the ruling).
- No bout history is stored. MyClash keeps only the medals the Fighter saves.
- No notice "a new medal is waiting for you".
- No fourth place: `fighter_manual_medals.rank` holds 1, 2 or 3.
- No statistics from HEMA Ratings bouts (win rate, opponents).
- No import by an organiser or a super admin for somebody else.
- Only finding C1 (the weapon link) is fixed here. C2, C5 and C9 (rulings 1508 to 1510) land in
  their own slice, after slice 1.

## Anti-goals (a failure even if it works)

- **A medal shown as checked or official.** A Fighter's HEMA Ratings number is self-declared: the
  first profile to claim a number keeps it (ruling 1270). A person could link another fighter's
  number and import that fighter's medals. Hand-typed medals are already unchecked, so the import
  gives no new power, but a "verified by HEMA Ratings" mark would turn a claim into a proof. An
  imported medal looks exactly like a typed one.
- **A wrong medal that arrives already ticked.** Only a stage text MyClash knows exactly may give a
  sure proposal (section 2).
- **An opponent's name leaving the parser.** The page names every opponent. MyClash needs none of
  them. They are not parsed into any object, not logged, not returned, not stored.
- **A real fighter's page as a test fixture.** The repo is public (hard rule 7). The fixture is
  written by hand in the page's shape, with invented people and events.
- **A second owner of the medal list.** The import feeds the existing editor and the existing save.

## Approaches

|                | Approach                                                                                                                                              | Trade-off                                                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A (chosen)** | **Read on demand.** The Fighter presses a button; the API reads their page once and answers with proposals. Nothing is kept but the medals they save. | One slow call (the page is 400–600 KB) at the moment of the press. No stored bout data, so nothing to erase later.                                                                                                                                         |
| B              | The daily sync stores every tracked fighter's results; proposals are ready at once and could drive a "new medal" notice.                              | Stores the bout history, opponents included, of every tracked fighter, for a feature most will use once. More data to protect and to erase. The daily job already fetches the page, so the load is the same, but the storage and the privacy cost are not. |
| C              | The browser reads hemaratings.com itself.                                                                                                             | Not possible: the site sends no cross-origin permission, and the parser would ship to every visitor.                                                                                                                                                       |

A is chosen because the ruling makes the Fighter's press the natural moment to read, and because it
keeps no personal data that the feature does not need. B stays possible later: it would reuse the
same parser.

## Design

### 1. The page reader — `apps/api/src/modules/hema-ratings/hema-ratings-results.ts` (new, pure)

`parseHemaRatingsResults(html): { entries: ResultEntry[]; counts: SectionCount[] }`

The page's markup, as read on 2026-12-21 (names invented here):

```html
<!-- a weapon section; its title ends with the count -->
… Mixed &amp; Men's Steel Longsword - 67 fights …

<div class="panel-group" id="accordion_tournament_0_2544." role="tablist">
  <div class="panel panel-default">
    <div class="panel-heading" role="tab" id="heading_tournament_0_2544" data-toggle="collapse" …>
      <h4 class="panel-title">
        <span class="event-title"
          ><i class="flag-icon flag-icon-fr" title="France"></i> October 2025 - Open de Test
          2025</span
        >
      </h4>
    </div>
    <div
      id="collapse_tournament_0_2544"
      class="panel-collapse collapse rating-history …"
      role="tabpanel"
    >
      <div>
        <h4><a href="/events/details/2544/">Open de Test 2025</a></h4>
        <table class="table table-striped searchTable">
          <thead>
            <tr>
              <th>Division</th>
              <th>Stage</th>
              <th>Opponent</th>
              <th>Outcome</th>
              <th>Opponent rating</th>
              <th>Win chance</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Mixed Steel Longsword</td>
              <td>Gold Medal Match</td>
              <td>
                <i class="flag-icon flag-icon-fr" title="France"></i>
                <a href="/fighters/details/1/">Invented Opponent</a>
              </td>
              <td>LOSS</td>
              <td>1567.09</td>
              <td>43%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</div>
```

- The heading id is `heading_tournament_<section>_<eventId>`. Its text is
  `<Month YYYY> - <event name>`.
- The Stage text sits on its own line inside the `<td>`. The Outcome is `WIN`, `LOSS` or `DRAW`.
- Read on 2026-12-22: a bout can also end in `DOUBLE LOSS`; accents are numeric entities (`&#233;`);
  a table can have a seventh column with no title (a video link). The columns are found by their
  titles.
- An opponent with no rating reads `Unrated` and has an empty win chance.
- One event can appear under two weapon sections.
- The last section can be `Non-rated results`: one table, Division | Event | Stage | Opponent |
  Outcome, where the event reads `<name> (May 2016)` with no number. Its rows are read like the
  others.
- Some pages open with tables of selected bouts (`heading_patreon_…`). They are copies of bouts
  listed below, and are not read.

One `ResultEntry` per event and Division:

```ts
interface ResultEntry {
  eventId: string; // HEMA Ratings' event number; in the non-rated table, the event's text
  eventName: string;
  year: number;
  division: string; // as written: "Mixed Steel Longsword"
  fights: Array<{ stage: string; outcome: 'WIN' | 'LOSS' | 'DRAW' }>;
}
```

`DRAW` is a bout nobody won: `DOUBLE LOSS` and an outcome MyClash does not know read so too. A table
with a row that does not fit its column titles gives no entry. A bout whose stage is too long to read
keeps an empty stage and is not counted as parsed. In a cell, the tags go first and the entities are
decoded after, so a stage written `Final &lt;1/4&gt;` keeps its words.

The Opponent cell is stepped over. It is never captured.

**A count that must agree.** `counts` holds, per section, the number of fights parsed and the number
the section's title announces. When they differ, in either direction, the API logs a warning with
both numbers and still answers. No copy of a real page is kept: the fixture is written by hand from
the shape above.

`fetchHemaRatingsProfile` is split so one function owns the download
(`fetchHemaRatingsDetailHtml(id)`, same User-Agent, same 30-second limit) and the two parsers read
its answer.

### 2. The round reader — `medal-stage.ts`, beside it

`classifyStage(text): { kind: StageKind; known: boolean }`, where `StageKind` is
`'final' | 'bronze' | 'semi' | 'earlier' | 'pool' | 'consolation' | 'bracket' | 'unknown'`.

**Two ways to match, and they do not carry the same weight.**

- **Known:** the text, with case and spaces folded, is in the table below. `known` is true. A number
  that ends the text after a letter names the bout or the group (`Semifinal 2`, `Pool4`): the text is
  looked up as written first, then without it. Never for a final: `Final 16` is a round of 16.
- **A plain pool is known too:** one pool word ("pool", "poule", "group", "groupe", their plurals,
  "gruppe", "girone", "grupo", "grupa"), then "set" or "no" if the text has it, then exactly one number
  or one letter: `Poule 3`, `Poule A`, `Groupe B`, `Pool4`, `Pool Set 2`, `Pool No 3`. Nothing else: no
  fraction, no ordinal, no letter with a number, no second part, no dash. Any other text read as a pool
  is a pool not known: `Pool 1/2`, `Pool 1/4`, `Poule 8e`, `Pool R16`, `Pool S/F`.
- **Loose:** the text is not in the table but holds a word of one kind. `known` is false. A loose
  match can never give a sure medal.

The known texts are looked up first. For the loose words the order of the checks is the design:

1. **Consolation first.** `Consolation Semifinals`, `Consolation Bracket`: not the medal bracket.
   Loose words: "consolation", "loser", "placement", "repechage".
2. **Semi.** `Semifinals`, `Semifinal`, `semi Final`, `Semi-final`, `Semifinal 1`, `Semifinal 2`,
   `1/2`, `Final 1/2`. Loose: "semi", "demi", so `Poule demi-finale` is a semi-final.
3. **Earlier rounds.** `Quarterfinal`, `Quarterfinals`, `quarter Final`, `Quarter Finals`,
   `Quarterfinal 1` to `4`, `Eighth-Finals`, `Eighthfinal`, `Eighthfinal 1` to `8`,
   `Sixteenthfinal 1` to `16`, `Sixteenth Final`, `16th-finals`, `Final 16th`, `8th`, `16th`,
   `Top 8`, `Top 16`, `Top 32`, `Top 64`, `Best 16`, `Best 32`, `Best 64`, `Round of 64`, `1/4`,
   `Final 1/4`, `Final 1/8`, `1/8`, `1/16`, `1/8 FINAL`, `1/8 Final`, `1/4 FINAL`, `1/16 FINAL`,
   `1/16 Final`, `1/32 FINAL`, `1/16th Finals`, `1/8th Finals`.
   Loose: "quart", "eighth", "sixteenth", "huitième", "seizième".
4. **A fraction names the round wherever it stands:** loose `1/2` is a semi-final, `1/4` to `1/64` an
   earlier round. One exception, read before it: a pool word with no fraction in front of it
   (`Elimination pool 1/2`) is a pool. `1/2 Pool 1` is a semi-final.
5. **Pool.** `Pools`, `Pool`, `Pool 1`, `POOL 8`, `1 Pool`, `Pool 01`, `Pool Set 1`, `pool 7`, `Pool D`,
   `Pool4`, `Pool 28`, `Elimination Pool`, `Elimination pools`, `Final Pool`, `Finals pool`,
   `First phase pools`, `Second phase pools`, `Playoff pools`, `Big pools`, `Phase2.Pool1`, `Group 7`.
   Loose: "pool", "poule", "group". Pool is read before final, so `Final Pool` is a pool.
6. **Bronze.** `Bronze Medal Match`, `Bronze final`, `bronze Final`, `Third place`. Loose: "bronze",
   "petite finale", "small final", "3rd", "third", "3e", "3ème", "troisième" (`3rd/4th place`,
   `Match for 3rd`), but not before "round", "phase", "stage", "tour" or "elimination". It is read after the rounds: `3rd quarterfinal`, `3rd Semi Final` and
   `Bronze Pool` give their own round.
7. **Bracket with no round.** `Elimination Bracket`, `Elimination`, `Elimination round 1` to `5`.
   Loose: "elimination".
8. **Final.** `Gold Medal Match`, `Gold Match`, `Gold Final`, `Gold`, `Final`. Loose: "gold",
   "final", "finale", and only when every other word is one of "medal", "match", "bout", "fight",
   "grand", "big", "the". Any other word or number may name another round (`32nd finals`,
   `Pre-final`, `Final 5-6`, `Viertelfinale`), so the text is then unknown.
9. **Unknown.** Anything else, for example a bare `67`, `Round 1`, `Swiss competition 1` or an empty
   text.

The test is one table: every stage text above, with the kind and the `known` flag it must give. A
new text met later is one new row.

### 3. The medal rule — `medal-stage.ts`

`proposeMedal(entry): { rank: 1 | 2 | 3; sure: boolean; fight: { stage; outcome } } | null`; `fight` is
the bout the proposal rests on.

| What the entry holds                                                                           | Proposal                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Exactly one `final` fight, `WIN`                                                               | Gold; sure when the stage text is known and the bouts add up (below)                                                         |
| Exactly one `final` fight, `LOSS`                                                              | Silver; sure on the same terms                                                                                               |
| No final; exactly one `bronze` fight, `WIN`                                                    | Bronze; sure on the same terms                                                                                               |
| A medal of the three rows above whose bouts do not add up                                      | The same medal, **unsure**                                                                                                   |
| No final; a `bronze` fight, `LOSS`                                                             | Nothing (fourth place)                                                                                                       |
| No final, no bronze fight; a `semi` fight, `LOSS`                                              | Bronze, **unsure** (ruled 2026-12-22): not ticked, "The event lists no bronze match"                                         |
| One `final` fight, `WIN`, and `semi` fights with none won; no `bronze` fight                   | Bronze, **unsure** (ruling 1503). Met on a real page: that "Final" is probably the match for the third place                 |
| The same, but the `final` fight is a `LOSS`                                                    | Nothing (fourth place)                                                                                                       |
| One `final` fight, `WIN` or `LOSS`, `semi` fights with none won, and a `bronze` fight          | The `bronze` fight decides alone and the "Final" is ignored: one `WIN` gives bronze, **unsure**; anything else gives nothing |
| Several `bronze` fights; or `semi` fights not all lost, with no final and no bronze            | Nothing                                                                                                                      |
| A final or bronze fight that is a `DRAW`; or several `final` fights (a final played as a pool) | Nothing. No rank can be read; the Fighter types it                                                                           |
| A `semi` fight, `WIN`, and no final row                                                        | Nothing. The page is incomplete; the Fighter types it                                                                        |
| Only `bracket`, `unknown`, `pool`, `earlier` or `consolation` fights                           | Nothing                                                                                                                      |

**The bouts add up** when nothing beside the medal's own bout contradicts it:

- no `unknown` and no `consolation` fight in the entry, won or lost (`Halbfinale`, `Final 2`);
- no `pool` fight whose text is not known, won or lost: `Halbfinale Pool 1`, `Poule 8e` or `Pool 1/2`
  may be a round of the bracket. Only a text of the table or a plain pool (section 2) is known;
- every `earlier` and `bracket` fight is a `WIN`;
- for gold and silver, every `semi` fight is a `WIN` and there is no `bronze` fight;
- for bronze, no `semi` fight is a `WIN`. A lost semi-final is normal.

A known pool never matters, won or lost. In a double elimination a finalist may have lost a round: the medal is
then shown, unsure.

A missing proposal costs the Fighter one typed row. A wrong sure one puts a false medal on a public
profile. So every doubtful case gives nothing or an unsure line.

### 4. The weapon — one owned link, shared with the review's finding C1

A medal carries a weapon from the MyClash catalogue (`weapon_catalog`). HEMA Ratings names weapons
in two places, and they are not always the same word:

- the heading of the ratings table, which finding C1 reads: `Sidesword`, `Single Rapier`;
- the Division of a bout, which the import reads: `Mixed Steel Single Sidesword (Adult Open)`.

So one name per weapon is not enough. The link is a new column on `weapon_catalog`:
`hema_ratings_names TEXT[]`, every HEMA Ratings spelling of that weapon.

- **Seed, from what was read:** Longsword → `Longsword`; Sabre → `Sabre`; Rapier →
  `Single Rapier`; Rapier & Dagger → `Rapier and Dagger`; Sword & Buckler → `Sword and Buckler`;
  Sidesword → `Sidesword`, `Single Sidesword`. A weapon not seen on the two pages or in the repo's
  fixture starts empty.
- **The super admin's weapon editor gets the field**
  (`apps/api/src/modules/admin/weapons/weapons-admin.service.ts`), so a new spelling is one edit,
  not a migration.
- **Reading a Division:** drop `Mixed`, `Men's`, `Women's`, `Mixed & Men's`, `Steel`, `Synthetic`,
  `Nylon` and a trailing bracket such as `(Adult Open)`; compare what is left with every weapon's
  names, case and spaces folded.
- **Finding C1** reads the same column: a Tournament's weapon matches a rating row when the row's
  heading is one of the weapon's names. Today "Sword & Buckler" never matches "Sword and Buckler",
  so a draw by rating treats every Fighter as unrated.
- A Division that maps to nothing gives a proposal with no weapon. The Fighter picks the weapon in
  the list before they can add that line.

### 5. The door — `GET /api/v1/fighters/me/hema-ratings/medal-proposals`

In `fighters.controller.ts`, declared with the other `me/…` routes.

- **Who may call it:** a signed-in person, for their own profile only. The route takes no id and no
  number: it reads `hema_ratings_id` from the caller's own profile. `getClaimedUserId`
  (`fighters.controller.ts:62-74`) refuses an anonymous caller with 401.
- **No number on the profile:** a named 409, `hema_ratings_id_missing`, in the shape of
  `hema_ratings_id_taken` (`identity/hema-ratings-number.ts:25-28`).
- **A number that is not digits:** refused before any download.
- **The kill switch:** when `disable_hema_sync` is on, the door does not call HEMA Ratings, as the
  other person-triggered reads do. It answers a 503 with the code `hema_ratings_off`. That is an
  answer made on purpose, so it is not reported as a fault (ruling 340).
- **HEMA Ratings has no page for the number (it answers 404):** a named 409, `hema_ratings_no_page`.
  It is a mistyped number, not a fault, and the screen sends the Fighter to the number box.
- **HEMA Ratings does not answer, answers another error, or sends more than 10 MB:**
  `OperationalUnavailableException` (`common/operational-exception.ts:20`), so the sentence reaches
  the screen. A plain 5xx is scrubbed.
- **A page we cannot read is never "no medal found".** A fighter's page is known by its headings,
  "Ratings" and "Match results". With neither, or with results listed and no section title or no bout
  we can read, the door answers a 503 and logs one fixed sentence. That 503 has the code
  `hema_ratings_unreadable` and, unlike the kill switch's, is reported as a fault. With "Ratings" and
  no results, the Fighter has no bout: an empty list.
- **A bout may be missing:** when a section holds fewer bouts than its title announces, or its title
  gives no number we can read, no proposal of the page is sure.
- **Throttle:** per account, 5 calls an hour, with the named-throttler pattern of
  `common/throttling/throttler-options.ts:119-127`. It counts before the handler, so a refused call
  spends one of the five.
- **Answer:**

```ts
interface MedalProposal {
  key: string; // `${eventId}|${division}` — stable for the list
  competition: string; // the event name, cut to 200 characters
  year: number;
  rank: 1 | 2 | 3;
  weapon: string | null; // catalogue name, or null when the Division maps to nothing
  division: string; // as written on the page
  stage: string; // as written on the page
  outcome: 'WIN' | 'LOSS';
  sure: boolean;
  mayCountFromMyClash: boolean; // ruled 2026-12-22: shown, not ticked
}
```

Sorted by year, newest first. A proposal whose year is before 2000 or after this year is left out:
the medal table refuses it (`fighters.dto.ts:24-35`). The route writes nothing.

### 6. The screen — the "Imported medals" block of the Fighter's profile

`apps/web-public/app/profile/fighter/FighterProfileClient.tsx:877-985`.

```text
Imported medals
Add podiums from tournaments not run in the app.

[ Look on HEMA Ratings ]                      ← shown when the profile has a number
  (no number: one sentence that points to the new number box — slice 5)

┌ Medals found on HEMA Ratings ──────────────────────────────────────────┐
│ 2025                                                                    │
│ [x] 🥈 Open de Test 2025 · Longsword                                    │
│        Gold Medal Match — LOSS                                          │
│ [ ] 🥉 Coupe d'Essai 2025 · Sabre                       Check this one  │
│        Semifinals — LOSS. The event lists no bronze match.              │
│ 2024                                                                    │
│ [·] 🥇 Tournoi Fictif 2024 · Longsword         Already on your profile  │
│ [ ] 🥇 Trophée Inventé 2024 · [ choose a weapon ▾ ]                     │
│        Final — WIN                                                      │
│                                                                         │
│                                  [ Cancel ]   [ Add 1 medal ]           │
└─────────────────────────────────────────────────────────────────────────┘
```

- The list opens in the shared `Modal`.
- The screen knows the profile has a number from `profile.hema_ratings_id`. It does not read
  `dashboard.hemaRatings`, which is empty when the daily snapshot has no entry yet.
- **Sure** proposals start ticked. **Unsure** ones start not ticked and carry "Check this one".
- **Already on your profile.** A proposal equals a form row when the year, the rank, the weapon
  (by `weaponKey`) and the competition (case and accents folded) are the same. Copies are counted:
  with two equal proposals (gold in Women's Longsword and in Mixed Longsword at one event) and one
  equal row in the form, one proposal reads "Already on your profile" and the other can be ticked.
- "Add N medals" appends the ticked lines to the form's medal rows. **It saves nothing.** The
  Fighter can still edit or remove a row, and the existing Save sends the whole list as today.
- While the call runs the button shows a spinner and cannot be pressed twice. An empty answer says
  "No medal found on your HEMA Ratings page", not an empty box. A page MyClash could not read says so,
  and that she can still add her medals by hand: to try later would not help.
- Every string is a key in `en` and `fr` (hard rule 6). The stage text and the outcome are shown as
  the organiser wrote them: they are data, not interface text.

### 7. Docs

- `docs/ARCHITECTURE.md` §11.1: the pull also serves "medal proposals, on the Fighter's press, for
  their own number"; §11.2: nothing is stored; the weapon link.
- `myclash.md`, the Fighter's persona: one sentence.
- `docs/HIERARCHY.md`: no new noun. "Medal proposal" is a screen word only.

## Hazards in the code this design leans on

Found while reading.

- **Saving medals is delete-then-insert, in two calls**
  (`apps/api/src/modules/fighters/fighters.service.ts:1650-1669`). The delete's error is never
  read, and a failed insert after the delete loses every imported medal. An import makes the list
  longer and more valuable. The fix is one atomic write (ruled 2026-12-22: slice 6 of this track).
- **The profile form is save-whole.** A Fighter whose login lapsed mid-edit must get a refusal, not
  a silent save of a reduced copy. The import adds no new path here, but its screen test covers
  "add medals, then save" end to end.

## My calls (the operator did not rule on these — check them)

- The import adds rows to the form and the existing Save writes them. No new write route.
- The competition name is the event name alone. The Division's category ("Women's", "Mixed") is not
  stored. The Fighter can edit the text of a row before saving.
- No mark tells an imported medal from a typed one.
- A drawn final, a drawn bronze match and a final played as a pool give no proposal.
- A stage text MyClash does not know exactly never gives a ticked line.
- 5 calls an hour per account.
- The readers and the medal rule live in the API module. Only the API calls them.
- The weapon link is a list of names on `weapon_catalog`, editable by a super admin.
- The builder may read the operator's own HEMA Ratings page once, to settle the page's shape.

## Slices

One concern each, one commit each.

1. **The weapon link.** Migration `weapon_catalog.hema_ratings_names`, the super admin's field, and
   finding C1 fixed with it.
2. **The readers.** Page reader, round reader, medal rule, with the hand-made fixture. No route.
3. **The door.** The route, its refusals, its throttle, the kill switch.
4. **The screen.** The button, the list, the keys in `en` and `fr`.
5. **The Fighter's own number box**, with help on how to find the number on hemaratings.com:
   where it is on a fighter's page address (`/fighters/details/<number>/`), in `en` and `fr`.
6. **The medal write becomes atomic.**
7. **Docs**, and this file moves to the archive.

## Verification

Each line is a test that fails without the code (hard rule 10).

- **Round reader:** the table of every stage text of section 2, with its kind and its `known` flag.
  `Final 1/4` gives `earlier`. `Consolation Semifinals` gives `consolation`. `Final Pool` gives
  `pool`. `Losers Bracket Final` gives `consolation`.
- **Medal rule:** one case per row of the table in section 3. A lost `Final 1/4` proposes nothing.
  A won `Grand Final` (not in the table) proposes gold, **not sure**.
- **Page reader:** on the fixture, the entries match a hand-written list; the parsed count equals
  the count each section announces; **no string of the fixture's opponent names appears anywhere in
  the returned value.**
- **Weapon link:** `Mixed Steel Single Sidesword (Adult Open)` maps to Sidesword. A Tournament of
  "Sword & Buckler" finds a rating row headed "Sword and Buckler" (finding C1).
- **The door:** an anonymous call answers 401. A profile with no number answers
  `hema_ratings_id_missing`. A number `12/../x` is refused and nothing is downloaded. The route
  reads the caller's own number: the test asserts the id passed to the download. With
  `disable_hema_sync` on, nothing is downloaded. A failing download answers the marked 503. The
  throttle mark is on the handler.
- **The screen:** three proposals, two ticked, "Add 2 medals" → the form holds two new rows and the
  save payload carries them. An unsure proposal starts not ticked. Two equal proposals and one equal
  form row → exactly one can be ticked. A proposal with no weapon cannot be added until a weapon is
  chosen.
- **Live check, once, by the operator:** on their own profile, the list agrees with their page.
