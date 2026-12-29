import { expect, test, type Page } from '@playwright/test';
import {
  EVENT_ID,
  LICE_B,
  MATCH_1,
  programmeFixture,
  runScheduleFixture,
} from './schedule-grid.fixture';
import {
  SCHEDULE_URL,
  dragCardToCell,
  mockApi,
  openDetailedGrid,
  slotOfCard,
} from './schedule-grid.harness';

/**
 * Undo knows every write of the plan (rulings 1860 to 1863), also the ones that do not go through the
 * board's own save. A write it does not hear of leaves the button on the change BEFORE it.
 */
test.describe('the Undo button names the last change', () => {
  test.use({ viewport: { width: 1680, height: 1600 } });

  const undoButton = (page: Page, what: string) =>
    page.getByRole('button', { name: `↶ Undo: ${what}`, exact: true });

  test('after "Schedule selected", whose requests are one gesture', async ({ page }) => {
    const waiting = runScheduleFixture().map((bout) => ({
      ...bout,
      liceId: null,
      scheduledAt: null,
    }));
    const api = await mockApi(page, { schedule: waiting, occupancy: true });
    await page.goto(SCHEDULE_URL);
    await page.getByRole('checkbox', { name: /Pool A/ }).check();
    await page.getByRole('button', { name: 'Schedule selected (1)', exact: true }).click();

    await expect(page.getByRole('button', { name: /^↶ Undo: 6 bouts of Pool A/ })).toBeEnabled();
    const sent = api.writes.map((r) => new URL(r.url())).find((u) => u.pathname.endsWith('-group'));
    expect(sent!.searchParams.get('gesture')).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('after the planner made a new programme', async ({ page }) => {
    await mockApi(page, { occupancy: true });
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, (route) =>
      route.fulfill({ json: programmeFixture }),
    );
    await page.goto(SCHEDULE_URL);
    await page.getByTestId('schedule-suggest').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Replace the programme' }).click();
    await expect(undoButton(page, 'programme saved')).toBeEnabled();
  });

  // The board is drawn again after a Generate, once the planner has read its bars. A press sent by the
  // board that goes away would leave the new one on the plan before the Undo.
  test('Ctrl+Z during a Generate undoes nothing, and the button names it after', async ({
    page,
  }) => {
    const api = await mockApi(page, {
      occupancy: true,
      writeAnswers: {
        '/programme/generate': {
          status: 200,
          json: { matchesScheduled: 2, warnings: [], blockDiagnostics: [] },
        },
      },
    });
    let started = false;
    let rereading = false;
    let answer = () => {};
    const slow = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/programme/generate*', async (route) => {
      started = true;
      await slow;
      await route.fallback();
    });
    // The planner's read of its bars is the slow one of the two that follow.
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, async (route) => {
      rereading = started;
      if (started) await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.fulfill({ json: programmeFixture });
    });
    await page.goto(SCHEDULE_URL);
    await page.getByTestId('schedule-generate').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Place the bouts' }).click();
    await expect.poll(() => started).toBe(true);
    await page.locator('body').press('Control+z');
    answer();
    // And once more after the answer, before the board is drawn again.
    await expect.poll(() => rereading).toBe(true);
    await page.locator('body').press('Control+z');

    await expect(page.getByRole('status').filter({ hasText: 'Generated 2 matches' })).toBeVisible();
    // This server records the save that "Place the bouts" sends first.
    await expect(undoButton(page, 'programme saved')).toBeEnabled();
    expect(api.presses()).toEqual([]);
  });

  test('Ctrl+Z held down is one press', async ({ page }) => {
    const api = await openDetailedGrid(page, { occupancy: true });
    const first = await slotOfCard(page, 'LSW-P1-M2', LICE_B);
    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, first + 24);
    await expect(undoButton(page, 'LSW-P1-M1 moved')).toBeEnabled();
    const placed = api.held(MATCH_1)!.scheduledAt;
    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, first + 36);
    await expect.poll(() => api.held(MATCH_1)!.scheduledAt).not.toBe(placed);
    await expect.poll(() => api.readCount('/schedule/changes')).toBeGreaterThanOrEqual(3);

    await page.keyboard.down('Control');
    for (let i = 0; i < 5; i++) await page.keyboard.down('z');
    await page.keyboard.up('z');
    await page.keyboard.up('Control');

    await expect(page.getByRole('button', { name: '↷ Redo: LSW-P1-M1 moved' })).toBeEnabled();
    expect(api.presses()).toEqual(['undo']);
    expect(api.held(MATCH_1)!.scheduledAt).toBe(placed);
  });
});
