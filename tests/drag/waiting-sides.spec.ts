import { test, expect } from '@playwright/test';
import { scheduleFixture } from './schedule-grid.fixture';
import { SCHEDULE_URL, mockApi } from './schedule-grid.harness';

/** A semi-final before its quarter-finals: the server sends who each side waits for, the board words it. */
test('a bracket bout with no Fighter yet says who it waits for', async ({ page }) => {
  const semi = {
    ...scheduleFixture[0]!,
    phaseType: 'single_elim',
    roundCode: 'LSW-B-SF-M1',
    liceId: null,
    scheduledAt: null,
    redFighterName: null,
    blueFighterName: null,
    redSideId: null,
    blueSideId: null,
    redSource: { kind: 'winner_of', ref: 'R1P1' },
    blueSource: null,
  };
  // Half of its round is placed, so the other half is listed bout by bout.
  const placed = { ...scheduleFixture[1]!, phaseType: 'single_elim', roundCode: 'LSW-B-SF-M2' };
  await mockApi(page, { schedule: [semi, placed] });
  await page.goto(SCHEDULE_URL);
  await expect(page.getByText('Winner of R1P1 vs To be decided')).toBeVisible();
});
