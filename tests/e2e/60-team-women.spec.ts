import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import * as blind from './_blind';
import { FIGHTERS_MISSING, FIGHTER_LOGINS, signInFighter, type Fighter } from './_fighters';
import {
  aClubPerson,
  aPersonInANewClub,
  aTeamTournament,
  CLUBS,
  dialogSave,
  editTeam,
  openTeamRulesTab,
  openTeams,
  readinessRow,
  ruleNumber,
  ruleOn,
  rulesCellOf,
  saveAndAccept,
  saveTeamRules,
  seat,
  storedRules,
  type ClubPerson,
} from './_team-rules';
import * as women from './_team-women';

/**
 * The women rule (slice 7b, rulings 1224, 1259, 1267, 1318, 1319, 1326, 1327; Calls 46-59) end to
 * end on the real screens (run with E2E_TEAM_TOURNAMENT=1 and the two fighter accounts of
 * `_fighters.ts`). Marc's team Tournament "Team Longsword" (default size 3) holds Paris, Lille and
 * Nantes. "Zoé" of the story is Fighter A: her entry is added by Marc with her address and her
 * profile, so the save claims it for her account. Every other name is invented. Each step names
 * its break; each break was proved red on its own image of the isolated stack (the stack run
 * record).
 *
 *   0. Fighter A's profile: its gender, Club and visibility map read; ONE save clears the gender
 *      and takes the `gender` key out of the map (step 7 reads the default); it reads null.
 *      `afterAll` puts both back with her kept sign-in, and removes the membership step 8 added.
 *  0b. Ruling 1329, before any Lille Person: beside "Lyon AMHE" (Odile), Marc adds Léa on
 *      Participants and picks "+ Create new club Lille AMHE": her Club is "Lille AMHE". Break: the
 *      old resolver, fuzzy match first → "Lyon AMHE", red. A Club already named "Lille AMHE" (a
 *      rerun) gets no create row: the step picks it and says so in the run's annotations.
 *   1. Marc turns on "Women on the seats, at least" 1 and saves: stored. Break: the women rule
 *      made unparseable (a required key no client sends in its Zod variant; taking the variant out
 *      does not compile, the kinds pin) → the save refused, red.
 *   2. On Participants, Marc sets Xavier and Yann "Man" in the edit dialog. Break: the edit's body
 *      without the gender → step 3's line names Xavier and Yann too, red.
 *   3. Paris: Xavier, Yann, Zoé → saved, "Missing data", "Zoé …: gender not known…". Break: a
 *      gender not known counted as a woman → "Meets the rules", red.
 *   4. Fighter A picks "Woman" on her profile page; Marc reloads Teams: Paris "Meets the rules".
 *      Break: the rule reads the entry only → still "Missing data", red.
 *   5. Lille: Ugo, Victor (Man) and her namesake (her name and Club, linked to her profile by the
 *      resolver, claimed by nobody) → "Missing data". Break: the claim check dropped → "Meets the
 *      rules", red. Her profile with no Club: skipped with its reason (B5's unit case is the
 *      proof), and an invented Wanda takes the seat.
 *   6. Nantes: three men → refused, "Women on the seats: 0; at least 1." and "Save and accept";
 *      pressed → "Accepted by the organiser". Break: `breaks` judged `missing` → saved, red.
 *   7. An anonymous visitor reads her public profile: no `gender_category` (ruling 1318). Break:
 *      the gender shown by default → red.
 *   8. Fighter B, a `read_only` member of the club, reads Teams: Lille "Missing data", the withheld
 *      line, no name. Break: no redaction → the namesake named, red. He must not be a member
 *      already: the add is an upsert that would demote him, so the step then fails and adds
 *      nothing, and `afterAll` removes nothing.
 *   9. The readiness row counts Lille (missing data), not Paris or Nantes. Break: missing data read
 *      as met → "No team breaks a team rule or misses data.", red.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

const WOMEN = 'Women on the seats, at least';
const unknownLine = (name: string) =>
  `${name}: gender not known. Set it on the Person; a Fighter whose entry is linked to their account can also set it on their profile.`;
const REFUSED = 'This team breaks a team rule: Women on the seats: 0; at least 1.';
const WITHHELD = 'Another team rule needs attention. Only the organisers see which.';

/** Fighter A's values as step 0 found them: set before its write, read by `afterAll`. */
let found: women.OwnProfile | null = null;
/** Fighter B's account, set only once step 8 has added his membership: `afterAll` removes it. */
let fighterBUserId: string | null = null;

/** The chip of a team's verdict, on the Teams screen. */
const chip = (page: Page, team: string, words: string) =>
  rulesCellOf(page, team).getByText(words, { exact: true });

/** A team's "gender not known" line. */
const unknownOf = (page: Page, team: string) =>
  rulesCellOf(page, team).getByText(/: gender not known\./);

test.describe('team women', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to judge teams against the women rule');
  test.skip(FIGHTERS_MISSING !== null, FIGHTERS_MISSING ?? '');

  // Each clean-up runs even when another failed: the accounts are the operator's.
  test.afterAll(async ({ playwright }) => {
    const { baseURL } = runContext();
    const owner = await playwright.request.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    const failed: unknown[] = [];
    const attempt = async (work: () => Promise<void>) => {
      try {
        await work();
      } catch (error) {
        failed.push(error);
      }
    };
    const profile = found;
    if (profile) {
      await attempt(async () => {
        const a = await playwright.request.newContext({
          baseURL,
          ignoreHTTPSErrors: true,
          storageState: women.FIGHTER_A_STATE,
        });
        try {
          await women.putProfileBack(a, profile);
        } finally {
          await a.dispose();
        }
      });
    }
    const userId = fighterBUserId;
    if (userId) await attempt(() => women.removeMember(owner, userId));
    await attempt(() => blind.hideOwnEvents(owner, CLEANUP));
    await owner.dispose();
    if (failed.length > 0) throw failed[0];
  });

  test('steps 0-9: the women rule, a claimed link, a namesake, C12, the readiness row', async ({
    page,
    request,
    browser,
    playwright,
  }) => {
    test.setTimeout(480_000);
    const api = apiFor(request);
    const [loginA, loginB] = FIGHTER_LOGINS;
    const fighters: Fighter[] = [];
    try {
      const a = await signInFighter(browser, loginA!);
      fighters.push(a);
      await women.keepSignIn(a);

      const profile = await test.step('step 0: her gender not said, shown by default', async () => {
        const read = await women.ownProfile(a.api);
        found = read;
        await women.clearGender(a.api, read);
        const cleared = await women.ownProfile(a.api);
        expect(cleared.gender, 'step 0: her gender reads not said').toBeNull();
        expect(cleared.visibility, 'step 0: the map holds no gender key').not.toHaveProperty(
          'gender',
        );
        return read;
      });

      const event = await blind.anOwnEvent(api, 'team-women');
      const tournament = await aTeamTournament(api, event.id, ['Paris', 'Lille', 'Nantes']);
      const familyName = `Tw${Date.now().toString(36)}`;
      const of = (givenName: string, club: string, genderCategory?: 'man') =>
        aClubPerson(api, event.id, { givenName, familyName, club, genderCategory });
      await test.step('step 0b: "+ Create new club Lille AMHE" makes Lille AMHE', async () => {
        await of('Odile', CLUBS.lyon);
        const club = await aPersonInANewClub(
          page,
          api,
          event.id,
          { givenName: 'Léa', familyName },
          CLUBS.lille,
        );
        expect(club, 'step 0b: the Club typed, not a look-alike (ruling 1329)').toBe(CLUBS.lille);
      });
      const xavier = await of('Xavier', CLUBS.paris);
      const yann = await of('Yann', CLUBS.paris);
      const ugo = await of('Ugo', CLUBS.lille, 'man');
      const victor = await of('Victor', CLUBS.lille, 'man');
      // No given name inside another: the picker finds a Person by a piece of the name.
      const nantes = [
        await of('Kevin', CLUBS.nantes, 'man'),
        await of('Ivan', CLUBS.nantes, 'man'),
        await of('Jules', CLUBS.nantes, 'man'),
      ];
      const zoe = await women.herEntry(api, event.id, profile, loginA!.email);

      await test.step('step 1: Marc turns the women rule on', async () => {
        await openTeamRulesTab(page, event.id, tournament.id);
        await ruleOn(page, WOMEN);
        await ruleNumber(page, WOMEN, 'At least').fill('1');
        await saveTeamRules(page);
        expect(await storedRules(api, tournament.id), 'step 1: the rule is stored').toEqual([
          { kind: 'women', min: 1 },
        ]);
      });

      await test.step('step 2: Xavier and Yann "Man" on Participants', async () => {
        for (const givenName of ['Xavier', 'Yann']) {
          await women.genderOnParticipants(page, event.id, { givenName, familyName }, 'Man');
        }
      });

      await test.step('step 3: Paris misses data: her gender is not known', async () => {
        await openTeams(page, event.id, 'Paris');
        const dialog = await editTeam(page, 'Paris');
        await seat(dialog, 1, xavier);
        await seat(dialog, 2, yann);
        await seat(dialog, 3, zoe);
        await dialogSave(dialog).click();
        await expect(dialog, 'step 3: saved').toHaveCount(0);
        await expect(
          chip(page, 'Paris', 'Missing data'),
          'step 3: unknown is no woman',
        ).toBeVisible();
        await expect(unknownOf(page, 'Paris'), 'step 3: only Zoé is not known').toHaveText(
          unknownLine(zoe.name),
        );
      });

      await test.step('step 4: she says "Woman" on her profile; Paris meets the rule', async () => {
        await women.genderOnProfile(a, 'Woman');
        await women.keepSignIn(a);
        await openTeams(page, event.id, 'Paris');
        await expect(
          chip(page, 'Paris', 'Meets the rules'),
          'step 4: her profile counts through the claimed link',
        ).toBeVisible();
      });

      const third = await test.step('step 5: Lille, her namesake lends nothing', async () => {
        const seated = await namesakeOrWanda(api, event.id, profile, familyName);
        await openTeams(page, event.id, 'Paris');
        const dialog = await editTeam(page, 'Lille');
        await seat(dialog, 1, ugo);
        await seat(dialog, 2, victor);
        await women.seatFree(dialog, 3, seated);
        await dialogSave(dialog).click();
        await expect(dialog, 'step 5: saved').toHaveCount(0);
        await expect(
          chip(page, 'Lille', 'Missing data'),
          'step 5: a link nobody claimed lends no gender',
        ).toBeVisible();
        await expect(unknownOf(page, 'Lille')).toHaveText(unknownLine(seated.name));
        return seated;
      });

      await test.step('step 6: Nantes, three men, refused; "Save and accept"', async () => {
        const dialog = await editTeam(page, 'Nantes');
        for (const [index, man] of nantes.entries()) await seat(dialog, index + 1, man);
        await dialogSave(dialog).click();
        await expect(dialog, 'step 6: refused, with the rule').toContainText(REFUSED);
        await saveAndAccept(dialog).click();
        await expect(dialog).toHaveCount(0);
        await expect(chip(page, 'Nantes', 'Accepted by the organiser')).toBeVisible();
      });

      await test.step('step 7: her public profile shows no gender', async () => {
        const anonymous = await playwright.request.newContext({
          ignoreHTTPSErrors: true,
          storageState: { cookies: [], origins: [] },
        });
        try {
          const shown = await women.anonymousProfile(anonymous, profile.slug);
          expect(shown['slug'], 'step 7: her profile').toBe(profile.slug);
          expect(shown, 'step 7: hidden by default (ruling 1318)').not.toHaveProperty(
            'gender_category',
          );
        } finally {
          await anonymous.dispose();
        }
      });

      await test.step('step 8: a read_only member sees the chip, not the women finding', async () => {
        const b = await signInFighter(browser, loginB!);
        fighters.push(b);
        const bUserId = (await b.api.json<{ user: { id: string } }>(await b.api.get('me'))).user.id;
        await women.addReadOnly(api, loginB!.email, bUserId);
        fighterBUserId = bUserId;
        const bPage = await b.context.newPage();
        await openTeams(bPage, event.id, 'Paris');
        await expect(chip(bPage, 'Lille', 'Missing data'), 'step 8: the chip stays').toBeVisible();
        const lille = rulesCellOf(bPage, 'Lille');
        await expect(lille, 'step 8: the withheld line').toContainText(WITHHELD);
        await expect(lille, 'step 8: no name').not.toContainText('gender not known');
        await expect(lille, 'step 8: no name').not.toContainText(third.name);
      });

      await test.step('step 9: the readiness row counts Lille only', async () => {
        const row = await readinessRow(page, event.id, 'Team Longsword', 'Team rules');
        await expect(row, 'step 9: Lille misses data').toContainText(
          '0 team(s) break a team rule, 1 team(s) miss data.',
        );
      });
    } finally {
      for (const fighter of fighters) await fighter.context.close();
    }
  });
});

/**
 * Step 5's third seat: her namesake, or, when her profile has no Club (the name-and-Club tier
 * cannot reach it), an invented Wanda with no gender, so steps 8 and 9 still read Lille's
 * "Missing data". The skip is said in the run's annotations.
 */
async function namesakeOrWanda(
  api: Api,
  eventId: string,
  profile: women.OwnProfile,
  familyName: string,
): Promise<ClubPerson> {
  if (profile.clubId) {
    return women.herNamesake(api, eventId, { ...profile, clubId: profile.clubId });
  }
  test.info().annotations.push({
    type: 'skip',
    description:
      "step 5's namesake: Fighter A's profile has no Club, so no namesake reaches it by name and Club (B5's unit case is the proof)",
  });
  return aClubPerson(api, eventId, { givenName: 'Wanda', familyName, club: CLUBS.lille });
}
