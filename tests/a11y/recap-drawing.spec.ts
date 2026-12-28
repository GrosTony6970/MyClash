import { expect, test, type Page } from '@playwright/test';
import { bytesOnScreen, CARDS, drawn, openRecap, pictures, recapOf } from './recap-stub';

/**
 * The pictures of the recap as a real browser draws them, with the real fonts and tokens of the page (rulings 1903,
 * 1905). Where each text stands is held by `lib/picture/draw-card.test.ts`, whose canvas is a double.
 */

/** The colour of a token at the root of the page, where the accent is red, and not in the personal space. */
const token = (page: Page, name: string) =>
  page.evaluate((property) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(property).trim();
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].join();
  }, name);

/** The colours of a part of a picture, each one once. */
const coloursIn = (page: Page, place: number, part: [number, number, number, number]) =>
  pictures(page)
    .nth(place)
    .evaluate(async (picture: HTMLImageElement, [x, y, width, height]) => {
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(picture, 0, 0);
      const { data } = ctx.getImageData(x, y, width, height);
      const colours = new Set<string>();
      for (let at = 0; at < data.length; at += 4) colours.add(data.slice(at, at + 4).join());
      return [...colours];
    }, part);
const at8 = [8, 8, 1, 1] as [number, number, number, number];
/** The middle of the portrait, between the letters of the initials. */
const inPortrait = [842, 520, 1, 1] as [number, number, number, number];

const withPerson = (person: object) => (route: import('@playwright/test').Route) =>
  route.fulfill({ json: recapOf({ person }) });

test('the grounds are the tokens of the page: red, red, paper, ink, red', async ({ page }) => {
  await openRecap(page);
  await drawn(page);
  const [red, paper, ink] = await Promise.all(
    ['--color-accent', '--color-background', '--color-foreground'].map((name) => token(page, name)),
  );
  for (const [place, ground] of [red, red, paper, ink, red].entries())
    expect(await coloursIn(page, place, at8), `card ${place + 1}`).toEqual([ground]);
});

test('a medal is gold', async ({ page }) => {
  const medal = { ...CARDS.places, best: { ...CARDS.places.best, place: 1 } };
  await openRecap(page, {
    recap: (route) => route.fulfill({ json: recapOf({ cards: [medal] }) }),
  });
  await drawn(page, 2);
  expect(await coloursIn(page, 1, at8)).toEqual([await token(page, '--color-gold')]);
});

test('a name of 60 letters, an Event of 90 and a club of 60 stay inside the card', async ({
  page,
}) => {
  const event =
    'The twenty-fifth open of historical fencing of the two banks of the great old river Rhône';
  const club = 'Association sportive et culturelle des Lames du Haut-Rhône Est';
  const familyName = 'Papadopoulou-Montgomery de la Tour du Pin';
  await openRecap(page, {
    recap: (route) =>
      route.fulfill({
        json: recapOf({
          event: { name: event },
          person: { givenName: 'Maximilienne-Zoé', familyName, club },
        }),
      }),
  });
  await drawn(page);
  await expect(pictures(page).first()).toHaveAttribute('alt', new RegExp(familyName));
  // On each side of a card is a band with nothing in it but the ground; the portrait leaves the cover on its right.
  for (let place = 0; place < 5; place++) {
    expect(await coloursIn(page, place, [0, 0, 40, 1350]), `left, card ${place + 1}`).toHaveLength(
      1,
    );
    expect(
      await coloursIn(page, place, [0, 1290, 1080, 60]),
      `foot, card ${place + 1}`,
    ).toHaveLength(1);
    if (place > 0)
      expect(
        await coloursIn(page, place, [1040, 0, 40, 1350]),
        `right, card ${place + 1}`,
      ).toHaveLength(1);
  }
});

test('a Cyrillic name is drawn with its own letters', async ({ page }) => {
  let familyName = 'Преображенский';
  await openRecap(page, {
    recap: (route) =>
      route.fulfill({
        json: recapOf({ person: { givenName: 'Анна', familyName }, cards: [CARDS.points] }),
      }),
  });
  await drawn(page, 2);
  const one = await bytesOnScreen(page, 0);
  // The body face brings these letters itself: the phone's own font is not needed.
  expect(
    await page.evaluate(() =>
      [...document.fonts]
        .filter(({ family, status }) => /Geist Subsets/.test(family) && status === 'loaded')
        .some(({ unicodeRange }) => /U\+0?41|U\+0?40/i.test(unicodeRange)),
    ),
  ).toBe(true);
  // A letter that no font holds is an empty box: two names of the same length would then give one picture.
  familyName = 'Воскресенский';
  await page.reload();
  await drawn(page, 2);
  expect(one === (await bytesOnScreen(page, 0))).toBe(false);
});

test('with its fonts refused the page says so and shows no picture; Try again starts the page again', async ({
  page,
}) => {
  await page.route('**/*.woff2', (route) => route.fulfill({ status: 503 }));
  await openRecap(page);
  const alert = page.getByRole('main').getByRole('alert');
  await expect(alert).toContainText('The pictures could not be made.', { timeout: 20_000 });
  await expect(page.locator('main img')).toHaveCount(0);
  await page.unroute('**/*.woff2');
  await alert.getByRole('button', { name: 'Try again' }).click();
  await drawn(page);
});

test.describe('the photo', () => {
  const PHOTO = 'https://photos.test/lea.svg';
  const BLUE = '0,0,255,255';
  const answerPhoto = (page: Page, headers: Record<string, string>) =>
    page.route(PHOTO, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        headers,
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#00f"/></svg>',
      }),
    );

  test('of a site that lets the page draw it is on the cover', async ({ page }) => {
    await answerPhoto(page, { 'access-control-allow-origin': '*' });
    await openRecap(page, { recap: withPerson({ photoUrl: PHOTO }) });
    await drawn(page);
    expect(await coloursIn(page, 0, inPortrait)).toEqual([BLUE]);
  });

  test('of a site that refuses leaves the initials, and the picture is made', async ({ page }) => {
    // Playwright allows every site when an answer names none.
    await answerPhoto(page, { 'access-control-allow-origin': 'https://elsewhere.test' });
    await openRecap(page, { recap: withPerson({ photoUrl: PHOTO }) });
    await drawn(page);
    const withRefusedPhoto = await bytesOnScreen(page, 0);
    await page.route('**/api/v1/me/events/ev-rives/recap', withPerson({ photoUrl: null }));
    await page.reload();
    await drawn(page);
    expect(withRefusedPhoto === (await bytesOnScreen(page, 0))).toBe(true);
  });
});
