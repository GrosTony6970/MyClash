import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { ensureRoster, openForScoring } from './_bracket';
import { randomUUID } from 'node:crypto';
import { FIGHTER_LOGINS, publicBase } from './_fighters';

/**
 * The public app with no network (rulings 1760-1762), on a production build with its real worker: in
 * development the worker answers no request (run with E2E_PUBLIC_SITE=1).
 *
 *   - Nia, a guest, reaches her schedule and her pass BY TAPS, closes the app, and opens both with the
 *     network cut: each as it was, under its age. Any other page says "No network" and offers the two.
 *   - Her pass as the very first page of a browser, before any worker, is kept too.
 *   - She ends her guest session: nothing of hers opens, or is listed, on that phone any more.
 *   - She ends it with no network: her login goes as soon as there is one, before a page shows.
 *   - A signed-in fighter does the same with the two pages of her personal space, and logs out.
 *   - Bob, a visitor, opens the Event's pages, then the network goes: each one he opened is there, and the
 *     score of the bout in play is on none of them. The live board and the bout's page need the network.
 *   - A team's page, which draws itself again on a timer, does not load itself again and again.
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
/** The bout in play, red ahead 3 to 0. */
let bout: { id: string };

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
    bout = await aBoutInPlay(api);
    await aTeam(api);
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

  test('she ends her guest session with no network: with the wifi back, she is not signed in', async ({
    browser,
  }) => {
    const phone = await aPhone(browser);
    let page = await phone.newPage();
    const schedule = `/e/${event.slug}/my-schedule`;
    await pickNia(page);
    const hers = async () =>
      (await phone.cookies()).filter(({ name }) => name === 'mc_guest').length;
    await phone.setOffline(true);
    await page.getByRole('button', { name: 'End guest session' }).click();
    await expect(noNetwork(page)).toBeVisible();
    expect(await hers(), 'only the server takes her login out').toBe(1);

    // The network is back while the page stands there: nobody touches the phone.
    await phone.setOffline(false);
    await expect.poll(hers).toBe(0);
    page = await phone.newPage();
    await page.goto(`${publicBase}${schedule}`);
    await expect(page.getByRole('button', { name: 'End guest session' })).toHaveCount(0);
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

  test('a signed-in fighter logs out with no network: the next page opened is nobody`s', async ({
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
    const logOut = page.getByRole('button', { name: 'Log out of personal space' }).first();
    await expect(logOut).toBeVisible();
    await phone.setOffline(true);
    await logOut.click();
    await expect(noNetwork(page)).toBeVisible();
    // The app is closed, and opened again later on a good network.
    await page.close();
    await phone.setOffline(false);
    page = await phone.newPage();
    await page.goto(`${publicBase}/me`);
    await page.waitForURL(/\/login/);
    const left = (await phone.cookies()).filter(({ name }) => name.startsWith('sb-'));
    expect(left).toEqual([]);
    await phone.close();
  });

  test('a visitor reads the Event`s pages he opened, and no live score', async ({ browser }) => {
    test.setTimeout(120_000);
    const phone = await aPhone(browser);
    let page = await phone.newPage();
    const base = `/e/${event.slug}`;
    const pages: [string, string | RegExp][] = [
      ['/', 'Public event catalog'],
      [`${base}/home`, event.name],
      [`${base}/tournaments`, 'Longsword Cup'],
      [`${base}/t/longsword-cup`, 'Longsword Cup'],
      [`${base}/participants`, 'Ines Offline'],
      [`${base}/workshops`, 'Workshops'],
      [`${base}/schedule/tournaments`, 'Tournament schedule'],
      [`${base}/schedule/workshops`, 'Workshop schedule'],
      [`${base}/t/longsword-cup/stats`, 'Statistics'],
    ];
    // The worker comes with the first page; each page after it goes through the worker.
    await page.goto(`${publicBase}/`);
    await waitForKept(page, ['/']);
    for (const [path] of pages) await page.goto(`${publicBase}${path}`);
    // The score is live while there is a network.
    await page.goto(`${publicBase}${base}/home`);
    const live = page.locator('[data-live-score]').filter({ hasText: '3' }).first();
    await expect(live).toBeVisible();
    // What a copy is before any script runs: the worker's attribute alone hides it.
    await page.evaluate(() => document.documentElement.setAttribute('data-kept-at', '1'));
    await expect(live).toBeHidden();
    await page.evaluate(() => document.documentElement.removeAttribute('data-kept-at'));
    await waitForKept(
      page,
      pages.map(([path]) => path),
    );

    for (const [path, words] of pages) {
      page = await openCold(phone, path);
      await expect(banner(page), path).toBeVisible();
      await expect(page.getByText(words).filter({ visible: true }).first(), path).toBeVisible();
    }
    // The standings came with the page (ruling 1760): overall, then by Pool.
    page = await openCold(phone, `${base}/t/longsword-cup#standings`);
    const standings = page.locator('#panel-standings');
    for (const table of ['Overall', 'Per pool']) {
      await standings.getByRole('button', { name: table }).click();
      await expect(standings.getByText('Ines Offline'), table).toBeVisible();
      await expect(standings.getByText('This part could not load.')).toHaveCount(0);
    }
    // The Event's own address leads to its home.
    page = await openCold(phone, base);
    await expect(page).toHaveURL(`${publicBase}${base}/home`);
    await expect(page.getByText('The live scores need the network.').first()).toBeVisible();
    await expect(page.locator('[data-live-score]').filter({ visible: true })).toHaveCount(0);
    // The network is back, and he taps on: a live score shows again on the next page.
    await phone.setOffline(false);
    await page
      .locator(`a[href="${base}/tournaments"], a[href="${base}/t/longsword-cup"]`)
      .first()
      .click();
    await expect(banner(page)).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-kept-at');
    for (const path of [`${base}/live`, `${base}/match/${bout.id}`]) {
      page = await openCold(phone, path);
      await expect(noNetwork(page), path).toBeVisible();
      await expect(page.getByText('The live scores need the network.'), path).toBeVisible();
    }
    // A tap on a page he never opened.
    page = await openCold(phone, `${base}/participants`);
    await page.locator(`a[href*="/people/"]`).filter({ visible: true }).first().click();
    await expect(noNetwork(page)).toBeVisible();
    await phone.close();
  });

  test('a team`s page draws itself again on a timer, and loads once with no network', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const phone = await aPhone(browser);
    const path = `/e/${event.slug}/t/team-cup/team/lyon`;
    const first = await phone.newPage();
    await first.goto(`${publicBase}${path}`);
    await waitForKept(first, [path]);
    const page = await openCold(phone, path);
    await expect(banner(page)).toBeVisible();
    let loads = 0;
    page.on('load', () => (loads += 1));
    // The channel is down, so it polls: every 30 seconds, and the page is drawn at most every 10.
    await page.waitForTimeout(35_000);
    expect(loads).toBe(0);
    await expect(page.getByRole('heading', { name: 'Lyon' })).toBeVisible();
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

/** A published Tournament of two Fighters, their Pool bout in play, red ahead 3 to 0. */
async function aBoutInPlay(api: Api): Promise<{ id: string }> {
  const fighters = await ensureRoster(api, event.id, [
    { givenName: 'Ines', familyName: 'Offline' },
    { givenName: 'Leo', familyName: 'Offline' },
  ]);
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${event.id}/tournaments`, {
      data: { name: 'Longsword Cup', slug: 'longsword-cup', weapon: 'longsword', color: 'red' },
    }),
  );
  for (const { id } of fighters)
    await api.ok(
      await api.post(`tournaments/${tournament.id}/registrations`, { data: { personId: id } }),
    );
  await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
  await api.ok(
    await api.post(`tournaments/${tournament.id}/generate-pools`, { data: { poolCount: 1 } }),
  );
  const [pool] = await api.json<{ matches: { id: string }[] }[]>(
    await api.get(`tournaments/${tournament.id}/pools-with-matches`),
  );
  const match = pool!.matches[0];
  // On a piste: "Live now" tells of the pistes.
  const lice = await api.json<{ id: string }>(
    await api.post(`events/${event.id}/lices`, { data: { name: 'Piste 1' } }),
  );
  await api.ok(await api.patch(`matches/${match!.id}/schedule`, { data: { liceId: lice.id } }));
  await openForScoring(api, match!.id);
  await api.ok(
    await api.post(`matches/${match!.id}/exchanges`, {
      data: {
        clientUuid: randomUUID(),
        sequence: 1,
        type: 'clean',
        occurredAt: new Date().toISOString(),
        clockTimeMs: 4_000,
        firstStrikerColor: 'red',
        firstStrikeValue: 3,
      },
    }),
  );
  return match!;
}

/** A published team Tournament with one team, Lyon. */
async function aTeam(api: Api) {
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${event.id}/tournaments`, {
      data: {
        name: 'Team Cup',
        slug: 'team-cup',
        weapon: 'longsword',
        color: 'blue',
        entrantKind: 'team',
        teamDefaultSize: 3,
      },
    }),
  );
  await api.ok(
    await api.post(`tournaments/${tournament.id}/teams`, { data: { name: 'Lyon', seed: 1 } }),
  );
  await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
}
