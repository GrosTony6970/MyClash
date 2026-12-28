/**
 * The picture of a finished bout, as a real browser makes it and sends it (rulings 1952, 1953, 1963, 1969; the design's
 * tests 11, 13 and 14). What it says is `lib/replay/bout-face.test.ts`, and its races are the page's own tests.
 *
 * The page is drawn on the SERVER: `scripts/e2e-server-api-stub-replay.mjs` holds the bouts.
 */
import { expect, test, type Page } from '@playwright/test';
import { back, browserWith, PHONE, pictureButton, play } from './bout-replay-page';
import {
  collectPageIssues,
  expectNoCriticalAxeViolations,
  expectNoPageIssues,
  stubPublicApi,
  waitForPageMain,
} from './helpers';
import { PUBLIC } from './public-pages-stub';

async function openBout(page: Page, id: string) {
  await stubPublicApi(page);
  await page.goto(`${PUBLIC}/e/test-event/match/${id}`);
  await waitForPageMain(page);
}

/** The files that the page gave to the share window: their size, and the colour of their first corner. */
const sharedPictures = (page: Page) =>
  page.evaluate(async () => {
    const { shared } = Reflect.get(globalThis, 'seen') as { shared: ShareData[] };
    return Promise.all(
      shared.map(async ({ files = [], ...beside }) => {
        const [file] = files;
        const picture = await createImageBitmap(file!);
        const canvas = new OffscreenCanvas(picture.width, picture.height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(picture, 0, 0);
        return {
          beside,
          files: files.map(({ name, type }) => `${name} ${type}`),
          size: [picture.width, picture.height],
          ground: [...ctx.getImageData(8, 8, 1, 1).data].slice(0, 3).join(),
        };
      }),
    );
  });
const token = (page: Page, name: string) =>
  page.evaluate((property) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(property).trim();
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
  }, name);

for (const [locale, words] of [
  ['en', 'Share the picture'],
  ['fr', 'Partager l’image'],
] as const)
  test(`${locale}: one press opens the share window with one picture, and the server’s page agrees with the browser’s`, async ({
    page,
    context,
  }) => {
    const issues = collectPageIssues(page);
    await page.setViewportSize(PHONE);
    await browserWith(page, 'opens');
    await context.addCookies([{ name: 'mc_locale', value: locale, url: PUBLIC }]);
    // The server does not know what this browser does with a file: its button keeps a place, and is not seen.
    const sent = await context.request.get(`${PUBLIC}/e/test-event/match/bout-comeback`);
    const [button] = /<button[^>]*share-picture[^>]*>/u.exec(await sent.text()) ?? [];
    expect(button).toMatch(/\binvisible\b/u);
    await openBout(page, 'bout-comeback');
    await pictureButton(page).scrollIntoViewIfNeeded();
    await expect(pictureButton(page)).toHaveText(words);
    await expect(pictureButton(page)).toBeEnabled({ timeout: 20_000 });
    const box = (await pictureButton(page).boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await expectNoCriticalAxeViolations(page);

    await pictureButton(page).click();
    // A story stands on paper.
    expect(await sharedPictures(page)).toEqual([
      {
        beside: {},
        files: ['myclash-bout.png image/png'],
        size: [1080, 1350],
        ground: await token(page, '--color-background'),
      },
    ]);
    await expectNoPageIssues(issues);
  });

test('a bout given up after its Start has the picture alone, red, with its score', async ({
  page,
}) => {
  await browserWith(page, 'opens');
  await openBout(page, 'bout-given-up');
  await expect(pictureButton(page)).toBeEnabled({ timeout: 20_000 });
  await expect(play(page)).toHaveCount(0);
  await expect(back(page)).toHaveCount(0);
  await pictureButton(page).click();
  const [sent] = await sharedPictures(page);
  expect(sent!.ground).toBe(await token(page, '--color-accent'));
});

test('a browser that shares no file saves it, and says so', async ({ page }) => {
  await browserWith(page, 'none');
  await openBout(page, 'bout-comeback');
  await expect(pictureButton(page)).toHaveText('Save the picture');
  await expect(pictureButton(page)).toBeEnabled({ timeout: 20_000 });
  const download = page.waitForEvent('download');
  await pictureButton(page).click();
  expect((await download).suggestedFilename()).toBe('myclash-bout.png');
  await expect(pictureButton(page)).toHaveText('Saved');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toHaveCount(1);
});

test('nothing is drawn before the button is on the screen', async ({ page }) => {
  const drawn: string[] = [];
  await page.setViewportSize({ width: 390, height: 300 });
  await page.exposeFunction('drew', (what: string) => void drawn.push(what));
  await page.addInitScript(() => {
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      (window as unknown as { drew: (what: string) => void }).drew(`${this.width}x${this.height}`);
      return toBlob.apply(this, args);
    };
  });
  await browserWith(page, 'opens');
  await openBout(page, 'bout-comeback');
  await expect(pictureButton(page)).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(drawn).toEqual([]);
  await expect(pictureButton(page)).toBeDisabled();
  await pictureButton(page).scrollIntoViewIfNeeded();
  await expect(pictureButton(page)).toBeEnabled({ timeout: 20_000 });
  expect(drawn).toEqual(['1080x1350']);
});

test('a bout that does not play and whose picture cannot be made: the button goes away, and the list under it stands still', async ({
  page,
}) => {
  // The phone gives no file, and only once the story says so.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.toBlob = (done) => {
      Object.assign(window, { giveNoFile: () => done(null) });
    };
  });
  await browserWith(page, 'opens');
  await openBout(page, 'bout-given-up');
  await pictureButton(page).scrollIntoViewIfNeeded();
  await expect(pictureButton(page)).toBeVisible();
  await page.waitForFunction(() => 'giveNoFile' in window);
  const top = async () => (await page.locator('li[data-event-number]').first().boundingBox())!.y;
  const before = await top();
  await page.evaluate(() => (window as unknown as { giveNoFile: () => void }).giveNoFile());
  await expect(pictureButton(page)).toHaveCount(0);
  expect(await top()).toBe(before);
});

test('with its fonts refused the button goes away, and Play stays', async ({ page }) => {
  await page.route('**/*.woff2', (route) => route.fulfill({ status: 503 }));
  await browserWith(page, 'opens');
  await openBout(page, 'bout-comeback');
  await play(page).scrollIntoViewIfNeeded();
  await expect(pictureButton(page)).toHaveCount(0, { timeout: 20_000 });
  await play(page).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(back(page)).toBeVisible();
});
