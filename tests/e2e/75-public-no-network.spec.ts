import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { ensureRoster } from './_bracket';
import { FIGHTER_LOGINS, publicBase } from './_fighters';

/**
 * The public app with no network (rulings 1760-1762), on a production build with its real worker: in
 * development the worker answers no request (run with E2E_PUBLIC_SITE=1).
 *
 *   - Nia, a guest, reaches her schedule and her pass BY TAPS, closes the app, and opens both with the
 *     network cut: each as it was, under its age. Any other page says "No network" and offers the two.
 *   - Her pass as the very first page of a browser, before any worker, is kept too.
 *   - She ends her guest session: nothing of hers opens, or is listed, on that phone any more.
 *   - A signed-in fighter does the same with the two pages of her personal space, and logs out.
 *
 * The signed-in story signs in as `E2E_FIGHTER_A_*` (`_fighters.ts`), and skips without it.
 *
 * Builds a `club` Event of its own, as `15` and `55` do: the public site shows no test Event.
 */
const PUBLIC_SITE = ['1', 'true', 'yes'].includes(
  (process.env.E2E_PUBLIC_SITE ?? '').toLowerCase(),
);
const PAGES = 'myclash-public-pages';

let event: { id: string; slug: string; name: string };
let nia: { id: string };

/** A phone nobody is signed in on: never the organiser's session the config gives each context. */
const aPhone = (browser: Browser) =>
  browser.newContext({ storageState: undefined, ignoreHTTPSErrors: true, locale: 'en-US' });

const banner = (page: Page) =>
  page.getByText(/^No network\. This page is as it was at \d\d:\d\d\.$/);
const noNetwork = (page: Page) => page.getByRole('heading', { name: 'No network', exact: true });
const qrCode = (page: Page) => page.locator('main svg[role="img"], main svg[height]').first();

/** The addresses the phone holds a copy of. */
const keptOn = (page: Page) =>
  page.evaluate(async (name) => {
    const pages = await (await caches.open(name)).keys();
    return pages.map(({ url }) => new URL(url).pathname).sort();
  }, PAGES);
const waitForKept = (page: Page, paths: string[]) =>
  expect.poll(() => keptOn(page), { timeout: 20_000 }).toEqual([...paths].sort());

/** Closes the app, cuts the network, and opens an address cold. */
async function openCold(phone: BrowserContext, path: string): Promise<Page> {
  for (const page of phone.pages()) await page.close();
  await phone.setOffline(true);
  const page = await phone.newPage();
  await page.goto(`${publicBase}${path}`);
  return page;
}

async function pickNia(page: Page) {
  await page.goto(`${publicBase}/e/${event.slug}/people/${nia.id}`);
  await page.getByRole('button', { name: 'Quick access without an account' }).click();
  await page.waitForURL(`**/e/${event.slug}/my-schedule`);
}

test.describe('the public app with no network', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!PUBLIC_SITE, 'set E2E_PUBLIC_SITE=1 to publish an Event and read it back publicly');

  test.beforeAll(async ({ playwright }) => {
    const request = await organiser(playwright);
    const api = apiFor(request);
    const token = Date.now().toString(36);
    const [slug, name] = [`e2e-no-network-${token}`, `E2E TEST (auto) no network — ${token}`];
    const made = await api.json<{ id: string }>(
      await api.post(`organizations/${runContext().orgId}/events`, {
        data: {
          name,
          slug,
          startDate: '2099-07-01',
          endDate: '2099-07-01',
          city: 'Testville',
          country: 'FR',
          eventKind: 'club',
        },
      }),
    );
    event = { id: made.id, slug, name };
    [nia] = (await ensureRoster(api, made.id, [{ givenName: 'Nia', familyName: 'Offline' }])) as [
      { id: string },
    ];
    await api.ok(await api.post(`events/${made.id}/publish`, { data: {} }));
    if (FIGHTER_LOGINS[0]) await enter(api, FIGHTER_LOGINS[0].email);
    await request.dispose();
  });

  test.afterAll(async ({ playwright }) => {
    if (!event) return;
    const request = await organiser(playwright);
    const res = await apiFor(request).delete(`events/${event.id}?mode=hard`);
    if (!res.ok()) console.warn(`[e2e] could not delete event ${event.id}: ${res.status()}`);
    await request.dispose();
  });

  test('a guest reaches her pass and her schedule by taps, and opens both with the network cut', async ({
    browser,
  }) => {
    const phone = await aPhone(browser);
    let page = await phone.newPage();
    const [pass, schedule] = [`/e/${event.slug}/pass`, `/e/${event.slug}/my-schedule`];
    await pickNia(page);
    await page.getByRole('link', { name: 'My event pass' }).click();
    await expect(qrCode(page)).toBeVisible();
    await waitForKept(page, [pass, schedule]);
    await expect(banner(page), 'the network gave this page').toHaveCount(0);

    page = await openCold(phone, pass);
    await expect(banner(page)).toBeVisible();
    await expect(qrCode(page)).toBeVisible();

    page = await openCold(phone, schedule);
    await expect(banner(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'My Schedule' })).toBeVisible();
    await expect(page.getByText(/^Updated .* · offline$/)).toBeVisible();
    // From one kept page to the other, still with no network.
    await page.getByRole('link', { name: 'My event pass' }).click();
    await expect(qrCode(page)).toBeVisible();
    await expect(banner(page)).toBeVisible();

    // Any other page: in our words, with the two doors that do open.
    page = await openCold(phone, `/e/${event.slug}/live`);
    await expect(noNetwork(page)).toBeVisible();
    await expect(page.getByText('The live scores need the network.')).toBeVisible();
    await page.getByRole('link', { name: `My pass, ${event.slug}` }).click();
    await expect(banner(page)).toBeVisible();
    await expect(qrCode(page)).toBeVisible();

    // The network is back: Retry gives the page of now.
    await phone.setOffline(false);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(banner(page)).toHaveCount(0);
    await expect(qrCode(page)).toBeVisible();
    await phone.close();
  });

  test('her pass as the first page of a browser is kept: no worker was there to see it', async ({
    browser,
  }) => {
    const first = await aPhone(browser);
    await pickNia(await first.newPage());
    // Her login, and nothing else, in a browser that never opened the app.
    const phone = await aPhone(browser);
    await phone.addCookies(await first.cookies());
    await first.close();
    let page = await phone.newPage();
    await page.goto(`${publicBase}/e/${event.slug}/pass`);
    await expect(qrCode(page)).toBeVisible();
    await waitForKept(page, [`/e/${event.slug}/pass`]);

    page = await openCold(phone, `/e/${event.slug}/pass`);
    await expect(banner(page)).toBeVisible();
    await expect(qrCode(page)).toBeVisible();
    await phone.close();
  });

  test('she ends her guest session: nothing of hers is left on the phone', async ({ browser }) => {
    const phone = await aPhone(browser);
    let page = await phone.newPage();
    const [pass, schedule] = [`/e/${event.slug}/pass`, `/e/${event.slug}/my-schedule`];
    await pickNia(page);
    await page.getByRole('link', { name: 'My event pass' }).click();
    await waitForKept(page, [pass, schedule]);
    await page.goto(`${publicBase}${schedule}`);
    await page.getByRole('button', { name: 'End guest session' }).click();
    await page.waitForURL(`**/e/${event.slug}/home`);
    await waitForKept(page, []);

    for (const path of [pass, schedule]) {
      page = await openCold(phone, path);
      await expect(noNetwork(page)).toBeVisible();
      await expect(qrCode(page)).toHaveCount(0);
      await expect(page.getByText('On this phone')).toHaveCount(0);
    }
    await phone.close();
  });

  test('a signed-in fighter: the two pages of her personal space, until she logs out', async ({
    browser,
  }) => {
    const login = FIGHTER_LOGINS[0];
    test.skip(!login, 'set E2E_FIGHTER_A_EMAIL and E2E_FIGHTER_A_PASSWORD');
    const phone = await aPhone(browser);
    let page = await phone.newPage();
    await page.goto(`${publicBase}/login`);
    await page.getByLabel('Email', { exact: false }).first().fill(login!.email);
    await page.locator('input[type="password"]').first().fill(login!.password);
    await page.locator('input[type="password"]').first().press('Enter');
    await page.waitForURL('**/me');
    const hers = `/me/events/${event.slug}`;
    // From the menu, by taps.
    await page.locator(`a[href="${hers}"]`).first().click();
    await expect(page.getByRole('heading', { name: event.name })).toBeVisible();
    await page.locator(`a[href="${hers}/schedule"]`).first().click();
    await page.waitForURL(`**${hers}/schedule`);
    await waitForKept(page, [hers, `${hers}/schedule`]);

    for (const path of [hers, `${hers}/schedule`]) {
      page = await openCold(phone, path);
      await expect(banner(page)).toBeVisible();
      await expect(page.getByText(event.name).first()).toBeVisible();
    }
    page = await openCold(phone, '/me');
    await expect(noNetwork(page)).toBeVisible();
    await expect(page.getByRole('link', { name: `My schedule, ${event.name}` })).toHaveAttribute(
      'href',
      `${hers}/schedule`,
    );

    await phone.setOffline(false);
    await page.goto(`${publicBase}/me`);
    await page.getByRole('button', { name: 'Log out of personal space' }).first().click();
    await page.waitForURL('**/login');
    await waitForKept(page, []);
    page = await openCold(phone, hers);
    await expect(noNetwork(page)).toBeVisible();
    await expect(page.getByText(event.name)).toHaveCount(0);
    await phone.close();
  });
});

const organiser = (playwright: { request: typeof import('@playwright/test').request }) =>
  playwright.request.newContext({
    baseURL: runContext().baseURL,
    ignoreHTTPSErrors: true,
    storageState: 'tests/e2e/.auth/admin.json',
  });

/** Puts the account on the Event's roster: the save claims the row for whoever holds the address. */
async function enter(api: Api, email: string) {
  await api.ok(
    await api.post(`events/${event.id}/persons`, {
      data: { givenName: 'Fia', familyName: 'Offline', email },
    }),
  );
}
