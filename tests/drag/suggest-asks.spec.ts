import { test, expect, type Page } from '@playwright/test';
import {
  EVENT_ID,
  programmeFixture,
  sheetFixture,
  suggestionFixture,
} from './schedule-grid.fixture';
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

  /** The day is too short: one click on a proposal writes it in the sheet and plans again (ruling 1856). */
  test('"Apply" saves the sheet of the proposal, then plans the day on it', async ({ page }) => {
    const sheet = { ...sheetFixture, dayEndTime: '20:00' };
    const proposal = { changes: [{ step: 'day_end', value: '20:00' }], sheet, gives: 60 };
    const part = { competitionId: 't-1', competitionName: 'Sabre', competitionPhase: 'bracket' };
    const api = await mockApi(page, {
      writeAnswers: {
        '/programme/suggest': {
          status: 200,
          json: {
            ...suggestionFixture,
            over: [
              { ...part, competitionRound: 1, competitionRounds: 1, minutes: 60, leftOut: true },
            ],
            fit: [{ ...proposal, enough: true }],
          },
        },
      },
    });
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, (route) =>
      route.fulfill({ json: [] }),
    );
    await page.goto(SCHEDULE_URL);
    await page.getByTestId('schedule-suggest').click();
    await page.getByRole('button', { name: 'Apply: End at 20:00' }).click();

    const sent = () =>
      api.writes.map((r) => ({
        to: new URL(r.url()).pathname.split('/').pop(),
        body: r.postDataJSON(),
      }));
    await expect
      .poll(() => sent().map((w) => w.to))
      .toEqual(['suggest', 'programme', 'config', 'suggest', 'programme']);
    expect(sent()[2]!.body).toMatchObject({ dayEndTime: '20:00' });
    expect(sent()[3]!.body).toMatchObject({ dayEndTime: '20:00' });
    await expect(page.getByLabel('Day end')).toHaveValue('20:00');
    // Still offered: the second answer was worked out on the sheet now shown.
    await expect(page.getByRole('button', { name: 'Apply: End at 20:00' })).toBeEnabled();
  });

  test('"Apply" asks first when a bar was edited since', async ({ page }) => {
    const sheet = { ...sheetFixture, dayEndTime: '20:00' };
    const part = { competitionId: 't-1', competitionName: 'Sabre', competitionPhase: 'bracket' };
    const over = [
      { ...part, competitionRound: 1, competitionRounds: 1, minutes: 60, leftOut: true },
    ];
    const changes = [{ step: 'day_end', value: '20:00' }];
    const api = await mockApi(page, {
      writeAnswers: {
        '/programme/suggest': {
          status: 200,
          json: { ...suggestionFixture, over, fit: [{ changes, sheet, gives: 60, enough: true }] },
        },
      },
    });
    let saved: unknown[] = [];
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, (route) =>
      route.fulfill({ json: saved }),
    );
    await page.goto(SCHEDULE_URL);
    await page.getByTestId('schedule-suggest').click();
    await expect(page.getByRole('button', { name: 'Apply: End at 20:00' })).toBeVisible();
    saved = programmeFixture;
    const before = api.writes.length;

    await page.getByRole('textbox', { name: 'End time' }).first().fill('17:00');
    await page.getByRole('button', { name: 'Apply: End at 20:00' }).click();
    const question = page.getByRole('dialog');
    await expect(question).toContainText(`Bars that go away: ${programmeFixture.length}`);
    await question.getByRole('button', { name: 'Cancel' }).click();
    expect(api.writes.length).toBe(before);
    // Nothing was typed in the sheet either.
    await expect(page.getByLabel('Day end')).toHaveValue(sheetFixture.dayEndTime);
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
