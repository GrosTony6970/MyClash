/**
 * The page of a bout in play, and its replay (rulings 1956, 1969; the design's tests 9 and 14): it asks
 * for no file of the part that plays, and has no Play until the bout is over. A file of that part that does
 * not come takes nothing else of the page away.
 */
import { expect, test, type Page, type Response } from '@playwright/test';
import { stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

/** A sentence of the words that the late part alone holds. */
const LATE_WORDS = 'This round has no exchanges.';
const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
const numerals = (page: Page) => page.locator('main .motion-numeral');
const rows = (page: Page) => page.locator('li[data-event-number]');

/** What only the tools that draw a picture ask of a canvas. */
const DRAWING = '.toBlob(';

/** The scripts that the page asks for from now on: those that hold the words of the late part, or draw a picture. */
function scriptsOf(page: Page) {
  const bodies: Promise<{ late: boolean; draws: boolean }>[] = [];
  page.on('response', (response: Response) => {
    if (response.request().resourceType() !== 'script') return;
    bodies.push(
      response.text().then((body) => ({
        late: body.includes(LATE_WORDS),
        draws: body.includes(DRAWING),
      })),
    );
  });
  return () => Promise.all(bodies);
}

/** From now on no file that holds the late part's words comes, until `comes()`. Says how many were refused. */
async function refuseLatePart(page: Page) {
  let refused = 0;
  const pattern = '**/_next/static/**';
  await page.route(pattern, async (route) => {
    const response = await route.fetch();
    if (!(await response.text()).includes(LATE_WORDS)) return route.fulfill({ response });
    refused += 1;
    return route.abort();
  });
  return { refused: () => refused, comes: () => page.unroute(pattern) };
}

test('a finished bout asks for the late part; a bout in play asks for none of it', async ({
  page,
  context,
}) => {
  const open = async (id: string) => {
    const one = await context.newPage();
    const scripts = scriptsOf(one);
    await stubPublicApi(one);
    await one.goto(`${PUBLIC}/e/test-event/match/${id}`);
    await waitForPageMain(one);
    await one.waitForLoadState('load');
    await one.mouse.wheel(0, 2_000);
    await one.waitForTimeout(1_500);
    return { one, asked: await scripts() };
  };
  await page.close();
  const over = await open('bout-comeback');
  await expect(play(over.one)).toBeVisible();
  expect(over.asked.filter(({ late }) => late).length).toBeGreaterThan(0);
  expect(over.asked.filter(({ draws }) => draws).length).toBeGreaterThan(0);
  // The page needs no tool that draws to show Play: they are a file of their own.
  expect(over.asked.filter(({ late, draws }) => late && draws)).toEqual([]);

  const live = await open('bout-in-play');
  expect(live.asked.length).toBeGreaterThan(5);
  expect(live.asked.filter(({ late, draws }) => late || draws)).toEqual([]);
  await expect(play(live.one)).toHaveCount(0);
});

/** 3–2, red's last hit. */
const HITS = ['red', 'blue', 'red', 'blue', 'red'].map((scoringSide, index) => ({
  id: `hit-${index + 1}`,
  sequence: index + 1,
  type: 'clean',
  voided: false,
  occurredAt: `2027-06-12T08:00:0${index + 1}.000Z`,
  clockTimeMs: (index + 1) * 5_000,
  scoringSide,
  scoreDelta: 1,
  round_number: 1,
}));

/** The bout in play at 3–2, as the server drew it; no socket answers here, so the page polls. */
async function openLive(page: Page) {
  let row: object = {
    id: 'bout-in-play',
    status: 'running',
    red_score: 3,
    blue_score: 2,
    red_registration_id: 'r-red',
    blue_registration_id: 'r-blue',
    current_round: 1,
  };
  await stubPublicApi(page);
  for (const list of ['penalties', 'score-corrections', 'protests', 'lineups'])
    await page.route(`**/api/v1/matches/bout-in-play/${list}`, (route) =>
      route.fulfill({ json: [] }),
    );
  await page.route('**/api/v1/matches/bout-in-play/exchanges', (route) =>
    route.fulfill({ json: HITS }),
  );
  await page.route('**/api/v1/matches/bout-in-play', (route) => route.fulfill({ json: row }));
  await page.goto(`${PUBLIC}/e/test-event/match/bout-in-play`);
  await waitForPageMain(page);
  await expect(rows(page)).toHaveCount(5, { timeout: 20_000 });
  await expect(play(page)).toHaveCount(0);

  // From here on, every paint: is the board there, and seen?
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __boards: string[] }).__boards = seen;
    const look = () => {
      const all = [...document.querySelectorAll<HTMLElement>('main .motion-numeral')];
      const there = all.filter((one) => one.checkVisibility()).map((one) => one.textContent);
      seen.push(there.join('–'));
      requestAnimationFrame(look);
    };
    look();
  });
  return {
    end: () => {
      row = { ...row, status: 'completed', winner_registration_id: 'r-red' };
    },
    boards: () => page.evaluate(() => (window as unknown as { __boards: string[] }).__boards),
  };
}

test('a bout that ends while its page is open gets its Play, and the page never goes away for it', async ({
  page,
}) => {
  const bout = await openLive(page);
  // The late part takes a while to come.
  await page.route('**/_next/static/**', async (route) => {
    await new Promise((done) => setTimeout(done, 1_000));
    await route.continue();
  });
  bout.end();
  await expect(play(page)).toBeVisible({ timeout: 20_000 });
  const boards = await bout.boards();
  expect(boards.length).toBeGreaterThan(20);
  expect([...new Set(boards)]).toEqual(['3–2']);
});

test('a bout ends, and the late part does not come: the final score, the line and the list stay, without Play', async ({
  page,
}) => {
  const bout = await openLive(page);
  const late = await refuseLatePart(page);
  bout.end();
  await expect(page.getByText('Completed')).toBeVisible({ timeout: 20_000 });
  await expect.poll(late.refused, { timeout: 10_000 }).toBeGreaterThan(0);
  // The browser asks a second time by itself: longer than that.
  await page.waitForTimeout(2_000);

  expect([...new Set(await bout.boards())]).toEqual(['3–2']);
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByRole('img', { name: /^Running score of/u })).toBeVisible();
  await expect(page.locator('main [role="alert"]')).toHaveCount(0);
  await expect(play(page)).toHaveCount(0);
});

test('a finished bout opened without its late part: no button that does nothing, and the next opening has Play', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await stubPublicApi(page);
  const late = await refuseLatePart(page);
  await page.goto(`${PUBLIC}/e/test-event/match/bout-comeback`);
  await waitForPageMain(page);
  // The server drew Play: it goes away once the browser knows that it cannot work.
  await expect(play(page)).toHaveCount(0, { timeout: 10_000 });
  expect(late.refused()).toBeGreaterThan(0);
  await expect(numerals(page)).toHaveText(['7', '6']);
  await expect(rows(page)).toHaveCount(10);
  await expect(page.locator('main [role="alert"]')).toHaveCount(0);

  // The list and the line still answer a finger.
  await rows(page).first().hover();
  await expect(rows(page).first()).toHaveClass(/bg-background/u);

  // Another page of the site, and back, in the same tab: no reload, so what failed must be asked for again.
  await late.comes();
  await page.evaluate(() => ((window as unknown as { __tab: boolean }).__tab = true));
  await page.getByRole('link', { name: 'Back to event home' }).click();
  await page.waitForURL('**/home');
  await page.goBack();
  await expect(play(page)).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => (window as unknown as { __tab: boolean }).__tab)).toBe(true);
  await play(page).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  // React says that the button which the server drew is not in the browser's page, and draws that part again.
  // It is the one error that the visitor's browser holds, and nothing of it is on the screen.
  expect(errors.filter((message) => !message.startsWith('Hydration failed'))).toEqual([]);
  expect(errors.length).toBeLessThanOrEqual(1);
});
