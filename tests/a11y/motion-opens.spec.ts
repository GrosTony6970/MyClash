/**
 * Moment 5 of the motion layer: a tapped card grows into the top block of the page that it opens
 * (`docs/superpowers/archive/specs/2026-12-25-motion-layer-design.md`).
 *
 * The recorder writes each view transition down as it starts, with what takes part in it. What this
 * suite cannot show is a cut network: it blocks service workers.
 *
 * On the site Next reads the page of each card on screen ahead, its loading state with it, and a tapped
 * card grows into that. A tap that comes before shows the Event's own spinner first, and opens nothing.
 * The dev server reads nothing ahead, so a story asks for it (`readAhead`), and taps once.
 */
import { expect, test, type Page } from '@playwright/test';
import { collectPageIssues, expectNoPageIssues, stubPublicApi } from './helpers';
import { recordMotion } from './motion-recorder';
import { boardBout, liveState, PUBLIC } from './public-pages-stub';

// Alone on a cold machine, the first test waits while the dev server compiles all the pages.
test.setTimeout(60_000);

const HOME = '/e/test-event/home';
const LIVE = '/e/test-event/live?lice=piste-1';
const BOUT = '/e/test-event/match/bout-in-play';
const CUP = '/e/test-event/t/longsword-open';
const FIGHTERS = '/fighters';
const FIGHTER = '/fighters/lea-martin';

/** Words of each page's own content, which its loading state does not have. */
const CONTENT: Record<string, string> = {
  [HOME]: 'Live now',
  [LIVE]: 'Mary Somerville',
  [BOUT]: 'LSW-P1-M03',
  [CUP]: 'Final Ranking',
  [FIGHTERS]: 'Fighter directory',
  [FIGHTER]: 'Paul Martin',
};

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1200, height: 900 };

/** The page is there, its content in the place of its loading state. */
async function shows(page: Page, path: string) {
  await page.waitForURL(`${PUBLIC}${path}`);
  await expect(page.locator('main').getByText(CONTENT[path]!).first()).toBeVisible();
  await expect(page.locator('main[aria-busy="true"]')).toHaveCount(0);
}

declare global {
  interface Window {
    /** Next's own handle on its router. */
    next: { router: { prefetch(path: string): void } };
  }
}

const openings = (page: Page) => page.evaluate(() => window.__motion.transitions);

const PISTE = {
  lice: { id: 'piste-1', name: 'Piste 1', sortOrder: 1 },
  runningMatch: boardBout('bout-in-play'),
  nextMatch: null,
};
/** The browser's reads of the bout's page. The first ones, the server makes. */
const BOUT_READS = {
  '': {
    id: 'bout-in-play',
    status: 'running',
    red_score: 3,
    blue_score: 2,
    red_registration_id: 'r-red',
    blue_registration_id: 'r-blue',
  },
  '/exchanges': [],
  '/penalties': [],
  '/score-corrections': [],
  '/protests': [],
  '/lineups': [],
};

async function open(page: Page, path: string) {
  await recordMotion(page);
  const allowed = await allowReadAhead(page);
  await stubPublicApi(page);
  // A socket that cannot connect is a console error: shut it as a server would.
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => socket.close());
  await page.route('**/api/v1/events/test-event/live-state', (route) =>
    route.fulfill({ json: liveState([PISTE]) }),
  );
  for (const [read, json] of Object.entries(BOUT_READS))
    await page.route(`**/api/v1/matches/bout-in-play${read}`, (route) => route.fulfill({ json }));
  // Compiled before the tap: a compile that a navigation sets off drops it (`league-links.spec.ts`).
  for (const later of [BOUT, CUP, FIGHTER]) await page.request.get(`${PUBLIC}${later}`);
  await page.goto(`${PUBLIC}${path}`);
  await shows(page, path);
  expect(allowed.count, 'the refusal was found in the dev code of Next').toBe(1);
}

/** A tap on the card that leads there. */
const tap = (page: Page, to: string) =>
  page.locator('main').locator(`a[href="${to}"]:visible`).click();

/**
 * Next's dev code refuses every read ahead (`createPrefetchURL`, app-router-utils.js). This takes the
 * refusal out of the file that the browser gets; what the server answers is its own.
 */
async function allowReadAhead(page: Page) {
  const done = { count: 0 };
  await page.route('**/_next/static/chunks/*next_dist_client*.js', async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    const body = code.replace(
      /(Don't prefetch during development[^\n]*\n[^\n]*\n\s*)return null;/,
      '$1return url;',
    );
    if (body !== code) done.count += 1;
    await route.fulfill({ response, body });
  });
  return done;
}

/** The page of a card, down to its loading state, is in the browser. */
async function readAhead(page: Page, to: string) {
  const answer = page.waitForResponse((response) => {
    const asked = response.request().headers();
    const whole = asked['next-router-prefetch'] && !asked['next-router-segment-prefetch'];
    return Boolean(whole) && response.url().includes(to);
  });
  await page.evaluate((path) => window.next.router.prefetch(path), to);
  await (await answer).finished();
}

/** What a tap on the card played. One tap: a card that opens nothing is the answer. */
async function played(page: Page, to: string) {
  // A fighter's page has no loading state above it: the line meets the page's head directly.
  if (to !== FIGHTER) await readAhead(page, to);
  await tap(page, to);
  await shows(page, to);
  return openings(page);
}

const pair = (name: string) => ({
  parts: ['group', 'new', 'old'].map((part) => `::view-transition-${part}(${name})`),
  lengths: { [name]: '0.24s' },
});

const CARDS = [
  { what: 'a live card', from: HOME, to: BOUT, name: 'open-bout-bout-in-play' },
  { what: 'a Tournament card', from: HOME, to: CUP, name: 'open-tournament-longsword-open' },
  { what: 'a fighter`s card', from: FIGHTERS, to: FIGHTER, name: 'open-fighter-lea-martin' },
  {
    what: 'a fighter`s row of the wide table',
    from: FIGHTERS,
    to: FIGHTER,
    name: 'open-fighter-lea-martin',
    size: WIDE,
  },
];

for (const { what, from, to, name, size = PHONE } of CARDS) {
  test(`${what} opens into its page: once, and nothing else of the two pages`, async ({ page }) => {
    const issues = collectPageIssues(page);
    await page.setViewportSize(size);
    await open(page, from);
    expect(await openings(page), 'the page that holds the card opened still').toEqual([]);

    // One: the content that took the place of the loading state played nothing.
    expect(await played(page, to)).toEqual([pair(name)]);
    await expectNoPageIssues(issues);
  });
}

test('the way back is still, by the Back button and by the page`s own link', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, HOME);
  expect(await played(page, BOUT)).toHaveLength(1);
  await page.evaluate(() => (window.__motion.transitions = []));

  await page.goBack();
  await shows(page, HOME);
  await page.goForward();
  await shows(page, BOUT);
  await tap(page, HOME);
  await shows(page, HOME);
  expect((await openings(page)).flatMap(({ parts }) => parts)).toEqual([]);
});

test('Back from a fighter`s page is still: the head and the line meet directly', async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await open(page, FIGHTERS);
  expect(await played(page, FIGHTER)).toHaveLength(1);
  await page.evaluate(() => (window.__motion.transitions = []));

  await page.goBack();
  await shows(page, FIGHTERS);
  expect((await openings(page)).flatMap(({ parts }) => parts)).toEqual([]);
});

for (const path of [BOUT, CUP, FIGHTER]) {
  test(`opened by its address, ${path} is still`, async ({ page }) => {
    await page.setViewportSize(PHONE);
    await open(page, path);
    expect((await openings(page)).flatMap(({ parts }) => parts)).toEqual([]);
  });
}

test('the live card of the live board opens its bout with no movement', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, LIVE);
  // Its link names the way back.
  const back = `${BOUT}?return=${encodeURIComponent(LIVE)}`;
  await tap(page, back);
  await page.waitForURL(`${PUBLIC}${back}`);
  await expect(page.getByText(CONTENT[BOUT]!)).toBeVisible();
  expect((await openings(page)).flatMap(({ parts }) => parts)).toEqual([]);
});

test('with less motion the page is there at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(PHONE);
  await open(page, HOME);
  expect((await played(page, BOUT)).map(({ lengths }) => lengths)).toEqual([
    { 'open-bout-bout-in-play': '0s' },
  ]);
});

test('a tap on the new page during the movement is not lost', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, FIGHTERS);
  await page.request.get(`${PUBLIC}/login`);
  const browser = await page.context().newCDPSession(page);
  // A hundred times slower: the movement is still there when the hand is.
  await browser.send('Animation.enable');
  await browser.send('Animation.setPlaybackRate', { playbackRate: 0.01 });
  await tap(page, FIGHTER);
  await expect.poll(async () => (await openings(page)).length).toBe(1);

  const signIn = page.getByRole('link', { name: 'Sign in' }).first();
  const place = (await signIn.boundingBox())!;
  await page.evaluate(() =>
    addEventListener(
      'click',
      (event) => {
        const moving = document
          .getAnimations()
          .some((one) => (one.effect as KeyframeEffect).pseudoElement?.includes('view-transition'));
        const link = (event.target as Element).closest('a')?.pathname ?? 'nothing';
        document.title = `${link}, ${moving ? 'moving' : 'still'}`;
        event.preventDefault();
      },
      { capture: true },
    ),
  );
  await page.mouse.click(place.x + place.width / 2, place.y + place.height / 2);
  await expect(page).toHaveTitle('/login, moving');
});
