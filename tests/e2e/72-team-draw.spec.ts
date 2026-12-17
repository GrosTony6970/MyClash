import { test, expect, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import { runContext } from './_context';
import * as blind from './_blind';
import type { Team } from './_team';
import {
  aClubPerson,
  aTeamTournament,
  CLUBS,
  openTeams,
  rulesCellOf,
  type ClubPerson,
} from './_team-rules';

/**
 * Team draw (multi-weapon slice 5, D15, D16; armoury plan, Task 5.4) on the real screens against
 * the real server (run with E2E_TEAM_TOURNAMENT=1). Marc's team Tournament (longsword, default
 * size 3) holds no team, and the rule "Fighters of one Club on the seats, at most 2". Seven
 * Persons, none rated (no HEMA Ratings id), so the list is in name order: Anna, Ben, Cleo, Dan,
 * Eve, Fay, Gil. Anna, Dan and Eve are of Lyon AMHE. Every name and Club is invented.
 *
 *   1. "Draw teams", by order, all seven ticked: "7 ticked → 2 teams of 3. 1 stay out". Drawn: the
 *      outcome names Gil, left over. The snake: Team 1 holds Anna (1), Dan (2), Eve (3); Team 2
 *      holds Ben (1), Cleo (2), Fay (3).
 *   2. Team 1, three of Lyon AMHE, was made anyway (D15) and shows "Breaks a rule"; "Accept as it
 *      is" clears it.
 *   3. Pools generated, two more Persons: "Draw teams" is refused with the sentence, and no team
 *      is added.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

const DRAWN_REFUSED =
  'The Pools or the bracket of this tournament are drawn: teams can no longer be drawn.';

/** People of the Event, made in name order with the run's family name. */
async function people(api: Api, eventId: string, family: string, who: Array<[string, string]>) {
  const made: ClubPerson[] = [];
  for (const [givenName, club] of who)
    made.push(await aClubPerson(api, eventId, { givenName, familyName: family, club }));
  return made;
}

/** The team's Slot holders, by Slot number: "1 Anna …, 2 …". */
async function slotsOf(api: Api, tournamentId: string, name: string): Promise<string[]> {
  const teams = await api.json<Array<Team & { members: { name: string; position: number }[] }>>(
    await api.get(`tournaments/${tournamentId}/teams`),
  );
  const team = teams.find((t) => t.name === name);
  return (team?.members ?? [])
    .filter((m) => m.position !== null)
    .sort((a, b) => a.position - b.position)
    .map((m) => `${m.position} ${m.name}`);
}

async function openDraw(page: Page) {
  await page.getByRole('button', { name: 'Draw teams', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Draw teams' });
  await expect(dialog.getByTestId('draw-row').first()).toBeVisible({ timeout: 30_000 });
  return dialog;
}

test.describe('team draw', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to draw teams');

  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  test('seven people drawn in a snake, a faulty team marked and accepted, no draw once drawn', async ({
    page,
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-draw');
    const tournament = await aTeamTournament(api, event.id, []);
    await api.ok(
      await api.patch(`tournaments/${tournament.id}`, {
        data: { teamRules: [{ kind: 'club_mixed', max: 2 }] },
      }),
    );
    const family = `Dr${Date.now().toString(36)}`;
    const seven = await people(api, event.id, family, [
      ['Anna', CLUBS.lyon],
      ['Ben', CLUBS.paris],
      ['Cleo', CLUBS.nantes],
      ['Dan', CLUBS.lyon],
      ['Eve', CLUBS.lyon],
      ['Fay', CLUBS.lille],
      ['Gil', CLUBS.paris],
    ]);
    const name = (given: string) => seven.find((p) => p.name.startsWith(`${given} `))!.name;

    await test.step('step 1: by order, seven ticked: two teams in a snake, Gil left over', async () => {
      const { orgSlug } = runContext();
      await page.goto(`/org/${orgSlug}/events/${event.id}/teams`);
      const dialog = await openDraw(page);
      await expect(dialog.getByTestId('draw-row')).toHaveCount(7);
      await expect(dialog.getByTestId('draw-preview')).toHaveText(
        'Ticked: 7 → teams of 3: 2. Left out: 1, the last of the order.',
      );
      await dialog.getByRole('button', { name: 'Draw', exact: true }).click();
      await expect(dialog).toHaveCount(0, { timeout: 30_000 });
      await expect(page.getByText(`Teams drawn: 2. Left out: ${name('Gil')}.`)).toBeVisible();
      expect(await slotsOf(api, tournament.id, 'Team 1'), 'step 1: the snake, Team 1').toEqual([
        `1 ${name('Anna')}`,
        `2 ${name('Dan')}`,
        `3 ${name('Eve')}`,
      ]);
      expect(await slotsOf(api, tournament.id, 'Team 2'), 'step 1: the snake, Team 2').toEqual([
        `1 ${name('Ben')}`,
        `2 ${name('Cleo')}`,
        `3 ${name('Fay')}`,
      ]);
    });

    await test.step('step 2: Team 1 breaks the Club rule, is marked, and is accepted', async () => {
      await openTeams(page, event.id, 'Team 1');
      const cell = rulesCellOf(page, 'Team 1');
      await expect(cell).toContainText('Breaks a rule');
      await cell.getByRole('button', { name: 'Accept as it is', exact: true }).click();
      await expect(rulesCellOf(page, 'Team 1')).toContainText('Accepted by the organiser');
      await expect(rulesCellOf(page, 'Team 2')).toContainText('Meets the rules');
    });

    await test.step('step 3: once the Pools are drawn, "Draw teams" is refused', async () => {
      await api.ok(
        await api.post(`tournaments/${tournament.id}/generate-pools`, {
          data: { poolCount: 1, teamSpread: 'seed' },
        }),
      );
      await people(api, event.id, family, [
        ['Hal', CLUBS.lille],
        ['Ivy', CLUBS.nantes],
      ]);
      await page.reload();
      const dialog = await openDraw(page);
      await expect(dialog.getByTestId('draw-row')).toHaveCount(3);
      await dialog.getByRole('button', { name: 'Draw', exact: true }).click();
      await expect(dialog.getByRole('alert')).toHaveText(DRAWN_REFUSED);
      const teams = await api.json<Team[]>(await api.get(`tournaments/${tournament.id}/teams`));
      expect(teams.map((t) => t.name).sort(), 'step 3: no team added').toEqual([
        'Team 1',
        'Team 2',
      ]);
    });
  });
});
