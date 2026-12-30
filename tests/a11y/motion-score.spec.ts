/**
 * Moment 1 of the motion layer: a score that changes ticks, and a new Exchange enters
 * (`docs/superpowers/archive/specs/2026-12-25-motion-layer-design.md`).
 *
 * No socket answers here, so both surfaces poll, and a live change is the next poll's answer. Each
 * story freezes the page's clock before its change: the timer that ends a movement runs on that
 * clock, so the class of a movement stays until the story moves the clock on. The movement itself is
 * the browser's and ends by itself, so it is held at its first frame. What moves is read from the
 * browser's own list, which names an animation only if its keyframe exists, in one read with the text
 * it belongs to.
 */
import { expect, test, type Page } from '@playwright/test';
import { stubPublicApi, waitForPageMain } from './helpers';
import { boardBout, liveState, PUBLIC } from './public-pages-stub';
import {
  BOARD,
  BOUT,
  HALTED,
  NEXT_BOUT,
  PISTE_TV,
  stubBout,
  stubPisteTv,
  type PisteBoard,
} from './tv-stub';

const START = new Date('2027-06-12T08:00:00.000Z');
/** The longest poll here, the live board's. The bout's page asks each 5 s, the TV each 10 s. */
const NEXT_POLL_MS = 30_000;

/** The bout's Exchanges 1 to `count`: one clean hit each, red's. */
const hits = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `hit-${index + 1}`,
    sequence: index + 1,
    type: 'clean',
    voided: false,
    occurredAt: new Date(START.getTime() + index * 1_000).toISOString(),
    clockTimeMs: (index + 1) * 5_000,
    scoringSide: 'red',
    scoreDelta: 1,
    round_number: 1,
  }));

/** The two numbers and the rows of the history, newest first, each with what it plays. */
const picture = (page: Page) =>
  page.evaluate(() => {
    const plays = (element: Element) =>
      (element.getAnimations()[0] as CSSAnimation | undefined)?.animationName ?? 'none';
    const scores = [...document.querySelectorAll('.motion-numeral > span')];
    const rows = [...document.querySelectorAll('ol li[data-event-number]')];
    return {
      scores: scores.map((one) => [one.textContent, plays(one)]),
      rows: rows.map((row) => [`#${row.getAttribute('data-event-number')}`, plays(row)]),
    };
  });

const still = (...texts: string[]) => texts.map((text) => [text, 'none']);

/** What a screen reader is told of the page's links: Chromium's own tree, generated text included. */
async function linkNames(page: Page) {
  const browser = await page.context().newCDPSession(page);
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  await browser.detach();
  return nodes
    .filter((node) => node.role?.value === 'link')
    .map((node) => String(node.name?.value ?? ''));
}

/** Every shared movement of the page, the number that goes away among them. */
const moving = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .map((one) => (one as CSSAnimation).animationName)
      .filter((name) => name?.startsWith('motion-')),
  );

/**
 * Stops the page's clock, once the poll that the jump itself sets off has been answered; and holds
 * each movement from here on at its first frame.
 */
async function freeze(page: Page, polls: () => number) {
  await page.addStyleTag({
    content: '*, *::after { animation-play-state: paused !important; }',
  });
  const before = polls();
  await page.clock.pauseAt(new Date(START.getTime() + 120_000));
  await expect.poll(polls).toBeGreaterThan(before);
}

/** One more poll: its answer lands on a clock that stands still. */
async function nextPoll(page: Page, polls: () => number) {
  const before = polls();
  await page.clock.fastForward(NEXT_POLL_MS);
  await expect.poll(polls).toBeGreaterThan(before);
}

// ── The bout's public page ───────────────────────────────────────

interface BoutPage {
  row: Record<string, unknown>;
  exchanges: object[];
  /** How many times each of the two reads was asked. */
  asked: { row: number; exchanges: number };
  polls: () => number;
  /** The reads wait for it before they answer. */
  held: Promise<void>;
}

/**
 * The server draws the bout at 3–2 (`scripts/e2e-server-api-stub.mjs`), with no Exchange; `red` is
 * its red score in the polls, and `exchanges` its Exchanges there.
 */
async function openBoutPage(
  page: Page,
  { red = 3, exchanges = hits(5), held = Promise.resolve() } = {},
) {
  const bout: BoutPage = {
    row: {
      id: 'bout-in-play',
      status: 'running',
      red_score: red,
      blue_score: 2,
      red_registration_id: 'r-red',
      blue_registration_id: 'r-blue',
      current_round: 1,
    },
    exchanges,
    asked: { row: 0, exchanges: 0 },
    polls: () => Math.min(bout.asked.row, bout.asked.exchanges),
    held,
  };
  await page.clock.install({ time: START });
  await stubPublicApi(page);
  for (const list of ['penalties', 'score-corrections', 'protests', 'lineups'])
    await page.route(`**/api/v1/matches/bout-in-play/${list}`, (route) =>
      route.fulfill({ json: [] }),
    );
  await page.route('**/api/v1/matches/bout-in-play', async (route) => {
    const json = bout.row;
    bout.asked.row += 1;
    await bout.held;
    await route.fulfill({ json });
  });
  await page.route('**/api/v1/matches/bout-in-play/exchanges', async (route) => {
    const json = bout.exchanges;
    bout.asked.exchanges += 1;
    await bout.held;
    await route.fulfill({ json });
  });
  await page.goto(`${PUBLIC}/e/test-event/match/bout-in-play`);
  await waitForPageMain(page);
  await expect.poll(bout.polls, { timeout: 20_000 }).toBeGreaterThan(0);
  return bout;
}

/** The page after its first poll, which said what the server said, on a clock that stands still. */
async function openLandedBoutPage(page: Page) {
  const bout = await openBoutPage(page);
  await expect(page.locator('li[data-event-number]')).toHaveCount(5);
  await freeze(page, bout.polls);
  return bout;
}

test('a hit lands: the score ticks up and its row enters; an undo ticks down and its row is gone', async ({
  page,
}) => {
  const bout = await openLandedBoutPage(page);

  bout.row = { ...bout.row, red_score: 4 };
  bout.exchanges = hits(6);
  await nextPoll(page, bout.polls);
  const rows = still('#5', '#4', '#3', '#2', '#1');
  await expect
    .poll(() => picture(page))
    .toEqual({
      scores: [
        ['4', 'motion-tick-up'],
        ['2', 'none'],
      ],
      rows: [['#6', 'motion-enter'], ...rows],
    });
  // The number that goes away is drawn by the stylesheet, with nothing to say to a screen reader.
  const outgoing = page.locator('.motion-tick-up');
  expect(await outgoing.evaluate((one) => getComputedStyle(one, '::after').content)).toBe(
    '"3" / ""',
  );
  expect((await moving(page)).sort()).toEqual([
    'motion-enter',
    'motion-tick-out-up',
    'motion-tick-up',
  ]);

  bout.row = { ...bout.row, red_score: 3 };
  bout.exchanges = hits(5);
  await nextPoll(page, bout.polls);
  await expect
    .poll(() => picture(page))
    .toEqual({
      scores: [
        ['3', 'motion-tick-down'],
        ['2', 'none'],
      ],
      rows,
    });
});

test('the first poll corrects what the server drew: nothing moves (call O)', async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  // Two Exchanges and not five: a catch-up of five would be still in any case (call Q).
  const bout = await openBoutPage(page, { red: 5, exchanges: hits(2), held });
  expect(await picture(page)).toEqual({ scores: still('3', '2'), rows: [] });
  await freeze(page, bout.polls);

  answer();
  await expect
    .poll(() => picture(page))
    .toEqual({ scores: still('5', '2'), rows: still('#2', '#1') });
  expect(await moving(page)).toEqual([]);
});

test('a best-of starts its next round: 3–2 to 0–0 is still, and the first hit ticks (ruling 1819)', async ({
  page,
}) => {
  const bout = await openLandedBoutPage(page);

  bout.row = { ...bout.row, red_score: 0, blue_score: 0, current_round: 2 };
  await nextPoll(page, bout.polls);
  await expect.poll(async () => (await picture(page)).scores).toEqual(still('0', '0'));

  bout.row = { ...bout.row, red_score: 1 };
  await nextPoll(page, bout.polls);
  await expect
    .poll(async () => (await picture(page)).scores)
    .toEqual([
      ['1', 'motion-tick-up'],
      ['0', 'none'],
    ]);
});

test.describe('with less motion', () => {
  /** The next hit: its number and its row are there, and nothing plays. */
  async function hitIsStill(page: Page, bout: BoutPage) {
    bout.row = { ...bout.row, red_score: 4 };
    bout.exchanges = hits(6);
    await nextPoll(page, bout.polls);
    await expect
      .poll(() => picture(page))
      .toEqual({
        scores: still('4', '2'),
        rows: still('#6', '#5', '#4', '#3', '#2', '#1'),
      });
    // The change was seen: it is the stylesheet that plays nothing.
    await expect(page.locator('.motion-tick-up')).toHaveCount(1);
    await expect(page.locator('li.motion-enter')).toHaveCount(1);
  }

  test('from the start: the new score is there, and nothing moves', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await hitIsStill(page, await openLandedBoutPage(page));
  });

  test('switched on while the page is open: the next change does not move', async ({ page }) => {
    const bout = await openLandedBoutPage(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await hitIsStill(page, bout);
  });
});

// ── The three live blocks of an Event ────────────────────────────

for (const [where, path] of [
  ['the Event home', '/e/test-event/home'],
  ['the live board', '/e/test-event/live'],
  ["the Event's screen", '/e/test-event/display'],
] as const) {
  test(`${where}: a score that changes ticks`, async ({ page }) => {
    const board = { red: 5, reads: 0 };
    const lice = { id: 'lice-1', name: 'Piste 1', sortOrder: 1 };
    await page.clock.install({ time: START });
    await stubPublicApi(page);
    await page.route('**/api/v1/events/test-event/live-state', (route) => {
      board.reads += 1;
      const runningMatch = boardBout('M01', { redScore: board.red });
      return route.fulfill({ json: liveState([{ lice, runningMatch, nextMatch: null }]) });
    });
    await page.goto(`${PUBLIC}${path}`);
    // The Event home's server drew 2–1: the first read corrects it.
    await expect.poll(async () => (await picture(page)).scores[0]?.[0]).toBe('5');
    await freeze(page, () => board.reads);

    board.red = 6;
    await nextPoll(page, () => board.reads);
    await expect
      .poll(async () => (await picture(page)).scores)
      .toEqual([
        ['6', 'motion-tick-up'],
        ['3', 'none'],
      ]);
    // The whole card is a link: while its score ticks, its name holds the new number alone.
    const card = (await linkNames(page)).filter((name) => name.includes('Ada Lovelace'));
    expect(card).toEqual([expect.stringMatching(/\D6\s*–\s*3(?!\d)/)]);
  });
}

// ── The piste's TV ───────────────────────────────────────────────

/** The screen on its bout at 5–3 with two Exchanges, on a clock that stands still. */
async function openTv(page: Page): Promise<{ tv: PisteBoard; polls: () => number }> {
  await page.clock.install({ time: START });
  // The Event hides something, so the screen reads its piste every five seconds (`BOARD`).
  const tv = await stubPisteTv(page, { board: { ...BOARD, hiddenFromPublic: true } });
  tv.exchanges = hits(2);
  let answered = 0;
  page.on('response', (response) => {
    if (response.url().includes('/matches/m-1/exchanges')) answered += 1;
  });
  const polls = () => answered;
  await page.goto(PISTE_TV);
  await expect(page.locator('li[data-event-number]')).toHaveCount(2, { timeout: 15_000 });
  // The second read is the poll's own first one: from here on the screen polls.
  await expect.poll(polls, { timeout: 20_000 }).toBeGreaterThan(1);
  await freeze(page, polls);
  return { tv, polls };
}

test('the TV: a hit ticks and its row enters, a catch-up of six rows enters none (call Q)', async ({
  page,
}) => {
  const { tv, polls } = await openTv(page);
  await expect
    .poll(() => picture(page))
    .toEqual({ scores: still('5', '3'), rows: still('#2', '#1') });

  tv.bout = { ...BOUT, redScore: 6 };
  tv.exchanges = hits(3);
  await nextPoll(page, polls);
  await expect
    .poll(() => picture(page))
    .toEqual({
      scores: [
        ['6', 'motion-tick-up'],
        ['3', 'none'],
      ],
      rows: [['#3', 'motion-enter'], ...still('#2', '#1')],
    });

  tv.exchanges = hits(9);
  await nextPoll(page, polls);
  await expect
    .poll(async () => (await picture(page)).rows)
    .toEqual(still('#9', '#8', '#7', '#6', '#5', '#4', '#3', '#2', '#1'));
});

test('the piste takes its next bout: no number ticks and no row enters (call N)', async ({
  page,
}) => {
  const { tv } = await openTv(page);
  // The next bout has its first hit already: 5–3 to 1–0, so it is not the fall to 0 that is still.
  const nextBout = { ...NEXT_BOUT, status: 'paused', redScore: 1 };
  await stubBout(page, 'm-2', nextBout, HALTED, [{ ...hits(1)[0], id: 'hit-of-m-2' }]);

  tv.answer = { ...BOARD, hiddenFromPublic: true, current: { id: 'm-2' } };
  await nextPoll(page, () => tv.reads);
  await expect.poll(() => picture(page)).toEqual({ scores: still('1', '0'), rows: still('#1') });
});
