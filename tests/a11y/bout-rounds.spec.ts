/**
 * The rounds of a finished bout on its public page (ruling 1967): a button for each round chooses the
 * line, and the hit that is lit on the line is the one that is lit in the list.
 *
 * The page is drawn on the SERVER: `scripts/e2e-server-api-stub-replay.mjs` holds the two bouts.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  collectPageIssues,
  expectNoCriticalAxeViolations,
  expectNoPageIssues,
  stubPublicApi,
  waitForPageMain,
} from './helpers';
import { PUBLIC } from './public-pages-stub';

async function openBout(page: Page, id: string) {
  await stubPublicApi(page);
  await page.goto(`${PUBLIC}/e/test-event/match/${id}`);
  await waitForPageMain(page);
}

const round = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const line = (page: Page) => page.getByRole('img', { name: /^Running score of/u });
const sentence = (page: Page) => page.locator('[aria-live="polite"]').filter({ hasText: /\S/u });
/** The numbers of the rows of the list that are lit. */
const lit = (page: Page) =>
  page
    .locator('li[data-event-number].bg-background')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-event-number')));

test('a best of 3: round 1 is chosen, a hit of its line is touched, and the same hit is lit in the list', async ({
  page,
}) => {
  const issues = collectPageIssues(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openBout(page, 'bout-best-of-3');

  const rounds = page.getByRole('tablist', { name: 'Rounds' });
  await expect(rounds.getByRole('tab')).toHaveText(['1', '2', '3']);
  await expect(round(page, '3')).toHaveAttribute('aria-selected', 'true');
  await round(page, '1').click();
  await expect(round(page, '1')).toHaveAttribute('aria-selected', 'true');

  // The end of the line of round 1 is hit 3 of the bout, Léa's: 2–1.
  const box = (await line(page).boundingBox())!;
  await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2);
  await expect(sentence(page)).toHaveText('#3 · Léa Fontaine 2 – Marc Petit 1');
  expect(await lit(page)).toEqual(['3']);

  // Nothing is wider than the phone, and each button is a finger wide.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const tab of await rounds.getByRole('tab').all())
    expect((await tab.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await expectNoCriticalAxeViolations(page);
  await expectNoPageIssues(issues);
});

test('with the keyboard alone: the round, then the line, hit after hit', async ({ page }) => {
  await openBout(page, 'bout-best-of-3');
  await round(page, '1').focus();
  await page.keyboard.press('Tab');
  await expect(round(page, '2')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(round(page, '2')).toHaveAttribute('aria-selected', 'true');

  await line(page).focus();
  await page.keyboard.press('End');
  await expect(sentence(page)).toHaveText('#5 · Léa Fontaine 0 – Marc Petit 2');
  expect(await lit(page)).toEqual(['5']);
  await page.keyboard.press('ArrowLeft');
  await expect(sentence(page)).toHaveText('#4 · Léa Fontaine 0 – Marc Petit 1');
  expect(await lit(page)).toEqual(['4']);
});

test('a mouse that passes over the list leaves the round; a click on a hit chooses its round', async ({
  page,
}) => {
  await openBout(page, 'bout-best-of-3');
  const hit = page.locator('li[data-event-number="4"]');
  await hit.hover();
  expect(await lit(page)).toEqual(['4']);
  await expect(round(page, '3')).toHaveAttribute('aria-selected', 'true');

  await hit.click();
  await expect(round(page, '2')).toHaveAttribute('aria-selected', 'true');
  await expect(sentence(page)).toHaveText('#4 · Léa Fontaine 0 – Marc Petit 1');
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('a tap on a hit of the list chooses its round, and the hit stays lit', async ({ page }) => {
    await openBout(page, 'bout-best-of-3');
    await page.locator('li[data-event-number="1"]').tap();
    await expect(round(page, '1')).toHaveAttribute('aria-selected', 'true');
    await expect(sentence(page)).toHaveText('#1 · Léa Fontaine 1 – Marc Petit 0');
    expect(await lit(page)).toEqual(['1']);
  });
});

test('a series of duels: the extra duel is named, and a duel nobody fought says so', async ({
  page,
}) => {
  await openBout(page, 'bout-of-duels');
  const duels = page.getByRole('tablist', { name: 'Duels' });
  await expect(duels.getByRole('tab')).toHaveText(['1', '2', 'Extra duel']);
  await expect(round(page, 'Extra duel')).toHaveAttribute('aria-selected', 'true');
  await line(page).focus();
  await page.keyboard.press('End');
  expect(await lit(page)).toEqual(['7']);

  await round(page, '2').click();
  await expect(line(page)).toHaveCount(0);
  await expect(page.getByText('This duel has no exchanges.')).toBeVisible();
  await expectNoCriticalAxeViolations(page);
});
