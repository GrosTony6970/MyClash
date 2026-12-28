/**
 * A replay that stands still: the board holds a score of the past, and a second button brings the result
 * back. The page is drawn on the SERVER (`scripts/e2e-server-api-stub-replay.mjs`).
 */
import { expect, test, type Page } from '@playwright/test';
import {
  beats,
  line,
  openBout,
  openOnClock,
  pause,
  PHONE,
  picture,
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
const back = (page: Page) => page.getByRole('button', { name: 'Back to the result', exact: true });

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
    test(`${locale}, ${width} px: it comes and goes, and nothing moves, beside a third button too`, async ({
      page,
      context,
    }) => {
      const words = WORDS[locale];
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await context.addCookies([{ name: 'mc_locale', value: locale, url: PUBLIC }]);
      await page.setViewportSize({ width, height: 844 });
      await stubPublicApi(page);
      await page.goto(`${PUBLIC}/e/test-event/match/bout-comeback`);
      await waitForPageMain(page);
      await expect(button(words.play)).toBeVisible();

      const comesAndGoes = async () => {
        await button(words.play).scrollIntoViewIfNeeded();
        const still = await places(page);
        const first = (await button(words.play).boundingBox())!;
        await expect(button(words.back)).toHaveCount(0);
        await button(words.play).click();
        await expect(button(words.back)).toHaveCount(0);
        expect(await places(page)).toEqual(still);
        await button(words.pause).click();
        await expect(button(words.back)).toBeVisible();
        expect(await places(page)).toEqual(still);
        const own = (await button(words.back).boundingBox())!;
        expect(Math.min(own.width, own.height)).toBeGreaterThanOrEqual(44);
        expect(own.x + own.width).toBeLessThanOrEqual(width - 16);
        expect(await button(words.play).boundingBox()).toEqual(first);
        await button(words.back).click();
        await expect(button(words.back)).toHaveCount(0);
        expect(await places(page)).toEqual(still);
        return { oneRow: own.y === first.y };
      };
      expect(await comesAndGoes()).toEqual({ oneRow: true });

      // The picture's button stands between the two, with its longest words: on a phone the last one has a line
      // of its own, and on a computer the three stand in one.
      await button(words.play).evaluate((one, name) => {
        const third = one.nextElementSibling!.cloneNode() as HTMLElement;
        third.classList.remove('invisible');
        third.textContent = name;
        one.after(third);
      }, words.picture);
      expect(await comesAndGoes()).toEqual({ oneRow: width > 390 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    });

test('with the keyboard: it is reached after Play while it stands, and leaves the focus on Play', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openOnClock(page, 'bout-comeback');
  const before = await picture(page);
  // Not there: the keyboard goes from Play to the next thing of the page.
  await play(page).focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('main :focus')).toHaveCount(0);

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
  const summary = /^1 lead changes/u;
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
