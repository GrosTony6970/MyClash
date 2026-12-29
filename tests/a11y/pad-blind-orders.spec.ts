/**
 * A blind line-up on the pad (slice 5, rulings 1252-1257; Calls 26, 36). Lyon Blades meet Paris
 * Rapiers, the Tournament's "Blind line-up" on. The official taps Start: Lyon's captain sets the
 * Order (Chloé, Anna, Dan as number 2) from the keyboard alone, Confirm hides it, Paris's captain
 * enters theirs, and both are shown.
 *
 * Each step passes axe and holds the focus, and Space behind a reveal that holds a pair presses
 * nothing. Between the two Confirms no request carries a team id, a Slot row or a name of Lyon's
 * Order (Call 26: the heartbeat and the bout's reads still go); then exactly one POST of the pair.
 * After a reload at the hidden step the dialog holds nothing of Lyon's Order, and no element of
 * the page holds Lyon's names in the declared sequence (the gear line lists every member, as
 * always). In the drill, the whole entry makes no request that carries the Order. The API is
 * stubbed (`pad-clock-stub.ts`).
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page, type Request } from '@playwright/test';
import { focusUntil } from './helpers';
import { openBout, primary, status, TEAM_BOUT } from './pad-clock-stub';
import { pressClock, pressSpace } from '../pad-press';

const DRILL_KEY = 'myclash.staff.offlineDrill.v1';
const NAMES: Record<string, string> = {
  'slot-anna': 'Anna',
  'slot-ben': 'Ben',
  'slot-chloe': 'Chloé',
  'slot-dan': 'Dan',
  'slot-xavier': 'Xavier',
  'slot-yann': 'Yann',
  'slot-zoe': 'Zoé',
};
/** Everything of Lyon's Order: its team, its rows and its names. */
const LYON_ORDER_WORDS = [
  'team-lyon',
  'slot-anna',
  'slot-ben',
  'slot-chloe',
  'slot-dan',
  'Anna',
  'Ben',
  'Chlo',
  'Dan',
];
const HIDDEN = "The first order is entered. Give the tablet to Paris Rapiers's captain.";

const BLIND = {
  ...TEAM_BOUT,
  summary: {
    ...TEAM_BOUT.summary,
    blindLineUp: true,
    orders: null as unknown,
    redTeam: {
      size: 3,
      members: [
        { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
        { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
        { teamSlotId: 'slot-chloe', position: 3, name: 'Chloé' },
        { teamSlotId: 'slot-dan', position: null, name: 'Dan' },
      ],
    },
    blueTeam: {
      size: 3,
      members: [
        { teamSlotId: 'slot-xavier', position: 1, name: 'Xavier' },
        { teamSlotId: 'slot-yann', position: 2, name: 'Yann' },
        { teamSlotId: 'slot-zoe', position: 3, name: 'Zoé' },
      ],
    },
  },
};

interface Seen {
  method: string;
  url: string;
  body: string;
}

/** Every request the page makes from now on, with its body. */
function watchRequests(page: Page): Seen[] {
  const seen: Seen[] = [];
  page.on('request', (request: Request) => {
    seen.push({ method: request.method(), url: request.url(), body: request.postData() ?? '' });
  });
  return seen;
}

/**
 * The bout's line-ups (none yet), and the orders door: it takes the pair and answers it. From then
 * on the bout's summary carries the pair, as the server's does: the reveal follows what the
 * tablet reads (T11 review I-1), so a summary that still said "no pair" would close it.
 */
async function stubOrders(page: Page, bout: { summary: { orders: unknown } }): Promise<unknown[]> {
  const posted: unknown[] = [];
  await page.route('**/matches/match-1/lineups', (route) => route.fulfill({ json: [] }));
  await page.route('**/matches/match-1/orders', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as {
      clientUuid: string;
      teams: { teamId: string; places: { position: number; teamSlotId: string | null }[] }[];
    };
    posted.push(body);
    const teams = body.teams.map(({ teamId, places }) => ({
      teamId,
      places: places.map((place) => ({
        ...place,
        name: place.teamSlotId ? NAMES[place.teamSlotId] : null,
        removed: false,
      })),
    }));
    const orders = { clientUuid: body.clientUuid, recordedAt: new Date().toISOString(), teams };
    bout.summary.orders = orders;
    return route.fulfill({ status: 201, json: { orders } });
  });
  return posted;
}

async function expectAxeClean(page: Page, step: string) {
  const axe = await new AxeBuilder({ page })
    .include('[role="dialog"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations, `${step}: ${JSON.stringify(axe.violations, null, 2)}`).toEqual([]);
}

/** Whatever of Lyon's Order the dialog's markup holds: its text and every attribute. */
const leaks = (page: Page) =>
  page
    .getByRole('dialog')
    .evaluate(
      (dialog, words) => words.filter((word) => dialog.outerHTML.includes(word)),
      LYON_ORDER_WORDS,
    );

/** Any element of the page whose text holds Chloé, then Anna, then Dan: Lyon's declared Order. */
const sequenceShown = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('body *')].some((element) => {
      const text = element.textContent ?? '';
      const chloe = text.indexOf('Chloé');
      const anna = text.indexOf('Anna', chloe);
      return chloe >= 0 && anna > chloe && text.indexOf('Dan', anna) > anna;
    }),
  );

/**
 * Tab until the focus is on `name`, at a hand's pace: every button of a step but Close ignores a
 * tap for 500 ms after its step appears (`useStepGuard`), so this waits it out. The key is the
 * caller's.
 */
async function focusArmed(page: Page, name: string) {
  await focusUntil(page, page.getByRole('dialog').getByRole('button', { name, exact: true }));
  await page.waitForTimeout(500);
}

/** `focusArmed`, then Enter: the keyboard alone. */
async function pressByKeyboard(page: Page, name: string) {
  await focusArmed(page, name);
  await page.keyboard.press('Enter');
}

/** Lyon's captain: Chloé up twice, Dan as number 2, from the keyboard; Confirm is the caller's. */
async function fillLyon(page: Page) {
  const dialog = page.getByRole('dialog', { name: "Red: Lyon Blades's order" });
  await expect(dialog).toBeVisible();
  await pressByKeyboard(page, 'Move Chloé up');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Move Chloé up' })).toBeFocused();
  await focusUntil(page, dialog.getByRole('combobox', { name: 'Who fights as number 2' }));
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('combobox', { name: 'Who fights as number 2' })).toHaveValue(
    'slot-dan',
  );
}

/** `fillLyon`, then Confirm: the hidden step. */
async function enterLyon(page: Page) {
  await fillLyon(page);
  await pressByKeyboard(page, 'Confirm');
  await expect(page.getByRole('dialog')).toContainText(HIDDEN);
}

test('the blind entry: axe, the focus, and nothing of the first Order leaves', async ({ page }) => {
  const bout = structuredClone(BLIND);
  const stub = await openBout(page, bout);
  const posted = await stubOrders(page, bout);
  const seen = watchRequests(page);
  await pressClock(primary(page));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName("Red: Lyon Blades's order");
  await expectAxeClean(page, 'red’s entry');
  // The focus is in the dialog, and Tab keeps it there.
  for (let tab = 0; tab < 20; tab += 1) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  // The wire window opens at the first Confirm's key and closes just before the second's.
  await fillLyon(page);
  await focusArmed(page, 'Confirm');
  const confirmedAt = seen.length;
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText(HIDDEN);
  // The browser says it is online: the pad sends whatever its queue holds now. Nothing of Lyon's.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1_000);
  await expectAxeClean(page, 'the hidden step');
  expect(await leaks(page)).toEqual([]);

  await pressByKeyboard(page, 'Next');
  await expect(dialog).toHaveAccessibleName("Blue: Paris Rapiers's order");
  await expectAxeClean(page, 'blue’s entry');
  expect(await leaks(page)).toEqual([]);
  await focusArmed(page, 'Confirm');
  const between = seen.slice(confirmedAt);
  await page.keyboard.press('Enter');
  for (const request of between) {
    for (const word of LYON_ORDER_WORDS) {
      expect(`${request.url} ${request.body}`, `${request.method} ${request.url}`).not.toContain(
        word,
      );
    }
  }
  expect(between.filter((request) => request.url.includes('/orders'))).toEqual([]);

  await expect(dialog).toHaveAccessibleName('Declared orders');
  await expectAxeClean(page, 'the reveal');
  await expect(dialog.getByRole('region', { name: 'Lyon Blades' })).toContainText(
    /Chloé.*Anna.*Dan/,
  );
  await expect.poll(() => posted.length).toBe(1);
  await page.waitForTimeout(500);
  expect(seen.filter((request) => request.url.includes('/orders'))).toHaveLength(1);
  expect(posted[0]).toMatchObject({
    teams: [
      {
        teamId: 'team-lyon',
        places: [
          { position: 3, teamSlotId: 'slot-chloe' },
          { position: 1, teamSlotId: 'slot-anna' },
          { position: 2, teamSlotId: 'slot-dan' },
        ],
      },
      { teamId: 'team-paris' },
    ],
    replaces: null,
  });
  expect(stub.arrived, 'no Start was pressed').toEqual([]);
});

// Behind a reveal that holds a pair, a Start would put place 1 on and press (`startFromOrders`):
// the Space bar must not reach it. (Behind an entry step, a Start only opens the entry again.)
test('Space behind a reveal that holds a pair presses nothing', async ({ page }) => {
  const bout = structuredClone(BLIND);
  const stub = await openBout(page, bout);
  const posted = await stubOrders(page, bout);
  await page.getByTestId('blind-orders-button').click();
  await enterLyon(page);
  await pressByKeyboard(page, 'Next');
  await pressByKeyboard(page, 'Confirm');
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Declared orders');
  await expect.poll(() => posted.length).toBe(1);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await pressSpace(page);
  await page.waitForTimeout(1_000);
  expect(stub.arrived, 'no Start was pressed').toEqual([]);
  await expect(status(page)).toHaveAttribute('data-status', 'idle');
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Declared orders');
});

test('a reload at the hidden step: still hidden, and the page shows no sequence of the Order', async ({
  page,
}) => {
  const bout = structuredClone(BLIND);
  await openBout(page, bout);
  await stubOrders(page, bout);
  await pressClock(primary(page));
  await enterLyon(page);

  await page.reload();
  await expect(primary(page)).toBeEnabled();
  await pressClock(primary(page));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(HIDDEN);
  expect(await leaks(page)).toEqual([]);
  // The gear line lists every member of both teams (Call 36); none in the declared sequence.
  expect(await sequenceShown(page)).toBe(false);
});

test('the drill: the whole entry, and no request carries the Order', async ({ page }) => {
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, String(Date.now() + 120_000));
  }, DRILL_KEY);
  const bout = structuredClone(BLIND);
  await openBout(page, bout);
  const posted = await stubOrders(page, bout);
  const seen = watchRequests(page);
  await pressClock(primary(page));
  await enterLyon(page);
  await pressByKeyboard(page, 'Next');
  await pressByKeyboard(page, 'Confirm');
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Declared orders');
  await page.waitForTimeout(500);
  const carrying = seen.filter((request) =>
    LYON_ORDER_WORDS.some((word) => `${request.url} ${request.body}`.includes(word)),
  );
  expect(carrying).toEqual([]);
  expect(
    seen.filter((request) => request.method !== 'GET' && !request.url.endsWith('/heartbeat')),
  ).toEqual([]);
  expect(posted).toEqual([]);
});
