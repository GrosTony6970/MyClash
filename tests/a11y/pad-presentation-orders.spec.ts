/**
 * Lyon Blades meet Paris Rapiers in a final with a blind line-up, and the table referee presents them.
 * The scoreboard shows the two declared orders until the Start, and the presentation covers it: once the
 * orders are revealed, the way on from the comparison is the scoreboard (ruling 1846).
 *
 * The API is stubbed (`pad-clock-stub.ts`). Which bouts have the button is in
 * `presentation-control.orders.screens.test.ts`, the two orders on the TV in `tv-declared-orders.spec.ts`.
 */
import { expect, test, type Page } from '@playwright/test';
import { openBout, primary, TEAM_BOUT } from './pad-clock-stub';

test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

const team = (...names: string[]) => ({
  size: names.length,
  members: names.map((name, at) => ({ teamSlotId: `slot-${name}`, position: at + 1, name })),
});
const LYON = team('Anna', 'Ben', 'Chloé');
const PARIS = team('Xavier', 'Yann', 'Zoé');
const declared = (teamId: string, { members }: ReturnType<typeof team>) => ({
  teamId,
  places: [...members]
    .reverse()
    .map(({ teamSlotId, name }, at) => ({ position: at + 1, teamSlotId, name, removed: false })),
});
const ORDERS = {
  clientUuid: '8c1f3a52-0000-4000-8000-000000000001',
  recordedAt: '2027-03-13T08:55:00.000Z',
  teams: [declared('team-lyon', LYON), declared('team-paris', PARIS)],
};

const control = (page: Page) => page.getByTestId('presentation-control');
const button = (page: Page, name: string) => control(page).getByRole('button', { name });

/** The final at `step`; `presses`: the step that each press asked the server for. */
async function openFinal(page: Page, step: number, orders: unknown) {
  const presses: (number | null)[] = [];
  await page.route('**/matches/match-1/lineups', (route) => route.fulfill({ json: [] }));
  await openBout(page, {
    row: { presentation_step: step, ...TEAM_BOUT.row },
    summary: {
      ...TEAM_BOUT.summary,
      presentable: true,
      blindLineUp: true,
      redTeam: LYON,
      blueTeam: PARIS,
      orders,
    },
    phaseType: 'single_elim',
  });
  await page.route('**/matches/match-1/presentation-step', (route) => {
    const { step: to } = route.request().postDataJSON() as { step: number | null };
    presses.push(to);
    return route.fulfill({ json: { presentationStep: to } });
  });
  await expect(control(page)).toBeVisible();
  // The buttons of a step listen after half a second (`useStepGuard`).
  await page.waitForTimeout(550);
  return presses;
}

test('from the comparison to the two declared orders, then the Start is where it was', async ({
  page,
}) => {
  const presses = await openFinal(page, 3, ORDERS);
  await button(page, 'Next: comparison').tap();
  const next = button(page, 'Next: declared orders');
  await expect(next).toBeVisible();
  const start = await primary(page).boundingBox();
  await page.waitForTimeout(550);
  await next.tap();
  await expect(button(page, 'Present the teams')).toBeFocused();
  expect(presses).toEqual([4, null]);
  expect(await primary(page).boundingBox()).toEqual(start);
});

test('orders that are not revealed: no such button, and no word of them', async ({ page }) => {
  await openFinal(page, 4, null);
  await expect(control(page).getByRole('button')).toHaveText(['Back', 'Stop']);
  await expect(control(page)).not.toContainText(/order|declared/i);
});
