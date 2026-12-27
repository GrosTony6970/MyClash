/**
 * The Fighter's short text on the big screen, and the organiser who hides it (ruling 1825). The hall sees
 * only a text that the TV asked for after the table's first press, and one that is hidden while it is on
 * the screen goes with nobody pressing.
 *
 * The API is stubbed (`tv-stub.ts`, `tv-presentation-stub.ts`).
 */
import { expect, test, type Page } from '@playwright/test';
import { movementsEnded } from './helpers';
import { ADA, MARY, openOnFinal, press, SAYS, stage } from './tv-presentation-stub';

const RUDE = 'My opponent fights like a wet towel.';
const withText = (text: string | null) => ({ ...SAYS, red: { ...ADA, text } });

test.use({ viewport: { width: 1920, height: 1080 } });

/** The answers to the presentation's read wait until the story lets them land. */
async function holdAnswers(page: Page, json: object) {
  let land: () => void = () => {};
  const landed = new Promise<void>((done) => (land = done));
  await page.route('**/matches/m-1/presentation', async (route) => {
    await landed;
    await route.fulfill({ json });
  });
  return () => land();
}

/** From now on: how many movements start in the presentation. */
const countMovements = (page: Page) =>
  page.evaluate(() => {
    const counted = window as unknown as { __started: number };
    counted.__started = 0;
    for (const name of ['animationstart', 'transitionrun'] as const) {
      document.addEventListener(name, () => (counted.__started += 1));
    }
  });
const movements = (page: Page) =>
  page.evaluate(() => (window as unknown as { __started: number }).__started);

// The TV read the rude text when the semi-final ended. The organiser hid it, and the table presents.
test('a text that was hidden before the first press never comes on the screen', async ({
  page,
}) => {
  const read = page.waitForResponse('**/matches/m-1/presentation');
  const tv = await openOnFinal(page, { presentation: withText(RUDE) });
  await read;
  await page.evaluate((rude) => {
    const seen = window as unknown as { __rude: boolean };
    seen.__rude = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes(rude)) seen.__rude = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, RUDE);

  const land = await holdAnswers(page, withText(null));
  await press(page, tv, 1);
  await expect(stage(page)).toContainText('Lovelace');
  await expect(stage(page).getByText('#112')).toBeVisible();
  await expect(stage(page)).not.toContainText(RUDE);
  await movementsEnded(page);
  const landed = page.waitForResponse('**/matches/m-1/presentation');
  land();
  await landed;
  await press(page, tv, 2);
  await expect(stage(page)).toContainText(MARY.text);
  expect(await page.evaluate(() => (window as unknown as { __rude: boolean }).__rude)).toBe(false);
});

test('a text that is hidden while the hall reads it goes with no press, and nothing plays again', async ({
  page,
}) => {
  const tv = await openOnFinal(page, { presentation: withText(RUDE) });
  await press(page, tv, 1);
  await expect(stage(page)).toContainText(RUDE);
  await movementsEnded(page);
  await countMovements(page);

  tv.presentation = withText(null);
  await expect(stage(page)).not.toContainText(RUDE, { timeout: 12_000 });
  await expect(stage(page).getByText('#112')).toBeVisible();

  // And one that the organiser writes comes in its turn, as still.
  tv.presentation = withText('Champion of Lyon.');
  await expect(stage(page)).toContainText('Champion of Lyon.', { timeout: 12_000 });
  expect(await movements(page)).toBe(0);
});

test('a text that comes when the numbers are read does not move them', async ({ page }) => {
  const tv = await openOnFinal(page);
  const land = await holdAnswers(page, SAYS);
  await press(page, tv, 1);
  await movementsEnded(page);
  const rank = stage(page).getByText('#112');
  const before = await rank.boundingBox();

  land();
  const text = stage(page).getByText(ADA.text);
  await expect(text).toBeVisible();
  await movementsEnded(page);
  expect(await rank.boundingBox()).toEqual(before);
  const place = (await text.boundingBox())!;
  expect(place.y).toBeGreaterThan(before!.y + before!.height);
  expect(place.y + place.height).toBeLessThan(1080);

  // At the next step the text is there before the numbers, in its own place.
  await press(page, tv, 2);
  await press(page, tv, 1);
  expect((await text.boundingBox())!.y).toBeLessThan((await rank.boundingBox())!.y);
});
