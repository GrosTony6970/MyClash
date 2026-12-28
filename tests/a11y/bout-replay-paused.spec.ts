/**
 * A replay that stands still: the board holds a score of the past, and a button brings the result back. It takes the
 * place of the picture's button meanwhile, so the row holds two and never three. The page is drawn on the SERVER (`scripts/e2e-server-api-stub-replay.mjs`).
 */
import { expect, test, type Page } from '@playwright/test';
import {
  back,
  beats,
  browserWith,
  hit,
  line,
  openBout,
  openOnClock,
  pause,
  PHONE,
  picture,
  pictureButton,
  play,
} from './bout-replay-page';
import { expectNoCriticalAxeViolations, stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

const WORDS = {
  en: { play: 'Play', pause: 'Pause', back: 'Back to the result', picture: 'Save the picture' },
  fr: {
    play: 'Lecture',
    pause: 'Pause',
    back: 'Revenir au résultat',
    picture: 'Enregistrer l’image',
  },
} as const;

/** The top of what stands around the buttons, the page's height and its scroll. */
const places = (page: Page) =>
  page.evaluate(() => {
    const top = (one: Element | null) =>
      Math.round(one!.getBoundingClientRect().top + window.scrollY);
    const main = document.querySelector('main')!;
    return [
      ...['.motion-numeral', 'svg[role="img"]', 'li[data-event-number]'].map((what) =>
        top(main.querySelector(what)),
      ),
      document.documentElement.scrollHeight,
      Math.round(window.scrollY),
    ];
  });

for (const locale of ['en', 'fr'] as const)
  for (const width of [390, 1280])
    test(`${locale}, ${width} px: it takes the place of the picture’s button and gives it back, in one row, and nothing moves`, async ({
      page,
      context,
    }) => {
      const words = WORDS[locale];
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await context.addCookies([{ name: 'mc_locale', value: locale, url: PUBLIC }]);
      await page.setViewportSize({ width, height: 844 });
      // "Save the picture": the longest words of that button.
      await browserWith(page, 'none');
      await stubPublicApi(page);
      await page.goto(`${PUBLIC}/e/test-event/match/bout-comeback`);
      await waitForPageMain(page);
      await button(words.play).scrollIntoViewIfNeeded();
      await expect(button(words.picture)).toBeEnabled({ timeout: 20_000 });

      const row = async (second: string) => {
        const [one, other] = [button(words.play).or(button(words.pause)), button(second)];
        const [left, right] = [(await one.boundingBox())!, (await other.boundingBox())!];
        expect(right.y).toBe(left.y);
        expect(right.x).toBeGreaterThan(left.x + left.width);
        expect(right.x + right.width).toBeLessThanOrEqual(width - 16);
        expect(Math.min(right.width, right.height)).toBeGreaterThanOrEqual(44);
        return { left, x: right.x };
      };
      const still = await places(page);
      const first = await row(words.picture);
      await expect(button(words.back)).toHaveCount(0);

      await button(words.play).click();
      expect(await row(words.picture)).toEqual(first);
      await expect(button(words.back)).toHaveCount(0);
      expect(await places(page)).toEqual(still);

      await button(words.pause).click();
      expect(await row(words.back)).toEqual(first);
      await expect(button(words.picture)).toHaveCount(0);
      expect(await places(page)).toEqual(still);

      await button(words.back).click();
      expect(await row(words.picture)).toEqual(first);
      await expect(button(words.back)).toHaveCount(0);
      await expect(button(words.picture)).toBeEnabled();
      expect(await places(page)).toEqual(still);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    });

test('a series of duels on a phone: a score of the past and its way back are on one screen, and the lit hit is outlined where it stood', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openBout(page, 'bout-of-duels');
  const words = async () => (await hit(page, 1).locator('span').first().boundingBox())!;
  const before = await words();
  await play(page).click();
  await expect.poll(async () => (await picture(page)).lit).toBe(1);
  await pause(page).click();
  const [score, button] = [
    (await page.locator('.motion-numeral').first().boundingBox())!,
    (await back(page).boundingBox())!,
  ];
  // "Who scored" stood between the two: they were 1,286 px apart with five duels (ruling 1983).
  expect(button.y + button.height - score.y).toBeLessThan(PHONE.height - 150);
  const scored = (await page.getByRole('heading', { name: 'Who scored' }).boundingBox())!;
  expect(scored.y).toBeGreaterThan(button.y);

  expect((await picture(page)).lit).toBe(1);
  expect(await words()).toEqual(before);
  const edge = await hit(page, 1).evaluate((row) => getComputedStyle(row).boxShadow);
  expect(edge).toMatch(/2px inset/u);
  await expectNoCriticalAxeViolations(page);
});

test('with the keyboard: it is reached after Play while it stands, and leaves the focus on Play', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openOnClock(page, 'bout-comeback');
  const before = await picture(page);
  // Not there: the keyboard goes from Play to the picture's button.
  await expect(pictureButton(page)).toBeEnabled({ timeout: 20_000 });
  await play(page).focus();
  await page.keyboard.press('Tab');
  await expect(pictureButton(page)).toBeFocused();

  await play(page).focus();
  await page.keyboard.press('Enter');
  await beats(page, 4);
  await page.keyboard.press('Enter');
  expect(await picture(page)).toMatchObject({ board: '1–5', button: 'Play' });
  await page.keyboard.press('Tab');
  await expect(back(page)).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await picture(page)).toEqual(before);
  await expect(play(page)).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: /\S/u })).toHaveText(
    'End of the replay: Léa Fontaine 7, Marc Petit 6',
  );
  await beats(page, 5);
  expect(await picture(page)).toEqual(before);
});

test('with the keyboard on the picture’s button, a share window that hides the page leaves the focus on Play', async ({
  page,
}) => {
  await browserWith(page, 'opens');
  await openBout(page, 'bout-comeback');
  await expect(pictureButton(page)).toBeEnabled({ timeout: 20_000 });
  await play(page).click();
  await pictureButton(page).focus();
  await page.keyboard.press('Enter');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(back(page)).toBeVisible();
  // Longer than a paint: a browser takes the focus of a button that is no more seen a moment later.
  await page.waitForTimeout(300);
  await expect(play(page)).toBeFocused();
});

/** Each change of the words under the line, with its voice at that very moment. */
const listen = (page: Page) =>
  line(page).evaluate((svg) => {
    const sentence = svg.nextElementSibling!;
    const heard: [string | null, string | null][] = [];
    (window as unknown as { __heard: typeof heard }).__heard = heard;
    new MutationObserver((changes) => {
      if (changes.some(({ type }) => type !== 'attributes'))
        heard.push([sentence.textContent, sentence.getAttribute('aria-live')]);
    }).observe(sentence, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
    });
  });
const heard = (page: Page) =>
  page.evaluate(() => (window as unknown as { __heard: [string, string][] }).__heard);

test('a screen reader: at the end, and at the way back, the result is said and the summary is not', async ({
  page,
}) => {
  await openOnClock(page, 'bout-comeback');
  await listen(page);
  await play(page).click();
  await beats(page, 11);
  await expect(play(page)).toBeVisible();
  const summary = /^Lead changes: 1 ·/u;
  expect((await heard(page)).at(-1)).toEqual([expect.stringMatching(summary), 'off']);
  // From now on a hit that the reader goes to is said again.
  await expect(page.locator('main p[aria-live="polite"]')).toHaveText(summary);

  await play(page).click();
  await beats(page, 2);
  await pause(page).click();
  await back(page).click();
  expect((await heard(page)).at(-1)).toEqual([expect.stringMatching(summary), 'off']);
  await expect(page.locator('main p[aria-live="polite"]')).toHaveText(summary);
});

test('the accessibility checks pass while it stands', async ({ page }) => {
  await openBout(page, 'bout-of-duels');
  await play(page).click();
  await pause(page).click();
  await expect(back(page)).toBeVisible();
  await expectNoCriticalAxeViolations(page);
});
