/**
 * A team's public page (team Tournaments, slice 4 plan A6): its members, its bouts and who scored,
 * kept out of search engines (ruling 1248).
 *
 * The page is read on the SERVER: `scripts/e2e-server-api-stub-team.mjs` answers it (Lyon, in the
 * Team Open of `test-event`).
 */
import { test, expect } from '@playwright/test';
import { expectNoCriticalAxeViolations, stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

const LYON = `${PUBLIC}/e/test-event/t/team-open/team/lyon`;

test('a team page shows its members, its bouts and who scored, and passes axe', async ({
  page,
}) => {
  await stubPublicApi(page);
  await page.goto(LYON);
  await waitForPageMain(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Lyon' })).toBeVisible();
  // Search engines are told not to list it.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: 'Back to Team Open' })).toHaveAttribute(
    'href',
    '/e/test-event/t/team-open',
  );
  // A link only where the fighter page answers: Léa has one, Ben none.
  await expect(main.getByRole('link', { name: 'Léa Martin' }).first()).toHaveAttribute(
    'href',
    '/fighters/lea-martin',
  );
  await expect(main.getByRole('link', { name: 'Ben Martin' })).toHaveCount(0);
  await expect(main.getByText('Fighter 3')).toBeVisible();
  // The bout page, with this page as its way back.
  await expect(main.getByRole('link', { name: /Won 5–3/ })).toHaveAttribute(
    'href',
    `/e/test-event/match/team-bout-1?return=${encodeURIComponent('/e/test-event/t/team-open/team/lyon')}`,
  );
  // The heading of the who-scored section; its table keeps the same words as its name.
  await expect(main.getByRole('heading', { level: 2, name: 'Who scored' })).toBeVisible();
  await expect(main.getByRole('table', { name: 'Who scored' })).toContainText(
    'No Fighter recorded',
  );
  await expect(main.getByText('From cards: 1')).toBeVisible();

  await expectNoCriticalAxeViolations(page);
});
