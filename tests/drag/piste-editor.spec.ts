import { expect, test } from '@playwright/test';
import { mockApi, SCHEDULE_URL } from './schedule-grid.harness';

/** A click on the name of a piste opens its window, on both views of the board (ruling 1879). */
test.use({ viewport: { width: 1680, height: 1600 } });

for (const view of ['Blocks', 'Detailed grid']) {
  test(`the name of a piste opens its window: ${view}`, async ({ page }) => {
    const api = await mockApi(page);
    await page.goto(SCHEDULE_URL);
    await page.getByRole('button', { name: view, exact: true }).click();
    await page.getByRole('button', { name: 'Piste 1', exact: true }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Main piste');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.writes.map((write) => [write.method(), write.postDataJSON()])).toEqual([
      ['PATCH', { name: 'Main piste' }],
    ]);
  });
}
