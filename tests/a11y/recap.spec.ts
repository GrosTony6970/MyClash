import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  collectPageIssues,
  expectNoCriticalAxeViolations,
  expectNoPageIssues,
  focusUntil,
  KEY_ON_SCREEN,
} from './helpers';
import {
  bytesOnScreen,
  drawn,
  HUB,
  openRecap,
  pictures,
  position,
  recapEvent,
  recapOf,
  sharedCards,
  shareCard,
  showCard,
} from './recap-stub';

/**
 * The recap of an Event in the personal space (rulings 1905, 1907, 1908): the way to it, the row of pictures, and the
 * one button that shares the card in view. What a card says is held by the tests of `lib/recap`.
 */

const PHONE = { width: 390, height: 844 };
const PHONE_ON_ITS_SIDE = { width: 844, height: 390 };
const COMPUTER = { width: 1280, height: 900 };

const tabs = (page: Page) => page.getByRole('main').getByRole('tablist');
const row = (page: Page) => page.getByRole('list', { name: 'Your cards' });
const banner = (page: Page) => page.getByRole('main').getByRole('link', { name: /in cards$/ });
const said = (page: Page) => page.getByTestId('share-card-status');

const expectNoKeyOnScreen = async (page: Page) =>
  expect(await page.locator('body').innerText()).not.toMatch(KEY_ON_SCREEN);

const expectNoSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);

test.describe('the way to the recap', () => {
  test.use({ viewport: COMPUTER });

  test('is a tab after Overview, a link of the sidebar and a banner', async ({ page }) => {
    const issues = collectPageIssues(page);
    await openRecap(page, { path: '' });
    await expect(tabs(page).getByRole('tab')).toHaveText([
      'Overview',
      'Recap',
      'Schedule',
      'Workshops',
    ]);
    await expect(page.locator('aside').getByRole('link', { name: 'Recap' })).toBeVisible();
    await expect(banner(page)).toHaveText('Your weekend in cards');
    await expectNoCriticalAxeViolations(page);

    await banner(page).click();
    await expect(page).toHaveURL(`${HUB}/recap`);
    await expect(tabs(page).getByRole('tab', { selected: true })).toHaveText('Recap');
    await drawn(page);
    await expectNoPageIssues(issues);
  });

  test('says "day" for an Event of one day', async ({ page }) => {
    await openRecap(page, { path: '', events: [recapEvent({}, { endDate: '2026-12-12' })] });
    await expect(banner(page)).toHaveText('Your day in cards');
  });

  test('is not there while the recap is not ready', async ({ page }) => {
    await openRecap(page, { path: '', events: [recapEvent({ recapReady: false })] });
    await expect(tabs(page).getByRole('tab')).toHaveText(['Overview', 'Schedule', 'Workshops']);
    await expect(banner(page)).toHaveCount(0);
  });

  test('leads back to the Overview when the recap went away meanwhile', async ({ page }) => {
    await openRecap(page, { recap: (route) => route.fulfill({ json: { ready: false } }) });
    await expect(page).toHaveURL(HUB);
  });
});

test.describe('the cards', () => {
  for (const [name, viewport] of Object.entries({ PHONE, PHONE_ON_ITS_SIDE, COMPUTER })) {
    test(`are five pictures of 1080 by 1350, and the page stays in its width (${name})`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const issues = collectPageIssues(page);
      await openRecap(page);
      await drawn(page);
      const sizes = await pictures(page).evaluateAll((all) =>
        Promise.all(
          all.map(async (one) => {
            const picture = one as HTMLImageElement;
            await picture.decode();
            return `${picture.naturalWidth}x${picture.naturalHeight}`;
          }),
        ),
      );
      expect(sizes).toEqual(Array(5).fill('1080x1350'));
      await expect(pictures(page).nth(1)).toHaveAttribute('alt', /12th of 42 Fighters/);
      await expect(pictures(page).nth(0)).toHaveAttribute('alt', /Léa Fontaine/);
      await expectNoSidewaysScroll(page);
      await expectNoKeyOnScreen(page);
      await expectNoCriticalAxeViolations(page);
      await expectNoPageIssues(issues);
    });
  }

  test('are in French on a French page, and so is all that stands around them', async ({
    page,
  }) => {
    await openRecap(page, { locale: 'fr' });
    await drawn(page);
    await expect(page).toHaveTitle(/^Mon récap · /);
    await expect(tabs(page).getByRole('tab').first()).toHaveText('Aperçu');
    await expect(tabs(page).getByRole('tab', { selected: true })).toHaveText('Récap');
    await expect(pictures(page).nth(1)).toHaveAttribute('alt', /12e sur 42 combattants/);
    await expect(shareCard(page)).toHaveText('Partager');
    await expect(position(page)).toHaveText('Carte 1 sur 5');
    await expectNoKeyOnScreen(page);
  });

  test('change with the language, and none stands broken meanwhile', async ({ page }) => {
    const issues = collectPageIssues(page);
    await openRecap(page);
    await drawn(page);
    await page.getByRole('button', { name: 'fr', exact: true }).first().click();
    await expect(pictures(page).nth(1)).toHaveAttribute('alt', /12e sur 42 combattants/);
    expect(
      await pictures(page).evaluateAll((all) =>
        Promise.all(all.map((one) => (one as HTMLImageElement).decode().then(() => 'whole'))),
      ),
    ).toEqual(Array(5).fill('whole'));
    await expectNoPageIssues(issues);
  });

  test('give their memory back when the page is left', async ({ page }) => {
    await openRecap(page);
    await drawn(page);
    const urls = await pictures(page).evaluateAll((all) =>
      all.map((one) => (one as HTMLImageElement).src),
    );
    await tabs(page).getByRole('tab', { name: 'Overview' }).click();
    await expect(banner(page)).toBeVisible();
    const revoked = await page.evaluate(
      () => (Reflect.get(globalThis, 'seen') as { revoked: string[] }).revoked,
    );
    expect(revoked).toEqual(expect.arrayContaining(urls));
  });

  test('leave no error behind when the page is left while they are drawn', async ({ page }) => {
    const issues = collectPageIssues(page);
    // No picture ever comes out of the canvas, so the page is left in the middle of the drawing.
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.toBlob = () => Object.assign(globalThis, { drawing: true });
    });
    await openRecap(page);
    await page.waitForFunction(() => Reflect.has(globalThis, 'drawing'));
    await expect(shareCard(page)).toBeDisabled();
    await expect(pictures(page)).toHaveCount(0);
    await tabs(page).getByRole('tab', { name: 'Overview' }).click();
    await expect(banner(page)).toBeVisible();
    await expectNoPageIssues(issues);
  });
});

test.describe('Share', () => {
  test.use({ viewport: PHONE });

  test('sends the picture that is on the screen, byte for byte, and nothing beside it', async ({
    page,
  }) => {
    await openRecap(page);
    await drawn(page);
    await shareCard(page).click();
    await showCard(page, 3);
    await shareCard(page).click();
    const cards = await sharedCards(page);
    expect(cards.map(({ names }) => names)).toEqual([
      ['myclash-recap-1.png image/png'],
      ['myclash-recap-4.png image/png'],
    ]);
    expect(cards.map(({ beside }) => beside)).toEqual([{}, {}]);
    // `toBe` would print two pictures.
    expect(cards[0]!.bytes[0] === (await bytesOnScreen(page, 0))).toBe(true);
    expect(cards[1]!.bytes[0] === (await bytesOnScreen(page, 3))).toBe(true);
    await expect(said(page)).toHaveText('');
  });

  test('sends the card that was in view when the finger came down, though the row moves', async ({
    page,
  }) => {
    await openRecap(page);
    await drawn(page);
    await showCard(page, 1);
    await shareCard(page).hover();
    await page.mouse.down();
    await showCard(page, 3);
    await page.mouse.up();
    await expect.poll(async () => (await sharedCards(page)).length).toBe(1);
    expect((await sharedCards(page))[0]!.names).toEqual(['myclash-recap-2.png image/png']);
  });

  test.describe('with a finger', () => {
    test.use({ hasTouch: true });

    test('sends that card too: a finger leaves the button before its click', async ({ page }) => {
      await openRecap(page);
      await drawn(page);
      await showCard(page, 1);
      const button = (await shareCard(page).boundingBox())!;
      const finger = await page.context().newCDPSession(page);
      const [x, y] = [button.x + button.width / 2, button.y + button.height / 2];
      await finger.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      await showCard(page, 3);
      await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(async () => (await sharedCards(page)).length).toBe(1);
      expect((await sharedCards(page))[0]!.names).toEqual(['myclash-recap-2.png image/png']);
    });
  });

  test('says nothing when she closes the window', async ({ page }) => {
    await openRecap(page, { window: 'closed' });
    await drawn(page);
    await shareCard(page).click();
    await expect.poll(async () => (await sharedCards(page)).length).toBe(1);
    await expect(shareCard(page)).toHaveText('Share');
    await expect(said(page)).toHaveText('');
  });

  test('saves the card when the window fails, and says so', async ({ page }) => {
    await openRecap(page, { window: 'fails' });
    await drawn(page);
    const saving = page.waitForEvent('download');
    await shareCard(page).click();
    expect((await saving).suggestedFilename()).toBe('myclash-recap-1.png');
    await expect(said(page)).toHaveText('Saved');
    await expect(shareCard(page)).toHaveText('Share');
  });

  test('is "Save the picture" where the browser shares no file', async ({ page }) => {
    await openRecap(page, { window: 'none' });
    await drawn(page);
    await expect(shareCard(page)).toHaveText('Save the picture');
    await showCard(page, 2);
    const saving = page.waitForEvent('download');
    await shareCard(page).click();
    const file = await saving;
    expect(file.suggestedFilename()).toBe('myclash-recap-3.png');
    const saved = readFileSync(await file.path()).toString('base64');
    expect(saved === (await bytesOnScreen(page, 2))).toBe(true);
    await expect(said(page)).toHaveText('Saved');
  });
});

test.describe('with a keyboard', () => {
  test.use({ viewport: COMPUTER });

  test('the arrows move the row, and Enter shares the card in view', async ({ page }) => {
    await openRecap(page);
    await drawn(page);
    await focusUntil(page, row(page), 60);
    // Three presses in a row, faster than the row glides.
    for (let press = 0; press < 3; press++) await page.keyboard.press('ArrowRight');
    await expect(position(page)).toHaveText('Card 4 of 5');
    await page.keyboard.press('ArrowLeft');
    await expect(position(page)).toHaveText('Card 3 of 5');
    await focusUntil(page, shareCard(page), 5);
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await sharedCards(page)).length).toBe(1);
    expect((await sharedCards(page))[0]!.names).toEqual(['myclash-recap-3.png image/png']);
  });

  test('two buttons do the same, and stop at each end', async ({ page }) => {
    await openRecap(page);
    await drawn(page);
    const next = page.getByRole('button', { name: 'Next card' });
    const previous = page.getByRole('button', { name: 'Previous card' });
    await expect(previous).toHaveAttribute('aria-disabled', 'true');
    for (let card = 2; card <= 5; card++) {
      await next.click();
      await expect(position(page)).toHaveText(`Card ${card} of 5`);
    }
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await previous.click();
    await expect(position(page)).toHaveText('Card 4 of 5');
  });

  for (const reducedMotion of ['reduce', 'no-preference'] as const) {
    test(`the row ${reducedMotion === 'reduce' ? 'jumps' : 'glides'} with "${reducedMotion}"`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion });
      await openRecap(page);
      await drawn(page);
      const moved = await row(page).evaluate((list) => {
        const before = list.scrollLeft;
        list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        return list.scrollLeft - before;
      });
      if (reducedMotion === 'reduce') expect(moved).toBeGreaterThan(400);
      else expect(moved).toBeLessThan(100);
      await expect(position(page)).toHaveText('Card 2 of 5');
    });
  }

  test('and on a phone the two buttons are not there', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openRecap(page);
    await drawn(page);
    await expect(page.getByRole('button', { name: 'Next card' })).toBeHidden();
  });
});

for (const [locale, part, pictureWords, again] of [
  ['en', 'This part could not load.', 'The pictures could not be made.', 'Try again'],
  [
    'fr',
    'Cette partie n’a pas pu être chargée.',
    'Les images n’ont pas pu être créées.',
    'Réessayer',
  ],
] as const) {
  test.describe(`a failure, in ${locale}`, () => {
    test.use({ viewport: PHONE });
    const alert = (page: Page) => page.getByRole('main').getByRole('alert');

    test('of the read is said, and Try again reads again', async ({ page }) => {
      let up = false;
      await openRecap(page, {
        locale,
        recap: (route) =>
          up ? route.fulfill({ json: recapOf() }) : route.abort('internetdisconnected'),
      });
      await expect(alert(page)).toContainText(part);
      await expectNoKeyOnScreen(page);
      await expectNoCriticalAxeViolations(page);
      up = true;
      await alert(page).getByRole('button', { name: again }).click();
      await drawn(page);
    });

    test('of the drawing is said, and Try again draws again', async ({ page }) => {
      await page.addInitScript(() => {
        const { toBlob } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
          if (Reflect.has(globalThis, 'canvasIsBack')) toBlob.call(this, done, ...rest);
          else done(null);
        };
      });
      await openRecap(page, { locale });
      await expect(alert(page)).toContainText(pictureWords);
      await expect(pictures(page)).toHaveCount(0);
      await expectNoKeyOnScreen(page);
      await page.evaluate(() => Object.assign(globalThis, { canvasIsBack: true }));
      await alert(page).getByRole('button', { name: again }).click();
      await drawn(page);
    });
  });
}
