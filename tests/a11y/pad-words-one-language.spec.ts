/**
 * A page of the pad loads the words of one language, and names the files of both.
 *
 * The service worker keeps at install every static file a page's HTML names (`staticFilesOf`,
 * `public/sw.js`): with no network the tablet has its words through these two names, and through
 * nothing else (hard rule 3). The unit tests draw the provider alone (`src/i18n/pad-words.test.ts`);
 * only the app's own HTML shows that the build names the files as the worker reads them. The worker
 * itself is blocked in this suite (`docs/ARCHITECTURE.md` 10.4).
 */
import { test, expect, type Page } from '@playwright/test';
import { openSignIn, PAD, stubSignIn } from './pad-sign-in-stub';

const SAYS = { en: 'Staff access', fr: 'Accès staff' };
const OTHER = { en: 'fr', fr: 'en' } as const;
/** An address `staticFilesOf` reads: quoted, under `/_next/static/`. */
const NAMED = /"((?:\/staff)?\/_next\/static\/media\/(en|fr)\.[\w-]+\.json)"/g;

const choose = (page: Page, locale: 'en' | 'fr') =>
  page.context().addCookies([{ name: 'mc_locale', value: locale, url: PAD }]);

/** The languages whose words the page asked for, each once. */
function wordsLoaded(page: Page): Set<string> {
  const loaded = new Set<string>();
  page.on('request', (request) => {
    const locale = /\/(en|fr)\.[\w-]+\.json$/.exec(new URL(request.url()).pathname)?.[1];
    if (locale) loaded.add(locale);
  });
  return loaded;
}

for (const locale of ['en', 'fr'] as const) {
  test(`a page in ${locale} loads its own words, and names both files`, async ({ page }) => {
    await stubSignIn(page);
    await choose(page, locale);
    const html = await (await page.request.get(`${PAD}/login`)).text();
    const named = new Map([...html.matchAll(NAMED)].map(([, file, of]) => [of, file!]));
    expect([...named.keys()].sort()).toEqual(['en', 'fr']);
    for (const file of named.values()) {
      expect((await page.request.get(PAD + file)).ok(), file).toBe(true);
    }

    const loaded = wordsLoaded(page);
    await openSignIn(page);
    // The list of Events is read once the page is up: its words are the browser's own.
    await expect(page.getByRole('button', { name: /spring open/i })).toBeVisible();
    await expect(page.getByText(SAYS[locale])).toBeVisible();
    expect([...loaded]).toEqual([locale]);
  });

  // With no network the worker gives the page it kept, in the language of the day it was kept.
  test(`a page kept in ${OTHER[locale]} opens in the ${locale} the tablet chose`, async ({
    page,
  }) => {
    await stubSignIn(page);
    // The server draws the page in the other language; the tablet's choice is this one before the page
    // is up. (Not the page's HTML handed back by `page.route`: Chrome then blocks the dev server's
    // socket, and the page never comes alive.)
    await choose(page, OTHER[locale]);
    await page.addInitScript((chosen) => {
      document.cookie = `mc_locale=${chosen}; path=/`;
    }, locale);
    const drawn = page.waitForResponse((response) => response.url() === `${PAD}/login`);
    await openSignIn(page);
    expect(await (await drawn).text()).toContain(SAYS[OTHER[locale]]);
    await expect(page.getByText(SAYS[locale])).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('body')).not.toContainText('[scoring.');
  });
}
