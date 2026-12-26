import { test, expect, type Page } from '@playwright/test';
import { EVENT_ID, programmeFixture } from './schedule-grid.fixture';
import { SCHEDULE_URL, mockApi } from './schedule-grid.harness';

/**
 * "Generate schedule" replaces the whole programme and saves it at once. The organiser has tuned the
 * bars for an hour: the button asks first, and says how many bars go away (ruling 1854).
 */
test.describe('"Generate schedule" over a saved programme', () => {
  test.use({ viewport: { width: 1680, height: 1600 } });

  /** The board with the saved bars the planner reads `answer`ed. */
  async function openPlanner(page: Page, answer: { status?: number; json: unknown }) {
    const api = await mockApi(page);
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, (route) =>
      route.fulfill(answer),
    );
    await page.goto(SCHEDULE_URL);
    const button = page.getByTestId('schedule-suggest');
    await expect(button).toBeEnabled();
    return {
      button,
      writes: () =>
        api.writes.map((r) => `${r.method()} ${new URL(r.url()).pathname.split('/').pop()}`),
    };
  }

  test('asks, names the bars that go away, and does nothing on Cancel', async ({ page }) => {
    const { button, writes } = await openPlanner(page, { json: programmeFixture });
    await button.click();
    const question = page.getByRole('dialog');
    await expect(question).toContainText(`Bars that go away: ${programmeFixture.length}`);
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect(writes()).toEqual([]);

    await button.click();
    await question.getByRole('button', { name: 'Replace the programme' }).click();
    await expect.poll(writes).toEqual(['POST suggest', 'PUT programme']);
  });

  test('asks nothing when there is no programme yet', async ({ page }) => {
    const { button, writes } = await openPlanner(page, { json: [] });
    await button.click();
    await expect.poll(writes).toEqual(['POST suggest', 'PUT programme']);
  });

  test('replaces nothing when the saved programme cannot be read', async ({ page }) => {
    const { button, writes } = await openPlanner(page, { status: 500, json: {} });
    await button.click();
    await expect(button).toBeEnabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(writes()).toEqual([]);
  });
});
