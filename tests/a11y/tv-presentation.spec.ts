/**
 * The referee presents the two Fighters of a final, and the hall's TV follows the table's presses
 * (rulings 1822 to 1833, 1840, 1845): red alone, blue alone, both around the VS, the comparison. The
 * start of the clock brings the scoreboard back.
 *
 * The API is stubbed (`tv-stub.ts`, `tv-presentation-stub.ts`).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { movementsEnded, stubPublicApi } from './helpers';
import {
  ADA,
  MARY,
  openOnFinal,
  photo,
  press,
  readAgain,
  recordSteps,
  SAYS,
  stage,
  stepsOf,
  stubPhotos,
  WITH_PHOTOS,
  type Step,
} from './tv-presentation-stub';
import {
  BOARD,
  FINAL,
  HALTED,
  IDLE,
  openPisteTv,
  PISTE_TV,
  stubBout,
  type PisteBoard,
} from './tv-stub';

const PHOTOS = ['presentation-photo-blue', 'presentation-photo-red'];
const scoreboard = (page: Page) => page.getByText('Not started', { exact: true });

test.use({ viewport: { width: 1920, height: 1080 } });

test.describe('press by press', () => {
  test('red alone, blue alone, both around the VS, the comparison', async ({ page }) => {
    const tv = await openOnFinal(page);
    await expect(stage(page)).toHaveCount(0);

    await press(page, tv, 1);
    await expect(scoreboard(page)).toHaveCount(0);
    await expect(stage(page)).toContainText('Longsword Open · Final');
    await expect(stage(page)).toContainText('Ada');
    await expect(stage(page)).toContainText('Salle des Trois Lames');
    await expect(stage(page)).toContainText(ADA.text);
    await expect(stage(page).getByText('#112')).toBeVisible();
    await expect(stage(page)).not.toContainText('Somerville');
    await expect(photo(page, 'red')).toBeVisible();
    await expect(photo(page, 'blue')).toBeHidden();

    await press(page, tv, 2);
    await expect(stage(page)).toContainText('Somerville');
    await expect(stage(page)).toContainText(MARY.text);
    await expect(stage(page)).not.toContainText('Lovelace');
    await expect(photo(page, 'red')).toBeHidden();

    await press(page, tv, 3);
    await expect(stage(page)).toContainText('VS');
    await expect(stage(page)).toContainText('Ada Lovelace');
    await expect(stage(page)).toContainText('Mary Somerville');
    await expect(stage(page)).toContainText('They have met 3 times');
    await expect(stage(page)).toContainText('Ada 2 · Mary 1');
    await expect(photo(page, 'red')).toBeVisible();

    await press(page, tv, 4);
    // Each label once: the two numbers stand on its two sides.
    for (const label of [
      'Bouts won in this Tournament',
      'HEMA Ratings rank',
      'Medals',
      'Win rate',
    ]) {
      await expect(stage(page).getByText(label, { exact: true })).toHaveCount(1);
    }
    await expect(stage(page).getByText('68%')).toBeVisible();
    await expect(stage(page).getByText('61%')).toBeVisible();

    await press(page, tv, null);
    await expect(scoreboard(page)).toBeVisible();
  });

  test('the start of the clock brings the scoreboard back, at any step', async ({ page }) => {
    const tv = await openOnFinal(page);
    for (const step of [1, 2, 3, 4] as const) {
      tv.clock = IDLE;
      await press(page, tv, step);
      // The clock is heard first: the bout's own row still says "scheduled", and holds its step.
      tv.clock = HALTED;
      await readAgain(page);
      await expect(stage(page)).toHaveCount(0);
      await expect(page.getByText('Ada Lovelace').first()).toBeVisible();
    }
  });

  // The organiser turned the setting off with the final on the screen.
  test('a bout that can no longer be presented shows its scoreboard', async ({ page }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 2);
    tv.bout = { ...tv.bout, presentable: false };
    await readAgain(page);
    await expect(scoreboard(page)).toBeVisible();
    await expect(stage(page)).toHaveCount(0);
  });

  test('two teams keep their scoreboard', async ({ page }) => {
    const team = { size: 3, members: [] };
    const tv = await openOnFinal(page, {
      bout: { ...WITH_PHOTOS, redTeam: team, blueTeam: team } as typeof WITH_PHOTOS,
      presentation: { shown: false },
    });
    tv.bout = { ...tv.bout, presentationStep: 2 };
    const read = page.waitForResponse('**/matches/m-1/display');
    await readAgain(page);
    await read;
    await expect(scoreboard(page)).toBeVisible();
    await expect(stage(page)).toHaveCount(0);
  });
});

test.describe('what moves', () => {
  test('each press plays its step, and Back is still', async ({ page }) => {
    await recordSteps(page);
    const tv = await openOnFinal(page);
    for (const step of [1, 2, 3, 4, 3, 2, 1] as const) {
      await press(page, tv, step);
      await movementsEnded(page);
    }

    expect(await stepsOf(page)).toEqual([
      { step: '1', plays: ['motion-present-left', 'motion-present-rise'], travels: [] },
      { step: '2', plays: ['motion-present-right', 'motion-present-rise'], travels: [] },
      {
        step: '3',
        plays: [
          'motion-present-blade-left',
          'motion-present-blade-right',
          'motion-present-rise',
          'motion-present-strike',
        ],
        travels: PHOTOS,
      },
      { step: '4', plays: ['motion-present-rise'], travels: PHOTOS },
      { step: '3', plays: [], travels: [] },
      { step: '2', plays: [], travels: [] },
      { step: '1', plays: [], travels: [] },
    ]);
  });

  // React keeps an element only under the same parent. A photo that is made again cannot travel.
  test('the two photos are the same elements from the first step to the last', async ({ page }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 1);
    const held = {
      red: await photo(page, 'red').elementHandle(),
      blue: await photo(page, 'blue').elementHandle(),
    };
    for (const step of [2, 3, 4] as const) {
      await press(page, tv, step);
      for (const color of ['red', 'blue'] as const) {
        const same = await photo(page, color).evaluate((now, was) => now === was, held[color]);
        expect(same, `${color}, step ${step}`).toBe(true);
      }
    }
  });

  test('a step has settled after 1.2 s, and nothing moves any more', async ({ page }) => {
    const tv = await openOnFinal(page);
    for (const step of [1, 2, 3, 4] as const) {
      await press(page, tv, step);
      await page.waitForTimeout(1_250);
      const running = await stage(page).evaluate(
        (el) =>
          document
            .getAnimations()
            .filter((one) => el.contains((one.effect as KeyframeEffect).target))
            .filter((one) => one.playState === 'running').length,
      );
      expect(running, `step ${step}`).toBe(0);
    }
  });

  test('a TV that is loaded again on step 2 shows it, still', async ({ page }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 2);
    await recordSteps(page);
    await page.goto(PISTE_TV);
    await expect(stage(page)).toContainText('Somerville');
    await expect(stage(page).getByText('#164')).toBeVisible();
    expect(await stepsOf(page)).toEqual([{ step: '2', plays: [], travels: [] }]);
  });

  // The piste's TV goes to the bout that is presented (ruling 1840). For the hall it is the start.
  test('a TV that leaves its waiting card for step 1 plays it', async ({ page }) => {
    await recordSteps(page);
    await stubPhotos(page);
    const tv = await openPisteTv(page, {
      board: { ...BOARD, current: null, hiddenFromPublic: true },
      bout: { ...WITH_PHOTOS, presentationStep: 1 },
      clock: IDLE,
      presentation: SAYS,
    });
    await expect(page.getByText(/waiting for next match/i)).toBeVisible();
    await expect.poll(() => tv.reads).toBeGreaterThan(0);

    tv.answer = { ...BOARD, hiddenFromPublic: true };
    await expect(stage(page)).toContainText('Lovelace', { timeout: 10_000 });
    expect(await stepsOf(page)).toEqual([
      { step: '1', plays: ['motion-present-left', 'motion-present-rise'], travels: [] },
    ]);
  });

  test('nothing moves for a person who asked for less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordSteps(page);
    const tv = await openOnFinal(page);
    for (const step of [1, 2, 3, 4] as const) await press(page, tv, step);
    const still = (step: Step) => ({ step: String(step), plays: [], travels: [] });
    expect(await stepsOf(page)).toEqual([still(1), still(2), still(3), still(4)]);
  });
});

test.describe('when something is missing', () => {
  test('a read of the numbers that fails still shows the names, and is asked again', async ({
    page,
  }) => {
    const tv = await openOnFinal(page, { presentation: 500 });
    await press(page, tv, 1);
    await expect(stage(page)).toContainText('Lovelace');
    await expect(stage(page)).toContainText('Salle des Trois Lames');
    await expect(photo(page, 'red').locator('img')).toBeVisible();
    await expect(stage(page)).not.toContainText('#112');
    const name = stage(page).getByText('Lovelace', { exact: true });
    await movementsEnded(page);
    const before = await name.boundingBox();

    tv.presentation = SAYS;
    await expect(stage(page).getByText('#112')).toBeVisible({ timeout: 8_000 });
    // What the hall was reading did not move for it.
    expect(await name.boundingBox()).toEqual(before);
  });

  test('a read of the bout that fails leaves step 2 on the screen, and the next one goes on', async ({
    page,
  }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 2);
    tv.displayFails = 500;
    const failed = page.waitForResponse(
      (answer) => answer.url().endsWith('/m-1/display') && answer.status() === 500,
    );
    await readAgain(page);
    await failed;
    // Long enough for the error's own screen to have taken the place.
    await page.waitForTimeout(500);
    await expect(stage(page)).toHaveAttribute('data-step', '2');
    await expect(stage(page)).toContainText('Somerville');
    await expect(stage(page)).toContainText('Not updating');

    tv.displayFails = undefined;
    await press(page, tv, 3);
    await expect(stage(page)).toContainText('VS');
    await expect(stage(page)).not.toContainText('Not updating');
  });

  // The organiser hides the Tournament: the public may not see this bout any more.
  test('a bout that is refused leaves the screen at once, with its photo and its text', async ({
    page,
  }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 2);
    await expect(stage(page)).toContainText(MARY.text);
    tv.displayFails = 404;
    await readAgain(page);
    await expect(stage(page)).toHaveCount(0);
    await expect(page.getByText('Somerville')).toHaveCount(0);
    await expect(page.locator('img[src^="/photo-"]')).toHaveCount(0);
    await expect(page.getByText(/404/)).toBeVisible();
  });

  // The clock is another request than the bout. It alone says that the table pressed Start.
  test('the start of the clock ends the step, also when the read of the bout fails', async ({
    page,
  }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 2);
    tv.displayFails = 500;
    tv.clock = {
      status: 'running',
      activeMs: 0,
      runningFrom: new Date().toISOString(),
      events: [],
    };
    await readAgain(page);
    await expect(stage(page)).toHaveCount(0);

    // The bout answers again: its scoreboard is back.
    tv.displayFails = undefined;
    tv.bout = { ...tv.bout, status: 'running', presentationStep: null };
    await readAgain(page);
    await expect(page.getByText('Mary Somerville').first()).toBeVisible();
    await expect(stage(page)).toHaveCount(0);
  });

  test('a photo that is lost shows the initials, at every step', async ({ page }) => {
    await stubPhotos(page);
    const tv = await openOnFinal(page);
    await page.route('**/photo-ada.svg', (route) => route.fulfill({ status: 404 }));
    // An address the browser has not kept: the first one can be in its cache.
    tv.bout = { ...tv.bout, redFighterPhotoUrl: '/photo-ada.svg?lost' };
    await page.route('**/photo-ada.svg?lost', (route) => route.fulfill({ status: 404 }));
    await press(page, tv, 1);
    await expect(photo(page, 'red')).toHaveText('AL');
    await press(page, tv, 3);
    await expect(photo(page, 'red')).toHaveText('AL');
    await expect(photo(page, 'blue').locator('img')).toBeVisible();
  });

  // The semi-final is corrected while the final is presented: never the new name over old numbers.
  test('a side that is corrected has the new name, and not the old numbers', async ({ page }) => {
    const tv = await openOnFinal(page);
    await press(page, tv, 1);
    await expect(stage(page).getByText('#112')).toBeVisible();

    // The new Fighter's numbers take their time.
    let land: () => void = () => {};
    const landed = new Promise<void>((done) => (land = done));
    const GRACE = { ...ADA, givenName: 'Grace', familyName: 'Hopper', text: null, hemaRank: 9 };
    await page.route('**/matches/m-1/presentation', async (route) => {
      await landed;
      await route.fulfill({ json: { ...SAYS, red: GRACE, met: null } });
    });
    tv.bout = { ...tv.bout, redSideId: 'reg-grace', redFighterName: 'Grace Hopper' };
    await readAgain(page);

    await expect(stage(page)).toContainText('Hopper');
    await expect(stage(page)).not.toContainText('#112');
    await expect(stage(page)).not.toContainText(ADA.text);
    land();
    await expect(stage(page).getByText('#9')).toBeVisible();
  });
});

/** No contrast finding, and axe did read this many texts on the plain stage. */
async function expectReadable(page: Page, step: Step, texts: number) {
  await movementsEnded(page);
  const results = await new AxeBuilder({ page })
    .include('[data-testid="presentation"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const failing = results.violations.filter(
    ({ impact, id }) => impact === 'critical' || id === 'color-contrast',
  );
  expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
  const read = results.passes.find((pass) => pass.id === 'color-contrast')?.nodes.length ?? 0;
  expect(read, `step ${step}`).toBeGreaterThanOrEqual(texts);
}

test('axe: the four steps read on the stage, with the initials in the sides colours', async ({
  page,
}) => {
  const bout = { ...FINAL, redFighterPhotoUrl: null, blueFighterPhotoUrl: null };
  const tv: PisteBoard = await openOnFinal(page, { bout } as never);
  // On the first two steps axe cannot measure over the wash, a gradient: it reads the initials, the
  // weakest ink there. The words over the wash are the white of steps 3 and 4 on a colour as dark.
  for (const [step, texts] of [
    [1, 1],
    [2, 1],
    [3, 20],
    [4, 18],
  ] as const) {
    await press(page, tv, step);
    await expectReadable(page, step, texts);
  }
});

test("the organiser's popup presents too, blue on the left, with its words", async ({ page }) => {
  await stubPublicApi(page);
  await stubPhotos(page);
  await stubBout(page, 'm-1', { ...WITH_PHOTOS, presentationStep: 4 }, IDLE, [], SAYS);
  await page.goto('http://localhost:3003/display/m-1');

  await expect(stage(page)).toContainText('They have met 3 times');
  await expect(stage(page)).toContainText('Mary 1 · Ada 2');
  await expect(stage(page)).toContainText('Bouts won in this Tournament');
  // A word that the popup did not load shows as its key, in brackets.
  await expect(stage(page)).not.toContainText('[');
  const left = async (name: string) =>
    (await stage(page).getByText(name, { exact: true }).boundingBox())!.x;
  expect(await left('Somerville')).toBeLessThan(await left('Lovelace'));
});
