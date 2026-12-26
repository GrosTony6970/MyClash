import { test, expect, type Page } from '@playwright/test';
import { BREAK_BLOCK, EVENT_ID, programmeFixture } from './schedule-grid.fixture';
import { SCHEDULE_URL, mockApi, type MockOptions } from './schedule-grid.harness';

/**
 * Two people on one programme (ruling 1859). Marie read it this morning; Léa has moved Lunch since.
 * Marie's save is refused and her edits stay on screen until she reloads. And a change Marie makes on
 * the board herself does not wipe what she typed in the panel.
 */
test.describe('a programme changed since it was read', () => {
  test.use({ viewport: { width: 1680, height: 1600 } });

  const [pools, lunch] = programmeFixture;

  /** The planner open on a programme the spec can change on the server. */
  async function openPlanner(page: Page, opts: MockOptions = {}) {
    const api = await mockApi(page, opts);
    const server = { bars: programmeFixture };
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, (route) =>
      route.fulfill({ json: server.bars }),
    );
    await page.goto(SCHEDULE_URL);
    const ends = page.getByRole('textbox', { name: 'End time' });
    await expect(ends.first()).toHaveValue('18:00');
    const saves = () => api.writes.filter((r) => r.method() === 'PUT');
    return { server, ends, saves };
  }

  test("keeps Marie's edits when her save is refused, and reads the new programme on Reload", async ({
    page,
  }) => {
    const refusal = { type: 'about:blank', title: 'Conflict', status: 409, detail: 'Changed.' };
    const { server, ends, saves } = await openPlanner(page, {
      writeAnswers: {
        '/programme': { status: 409, json: { ...refusal, code: 'programme_changed' } },
      },
    });
    server.bars = [pools!, { ...lunch!, endTime: '14:30' }];
    await ends.first().fill('17:00');
    await page.getByRole('button', { name: 'Save programme' }).click();

    await expect(page.getByText('Someone changed the programme since you opened it')).toBeVisible();
    await expect(ends.first()).toHaveValue('17:00');
    // It said which programme it was made from: the one read, not the one on screen.
    const body = saves()[0]!.postDataJSON() as Record<string, Array<{ endTime: string }>>;
    expect(body['seen']!.map((b) => b.endTime)).toEqual(['18:00', '14:00']);
    expect(body['blocks']!.map((b) => b.endTime)).toEqual(['17:00', '14:00']);

    await page.getByRole('button', { name: 'Reload the programme' }).click();
    await expect(ends.nth(1)).toHaveValue('14:30');
    await expect(ends.first()).toHaveValue('18:00');
    await expect(page.getByRole('button', { name: 'Reload the programme' })).toHaveCount(0);
  });

  test('keeps what was typed in the panel when a break is deleted on the board', async ({
    page,
  }) => {
    const { server, ends, saves } = await openPlanner(page);
    await ends.first().fill('17:00');

    server.bars = programmeFixture.filter((b) => b.id !== BREAK_BLOCK);
    await page.getByRole('button', { name: 'Delete Lunch' }).first().click();
    await page.getByRole('button', { name: 'Delete block' }).click();

    // The panel has read the programme again: Lunch is gone, and the edit is still there.
    await expect(ends).toHaveCount(1);
    await expect(ends.first()).toHaveValue('17:00');
    await page.getByRole('button', { name: 'Save programme' }).click();
    await expect.poll(() => saves().length).toBe(1);
    const body = saves()[0]!.postDataJSON() as Record<string, Array<{ endTime: string }>>;
    expect(body['seen']!.map((b) => b.endTime)).toEqual(['18:00']);
    expect(body['blocks']!.map((b) => b.endTime)).toEqual(['17:00']);
  });
});
