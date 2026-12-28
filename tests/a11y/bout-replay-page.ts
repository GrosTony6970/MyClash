/** The page of a finished bout that plays again, for its stories: what a reader sees, and the clock. */
import { expect, type Page } from '@playwright/test';
import { stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

export { browserWith } from './recap-stub';

export const PHONE = { width: 390, height: 844 };
const BEAT = 800;

export const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
export const back = (page: Page) =>
  page.getByRole('button', { name: 'Back to the result', exact: true });
export const pictureButton = (page: Page) => page.getByTestId('share-picture');
export const pause = (page: Page) => page.getByRole('button', { name: 'Pause', exact: true });
export const line = (page: Page) => page.getByRole('img', { name: /^Running score of/u });
export const hit = (page: Page, number: number) =>
  page.locator(`li[data-event-number="${number}"]`);

export async function openBout(page: Page, id: string) {
  await stubPublicApi(page);
  await page.goto(`${PUBLIC}/e/test-event/match/${id}`);
  await waitForPageMain(page);
  await expect(play(page)).toBeVisible();
}

/** On a clock that the story moves: `beats` makes the replay go on. */
export async function openOnClock(page: Page, id: string) {
  await page.clock.install({ time: new Date('2026-12-28T10:00:00Z') });
  await openBout(page, id);
  await page.clock.pauseAt(new Date('2026-12-28T11:00:00Z'));
}
/** One at a time: React draws each step, and only then is the next timer set. */
export async function beats(page: Page, count: number) {
  for (let left = count; left > 0; left -= 1) {
    await page.clock.runFor(Math.min(left, 1) * BEAT);
    await page.evaluate(async () => {
      for (const _ of [1, 2, 3])
        await new Promise((done) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = done;
          port2.postMessage(0);
        });
    });
  }
}

/** The board, the line's own score, the hit that is lit, and what the button says: one read. */
export const picture = (page: Page) =>
  page.evaluate(() => {
    const svg = document.querySelector('main svg[role="img"]');
    const numerals = [...document.querySelectorAll('main .motion-numeral')];
    return {
      board: numerals.map((one) => one.textContent).join('–'),
      line: svg?.previousElementSibling?.lastElementChild?.textContent?.replace(':', '–'),
      lit: Number(
        document
          .querySelector('li[data-event-number].bg-background')
          ?.getAttribute('data-event-number') ?? 0,
      ),
      button: [...document.querySelectorAll('main button')]
        .map((one) => one.textContent)
        .find((word) => word === 'Play' || word === 'Pause'),
    };
  });
