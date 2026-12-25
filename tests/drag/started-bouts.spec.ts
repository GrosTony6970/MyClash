import { test, expect, type Page } from '@playwright/test';
import { LICE_A, LICE_B, RUN_MATCH_IDS, runScheduleFixture } from './schedule-grid.fixture';
import { dragCardToCell, dropCardOnPanel, slotOfCard } from './schedule-grid.harness';
import { STRIP, openRunBlocks, openRunGrid } from './stateful-board';

/**
 * A bout that has started keeps its piste and its time, on every gesture (ruling 1851).
 *
 * Pool A has six bouts on Piste 1: M1 is over, M2 is being fought, M3 to M6 wait. Each gesture on the
 * Pool sends the four that wait and leaves the two others, and a gesture on a started bout alone sends
 * nothing and says why. The server refuses a batch that moves a started one.
 */
const WAITING = RUN_MATCH_IDS.slice(2);
const begun = () =>
  runScheduleFixture().map((bout, i) =>
    i < 2 ? { ...bout, status: ['completed', 'running'][i], startedAt: bout.scheduledAt } : bout,
  );
const stays = (page: Page) =>
  page.getByRole('alert').filter({ hasText: 'A fight that has started keeps its piste' });
const ids = (rows: Array<Record<string, unknown>>) => rows.map((r) => r['matchId']).sort();

test.describe('a bout that has started keeps its place', () => {
  // A desktop workspace; see schedule-grid.spec.ts.
  test.use({ viewport: { width: 1680, height: 1600 } });

  test('dragging its Pool moves the bouts that wait', async ({ page }) => {
    const { api, startSlot } = await openRunGrid(page, begun());
    const target = Math.ceil((startSlot + 6) / 3) * 3;

    await dragCardToCell(page, STRIP, LICE_B, target);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    expect(ids(api.placementRows(0))).toEqual([...WAITING].sort());
    expect(await slotOfCard(page, 'LSW-PA-M1', LICE_A)).toBe(startSlot);
    expect(await slotOfCard(page, 'LSW-PA-M3', LICE_B)).toBe(target);
  });

  test('dragging its Pool later on its own piste moves them by as much', async ({ page }) => {
    const { api, startSlot } = await openRunGrid(page, begun());
    const target = Math.ceil((startSlot + 6) / 3) * 3;
    const third = await slotOfCard(page, 'LSW-PA-M3', LICE_A);

    await dragCardToCell(page, STRIP, LICE_A, target);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    expect(ids(api.placementRows(0))).toEqual([...WAITING].sort());
    // To the minute the run starts at 10:43, on the row of 10:40.
    const moved = await slotOfCard(page, 'LSW-PA-M3', LICE_A);
    expect(Math.abs(moved - third - (target - startSlot))).toBeLessThanOrEqual(1);
  });

  test('dragging its Pool earlier, where it cannot go, says why', async ({ page }) => {
    const { api, startSlot } = await openRunGrid(page, begun());

    await dragCardToCell(page, STRIP, LICE_A, Math.floor(startSlot / 3) * 3 - 3);

    await expect(stays(page)).toBeVisible();
    expect(api.placementWrites()).toEqual([]);
  });

  test('dragging it, or dropping it on the panel, sends nothing and says why', async ({ page }) => {
    const { api, startSlot } = await openRunGrid(page, begun());

    await dragCardToCell(page, 'LSW-PA-M2', LICE_B, startSlot + 12);
    await expect(stays(page)).toBeVisible();
    await dropCardOnPanel(page, 'LSW-PA-M2');

    expect(api.placementWrites()).toEqual([]);
    expect(await slotOfCard(page, 'LSW-PA-M1', LICE_A)).toBe(startSlot);
  });

  test('"Clear day" counts and clears the bouts that wait', async ({ page }) => {
    const { api } = await openRunGrid(page, begun());

    await page.getByRole('button', { name: 'Clear day (4)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear day?' });
    await expect(dialog).toContainText('unschedule 4 matches');
    await dialog.getByRole('button', { name: 'Clear day', exact: true }).click();

    await expect.poll(() => api.placementWrites().length).toBe(1);
    expect(ids(api.placementRows(0))).toEqual([...WAITING].sort());
  });

  test('the × on its Pool takes off the bouts that wait', async ({ page }) => {
    const api = await openRunBlocks(page, begun());

    await page.getByRole('button', { name: 'Unschedule Pool A', exact: true }).click();

    await expect.poll(() => api.placementWrites().length).toBe(1);
    expect(ids(api.placementRows(0))).toEqual([...WAITING].sort());
  });

  test('clearing its Pool from the header asks about four bouts, and clears those', async ({
    page,
  }) => {
    const { api } = await openRunGrid(page, begun());

    await page.getByRole('button', { name: new RegExp(`^${STRIP}`) }).click();
    const dialog = page.getByRole('dialog', { name: 'Clear Pool A?' });
    await expect(dialog).toContainText('unschedule 4 matches');
    await dialog.getByRole('button', { name: 'Clear', exact: true }).click();

    await expect.poll(() => api.placementWrites().length).toBe(1);
    expect(ids(api.placementRows(0))).toEqual([...WAITING].sort());
  });

  test('a Pool that is all fought: the × sends nothing and says why', async ({ page }) => {
    const over = runScheduleFixture().map((bout) => ({ ...bout, status: 'completed' }));
    const api = await openRunBlocks(page, over);

    await page.getByRole('button', { name: 'Unschedule Pool A', exact: true }).click();

    await expect(stays(page)).toBeVisible();
    expect(api.placementWrites()).toEqual([]);
  });
});
