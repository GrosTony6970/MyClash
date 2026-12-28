import { expect, type Page, type Route } from '@playwright/test';
import { PUBLIC, signInAsLea } from './me-stub';

/**
 * Léa's recap of the "Open des Deux Rives" (`recap.spec.ts`, `recap-drawing.spec.ts`): the browser's reads are answered
 * here, and the pictures are drawn by the page itself, with its real fonts. Invented people.
 */

export const HUB = `${PUBLIC}/me/events/open-des-deux-rives`;
const SATURDAY = '2026-12-12T09:30:00Z';

/** Her Event as `GET me/events` lists it. */
export const recapEvent = (over: object = {}, event: object = {}) => ({
  event: {
    id: 'ev-rives',
    slug: 'open-des-deux-rives',
    name: 'Open des Deux Rives',
    startDate: '2026-12-12',
    endDate: '2026-12-13',
    status: 'completed',
    timezone: 'Europe/Paris',
    kind: 'standard',
    photoMode: 'off',
    ...event,
  },
  roles: {
    isCompetitor: true,
    isReferee: false,
    isWorkshopParticipant: false,
    isInstructor: false,
  },
  tournaments: [],
  refereeOf: [],
  workshopsTeaching: [],
  counts: { matches: 7, refereeSlots: 0, workshops: 0 },
  hasMyPhotos: false,
  recapReady: true,
  ...over,
});

const stage = (over: object) => ({ token: null, pool: null, bronze: false, ...over });

/** One card of each kind that these stories need. */
export const CARDS = {
  places: {
    kind: 'places',
    best: {
      tournament: 'Longsword Open',
      weapon: 'Longsword',
      team: null,
      place: 12,
      of: 42,
      reached: stage({ token: 'R16' }),
    },
    others: [],
  },
  bestWin: {
    kind: 'bestWin',
    weapon: 'Longsword',
    team: null,
    hers: 7,
    other: 2,
    stage: stage({ pool: 'Pool 3' }),
    at: SATURDAY,
    line: null,
  },
  points: { kind: 'points', points: 29, bouts: 7, fastestMs: 4_000 },
  peopleMet: {
    kind: 'peopleMet',
    opponents: 7,
    firstTime: 5,
    clubs: [
      { name: 'Lames du Rhône', met: 3 },
      { name: 'Cercle de la Halle', met: 2 },
    ],
  },
};

/** The answer of the server: the cover and four cards. */
export const recapOf = (over: { event?: object; person?: object; cards?: object[] } = {}) => ({
  ready: true,
  event: {
    name: 'Open des Deux Rives',
    startDate: '2026-12-12',
    endDate: '2026-12-13',
    timezone: 'Europe/Paris',
    ...over.event,
  },
  person: {
    givenName: 'Léa',
    familyName: 'Fontaine',
    club: 'Lames du Rhône',
    photoUrl: null,
    ...over.person,
  },
  did: { bouts: 7, weapons: ['Longsword'], crewBouts: 0, followed: 0, taught: 0 },
  cards: over.cards ?? Object.values(CARDS),
});

type Answer = (route: Route) => Promise<void> | void;

/** What the browser's share window does: 'none' is a browser that shares no file. */
export type ShareWindow = 'opens' | 'closed' | 'fails' | 'none';

interface Story {
  path?: '' | '/recap';
  events?: object[];
  /** Every read of the recap: a story that changes its mind reads its own state here. */
  recap?: Answer;
  window?: ShareWindow;
  locale?: 'en' | 'fr';
}

/** Records what the page shares, and the addresses of its pictures that it gives back. */
export async function browserWith(page: Page, window: ShareWindow) {
  await page.addInitScript((does) => {
    const seen = { shared: [] as ShareData[], made: [] as string[], revoked: [] as string[] };
    Object.assign(globalThis, { seen });
    const share = (data: ShareData) => {
      seen.shared.push(data);
      if (does === 'closed') return Promise.reject(new DOMException('closed', 'AbortError'));
      if (does === 'fails') return Promise.reject(new DOMException('no', 'NotAllowedError'));
      return Promise.resolve();
    };
    const has = does !== 'none';
    Object.defineProperties(navigator, {
      canShare: { configurable: true, value: has ? () => true : undefined },
      share: { configurable: true, value: has ? share : undefined },
    });
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (file) => {
      const url = createObjectURL.call(URL, file);
      seen.made.push(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      seen.revoked.push(url);
      revokeObjectURL.call(URL, url);
    };
  }, window);
}

export async function openRecap(page: Page, story: Story = {}) {
  await browserWith(page, story.window ?? 'opens');
  await signInAsLea(page);
  if (story.locale) {
    await page.context().addCookies([{ name: 'mc_locale', value: story.locale, url: PUBLIC }]);
  }
  await page.route('**/api/v1/me/events', (route) =>
    route.fulfill({ json: story.events ?? [recapEvent()] }),
  );
  await page.route(
    '**/api/v1/me/events/ev-rives/recap',
    story.recap ?? ((route) => route.fulfill({ json: recapOf() })),
  );
  await page.goto(`${HUB}${story.path ?? '/recap'}`);
}

/** The pictures, once they are drawn. */
export const pictures = (page: Page) => page.getByRole('main').locator('li img');
export const shareCard = (page: Page) => page.getByTestId('share-card');
export const position = (page: Page) => page.getByTestId('card-position');

export async function drawn(page: Page, count = 5) {
  await expect(pictures(page)).toHaveCount(count, { timeout: 20_000 });
}

/** Moves the row to a card with no glide, as a finger that let go of it. */
export async function showCard(page: Page, place: number) {
  await pictures(page)
    .nth(place)
    .evaluate((picture) =>
      picture.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }),
    );
  await expect(position(page)).toHaveText(new RegExp(`${place + 1} (of|sur) \\d`));
}

/** The files that the page gave to the share window: what each holds, and what came beside it. */
export const sharedCards = (page: Page) =>
  page.evaluate(async () => {
    const { shared } = Reflect.get(globalThis, 'seen') as { shared: ShareData[] };
    return Promise.all(
      shared.map(async ({ files = [], ...beside }) => ({
        beside,
        names: files.map(({ name, type }) => `${name} ${type}`),
        bytes: await Promise.all(files.map(async (file) => (await file.bytes()).toBase64())),
      })),
    );
  });

/** The bytes of the picture that stands on the page. */
export const bytesOnScreen = (page: Page, place: number) =>
  pictures(page)
    .nth(place)
    .evaluate(async (picture: HTMLImageElement) => {
      const file = await (await fetch(picture.src)).blob();
      return (await file.bytes()).toBase64();
    });
