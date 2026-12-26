/**
 * Moment 2 of the motion layer: a Fighter's row glides to its new rank
 * (`docs/superpowers/archive/specs/2026-12-25-motion-layer-design.md`).
 *
 * The server draws the standings of a Tournament with one Pool of four and a cut line under its
 * second place (`scripts/e2e-server-api-stub-standings.mjs`). No socket answers here, so both tables
 * poll, and a live change is the next poll's answer. The recorder writes each glide down as it
 * starts; the order of the rows and the list of glides are read in one `page.evaluate`.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  overallStandings,
  poolStandings,
  SERVER_ORDER,
} from '../../scripts/e2e-server-api-stub-standings.mjs';
import { stubPublicApi, waitForPageMain } from './helpers';
import { recordMotion } from './motion-recorder';
import { PUBLIC } from './public-pages-stub';

/** The second and the third change places, across the cut line. */
const SWAPPED = ['ada', 'grace', 'mary', 'emmy'];

interface Standings {
  /** The order that the next read answers. */
  order: string[];
  /** While true, a read answers 500. */
  down: boolean;
  reads: number;
}

const TABLES = [
  ["the Pool's table", '#standings-by-pool'],
  ['the overall table', '#standings'],
] as const;

/** The rows from the top, the layout place of each one that can glide, and the glides so far. */
const picture = (page: Page) =>
  page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLTableRowElement>('#panel-standings tbody > tr')];
    const nameOf = (row: HTMLTableRowElement) => {
      const text = row.textContent ?? '';
      if (row.cells.length > 1) return /Ada|Mary|Grace|Emmy/.exec(text)?.[0];
      return text.startsWith('Above the line') ? '—' : 'derivation';
    };
    return {
      rows: rows.map(nameOf),
      tops: Object.fromEntries(rows.map((row) => [row.dataset.glideId, row.offsetTop])),
      glides: window.__motion.glides,
    };
  });

/** Opens the tab. `held`: the browser's reads wait for it before they answer. */
async function openStandings(
  page: Page,
  hash: string,
  { held = Promise.resolve(), down = false } = {},
) {
  const standings: Standings = { order: SERVER_ORDER, down, reads: 0 };
  await page.clock.install({ time: new Date('2027-06-12T08:00:00.000Z') });
  await recordMotion(page);
  await stubPublicApi(page);
  await page.route('**/tournaments/dagger-ranked/pools-with-matches', (route) =>
    route.fulfill({ json: { pools: [] } }),
  );
  await page.route('**/pool-standings?mode=*', async (route) => {
    standings.reads += 1;
    const answer = route.request().url().endsWith('by-pool') ? poolStandings : overallStandings;
    await held;
    if (standings.down) return route.fulfill({ status: 500, json: {} });
    return route.fulfill({ json: answer(standings.order) });
  });
  await page.goto(`${PUBLIC}/e/test-event/t/dagger-ranked${hash}`);
  await waitForPageMain(page);
  await expect.poll(() => standings.reads, { timeout: 20_000 }).toBeGreaterThan(0);
  return standings;
}

/** The same, once a first read was answered: the rows are as the server drew them, and nothing moved. */
async function openAnsweredStandings(page: Page, hash: string, down = false) {
  // A dev build mounts a part twice and cancels its first read, which never finishes.
  const answered = page.waitForEvent('requestfinished', (request) =>
    request.url().includes('/pool-standings?mode='),
  );
  const standings = await openStandings(page, hash, { down });
  await answered;
  await expect
    .poll(() => picture(page))
    .toMatchObject({
      rows: ['Ada', 'Mary', '—', 'Grace', 'Emmy'],
      glides: [],
    });
  return standings;
}

/** What the page shows once the polls answer `order`. */
async function nextPoll(page: Page, standings: Standings, order: string[], rows: string[]) {
  standings.order = order;
  await expect
    .poll(async () => {
      await page.clock.fastForward(30_000);
      return (await picture(page)).rows;
    })
    .toEqual(rows);
  return picture(page);
}

/** One glide for each of these rows, from its old place, and drawn there by the browser. */
function glidesOf(
  ids: string[],
  before: Record<string, number>,
  now: Record<string, number>,
): object[] {
  return ids.map((id) => {
    const y = (before[id] ?? NaN) - (now[id] ?? NaN);
    return { id, from: `translate(0px, ${y}px)`, shift: { x: 0, y } };
  });
}

test("the Pool's table: two rows change places and glide there, the others and the cut line do not", async ({
  page,
}) => {
  const standings = await openAnsweredStandings(page, '#standings-by-pool');
  const before = await picture(page);

  const rows = ['Ada', 'Grace', '—', 'Mary', 'Emmy'];
  const after = await nextPoll(page, standings, SWAPPED, rows);
  expect(after.glides).toEqual(glidesOf(['grace', 'mary'], before.tops, after.tops));
});

test('the overall table: the same, and an open derivation line glides with its row', async ({
  page,
}) => {
  const standings = await openAnsweredStandings(page, '#standings');
  await page.getByRole('button', { name: /^Mary Somerville/ }).click();
  await expect
    .poll(() => picture(page))
    .toMatchObject({ rows: ['Ada', 'Mary', 'derivation', '—', 'Grace', 'Emmy'], glides: [] });
  const before = await picture(page);

  const rows = ['Ada', 'Grace', '—', 'Mary', 'derivation', 'Emmy'];
  const after = await nextPoll(page, standings, SWAPPED, rows);
  const moved = ['grace', 'mary', 'mary:detail'];
  expect(after.glides).toEqual(glidesOf(moved, before.tops, after.tops));
});

test('the overall table, left for the Pools and shown again: its read corrects it still', async ({
  page,
}) => {
  const standings = await openAnsweredStandings(page, '#standings');
  await page.getByRole('button', { name: 'Per pool' }).click();
  await expect(page.locator('#panel-standings').getByRole('region')).toBeVisible();

  standings.order = SWAPPED;
  await page.getByRole('button', { name: 'Overall' }).click();
  await expect(page.locator('#panel-standings').getByRole('region')).toHaveCount(0);
  await expect
    .poll(() => picture(page))
    .toMatchObject({ rows: ['Ada', 'Grace', '—', 'Mary', 'Emmy'], glides: [] });
});

for (const [table, hash] of TABLES) {
  test(`${table}: the first read corrects what the server drew, and nothing moves (call O)`, async ({
    page,
  }) => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    const standings = await openStandings(page, hash, { held });
    standings.order = SWAPPED;
    expect(await picture(page)).toMatchObject({
      rows: ['Ada', 'Mary', '—', 'Grace', 'Emmy'],
      glides: [],
    });

    answer();
    await expect
      .poll(() => picture(page))
      .toMatchObject({ rows: ['Ada', 'Grace', '—', 'Mary', 'Emmy'], glides: [] });
  });

  test(`${table}: a read that fails does not count as the first one`, async ({ page }) => {
    const standings = await openAnsweredStandings(page, hash, true);

    standings.down = false;
    const swapped = ['Ada', 'Grace', '—', 'Mary', 'Emmy'];
    const first = await nextPoll(page, standings, SWAPPED, swapped);
    expect(first.glides).toEqual([]);

    const back = ['Ada', 'Mary', '—', 'Grace', 'Emmy'];
    const second = await nextPoll(page, standings, SERVER_ORDER, back);
    expect(second.glides).toEqual(glidesOf(['mary', 'grace'], first.tops, second.tops));
  });

  test(`${table}: a Fighter is gone, and the rows close up still`, async ({ page }) => {
    const standings = await openAnsweredStandings(page, hash);

    const rows = ['Ada', 'Grace', '—', 'Emmy'];
    const after = await nextPoll(page, standings, ['ada', 'grace', 'emmy'], rows);
    expect(after.glides).toEqual([]);
  });
}
