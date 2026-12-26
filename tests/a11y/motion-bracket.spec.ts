/**
 * Moment 3 of the motion layer: a bracket bout ends, the winner's score is stamped and the name
 * slides into the next bout's card (`docs/superpowers/archive/specs/2026-12-25-motion-layer-design.md`).
 *
 * The server draws a bracket of four with its bronze bout (`scripts/e2e-server-api-stub-bracket.mjs`).
 * No socket answers here, so the board polls, and a live change is the next poll's answer. The page's
 * clock stands still at each change, so the class of a movement stays until the story moves the clock
 * on, and the movement itself is held at its first frame. What moves is read from the browser's own
 * list, in one read with the names and the scores it belongs to.
 */
import { expect, test, type Page } from '@playwright/test';
import { bracketOf, SEMI_FINALS } from '../../scripts/e2e-server-api-stub-bracket.mjs';
import { stubPublicApi, waitForPageMain } from './helpers';
import { PUBLIC } from './public-pages-stub';

const START = new Date('2027-06-12T08:00:00.000Z');
const POLL_MS = 30_000;

/** Ada beat Mary: she goes to the final, Mary to the bronze bout. */
const ONE_SEMI = {
  ...SEMI_FINALS,
  sf1: { ...SEMI_FINALS.sf1, winner: 'ada' },
  final: { red: 'ada' },
  bronze: { red: 'mary' },
};

interface Board {
  /** What the next read answers. */
  cards: object;
  reads: number;
}

/** Each card as it reads, and each of its parts that moves: `<card>: <text> <animation>`. */
const picture = (page: Page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('[data-bracket-slot-id]')];
    const idOf = (card: Element | null | undefined) => card?.getAttribute('data-bracket-slot-id');
    return {
      cards: Object.fromEntries(
        cards.map((card) => [
          idOf(card),
          [...card.querySelectorAll('span.truncate, span.font-mono.tabular-nums')]
            .map((part) => part.textContent)
            .join(' '),
        ]),
      ),
      moving: document
        .getAnimations()
        .map((one) => ({
          name: (one as CSSAnimation).animationName,
          target: (one.effect as KeyframeEffect).target,
        }))
        .filter(({ name, target }) => name && target?.closest('[data-bracket-slot-id]'))
        .map(
          ({ name, target }) =>
            `${idOf(target?.closest('[data-bracket-slot-id]'))}: ${target?.textContent} ${name}`,
        )
        .sort(),
    };
  });

/** What the board reads with nobody on it, and with its four Fighters. */
const EMPTY_BOARD = { sf1: '- - - -', sf2: '- - - -', final: '- - - -', bronze: '- - - -' };
const SEMIS_BOARD = {
  ...EMPTY_BOARD,
  sf1: 'Ada Lovelace - Mary Somerville -',
  sf2: 'Grace Hopper - Emmy Noether -',
};

/** Opens the bracket, and stops the page's clock before its first read is answered. */
async function openBoard(page: Page, tournament: string, first: object) {
  const board: Board = { cards: first, reads: 0 };
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.clock.install({ time: START });
  await stubPublicApi(page);
  await page.route(`**/tournaments/${tournament}/pools-with-matches`, (route) =>
    route.fulfill({ json: { pools: [] } }),
  );
  // The other tab's tables: no story here looks at them.
  await page.route('**/pool-standings?mode=*', (route) => route.fulfill({ status: 500, json: {} }));
  await page.route(`**/tournaments/${tournament}/standings`, async (route) => {
    board.reads += 1;
    await held;
    await route.fulfill({ json: bracketOf(board.cards) });
  });
  await page.goto(`${PUBLIC}/e/test-event/t/${tournament}#bracket`);
  await waitForPageMain(page);
  await expect(page.locator('#panel-bracket')).toBeVisible();
  await expect.poll(() => board.reads, { timeout: 20_000 }).toBeGreaterThan(0);
  await page.addStyleTag({ content: '* { animation-play-state: paused !important; }' });
  await page.clock.pauseAt(new Date(START.getTime() + 120_000));
  const drawn = await picture(page);
  answer();
  return { board, drawn };
}

/** One more poll: its answer lands on a clock that stands still. */
async function nextPoll(page: Page, board: Board, cards: object) {
  board.cards = cards;
  const before = board.reads;
  await page.clock.fastForward(POLL_MS);
  await expect.poll(() => board.reads).toBeGreaterThan(before);
}

/** The semi-finals, their first read landed; then the first one ends, and three parts move. */
async function endSemiFinal(page: Page) {
  const { board, drawn } = await openBoard(page, 'epee-semis', {
    ...SEMI_FINALS,
    // A mark that the first read has landed: the server's picture has no bronze Fighter.
    bronze: { blue: 'emmy' },
  });
  expect(drawn).toEqual({ cards: SEMIS_BOARD, moving: [] });
  await expect
    .poll(() => picture(page))
    .toEqual({ cards: { ...SEMIS_BOARD, bronze: '- - Emmy Noether -' }, moving: [] });

  await nextPoll(page, board, { ...ONE_SEMI, bronze: { red: 'mary', blue: 'emmy' } });
  await expect
    .poll(() => picture(page))
    .toEqual({
      cards: {
        sf1: 'Ada Lovelace 5 Mary Somerville 3',
        sf2: SEMIS_BOARD.sf2,
        final: 'Ada Lovelace - - -',
        bronze: 'Mary Somerville - Emmy Noether -',
      },
      moving: [
        'bronze: Mary Somerville motion-slide-in',
        'final: Ada Lovelace motion-slide-in',
        'sf1: 5 motion-stamp',
      ],
    });
  return board;
}

test("a semi-final ends: its winner's score is stamped, and both names slide into their next card", async ({
  page,
}) => {
  await endSemiFinal(page);
});

test('the board, left for the standings and shown again, does not play it twice', async ({
  page,
}) => {
  await endSemiFinal(page);
  await page.clock.fastForward(500);
  await page.getByRole('tab', { name: 'Standings' }).click();
  await expect(page.locator('#panel-bracket')).toBeHidden();
  await page.getByRole('tab', { name: 'Bracket' }).click();
  await expect(page.locator('#panel-bracket')).toBeVisible();
  const { cards, moving } = await picture(page);
  expect(cards.final).toBe('Ada Lovelace - - -');
  expect(moving).toEqual([]);
});

test('a name that arrives behind another tab does not wait for the reader', async ({ page }) => {
  const board = await endSemiFinal(page);
  await page.clock.fastForward(500);
  await page.getByRole('tab', { name: 'Standings' }).click();
  await nextPoll(page, board, {
    ...ONE_SEMI,
    sf2: { ...SEMI_FINALS.sf2, winner: 'grace' },
    final: { red: 'ada', blue: 'grace' },
    bronze: { red: 'mary', blue: 'emmy' },
  });
  const final = async () => (await picture(page)).cards.final;
  await expect.poll(final).toBe('Ada Lovelace - Grace Hopper -');
  await page.clock.fastForward(500);
  await page.getByRole('tab', { name: 'Bracket' }).click();
  await expect(page.locator('#panel-bracket')).toBeVisible();
  expect((await picture(page)).moving).toEqual([]);
});

test('the board, unfolded and folded, does not move', async ({ page }) => {
  await endSemiFinal(page);
  await page.clock.fastForward(500);
  await page.getByRole('button', { name: 'Show referees' }).click();
  await expect(page.getByText('Rita Ref')).toBeVisible();
  expect((await picture(page)).moving).toEqual([]);
  await page.getByRole('button', { name: 'Hide referees' }).click();
  await expect(page.getByText('Rita Ref')).toHaveCount(0);
  expect((await picture(page)).moving).toEqual([]);
});

test('the first read fills two sides of an empty bracket: nothing moves (call O)', async ({
  page,
}) => {
  const { drawn } = await openBoard(page, 'epee-empty', { sf1: SEMI_FINALS.sf1 });
  expect(drawn).toEqual({ cards: EMPTY_BOARD, moving: [] });
  await expect
    .poll(() => picture(page))
    .toEqual({ cards: { ...EMPTY_BOARD, sf1: SEMIS_BOARD.sf1 }, moving: [] });
});

test('one read fills five sides: a catch-up, and nothing moves (call Q)', async ({ page }) => {
  const { board } = await openBoard(page, 'epee-empty', { sf1: { red: 'ada' } });
  await expect.poll(async () => (await picture(page)).cards.sf1).toBe('Ada Lovelace - - -');

  await nextPoll(page, board, { ...SEMI_FINALS, final: { red: 'ada' }, bronze: { red: 'mary' } });
  await expect
    .poll(() => picture(page))
    .toEqual({
      cards: { ...SEMIS_BOARD, final: 'Ada Lovelace - - -', bronze: 'Mary Somerville - - -' },
      moving: [],
    });
});
