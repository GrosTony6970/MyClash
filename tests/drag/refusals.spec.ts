import { test, expect } from '@playwright/test';
import {
  LICE_A,
  MATCH_1,
  RUN_MATCH_IDS,
  runScheduleFixture,
  scheduleFixture,
} from './schedule-grid.fixture';
import { SCHEDULE_URL, mockApi } from './schedule-grid.harness';

/**
 * "Schedule selected" lays each ticked Pool with a request of its own. A refused one used to say only
 * that some groups could not be scheduled: the reason had come from the server, and was replaced.
 */
test.use({ viewport: { width: 1680, height: 1600 } });

test('"Schedule selected" says why a Pool was refused, with the names of the board', async ({
  page,
}) => {
  const waiting = runScheduleFixture().map((bout) => ({
    ...bout,
    liceId: null,
    scheduledAt: null,
  }));
  const details = {
    matchId: RUN_MATCH_IDS[0],
    conflictingMatchId: MATCH_1,
    liceId: LICE_A,
    count: 3,
  };
  const api = await mockApi(page, {
    schedule: [...waiting, scheduleFixture[0]!],
    writeAnswers: {
      '/programme/schedule-group': {
        status: 409,
        json: { title: 'Conflict', status: 409, detail: 'English', code: 'piste_busy', details },
      },
    },
  });
  await page.goto(SCHEDULE_URL);
  await page.getByRole('checkbox', { name: 'Select Pool A' }).check();
  await page.getByRole('button', { name: 'Schedule selected (1)', exact: true }).click();

  await expect(
    page.getByText(
      'Some selected groups could not be scheduled. Piste 1 is busy at that time: ' +
        'LSW-PA-M1 would overlap LSW-P1-M1. Other overlaps in the same move: 2.',
      { exact: true },
    ),
  ).toBeVisible();
  expect(api.writes).toHaveLength(1);
});
