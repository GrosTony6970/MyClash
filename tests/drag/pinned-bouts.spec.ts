import { test, expect } from '@playwright/test';
import { LICE_A, LICE_B, MATCH_1, MATCH_2, runScheduleFixture } from './schedule-grid.fixture';
import {
  dragCardToCell,
  gridCard,
  openDetailedGrid,
  settledReadCount,
  slotOfCard,
  type Harness,
} from './schedule-grid.harness';
import { SCHEDULE_PATH, openRunBlocks, openRunGrid } from './stateful-board';

/**
 * A bout placed by hand is pinned, and Generate leaves it there (ruling 1852). The board says so with
 * a pin on its card, and one click on the pin frees it where it is.
 */
test.describe('the pin of a bout placed by hand', () => {
  // A desktop workspace; see schedule-grid.spec.ts.
  test.use({ viewport: { width: 1680, height: 1600 } });

  test('a card dropped by hand takes a pin; the bout it pushes does not', async ({ page }) => {
    const api = await openDetailedGrid(page, { occupancy: true });
    await settledReadCount(api, SCHEDULE_PATH);
    const occupied = await slotOfCard(page, 'LSW-P1-M2', LICE_B);

    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, occupied);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    const rows = Object.fromEntries(api.placementRows(0).map((r) => [r['matchId'], r]));
    expect(rows[MATCH_1]).toMatchObject({ liceId: LICE_B, pinned: true });
    expect(rows[MATCH_2]).not.toHaveProperty('pinned');
    await expect(page.getByRole('button', { name: 'Free LSW-P1-M1' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Free LSW-P1-M2' })).toHaveCount(0);
  });

  test('Ctrl+Z takes the pin back with the drop', async ({ page }) => {
    const api = await openDetailedGrid(page, { occupancy: true });
    await settledReadCount(api, SCHEDULE_PATH);
    const empty = (await slotOfCard(page, 'LSW-P1-M2', LICE_B)) + 24;
    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, empty);
    await expect(page.getByRole('button', { name: 'Free LSW-P1-M1' })).toBeVisible();

    await page.keyboard.press('Control+z');

    await expect.poll(() => api.presses()).toEqual(['undo']);
    await expect.poll(() => api.held(MATCH_1)).toMatchObject({ liceId: LICE_A, pinned: false });
    await expect(page.getByRole('button', { name: 'Free LSW-P1-M1' })).toHaveCount(0);
  });

  /** The bouts each click on a pin named: the mark alone, with no place. */
  const freed = (api: Harness) =>
    api.writes
      .filter((r) => new URL(r.url()).pathname.endsWith('/schedule/free'))
      .map((r) => (r.postDataJSON() as { matchIds: string[] }).matchIds);

  const withPins = (count: number, status = 'scheduled') =>
    runScheduleFixture().map((bout, i) => (i < count ? { ...bout, pinned: true, status } : bout));

  test('one click on a card frees the bout, and moves nothing', async ({ page }) => {
    const { api, startSlot } = await openRunGrid(page, withPins(1));

    await page.getByRole('button', { name: 'Free LSW-PA-M1' }).click();

    await expect.poll(() => freed(api)).toEqual([[runScheduleFixture()[0]!.id]]);
    expect(api.placementWrites()).toEqual([]);
    await expect(page.getByRole('button', { name: 'Free LSW-PA-M1' })).toHaveCount(0);
    await expect(gridCard(page, 'LSW-PA-M1')).toHaveCount(1);
    expect(await slotOfCard(page, 'LSW-PA-M1', LICE_A)).toBe(startSlot);

    // A pin freed by mistake comes back (ruling 1860).
    await page.getByRole('button', { name: '↶ Undo: LSW-PA-M1 freed' }).click();
    await expect(page.getByRole('button', { name: 'Free LSW-PA-M1' })).toBeVisible();
  });

  test('the pin of a block frees every pinned bout in it', async ({ page }) => {
    const api = await openRunBlocks(page, withPins(3));

    await page.getByRole('button', { name: 'Free Pool A' }).click();

    const ids = runScheduleFixture().map((bout) => bout.id);
    await expect.poll(() => freed(api)).toEqual([ids.slice(0, 3)]);
    await expect(page.getByRole('button', { name: 'Free Pool A' })).toHaveCount(0);
  });

  test('a bout that has started shows no pin: it stays anyway', async ({ page }) => {
    await openRunBlocks(page, withPins(3, 'completed'));
    await expect(page.getByRole('button', { name: 'Free Pool A' })).toHaveCount(0);
  });
});
