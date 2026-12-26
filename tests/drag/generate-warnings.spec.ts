import { test, expect, type Page } from '@playwright/test';
import { COMP_BLOCK, EVENT_ID, programmeFixture, suggestionFixture } from './schedule-grid.fixture';
import { SCHEDULE_URL, mockApi, type MockOptions } from './schedule-grid.harness';

/**
 * A Pools bar is too short for its bouts. Generate laid them past its end and the screen showed a green
 * "Generated 240 matches". And the "too short" mark of a bar after Suggest never showed: it looked for an
 * id that the save had replaced.
 */
test.describe('what the planner has to say of a bar', () => {
  test.use({ viewport: { width: 1680, height: 1600 } });

  const bar = {
    blockType: 'competition',
    label: null,
    nameKind: null,
    competitionName: 'Sabre',
    competitionPhase: 'pool',
    competitionRound: 1,
    competitionRounds: 1,
  };
  const tooShort = {
    blockId: COMP_BLOCK,
    bar,
    code: 'too_short',
    suggestedEndTime: '19:30',
    overflowMinutes: 90,
  };

  async function open(page: Page, writeAnswers: MockOptions['writeAnswers'], bars: unknown) {
    await mockApi(page, { writeAnswers });
    await page.route(`**/events/${EVENT_ID}/programme/planner/blocks`, (route) =>
      route.fulfill({ json: bars }),
    );
    await page.goto(SCHEDULE_URL);
  }
  const generated = (
    warnings: unknown[],
    matchesScheduled = 240,
    blockDiagnostics: unknown[] = [],
  ) => ({
    '/programme/generate': {
      status: 200,
      json: { matchesScheduled, workshopSessionsCreated: 0, warnings, blockDiagnostics },
    },
  });
  const line = { blockId: COMP_BLOCK, bar, startedMatches: 0, pinnedMatches: 0, licesAvailable: 2 };
  async function generate(page: Page) {
    await page.getByTestId('schedule-generate').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Generate' }).click();
  }

  test('Generate says which bar was too short, beside the count of matches', async ({ page }) => {
    await open(page, generated([tooShort]), programmeFixture);
    await generate(page);
    const toast = page.getByRole('status').filter({ hasText: '240' });
    await expect(toast).toContainText(
      'Sabre — Pools: its bouts need 90 min more than this bar had.',
    );
    await expect(toast).not.toContainText('✓');
  });

  test('says why when it placed nothing at all', async ({ page }) => {
    const noDay = { ...tooShort, code: 'day_not_in_event', overflowMinutes: 0 };
    await open(page, generated([noDay], 0), programmeFixture);
    await generate(page);
    const toast = page.getByRole('status').filter({ hasText: 'Generated 0 matches' });
    await expect(toast).toContainText('Nothing landed on the grid.');
    await expect(toast).toContainText('this bar is on a day the Event does not have');
  });

  test('opens the line of a bar with no piste, though another bar went well', async ({ page }) => {
    const fine = { ...line, fetchedMatches: 240, scheduledMatches: 240 };
    const noLice = {
      ...line,
      blockId: 'b-2',
      bar: { ...bar, competitionName: 'Rapier' },
      fetchedMatches: 12,
      scheduledMatches: 0,
      licesAvailable: 0,
    };
    // Its bracket is not drawn yet: ordinary, and no reason to worry.
    const undrawn = { ...line, blockId: 'b-3', fetchedMatches: 0, scheduledMatches: 0 };
    await open(page, generated([], 240, [fine, noLice, undrawn]), programmeFixture);
    await generate(page);
    await expect(page.getByRole('status').filter({ hasText: '240' })).not.toContainText('✓');
    await expect(page.getByText('Rapier — Pools')).toBeVisible();
  });

  test('stays green and closed when the only bar without bouts is not drawn yet', async ({
    page,
  }) => {
    const fine = { ...line, fetchedMatches: 240, scheduledMatches: 240 };
    const undrawn = { ...line, blockId: 'b-3', fetchedMatches: 0, scheduledMatches: 0 };
    await open(page, generated([], 240, [fine, undrawn]), programmeFixture);
    await generate(page);
    await expect(page.getByRole('status').filter({ hasText: '240' })).toContainText('✓');
    await expect(page.getByRole('button', { name: 'Show per-block details' })).toBeVisible();
  });

  test('and says nothing more than the count when all is well', async ({ page }) => {
    await open(page, generated([]), programmeFixture);
    await generate(page);
    const toast = page.getByRole('status').filter({ hasText: '240' });
    await expect(toast).toContainText('✓');
    await expect(toast).not.toContainText('⚠');
  });

  test('Suggest marks the bar that is too short, and "Suggest fit" gives it its time', async ({
    page,
  }) => {
    const suggestion = { ...suggestionFixture, warnings: [tooShort] };
    await open(page, { '/programme/suggest': { status: 200, json: suggestion } }, []);
    await page.getByTestId('schedule-suggest').click();
    await expect(page.getByText('⚠ +90 min')).toBeVisible();
    await expect(page.getByText('Its bouts need 90 min more than this bar has.')).toBeVisible();
    // A time typed by hand answers it too; put back, the mark is true again.
    const end = page.getByRole('textbox', { name: 'End time' }).first();
    await end.fill('20:00');
    await expect(page.getByText('⚠ +90 min')).toHaveCount(0);
    await end.fill('18:00');
    await expect(page.getByText('⚠ +90 min')).toBeVisible();
    await page.getByRole('button', { name: 'Suggest fit (19:30)' }).click();
    await expect(page.getByRole('textbox', { name: 'End time' }).first()).toHaveValue('19:30');
    await expect(page.getByText('⚠ +90 min')).toHaveCount(0);
  });
});
