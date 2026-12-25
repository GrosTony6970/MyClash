import { test, expect } from '@playwright/test';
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
