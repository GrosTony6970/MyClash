# Medals from HEMA Ratings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Fighter presses one button on their profile, sees the medals MyClash can read on their HEMA Ratings page, and adds the ones they choose to their imported medals.

**Architecture:** The API downloads the Fighter's own page once per press, reads bouts out of it with pure functions, and answers proposals; it stores nothing. The screen adds the ticked lines to the existing medal rows, and the existing Save writes them. One new column links each weapon to its HEMA Ratings spellings; the draw by rating reads the same link.

**Tech Stack:** NestJS 11 + Fastify, Supabase Postgres, Next.js 16, React 19, Vitest, Zod.

**Spec:** `docs/superpowers/specs/2026-12-21-hema-ratings-medal-import-design.md` (read it beside this plan; the stage texts and the medal rule table live there, in sections 2 and 3).

## What happens, in plain words

```
Ana's profile        MyClash API                         hemaratings.com
─────────────        ───────────                         ───────────────
presses "Look" ───►  her own number? digits? switch on?
                     downloads her page, once ────────►  400-600 KB page
                     reads bouts, never opponents  ◄────
                     says which look like medals
ticks 2 of 4   ◄───  4 proposals (nothing stored)
"Add 2 medals"       (the form only)
presses Save   ───►  one write: all her medals, or none
```

## Global Constraints

- The Fighter chooses. Nothing is written without their choice (ruling 1501).
- A sure proposal starts ticked. An unsure one, and one that "may already count from MyClash", start not ticked (rulings 1503, 1504).
- Only a stage text in the known table may give a sure proposal.
- No opponent name is captured, logged, returned or stored. No real page, name or event in the repo: the fixture is invented.
- No screen says an imported medal is checked or official.
- 5 calls an hour per account. `medals.rank` is 1, 2 or 3. `competition` is at most 200 characters. A medal's year is 2000 to this year.
- Every string in `en` and `fr`. Tokens only, no raw colour.
- Every new DB read asserts its select string and its filters. Every fix is shown red first.
- Migrations: take the highest number on `origin/main` plus one at build time (0342 and 0343 when this was written).
- `docs/code-quality-complexity-baseline.json` is keyed by line: re-point it in every task that touches a baselined file, and add no entry.
- One task, one commit. `gates-select.sh HEAD` before each commit; the full `myclash-gates` chain once before each push.

## Review Focus

1. **The page changed its shape.** The sections announce 67 fights and MyClash reads none: she is told the page could not be read, never "no medal found". The same holds when the page has bouts and not one section title is found. (Task 4)
2. **She typed her number but has not saved.** The button works on the saved number, so a line asks her to save first. (Task 6)
3. **A medal with no weapon that is already on her profile.** Once she picks the weapon, the line turns to "Already on your profile" and cannot be added twice. (Task 6)
4. **An old number that is not digits.** A profile that holds one can still be saved when she changes something else. (Task 5)
5. **An event name with `&#39;`, `&amp;` or an accent.** It is shown and compared as she would write it. (Task 3)

## Order

The spec lists seven slices. This plan builds them in another order, for two reasons: the medal save must be safe before the import makes lists longer, and the "no number" sentence points at the number box, so the box comes first.

| Task | Spec slice | What it gives                                                            |
| ---- | ---------- | ------------------------------------------------------------------------ |
| 1    | 1          | The weapon link; a draw by rating finds "Sword and Buckler" (finding C1) |
| 2    | 6          | Medals, clubs and weapons are each saved in one write                    |
| 3    | 2          | The readers, with no route                                               |
| 4    | 3          | The door                                                                 |
| 5    | 5          | The Fighter's own number box                                             |
| 6    | 4          | The button and the list                                                  |
| 7    | 7          | Docs; the spec to the archive; this plan deleted                         |

## Files

| File                                                             | Job                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------- |
| `packages/db/migrations/03NN_weapon_hema_ratings_names.sql`      | column and seed                                         |
| `packages/db/migrations/03NN_replace_fighter_lists.sql`          | the one write                                           |
| `apps/api/src/modules/hema-ratings/weapon-names.ts`              | a weapon's HEMA Ratings names; a Division's weapon      |
| `apps/api/src/modules/hema-ratings/hema-ratings-html.ts`         | `decodeHtml`, `cleanHtmlText`, moved out of the service |
| `apps/api/src/modules/hema-ratings/hema-ratings-results.ts`      | page reader                                             |
| `apps/api/src/modules/hema-ratings/medal-stage.ts`               | round reader and medal rule                             |
| `apps/api/src/modules/fighters/medal-proposals.service.ts`       | the door's work                                         |
| `packages/types/src/medal-proposals.ts`                          | the answer's type and the refusal code (subpath export) |
| `apps/web-public/app/profile/fighter/medal-proposals.ts`         | pure: marks, ticks, rows                                |
| `apps/web-public/app/profile/fighter/MedalImport.tsx`            | the button and the list                                 |
| `apps/web-public/app/profile/fighter/HemaRatingsNumberField.tsx` | the number box and its help                             |

The spec puts both readers in one file. They are split here: the page's markup and the medal rule change for different reasons, and one file would pass the 400-line cap with its table.

---

### Task 1: The weapon link, and finding C1

**Files:**

- Create: `packages/db/migrations/03NN_weapon_hema_ratings_names.sql`, `packages/db/test/weapon-hema-ratings-names.test.ts`, `apps/api/src/modules/hema-ratings/weapon-names.ts`, `weapon-names.test.ts`, `apps/api/src/modules/admin/weapons/weapons-admin.hema-names.test.ts`, `apps/web-admin/app/admin/weapons/page.hema-names.test.tsx`
- Modify: `apps/api/src/modules/hema-ratings/weapon-rating.ts:39-70,99-125`, `hema-ratings.service.ts:600-660`, `apps/api/src/modules/admin/weapons/weapons-admin.service.ts:12-19,103-140`, `dto/weapons-admin.dto.ts`, `apps/web-admin/app/admin/weapons/page.tsx`, `packages/i18n/src/messages/{en,fr}/admin.ts`
- Test: `weapon-rating.test.ts`, `hema-ratings.service.test.ts`, `hema-ratings.snapshot-fault.test.ts`

**Interfaces:**

- Produces:
  - `interface WeaponNames { name: string; hemaNames: readonly string[] }`
  - `readWeaponNames(client: SupabaseClient): Promise<WeaponNames[]>` — selects exactly `'name, hema_ratings_names'` from `weapon_catalog`, active or not
  - `ratingNamesOf(catalog: readonly WeaponNames[], weapon: string): string[]` — the weapon's own name first, then its links; a weapon the catalogue does not hold gives its own name alone
  - `weaponOfDivision(catalog: readonly WeaponNames[], division: string): string | null` — the catalogue name
  - `pickWeaponRating(rows, names: readonly string[], now)` and `buildNameRatingIndex(fighters, names: readonly string[], now)`: `names` replaces `weapon`

- [ ] **Step 1: Migration test.** In the style of `event-dates-medal-writes.test.ts`, assert the last word on `weapon_catalog.hema_ratings_names`: `text[] not null default '{}'`, and one `update` per seed: `longsword` → `{Longsword}`, `sabre` → `{Sabre}`, `rapier` → `{Single Rapier}`, `rapier-dagger` → `{Rapier and Dagger}`, `sword-buckler` → `{Sword and Buckler}`, `sidesword` → `{Sidesword,Single Sidesword}`. Run it: red, no such column.
- [ ] **Step 2: Migration.** The column and the six updates, matched on `slug`. No RLS change: the table's read rule stays, and web roles write nothing. Run `pnpm db:migrations:replay`.
- [ ] **Step 3: Tests of `weapon-names.ts`.**

```ts
const CATALOG = [
  { name: 'Sidesword', hemaNames: ['Sidesword', 'Single Sidesword'] },
  { name: 'Sword & Buckler', hemaNames: ['Sword and Buckler'] },
  { name: 'Messer', hemaNames: [] },
];
expect(ratingNamesOf(CATALOG, ' sword & buckler ')).toEqual([
  'Sword & Buckler',
  'Sword and Buckler',
]);
expect(ratingNamesOf(CATALOG, 'Messer')).toEqual(['Messer']);
expect(ratingNamesOf(CATALOG, 'Katana')).toEqual(['Katana']);
expect(weaponOfDivision(CATALOG, 'Mixed Steel Single Sidesword (Adult Open)')).toBe('Sidesword');
expect(weaponOfDivision(CATALOG, "Mixed & Men's Steel Sword and Buckler")).toBe('Sword & Buckler');
expect(weaponOfDivision(CATALOG, "Women's Synthetic Messer")).toBe('Messer');
expect(weaponOfDivision(CATALOG, 'Mixed Steel Glaive')).toBeNull();
```

- [ ] **Step 4: Write `weapon-names.ts`.** The words dropped from a Division are the spec's section 4 list. Compare through `fold` (`common/fold.ts`), spaces collapsed.
- [ ] **Step 5: Test of finding C1**, in `hema-ratings.service.test.ts`: a Tournament of "Sword & Buckler", a snapshot row headed "Sword and Buckler" at 1500, `resolveWeightedRatings(['990001'], 'Sword & Buckler', { now })` → `Map { '990001' => 1500 }`. Assert the catalogue's select string. Run: red, an empty map.
- [ ] **Step 6: The two rating functions take `names`**, and both `resolve…` methods read the catalogue once per call. A failed catalogue read follows the snapshot's own rule: it stops a draw, and with `bestEffort` it logs and falls back to the weapon's own name. Add both cases to `hema-ratings.snapshot-fault.test.ts`. Six files build the service (`git grep -nE "new HemaRatingsService\("`). The double in `hema-ratings.service.test.ts` answers every table with one chain: route it by table first, or the catalogue read gets the snapshot and the test proves nothing. Add `hema_ratings_names` to the catalogue rows of `teams/team-draw.fixtures.ts`.
- [ ] **Step 7: The super admin's field.** `updateWeaponSchema` gains `hemaRatingsNames: z.array(z.string().trim().min(1).max(100)).max(20).optional()`. `update` writes `hema_ratings_names`. One spelling must lead to one weapon: `assertNameAvailable` checks a new name, a renamed one and each link against every other weapon's name AND links, and its 409 names that weapon. Tests: the write payload; linking "Rapier" to Sabre is refused; creating or renaming a weapon to another one's link is refused; an update without the key leaves the column out of the payload.
- [ ] **Step 8: The screen.** The weapons table gains a column "HEMA Ratings names" (« Noms sur HEMA Ratings ») and a row action "Edit names" (« Modifier les noms ») that opens the existing `PromptDialog` with `allowEmpty`, names separated by commas. Hint: "As written on hemaratings.com, separated by commas." (« Tels qu'écrits sur hemaratings.com, séparés par des virgules. »). Test: `Sidesword, Single Sidesword` sends `['Sidesword', 'Single Sidesword']`; an emptied box sends `[]`.
- [ ] **Step 9: `pnpm openapi:emit && pnpm openapi:client`**, gates, commit: `feat(weapons): link each weapon to its HEMA Ratings names; "Sword & Buckler" is rated`

### Task 2: A Fighter's medals, clubs and weapons are each saved in one write, and a failed read never empties the form

**Files:**

- Create: `packages/db/migrations/03NN_replace_fighter_lists.sql`, `packages/db/test/replace-fighter-lists.test.ts`, `scripts/lib/merge-probe-fighter-lists.mjs`
- Modify: `apps/api/src/modules/fighters/fighters.service.ts` (`replaceFighterMedals`, `replaceFighterClubs`, `replaceFighterWeapons`, `getMyProfile`, the three `getFighter…Links`), `apps/api/src/modules/fighters/fighters.service.test.ts`, `scripts/db-merge-probe.mjs`, `scripts/README.md:67`, `CONTRIBUTING.md:23`

**Interfaces:**

- Produces: `public.replace_fighter_manual_medals(p_global_person_id uuid, p_medals jsonb) returns void`; `p_medals` is `[{competition, year, rank, weapon}]`, and the list's order becomes `sort_order` from 0
  - `public.replace_fighter_clubs(p_global_person_id uuid, p_clubs jsonb) returns void`; `p_clubs` is `[{club_id, role, sort_order}]` (the order counts per role, so it is sent)
  - `public.replace_fighter_weapons(p_global_person_id uuid, p_weapons jsonb) returns void`; `p_weapons` is `[{weapon_id, favorite, level, style}]`, and the list's order becomes `sort_order` from 0

Ruling 1517 (2026-12-22) adds the clubs and the weapons to ruling 1506's medals.

- [ ] **Step 1: Function test**, on the migration text, for each of the three: `language sql`, `set search_path = public, pg_catalog`, not `security definer`; the delete and the insert both take the person from the parameter; `execute` revoked from public, anon and authenticated, granted to service_role.
- [ ] **Step 2: Write the three** on the model of `replace_league_rankings` (0190), with `jsonb_array_elements(…) with ordinality` for the order. Replay the migrations.
- [ ] **Step 3: The database check CI runs.** `scripts/lib/merge-probe-fighter-lists.mjs`, called from `scripts/db-merge-probe.mjs` (it seeds profiles, runs as `service_role` and rolls back): for each function, a call with one good row and one bad one is refused and the old rows are still there; a good call replaces them in order. The bad rows: a medal of rank 4; a club of role `guest`; one weapon twice. Add the three signatures to `onlyTheServiceRole` and raise `EXPECTED_CHECKS`. No new CI step.
- [ ] **Step 4: Service test.** `updateMyProfile` with two medals calls `rpc('replace_fighter_manual_medals', { p_global_person_id, p_medals })` with both rows, in order, and never touches `from('fighter_manual_medals').delete`. The same for clubs and weapons, with their own rows. A failed call throws `databaseFailed`. A club typed by name that cannot be made (`resolveClubInput` throws) calls no `rpc`: today the delete has already run by then. Run: red.
- [ ] **Step 5: Replace each pair of calls by the one.** Every club is resolved before the write.
- [ ] **Step 6: The read.** Today a failed read of the medals answers `[]`: the form loads with none, and the next Save deletes them all, with success. `getMyProfile` must fail instead, for medals, clubs and weapons, since the form sends all three back. The public profile (`:1384-1389`) keeps its empty list. Tests: each of the three reads failing → `getMyProfile` throws `databaseFailed`; the same failure on the public profile still answers the page.
- [ ] **Step 7: Gates, commit:** `fix(fighters): a failed save or read keeps a Fighter's medals, clubs and weapons`

### Task 3: The readers

**Files:**

- Create: `hema-ratings-html.ts`, `hema-ratings-results.ts`, `medal-stage.ts`, their tests, and `hema-ratings-results.fixtures.ts` (all in `apps/api/src/modules/hema-ratings/`)
- Modify: `hema-ratings.service.ts:34-45,161-236`, `apps/api/tsconfig.build.json` (a line for the fixtures file)

**Interfaces:**

- Produces:
  - `fetchHemaRatingsDetailHtml(id: string): Promise<string>`, the one download; `fetchHemaRatingsProfile` calls it
  - `parseHemaRatingsResults(html: string): { entries: ResultEntry[]; counts: SectionCount[] }`, `ResultEntry` as in the spec, `interface SectionCount { title: string; announced: number; parsed: number }`
  - `classifyStage(text: string): { kind: StageKind; known: boolean }`
  - `proposeMedal(entry: Pick<ResultEntry, 'fights'>): { rank: 1 | 2 | 3; sure: boolean; fight: { stage: string; outcome: 'WIN' | 'LOSS' } } | null`; `fight` is the one the proposal rests on, for the screen

- [ ] **Step 1: Read the operator's own page once** (ruling 1505), into the scratchpad and never the repo. Settle three things: where a section's title sits, which of the announced fights the draft reader missed, and whether the page writes accents as entities (`&#233;`). Write the answers as a comment above the parser's patterns. If it does, `decodeHtml` learns numeric entities and the fixture holds one.
- [ ] **Step 2: Stage table test.** One `it.each` row per stage text of the spec's section 2, with its kind and its `known` flag, and these four by name: `Final 1/4` → `earlier`; `Consolation Semifinals` → `consolation`; `Final Pool` → `pool`; `Losers Bracket Final` → `consolation`, not known.
- [ ] **Step 3: Write `classifyStage`.** Known texts first, by exact folded match; then the loose words, in the spec's order.
- [ ] **Step 4: Medal rule test.** One case per row of the spec's section 3, plus: a lost `Final 1/4` → null; a won `Grand Final` → gold, not sure; two `final` fights → null.
- [ ] **Step 5: Write `proposeMedal`.**
- [ ] **Step 6: The fixture**, in the page's shape: three events in two weapon sections, one event in both, an opponent named `Zzyzx Opponent`, an unrated opponent, an event named `L&#39;Épée &amp; Co` in the source, and one section that announces one more fight than it holds.
- [ ] **Step 7: Page test.** The entries equal a hand-written list; the event name reads `L'Épée & Co`; `counts` shows the short section; `JSON.stringify(result)` does not contain `Zzyzx`.
- [ ] **Step 8: Move the two HTML helpers, split the download, write the parser.** The Opponent cell is matched and not captured. The existing profile tests stay green unchanged.
- [ ] **Step 9: Gates, commit:** `feat(hema-ratings): read a fighter page's bouts and tell which are medals`

### Task 4: The door

**Files:**

- Create: `packages/types/src/medal-proposals.ts` (and its `./medal-proposals` line in `packages/types/package.json`), `apps/api/src/modules/fighters/medal-proposals.service.ts`, `medal-proposals.service.test.ts`, `medal-proposals.route.test.ts`, `apps/api/src/common/throttling/throttle-hema-medals.ts`, `throttle-hema-medals.test.ts`
- Modify: `fighters.controller.ts` (after `me/referee-stats`), `fighters.module.ts`, `throttle-profiles.ts`, `throttler-options.ts`

**Interfaces:**

- Consumes: Task 1 `readWeaponNames`, `weaponOfDivision`; Task 3 `fetchHemaRatingsDetailHtml`, `parseHemaRatingsResults`, `proposeMedal`
- Produces: `GET /api/v1/fighters/me/hema-ratings/medal-proposals` → `{ proposals: MedalProposal[] }`; `MedalProposal` as in the spec's section 5; `HEMA_RATINGS_ID_MISSING_CODE = 'hema_ratings_id_missing'`; `MedalProposalsService.forUser(userId: string): Promise<{ proposals: MedalProposal[] }>`

- [ ] **Step 1: Service tests**, the download stubbed:

| Case                                                                     | Expected                                                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| number `990001`                                                          | the download is asked for `'990001'`; the profile read is filtered on `claimed_by_user_id` |
| no number, or blank                                                      | 409, code `hema_ratings_id_missing`; no download                                           |
| number `12/../x`                                                         | the same 409; no download                                                                  |
| `disable_hema_sync` on                                                   | `OperationalUnavailableException`; no download                                             |
| the download throws                                                      | `OperationalUnavailableException`; the log line names no fighter                           |
| 67 fights announced, 0 read                                              | `OperationalUnavailableException`                                                          |
| the page holds `heading_tournament_` and no section title is found       | `OperationalUnavailableException`, and a log line                                          |
| no section and no bout at all                                            | `{ proposals: [] }`                                                                        |
| 67 announced, 66 read                                                    | proposals, and one warning with both numbers                                               |
| an event of 1999                                                         | left out                                                                                   |
| an event name of 230 characters                                          | cut to 200                                                                                 |
| a Division no weapon links                                               | `weapon: null`                                                                             |
| her MyClash Event "Open de Test" of 2025, the page's "Open de test" 2025 | `mayCountFromMyClash: true`; false for 2024                                                |
| two events                                                               | newest year first, then the event name                                                     |

- [ ] **Step 2: Write the service.** Her MyClash Events come from her registrations (`persons!inner(global_person_id)`, the join `fetchCareerRegistrations` uses), select `tournaments(status, events(name, start_date, status, event_kind))`, kept by the same two filters it applies, `isPublicEntry` and `countsTowardStats`: a test Event counts for nothing. Names compare through `fold`. Add the test: a test Event of that name gives `mayCountFromMyClash: false`. The 503 carries an English sentence for the log and other callers; the screen says its own (Task 6).
- [ ] **Step 3: Throttle test and code**, copied in shape from `throttle-fightbook-qr-mint`: name `hema-medals`, `HEMA_MEDALS_THROTTLE = { limit: 5, ttl: 3_600_000 }`, marker `ThrottleHemaMedals()`.
- [ ] **Step 4: Route test**, over HTTP: no login → 401 and no download; the sixth call in an hour → 429; the mark is on the handler.
- [ ] **Step 5: The handler** `myMedalProposals`, through `getClaimedUserId`. Run `route-authz.test.ts`: the pins stay 0 / 19 / 0.
- [ ] **Step 6: OpenAPI, gates, commit:** `feat(fighters): a Fighter can ask which medals their HEMA Ratings page holds`

### Task 5: The Fighter's own number box

**Files:**

- Create: `apps/web-public/app/profile/fighter/HemaRatingsNumberField.tsx`, `HemaRatingsNumberField.test.tsx`
- Modify: `profile-form.ts` (`hema_ratings_id` on `FighterProfile`, `hemaRatingsId: string` on `FormState`), `FighterProfileClient.tsx` (field, save payload, save refusal), `apps/api/src/modules/fighters/dto/fighters.dto.ts`, `packages/i18n/src/messages/{en,fr}/publicApp.ts`

**Interfaces:**

- Produces: the field's id `hema-ratings-number`, which Task 6 links to; `FighterProfile.hema_ratings_id?: string | null`

- [ ] **Step 1: DTO test.** On `updateMyFighterProfileSchema`: `'990001'` and `''` (clears) pass; `'12/../x'`, `'10 458'` and 11 digits are refused. The organiser and super admin schemas do not change. Use `safeExtend`: `updateFighterSchema` holds a `.refine`, and Zod 4 throws at import when `.extend` overwrites one of its keys.
- [ ] **Step 2: Screen tests.** The box shows the saved number. A save that did not touch it sends no `hemaRatingsId` key, so an old number that is not digits never blocks a save. A changed one sends it. An 409 `hema_ratings_id_taken` shows "This HEMA Ratings number is already on another profile. Write to a super admin." (« Ce numéro HEMA Ratings est déjà sur un autre profil. Écrivez à un super admin. ») and keeps what she typed. Letters are refused on the page, before the save.
- [ ] **Step 3: Write the field**, on the page's own local `Field`, below the practising year. Label "HEMA Ratings number" (« Numéro HEMA Ratings »). Help: "Open your page on hemaratings.com. Your number is in its address: hemaratings.com/fighters/details/**your number**/." (« Ouvrez votre page sur hemaratings.com. Votre numéro est dans son adresse : … »), with a link to `https://hemaratings.com/fighters/`.
- [ ] **Step 4: Gates, commit:** `feat(profile): a Fighter sets their own HEMA Ratings number`

### Task 6: The button and the list

**Files:**

- Create: `apps/web-public/app/profile/fighter/medal-proposals.ts`, `medal-proposals.test.ts`, `MedalImport.tsx`, `MedalImport.test.tsx`
- Modify: `FighterProfileClient.tsx` (mount above the medal rows; append), `packages/i18n/src/messages/{en,fr}/publicApp.ts`

**Interfaces:**

- Consumes: Task 4 the route and `MedalProposal`; Task 5 `#hema-ratings-number`; `weaponKey` (`@/lib/weapon-stats`), `normalizeForSearch` and `Modal` (`@myclash/ui`), `apiRequest`
- Produces:
  - `alreadyOnProfile(proposals: readonly MedalProposal[], rows: readonly MedalFormRow[], picked: Readonly<Record<string, string>>): Set<string>` — keys; `picked` holds the weapon she chose per key; each row accounts for one proposal at most
  - `startsTicked(proposal: MedalProposal): boolean` — sure, a weapon, and not `mayCountFromMyClash`
  - `<MedalImport savedNumber={string | null} typedNumber={string} rows={MedalFormRow[]} weapons={Weapon[]} onAdd={(rows: MedalFormRow[]) => void} />`

- [ ] **Step 1: Pure tests.** Two equal golds and one equal row → exactly one key is on the profile. Accents and case do not matter; a year apart does. No weapon and none picked → never on the profile; the weapon picked → on the profile. `startsTicked` for each of: sure; unsure; may count; no weapon.
- [ ] **Step 2: Write `medal-proposals.ts`.**
- [ ] **Step 3: Screen tests.** Three proposals, two ticked, "Add 2 medals" → `onAdd` gets the two rows and nothing is sent. An unsure line starts not ticked with "Check this one" (« À vérifier »); a lost semi-final adds "The event lists no bronze match." (« L'événement n'indique aucun match pour le bronze. »), known from rank 3 with `LOSS`. A line that may count from MyClash starts not ticked with "May already count from MyClash" (« Compte peut-être déjà dans MyClash »). A line with no weapon cannot be ticked until she picks one. No saved number → no button, one sentence that links to `#hema-ratings-number`. A typed number that is not saved → "Save your profile first, then look on HEMA Ratings." A saved number that is not digits → no button, "Your HEMA Ratings number must hold digits only. Correct it first.", with the same link. An empty answer → "No medal found on your HEMA Ratings page." The button is disabled while the call runs.
- [ ] **Step 4: The refusals, in French.** `failureMessage` would show the server's English for a 503, so the screen maps each status to a key of its own. Draw it with `locale="fr"` and assert: 503 → « HEMA Ratings n'a pas répondu. Réessayez plus tard. »; 429 → « Vous avez regardé 5 fois en une heure. Réessayez plus tard. »; 409 → « Ajoutez d'abord votre numéro HEMA Ratings. »
- [ ] **Step 5: Write `MedalImport.tsx`**, laid out as the spec's section 6, one year heading per year, stage and outcome as sent.
- [ ] **Step 6: Mount it, and two tests through the page.** Add two medals, press Save: the payload's `medals` holds the old rows and the two new ones. The save answers 401: the added rows stay on screen, unsaved, and the error shows.
- [ ] **Step 7: Look at it in a browser** at 390 and 1280 px, in both languages. Gates, commit: `feat(profile): pick medals from a HEMA Ratings page`

### Task 7: Docs

- [ ] **Step 1:** `docs/ARCHITECTURE.md` §11.1 and §11.2 as the spec's section 7 says, with the weapon link and the throttle; one sentence in `myclash.md`; the throttler list in `docs/SECURITY_POSTURE.md:22`; the privacy page in both languages (`privacypolicy.astro:240`, §7.2), which says only ratings are read: bouts are read too, at the Fighter's press, and not kept.
- [ ] **Step 2:** `git mv` the spec to `docs/superpowers/archive/specs/`, fix the register's path to it, delete this plan.
- [ ] **Step 3:** Docs gates, commit: `docs(hema-ratings): medal import is built; its spec to the archive`
- [ ] **Step 4: Live check, by the operator, once:** on their own profile, the list agrees with their page.

## After this plan

Rulings 1508 to 1510 (mixed before women's, never by name once linked, count to the month's end) change `weapon-rating.ts` too. They follow as their own slice, on top of Task 1.

Named, not in this plan:

- The website matches a rating to a weapon by its own rule (`matchHemaRating`, `apps/web-public/src/lib/weapon-stats.ts:70`): the Rapier tab of a profile never shows a "Single Rapier" rating. It should read the link of Task 1; it fits the same later slice.
- Two open tabs: the older tab's Save replaces the whole list, imported medals included. It is so today for every field of this form.
