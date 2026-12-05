/**
 * The organiser's TV popup on a team bout that waits for its Start, its pair declared (slice 5;
 * Call 18, ruling 1252): under the clock, "Declared orders", then one line per team in the
 * columns' order, each team in its side's small tint. Axe reads it at 1280×720, where the side's
 * small lines are small text (they need the 4.5:1 tint, 4b's lesson), and at 1920×1080.
 *
 * Axe reads the pair's lines only: the idle board around them fails contrast today (the "Not
 * started" chip, the idle clock, the history's heading at 720p), a fault of its own, older than
 * slice 5. The scan must have checked each line's contrast, or it proves nothing.
 *
 * The pair lists Paris (blue, `team-1`) before Lyon (red, `team-2`), as the server sorts it by
 * team id: each line must find its team by id and stand in its colour's column.
 *
 * The API is stubbed (`tv-stub.ts`).
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import { stubPublicApi } from './helpers';
import { IDLE, NEXT_BOUT, stubBout } from './tv-stub';

const ADMIN = 'http://localhost:3003';

const member = (id: string, name: string, position: number) => ({
  teamSlotId: id,
  position,
  name,
});
const LYON = [
  member('lyon-1', 'Marie-Charlotte de Montmorency-Laval', 1),
  member('lyon-2', 'Bartholomew Fitzgerald', 2),
  member('lyon-3', 'Anna', 3),
];
const PARIS = [
  member('paris-1', 'Xavier', 1),
  member('paris-2', 'Yann', 2),
  member('paris-3', 'Zoé', 3),
];
const placesOf = (members: typeof LYON, positions: number[]) =>
  positions.map((position) => ({ ...members[position - 1]!, removed: false }));

/** Lyon comes on 2, 3, 1; Paris 3, 1, 2. Paris is listed first: its id sorts first. */
const TEAM_BOUT = {
  ...NEXT_BOUT,
  id: 'm-1',
  phaseType: 'pool',
  redSideId: 'team-2',
  blueSideId: 'team-1',
  redFighterName: 'Lyon',
  blueFighterName: 'Paris',
  redColour: 'green',
  blueColour: 'violet',
  redTeam: { size: 3, members: LYON },
  blueTeam: { size: 3, members: PARIS },
  lineups: [],
  redOnPiste: null,
  blueOnPiste: null,
  orders: {
    clientUuid: 'pair-1',
    recordedAt: '2027-03-13T09:00:00.000Z',
    teams: [
      { teamId: 'team-1', places: placesOf(PARIS, [3, 1, 2]) },
      { teamId: 'team-2', places: placesOf(LYON, [2, 3, 1]) },
    ],
  },
};

const LYON_LINE = 'Lyon:Bartholomew Fitzgerald · Anna · Marie-Charlotte de Montmorency-Laval';
const PARIS_LINE = 'Paris:Zoé · Xavier · Yann';

const orderLines = (page: Page) => page.getByTestId('tv-order').allTextContents();

/** No critical finding and no contrast finding on the pair; and axe did read its contrast. */
async function expectPairReadable(page: Page) {
  const results = await new AxeBuilder({ page })
    .include('[data-testid="tv-orders-heading"]')
    .include('[data-testid="tv-order"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const failing = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.id === 'color-contrast',
  );
  expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
  // The heading, each line's team, and each of its three names (axe skips a lone colon).
  const checked = results.passes.find((pass) => pass.id === 'color-contrast')?.nodes.length ?? 0;
  expect(checked).toBe(9);
}

test('the declared pair under the clock: each team in its column, and axe at 720p and 1080p', async ({
  page,
}) => {
  await stubPublicApi(page);
  await stubBout(page, 'm-1', TEAM_BOUT, IDLE);
  await page.goto(`${ADMIN}/display/m-1`);

  await expect(page.getByText('Declared orders', { exact: true })).toBeVisible();
  // The popup opens swapped (blue on the left), so Paris's line comes first.
  await expect.poll(() => orderLines(page)).toEqual([PARIS_LINE, LYON_LINE]);
  await expectPairReadable(page);

  await page.getByRole('button', { name: /swap sides/i }).click();
  await expect.poll(() => orderLines(page)).toEqual([LYON_LINE, PARIS_LINE]);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await expectPairReadable(page);
  // On the screen, under the clock.
  const lastLine = await page.getByTestId('tv-order').last().boundingBox();
  expect(lastLine!.y + lastLine!.height).toBeLessThanOrEqual(1080);
});

/** Five of the longest names a team: the shots of the fixups of T11 (`t12-shots/wrap-*`). */
const LONG = {
  red: [
    'Marie-Charlotte de Montmorency-Laval',
    'Bartholomew Fitzgerald-Whitmore',
    'Jean-Baptiste Delacroix-Beaumont',
    'Maximilian von Hohenzollern-Berg',
    'Anne-Sophie Vandenberghe-Lefebvre',
  ],
  blue: [
    'Guillaume de La Rochefoucauld',
    'Constance Beauharnais-Villeneuve',
    'Alexandre Kowalczyk-Brzezinski',
    'Éléonore de Saint-Exupéry',
    'Christophe Vanderhoeven-Dupont',
  ],
};
const longTeam = (prefix: string, names: string[]) =>
  names.map((name, at) => member(`${prefix}-${at + 1}`, name, at + 1));
const LONG_LYON = longTeam('lyon', LONG.red);
const LONG_PARIS = longTeam('paris', LONG.blue);
const LONG_BOUT = {
  ...TEAM_BOUT,
  redTeam: { size: 5, members: LONG_LYON },
  blueTeam: { size: 5, members: LONG_PARIS },
  orders: {
    ...TEAM_BOUT.orders,
    teams: [
      { teamId: 'team-1', places: placesOf(LONG_PARIS, [3, 1, 5, 2, 4]) },
      { teamId: 'team-2', places: placesOf(LONG_LYON, [2, 4, 1, 5, 3]) },
    ],
  },
};

/** Each name of the pair: whole or cut, shown or hidden, and where the history box starts and ends. */
const layout = (page: Page) =>
  page.evaluate(() => {
    const names = [...document.querySelectorAll<HTMLElement>('[data-testid="tv-order-name"]')];
    const history = [...document.querySelectorAll('p')].find(
      (p) => p.textContent === 'Exchange history',
    )!.parentElement!;
    const lines = [...document.querySelectorAll('[data-testid="tv-order"]')];
    return {
      shown: names.filter((name) => {
        const box = name.getBoundingClientRect();
        const line = name.closest('[data-testid="tv-order"]')!.getBoundingClientRect();
        return box.bottom <= line.bottom + 1 && box.bottom <= innerHeight;
      }).length,
      cut: names.filter((name) => name.scrollWidth > name.clientWidth).length,
      pairBottom: lines.at(-1)!.getBoundingClientRect().bottom,
      history: history.getBoundingClientRect(),
    };
  });

test('the pair wraps, every name whole: all five a team at 1080p; four lines a team at 720p', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await stubPublicApi(page);
  await stubBout(page, 'm-1', LONG_BOUT, IDLE);
  await page.goto(`${ADMIN}/display/m-1`);
  await expect(page.getByTestId('tv-order-name')).toHaveCount(10);
  // The fonts swap in (`font-display: swap`): measured in the fallback font, the names wrap
  // otherwise. The 720p measure below polls.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));

  const full = await layout(page);
  expect(full.shown, 'all ten names on the screen').toBe(10);
  expect(full.cut, 'no name cut').toBe(0);
  expect(full.pairBottom).toBeLessThanOrEqual(full.history.top);
  expect(full.history.bottom).toBeLessThanOrEqual(1080);

  // At 720p the history box stays on the screen: each team keeps four lines ("Lyon:" and its
  // first name, then three names, the last cut with "…"), so four names a team.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(async () => (await layout(page)).shown).toBe(8);
  const small = await layout(page);
  expect(small.pairBottom).toBeLessThanOrEqual(small.history.top);
  expect(small.history.bottom).toBeLessThanOrEqual(720);
});
