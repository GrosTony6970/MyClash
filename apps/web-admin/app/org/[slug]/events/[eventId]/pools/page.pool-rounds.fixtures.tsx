import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type { PoolRoundState } from '@myclash/types/tournament-format';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';
import { ADDRESS } from './page.pool-rounds.address';

/**
 * The Pools page of a Tournament of two pool rounds, for its tests (S2 parts 2 and 3): its reads
 * served, its writes recorded, the page opened. Round 1 holds Ada, Ben, Cleo and Dan in Pool 1; two
 * go on. Round 2 is Pool 2, on Piste 1 at 13:30 in Paris. Each test file mocks the modules the page
 * imports (`next/navigation` reads `ADDRESS`) before it imports this one.
 */

export const DRAWN_AT = '2026-12-19T12:00:00.123456+00:00';
export const TWO = { poolRounds: 2, cuts: [{ goOn: 2, by: 'overall' }], ranking: 'last-round' };
export const seat = (name: string, extra: object = {}) => ({
  sideId: `side-${name}`,
  kind: 'individual',
  registrationId: `side-${name}`,
  name,
  personName: null,
  clubLabel: null,
  colour: null,
  logoUrl: null,
  hemaWeightedRating: null,
  seed: 1,
  ...extra,
});
export const round2 = (over: Partial<PoolRoundState>): PoolRoundState => ({
  round: 2,
  state: 'prepared',
  fighters: 2,
  pools: 1,
  boutsLeftBefore: 0,
  ties: [],
  agrees: null,
  repeatedBouts: null,
  boutsWithoutTime: [],
  started: false,
  tiers: null,
  poolLines: [
    { name: 'Pool 2', tier: null, seats: 2, piste: 'Piste 1', startsAt: '2026-12-19T12:30:00Z' },
  ],
  ...over,
});
export const ROUND1 = { ...round2({}), round: 1, state: 'drawn' as const, boutsLeftBefore: null };
export const failed = (code: string, details: object | null = null) => ({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'An English sentence.',
  code,
  details,
  validationErrors: null,
});

export interface World {
  rounds?: number;
  /** A team Tournament (ruling 1427). */
  kind?: 'team';
  round2?: PoolRoundState;
  /** Round 2 as it is read once a write was sent, whatever that write answered. */
  round2After?: PoolRoundState;
  /** The writes' answers, by "METHOD path". */
  writes?: Record<string, unknown[]>;
  reserve?: unknown;
  /** Pool 2's level, in a round with levels (S2 part 3). */
  p2Tier?: 'upper' | 'lower';
}

export function serve(w: World = {}) {
  let now = w.round2 ?? round2({});
  const format = (w.rounds ?? 2) === 2 ? TWO : null;
  vi.mocked(apiRequest).mockImplementation(async (_base, path, init) => {
    const drawn = now.state === 'drawn';
    if (init?.method && init.method !== 'GET') {
      now = w.round2After ?? now;
      const key = `${init.method} ${path}`;
      return (w.writes?.[key]?.shift() ?? { ok: true, data: {} }) as never;
    }
    const answers: Record<string, unknown> = {
      // A team Tournament's notice reads its team list (none here).
      '/api/v1/tournaments/t1/teams': [],
      '/api/v1/events/ev1/tournaments': [
        { id: 't1', name: 'Longsword', entrant_kind: w.kind ?? 'individual', format_json: format },
      ],
      '/api/v1/tournaments/t1/pools': {
        rounds: [
          { round: 1, phaseId: 'ph1', drawnAt: null },
          { round: 2, phaseId: 'ph2', drawnAt: drawn ? DRAWN_AT : null },
        ],
        pools: [
          {
            id: 'p1',
            name: 'Pool 1',
            round: 1,
            members: ['Ada', 'Ben', 'Cleo', 'Dan'].map((n) => seat(n)),
          },
          {
            id: 'p2',
            name: 'Pool 2',
            round: 2,
            tier: w.p2Tier ?? null,
            members: drawn ? [seat('Ada'), seat('Ben')] : [],
          },
        ],
      },
      '/api/v1/tournaments/t1/unassigned-fighters': [],
      '/api/v1/tournaments/t1/unassigned-fighters?round=2': [
        seat('Cleo', { wentOn: false }),
        seat('Dan', { wentOn: false }),
      ],
      '/api/v1/tournaments/t1/pool-rounds': [ROUND1, now],
      '/api/v1/tournaments/t1/conflict-check': { conflicts: [] },
      '/api/v1/pools/p2/members/side-Ada/reserve': w.reserve,
    };
    if (!(path in answers)) throw new Error(`unexpected request ${path}`);
    return { ok: true, data: answers[path] } as never;
  });
}

export const calls = () => vi.mocked(apiRequest).mock.calls;
export const sent = () =>
  calls()
    .filter(([, , init]) => init?.method && init.method !== 'GET')
    .map(([, path, init]) => [init!.method, path, init!.body]);
export const reads = (path: string) =>
  calls().filter(([, p, init]) => p === path && !init?.method).length;
export const text = () => document.body.textContent ?? '';
export const said = () =>
  [...document.body.querySelectorAll('[role="status"], [role="alert"]')]
    .map((node) => node.textContent)
    .join(' ');
export const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === label)!;

export async function settle() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}
export async function press(element: Element) {
  await act(async () => (element as HTMLElement).click());
  await settle();
}

export let container: HTMLDivElement;
export let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  ADDRESS.query = '';
  ADDRESS.replaced = [];
  window.location.hash = '#configure';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

export async function openPage(query = '', locale: 'en' | 'fr' = 'en') {
  ADDRESS.query = query;
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <PoolsPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}
