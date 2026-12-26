import { test, expect } from '@playwright/test';
import { SCHEDULE_URL, mockApi } from './schedule-grid.harness';

/**
 * Lunch is 13:00 to 14:00. The organiser types a new start and forgets the end. The start went to the
 * server first, and moves every later bar and bout with it; the end was refused after that, so the
 * whole day had moved and the screen showed an error.
 */
test.use({ viewport: { width: 1680, height: 1600 } });

test('a break that would end before it starts sends nothing, and says why', async ({ page }) => {
  const api = await mockApi(page);
  await page.goto(SCHEDULE_URL);
  await page.getByRole('button', { name: 'Edit Lunch', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const start = dialog.getByLabel('Start', { exact: true });
  const end = dialog.getByLabel('End', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });

  await start.fill('15:00');
  await expect(dialog.getByRole('alert')).toHaveText('The end must be after the start.');
  await expect(save).toBeDisabled();
  await end.fill('15h30');
  await expect(dialog.getByRole('alert')).toHaveText(
    'Use HH:MM for the start and the end, for example 09:30.',
  );
  await expect(save).toBeDisabled();
  expect(api.writes).toEqual([]);

  await end.fill('15:30');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await save.click();
  await expect
    .poll(() => api.writes.map((r) => r.postDataJSON() as unknown))
    .toEqual([{ newStartTime: '15:00' }, { newEndTime: '15:30' }]);
});
