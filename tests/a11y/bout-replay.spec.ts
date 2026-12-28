/**
 * A finished bout plays again on its public page (rulings 1950 to 1969; the design's tests 7, 8 and 15).
 *
 * The page is drawn on the SERVER: `scripts/e2e-server-api-stub-replay.mjs` holds the bouts. Two stories
 * run on the real clock and write down every paint; the others move the page's clock themselves.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  collectPageIssues,
  expectNoCriticalAxeViolations,
  expectNoPageIssues,
  stubPublicApi,
  waitForPageMain,
} from './helpers';
import { recordMotion } from './motion-recorder';
import { PUBLIC } from './public-pages-stub';

const PHONE = { width: 390, height: 844 };
const BEAT = 800;

const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
const pause = (page: Page) => page.getByRole('button', { name: 'Pause', exact: true });
const line = (page: Page) => page.getByRole('img', { name: /^Running score of/u });
const hit = (page: Page, number: number) => page.locator(`li[data-event-number="${number}"]`);

async function openBout(page: Page, id: string) {
  await stubPublicApi(page);
  await page.goto(`${PUBLIC}/e/test-event/match/${id}`);
  await waitForPageMain(page);
  await expect(play(page)).toBeVisible();
}

/** On a clock that the story moves: `beats` makes the replay go on. */
async function openOnClock(page: Page, id: string) {
  await page.clock.install({ time: new Date('2026-12-28T10:00:00Z') });
  await openBout(page, id);
  await page.clock.pauseAt(new Date('2026-12-28T11:00:00Z'));
}
/** One at a time: React draws each step, and only then is the next timer set. */
async function beats(page: Page, count: number) {
  for (let left = count; left > 0; left -= 1) {
    await page.clock.runFor(Math.min(left, 1) * BEAT);
    await page.evaluate(async () => {
      for (const _ of [1, 2, 3])
        await new Promise((done) => {
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = done;
          port2.postMessage(0);
        });
    });
  }
}

/** The board, the line's own score, the hit that is lit, and what the button says: one read. */
const picture = (page: Page) =>
  page.evaluate(() => {
    const svg = document.querySelector('main svg[role="img"]');
    const numerals = [...document.querySelectorAll('main .motion-numeral')];
    return {
      board: numerals.map((one) => one.textContent).join('–'),
      line: svg?.previousElementSibling?.lastElementChild?.textContent?.replace(':', '–'),
      lit: Number(
        document
          .querySelector('li[data-event-number].bg-background')
          ?.getAttribute('data-event-number') ?? 0,
      ),
      button: [...document.querySelectorAll('main button')]
        .map((one) => one.textContent)
        .find((word) => word === 'Play' || word === 'Pause'),
    };
  });

/** What every paint of the page held, from now on, and where its parts stood. */
interface Paint {
  board: string;
  line: string;
  lit: number;
  round: string | null;
  counter: string | null;
  /** The top of the board, the line, the button and the list; the page's height and its scroll. */
  places: number[];
  /** The names of the shared movements that play. */
  moves: string[];
  at: number;
}
const watchPaints = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main')!;
    const top = (one: Element | null | undefined) =>
      Math.round(one ? one.getBoundingClientRect().top + scrollY : -1);
    const paints: Paint[] = [];
    (window as unknown as { __paints: Paint[] }).__paints = paints;
    const write = () => {
      const svg = main.querySelector('svg[role="img"]');
      const button = [...main.querySelectorAll('button')].find((one) =>
        ['Play', 'Pause'].includes(one.textContent ?? ''),
      );
      const numerals = [...main.querySelectorAll('.motion-numeral')];
      const lit = main.querySelector('li[data-event-number].bg-background');
      paints.push({
        board: numerals.map((one) => one.textContent).join('–'),
        line: svg?.previousElementSibling?.lastElementChild?.textContent?.replace(':', '–') ?? '',
        lit: Number(lit?.getAttribute('data-event-number') ?? 0),
        round: main.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null,
        counter: main.querySelector('p.text-info')?.textContent ?? null,
        places: [
          ...[numerals[0], button, main.querySelector('li[data-event-number]')].map(top),
          document.documentElement.scrollHeight,
          Math.round(scrollY),
        ],
        moves: document
          .getAnimations()
          .map((one) => (one as CSSAnimation).animationName)
          .filter((name) => name?.startsWith('motion-')),
        at: performance.now(),
      });
    };
    new MutationObserver(write).observe(main, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  });
const paintsOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { __paints: Paint[] }).__paints);
/** One after the other, without its repeats. */
const inTurn = <T>(all: T[]) =>
  all.filter((one, at) => at === 0 || JSON.stringify(one) !== JSON.stringify(all[at - 1]));

test('a bout from 1–5 to 7–6 plays in nine seconds: every paint is one step, and nothing jumps', async ({
  page,
}) => {
  const issues = collectPageIssues(page);
  await page.setViewportSize(PHONE);
  await recordMotion(page);
  await openBout(page, 'bout-comeback');
  await play(page).scrollIntoViewIfNeeded();
  await expect.poll(() => picture(page)).toMatchObject({ board: '7–6', lit: 0 });
  await watchPaints(page);
  const winner = page.getByText('🏆 Léa Fontaine');

  await play(page).click();
  await expect(pause(page)).toBeVisible();
  await expect(winner).toHaveCount(1);
  await expect(play(page)).toBeVisible({ timeout: 12_000 });

  const paints = await paintsOf(page);
  const steps = inTurn(paints.map(({ board, line, lit }) => `${lit}: ${board} | ${line}`));
  const boards = ['0–0', '0–2', '1–2', '1–3', '1–5', '2–5', '4–5', '4–5', '5–5', '5–6', '7–6'];
  expect(steps).toEqual([
    ...boards.map((board, number) => `${number}: ${board} | ${board}`),
    '0: 7–6 | 7–6',
  ]);
  const length = paints.at(-1)!.at - paints[0]!.at;
  expect(length).toBeGreaterThan(8_300);
  expect(length).toBeLessThan(10_500);

  // Nothing on the page went to another place, and the page did not scroll.
  expect(inTurn(paints.map(({ places }) => places))).toHaveLength(1);
  // The two numbers slide into their place, upwards; nothing else moves.
  const moves = new Set(paints.flatMap((paint) => paint.moves));
  expect([...moves].sort()).toEqual(['motion-tick-out-up', 'motion-tick-up']);
  expect(await page.evaluate(() => window.__motion)).toEqual({ glides: [], transitions: [] });

  await expect(page.getByRole('status').filter({ hasText: 'End of the replay' })).toHaveText(
    'End of the replay: Léa Fontaine 7, Marc Petit 6',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expectNoPageIssues(issues);
});

test('a series of ten duels plays in 15 seconds: the chosen duel stays in view, and nothing jumps', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openBout(page, 'bout-of-ten-duels');
  const strip = page.getByRole('tablist', { name: 'Duels' });
  /** Is the chosen button whole inside its track? */
  const inView = () =>
    strip.evaluate((track) => {
      const own = track.querySelector('[aria-selected="true"]')!.getBoundingClientRect();
      const box = track.getBoundingClientRect();
      return own.left >= box.left - 1 && own.right <= box.right + 1;
    });
  expect(await inView()).toBe(true);
  for (const tab of await strip.getByRole('tab').all()) {
    const box = (await tab.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await play(page).scrollIntoViewIfNeeded();
  await watchPaints(page);
  await play(page).click();
  for (const round of ['3', '6', '9', 'Extra duel']) {
    await expect(strip.getByRole('tab', { name: round, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await inView()).toBe(true);
  }
  await expect(play(page)).toBeVisible({ timeout: 10_000 });

  const paints = await paintsOf(page);
  expect(paints.at(-1)!.at - paints[0]!.at).toBeLessThan(16_000);
  expect(inTurn(paints.map(({ places }) => places))).toHaveLength(1);
  expect(inTurn(paints.map(({ round }) => round))).toEqual([
    ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    'Extra duel',
  ]);
  const counters = inTurn(paints.map(({ counter }) => counter));
  expect(counters[0]).toBe('Duel 1 of 10 · 0–0');
  // The last rest is the result as the page prints it, with no pill.
  expect(counters.slice(-2)).toEqual(['Extra duel · 5–5', null]);
  expect(paints.at(-1)!.board).toBe('6–5');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a best of 3 plays its rounds one after the other, and a round’s button pauses it there', async ({
  page,
}) => {
  await openOnClock(page, 'bout-best-of-3');
  const chosen = page.getByRole('tab', { selected: true });
  const counter = page.getByText(/^Round \d\/3/u);
  await play(page).click();
  await expect(counter).toHaveText('Round 1/3 · Rounds 0–0');
  await beats(page, 4);
  // The rest after round 1: its last score, and the round is won.
  expect(await picture(page)).toEqual({ board: '2–1', line: '2–1', lit: 3, button: 'Pause' });
  await expect(counter).toHaveText('Round 1/3 · Rounds 1–0');
  await beats(page, 1.5);
  await expect(chosen).toHaveText('2');
  expect(await picture(page)).toEqual({ board: '0–0', line: '0–0', lit: 0, button: 'Pause' });

  await page.getByRole('tab', { name: '3', exact: true }).click();
  expect(await picture(page)).toEqual({ board: '0–0', line: '0–0', lit: 0, button: 'Play' });
  await expect(counter).toHaveText('Round 3/3 · Rounds 1–1');
  await play(page).click();
  await beats(page, 4);
  expect(await picture(page)).toEqual({ board: '3–0', line: '3–0', lit: 9, button: 'Pause' });
  await expect(counter).toHaveText('Round 3/3 · Rounds 2–1');
  await beats(page, 1);
  expect(await picture(page)).toEqual({ board: '3–0', line: '3–0', lit: 0, button: 'Play' });
});

test('a duel that nobody fought is as high as a line, so the button under it stands still', async ({
  page,
}) => {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await openBout(page, 'bout-of-duels');
    const before = (await play(page).boundingBox())!.y;
    await page.getByRole('tab', { name: '2', exact: true }).click();
    await expect(page.getByText('This duel has no exchanges.')).toBeVisible();
    expect(Math.abs((await play(page).boundingBox())!.y - before)).toBeLessThanOrEqual(1);
  }
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true, viewport: PHONE });

  test('a tap on the line and on the list stops it there, and Play goes on from there', async ({
    page,
  }) => {
    await openOnClock(page, 'bout-comeback');
    await play(page).tap();
    await beats(page, 2);
    expect(await picture(page)).toMatchObject({ board: '1–2', lit: 2, button: 'Pause' });

    // The end of the line is the last hit.
    const box = (await line(page).boundingBox())!;
    await page.touchscreen.tap(box.x + box.width - 14, box.y + box.height / 2);
    expect(await picture(page)).toEqual({ board: '7–6', line: '7–6', lit: 10, button: 'Play' });
    await hit(page, 4).tap();
    expect(await picture(page)).toEqual({ board: '1–5', line: '1–5', lit: 4, button: 'Play' });
    await beats(page, 20);
    expect((await picture(page)).lit).toBe(4);
    await play(page).tap();
    await beats(page, 1);
    expect(await picture(page)).toEqual({ board: '2–5', line: '2–5', lit: 5, button: 'Pause' });
  });
});

test('with the keyboard and a mouse: a passing mouse changes nothing, a key stops it, Escape does not', async ({
  page,
}) => {
  await openOnClock(page, 'bout-comeback');
  await play(page).focus();
  await page.keyboard.press('Enter');
  await beats(page, 3);
  const atThree = { board: '1–3', line: '1–3', lit: 3 };
  await hit(page, 9).hover();
  await line(page).hover();
  await hit(page, 1).hover();
  expect(await picture(page)).toEqual({ ...atThree, button: 'Pause' });

  await line(page).focus();
  await page.keyboard.press('Escape');
  expect(await picture(page)).toEqual({ ...atThree, button: 'Pause' });
  await page.keyboard.press('ArrowRight');
  expect(await picture(page)).toEqual({ board: '1–5', line: '1–5', lit: 4, button: 'Play' });
  await page.keyboard.press('Home');
  expect(await picture(page)).toEqual({ board: '0–0', line: '0–0', lit: 0, button: 'Play' });
});

test('a phone that locks: it stands where it stopped, on Pause', async ({ page }) => {
  await openOnClock(page, 'bout-comeback');
  await play(page).click();
  await beats(page, 5);
  const lock = (state: string) =>
    page.evaluate((now) => {
      Object.defineProperty(document, 'visibilityState', { value: now, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await lock('hidden');
  await page.clock.runFor(600_000);
  await lock('visible');
  expect(await picture(page)).toEqual({ board: '2–5', line: '2–5', lit: 5, button: 'Play' });
});

test('with less motion it plays, only after the press, and nothing slides', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openOnClock(page, 'bout-comeback');
  await beats(page, 5);
  expect(await picture(page)).toMatchObject({ board: '7–6', button: 'Play' });
  await watchPaints(page);
  await play(page).click();
  for (const board of ['0–0', '0–2', '1–2', '1–3']) {
    expect(await picture(page)).toMatchObject({ board, line: board });
    await beats(page, 1);
  }
  const paints = await paintsOf(page);
  expect(paints.length).toBeGreaterThan(3);
  expect(paints.flatMap(({ moves }) => moves)).toEqual([]);
});

test('a screen reader: the line’s sentence is silent while it plays, and the accessibility checks pass', async ({
  page,
}) => {
  // On the real clock: the checks wait on timers of their own.
  await openBout(page, 'bout-best-of-3');
  await expectNoCriticalAxeViolations(page);
  const live = page.locator('main [aria-live="polite"]').filter({ hasText: /\S/u });
  await expect(live).toHaveCount(1);
  await play(page).click();
  await expect.poll(async () => (await picture(page)).lit).toBe(1);
  await expect(live).toHaveCount(0);
  await expectNoCriticalAxeViolations(page);
  await pause(page).click();
  await expect(live).toHaveText(/^#\d · Léa Fontaine \d – Marc Petit \d/u);
  await expectNoCriticalAxeViolations(page);
});

for (const [locale, word, end] of [
  ['en', 'Play', 'End of the replay: Léa Fontaine 7, Marc Petit 6'],
  ['fr', 'Lecture', 'Fin de la relecture : Léa Fontaine 7, Marc Petit 6'],
] as const)
  test(`${locale}: Play is in the page that the server sends, and the browser draws the same`, async ({
    page,
    context,
  }) => {
    const issues = collectPageIssues(page);
    await context.addCookies([{ name: 'mc_locale', value: locale, url: PUBLIC }]);
    const sent = await context.request.get(`${PUBLIC}/e/test-event/match/bout-comeback`);
    expect(await sent.text()).toMatch(new RegExp(`</svg>${word}</button>`, 'u'));

    await page.clock.install({ time: new Date('2026-12-28T10:00:00Z') });
    await stubPublicApi(page);
    await page.goto(`${PUBLIC}/e/test-event/match/bout-comeback`);
    await waitForPageMain(page);
    const button = page.getByRole('button', { name: word, exact: true });
    await expect(button).toBeVisible();
    await page.clock.pauseAt(new Date('2026-12-28T11:00:00Z'));
    await button.click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await beats(page, 11);
    await expect(button).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: end })).toHaveCount(1);
    await expectNoPageIssues(issues);
  });
