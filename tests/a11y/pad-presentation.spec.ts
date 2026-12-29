/**
 * The table referee presents a final on the big screen, from the pad (rulings 1822, 1823, 1829,
 * 1830). Anna Verdier meets Chloé Marchand: four taps present them, and the Start of the clock ends
 * it at the tap, with a network or with none.
 *
 * The API is stubbed (`pad-clock-stub.ts`); this file adds the door of the press, which keeps the
 * step on the row as the server does. What only a live page shows is here: the finger, the keys,
 * the order of the answers, and whether everything fits beside the scoring. The words and the
 * refusals are in `presentation-control.screens.test.ts`, the press in `presentation-press.test.ts`.
 */
import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import { comeBackOnline, openBout, primary, redHit, status, TEAM_BOUT } from './pad-clock-stub';
import { pressClock, pressHit, pressSpace } from '../pad-press';

test.use({ hasTouch: true });

type Stub = Awaited<ReturnType<typeof openBout>>;
type Step = 1 | 2 | 3 | 4 | null;
const FINAL = { redName: 'Anna Verdier', blueName: 'Chloé Marchand', presentable: true };

/** A tablet on its side, one held upright, a phone. */
const SIZES = [
  [1024, 768],
  [768, 1024],
  [360, 740],
] as const;

const control = (page: Page) => page.getByTestId('presentation-control');
const onScreen = (page: Page) => page.getByTestId('presentation-on-screen');
const notice = (page: Page) => page.getByTestId('presentation-notice');
const button = (page: Page, name: string) => control(page).getByRole('button', { name });
const bar = (page: Page) => page.getByTestId('network-bar');

/** Opens the final at `step`. `presses`: the step that each press asked the server for. */
async function openFinal(
  page: Page,
  step: Step = null,
  summary: Record<string, unknown> = FINAL,
  row: Parameters<typeof openBout>[1] = {},
) {
  const presses: Step[] = [];
  let stub: Stub | null = null;
  const stubbed = openBout(page, {
    ...row,
    row: { presentation_step: step, ...row.row },
    summary,
    phaseType: 'single_elim',
  });
  // After the stub's own route, which it beats.
  await page.route('**/matches/match-1/presentation-step', (route) => {
    const body = route.request().postDataJSON() as { step: Step };
    presses.push(body.step);
    if (stub?.network === 'down') return route.fallback();
    if (stub) stub.row = { ...stub.row, presentation_step: body.step };
    return route.fulfill({ json: { presentationStep: body.step } });
  });
  stub = await stubbed;
  await expect(control(page)).toBeVisible();
  return { stub, presses };
}

/**
 * The finger, once the step's buttons listen (`useStepGuard`: half a second). `force`: a finger
 * does not wait for a button that is off, as Playwright would.
 */
async function tap(page: Page, name: string) {
  await page.waitForTimeout(550);
  await button(page, name).tap({ force: true });
}

/** The hall's wifi drops: the browser tells the page, and no request gets an answer. */
async function cutTheNetwork(page: Page, stub: Stub) {
  stub.network = 'down';
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
}

test('four taps present the two Fighters, then the comparison, and Back and Stop do as they say', async ({
  page,
}) => {
  const { presses } = await openFinal(page);
  await tap(page, 'Present the Fighters');
  await expect(onScreen(page)).toHaveText('On the screen: Anna Verdier');
  await expect(button(page, 'Back')).toHaveAttribute('aria-disabled', 'true');
  const axe = await new AxeBuilder({ page })
    .include('[data-testid="presentation-control"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(axe.violations, JSON.stringify(axe.violations, null, 2)).toEqual([]);

  await tap(page, 'Next: Chloé Marchand');
  await expect(onScreen(page)).toHaveText('On the screen: Chloé Marchand');
  await tap(page, 'Next: VS');
  await expect(onScreen(page)).toHaveText('On the screen: VS');
  await tap(page, 'Next: comparison');
  await expect(onScreen(page)).toHaveText('On the screen: comparison');
  await expect(control(page).getByRole('button', { name: /^Next/ })).toHaveCount(0);
  await tap(page, 'Back');
  await expect(onScreen(page)).toHaveText('On the screen: VS');
  await tap(page, 'Stop');
  await expect(button(page, 'Present the Fighters')).toBeVisible();
  expect(presses).toEqual([1, 2, 3, 4, 3, null]);
});

test('the network cut on step 2: the Start, a hit and a card work and wait, and the control is gone', async ({
  page,
}) => {
  const { stub, presses } = await openFinal(page, 2);
  await cutTheNetwork(page, stub);
  await expect(notice(page)).toHaveText('The presentation needs the network.');
  for (const one of await control(page).getByRole('button').all()) {
    await expect(one).toHaveAttribute('aria-disabled', 'true');
  }
  await tap(page, 'Next: VS');

  await pressClock(primary(page), 'tap');
  await expect(control(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute('data-status', 'running');
  await pressClock(primary(page), 'tap');
  await expect(status(page)).toHaveAttribute('data-status', 'halted');
  await pressHit(redHit(page).first(), 'tap');
  await page.getByTestId('open-corrections').tap();
  const reason = page.getByTestId('direct-card-reason');
  await reason.fill('Struck after the halt');
  await page.locator('[data-testid="direct-card-button"][data-card="yellow"]').tap();
  await expect(bar(page)).toHaveAttribute('data-pending', '4');
  await expect(control(page)).toHaveCount(0);
  expect(stub.arrived).toEqual([]);

  await comeBackOnline(page, stub);
  await expect(bar(page)).toHaveAttribute('data-pending', '0');
  // The bout, in its own order, and nothing of the presentation among it.
  expect(stub.sent).toEqual([
    'POST /clock start',
    'POST /clock halt',
    'POST /exchanges',
    'POST /penalties',
  ]);
  expect(presses).toEqual([]);
  await expect(control(page)).toHaveCount(0);
});

test('the Start takes the control away at the tap, before the server answers', async ({ page }) => {
  const { stub } = await openFinal(page, 4);
  let answer!: () => void;
  stub.hold = new Promise((resolve) => (answer = resolve));
  await pressClock(primary(page), 'tap');
  await expect(control(page)).toHaveCount(0);
  await expect.poll(() => stub.arrived).toEqual(['start']);
  expect(stub.sent, 'the server has not answered').toEqual([]);
  expect(stub.row.status).toBe('scheduled');
  answer();
  await expect.poll(() => stub.sent).toEqual(['POST /clock start']);
});

test('Space with the focus on "Next" starts the clock, and sends no step', async ({ page }) => {
  const { stub, presses } = await openFinal(page, 1);
  await tap(page, 'Next: Chloé Marchand');
  await expect(onScreen(page)).toHaveText('On the screen: Chloé Marchand');
  await expect(button(page, 'Next: VS')).toBeFocused();
  // Longer than the half second in which a step's buttons do not listen, or that would hide it.
  await page.waitForTimeout(550);
  await pressSpace(page, { delay: 100 });
  await expect(status(page)).toHaveAttribute('data-status', 'running');
  await expect.poll(() => stub.sent).toEqual(['POST /clock start']);
  expect(presses).toEqual([2]);
});

// A button that gives way hands its focus on: a keyboard is never sent back to the top of the page.
test('the keyboard alone presents the final, and Space on the last step starts the clock', async ({
  page,
}) => {
  const { stub, presses } = await openFinal(page);
  await button(page, 'Present the Fighters').focus();
  for (const next of ['Next: Chloé Marchand', 'Next: VS', 'Next: comparison']) {
    await page.waitForTimeout(550);
    await page.keyboard.press('Enter');
    await expect(button(page, next)).toBeFocused();
  }
  await page.waitForTimeout(550);
  await page.keyboard.press('Enter');
  await expect(onScreen(page)).toHaveText('On the screen: comparison');
  await expect(control(page)).toBeFocused();
  // One Enter too many moves nothing.
  await page.waitForTimeout(550);
  await page.keyboard.press('Enter');
  await pressSpace(page, { delay: 100 });
  await expect(status(page)).toHaveAttribute('data-status', 'running');
  await expect.poll(() => stub.sent).toEqual(['POST /clock start']);
  expect(presses).toEqual([1, 2, 3, 4]);
});

/** Presses the clock's one large button, and names each button that now stands where it was. */
async function underThePress(page: Page, then: string) {
  const { x, y, width, height } = (await primary(page).boundingBox())!;
  await pressClock(primary(page), 'tap');
  await expect(status(page)).toHaveAttribute('data-status', then);
  return page.evaluate(
    (was) => {
      const found = new Set<string>();
      for (let down = 1; down < was.height; down += 3) {
        const there = document.elementFromPoint(was.x + was.width / 2, was.y + down);
        const button = there?.closest<HTMLElement>('button');
        if (button) found.add(button.dataset['testid'] ?? button.textContent!);
      }
      return [...found];
    },
    { x, y, width, height },
  );
}

// "End match" stands under the clock's large button, and the control over it. When its band went,
// everything moved up, and a quick second tap asked whether to end the bout.
for (const [width, height] of SIZES) {
  for (const step of [null, 2] as const) {
    test(`the clock's button stays under the finger at ${width} x ${height}, ${step ? 'on step 2' : 'before the first press'}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openFinal(page, step);
      await primary(page).scrollIntoViewIfNeeded();
      expect(await underThePress(page, 'running')).toEqual(['clock-primary-button']);
      await expect(control(page)).toHaveCount(0);
      expect(await underThePress(page, 'halted')).toEqual(['clock-primary-button']);
      expect(await underThePress(page, 'running')).toEqual(['clock-primary-button']);
    });
  }
}

test('a pad opened on a bout in play has no empty band', async ({ page }) => {
  const now = new Date().toISOString();
  const { stub } = await openFinal(page, 2);
  stub.row = { ...stub.row, status: 'running', presentation_step: null };
  stub.clock = { status: 'running', activeMs: 0, runningFrom: now, startedAt: now };
  await page.reload();
  await expect(status(page)).toHaveAttribute('data-status', 'running');
  await expect(page.getByTestId('presentation-place')).toHaveCount(0);
});

test('a read of the bout from before the press does not put the old step back', async ({
  page,
}) => {
  const { stub } = await openFinal(page, 1);
  // The bout is read again, and its answer, with step 1, waits.
  let land!: () => void;
  const held = new Promise<void>((resolve) => (land = resolve));
  let reads = 0;
  const before = { ...stub.row, red_score: 7 };
  await page.route('**/matches/match-1', async (route) => {
    reads += 1;
    if (reads > 1) return route.fallback();
    await held;
    return route.fulfill({ json: before });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => reads).toBe(1);

  await tap(page, 'Next: Chloé Marchand');
  await expect(onScreen(page)).toHaveText('On the screen: Chloé Marchand');
  land();
  // It landed: the rest of it is on the screen, and the step is the one of the press.
  await expect(
    page.locator('[data-testid="scoring-column"][data-side="red"]').getByText('7', { exact: true }),
  ).toBeVisible();
  await expect(onScreen(page)).toHaveText('On the screen: Chloé Marchand');
});

test('a tablet that reloads the bout shows the step the hall sees', async ({ page }) => {
  await openFinal(page, 3);
  await page.reload();
  await expect(onScreen(page)).toHaveText('On the screen: VS');
});

test('the start was pressed on another tablet: the pad says so, and reads the bout and its clock', async ({
  page,
}) => {
  const { stub } = await openFinal(page, 1);
  await page.route('**/matches/match-1/presentation-step', (route) =>
    route.fulfill({ status: 409, json: { code: 'presentation_not_waiting', detail: 'API words' } }),
  );
  const now = new Date().toISOString();
  stub.row = { ...stub.row, status: 'running', presentation_step: null };
  stub.clock = { status: 'running', activeMs: 0, runningFrom: now, startedAt: now };
  await tap(page, 'Next: Chloé Marchand');
  await expect(control(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute('data-status', 'running');
});

test('the organiser turned the setting off: the press is refused, and the control goes', async ({
  page,
}) => {
  const { stub } = await openFinal(page, 1);
  await page.route('**/matches/match-1/presentation-step', (route) =>
    route.fulfill({ status: 409, json: { code: 'presentation_not_offered', detail: 'API words' } }),
  );
  await page.route('**/matches/match-1/summary', (route) =>
    route.fulfill({ json: { ...FINAL, phaseType: 'single_elim', presentable: false } }),
  );
  stub.row = { ...stub.row, presentation_step: null };
  await tap(page, 'Next: Chloé Marchand');
  await expect(control(page)).toHaveCount(0);
  await expect(primary(page)).toBeEnabled();
});

/** The tablet kept this bout before the presentation existed: its copy has neither field. */
test('a copy kept before this change opens with no network, and with no control', async ({
  page,
}) => {
  const { stub } = await openFinal(page, 2);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('myclash-staff');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction('reads', 'readwrite').objectStore('reads');
          const get = store.get('bout/match-1');
          get.onsuccess = () => {
            const row = get.result as { body: Record<string, unknown> };
            if (!('presentable' in row.body)) reject(new Error('the copy has no such field'));
            delete row.body['presentable'];
            delete row.body['presentationStep'];
            store.put(row).onsuccess = () => {
              open.result.close();
              resolve();
            };
          };
        };
      }),
  );
  stub.network = 'down';
  await page.reload();
  await expect(page.getByTestId('bout-from-tablet')).toBeVisible();
  await expect(control(page)).toHaveCount(0);
  await pressClock(primary(page), 'tap');
  await expect(status(page)).toHaveAttribute('data-status', 'running');
  expect(errors).toEqual([]);
});

const LONG_FIGHTERS = {
  ...FINAL,
  redName: 'Maximiliane Hohenstein-Wagner',
  blueName: 'Bartholomeus Vandenbergh-Smits',
};
const LONG_TEAMS = {
  ...FINAL,
  ...TEAM_BOUT.summary,
  redName: 'The Longsword Company of the Upper Valley '.repeat(3).slice(0, 120).trim(),
  blueName: 'Compagnie-des-Épées-Réunies-'.repeat(5).slice(0, 120),
};

const widthOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

for (const [width, height] of SIZES) {
  for (const locale of ['en', 'fr'] as const) {
    test(`fits ${width} x ${height} in ${locale}: the longest names, beside the whole scoring pad`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width, height });
      await context.addCookies([
        { name: 'mc_locale', value: locale, url: 'http://localhost:3002' },
      ]);
      for (const [summary, row] of [
        [LONG_FIGHTERS, {}],
        [LONG_TEAMS, TEAM_BOUT.row],
      ] as const) {
        for (const step of [1, 2] as const) {
          await openFinal(page, step, summary, { row });
          const box = (await control(page).boundingBox())!;
          const shown = await control(page).getByRole('button').all();
          expect(shown).toHaveLength(3);
          for (const one of shown) {
            const its = (await one.boundingBox())!;
            expect(its.height).toBeGreaterThanOrEqual(44);
            expect(its.width).toBeGreaterThanOrEqual(44);
            expect(its.x).toBeGreaterThanOrEqual(0);
            expect(its.x + its.width).toBeLessThanOrEqual(width);
          }
          // One band over the scoring, never a second screen of its own.
          expect(box.height).toBeLessThanOrEqual(width < 768 ? 130 : 70);
          const column = page.locator('[data-testid="scoring-column"][data-side="red"]');
          const top = Math.min(
            (await column.boundingBox())!.y,
            (await status(page).boundingBox())!.y,
          );
          expect(top, 'the scoring starts right under it').toBeLessThan(box.y + box.height + 40);
          const wide = await widthOf(page);
          expect(wide, 'the pad fits the width, a tablet held upright too').toBe(width);
          await control(page).evaluate((element) => (element.style.display = 'none'));
          expect(wide, 'it makes the page no wider').toBe(await widthOf(page));
          await page.unrouteAll({ behavior: 'ignoreErrors' });
        }
      }
    });
  }
}
