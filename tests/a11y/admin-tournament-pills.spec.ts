/**
 * The row that picks a Tournament (ruling 1091), on the Teams page of an Event with four team
 * Tournaments, one of them with a long name. On a phone the row wraps: it never widens the page.
 * Each pill is at least 24 px high, shows its focus, and says which one is pressed. Axe runs on
 * the page, its colour contrast included.
 *
 * The API is stubbed: every read the page and the organiser shell make is answered here.
 */
import { test, expect, type Page } from '@playwright/test';
import { expectNoCriticalAxeViolations, waitForPageMain } from './helpers';
import { EVENT_ID, ORG_SLUG, eventFixture, meFixture } from '../drag/schedule-grid.fixture';

const ADMIN = 'http://localhost:3003';
const ORG_ID = '77777777-7777-4777-8777-777777777777';
const LONG = 'Championnat régional par équipes de sabre et de rapière, catégorie mixte';

const team = (id: string, name: string, color: string | null) => ({
  id,
  name,
  color,
  status: 'draft',
  entrant_kind: 'team',
  team_default_size: 3,
  armoury: null,
});

const READS: Record<string, unknown> = {
  '/api/v1/me': meFixture,
  [`/api/v1/organizations/slug/${ORG_SLUG}`]: { id: ORG_ID, slug: ORG_SLUG, name: 'Test Org' },
  [`/api/v1/organizations/${ORG_ID}/events`]: [eventFixture],
  [`/api/v1/events/${EVENT_ID}`]: eventFixture,
  [`/api/v1/events/${EVENT_ID}/tournaments`]: [
    team('t-1', 'Team Longsword', 'red'),
    team('t-2', 'Team Sabre', 'yellow'),
    team('t-3', 'Team Rapier', null),
    team('t-4', LONG, 'blue'),
  ],
  '/api/v1/public/feature-flags': {
    maintenanceBanner: { enabled: false, message: null, severity: null },
    realtimeDisabled: false,
    timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
    serverNowIso: new Date().toISOString(),
  },
};

async function openTeams(page: Page) {
  // Anything else the shell asks for answers an empty list: an unanswered read stalls the page.
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path in READS ? READS[path] : [] });
  });
  await page.goto(`${ADMIN}/org/${ORG_SLUG}/events/${EVENT_ID}/teams`);
  await waitForPageMain(page);
  return page.getByRole('group', { name: 'Tournaments' });
}

for (const [device, width, height] of [
  ['phone', 360, 740],
  ['laptop', 1366, 768],
] as const) {
  test(`the row of Tournaments on a ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const row = await openTeams(page);
    const pills = row.getByRole('button');
    await expect(pills).toHaveText(['Team Longsword', 'Team Sabre', 'Team Rapier', LONG]);

    const main = page.getByRole('main');
    const wide = await main.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(wide, 'the row widens the page').toBeLessThanOrEqual(0);
    for (const pill of await pills.all()) {
      const box = (await pill.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(24);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }

    await expect(row.getByRole('button', { pressed: true })).toHaveText('Team Longsword');
    await expectNoCriticalAxeViolations(page);

    await pills.nth(0).focus();
    await page.keyboard.press('Tab');
    await expect(pills.nth(1)).toBeFocused();
    const ring = await pills.nth(1).evaluate((el) => getComputedStyle(el).boxShadow);
    expect(ring, 'no focus ring').toMatch(/\b[24]px/);
    await page.keyboard.press('Enter');
    await expect(row.getByRole('button', { pressed: true })).toHaveText('Team Sabre');
    await expectNoCriticalAxeViolations(page);
  });
}
