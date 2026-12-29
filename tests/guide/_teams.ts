import { expect, type Page } from '@playwright/test';
import { runContext } from '../e2e/_context';
import type { Api } from '../e2e/_api';
import type { Person } from '../e2e/_bracket';
import { pickerSides } from '../e2e/_line-up';
import { putTeamMembers, readTeamPoolBouts, TEAM_SIZE } from '../e2e/_team';
import { aTeamTournament } from '../e2e/_team-rules';
import { settleAnimations, shootClean } from './_beyond';

/**
 * The guide's team Tournament pictures: the Teams page (`31-teams.png`), the "Draw teams" window
 * (`31-draw-teams.png`), the three ways a team bout runs (`31-team-bout-kinds.png`) and the pad that
 * asks who starts (`13-pad-who-starts.png`).
 *
 * The teams are made of the Event's own fighters, so the run makes no new profile. The draw is shown
 * and closed, never pressed. The bout is opened at its Start and left there.
 */
export async function shootTeams(
  page: Page,
  api: Api,
  o: { eventId: string; fighters: Person[]; staffBase: string; out: string },
): Promise<void> {
  const at = `/org/${runContext().orgSlug}/events/${o.eventId}`;
  const cup = await aTeamTournament(api, o.eventId, ['Alder Blades', 'Birch Guard', 'Cedar Hall']);
  for (const [index, team] of cup.teams.entries()) {
    const members = o.fighters.slice(index * TEAM_SIZE, (index + 1) * TEAM_SIZE);
    expect(members, 'the roster has too few fighters for three teams').toHaveLength(TEAM_SIZE);
    await api.ok(
      await putTeamMembers(api, cup.id, team.id, {
        size: TEAM_SIZE,
        seats: members.map((person, seat) => ({ position: seat + 1, personId: person.id })),
        reserves: [],
        captainPersonId: members[0]!.id,
      }),
    );
  }

  await page.goto(`${at}/teams`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Alder Blades').first()).toBeVisible();
  await shootClean(page, `${o.out}/31-teams.png`);

  await page.getByRole('button', { name: 'Draw teams', exact: true }).click();
  const draw = page.getByRole('dialog', { name: 'Draw teams' });
  await expect(draw.getByTestId('draw-row').first()).toBeVisible();
  await settleAnimations(page);
  await shootClean(page, `${o.out}/31-draw-teams.png`, draw);
  await page.keyboard.press('Escape');
  await expect(draw).toHaveCount(0);

  await page.goto(`${at}/tournaments/${cup.id}/settings#match-rules`, {
    waitUntil: 'domcontentloaded',
  });
  const kinds = page.getByRole('group', { name: 'How a team bout runs' });
  await expect(kinds).toBeVisible();
  await shootClean(page, `${o.out}/31-team-bout-kinds.png`, kinds);

  await shootWhoStarts(page, api, cup.id, o);
}

/** The pad of a team bout nobody started, once Start is pressed. */
async function shootWhoStarts(
  page: Page,
  api: Api,
  tournamentId: string,
  o: { staffBase: string; out: string },
): Promise<void> {
  await api.ok(
    await api.post(`tournaments/${tournamentId}/generate-pools`, {
      data: { poolCount: 1, teamSpread: 'seed' },
    }),
  );
  const bout = (await readTeamPoolBouts(api, tournamentId)).find(
    (one) => one.red_team_id && one.blue_team_id,
  );
  expect(bout, 'the teams have no bout').toBeTruthy();
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`${o.staffBase}/matches/${bout!.id}`);
  await expect(page.getByTestId('network-bar')).toHaveAttribute('data-network', 'online');
  const start = page.getByTestId('clock-primary-button');
  await expect(start).toBeEnabled();
  await start.click();
  await expect(pickerSides(page)).toHaveCount(2);
  await settleAnimations(page);
  await shootClean(page, `${o.out}/13-pad-who-starts.png`);
  await page.setViewportSize({ width: 1280, height: 800 });
}
