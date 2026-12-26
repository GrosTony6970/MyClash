import { test, expect } from '@playwright/test';
import { LICE_A, at, scheduleFixture } from './schedule-grid.fixture';
import { SCHEDULE_URL, mockApi, settledReadCount } from './schedule-grid.harness';
import { SCHEDULE_PATH } from './stateful-board';

/**
 * The first bout is at 07:30 and no bar starts that early. The board opened at 08:00: it drew that
 * bout at 08:00, and the "add a break" box of the 14:00 row said 15:00 on a board that opened at 07:00.
 */
test.describe('a day that starts before 08:00', () => {
  // A desktop workspace; see schedule-grid.spec.ts.
  test.use({ viewport: { width: 1680, height: 1600 } });

  test('opens at the hour of its first bout, and a break is added on the row clicked', async ({
    page,
  }) => {
    const early = { ...scheduleFixture[0]!, liceId: LICE_A, scheduledAt: at('07:30') };
    const api = await mockApi(page, { schedule: [early] });
    await page.goto(SCHEDULE_URL);
    const row = page.getByText('14:00', { exact: true });
    await expect(row).toBeVisible();
    await settledReadCount(api, SCHEDULE_PATH);
    await expect(page.getByText('07:00', { exact: true })).toBeVisible();

    // Lunch ends at 14:00, so the 14:00 row is free. Its label starts at the row's top edge.
    await row.scrollIntoViewIfNeeded();
    const box = (await row.boundingBox())!;
    await page.mouse.dblclick(box.x + 300, box.y + 3);

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Start')).toHaveValue('14:00');
    await expect(dialog.getByLabel('End')).toHaveValue('14:30');
  });
});
