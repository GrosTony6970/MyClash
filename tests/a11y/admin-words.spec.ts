/**
 * A page of the organiser site loads its own words, in one language (ruling 1085).
 *
 * Marie opens the referees in French: her browser takes the words every page needs and those of that
 * page, in French. She sees no `[key]` and no `…` at any moment, on a load, on the way to another
 * page or when she changes the language. Refused files give the error page, and its button works.
 *
 * The harness runs `next dev`. It cannot show the weight, nor how a production build cuts the files:
 * `scripts/check-bundle-budgets.mjs` weighs the real build. A word the map does not have is
 * `apps/web-admin/src/i18n/loaded-words.test.tsx`: here the map is right, and none may come late.
 */
import { test, expect, type Page } from '@playwright/test';
import { waitForPageMain } from './helpers';
import { EVENT_ID, ORG_SLUG, eventFixture, meFixture } from '../drag/schedule-grid.fixture';

const ADMIN = 'http://localhost:3003';
const ORG_ID = '77777777-7777-4777-8777-777777777777';
const EVENT = `/org/${ORG_SLUG}/events/${EVENT_ID}`;

const READS: Record<string, unknown> = {
  // Owner of the organisation, and super admin: the two consoles open.
  '/api/v1/me': { ...meFixture, admin: { ...meFixture.admin, platformRole: 'super_admin' } },
  [`/api/v1/organizations/slug/${ORG_SLUG}`]: { id: ORG_ID, slug: ORG_SLUG, name: 'Test Org' },
  [`/api/v1/organizations/${ORG_ID}/events`]: [eventFixture],
  [`/api/v1/organizations/${ORG_ID}/ai-settings`]: { provider: 'anthropic' },
  [`/api/v1/events/${EVENT_ID}`]: eventFixture,
  [`/api/v1/events/${EVENT_ID}/dashboard-stats`]: {
    event: { ...eventFixture, startDate: null, endDate: null, city: null, country: null },
    totals: {
      tournaments: 0,
      registeredFighters: 0,
      waitlistedFighters: 0,
      maxParticipants: null,
      maxWaitlist: null,
      uniqueFighters: 0,
      uniqueReferees: 0,
      clubsRepresented: 0,
    },
    tournaments: [],
  },
  [`/api/v1/events/${EVENT_ID}/readiness`]: {
    eventId: EVENT_ID,
    eventStatus: 'draft',
    tournaments: [],
    checks: [],
    worst: 'ok',
    counts: { ok: 0, warn: 0, critical: 0, info: 0 },
  },
  [`/api/v1/events/${EVENT_ID}/ai-usage`]: { totalSpendEur: 0, cap: null },
  '/api/v1/public/feature-flags': {
    maintenanceBanner: { enabled: false, message: null, severity: null },
    realtimeDisabled: false,
    timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
    serverNowIso: new Date().toISOString(),
  },
};

/** One page per area, with a sentence of its own in each language. */
const PAGES: Array<[path: string, en: string, fr: string]> = [
  ['/login', 'Run your event, from the first entry', 'Menez votre événement, de la première'],
  [`/org/${ORG_SLUG}`, 'All events in this organization', 'Tous les événements de cette organis'],
  [EVENT, 'Print pack', 'Dossier papier'],
  [`${EVENT}/referees`, 'Referee workspace', 'Espace arbitres'],
  [`${EVENT}/teams`, 'The teams of each team tournament', 'Les équipes de chaque tournoi par'],
  [`${EVENT}/bracket`, 'Bracket management', 'Gestion du tableau'],
  [`${EVENT}/swiss`, 'Every fighter plays the same number', 'Chaque combattant dispute le même'],
  ['/leagues', 'Leagues you manage', 'Ligues que vous gérez'],
  ['/admin/weapons', 'The shared weapon catalog', 'Le catalogue partagé des armes'],
];

/** A key shown in place of its word: `[organizer.swiss.title]`. */
const KEY_ON_SCREEN = /\[[a-z]\w*(?:\.\w+)+\]/;

/** Opens the site in one language, and notes every late word and every key on screen, at any moment. */
async function openSite(page: Page, locale: 'en' | 'fr') {
  await page.context().addCookies([{ name: 'mc_locale', value: locale, url: ADMIN }]);
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path in READS ? READS[path] : [] });
  });
  const late: string[] = [];
  page.on('console', (message) => {
    if (message.text().startsWith('Late word:')) late.push(message.text());
  });
  await page.addInitScript((source) => {
    const key = new RegExp(source);
    const seen: string[] = [];
    Object.assign(window, { keysOnScreen: seen });
    new MutationObserver(() => {
      const found = key.exec(document.body?.innerText ?? '');
      if (found) seen.push(found[0]);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, KEY_ON_SCREEN.source);
  return {
    async expectEveryWord() {
      expect(await page.evaluate(() => Reflect.get(window, 'keysOnScreen'))).toEqual([]);
      expect(late).toEqual([]);
    },
  };
}

for (const [path, en, fr] of PAGES) {
  test(`${path.replace(EVENT_ID, '[event]')} has all its words, in English and in French`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    for (const [locale, sentence] of [
      ['en', en],
      ['fr', fr],
    ] as const) {
      const site = await openSite(page, locale);
      await page.goto(ADMIN + path);
      await waitForPageMain(page);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.locator('main').getByText(sentence).first()).toBeVisible();
      await site.expectEveryWord();
    }
  });
}

test('the way to another page, and a change of language, show no key', async ({ page }) => {
  test.setTimeout(60_000);
  const site = await openSite(page, 'en');
  await page.goto(`${ADMIN}${EVENT}/referees`);
  await waitForPageMain(page);
  await page.evaluate(() => Object.assign(window, { sameTab: true }));

  await page.locator(`a[href="${EVENT}/swiss"]`).first().click();
  await expect(page.getByText('Every fighter plays the same number').first()).toBeVisible();

  await page.getByRole('link', { name: 'Events list' }).first().click();
  await page.locator(`a[href="/org/${ORG_SLUG}/events/new"]`).first().click();
  const name = page.locator('main input').first();
  await expect(name).toBeVisible();
  await name.fill('Coupe de Dijon');
  await page.getByRole('button', { name: 'fr', exact: true }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('main').getByText('Nouvel événement').first()).toBeVisible();
  await expect(name).toHaveValue('Coupe de Dijon');

  // Never loaded again on the way: the words came to the page that was open.
  expect(await page.evaluate(() => Reflect.get(window, 'sameTab'))).toBe(true);
  await site.expectEveryWord();
});

test('refused files of words give the error page, and "Try again" loads the page', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const site = await openSite(page, 'fr');
  let refuse = true;
  const refused = new Map<string, number>();
  // A file of words is known by the mark the build writes in it, not by its name.
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    // The dev server may close an idle connection as a request goes out on it (ECONNRESET, CI
    // 2026-12-23). `maxRetries` asks again for that error alone.
    const response = await route.fetch({ maxRetries: 3 });
    const body = await response.text();
    if (!refuse || !/words:fr:[\w.]+/.test(body)) return route.fulfill({ response, body });
    const file = new URL(route.request().url()).pathname;
    refused.set(file, (refused.get(file) ?? 0) + 1);
    return route.abort();
  });
  await page.goto(`${ADMIN}${EVENT}/referees`);

  // `global-error.tsx` speaks English: it stands where the words would be.
  const again = page.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  expect(refused.size).toBeGreaterThan(1);
  // Turbopack asks once more for a refused file, and that is all: when the page forgot a refused
  // file, it asked for each one without end (dozens in two seconds).
  await page.waitForTimeout(2_000);
  expect(Math.max(...refused.values())).toBeLessThanOrEqual(3);

  refuse = false;
  // With the keyboard: the error overlay of `next dev` lies over the button.
  await again.press('Enter');
  await expect(page.locator('main').getByText('Espace arbitres').first()).toBeVisible();
  await site.expectEveryWord();
  // The page may still ask for a script: a `route.fetch` cut by the end of the test would fail it.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
