/**
 * What moves and what does not, in a browser.
 *
 * How a shared window opens in each app (rulings 1806 and 1816, known-deviations D24): with its
 * entrance in the public app, at once in the staff app, and at once for a person who asked their
 * device for less motion. The entrance is one class of `packages/ui/src/motion.css`, so the window's
 * computed `animation-name` says whether the app's own stylesheet has the rule.
 *
 * And the one pulse that less motion does not stop (ruling 1818): the dot of the pad's clock.
 */
import { expect, test, type Page } from '@playwright/test';
import { stubPublicApi } from './helpers';
import { openBout, primary, status } from './pad-clock-stub';
import { PAD } from './pad-pistes-stub';
import { pressClock } from '../pad-press';

const PUBLIC = 'http://localhost:3001';

/** The window's card and its movement, in one read. */
const windowCard = (page: Page) =>
  page.getByRole('dialog').evaluate((card) => ({
    shared: card.classList.contains('dialog-card-enter'),
    movement: getComputedStyle(card).animationName,
  }));

/** What each entrance class of the shared file plays in this app, on a bare element, in one read. */
const entrances = (page: Page) =>
  page.evaluate(
    (names) =>
      names.map((name) => {
        const element = document.body.appendChild(document.createElement('div'));
        element.className = name;
        const movement = getComputedStyle(element).animationName;
        element.remove();
        return [name, movement];
      }),
    ['dialog-enter', 'dialog-card-enter', 'sheet-enter', 'toast-enter', 'bulk-bar-enter'],
  );

/** A fighter's page, and the window of their full history. */
async function openHistory(page: Page) {
  await stubPublicApi(page);
  await page.route('**/api/v1/fighters/lea-martin/matches**', (route) =>
    route.fulfill({ json: { items: [], total: 0 } }),
  );
  await page.goto(`${PUBLIC}/fighters/lea-martin`);
  // A tap before the page is live does nothing.
  await expect(async () => {
    await page.getByRole('button', { name: 'Show all matches' }).click({ timeout: 1_000 });
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

test('in the public app a window opens with its entrance', async ({ page }) => {
  await openHistory(page);

  expect(await windowCard(page)).toEqual({ shared: true, movement: 'dialog-card-enter' });
  expect(await entrances(page)).toEqual([
    ['dialog-enter', 'dialog-backdrop-enter'],
    ['dialog-card-enter', 'dialog-card-enter'],
    ['sheet-enter', 'sheet-enter'],
    ['toast-enter', 'toast-enter'],
    ['bulk-bar-enter', 'bulk-bar-enter'],
  ]);
});

test('with less motion the same window opens at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHistory(page);

  expect(await windowCard(page)).toEqual({ shared: true, movement: 'none' });
});

test('in the staff app a window opens at once', async ({ page }) => {
  await stubPhotoQueue(page);
  await page.goto(`${PAD}/photos`);
  await page.getByRole('listitem').first().getByRole('button', { name: 'Delete' }).click();

  expect(await windowCard(page)).toEqual({ shared: true, movement: 'none' });
  expect(await entrances(page)).toEqual([
    ['dialog-enter', 'none'],
    ['dialog-card-enter', 'none'],
    ['sheet-enter', 'none'],
    ['toast-enter', 'none'],
    ['bulk-bar-enter', 'none'],
  ]);
});

test("with less motion the dot of the pad's clock still pulses", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openBout(page);
  await pressClock(primary(page));
  await expect(status(page)).toHaveAttribute('data-status', 'running');

  const dot = await status(page)
    .locator('[aria-hidden="true"]')
    .evaluate((element) => ({
      lessMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      movement: getComputedStyle(element).animationName,
    }));
  expect(dot).toEqual({ lessMotion: true, movement: 'pulse' });
});

/** A staff login with the `photos` job, and one photo in its queue. */
async function stubPhotoQueue(page: Page) {
  const answers: Record<string, unknown> = {
    '/staff-auth/me': { type: 'staff', account: { id: 'staff-9', role: 'photos' } },
    '/staff/photos/summary': {
      mode: 'approve',
      eventSlug: 'spring-open',
      eventName: 'Spring Open',
      storage: 'on',
      lastHour: 1,
      perHourCap: 300,
      bytes: 0,
      bytesCap: 15e9,
      waiting: 1,
      reported: 0,
      deletesAt: null,
      timezone: 'Europe/Paris',
    },
    '/staff/photos': {
      photos: [
        {
          id: 'p1',
          status: 'waiting',
          uploaderName: 'Léa',
          caption: null,
          tag: { kind: 'tournament', name: 'Longsword Open' },
          createdAt: '2026-11-08T14:05:00.123456+00:00',
          previewUrl: null,
          originalUrl: null,
          reportCount: 0,
          reportComments: [],
          lastReportAt: null,
        },
      ],
      next: null,
    },
  };
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const known = Object.keys(answers).find((end) => path.endsWith(end));
    return known
      ? route.fulfill({ json: answers[known] })
      : route.fulfill({ status: 404, json: {} });
  });
}
