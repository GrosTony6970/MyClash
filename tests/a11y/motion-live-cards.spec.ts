/**
 * Moment 4 of the motion layer: on the Event's home and on the Event's screen, a card that arrives
 * fades in, a card that leaves fades out, and the others glide to their place
 * (`docs/superpowers/archive/specs/2026-12-25-motion-layer-design.md`).
 *
 * No socket answers here, so both blocks poll, and a live change is the next poll's answer. The page's
 * clock stands still at each change, so a card that leaves stays until the story moves the clock on,
 * and a fade is held at its first frame. The recorder writes each glide down as it starts. The cards
 * and the glides are read in one `page.evaluate`.
 */
import { expect, test, type Page } from '@playwright/test';
import { collectPageIssues, expectNoPageIssues, stubPublicApi, waitForPageMain } from './helpers';
import { recordMotion } from './motion-recorder';
import { boardBout, liveState, PUBLIC } from './public-pages-stub';

const START = new Date('2027-06-12T08:00:00.000Z');
const POLL_MS = 30_000;
/** `LEAVE_MS` of `packages/ui/src/motion/lengths.ts`. */
const LEAVE_MS = 240;

const HOME = '/e/test-event/home';
const SCREEN = '/e/test-event/display';

/** One piste, by the ids of its bout in play and of its next bout. */
const piste = (number: number, playing: string | null, next: string | null = null) => ({
  lice: { id: `piste-${number}`, name: `Piste ${number}`, sortOrder: number },
  runningMatch: playing && boardBout(playing),
  nextMatch: next && boardBout(next, { status: 'scheduled' }),
});

interface Board {
  /** What the next read answers. */
  pistes: object[];
  /** The next read waits for it before it answers. */
  held: Promise<void>;
  reads: number;
}

/** A read that waits, and what lets it answer. */
function holding() {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  return { held, answer };
}

/**
 * The cards of the three lists, each with what it plays and with what keeps it from a hand and from a
 * screen reader; the place of each card in its list; and the glides so far.
 */
const picture = (page: Page) =>
  page.evaluate(() => {
    const places: Record<string, { x: number; y: number }> = {};
    const cardsUnder = (heading: string) => {
      const title = [...document.querySelectorAll('main h2')].find(
        (one) => one.textContent?.trim() === heading,
      );
      if (!title) return 'no heading';
      const cards = title.closest('section')!.querySelectorAll<HTMLElement>('[data-glide-id]');
      return [...cards].map((card) => {
        const id = card.dataset.glideId ?? '';
        const list = card.parentElement!;
        places[id] = { x: card.offsetLeft - list.offsetLeft, y: card.offsetTop - list.offsetTop };
        const plays = card
          .getAnimations()
          .map((one) => (one as CSSAnimation).animationName)
          .filter(Boolean);
        const kept = [card.inert && 'inert', card.ariaHidden === 'true' && 'hidden'];
        return [id, ...plays, ...kept.filter(Boolean)].join(' ');
      });
    };
    return {
      live: cardsUnder('Live now'),
      next: cardsUnder('Schedule highlights'),
      screen: cardsUnder('Now live'),
      places,
      glides: window.__motion.glides,
    };
  });

type Picture = Awaited<ReturnType<typeof picture>>;

/** One glide, from the card's old place to its new one, and drawn there by the browser. */
function glideOf(id: string, before: Picture, now: Picture) {
  const x = before.places[id]!.x - now.places[id]!.x;
  const y = before.places[id]!.y - now.places[id]!.y;
  return { id, from: `translate(${x}px, ${y}px)`, shift: { x, y } };
}

/** Opens the page. `held`: the browser's first reads wait for it before they answer. */
async function open(page: Page, path: string, pistes: object[], held = Promise.resolve()) {
  const board: Board = { pistes, held, reads: 0 };
  await page.clock.install({ time: START });
  await recordMotion(page);
  await stubPublicApi(page);
  // A socket that cannot connect is a console error: shut it as a server would.
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => socket.close());
  await page.route('**/api/v1/events/test-event/live-state', async (route) => {
    const answer = { json: liveState(board.pistes) };
    const wait = board.held;
    board.reads += 1;
    await wait;
    await route.fulfill(answer);
  });
  await page.goto(`${PUBLIC}${path}`);
  await waitForPageMain(page);
  await expect.poll(() => board.reads, { timeout: 20_000 }).toBeGreaterThan(0);
  return board;
}

/** Stops the page's clock, once the poll that the jump sets off was asked; holds each fade at its start. */
async function freeze(page: Page, board: Board) {
  await page.addStyleTag({ content: '* { animation-play-state: paused !important; }' });
  const before = board.reads;
  await page.clock.pauseAt(new Date(START.getTime() + 120_000));
  await expect.poll(() => board.reads).toBeGreaterThan(before);
}

/** The page with its first read landed, which drew every card still, on a clock that stands still. */
async function openLanded(page: Page, path: string, pistes: object[], cards: Partial<Picture>) {
  const board = await open(page, path, pistes);
  await expect.poll(() => picture(page)).toMatchObject({ ...cards, glides: [] });
  await freeze(page, board);
  const before = await picture(page);
  expect(before).toMatchObject({ ...cards, glides: [] });
  return { board, before };
}

/** One more poll asks, on a clock that stands still. */
async function ask(page: Page, board: Board, pistes: object[]) {
  board.pistes = pistes;
  const before = board.reads;
  await page.clock.fastForward(POLL_MS);
  await expect.poll(() => board.reads).toBeGreaterThan(before);
}

/** One more poll, and the cards that its answer gives. */
async function nextPoll(page: Page, board: Board, pistes: object[], cards: Partial<Picture>) {
  await ask(page, board, pistes);
  await expect.poll(() => picture(page)).toMatchObject(cards);
  return picture(page);
}

const LEAVING = 'motion-leave inert hidden';

test('home: a bout starts, and its piste gets a next bout: both cards enter, and no other one moves', async ({
  page,
}) => {
  const { board, before } = await openLanded(
    page,
    HOME,
    [piste(1, 'ada', 'next-1'), piste(2, null, 'mary')],
    { live: ['ada'], next: ['next-1', 'mary'] },
  );

  // The next list moves down the page by one live card, and it has other cards. No card of it changed
  // its place in the list, so none glides. The card that is replaced goes at once (ruling 1820).
  const started = [piste(1, 'ada', 'next-1'), piste(2, 'mary', 'next-2')];
  const cards = {
    live: ['ada', 'mary motion-enter'],
    next: ['next-1', 'next-2 motion-enter'],
  };
  await nextPoll(page, board, started, { ...cards, glides: [] });

  await page.clock.fastForward(LEAVE_MS);
  await expect
    .poll(() => picture(page))
    .toMatchObject({ live: ['ada', 'mary'], next: ['next-1', 'next-2'] });
  const after = await picture(page);
  expect(after.places['next-1']).toEqual(before.places['next-1']);
  expect(after.places['next-2']).toEqual(before.places['mary']);
  expect(after.glides).toEqual([]);
});

test('home: a bout starts on the first piste: the cards after it stay, and the page moves once (ruling 1820)', async ({
  page,
}) => {
  const others = [piste(2, null, 'next-2'), piste(3, null, 'next-3')];
  const { board } = await openLanded(page, HOME, [piste(1, null, 'mary'), ...others], {
    live: 'no heading',
    next: ['mary', 'next-2', 'next-3'],
  });
  const under = page.getByRole('heading', { name: 'Participants', exact: true });
  const before = (await under.boundingBox())!.y;

  await nextPoll(page, board, [piste(1, 'mary', 'next-1'), ...others], {
    live: ['mary motion-enter'],
    next: ['next-1 motion-enter', 'next-2', 'next-3'],
    glides: [],
  });
  const during = (await under.boundingBox())!.y;
  expect(during).toBeGreaterThan(before);

  await page.clock.fastForward(LEAVE_MS);
  const rest = { live: ['mary'], next: ['next-1', 'next-2', 'next-3'], glides: [] };
  await expect.poll(() => picture(page)).toMatchObject(rest);
  expect((await under.boundingBox())!.y).toBe(during);
});

test('home: a bout ends, its card fades out where it is, then the next card glides to its place', async ({
  page,
}) => {
  const two = [piste(1, 'ada'), piste(2, 'mary')];
  const { board, before } = await openLanded(page, HOME, two, { live: ['ada', 'mary'] });

  const gone = [piste(1, null), piste(2, 'mary')];
  const during = await nextPoll(page, board, gone, { live: [`ada ${LEAVING}`, 'mary'] });
  expect(during).toMatchObject({ places: before.places, glides: [] });
  // Its timer may run a frame after its fade has ended: it stays unseen until then.
  await expect(page.locator('.motion-leave')).toHaveCSS('animation-fill-mode', 'forwards');

  await page.clock.fastForward(LEAVE_MS);
  await expect.poll(() => picture(page)).toMatchObject({ live: ['mary'] });
  const after = await picture(page);
  expect(after.glides).toEqual([glideOf('mary', before, after)]);
});

test('home: a result is reopened while its card leaves: the card stays, and does not enter', async ({
  page,
}) => {
  const two = [piste(1, 'ada'), piste(2, 'mary')];
  const { board } = await openLanded(page, HOME, two, { live: ['ada', 'mary'] });
  // Two reads are on their way, and land one after the other while the clock stands still.
  const over = holding();
  board.held = over.held;
  await ask(page, board, [piste(1, null), piste(2, 'mary')]);
  const reopened = holding();
  board.held = reopened.held;
  await ask(page, board, two);

  over.answer();
  await expect.poll(() => picture(page)).toMatchObject({ live: [`ada ${LEAVING}`, 'mary'] });
  reopened.answer();
  await expect.poll(() => picture(page)).toMatchObject({ live: ['ada', 'mary'], glides: [] });
});

test('home: the last card fades out under its heading, then both are gone; the next one enters', async ({
  page,
}) => {
  const { board } = await openLanded(page, HOME, [piste(1, 'ada')], { live: ['ada'] });
  const door = page.getByRole('link', { name: 'View full live board →' });

  await nextPoll(page, board, [piste(1, null)], { live: [`ada ${LEAVING}`], next: 'no heading' });
  await expect(door).toBeVisible();

  await page.clock.fastForward(LEAVE_MS);
  await expect.poll(() => picture(page)).toMatchObject({ live: 'no heading' });
  await expect(door).toHaveCount(0);

  await nextPoll(page, board, [piste(1, 'mary')], { live: ['mary motion-enter'], glides: [] });
});

test('home: the first read answers another bout than the server drew: nothing moves (call O)', async ({
  page,
}) => {
  const { held, answer } = holding();
  const board = await open(page, HOME, [piste(1, 'ada', 'next-1')], held);
  await freeze(page, board);
  const drawn = { next: 'no heading', glides: [] };
  expect(await picture(page)).toMatchObject({ ...drawn, live: ['live-1'] });

  answer();
  await expect
    .poll(() => picture(page))
    .toMatchObject({ live: ['ada'], next: ['next-1'], glides: [] });
});

test("the Event's screen: a piste takes its next bout and keeps its card; with no bout its card fades out", async ({
  page,
}) => {
  const { board } = await openLanded(page, SCREEN, [piste(1, 'ada')], { screen: ['piste-1'] });
  const empty = page.getByTestId('now-live-empty');

  await nextPoll(page, board, [piste(1, 'mary')], {});
  await expect(page.getByText('LSW-P1-mary')).toBeVisible();
  expect(await picture(page)).toMatchObject({ screen: ['piste-1'], glides: [] });

  await nextPoll(page, board, [piste(1, null)], { screen: [`piste-1 ${LEAVING}`] });
  // It fades with the bout it had.
  await expect(page.getByText('LSW-P1-mary')).toBeVisible();
  await expect(empty).toHaveCount(0);

  await page.clock.fastForward(LEAVE_MS);
  await expect(empty).toBeVisible();
  expect(await picture(page)).toMatchObject({ screen: [] });

  await nextPoll(page, board, [piste(1, 'ada')], { screen: ['piste-1 motion-enter'] });
});

test("the Event's screen: a piste between two others gets a bout, and the last card glides", async ({
  page,
}) => {
  const two = [piste(1, 'ada'), piste(3, 'mary')];
  const { board, before } = await openLanded(page, SCREEN, two, { screen: ['piste-1', 'piste-3'] });

  const three = [piste(1, 'ada'), piste(2, 'grace'), piste(3, 'mary')];
  const after = await nextPoll(page, board, three, {
    screen: ['piste-1', 'piste-2 motion-enter', 'piste-3'],
  });
  expect(after.glides).toEqual([glideOf('piste-3', before, after)]);
  // The card glides over what stands under the list. Its own colour is a tint, so the page's stands behind it.
  const paper = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(paper).toMatch(/^rgb\(/);
  await expect(page.locator('[data-glide-id="piste-3"]')).toHaveCSS('background-color', paper);
});

test('with less motion: the card that left is gone at that same paint, and nothing moves', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const two = [piste(1, 'ada'), piste(2, 'mary')];
  const { board } = await openLanded(page, HOME, two, { live: ['ada', 'mary'] });
  await nextPoll(page, board, [piste(1, null), piste(2, 'mary')], { live: ['mary'], glides: [] });
  await nextPoll(page, board, [piste(1, 'grace'), piste(2, 'mary')], {
    live: ['grace', 'mary'],
    glides: [],
  });
  // The arrival was seen: it is the stylesheet that plays nothing.
  await expect(page.locator('.motion-enter')).toHaveCount(1);
});

test('home: the card that leaves holds the focus: the next Tab goes to the card after it', async ({
  page,
}) => {
  const two = [piste(1, 'ada'), piste(2, 'mary')];
  const { board } = await openLanded(page, HOME, two, { live: ['ada', 'mary'] });
  await page.locator('[data-glide-id="ada"] a').focus();

  await nextPoll(page, board, [piste(1, null), piste(2, 'mary')], {
    live: [`ada ${LEAVING}`, 'mary'],
  });
  await expect(page.locator('body')).toBeFocused();
  await page.clock.fastForward(LEAVE_MS);
  await expect.poll(() => picture(page)).toMatchObject({ live: ['mary'] });
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-glide-id="mary"] a')).toBeFocused();
});

test('home: a tap on a card while another one leaves, and back: no error', async ({ page }) => {
  const issues = collectPageIssues(page);
  for (const list of ['exchanges', 'penalties', 'score-corrections', 'protests', 'lineups'])
    await page.route(`**/api/v1/matches/bout-in-play/${list}`, (route) =>
      route.fulfill({ json: [] }),
    );
  // `bout-in-play` has a page (`scripts/e2e-server-api-stub.mjs`).
  const two = [piste(1, 'ada'), piste(2, 'bout-in-play')];
  const { board } = await openLanded(page, HOME, two, { live: ['ada', 'bout-in-play'] });
  await nextPoll(page, board, [piste(1, null), piste(2, 'bout-in-play')], {
    live: [`ada ${LEAVING}`, 'bout-in-play'],
  });

  await page.locator('[data-glide-id="bout-in-play"] a').click();
  await page.waitForURL('**/match/bout-in-play');
  await page.clock.fastForward(LEAVE_MS);
  await page.goBack();
  await expect.poll(() => picture(page)).toMatchObject({ live: ['bout-in-play'], glides: [] });
  await expectNoPageIssues(issues);
});
