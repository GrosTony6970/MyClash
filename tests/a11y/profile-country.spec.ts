import { expect, test } from '@playwright/test';
import { collectPageIssues, expectNoPageIssues } from './helpers';
import { openProfile } from './profile-stub';

/**
 * A Fighter's country is picked from the list, never typed. The box used to take any letter: `F`
 * saved, and every page that named the Fighter's country then threw (old-code review finding G2).
 * Emptying the box sent nothing, so a country could never be cleared.
 */

test('the country is picked from the list, and clearing it saves no country', async ({ page }) => {
  const issues = collectPageIssues(page);
  const { saves } = await openProfile(page);
  const country = page.getByRole('combobox', { name: 'Nationality' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(country).toHaveValue('France');

  await country.fill('Germ');
  await page.getByRole('option', { name: 'Germany' }).click();
  await expect(country).toHaveValue('Germany');
  await save.click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]).toHaveProperty('countryCode', 'DE');

  await page.getByRole('button', { name: 'Clear country' }).click();
  await expect(country).toHaveValue('');
  await save.click();
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1]).toHaveProperty('countryCode', null);
  await expectNoPageIssues(issues);
});
