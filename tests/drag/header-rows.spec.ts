import { test, expect, type Page } from '@playwright/test';
import { SCHEDULE_URL, mockApi, openDetailedGrid } from './schedule-grid.harness';

/**
 * The two header rows of the board (venues, pistes) are taller than its time rows. Both views gave them
 * the height of a time row: the header covered the start of the day, and in the Blocks view the row
 * worked out from the pointer was above the row under it, by a quarter of an hour or more.
 */
test.use({ viewport: { width: 1680, height: 1600 } });

/** The box of an hour on the ruler. */
const hour = async (page: Page, label: string) => {
  const line = page.getByText(label, { exact: true });
  await line.scrollIntoViewIfNeeded();
  return (await line.boundingBox())!;
};

test('a break is added on the row that is double-clicked, at every zoom', async ({ page }) => {
  await mockApi(page);
  await page.goto(SCHEDULE_URL);
  await expect(page.getByText('15:00', { exact: true })).toBeVisible();

  for (const zoomOut of [0, 6]) {
    for (let i = 0; i < zoomOut; i++) await page.getByRole('button', { name: 'Zoom out' }).click();
    const box = await hour(page, '15:00');
    await page.mouse.dblclick(box.x + 300, box.y + 3);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Start')).toHaveValue('15:00');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('the first row of the Detailed grid starts under the header', async ({ page }) => {
  await openDetailedGrid(page);
  const header = (await page.getByText('Piste 1', { exact: true }).last().boundingBox())!;
  const first = (await page.locator('[data-lice-id][data-slot="0"]').first().boundingBox())!;
  expect(first.y).toBeGreaterThanOrEqual(header.y + header.height);
});
