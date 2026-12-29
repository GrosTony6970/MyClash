import { test, expect, type Page } from '@playwright/test';
import {
  DAY,
  LICE_A,
  MATCH_1,
  at,
  eventFixture,
  scheduleFixture,
  sheetFixture,
} from './schedule-grid.fixture';
import { dragCardToCell, openDetailedGrid } from './schedule-grid.harness';

/**
 * The board shows the hours of the day, and only them (rulings 1875 to 1878). A drop outside is refused,
 * with a button that makes that day longer. The Event of these fixtures has one day: the button changes
 * the Event's own hours.
 */
test.use({ viewport: { width: 1680, height: 1600 } });

const hourLabel = (page: Page, hour: string) => page.getByText(hour, { exact: true });
const outside = {
  status: 409,
  json: {
    title: 'Conflict',
    status: 409,
    detail: 'English',
    code: 'outside_day_hours',
    details: {
      dayIndex: 0,
      hours: { start: '12:00', end: '16:00' },
      hold: { start: '12:00', end: '17:00' },
      thing: { kind: 'bout', matchId: MATCH_1 },
      from: '15:45',
      to: '16:03',
      count: 1,
    },
  },
};

test('the board opens and closes with the day, and a refused drop offers a longer one', async ({
  page,
}) => {
  const api = await openDetailedGrid(page, {
    schedule: [
      { ...scheduleFixture[0]!, liceId: LICE_A, scheduledAt: at('14:30') },
      { ...scheduleFixture[1]!, scheduledAt: at('14:30') },
    ],
    sheet: { ...sheetFixture, dayStartTime: '12:00', dayEndTime: '16:00' },
    writeAnswers: { '/schedule/placements': outside },
  });
  await expect(hourLabel(page, '12:00')).toBeVisible();
  await expect(hourLabel(page, '15:00')).toBeVisible();
  await expect(hourLabel(page, '11:00')).toHaveCount(0);
  await expect(hourLabel(page, '16:00')).toHaveCount(0);

  // The last quarter of an hour of the day: 45 rows of five minutes after 12:00.
  await dragCardToCell(page, 'LSW-P1-M1', LICE_A, 45);
  const alert = page.getByRole('alert').filter({ hasText: 'That day runs from 12:00 to 16:00' });
  await expect(alert).toBeVisible();

  await alert.getByRole('button', { name: 'End this day at 17:00' }).click();
  await expect(alert).toBeHidden();
  const saved = api.writes.filter((r) => r.url().endsWith('/programme/config'));
  expect(saved).toHaveLength(1);
  expect(saved[0]!.postDataJSON()).toMatchObject({
    dayStartTime: '12:00',
    dayEndTime: '17:00',
    dayHours: [],
  });
  await expect(hourLabel(page, '16:00')).toBeVisible();
  await expect(page.getByLabel('Day end', { exact: true })).toHaveValue('17:00');
});

test('each day has its own axis, and a drop lands on the hour it is made at', async ({ page }) => {
  const nextDay = new Date(Date.parse(`${DAY}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const early = { ...scheduleFixture[0]!, liceId: LICE_A, scheduledAt: at('14:30') };
  const late = {
    ...scheduleFixture[1]!,
    liceId: LICE_A,
    scheduledAt: at('19:00').replace(DAY, nextDay),
  };
  const api = await openDetailedGrid(page, {
    schedule: [early, late],
    event: { ...eventFixture, end_date: nextDay },
    sheet: { ...sheetFixture, dayHours: [{ dayIndex: 1, start: '18:00', end: '22:00' }] },
  });
  await expect(hourLabel(page, '08:00')).toBeVisible();

  await page.getByRole('button', { name: /^Day 2/ }).click();
  await expect(hourLabel(page, '18:00')).toBeVisible();
  await expect(hourLabel(page, '21:00')).toBeVisible();
  await expect(hourLabel(page, '17:00')).toHaveCount(0);
  await expect(hourLabel(page, '22:00')).toHaveCount(0);

  // 24 rows of five minutes after 18:00.
  await dragCardToCell(page, 'LSW-P1-M2', LICE_A, 24);
  await expect.poll(() => api.placementWrites().length).toBe(1);
  expect(Date.parse(String(api.placementRows(0)[0]!['scheduledAt']))).toBe(
    Date.parse(at('20:00').replace(DAY, nextDay)),
  );
});

test('a drop that pushes another bout past the end of the day is sent, not turned around', async ({
  page,
}) => {
  const api = await openDetailedGrid(page, {
    schedule: [
      { ...scheduleFixture[0]!, liceId: LICE_A, scheduledAt: at('14:30'), durationMinutes: 15 },
      { ...scheduleFixture[1]!, liceId: LICE_A, scheduledAt: at('15:45'), durationMinutes: 15 },
    ],
    sheet: { ...sheetFixture, dayStartTime: '12:00', dayEndTime: '16:00' },
  });
  // On the last quarter of an hour: the bout there goes to 16:00, for the server to judge.
  await dragCardToCell(page, 'LSW-P1-M1', LICE_A, 45);
  await expect.poll(() => api.placementWrites().length).toBe(1);
  const starts = api.placementRows(0).map((row) => Date.parse(String(row['scheduledAt'])));
  expect(starts.sort()).toEqual([Date.parse(at('15:45')), Date.parse(at('16:00'))]);
});
