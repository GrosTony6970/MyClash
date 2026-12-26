import { test, expect, type Page } from '@playwright/test';
import { apiFor } from './_api';
import { runContext } from './_context';
import { publicBase } from './_fighters';

/**
 * Anna, an organiser, logs out on the club's laptop while the wifi is down. Only the server's answer takes her
 * login out of the browser, so it stays; she closes the window. Later, on a good network, somebody opens one of
 * our apps there. One login serves every app of the domain: whichever is opened first ends hers, and shows
 * nothing of hers.
 *
 * It leaves the suite's own organiser signed in: a log out takes the cookies out of this browser only.
 */
const staffOf = (baseURL: string | undefined) =>
  (process.env.E2E_STAFF_URL ?? `${baseURL}/staff`).replace(/\/$/, '');
const APPS: { app: string; door: (baseURL: string | undefined) => string }[] = [
  { app: 'the public app', door: () => `${publicBase}/me` },
  { app: 'the organisers` app', door: () => '/dashboard' },
  { app: 'the staff app', door: (baseURL) => `${staffOf(baseURL)}/` },
];

for (const { app, door } of APPS)
  test(`an organiser logs out with no network: ${app}, opened next, is nobody\`s`, async ({
    context,
    page,
    baseURL,
  }) => {
    const cookies = async (start: string) =>
      (await context.cookies()).filter(({ name }) => name.startsWith(start)).length;
    await page.goto('/dashboard');
    await page.waitForURL(/\/org\//);
    // Drawn by the server, the button hears a tap only once the page is live.
    await page.waitForLoadState('networkidle');
    const logOut = page.getByRole('button', { name: /^Log out of/ }).first();
    await expect(logOut).toBeVisible({ timeout: 20_000 });
    expect(await cookies('sb-')).toBe(2);

    await context.setOffline(true);
    await logOut.click();
    await expect.poll(() => cookies('mc_signed_out')).toBe(1);
    expect(await cookies('sb-'), 'only the server takes her login out').toBe(2);
    await page.close();

    await context.setOffline(false);
    const later = await context.newPage();
    await later.goto(door(baseURL));
    await later.waitForURL(/\/login/, { timeout: 20_000 });
    await expect.poll(() => cookies('sb-')).toBe(0);
    expect(await cookies('mc_signed_out')).toBe(0);
  });

const PIN = '481902';

/** Signs in on the staff app by the link the organiser hands out; the desk's screen opens. */
async function typePin(page: Page, staff: string, username: string) {
  const event = encodeURIComponent(runContext().eventSlug);
  await page.goto(`${staff}/login?event=${event}&u=${username}`);
  await expect(page.locator('#staffUsername')).toHaveValue(username, { timeout: 30_000 });
  await page.fill('#staffPin', PIN);
  await page.locator('form:has(#staffPin) button[type="submit"]').click();
  await page.waitForURL('**/desk', { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Log out', exact: true })).toBeVisible();
}

// A volunteer's session is of the tablet, with no account: only the staff app ends it.
test('a volunteer logs out of a PIN session with no network: the staff app, opened next, is nobody`s', async ({
  browser,
  request,
  baseURL,
}) => {
  const username = `desk${Date.now().toString(36)}`.slice(0, 20);
  const api = apiFor(request);
  await api.ok(
    await api.post(`events/${runContext().eventId}/staff-accounts`, {
      data: { displayName: 'Desk with no network', username, pin: PIN, role: 'checkin' },
    }),
  );
  const staff = staffOf(baseURL);
  const tablet = await browser.newContext({
    storageState: undefined,
    ignoreHTTPSErrors: true,
    locale: 'en-US',
  });
  const cookies = async () =>
    (await tablet.cookies()).map(({ name }) => name).filter((name) => name.startsWith('mc_staff'));
  const page = await tablet.newPage();
  await typePin(page, staff, username);

  await tablet.setOffline(true);
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await page.getByRole('button', { name: 'Log out?', exact: true }).click();
  await expect.poll(async () => (await cookies()).sort()).toEqual(['mc_staff', 'mc_staff_left']);
  await page.close();

  await tablet.setOffline(false);
  const later = await tablet.newPage();
  await later.goto(`${staff}/`);
  await later.waitForURL('**/login', { timeout: 20_000 });
  await expect.poll(cookies).toEqual([]);

  // The next volunteer signs in, and stays.
  await typePin(later, staff, username);
  await later.reload();
  await expect(later.getByRole('button', { name: 'Log out', exact: true })).toBeVisible();
  expect(await cookies()).toEqual(['mc_staff']);
  await tablet.close();
});
