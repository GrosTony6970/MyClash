import { expect, type Browser, type Page } from '@playwright/test';

/**
 * What a blind line-up (slice 5) shows and sends, for `57-team-blind-lineup.spec.ts`: the hall TV
 * and the public bout page, opened with no login, the pad's own requests, and what the pad's page
 * and store hold. Deliberately free of workspace-package imports, like its siblings.
 */

/** The deployed web-public host, as in `52`, `55` and `56`: it serves the TV's display page too. */
const publicBase = (process.env.E2E_PUBLIC_URL ?? 'https://app.myclash.fr').replace(/\/$/, '');

/** Well above the TV's 10-second fallback poll. */
export const LIVE = { timeout: 20_000 };

/** The TV's "next: Anna Lu…" (EN) or "ensuite : Anna Lu…" (FR). */
export const NEXT = (who: string) => new RegExp(`^(next|ensuite)\\s?: ${who}\\s`);

/**
 * The bout's TV, with no login, in its own context, at 1080p, ready once its live channel listens
 * ("Subscribed to PostgreSQL" on the TV's topic), as `56` opens it.
 */
export async function openTv(browser: Browser, eventSlug: string, matchId: string) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: undefined,
    viewport: { width: 1920, height: 1080 },
  });
  const tv = await context.newPage();
  let listening = false;
  tv.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const frame = String(payload);
      if (frame.includes(`match:${matchId}:display`) && frame.includes('Subscribed to PostgreSQL'))
        listening = true;
    }),
  );
  await tv.goto(`${publicBase}/e/${eventSlug}/match/${matchId}/display`, {
    waitUntil: 'domcontentloaded',
  });
  await expect.poll(() => listening, { message: 'the TV’s channel listens', ...LIVE }).toBe(true);
  return { context, tv };
}

/** The pair under the TV's clock: Lyon's line, then Paris's. */
export const expectTvPair = (tv: Page) =>
  expect(tv.getByTestId('tv-order'), 'the TV shows the pair').toHaveText(
    [/Chloé.*Anna.*Dan/, /Zoé.*Xavier.*Yann/],
    LIVE,
  );

/**
 * The public bout page, with no login, in its own context. `storageState: undefined` is not
 * redundant: the config gives every context the organiser's session (`52`).
 */
export async function openPublic(browser: Browser, eventSlug: string, matchId: string) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, storageState: undefined });
  const viewer = await context.newPage();
  await viewer.goto(`${publicBase}/e/${eventSlug}/match/${matchId}`, {
    waitUntil: 'domcontentloaded',
  });
  return { context, viewer };
}

export interface Sent {
  method: string;
  url: string;
  body: string;
}

/** Every request the page makes from now on, with its body. */
export function watchRequests(page: Page): Sent[] {
  const seen: Sent[] = [];
  page.on('request', (request) => {
    seen.push({ method: request.method(), url: request.url(), body: request.postData() ?? '' });
  });
  return seen;
}

/** No request's URL or body holds any of `words` (Call 26: the requests that still go carry none). */
export function expectNoneCarries(sent: Sent[], words: string[]): void {
  for (const one of sent) {
    for (const word of words)
      expect(`${one.url} ${one.body}`, `${one.method} ${one.url}`).not.toContain(word);
  }
}

/** The words of `words` that the open dialog's markup holds: its text and every attribute. */
export const dialogHolds = (page: Page, words: string[]) =>
  page
    .getByRole('dialog')
    .evaluate((dialog, all) => all.filter((word) => dialog.outerHTML.includes(word)), words);

/** Any element of the page whose text holds Chloé, then Anna, then Dan: Lyon's declared Order. */
export const sequenceShown = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('body *')].some((element) => {
      const text = element.textContent ?? '';
      const chloe = text.indexOf('Chloé');
      const anna = text.indexOf('Anna', chloe);
      return chloe >= 0 && anna > chloe && text.indexOf('Dan', anna) > anna;
    }),
  );

/** What the tablet keeps of the bout's pair (`reads`, `orders/<id>`): undefined with no row. */
export function keptPair(page: Page, matchId: string): Promise<unknown> {
  return page.evaluate(
    (path) =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open('myclash-staff');
        open.onerror = () => resolve(undefined);
        open.onsuccess = () => {
          const row = open.result.transaction('reads').objectStore('reads').get(path);
          row.onsuccess = () => {
            open.result.close();
            resolve((row.result as { body?: unknown } | undefined)?.body);
          };
        };
      }),
    `orders/${matchId}`,
  );
}
