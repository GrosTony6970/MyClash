/**
 * The scoring pad on one screen (operator, 2026-12-29).
 *
 * The referee calls "Halt! Point red, two." The scorekeeper looks down for two seconds, taps +2 and
 * looks up. Everything of a normal bout is in sight with no scroll: on a sideways tablet, on a laptop,
 * and on a PC screen of 1920 x 1080 and above, where the score and the clock grow with the screen.
 *
 * Only a live page has a height, so this is held here and not in a unit test. The API is stubbed
 * (`pad-clock-stub.ts`): a halted bout, with the default two clean hits and two afterblows a side.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { openBout, primary, redHit, result, status, TEAM_BOUT } from './pad-clock-stub';
import { pressClock, pressHit, pressSpace } from '../pad-press';

const HALTED = {
  row: { status: 'paused' },
  clock: { status: 'halted' as const, activeMs: 12_000, startedAt: '2026-01-01T10:00:00.000Z' },
  summary: {
    tournamentName: 'Longsword Open',
    poolName: 'Pool 1',
    liceName: 'Piste 1',
    redClub: "Salle d'Armes de Testville",
    blueClub: 'Les Lames Fictives',
  },
};
const PENALTIES = {
  id: 'list-1',
  name: 'House list',
  accumulation_scope: 'match',
  penalty_ruleset_entries: [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `entry-${n}`,
    group_number: 1,
    ref_number: String(n),
    short_name: `Offence ${n}`,
    description: `Offence ${n}, in full`,
    sanctions: ['yellow'],
  })),
};

const column = (page: Page, side: 'red' | 'blue') =>
  page.locator(`[data-testid="scoring-column"][data-side="${side}"]`);
const numeral = (page: Page) => column(page, 'red').locator('p').first();
const clock = (page: Page) => page.getByTestId('clock-time');
const history = (page: Page) => page.getByRole('region', { name: 'Exchange history' });
const penaltyButton = (page: Page) => column(page, 'red').getByTestId('penalty-panel-button');

async function boxOf(what: Locator) {
  const box = await what.boundingBox();
  if (!box) throw new Error('not drawn');
  return box;
}
const fontSize = (what: Locator) =>
  what.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
/** How far the page is taller, and wider, than its window. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const page = document.documentElement;
    return {
      down: page.scrollHeight - page.clientHeight,
      right: page.scrollWidth - page.clientWidth,
    };
  });

async function openAt(page: Page, width: number, height: number, start = {}) {
  await page.setViewportSize({ width, height });
  const stub = await openBout(page, { ...HALTED, ...start });
  await expect(redHit(page).first()).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  return stub;
}

test.describe('a normal bout needs no scroll', () => {
  for (const { name, width, height, hit } of [
    { name: 'a sideways tablet', width: 1180, height: 820, hit: 96 },
    { name: 'a small sideways tablet', width: 1024, height: 768, hit: 72 },
    { name: 'a laptop, under its browser bars', width: 1366, height: 650, hit: 56 },
    { name: 'a wide but low window', width: 1920, height: 700, hit: 56 },
    { name: 'a PC screen, under its browser bars', width: 1920, height: 950, hit: 96 },
    { name: 'a PC screen, full', width: 1920, height: 1080, hit: 96 },
    { name: 'a 1440p screen', width: 2560, height: 1440, hit: 96 },
    { name: 'a 4K screen with no scaling', width: 3840, height: 2160, hit: 96 },
  ]) {
    test(`${name} (${width} x ${height})`, async ({ page }) => {
      await openAt(page, width, height);

      expect(await overflow(page)).toEqual({ down: 0, right: 0 });
      for (const button of await column(page, 'red')
        .locator('[data-testid="clean-hit-button"], [data-testid="afterblow-button"]')
        .all()) {
        expect((await boxOf(button)).height).toBeGreaterThanOrEqual(hit);
      }
      // The undo and the End stand at the foot of the screen, whole.
      for (const id of ['undo-last-entry', 'clock-end-button']) {
        const box = await boxOf(page.getByTestId(id));
        expect(box.y + box.height).toBeLessThanOrEqual(height);
      }
    });
  }
});

test('on a PC screen the score and the clock grow, and the history shows with no tap', async ({
  page,
}) => {
  await openAt(page, 1180, 820);
  const tablet = { score: await fontSize(numeral(page)), clock: await fontSize(clock(page)) };
  await expect(history(page)).toBeHidden();

  await page.setViewportSize({ width: 1920, height: 950 });
  const pc = { score: await fontSize(numeral(page)), clock: await fontSize(clock(page)) };
  expect(pc.score).toBeGreaterThan(tablet.score);
  expect(pc.clock).toBeGreaterThan(tablet.clock);
  await expect(history(page)).toBeVisible();

  await page.setViewportSize({ width: 2560, height: 1440 });
  expect(await fontSize(numeral(page))).toBeGreaterThan(pc.score);
  expect(await fontSize(clock(page))).toBeGreaterThan(pc.clock);

  // Wide but low: no larger than on the tablet, or the page would start to scroll.
  await page.setViewportSize({ width: 1920, height: 700 });
  expect(await fontSize(numeral(page))).toBeLessThanOrEqual(tablet.score);
  expect(await fontSize(clock(page))).toBe(tablet.clock);
  await expect(history(page)).toBeHidden();
});

test('on a very wide screen the pad stays in the middle, red and blue near each other', async ({
  page,
}) => {
  await openAt(page, 3840, 2160);
  const red = await boxOf(column(page, 'red'));
  const blue = await boxOf(column(page, 'blue'));
  const right = blue.x + blue.width;
  expect(right - red.x).toBeLessThanOrEqual(2400);
  expect(Math.abs(red.x - (3840 - right))).toBeLessThanOrEqual(2);
});

test('an upright tablet has the clock on top, and red beside blue under it', async ({ page }) => {
  await openAt(page, 820, 1180);
  expect(await overflow(page)).toEqual({ down: 0, right: 0 });
  const red = await boxOf(column(page, 'red'));
  const blue = await boxOf(column(page, 'blue'));
  expect(red.y).toBe(blue.y);
  expect(red.x + red.width).toBeLessThanOrEqual(blue.x);
  expect((await boxOf(primary(page))).y).toBeLessThan(red.y);
});

test('a team bout keeps the undo in sight, whatever stands above it', async ({ page }) => {
  await openAt(page, 1366, 650, {
    ...TEAM_BOUT,
    row: { ...HALTED.row, ...TEAM_BOUT.row },
  });
  const box = await boxOf(page.getByTestId('undo-last-entry'));
  expect(box.y).toBeGreaterThan(0);
  expect(box.y + box.height).toBeLessThanOrEqual(650);
  expect((await overflow(page)).right).toBe(0);
});

test('the bar names the last entry, then what the undo took back', async ({ page }) => {
  const stub = await openAt(page, 1180, 820);
  const last = page.getByTestId('last-entry');
  await expect(last).toContainText('Nothing entered yet');

  stub.network = 'down';
  await pressHit(redHit(page).first());
  await expect(last).toContainText('Last: #1');
  await expect(last).toContainText('Ana Red · Clean hit +2');

  await page.getByTestId('undo-last-entry').click();
  await expect(page.getByTestId('took-back')).toContainText('Taken back: #1');
  await expect(page.getByTestId('took-back')).toContainText('Ana Red · Clean hit +2');
  await expect(last).toContainText('Nothing entered yet');

  // The bout goes on: what was taken back is old news.
  await pressHit(redHit(page).last());
  await expect(last).toContainText('Ana Red · Clean hit +1');
  await expect(page.getByTestId('took-back')).toHaveText('');
});

test('a tap on the last entry opens the whole history', async ({ page }) => {
  const stub = await openAt(page, 1180, 820);
  stub.network = 'down';
  await pressHit(redHit(page).first());
  await page.getByTestId('last-entry').click();
  await expect(page.getByRole('dialog').locator('li')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toContainText('Ana Red');
});

for (const [width, height] of [
  [1180, 820],
  [1366, 650],
  [1920, 950],
] as const) {
  test(`the penalty list takes the room of the hits, no more (${width} x ${height})`, async ({
    page,
  }) => {
    await openAt(page, width, height, { penaltyRuleset: PENALTIES });
    const before = await boxOf(penaltyButton(page));
    await penaltyButton(page).click();
    await expect(column(page, 'red').getByTestId('penalty-search')).toBeVisible();
    // "Back to hits" stands where "Penalty" stood, and nothing else has moved.
    expect(await boxOf(penaltyButton(page))).toEqual(before);
    expect(await overflow(page)).toEqual({ down: 0, right: 0 });
    // One penalty at least is whole, with no scroll of the list.
    const row = await boxOf(column(page, 'red').getByTestId('penalty-entry-button').first());
    expect(row.y + row.height).toBeLessThanOrEqual(before.y);
  });
}

test('Space still pauses the clock while a penalty list is open', async ({ page }) => {
  await openAt(page, 1366, 650, { penaltyRuleset: PENALTIES });
  await pressClock(primary(page));
  await expect(status(page)).toHaveAttribute('data-status', 'running');

  await penaltyButton(page).click();
  await expect(column(page, 'red').getByTestId('penalty-search')).toBeVisible();
  // The clock, the score and the other side stay in sight.
  await expect(clock(page)).toBeVisible();
  await expect(column(page, 'blue').getByTestId('clean-hit-button').first()).toBeVisible();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(600);
  await pressSpace(page);
  await expect(status(page)).toHaveAttribute('data-status', 'halted');
});

test('with no network "End match" lights up at the cap, and goes back after an undo', async ({
  page,
}) => {
  const stub = await openAt(page, 1180, 820, { row: { status: 'paused', red_score: 8 } });
  const end = page.getByTestId('clock-end-button');
  await expect(end).toHaveAttribute('data-due', 'false');
  const quiet = await end.evaluate((el) => getComputedStyle(el).backgroundColor);

  stub.network = 'down';
  await redHit(page).first().click();
  await expect(numeral(page)).toHaveText('10');
  await expect(end).toHaveAttribute('data-due', 'true');
  expect(await end.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(quiet);
  // It only shows the way: the bout is still open.
  await expect(status(page)).toHaveAttribute('data-status', 'halted');

  await page.getByTestId('undo-last-entry').click();
  await expect(numeral(page)).toHaveText('8');
  await expect(end).toHaveAttribute('data-due', 'false');
});

// One bout per test: a tablet keeps an end it has not sent yet, and would open the bout as ended.
async function endBeside(page: Page, neighbors: object) {
  await openAt(page, 1180, 820, { neighbors, row: { status: 'paused', red_score: 3 } });
  await page.getByTestId('clock-end-button').click();
  await page.getByTestId('end-early-confirm').click();
  await expect(result(page)).toBeVisible();
  return result(page).getByTestId('match-result-next');
}

test('the result screen names the two who fight next', async ({ page }) => {
  const next = { id: 'match-2', redFighterName: 'Cy After', blueFighterName: 'Di After' };
  const line = await endBeside(page, { previous: null, next });
  await expect(line).toHaveText(/^NEXT\s*Cy After\s*vs\s*Di After$/i);
});

test('the result screen names nobody at the end of the piste', async ({ page }) => {
  const line = await endBeside(page, { previous: null, next: null });
  await expect(line).toHaveCount(0);
});

test('a double tap on a hit, or on Double, records it once; two buttons at once record both', async ({
  page,
}) => {
  const stub = await openAt(page, 1180, 820);
  stub.network = 'down';
  const last = page.getByTestId('last-entry');
  /** Two taps in the page itself, so that a slow machine cannot put half a second between them. */
  const twice = (...buttons: string[]) =>
    page.evaluate(async (all) => {
      for (const button of all) {
        const live = () => document.querySelector<HTMLButtonElement>(button)!;
        while (live().disabled) await new Promise((drawn) => requestAnimationFrame(drawn));
        live().click();
      }
    }, buttons);
  const red = '[data-side="red"] [data-testid="clean-hit-button"]';
  const blue = '[data-side="blue"] [data-testid="clean-hit-button"]';
  const double = '[data-testid="double-button"]';

  await twice(red, red);
  await page.waitForTimeout(600);
  await expect(last).toContainText('Exchanges: 1');

  await twice(double, double);
  await page.waitForTimeout(600);
  await expect(last).toContainText('Exchanges: 2');

  await twice(red, blue);
  await expect(last).toContainText('Exchanges: 4');
});

test('a double tap on Start leaves the clock running, and so does a double Space', async ({
  page,
}) => {
  const stub = await openAt(page, 1180, 820);
  await primary(page).dblclick();
  await page.waitForTimeout(600);
  await expect(status(page)).toHaveAttribute('data-status', 'running');

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.evaluate(async () => {
    for (let tap = 0; tap < 2; tap += 1) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
      await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    }
  });
  await page.waitForTimeout(600);
  await expect(status(page)).toHaveAttribute('data-status', 'halted');
  await expect.poll(() => stub.presses.map((one) => one.action)).toEqual(['resume', 'halt']);
});

test('a double tap on "Penalty" gives no card, and one on a penalty records no hit', async ({
  page,
}) => {
  const stub = await openAt(page, 1180, 820, { penaltyRuleset: PENALTIES });
  const red = column(page, 'red');

  await penaltyButton(page).dblclick();
  // The second tap neither gave a card nor shut the list.
  await expect(red.getByTestId('penalty-search')).toBeVisible();

  await page.waitForTimeout(600);
  await penaltyButton(page).click();
  await page.waitForTimeout(600);

  // The first row comes up where a hit stood: tapped at once, it gives nothing. Both taps are made
  // in the page, so that a slow machine cannot put half a second between them.
  await red.evaluate(async (side) => {
    side.querySelector<HTMLElement>('[data-testid="penalty-panel-button"]')!.click();
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    side.querySelector<HTMLElement>('[data-testid="penalty-entry-button"]')!.click();
  });
  await page.waitForTimeout(600);
  await expect(red.getByTestId('penalty-search')).toBeVisible();
  expect(stub.cards).toEqual([]);

  // A real tap gives the card, and the second tap of a double finds a hit that is not armed.
  const row = await boxOf(red.getByTestId('penalty-entry-button').first());
  const at = { x: row.x + row.width / 4, y: row.y + row.height / 2 };
  await page.mouse.click(at.x, at.y);
  await expect(red.getByTestId('clean-hit-button').first()).toBeVisible();
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => stub.cards.length).toBe(1);
  await page.waitForTimeout(600);
  expect(stub.cards).toHaveLength(1);
  expect(stub.hits).toEqual([]);

  // Escape shuts a list opened by mistake.
  await penaltyButton(page).click();
  await expect(red.getByTestId('penalty-search')).toBeVisible();
  await red.getByTestId('penalty-search').focus();
  await page.keyboard.press('Escape');
  await expect(red.getByTestId('clean-hit-button').first()).toBeVisible();
});
