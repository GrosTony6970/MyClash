import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '@/i18n/I18nProvider';
import { StandingsTab } from './StandingsTab';

/**
 * "In the bracket" replaces the "made the bracket" line (ruling 1390; Calls 14, 15): Marc filled
 * the bracket, and it seats Marc and Ivan, not Ana and Lea. Each seated row is marked after the
 * name, overall and in each Pool's table, read from the bracket read's `seatedEntrantIds` (ruling
 * 1400: anyone on any slot). The mark is per entrant, so a sort keeps it; no row is ruled off
 * under a rank. Before a fill, with no bracket, or when the read is refused: no mark, never a wrong
 * one.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const row = (rank: number, entrantId: string, displayName: string): PoolStandingsRow => ({
  rank,
  entrantId,
  displayName,
  club: null,
  status: 'completed',
  stats: { W: 4 - rank },
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
  decidingTiebreak: null,
});
// Ranked Marc, Ana, Ivan, Lea: the order by name (Ana, Ivan, Lea, Marc) is another one.
const MARC = row(1, 'reg-marc', 'Marc');
const ANA = row(2, 'reg-ana', 'Ana');
const IVAN = row(3, 'reg-ivan', 'Ivan');
const LEA = row(4, 'reg-lea', 'Lea');
const COLUMNS = [{ key: 'W', label: 'Wins', type: 'int', sortDesc: true }];
const META = { rulesetCode: 'TF_v1', rulesetVersion: '1.0.0', columns: COLUMNS };
/** The bracket read of a filled bracket of two: Marc and Ivan seated. */
const FILLED = { ok: true, data: { bracketSize: 2, seatedEntrantIds: ['reg-marc', 'reg-ivan'] } };

let container: HTMLDivElement;
let root: Root;

async function open(
  bracketRead: unknown,
  options: { byPool?: boolean; locale?: 'en' | 'fr' } = {},
) {
  window.location.hash = options.byPool ? '#standings-by-pool' : '';
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    if (path === '/api/v1/tournaments/t-1/bracket') return bracketRead as never;
    const data = path.includes('mode=by-pool')
      ? {
          ...META,
          pools: [
            { poolId: 'pool-1', poolName: 'Pool 1', status: 'completed', rows: [MARC, LEA] },
            { poolId: 'pool-2', poolName: 'Pool 2', status: 'completed', rows: [ANA, IVAN] },
          ],
        }
      : { ...META, rows: [MARC, ANA, IVAN, LEA] };
    return { ok: true, data } as never;
  });
  await act(async () => {
    root.render(
      <I18nProvider locale={options.locale ?? 'en'}>
        <StandingsTab tournamentId="t-1" poolPhaseId="ph-1" teams={false} />
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.location.hash = '';
});

/** The name cell of each row, in order, as a screen reader reads it. */
const names = (scope: ParentNode = container) =>
  [...scope.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[1]!.textContent);

describe('the Pool standings mark who is in the bracket (ruling 1390)', () => {
  it('overall: Marc and Ivan read "In the bracket"; Ana and Lea show nothing', async () => {
    await open(FILLED);
    expect(names()).toEqual(['Marc In the bracket', 'Ana', 'Ivan In the bracket', 'Lea']);
  });

  it('by Pool: each Pool marks its own seated rows', async () => {
    await open(FILLED, { byPool: true });
    const pools = [...container.querySelectorAll('section')];
    expect(pools.map((pool) => names(pool))).toEqual([
      ['Marc In the bracket', 'Lea'],
      ['Ana', 'Ivan In the bracket'],
    ]);
  });

  it('sorted by name, the mark stays on Ivan and Marc', async () => {
    await open(FILLED);
    const fighterHeader = container.querySelectorAll('thead th')[1]!;
    await act(async () => fighterHeader.querySelector('button')!.click());
    expect(names()).toEqual(['Ana', 'Ivan In the bracket', 'Lea', 'Marc In the bracket']);
  });

  // Base: the thick line under row `bracketSize` (2), wherever the seated rows are.
  it('no row is ruled off under a rank', async () => {
    await open(FILLED);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(container.querySelectorAll('tbody tr.border-b-2')).toHaveLength(0);
  });

  it('in French: « Dans le tableau »', async () => {
    await open(FILLED, { locale: 'fr' });
    expect(names()).toEqual(['Marc Dans le tableau', 'Ana', 'Ivan Dans le tableau', 'Lea']);
  });

  it.each([
    ['nobody seated yet', { ok: true, data: { bracketSize: 2, seatedEntrantIds: [] } }],
    ['no bracket', { ok: true, data: null }],
    ['an API older than the page', { ok: true, data: { bracketSize: 2 } }],
    ['a refused read', { ok: false, kind: 'http', status: 403 }],
  ])('%s: no mark', async (_, bracketRead) => {
    await open(bracketRead);
    expect(names()).toEqual(['Marc', 'Ana', 'Ivan', 'Lea']);
  });
});
