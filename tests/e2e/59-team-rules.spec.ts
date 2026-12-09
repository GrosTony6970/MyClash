import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import * as blind from './_blind';
import * as lineUp from './_line-up';
import { primary, clock } from './_swap';
import { readTeamPoolBouts, type Team } from './_team';
import {
  aClubPerson,
  CLUBS,
  dialogSave,
  editTeam,
  judgedTeam,
  openTeamRulesTab,
  openTeams,
  RATED,
  readinessRow,
  reserve,
  ruleNumber,
  ruleOn,
  rulesCellOf,
  saveAndAccept,
  saveTeamRules,
  seat,
  storedRules,
  unseat,
  type ClubPerson,
} from './_team-rules';

/**
 * Team rules (slice 7a, rulings 1218-1225, 1315, 1316; Calls 1-42) end to end: the real organiser
 * screens, server and pad (run with E2E_TEAM_TOURNAMENT=1). Marc's team Tournament "Team
 * Longsword" (longsword, default size 3) holds Lyon, Paris and Nantes; its Persons come from four
 * Clubs: Lyon AMHE, Paris Escrime, Nantes HEMA and Lille AMHE. Every name, Club and HEMA Ratings
 * id is invented.
 *
 * HEMA Ratings (Call 42): a save with no snapshot takes no rating, so the story needs one. The
 * seeder (`pnpm e2e:hema-59`, local stacks only; the e2e README's "Team rules, from the tab to
 * the pad" section) writes an invented snapshot as the latest one: Anna 1250, Chloé 1050 and
 * David 900 at longsword; Ben and everyone else have no HEMA Ratings id, so they are unrated and
 * count 1100. `E2E_HEMA_SNAPSHOT` says which state the stack is in: `none` runs step 0 only,
 * `seeded` runs steps 1-8 only. Each step names its break; each break was proved red on its own
 * image of the isolated stack (the stack run record).
 *
 *   0. (no snapshot) A save of a team of a Tournament with a rating rule, naming Gil, who holds a
 *      HEMA Ratings id, says "HEMA Ratings could not be read" and takes no rating: Rennes shows
 *      "Missing data". (A member with no id is unrated whatever the snapshot says.) Break: the members write
 *      without its snapshot check (Call 42, `snapshot-held.ts`) → no notice, red.
 *   1. Marc sets size 3 to 3, Reserves at most 1, Fighters of one Club on the seats at least 3, a
 *      total rating at most 3400 with an unrated Fighter as 1100; the tab says "The cap adds each
 *      team's 3 best ratings." The tab, read again, shows them on. Break: `teamRules` out of
 *      the update DTO (T5) → red.
 *   2. Paris: Xavier and Yann of Paris Escrime on seats 1 and 2, seat 3 empty, Zoé of Paris
 *      Escrime as Reserve → saved, "Not complete", "2 of one Club on the seats: at least 3."
 *      Break: `club_same` counting Reserves (T3, ruling 1315) → "Meets the rules", red.
 *   3. Nantes: Emma and Farid of Nantes HEMA, Victor of Lille AMHE → refused with the rule's line
 *      and "Save and accept"; pressed → "Accepted by the organiser". Break: the composition check
 *      skipped in `replaceMembers` (T6) → no refusal, red.
 *   4. Wout of Lille AMHE in Victor's seat → refused again with "Save and accept": the acceptance
 *      was for the old roster. Marc cancels. Break: `rosterKeyOf` ignoring the Persons (T3) →
 *      saved with no refusal, red.
 *   5. Lyon: Anna, Ben and Chloé of Lyon AMHE on the seats, David of Paris Escrime as Reserve →
 *      "Meets the rules"; its frozen ratings give a total of 3400 (1250 + 1100 + 1050; David's 900
 *      is not among the 3 best). The cap lowered to 3200: Lyon "Breaks a rule", "Total rating 3400
 *      of the 3 best: at most 3200."; "Accept as it is" → "Accepted by the organiser". Break: the
 *      row's button sends no kind (T11) → the route answers 400, the chip stays, red.
 *   6. The readiness panel: "Team rules: 2 team(s) break a team rule, 0 team(s) miss data." (Paris
 *      and Nantes, 3 × 1100 = 3300 over the lower cap; Lyon accepted). Break: the readiness
 *      snapshot without `teamRules` (T12) → no row, red.
 *   7. The Pools page names Paris and Nantes, not Lyon; Generate still makes the Pools. Break: the
 *      notice not mounted (T13) → red.
 *   8. Lyon's Pool bout against Paris on the tablet: Ben starts, a hit, David comes on for Ben;
 *      nothing refuses, and the server holds David's line-up. No 7a break: this step is hard rule
 *      3's proof that the pad reads no team rule (as 58's step 5 reads 6a's owner end to end).
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());
const SNAPSHOT = process.env.E2E_HEMA_SNAPSHOT ?? '';

/** An invented HEMA Ratings id that the seeded snapshot does not hold. */
const NOT_IN_SNAPSHOT = '9905904';
const REFUSED_CLUB = 'This team breaks a team rule: 2 of one Club on the seats: at least 3.';
const NOT_READ =
  'HEMA Ratings could not be read. The new members have no rating taken: press "Refresh ratings" later.';

/** Marc's team Tournament of the Event: longsword, default size 3, no Pools yet. */
async function aTeamTournament(
  api: Api,
  eventId: string,
  teamNames: string[],
): Promise<{ id: string; teams: Team[] }> {
  const token = Date.now().toString(36);
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/tournaments`, {
      data: {
        name: 'Team Longsword',
        slug: `team-longsword-${token}`,
        weapon: 'longsword',
        color: 'red',
        entrantKind: 'team',
        teamDefaultSize: 3,
      },
    }),
  );
  const teams: Team[] = [];
  for (const [index, name] of teamNames.entries()) {
    teams.push(
      await api.json<Team>(
        await api.post(`tournaments/${tournament.id}/teams`, { data: { name, seed: index + 1 } }),
      ),
    );
  }
  return { id: tournament.id, teams };
}

/** The story's eleven Persons, of four Clubs; three of Lyon's hold an invented HEMA Ratings id. */
async function thePeople(api: Api, eventId: string) {
  const familyName = `Tr${Date.now().toString(36)}`;
  const of = (givenName: string, club: string, hemaRatingsId?: string) =>
    aClubPerson(api, eventId, { givenName, familyName, club, hemaRatingsId });
  return {
    anna: await of('Anna', CLUBS.lyon, RATED.anna.hemaRatingsId),
    ben: await of('Ben', CLUBS.lyon),
    chloe: await of('Chloé', CLUBS.lyon, RATED.chloe.hemaRatingsId),
    david: await of('David', CLUBS.paris, RATED.david.hemaRatingsId),
    xavier: await of('Xavier', CLUBS.paris),
    yann: await of('Yann', CLUBS.paris),
    zoe: await of('Zoé', CLUBS.paris),
    emma: await of('Emma', CLUBS.nantes),
    farid: await of('Farid', CLUBS.nantes),
    victor: await of('Victor', CLUBS.lille),
    wout: await of('Wout', CLUBS.lille),
  };
}

/** The chip of a team's verdict, on the Teams screen. */
const chip = (page: Page, team: string, words: string) =>
  rulesCellOf(page, team).getByText(words, { exact: true });

test.describe('team rules', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to judge teams against team rules');

  // As `58`: a context of its own, because a test that times out has its `request` closed first.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  test('step 0: with no HEMA Ratings snapshot, a save says the ratings were not read', async ({
    page,
    request,
  }) => {
    test.skip(SNAPSHOT !== 'none', 'set E2E_HEMA_SNAPSHOT=none on a stack with no snapshot');
    test.setTimeout(180_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-rules-none');
    const tournament = await aTeamTournament(api, event.id, ['Rennes']);
    await api.ok(
      await api.patch(`tournaments/${tournament.id}`, {
        data: { teamRules: [{ kind: 'team_rating_total', max: 3400, unratedAs: 1100 }] },
      }),
    );
    // Gil holds an id: a member with none is unrated whatever the snapshot says (step 0 above).
    const gil = await aClubPerson(api, event.id, {
      givenName: 'Gil',
      familyName: `Tr${Date.now().toString(36)}`,
      club: CLUBS.nantes,
      hemaRatingsId: NOT_IN_SNAPSHOT,
    });

    await openTeams(page, event.id, 'Rennes');
    const dialog = await editTeam(page, 'Rennes');
    await seat(dialog, 1, gil);
    await dialogSave(dialog).click();
    await expect(dialog, 'step 0: the save is taken').toHaveCount(0);
    await expect(
      page.getByRole('status').filter({ hasText: NOT_READ }),
      'step 0: "HEMA Ratings could not be read"',
    ).toBeVisible();
    // No rating taken: the cap cannot be judged, the team misses data, on Marc's screen too.
    await expect(chip(page, 'Rennes', 'Missing data'), 'step 0: Rennes misses data').toBeVisible();
    expect((await judgedTeam(api, tournament.id, 'Rennes')).composition?.verdict).toBe('missing');
  });

  test('steps 1-8: the rules, three teams, an acceptance, the readiness row, the Pools, the pad', async ({
    page,
    request,
  }) => {
    test.skip(SNAPSHOT !== 'seeded', 'set E2E_HEMA_SNAPSHOT=seeded on a stack seeded for spec 59');
    test.setTimeout(420_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-rules');
    const tournament = await aTeamTournament(api, event.id, ['Lyon', 'Paris', 'Nantes']);
    const people = await thePeople(api, event.id);

    await test.step('step 1: Marc sets the rules on the "Team rules" tab', async () => {
      await openTeamRulesTab(page, event.id, tournament.id);
      await ruleOn(page, 'Team size');
      await ruleNumber(page, 'Team size', 'At least').fill('3');
      await ruleNumber(page, 'Team size', 'At most').fill('3');
      await ruleOn(page, 'Reserves, at most');
      await ruleNumber(page, 'Reserves, at most', 'At most').fill('1');
      const club = 'Fighters of one Club on the seats, at least';
      await ruleOn(page, club);
      await ruleNumber(page, club, 'At least').fill('3');
      const cap = 'Total rating, at most';
      await ruleOn(page, cap);
      await ruleNumber(page, cap, 'At most').fill('3400');
      await ruleNumber(page, cap, 'An unrated Fighter counts as').fill('1100');
      await expect(page.getByText("The cap adds each team's 3 best ratings.")).toBeVisible();
      await saveTeamRules(page);
      // Read again, the tab shows the rules Marc saved: each switch on, each number as typed.
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Team rules', level: 2 })).toBeVisible();
      for (const title of ['Team size', 'Reserves, at most', club, cap]) {
        await expect(page.getByRole('switch', { name: title, exact: true })).toHaveAttribute(
          'aria-checked',
          'true',
        );
      }
      await expect(ruleNumber(page, 'Team size', 'At least')).toHaveValue('3');
      await expect(ruleNumber(page, 'Team size', 'At most')).toHaveValue('3');
      await expect(ruleNumber(page, 'Reserves, at most', 'At most')).toHaveValue('1');
      await expect(ruleNumber(page, club, 'At least')).toHaveValue('3');
      await expect(ruleNumber(page, cap, 'At most')).toHaveValue('3400');
      await expect(ruleNumber(page, cap, 'An unrated Fighter counts as')).toHaveValue('1100');
      expect(await storedRules(api, tournament.id), 'step 1: the rules are stored').toEqual([
        { kind: 'size', min: 3, max: 3 },
        { kind: 'reserves', max: 1 },
        { kind: 'club_same', min: 3 },
        { kind: 'team_rating_total', max: 3400, unratedAs: 1100 },
      ]);
    });

    await test.step('step 2: Paris, a seat empty and a Reserve: "Not complete"', async () => {
      await openTeams(page, event.id, 'Lyon');
      const dialog = await editTeam(page, 'Paris');
      await seat(dialog, 1, people.xavier);
      await seat(dialog, 2, people.yann);
      await reserve(dialog, people.zoe);
      await dialogSave(dialog).click();
      await expect(dialog, 'step 2: saved').toHaveCount(0);
      await expect(chip(page, 'Paris', 'Not complete'), 'step 2: Zoé is not counted').toBeVisible();
      await expect(rulesCellOf(page, 'Paris')).toContainText(
        '2 of one Club on the seats: at least 3.',
      );
    });

    await test.step('step 3: Nantes is refused; "Save and accept" keeps it', async () => {
      const dialog = await editTeam(page, 'Nantes');
      await seat(dialog, 1, people.emma);
      await seat(dialog, 2, people.farid);
      await seat(dialog, 3, people.victor);
      await dialogSave(dialog).click();
      await expect(dialog, 'step 3: refused, with the rule').toContainText(REFUSED_CLUB);
      await saveAndAccept(dialog).click();
      await expect(dialog).toHaveCount(0);
      await expect(chip(page, 'Nantes', 'Accepted by the organiser')).toBeVisible();
    });

    await test.step("step 4: Wout in Victor's seat is refused again", async () => {
      const dialog = await editTeam(page, 'Nantes');
      await unseat(dialog, 3, people.victor);
      await seat(dialog, 3, people.wout);
      await dialogSave(dialog).click();
      await expect(dialog, 'step 4: the acceptance was for the old roster').toContainText(
        REFUSED_CLUB,
      );
      await expect(saveAndAccept(dialog)).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(chip(page, 'Nantes', 'Accepted by the organiser')).toBeVisible();
    });

    await test.step('step 5: Lyon meets the rules, breaks the lower cap, is accepted', async () => {
      const dialog = await editTeam(page, 'Lyon');
      await seat(dialog, 1, people.anna);
      await seat(dialog, 2, people.ben);
      await seat(dialog, 3, people.chloe);
      await reserve(dialog, people.david);
      await dialogSave(dialog).click();
      await expect(dialog, 'step 5: saved').toHaveCount(0);
      await expect(chip(page, 'Lyon', 'Meets the rules'), 'David is not a Club seat').toBeVisible();
      // The frozen ratings, from the seeded snapshot: Anna 1250, Ben unrated (1100), Chloé 1050.
      const lyon = await judgedTeam(api, tournament.id, 'Lyon');
      const total = lyon.composition?.findings.find((f) => f.kind === 'team_rating_total');
      expect(total?.numbers, 'step 5: the 3 best frozen ratings').toMatchObject({
        total: RATED.anna.rating + 1100 + RATED.chloe.rating,
      });

      await openTeamRulesTab(page, event.id, tournament.id);
      await ruleNumber(page, 'Total rating, at most', 'At most').fill('3200');
      await saveTeamRules(page);
      await openTeams(page, event.id, 'Lyon');
      await expect(chip(page, 'Lyon', 'Breaks a rule')).toBeVisible();
      await expect(rulesCellOf(page, 'Lyon')).toContainText(
        'Total rating 3400 of the 3 best: at most 3200.',
      );
      await rulesCellOf(page, 'Lyon')
        .getByRole('button', { name: 'Accept as it is', exact: true })
        .click();
      await expect(
        chip(page, 'Lyon', 'Accepted by the organiser'),
        'step 5: "Accept as it is" sends the kind',
      ).toBeVisible();
      await expect(chip(page, 'Paris', 'Breaks a rule')).toBeVisible();
      await expect(chip(page, 'Nantes', 'Breaks a rule')).toBeVisible();
    });

    await test.step('step 6: the readiness row counts Paris and Nantes', async () => {
      const row = await readinessRow(page, event.id, 'Team Longsword', 'Team rules');
      await expect(row, 'step 6: the "Team rules" row').toContainText(
        '2 team(s) break a team rule, 0 team(s) miss data.',
      );
    });

    await test.step('step 7: the Pools page names Paris and Nantes; Generate still draws', async () => {
      const { orgSlug } = runContext();
      const teamsRead = page.waitForResponse(
        (res) =>
          res.request().method() === 'GET' &&
          new URL(res.url()).pathname.endsWith(`/tournaments/${tournament.id}/teams`),
      );
      await page.goto(`/org/${orgSlug}/events/${event.id}/pools?tournamentId=${tournament.id}`);
      expect((await teamsRead).ok(), 'the Pools page read the teams').toBe(true);
      await expect(
        page.getByRole('status').filter({ hasText: 'These teams break a team rule' }),
        'step 7: the notice names Paris and Nantes, not Lyon',
      ).toHaveText(
        'These teams break a team rule or miss data: Paris, Nantes. You can still generate.',
      );
      const drawn = page.waitForResponse(
        (res) =>
          res.request().method() === 'POST' &&
          new URL(res.url()).pathname.endsWith(`/tournaments/${tournament.id}/generate-pools`),
      );
      await page.getByRole('button', { name: 'Generate pools', exact: true }).click();
      expect((await drawn).ok(), 'step 7: Generate is not blocked').toBe(true);
      expect(await readTeamPoolBouts(api, tournament.id), 'one Pool of 3 teams').toHaveLength(3);
    });

    await test.step('step 8: on the tablet, David comes on for Ben; nothing refuses', async () => {
      await reserveOnForBen(page, api, tournament, people.david);
    });
  });
});

/**
 * Step 8, hard rule 3: the pad reads no team rule. Lyon's Pool bout against Paris: Ben starts for
 * Lyon (Xavier for Paris), a hit, then "Change fighter" puts David on. The tablet sends both; the
 * server holds the hit and David's line-up.
 */
async function reserveOnForBen(
  page: Page,
  api: Api,
  tournament: { id: string; teams: Team[] },
  david: ClubPerson,
): Promise<void> {
  const [lyon, paris] = tournament.teams;
  const bout = (await readTeamPoolBouts(api, tournament.id)).find(
    (b) =>
      [b.red_team_id, b.blue_team_id].includes(lyon!.id) &&
      [b.red_team_id, b.blue_team_id].includes(paris!.id),
  );
  if (!bout) throw new Error('no Pool bout of Lyon against Paris');
  const lyonCorner: lineUp.Corner = bout.red_team_id === lyon!.id ? 'red' : 'blue';
  const parisCorner: lineUp.Corner = lyonCorner === 'red' ? 'blue' : 'red';

  await blind.openPad(page, bout.id);
  await primary(page).click();
  await lineUp.answerPicker(page, { [lyonCorner]: 'Ben', [parisCorner]: 'Xavier' });
  await expect(clock(page)).toHaveAttribute('data-status', 'running');
  await primary(page).click();
  await expect(clock(page)).toHaveAttribute('data-status', 'halted');
  await lineUp.scoringColumn(page, lyonCorner).getByTestId('clean-hit-button').first().click();
  await expect(page.getByText('Exchanges: 1')).toBeVisible();
  await lineUp.changeFighter(page, lyonCorner, 'David');
  await expect(lineUp.onPisteLine(page, lyonCorner), 'step 8: David on piste').toContainText(
    'David',
  );
  await blind.drained(page);
  await expect
    .poll(
      async () =>
        (await lineUp.serverLineups(api, bout.id))
          .filter((row) => row.teamId === lyon!.id)
          .map((row) => row.name),
      { timeout: 30_000, message: 'step 8: the server holds Ben, then David' },
    )
    .toEqual([expect.stringContaining('Ben'), expect.stringContaining(david.name)]);
  expect(await lineUp.serverHits(api, bout.id), 'step 8: the hit is stored').toHaveLength(1);
}
