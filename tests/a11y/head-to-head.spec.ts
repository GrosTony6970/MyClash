/**
 * "Have these two met before, and who won?", on a bout's public page (rulings 1740, 1741).
 *
 * The page is drawn on the SERVER: `scripts/e2e-server-api-stub-head-to-head.mjs` answers its read.
 */
import { test, expect } from '@playwright/test';
import { expectNoCriticalAxeViolations, stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

const BOUT = '/e/test-event/match/bout-1';
/** The older bout, with this bout's page as its way back. */
const OLDER = `/e/test-event/match/bout-nameless?return=${encodeURIComponent(BOUT)}`;

test('a bout says how many times its two fighters met, and opens the bout before', async ({
  page,
}) => {
  await stubPublicApi(page);
  // Compiled before the click: a compile that a navigation sets off drops it (`league-links.spec.ts`).
  await page.request.get(`${PUBLIC}${OLDER}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${PUBLIC}${BOUT}`);

  const block = page.getByTestId('head-to-head');
  await expect(block.getByRole('heading', { name: 'They have met once' })).toBeVisible();
  await expect(block).toContainText('Jean Dupont 1 · Paul Martin 0');
  const lines = block.getByTestId('head-to-head-line');
  await expect(lines).toHaveCount(2);

  // The bout of this page is marked, and leads nowhere.
  await expect(lines.first()).toContainText('this bout');
  await expect(lines.first().getByRole('link')).toHaveCount(0);
  // A club bout is listed with its score, and the count above leaves it out.
  await expect(lines.nth(1)).toContainText('Club event');
  await expect(lines.nth(1)).toContainText('4–6');
  await expectNoCriticalAxeViolations(page);

  const older = lines.nth(1).getByRole('link');
  await expect(older).toHaveAttribute('href', OLDER);
  expect((await older.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await older.click();
  await expect(page).toHaveURL(`${PUBLIC}${OLDER}`);
  await expect(page.getByRole('link', { name: 'Back', exact: true })).toHaveAttribute('href', BOUT);
  // Nothing to show for that one: no block.
  await expect(page.getByTestId('head-to-head')).toHaveCount(0);
});

test('a bout has a main landmark, and "Skip to main content" lands on it', async ({ page }) => {
  await stubPublicApi(page);
  await page.goto(`${PUBLIC}${BOUT}`);
  await waitForPageMain(page);
  const main = page.getByRole('main');
  await expect(main).toHaveCount(1);
  // The whole bout is in it: the board and the bouts of its two fighters.
  await expect(main).toContainText('Jean Dupont');
  await expect(main.getByTestId('head-to-head')).toBeVisible();

  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: /skip to main content/i })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(main).toBeFocused();
});
