# Ceremony Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** The table referee presents the two sides of a final, step by step, from the scoring pad, and
every TV of that bout shows it until the clock starts.

**Architecture:** The bout holds its step (`matches.presentation_step`), so the live link the TVs already
have carries it. One pure function says which bouts can be presented. A new API module answers what to show
of each side, once per bout. The TV's scenes live on a subpath of `packages/ui` and reach `TVScoreboard`
as a required prop, as the team lines do.

**Tech Stack:** PostgreSQL 17 (plain SQL migrations), NestJS 11 + Fastify, Zod, React 19.3, Next 16.5,
Tailwind 4, Vitest, Playwright (Chromium).

**Spec:** `docs/superpowers/specs/2026-12-26-ceremony-screen-design.md`. Read it first: its two tables of
rulings (1822 to 1845) are the rules, and this plan does not repeat them. The look is the mockup
`C:\Users\Tony\.claude\plans\motion-tools\ceremony-mockups\` (`ceremony-a-then-c.html`): its arrangement
and proportions, never its code.

## In plain words

Task 1 teaches the server what a presentation is: which bouts can have one, which step it is at, and that
the start of a bout ends it for good. Task 2 adds the small text: the Fighter writes it, the organiser can
replace or hide it, and the privacy policy says so. Task 3 collects the numbers that the screen shows.
Task 4 draws the four steps on the TV for two Fighters, and Task 5 for two teams. Task 6 gives the organiser
the setting and the table referee the button: from there the feature can be used. Task 7 updates the
documents and films the result for the operator.

After each task everything that exists today works as before. If the work stops after Task 5, nobody sees a
half-made feature, except the small text, which can be written but is not shown yet.

## Global Constraints

- One task = one commit, on `feat/motion-and-moments` in `.claude/worktrees/motion`. No push and no merge
  before the operator says so.
- Scripts and commit messages go through a file (`git commit -F file`). No heredoc. Stage explicit paths.
  `git log --oneline -1` before staging. Never touch the stash.
- Before Task 1: `git rebase origin/main`, `pnpm install`, `pnpm turbo run build --filter="./packages/*"`.
  After every edit of a package, build it before a consumer's typecheck or test: the apps read `dist`.
- Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`. The full chain runs once, before the
  merge. Run a gate directly, never through turbo's cache. Never two turbo builds side by side.
- A migration takes the next free number at the moment of its commit (`0357` and `0358` below are right on
  2026-12-26; fetch and check). Prove it with `pnpm db:migrations:replay`, then `pnpm db:review`.
- **Hard rule 3.** The scoring columns, the clock and the scoring presses do not change. No presentation
  press enters the pad's queue.
- **Hard rule 4.** No new table and no new policy. A new function is revoked from
  `public, anon, authenticated` and pins `search_path`.
- **Hard rule 6.** Every string in `en` and `fr`. TV words go in the group `tv` (`messages/{en,fr}/tv.ts`):
  the public app and the organisers' popup both load it, the pad does not. Pad words go in `pad`.
- **Weight.** The public app has about 825 bytes gzip left and ships its whole dictionary on every page. New
  public words: `tv.presentation.*` and the profile field, nothing else. `pnpm perf:bundle:build` then
  `pnpm perf:bundle` at the end of Tasks 2 and 4. Over budget: stop and tell the operator. Never raise it.
- **What the root barrel of `packages/ui` may hold:** `shownStepOf` (`src/utils/shown-step.ts`) and the slot's
  types, nothing else of this feature. `TVScoreboard` is reached from the root, so it cannot import from
  `src/presentation/`.
- **Exact values.** Steps 1 red, 2 blue, 3 both, 4 comparison. Text: 80 characters, no line break. Win rate
  from 10 counted bouts. No movement longer than 420 ms; a step has settled within 1200 ms. Settings:
  `off`, `finals` (default), `semis`, `quarters`.
- **Complexity gate:** 400 lines a file, 50 a function. These files are in the baseline and are over it:
  `events.service.ts`, `staff.service.ts`, `persons/page.tsx`, `FighterProfileClient.tsx`, `MatchView.tsx`,
  `TVScoreboard.tsx`. They take the lines of a call and its props, no logic. After each edit run
  `pnpm quality:complexity` and re-point by a targeted merge (the `myclash-gates` skill).
- A side's colour comes from `sideStyle` / `legibleOn`. Tokens only: no raw hex, no raw palette class.
- Mocks ignore `.select()` columns and `.rpc()` arguments: assert the string and the arguments.
- A fix's test goes red without the fix: remove it, watch, restore with `git restore`.
- No real person in a fixture: use the invented names of `tests/a11y/tv-stub.ts`.

## Review Focus

Five conditions the spec implies and that no task would meet by itself. Each has its test in the task named.

1. **The winner of the semi-final is corrected while the final is presented.** Another Fighter takes the
   side. The TV must show the new Fighter's numbers, never the new name over the old numbers. Task 4.
2. **The two reads of the TV land in the wrong order** (step 2's answer after step 3's). The TV must not go
   back a step. Task 4.
3. **A name that does not fit the mould:** one word of 26 letters, a Fighter with no first name, a name in
   Cyrillic. Nothing is cut and no line is empty. Task 4.
4. **The same person on both sides, or one side with a profile and the other without.** The screen works,
   and it shows no "they met" line. Task 3.
5. **The organiser turns the setting off while a final is on the screen.** The TV goes back to the
   scoreboard and the pad's control goes away at its next read. Tasks 1 and 4.

## File map

| File                                                                | Job                                                               | Task |
| ------------------------------------------------------------------- | ----------------------------------------------------------------- | ---- |
| `packages/db/migrations/0357_presentation_step.sql`                 | the setting, the step, the two triggers, `set_presentation_step`  | 1    |
| `scripts/db-presentation-probe.mjs`                                 | the database rules of the step, run on a real Postgres            | 1    |
| `packages/types/src/presentation.ts` (subpath `./presentation`)     | which bouts, the step's type, the wire shapes, the text's rule    | 1    |
| `apps/api/src/modules/presentation/presentation.module.ts`          | the new module; nothing imports it                                | 1    |
| `apps/api/src/modules/presentation/presentation.controller.ts`      | its routes                                                        | 1-3  |
| `apps/api/src/modules/presentation/presentation-step.service.ts`    | the press                                                         | 1    |
| `apps/api/src/modules/presentation/presentable-bout.ts`             | "can this row be presented", from a row as each read embeds it    | 1    |
| `packages/db/migrations/0358_presentation_text.sql`                 | the text on the profile and on the Event's Person, and in a merge | 2    |
| `apps/api/src/modules/presentation/presentation-texts.service.ts`   | the organiser's list and its three choices                        | 2    |
| `apps/web-admin/.../persons/_components/PresentationTextsPanel.tsx` | the organiser's list                                              | 2    |
| `apps/web-public/app/profile/fighter/PresentationTextField.tsx`     | the Fighter's field                                               | 2    |
| `apps/api/src/modules/presentation/presentation-content.service.ts` | the reads of `GET matches/:id/presentation`                       | 3    |
| `apps/api/src/modules/presentation/presentation-content.ts`         | its pure part: from rows to the answer                            | 3    |
| `packages/types/src/medal-count.ts` (subpath `./medal-count`)       | one count of medals, for the profile and the TV                   | 3    |
| `packages/ui/src/types/presentation-slot.ts`                        | types only: what `TVScoreboard` hands to the slot                 | 4    |
| `packages/ui/src/utils/shown-step.ts`                               | the step a TV draws; in the root barrel, a few lines              | 4    |
| `packages/ui/src/presentation/` (subpath `./presentation`)          | the scenes, the content's read, what moves                        | 4, 5 |
| `apps/web-staff/src/components/PresentationControl.tsx`             | the pad's control                                                 | 6    |
| `apps/web-staff/src/lib/presentation-press.ts`                      | its press                                                         | 6    |
| `apps/web-admin/.../settings/_components/PresentationField.tsx`     | the setting                                                       | 6    |

---

### Task 1: The step, and which bouts can be presented

**Files:**

- Create: `packages/db/migrations/0357_presentation_step.sql`, `packages/db/test/presentation-step.test.ts`
- Create: `packages/types/src/presentation.ts`, `packages/types/src/presentation.test.ts`; add the subpath
  to `packages/types/package.json`
- Create: `apps/api/src/modules/presentation/{presentation.module,presentation.controller,presentation-step.service,presentable-bout}.ts`
  and their tests; register the module in `app.module.ts`
- Modify: `apps/api/src/modules/events/dto/events.dto.ts` (`UpdateTournamentDto`),
  `events.service.ts` (`updateTournament`, beside `maxWaitlist`, line 3398)
- Modify: `apps/api/src/modules/staff/staff.service.ts` (`getMatchDisplayPayload` select and
  `mapDisplayMatch`; the public piste read), `apps/api/src/modules/matches/match-summaries.ts`
- Modify: `archive.tables.ts`, `archived-lock.routes.test.ts`, the generated client (`pnpm openapi:emit`,
  `pnpm openapi:client`)

**Interfaces — produces** (`@myclash/types/presentation`):

```ts
export const PRESENTATION_FROM = ['off', 'finals', 'semis', 'quarters'] as const;
export type PresentationFrom = (typeof PRESENTATION_FROM)[number];
export type PresentationStep = 1 | 2 | 3 | 4;
export interface BoutPlace {
  phaseType: string | null;
  /** `bracket_slots.round` and `.position`; null outside a bracket. */
  round: number | null;
  position: number | null;
  /** `phases.config_json`. */
  config: Record<string, unknown> | null;
}
/** The stage a bout belongs to, or null: never presented. */
export function presentedStageOf(place: BoutPlace): 'finals' | 'semis' | 'quarters' | null;
export function isBronzeBout(place: BoutPlace): boolean;
export function canBePresented(from: unknown, place: BoutPlace): boolean;
/** A stored or received step; anything else is null. */
export function presentationStepOf(value: unknown): PresentationStep | null;
```

- `presentableBoutOf({ from, place, sides, locked }): { presentable: boolean; bronze: boolean }` in
  `presentable-bout.ts`: `from` the setting, `place` a `BoutPlace`, `sides` true when both are known. Each read
  builds its input: the TV's row has the embeds; `match-summaries.ts` works from a flat view, so
  `bracket_slots(round,position)` joins `ROUND_SELECT` and `presentation_from` joins
  `SUMMARY_TOURNAMENT_SELECT`. A bout with an empty side or a lock is not presentable.
- `GET matches/:id/display` gains `presentable: boolean`, `presentationStep: PresentationStep | null`,
  `bronzeBout: boolean`. `GET matches/:id/summary` and the piste's bouts gain `presentable: boolean`.
  `GET matches/:id` already carries `presentation_step` (it is a `select *`).
- `POST matches/:id/presentation-step`, body `{ step: 1 | 2 | 3 | 4 | null }` (`.strict()`), answers
  `{ presentationStep }`.

- [ ] **Step 1: Write the failing tests of the pure function** (`presentation.test.ts`)

```ts
const single = (size: number, round: number, position = 1) => ({
  phaseType: 'single_elim',
  round,
  position,
  config: { bracketSize: size },
});
const double = (over: object, round: number, position = 1) => ({
  phaseType: 'double_elim',
  round,
  position,
  config: { bracketSize: 8, wbRounds: 3, lbRounds: 4, secondChanceTarget: 'gold', ...over },
});

it.each([
  ['16: the final', single(16, 4), 'finals'],
  ['16: the bronze bout', single(16, 4, 2), 'finals'],
  ['16: a semi-final', single(16, 3), 'semis'],
  ['16: a quarter-final', single(16, 2), 'quarters'],
  ['16: a round of 16', single(16, 1), null],
  ['8: a quarter-final is its first round', single(8, 1), 'quarters'],
  ['4: a semi-final', single(4, 1), 'semis'],
  ['a play-in', single(8, 0), null],
  ['gold: the grand final', double({}, 8), 'finals'],
  ['gold: the reset', double({}, 9), 'finals'],
  ['gold: the last losers bout', double({}, 7), 'finals'],
  ['gold: an earlier losers bout', double({}, 6), null],
  ['gold: the winners final', double({}, 3), 'semis'],
  ['gold: a winners semi-final', double({}, 2), 'quarters'],
  [
    'bronze: the winners final is the final',
    double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 3),
    'finals',
  ],
  [
    'bronze: the bronze bout',
    double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 6),
    'finals',
  ],
  [
    'bronze, no bronze bout: the last losers round',
    double({ secondChanceTarget: 'bronze', lbRounds: 2, bronzeMatch: false }, 5, 2),
    null,
  ],
  [
    'bronze: a winners semi-final',
    double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 2),
    'semis',
  ],
  [
    'bronze: a winners quarter-final',
    double({ secondChanceTarget: 'bronze', lbRounds: 3, bronzeMatch: true }, 1),
    'quarters',
  ],
  ['a Pool bout', { phaseType: 'pool', round: null, position: null, config: {} }, null],
  ['a Swiss bout', { phaseType: 'swiss', round: null, position: null, config: {} }, null],
  [
    'a bout made by hand',
    { phaseType: 'single_elim', round: null, position: null, config: { bracketSize: 8 } },
    null,
  ],
])('%s', (_name, place, stage) => expect(presentedStageOf(place)).toBe(stage));
```

Also: the single and the double tables again for brackets of 4 and 16; gold mode with `lbRounds: 0` (a
second-chance field of 2) has no losers' bout, and its winners' final stays `semis`; `canBePresented` over the four settings for a final, a semi-final and a quarter-final (`off` never;
each setting holds the stages above it; an unknown setting is `off`); `isBronzeBout` is true for
`single(16, 4, 2)` and for the bronze bout of bronze mode, false for the final and for gold mode's last
losers bout; `presentationStepOf` over `0, 1, 4, 5, '2', null`.

- [ ] **Step 2: Run them, see them fail**

Run: `pnpm --filter @myclash/types exec vitest run src/presentation.test.ts`. Expected: cannot find module.

- [ ] **Step 3: Write `presentation.ts`.** The round's name comes from `bracketToken` (`round-code.ts`),
      with the size read as `config.bracketSize ?? config.mainBracketSize`; the mode and `bronzeMatch` come
      from the config, a missing mode is gold. Keep the module out of the root barrel (`package.json` subpath
      `./presentation`; add it to `OFF_ROOT` in `packages/types/scripts/check-root-barrel.mjs`). Run the tests
      again: PASS.

- [ ] **Step 4: Write the failing migration test** (`presentation-step.test.ts`, on the pattern of
      `matches-back-in-play-at.test.ts` and `migration-sql.ts`): the setting is `not null default 'finals'` with
      its four values; the step is nullable, 1 to 4; the BEFORE trigger's condition holds `new.status <> 'scheduled'`; the three functions pin `search_path` and are
      revoked from the three web roles; the press is granted to `service_role`. A text test proves no behaviour: the
      probe of Step 6 does.

- [ ] **Step 5: Write `0357_presentation_step.sql`.** Header in the style of 0355: the need, what changes,
      the security posture. It holds:

```sql
alter table public.tournaments
  add column presentation_from text not null default 'finals'
    constraint tournaments_presentation_from_known
      check (presentation_from in ('off', 'finals', 'semis', 'quarters'));
alter table public.matches
  add column presentation_step smallint
    constraint matches_presentation_step_known check (presentation_step between 1 and 4);

-- Its own step: whoever writes the status, a bout that is not waiting holds none (1829).
create trigger matches_step_ends_with_the_wait
  before insert or update of status, presentation_step on public.matches
  for each row when (new.presentation_step is not null and new.status <> 'scheduled')
  execute function public.matches_step_ends_with_the_wait();   -- new.presentation_step := null

-- The other steps of its piste: a bout that starts ends them (1843).
create trigger matches_start_ends_piste_steps
  after update of status on public.matches
  for each row when (old.status = 'scheduled' and new.status in ('running', 'paused') and new.lice_id is not null)
  execute function public.matches_start_ends_piste_steps();

-- The press. True when the bout took it. "Stop" (null) is taken on a locked bout too, or nobody could
-- end its presentation. The piste's row is locked first: two presses at once on two bouts of one piste
-- come one after the other, and the last one wins.
create function public.set_presentation_step(p_match uuid, p_step smallint) returns boolean
language plpgsql volatile set search_path = public, pg_catalog as $$
declare v_lice uuid;
begin
  select lice_id into v_lice from public.matches where id = p_match;
  perform 1 from public.lices where id = v_lice for no key update;
  update public.matches set presentation_step = p_step
    where id = p_match and status = 'scheduled' and (p_step is null or locked_at is null);
  if not found then return false; end if;
  if p_step is not null and v_lice is not null then
    -- skip locked: a bout that starts now holds its row and clears its own step. Waiting for it here,
    -- while its trigger waits for this one, would be a deadlock, and the Start must never lose it.
    update public.matches set presentation_step = null where id in (
      select id from public.matches
        where lice_id = v_lice and id <> p_match and presentation_step is not null
        for no key update skip locked);
  end if;
  return true;
end; $$;
-- For each function: revoke from public, anon, authenticated; for this one: grant to service_role.
-- Last line: notify pgrst, 'reload schema';
```

- [ ] **Step 6: The probe, committed.** Create `scripts/db-presentation-probe.mjs` on the pattern of
      `db-merge-probe.mjs` (service role, one transaction rolled back, a savepoint a scenario, a declared count of
      checks). It checks: a press on A then on B leaves only B's step; a Start of A clears B's; a step written on a
      running bout reads back null; a bout presented, started and reset holds none; a press on a running bout and on
      a locked one answers false and changes nothing; "Stop" on a locked bout is taken; a bout with no piste is
      presented and touches no other; a bout moved to a piste that has a presentation does not fail; an anonymous
      caller is refused. Falsify each trigger and each clause once (drop it, see the check go red). **Four
      registrations:** `pnpm db:presentation-probe` in `package.json`; its own step in the job "Database replay" of
      `ci.yml`, with the `if` of the merge probe; `CI_GATES` in `ci-health/gates.ts`; `CONTRIBUTING.md` (both
      places). The `myclash-gates` skill's list too. Then `pnpm db:migrations:replay`,
      `pnpm db:presentation-probe`, `pnpm db:review`.

- [ ] **Step 7: Write the failing API tests**
  - `presentation-step.service.test.ts`: the rpc's name and its arguments
    (`{ p_match: 'm-1', p_step: 2 }`); `false` from the rpc is a 409 with the code
    `presentation_not_waiting`; a bout that cannot be presented is a 409 `presentation_not_offered`; a bout
    with an empty side is a 409 `presentation_side_missing`, and no rpc is called; `step: null` ("Stop") is
    taken whatever the setting is.
  - `presentation.controller.test.ts`: the door is `staff.authorizeMatchScoring(req, id)` with **no third
    argument** (so an over Event is refused); a body with another key is a 400.
  - `presentable-bout.test.ts`: a row of each kind, and the setting `off`.
  - `staff.service.display-presentation.test.ts` (with `staff.service.display.fixtures.ts`): the select
    string holds `presentation_from` and `bracket_slots(round,position)`; a setting turned off answers
    `presentable: false` **and** `presentationStep: null` while the row still holds 2 (Review Focus 5); the
    `tournament` part of the payload does not carry `presentation_from`.
  - The piste's read: `current` is the bout in play, else the presented bout, else the first planned one;
    a presented bout that is the twelfth of the piste is found; one that lost a side or is locked is not; an outsider is not given a presented bout of
    an unpublished Tournament; the staff's reads (`getAssignedLiceCurrent`, `getAssignedLices`) are unchanged.
  - `match-summaries.presentation.test.ts`: `presentable` for a final and for a Pool bout; the select holds
    the columns.
  - `events.service.update-presentation.test.ts`: `presentationFrom: 'semis'` writes
    `presentation_from: 'semis'`, an unknown value is a 400, an absent one writes nothing. A save that changes the setting also clears the
    step of that Tournament's waiting bouts: the TVs hear it on the bouts' rows, and without it a TV on a healthy
    live link would not read again (Review Focus 5). A save that does not change it clears nothing.
  - The archive: `presentation_step: null` in the `set` of `matches` (`archive.tables.ts:419`): a restored Event
    opens on no presentation. The setting is carried.

- [ ] **Step 8: Write the API.** The module imports `StaffModule`, `OrganizationsModule`, `SupabaseModule`.
      In `staff.service.ts` the presented bout is a second read of the public door only
      (`getCurrentForLiceId(…, { publicOnly, presentedFirst: true })`, asked by the public piste read alone), by
      `lice_id`, `status = 'scheduled'`, `presentation_step is not null`, ordered by `scheduled_at`, limit 1,
      kept only when `presentableBoutOf` says yes. It is skipped when a bout is in play.

- [ ] **Step 9: Run, regenerate, check the pins.** The API suite; `pnpm openapi:emit` and
      `pnpm openapi:client`; `route-authz.test.ts` with its three pins unchanged (0, 19, 0): the new route reaches `authorizeMatchScoring`, a
      named refuser. `archived-lock.routes.test.ts:206` counts the write routes: 221 becomes 222, with its comment line. `gates-select.sh`. Expected: all green.

- [ ] **Step 10: Commit** `feat(api): a bout holds the step of its presentation (rulings 1822, 1823, 1828)`,
      with the register's rows 1822 to 1845 in `docs/notes/quick-wins-2026-10-08.md` (the format of 1801 to 1821).

---

### Task 2: The small text

**Files:**

- Create: `packages/db/migrations/0358_presentation_text.sql`; extend `packages/db/test/fighter-merge-functions.test.ts`
- Modify: `packages/types/src/presentation.ts` (+ test)
- Modify: `apps/api/src/modules/fighters/dto/fighters.dto.ts` (`updateMyFighterProfileSchema`),
  `fighters.service.ts` (`update`, beside `bio`, line 721; the own-profile read)
- Create: `apps/api/src/modules/presentation/presentation-texts.service.ts` (+ test); two routes
- Modify: `apps/api/src/modules/privacy/erasure-redaction.ts`
- Create: `apps/web-public/app/profile/fighter/PresentationTextField.tsx` (+ test); modify `profile-form.ts`,
  `FighterProfileClient.tsx`
- Create: `apps/web-admin/app/org/[slug]/events/[eventId]/persons/_components/PresentationTextsPanel.tsx`
  (+ test); modify `persons/page.tsx`
- Modify: `apps/web-marketing/src/pages/privacypolicy.astro`, `.../en/privacypolicy.astro`,
  `packages/types/src/legal.ts`

**Interfaces — produces:**

```ts
// @myclash/types/presentation
export const PRESENTATION_TEXT_MAX = 80;
/** Trimmed; '' is no text (null). 'too_long' past 80, 'line_break' for \n, \r, U+2028, U+2029. */
export function presentationTextOf(
  input: string,
): { text: string | null } | { refused: 'too_long' | 'line_break' };
export interface PresentationTextRow {
  personId: string;
  name: string;
  clubName: string | null;
  tournamentNames: string[];
  profileText: string | null;
  eventText: string | null;
  source: 'profile' | 'event' | 'hidden';
}
/** What the TV shows: the one rule, for the list and for Task 3. */
export function shownPresentationText(
  row: Pick<PresentationTextRow, 'profileText' | 'eventText' | 'source'>,
): string | null;
```

- Columns: `global_persons.presentation_text`, `persons.presentation_text`,
  `persons.presentation_text_hidden boolean not null default false`.
- `GET events/:eventId/presentation-texts` → `PresentationTextRow[]`;
  `PUT persons/:id/presentation-text`, body `{ source: 'profile' } | { source: 'hidden' } | { source: 'event', text }`.
- The profile's body and answer: `presentationText`.

- [ ] **Step 1: Write the failing tests of the rule.** 80 characters pass and 81 do not; spaces at the ends
      do not count; each of the four line breaks is refused; `'   '` is no text; `shownPresentationText` for the
      three sources, and for `profile` with no text. Then write it.

- [ ] **Step 2: The migration, its test first.** Both text columns carry
      `check (char_length(presentation_text) between 1 and 80 and presentation_text !~ '[\n\r]')`. It writes
      `merge_fighters` again, whole, from its last definition (`0299_one_live_profile_per_hema_number.sql`;
      check that no later file redefines it), with one line added beside `bio`: the kept profile's text, or the
      other's when it has none. The test reads the last definition and finds `presentation_text` there. Prove it:
      `pnpm db:migrations:replay`, `pnpm db:merge-probe`, `pnpm db:review`.

- [ ] **Step 3: The profile's door, its test first** (`fighters.own-profile-fields.test.ts` is the pattern):
      a text of 81 characters is a 400; `''` stores null; the own-profile answer carries it; **the public
      profile's answer does not** (`getBySlug`, `list`, the search: assert the select strings and the answer).

- [ ] **Step 4: The organiser's two routes, their tests first.**
  - The list: every Person entered (`registered` or `checked_in`, not the waiting list) in an individual Tournament of the Event
    whose setting is not `off` and whose format has a bracket (`formatOrDamaged(...).ending !== 'none'`),
    once each, by name. Its door is `assertCanManageEvent`: it holds texts that are shown nowhere else.
  - The write (`archived-lock.routes.test.ts`: 223): door `assertCanManagePerson`; it is **not** marked `@AllowOnArchivedEvent`, and a test holds
    the refusal; `event` stores the text and `hidden = false`; `hidden` keeps the Event's text and sets the
    mark; `profile` clears both; `global_persons` is never written; the audit row's action is
    `person.presentation_text` with the source and no text in its payload.

- [ ] **Step 5: Personal data, its tests first.** `presentation_text` joins `GLOBAL_PERSON_NULLED`,
      `PERSON_NULLED` and `AUDIT_PII_KEYS`. The export and the archive read whole rows: a test holds that a
      person's export and an Event's archive carry the text (`archive.tables.ts` lists no `personal` for it).
      Run the coverage gates of both (`archive.migration-coverage`, `subject-export.schema`).

- [ ] **Step 6: The Fighter's field, its test first.** `PresentationTextField({ value, onChange })`: an
      `<input maxLength={80}>` under the bio, its label "Text for the big screen", its help "Shown in the hall
      when the referee presents you before a final. An organiser can change it.", and the characters left, tied
      by `aria-describedby`. A pasted line break becomes a space. French: « Texte pour le grand écran »,
      « Affiché dans la salle quand l'arbitre te présente avant une finale. Un organisateur peut le changer. »
      (follow the page's own "tu" or "vous").

- [ ] **Step 7: The organiser's panel, its test first.** A third mode of the page, `presentation-texts`,
      beside `persons` and `waiting-list` (`#presentation-texts`), shown when the list is not empty. One row a
      Fighter: the name, the school, the text the TV will show or "No text", and where it comes from ("From the
      profile", "For this Event", "Hidden"). Actions: "Change for this Event" (the shared `Modal`, the same
      80-character field), "Hide", "Use the profile's text" (not offered on a row that already does). Read-only
      on an archived Event. A failed save keeps the window open with its message.

- [ ] **Step 8: The privacy policy.** Both files: the data (a short text for the big screen, written by the
      person or by an organiser for an Event), who sees it (the public of the Event, on its screens and their
      public addresses), who can change it, when it goes. `legal.ts`: the version is the day of the commit, with
      a dated comment that ends "Bumped: new data that the public sees; everyone is asked to accept the new
      text." Run the gate that compares the text's date with the registry.

- [ ] **Step 9: Weigh and check.** `pnpm perf:bundle:build`, `pnpm perf:bundle`; write the public app's figure
      before and after in the report. `gates-select.sh`.

- [ ] **Step 10: Commit** `feat(fighters): one short text for the big screen, the organiser can replace it (ruling 1825)`.

---

### Task 3: What the screen says of each side

**Files:**

- Create: `packages/types/src/medal-count.ts` (+ test), off the root barrel (`OFF_ROOT`), on the subpath
  `./medal-count`. Not in `@myclash/rules`: the public app does not depend on it
- Modify: `apps/web-public/src/components/fighter/FighterStatsPanel.tsx` (it uses the shared count)
- Create: `apps/api/src/modules/presentation/presentation-content.ts`, `presentation-content.service.ts`
  (+ tests); modify the controller and the module
- Modify: `apps/api/src/modules/fighters/fighters.module.ts` (export `HeadToHeadService`)
- Modify: `apps/api/src/common/auth/public-routes.test.ts` (the pinned set)

**Interfaces:**

- Consumes: `presentableBoutOf`, `shownPresentationText`, `FightersService.getCareerForFighter`, a new public `FightersService.manualMedalsOf(fighterId)` (today's private
  `getFighterMedalLinks`, line 1520),
  `HeadToHeadService.ofBout`, `HemaRatingsService.resolveWeaponRatings`, `boutOutcomes`,
  `GIVEN_UP_REASONS`, `publiclyKnownProfileIds`, `isReachable`.
- Produces:

```ts
// @myclash/types/medal-count
export interface MedalCount {
  gold: number;
  silver: number;
  bronze: number;
}
export function medalCountOf(
  placements: readonly { place: number | null }[],
  manual: readonly { rank: number }[],
): MedalCount;

// @myclash/types/presentation
export interface PresentedPerson {
  givenName: string;
  familyName: string;
  photoUrl: string | null;
}
export interface PresentedFighter extends PresentedPerson {
  kind: 'fighter';
  club: { name: string; logoUrl: string | null } | null;
  text: string | null;
  /** Absent when it does not exist: never a zero, never a dash (1833). */
  boutsWon?: { won: number; fought: number };
  hemaRank?: number;
  medals?: number;
  winRate?: number; // whole percent
}
export interface PresentedTeam {
  kind: 'team';
  name: string;
  colour: string | null;
  logoUrl: string | null;
  boutsWon?: { won: number; fought: number };
  members: (PresentedPerson & { number: number })[];
}
export type PresentedSide = PresentedFighter | PresentedTeam;
export type Presentation =
  | { shown: false }
  | {
      shown: true;
      red: PresentedSide;
      blue: PresentedSide;
      met: { red: number; blue: number; times: number } | null;
    };
```

- [ ] **Step 1: The medal count, its test first.** Places 1, 2, 3 and 4 and manual ranks 1 to 3 and 5;
      none of either. Then `FighterStatsPanel` uses it for its two scopes, and its tests stay green unchanged.

- [ ] **Step 2: Write the failing tests of the pure part** (`presentation-content.test.ts`):
  - `boutsWonIn(rows, sideId)`: Pools and bracket together; a draw and a double loss are fought and not won;
    a forfeit with no Start is not counted (`started_at` null and a reason in `GIVEN_UP_REASONS`); a forfeit
    after the Start is; a bout not completed is not; nothing fought: `undefined`. The key is a Registration
    or a team.
  - `winRateOf(stats)`: 9 bouts: `undefined`; 10 bouts with 7 wins: 70; 3 wins of 11: 27.
  - `metOf(headToHead)`: `shown: false` and 0 meetings are null; draws count in `times` and in neither side.
  - `medals: 0` and a rank of null are left out of the answer: assert the keys of the object.
  - A Fighter with no first name keeps `givenName: ''`; a name is never split by this code.

- [ ] **Step 3: Write the failing tests of the service:**
  - its door: `canReadMatch` refuses as `GET matches/:id/display` does (404 "Match not found"), and a bout
    that cannot be presented answers `{ shown: false }` with no other read;
  - the select string of the bout's read, column by column; no `email`, no `bio`, no id in the answer
    (walk the whole JSON);
  - a Person with no Global Person, a merged-away or erased profile, and a profile known only through hidden
    entries: the name, the club, the scoreboard's photo, the Event's text, the bouts won, and nothing else;
  - the text is `shownPresentationText`'s for each source; "hidden" gives null;
  - the same person on both sides, and one side with no profile: `met: null`, no throw (Review Focus 4);
  - HEMA Ratings asked by number only, for the Tournament's weapon; with no weapon there is no rank;
  - one part fails (ratings, career, meetings): it is left out, logged with `reportDatabaseFault`, and the
    rest is answered. The bout's own read failing is a 5xx;
  - one set of reads for all who ask: the career reads every Exchange of a Fighter, on a route with no login. The
    answer is shared while it is read and kept for 15 s, by the bout and its two sides, **not** by `updated_at`,
    which every press moves. A corrected side is another key. The text is read apart, each time, so that a last
    change shows. A failed read is not kept;
  - a bout with an empty side answers `{ shown: false }`.

- [ ] **Step 4: Write them.** The route: `@Public()`, `@Throttle(PUBLIC_LIVE_READ_THROTTLE)`,
      `GET matches/:id/presentation`. The side reads run together. A side with no value for the pair of the
      other side is not this answer's business: the TV drops the line (Task 4).

- [ ] **Step 5: Check.** The new route is in the pinned public set, with its reason beside it. The pins of
      `route-authz.test.ts` do not move. `pnpm openapi:emit`, `pnpm openapi:client`, `gates-select.sh`.
      Teams answer `{ shown: false }` until Task 5: a test says so, and Task 5 replaces it.

- [ ] **Step 6: Commit** `feat(api): what the big screen says of the two sides of a final (ruling 1826)`.

---

### Task 4: The TV presents two Fighters

**Files:**

- Create: `packages/ui/src/types/presentation-slot.ts`, `packages/ui/src/utils/shown-step.ts` (+ test)
- Create in `packages/ui/src/presentation/`: `index.ts`, `PresentationShow.tsx`, `use-presentation.ts`,
  `presentation-lines.ts`, `name-size.ts`, `step-motion.ts`, `SoloScene.tsx`, `PairScene.tsx`,
  `CompareScene.tsx`, `parts.tsx` (photo or initials, school, one number), each pure module with its test
- Modify: `packages/ui/package.json` (subpath `./presentation`),
  `packages/ui/scripts/check-scan-subpath.mjs` (the root must not reach it), `packages/ui/src/motion.css`,
  `packages/ui/src/motion/lengths.ts`, `packages/ui/src/theme.css`,
  `packages/ui/src/components/TVScoreboard.tsx`, `packages/ui/src/types/match-events.ts` (`DisplayMatch`),
  `packages/ui/src/hooks/useLiveMatch.ts` (read order), `realtime-freshness.ts`
- Modify: `apps/web-public/.../match/[matchId]/display/display-view.tsx`,
  `.../lice/[liceName]/display/{lice-display-client.tsx,use-piste-screen.ts}`,
  `apps/web-admin/app/display/[matchId]/page.tsx`
- Modify: `packages/i18n/src/messages/{en,fr}/tv.ts`; `apps/web-admin/app/admin/design-system/motion-demo.tsx`
- Modify: every test of `packages/ui` that renders `TVScoreboard` (the new prop is required): find them with Grep
  first (`TVScoreboard.*.test.tsx`, `team-show/lines.*.test.tsx`)
- Test: `tests/a11y/tv-presentation.spec.ts`, `tests/a11y/tv-presentation-fit.spec.ts`

**Interfaces:**

- Consumes: `Presentation`, `PresentationStep` (types only: they compile to nothing), the display payload's
  `presentable`, `presentationStep`, `bronzeBout`.
- Produces:

```ts
// types/presentation-slot.ts
export interface PresentationShowProps {
  match: LiveDisplayMatch;
  /** The step to draw, or null: the component reads ahead and draws nothing. */
  step: PresentationStep | null;
  /** The TV was already showing something else: step 1 may move. False after a load or a gap. */
  live: boolean;
  mirror: boolean;
  names: { red: string; blue: string };
  connectionCue: React.ReactNode;
  apiBaseUrl: string;
  t: Translator;
}
export type PresentationShowSlot = React.ComponentType<PresentationShowProps>;
```

- `TVScoreboard` gains `presentation: PresentationShowSlot | null` (required) and `joinsLive?: boolean`.

- [ ] **Step 1: Pure modules, tests first.**
  - `shownStepOf(match, clockStatus): PresentationStep | null` (`src/utils/shown-step.ts`): null unless
    `presentable` and the status is `scheduled`; null as soon as the clock is `running` or `halted`; null when a
    side is missing or the bout is locked; an absent field is null.
  - `comparisonLinesOf(red, blue): { key: 'boutsWon' | 'hemaRank' | 'medals' | 'winRate'; red: string; blue: string }[]`:
    in that order, a line only with a value on both sides; `'7 / 8'`, `'#112'`, `'5'`, `'68%'`.
    `soloNumbersOf(side)`: the same four, those that exist.
  - `nameSizeOf(given, family): 'hero' | 'title' | 'name'` by the longest unbreakable word: up to 10
    letters, up to 18, longer. A break is allowed at a space and after a hyphen. An empty first name gives
    one line, not an empty one.
  - `advanceStep(memory, { step, live, bout })` (`step-motion.ts`): `'moves'` when the step goes up by any
    amount on the same bout, or from null while `live`; `'still'` on the first paint, on Back, after a gap,
    and on another bout that arrives with a step when not `live`.

- [ ] **Step 2: The read, tests first** (`use-presentation.ts`, its rules in a pure reducer): it asks once
      when `match.presentable` and the bout is scheduled; again when a side's key changes, and until that answer
      lands the old answer is **not** drawn (Review Focus 1); again at the first step when the answer is older
      than 60 s; an answer for another bout or another pair is dropped; a failed read is asked again after 5 s
      while the bout waits; the photos and logos are loaded with `new Image()` when the answer lands.

- [ ] **Step 3: The order of the TV's reads, test first.** `useLiveMatch.refresh` drops an answer older than
      one already shown (`asked` / `answered` counters, the rule of `usePisteReads`). The test lands step 3's
      answer before step 2's: the TV stays on step 3 (Review Focus 2). This closes one of the four reads the
      handoff names; the three others are not this task's.

- [ ] **Step 4: Sizes and movements.** New keys of the stage scale, by its rule, each with a height cap:
      `--text-stage-vs` 268px, `--text-stage-hero` 142px, `--text-stage-figure` 84px, `--text-stage-title` 77px,
      `--text-stage-lead` 40px (slope = cap ÷ 19.2 in `vw`; the `vh` term meets the cap at 1080). The photo's box
      is a `clamp()` constant beside them, 38vw at most and capped by the height. In `motion.css`, each with a
      keyframe of the same name: `motion-present-left`, `motion-present-right` (the photo, 420 ms),
      `motion-present-rise` (a line, 300 ms, its delay in `--present-delay`), `motion-present-blade-left`,
      `motion-present-blade-right` (380 ms), `motion-present-strike` (the VS, 420 ms, delay 300 ms), and
      `motion-present-travel` (a transition of the photo's place and size, 420 ms, no keyframe). The largest
      delay plus its length is at most 1200 ms: `lengths.test.ts` adds them up. Run `pnpm quality:css-vars` and
      `pnpm quality:design-drift`.

- [ ] **Step 5: The scenes, render tests first** (`renderToStaticMarkup`): step 1 holds red's name, school,
      text and numbers and nothing of blue; step 2 the reverse; step 3 both names, the VS, and "They have met 3
      times" with each side's wins; step 4 the lines; step 4 with no line is step 3; no answer yet: the names,
      the clubs and the photos of the display payload; the text `<b>x</b>` comes out escaped; `mirror` puts blue
      on the left in steps 3 and 4 and red's photo on the right in step 1; the title line says "Bronze Match" for
      the bronze bout. **`PresentationShow` owns the two photo nodes at every step** and places them by a class; the scenes draw only
      the text. React keeps a node only under the same parent, so a photo inside a scene would be made again at
      each step and would never travel. The photo that a step does not show is hidden (`invisible`, `aria-hidden`).
      A photo that fails to load becomes the initials (`onError`), and so does none.
      Words, in `tv.presentation`. One is new: `boutsWon` "Bouts won in this Tournament" (the French word for a bout as
      the glossary has it). Six exist in the public app and **move** there, with their readers, in both languages, so
      that the dictionary does not grow: `medals`, `winRate`, `hemaRank` (from `publicApp.fighterProfile`), `met`,
      `metOnce`, `wins` (from `publicApp.headToHead`). The profile and the head-to-head block read them from their new
      place and look the same. The "VS" and the
      bronze bout's name exist (`scoring.liveMatch.versus`, `common.bronzeMatch`): the popup must load them.

- [ ] **Step 6: Mount it.** `TVScoreboard` draws the slot whenever it is given and `match.presentable`, with
      `step={shownStepOf(…)}`, and draws its own board only while that step is null. Today one failed `/display` read
      puts the error text in the place of everything (line 237): while a step is drawn and a bout is held, the slot
      stays mounted and the connection chip says the rest. `live` is true when this
      TV drew something else before, no gap in between (a gap is `freshness.kind` `stale` at the paint before; a drop of a few seconds is none), or `joinsLive`. The piste's TV passes `joinsLive` when its screen had already drawn a waiting card
      or another bout (`usePisteScreen` says it). `livePollMs`: a hidden bout that is `presentable` and
      `scheduled` polls at `LIVE_POLL_MS`. All three screens hand the slot in; a test in each app fails when one
      passes `null`.

- [ ] **Step 7: Browser tests** (`tv-presentation.spec.ts`, on `tv-stub.ts`; the stub gains the
      presentation's read): press by press, by answering the next read with another step: what is on the screen
      at 1, 2, 3, 4; the clock running brings the board back at any step; `presentable: false` with a step still
      stored shows the board (Review Focus 5); a reload on step 2 shows it with no movement; step 1 arriving on a piste TV that showed the waiting card moves; from 2 to 3 and from 3 to 4 each photo is the
      same element as before (hold its handle) and has a running transition (`document.getAnimations()`), read in one
      `page.evaluate`; Back is still; a presentation read that fails (500) still shows the names; **a 500 on `/display` during step 2 keeps step 2 on
      the screen**, and the next good read goes on from there; a
      photo that answers 404 shows the initials; a corrected side shows the new name and no old number; with
      `reducedMotion: 'reduce'` no animation and no transition runs after a step; the axe
      contrast check passes on the four steps.
      **Fit** (`tv-presentation-fit.spec.ts`): 1920 × 1080, 1280 × 720, 1024 × 768, the four steps, with the
      longest texts (a name of 30 characters, a word of 26 letters, a Cyrillic name, a club of 60 characters, a
      text of 80 wide letters): no text box leaves the screen, none is cut (`scrollWidth <= clientWidth`), and
      no two text boxes overlap.

- [ ] **Step 8: The specimen and the weight.** Each new class in the design-system page's motion section.
      `pnpm perf:bundle:build`, `pnpm perf:bundle`: the public figure before and after in the report. The build
      guard of `packages/ui` goes red when the root imports `./presentation` (prove it once).

- [ ] **Step 9: Look at it.** Start the public app on the stub, save a picture of each step at 1920 × 1080,
      with and without photos, and compare with the mockup. Attach them to the report. `gates-select.sh`.

- [ ] **Step 10: Commit** `feat(tv): the big screen presents the two Fighters of a final (ruling 1824)`.

---

### Task 5: The TV presents two teams

**Files:** modify `presentation-content.ts`, `presentation-content.service.ts` and their tests; create
`packages/ui/src/presentation/TeamScenes.tsx` (+ test); extend the two browser specs.

**Interfaces — consumes** `PresentedTeam` (Task 3), the parts of Task 4, the roster read that
`publicTeamOf` stands on (`team-roster-read.ts`).

- [ ] **Step 1: The API, tests first.** The members: the holders of the numbered slots, by number; a slot
      with no name is left out; no Reserve; each with the photo of its Global Person, by the same rule as a
      Fighter's; at most ten. With `blind_line_up` on and an Order declared (3, 1, 2), the members come 1, 2, 3,
      and the word "order" and `match_orders` are nowhere in the reads. `boutsWon` by team id. `met`: the finished
      bouts between the two teams in this Tournament, whichever side each had; a forfeit with no Start is not
      counted. No text, no rank, no medals, no rate.

- [ ] **Step 2: The scenes, tests first.** Steps 1 and 2: the logo or the initials, the name with its
      `TeamChip`, the bouts won, the members in one row up to five and in two rows above. Step 3: two logos, two
      names, the VS, the meetings. Step 4: the bouts won, then number by number the two Fighters face to face; a
      team with fewer members leaves the other's line with one name. The names are cut nowhere.

- [ ] **Step 3: Browser tests.** The four steps for teams of 3 and of 10 at the three sizes, with long names;
      axe; less motion. Pictures in the report.

- [ ] **Step 4:** `gates-select.sh`, then commit
      `feat(tv): the big screen presents two teams and their Fighters (ruling 1827)`.

---

### Task 6: The setting, and the pad's control

**Files:**

- Create: `apps/web-admin/.../settings/_components/PresentationField.tsx` (+ test); modify
  `TournamentTab.tsx` and `_shared/tournament-form.ts` (`tournamentFormOf`, `tournamentSaveBody`)
- Create: `apps/web-staff/src/components/PresentationControl.tsx`,
  `apps/web-staff/src/lib/presentation-press.ts` (+ tests)
- Modify: `apps/web-staff/src/lib/bout-read.ts` (`BoutRow.presentation_step`, `BoutSummary.presentable`,
  `boutOf`, `withHeldMembers`), `app/matches/[matchId]/page.tsx`, `MatchView.tsx` (`MatchInfo` and one mount beside `BlindOrdersButton`, line 1057)
- Modify: `packages/i18n/src/messages/{en,fr}/{pad,organizer}.ts`
- Test: `tests/a11y/pad-presentation.spec.ts`

**Interfaces — consumes** `POST matches/:id/presentation-step` (Task 1). **Produces** on `MatchInfo`:
`presentable?: boolean` (undefined while no summary said it, read as false) and
`presentationStep?: PresentationStep | null`.

- [ ] **Step 1: The setting, test first.** On the Tournament tab, only for a Tournament whose format ends
      with a bracket: "Present the Fighters on the big screen", four choices ("Off", "Final and bronze bout",
      "From the semi-finals", "From the quarter-finals"), and one line: "The table referee presses 'Present the
      Fighters' on the scoring pad before the bout." It saves with the tab, only when it changed, and counts as an
      unsaved change. French: « Présenter les combattants sur le grand écran », « Désactivé », « Finale et petite
      finale », « À partir des demi-finales », « À partir des quarts de finale » (the word for the bronze bout is the one of `common.bronzeMatch`).

- [ ] **Step 2: The press, test first** (`presentation-press.ts`):
      `pressStep(apiUrl, matchId, step): Promise<{ ok: true; step } | { ok: false; reason: 'offline' | 'started' | 'failed' }>`.
      It posts once. It never touches the outbox (the test spies on the engine: no call). A 409
      `presentation_not_waiting` is `started`. No answer in 5 s is `offline`.

- [ ] **Step 3: The control, tests first** (render tests, the pattern of `blind-order-start.test.ts`):
  - it is absent for a bout that is not `presentable`, started, locked, or with an empty side;
  - with no step: "Present the Fighters" (teams: "Present the teams");
  - step 1: "On the screen: Anna Verdier", "Back", "Next: Chloé Marchand" (the main button), "Stop"; step 2:
    "Next: VS"; step 3: "Next: comparison"; step 4: no main button; "Back" on step 1 is off;
  - with no network every button is off and "The presentation needs the network." is shown;
  - a press shows the new step only when the server took it; while it is on its way the buttons ignore a
    second tap; a refusal keeps the step and says so; `started` reads the bout again;
  - **at the tap on Start the control goes away at once**, before the server answers: it reads the tablet's
    own clock state, not the bout's status (hard rule 3's offline Start);
  - the newest answer wins: a read of the bout that left before the press and lands after it does not put the
    old step back. The step is held in the page (`app/matches/[matchId]/page.tsx`), which orders the reads
    (`boutReads`) and remounts `MatchView`: a press counts as a read asked at its answer;
  - **no key drives it.** After a tap on "Next" that button keeps the focus, and today the pad's Space starts the
    clock whatever button has the focus (`MatchView.tsx:823-834`). It stays so: with the focus on a button of the
    control, Space starts the clock and sends **no** step. `onKey` does not change; the browser test of Step 5
    presses the real key;
  - 44 px targets, tokens only.
    French words: « Présenter les combattants », « Présenter les équipes », « À l'écran : {name} »,
    « Suivant : {name} », « Suivant : VS », « Suivant : comparaison », « Retour », « Arrêter »,
    « La présentation a besoin du réseau. »

- [ ] **Step 4: Mount it** beside `BlindOrdersButton`, with one line of props. A kept copy of the bout from
      before this change has no `presentable`: the control is absent, and nothing throws (test). A summary that fails alone keeps the held `presentable`
      (`withHeldMembers`, as `blindLineUp`): the control does not vanish in the middle of a presentation (test).

- [ ] **Step 5: Browser test** (`pad-presentation.spec.ts`): the four steps by touch; the network cut in the
      middle of step 2, then Start, a hit and a card: all three work and are queued, the control is gone.
      Then the pad's own suite: `tests/a11y/pad-offline-drill.spec.ts` and the staff unit tests.

- [ ] **Step 6: The stack.** On the isolated stack with images of this code, run `tests/e2e` 06, 08 and 40
      (count the passed tests against the files: a skipped one has not passed), then by hand with a script: a
      press on the pad reaches the piste's TV, the bout's TV and the popup; the Start brings the three
      scoreboards back; the time from press to screen, ten presses, in the report.

- [ ] **Step 7:** `gates-select.sh`, then commit
      `feat(staff): the table referee presents a final from the pad (rulings 1822, 1823, 1830)`.

---

### Task 7: The documents and the films

- [ ] **Step 1: The documents**, each checked against the code, not against this plan: `docs/ARCHITECTURE.md`
      (the step and its triggers; the read; the text; the setting; §3.4: the presentation is the written exception
      of 1845; the privacy, export and archive parts), `DESIGN.md` (the exception under "Layout and motion", the
      rows of the new classes, the new stage sizes), `docs/design/display-kiosk.md`, `docs/design/web-staff.md`,
      `myclash.md`, `docs/HIERARCHY.md` (**Presentation**), `docs/notes/glossary.md`, the organiser guide in both
      languages (`apps/web-marketing/src/content/guide`), the register (1822 to 1845 "done").
- [ ] **Step 2: A review of the whole branch** by a fresh reviewer (`code-architecture-reviewer`), given the
      spec and the diff, not our conclusions. Fix, then again on the fixes.
- [ ] **Step 3: The films.** On the stack, with the tools of `motion-tools\walk`: the final of two Fighters,
      one with no photo and no text, a team final, and the network cut. One page with a player (slow speed, frame
      by frame), in the operator's private artifact.
- [ ] **Step 4:** move the spec to `docs/superpowers/archive/specs/` with its closing notes, delete this plan,
      commit `docs: the ceremony screen is built (rulings 1822 to 1845)`.
- [ ] **Step 5: The full chain once** (`motion-tools\full-chain2.sh`, its step list checked against
      `.github/workflows/ci.yml`), after a rebase on `origin/main`; specs 06, 08 and 40 again on the merged code.
- [ ] **Step 6: Ask the operator for the merge**, with the films.
