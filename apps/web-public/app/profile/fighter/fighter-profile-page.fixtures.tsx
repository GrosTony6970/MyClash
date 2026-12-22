import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { vi } from 'vitest';
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import { FighterProfileClient } from './FighterProfileClient';
import type { FighterProfile } from './profile-form';

/**
 * The Fighter's profile page in jsdom, over a stubbed `fetch`: the page's own requests run, the
 * renewal of a lapsed login included. A test names the answers it needs; a request nobody named
 * fails like a lost network.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const API = 'http://api.test';
export const DASHBOARD = 'GET /api/v1/fighters/me/dashboard';
export const SAVE = 'PATCH /api/v1/fighters/me/profile';
export const PERSONAL_SPACE = 'GET /api/v1/me/personal-space';

type Answer = (body: Record<string, unknown>) => Response | Promise<Response>;
type Routes = Record<string, Answer>;

export const answer =
  (status: number, body: unknown): Answer =>
  () =>
    new Response(JSON.stringify(body), { status });

const STAT = {
  matches: 0,
  wins: 0,
  losses: 0,
  winLossRatio: null,
  doubleHits: 0,
  exchanges: 0,
  doubleHitPercentage: 0,
};

export const profileOf = (patch: Partial<FighterProfile> = {}): FighterProfile => ({
  id: 'gp-1',
  display_name: 'Léa Probe',
  given_name: 'Léa',
  family_name: 'Probe',
  clubs: [],
  weapons: [],
  medals: [],
  ...patch,
});

export const dashboardOf = (patch: Partial<FighterProfile> = {}) => ({
  profile: profileOf(patch),
  career: {
    eventParticipation: [],
    tournamentPlacements: [],
    tournamentsAttended: 0,
    upcoming: [],
    leagueRankings: [],
    recentForm: [],
    currentStreak: { kind: 'none', count: 0 },
    stats: { overall: STAT, byWeapon: [], byYear: [], byEvent: [] },
  },
  hemaRatings: null,
});

const EVERY_PAGE: Routes = {
  'GET /api/v1/weapons': answer(200, []),
  'GET /api/v1/me/insight?locale=en': answer(200, null),
  'GET /api/v1/me/insight?locale=fr': answer(200, null),
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

/** Opens the page; the answers in `routes` may be changed before the next request. */
export async function openProfile(
  routes: Routes,
  {
    locale = 'en',
    onDirtyChange,
  }: { locale?: 'en' | 'fr'; onDirtyChange?: (dirty: boolean) => void } = {},
) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const request = `${init.method ?? 'GET'} ${url.replace(API, '')}`;
    asked.push(request);
    const route = routes[request] ?? EVERY_PAGE[request];
    if (!route) throw new TypeError(`Failed to fetch ${request}`);
    return route(typeof init.body === 'string' ? JSON.parse(init.body) : {});
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <I18nProvider locale={locale}>
        <FighterProfileClient apiUrl={API} onDirtyChange={onDirtyChange} />
      </I18nProvider>,
    ),
  );
  await settled();
  return { asked };
}

export function closeProfile() {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  vi.unstubAllGlobals();
}

export const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

export const page = () => document.body.textContent ?? '';

export const button = (name: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === name);

export async function press(name: string) {
  await act(async () => button(name)!.click());
  await settled();
}

/** Types as a person does: React reads the native value, then the event. */
export function type(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
