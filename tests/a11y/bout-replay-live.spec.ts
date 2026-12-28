/**
 * The page of a bout in play, and its replay (rulings 1956, 1969; the design's tests 9 and 14): it asks
 * for no file of the part that plays, and has no Play until the bout is over.
 */
import { expect, test, type Page, type Response } from '@playwright/test';
import { stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

/** A sentence of the words that the late part alone holds. */
const LATE_WORDS = 'This round has no exchanges.';
const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });

/** The scripts that the page asks for from now on, those that hold the words of the late part marked. */
function scriptsOf(page: Page) {
  const bodies: Promise<{ late: boolean }>[] = [];
  page.on('response', (response: Response) => {
    if (response.request().resourceType() !== 'script') return;
    bodies.push(response.text().then((body) => ({ late: body.includes(LATE_WORDS) })));
  });
  return () => Promise.all(bodies);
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
    await one.waitForTimeout(1_500);
    return { one, asked: await scripts() };
  };
  await page.close();
  const over = await open('bout-comeback');
  await expect(play(over.one)).toBeVisible();
  expect(over.asked.filter(({ late }) => late).length).toBeGreaterThan(0);

  const live = await open('bout-in-play');
  expect(live.asked.length).toBeGreaterThan(5);
  expect(live.asked.filter(({ late }) => late)).toEqual([]);
  await expect(play(live.one)).toHaveCount(0);
});

test('a bout that ends while its page is open gets its Play, and the page never goes away for it', async ({
  page,
}) => {
  const hit = (n: number, scoringSide: 'red' | 'blue') => ({
    id: `hit-${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: `2027-06-12T08:00:0${n}.000Z`,
    clockTimeMs: n * 5_000,
    scoringSide,
    scoreDelta: 1,
    round_number: 1,
  });
  /** The server drew it in play at 3–2; no socket answers here, so the page polls. */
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
  for (const list of ['penalties', 'protests', 'lineups'])
    await page.route(`**/api/v1/matches/bout-in-play/${list}`, (route) =>
      route.fulfill({ json: [] }),
    );
  const hits = ['red', 'blue', 'red', 'blue', 'red'] as const;
  await page.route('**/api/v1/matches/bout-in-play/exchanges', (route) =>
    route.fulfill({ json: hits.map((side, index) => hit(index + 1, side)) }),
  );
  await page.route('**/api/v1/matches/bout-in-play', (route) => route.fulfill({ json: row }));
  await page.goto(`${PUBLIC}/e/test-event/match/bout-in-play`);
  await waitForPageMain(page);
  await expect(page.locator('li[data-event-number]')).toHaveCount(5, { timeout: 20_000 });
  await expect(play(page)).toHaveCount(0);

  // From here on, every paint: is the board there, and seen?
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __boards: string[] }).__boards = seen;
    const look = () => {
      const numerals = [...document.querySelectorAll<HTMLElement>('main .motion-numeral')];
      const there = numerals.filter((one) => one.checkVisibility()).map((one) => one.textContent);
      seen.push(there.join('–'));
      requestAnimationFrame(look);
    };
    look();
  });
  // The late part takes a while to come.
  await page.route('**/_next/static/**', async (route) => {
    await new Promise((done) => setTimeout(done, 1_000));
    await route.continue();
  });
  row = { ...row, status: 'completed', winner_registration_id: 'r-red' };
  await expect(play(page)).toBeVisible({ timeout: 20_000 });
  const boards = await page.evaluate(() => (window as unknown as { __boards: string[] }).__boards);
  expect(boards.length).toBeGreaterThan(20);
  expect([...new Set(boards)]).toEqual(['3–2']);
});
