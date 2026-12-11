import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '@/i18n/I18nProvider';
import { StandingsTab } from './StandingsTab';

/**
 * An out team's standings row is marked (slice 8, ruling 1348; Call 93): Marc withdrew Lyon
 * Blades from Team Longsword. Lyon keeps its row and rank, with the word after its name; Paris
 * Fers, still in, shows none; a Fighter's row (Anna) is as it was. Overall and by Pool alike.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const row = (over: Partial<PoolStandingsRow>): PoolStandingsRow => ({
  rank: 1,
  entrantId: 'team-lyon',
  displayName: 'Lyon Blades',
  club: null,
  status: 'in_progress',
  stats: { W: 2 },
  kind: 'team',
  colour: 'red',
  logoUrl: null,
  outStatus: 'withdrawn',
  decidingTiebreak: null,
  ...over,
});
const LYON = row({});
const PARIS = row({ rank: 2, entrantId: 'team-paris', displayName: 'Paris Fers', outStatus: null });
const ANNA = row({
  rank: 3,
  entrantId: 'reg-anna',
  displayName: 'Anna Roux',
  kind: 'individual',
  colour: null,
  outStatus: null,
});
const COLUMNS = [{ key: 'W', label: 'Wins', type: 'int', sortDesc: true }];
const META = { rulesetCode: 'TF_v1', rulesetVersion: '1.0.0', columns: COLUMNS };

let container: HTMLDivElement;
let root: Root;

async function open(rows: PoolStandingsRow[], options: { byPool?: boolean; locale?: 'en' | 'fr' }) {
  window.location.hash = options.byPool ? '#standings-by-pool' : '';
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    if (!path.includes('pool-standings')) return { ok: true, data: {} } as never;
    const data = path.includes('mode=by-pool')
      ? { ...META, pools: [{ poolId: 'pool-1', poolName: 'Pool 1', status: 'in_progress', rows }] }
      : { ...META, rows };
    return { ok: true, data } as never;
  });
  await act(async () => {
    root.render(
      <I18nProvider locale={options.locale ?? 'en'}>
        <StandingsTab tournamentId="t-1" poolPhaseId="ph-1" teams />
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
const names = () =>
  [...container.querySelectorAll('tbody tr')].map(
    (tr) => tr.querySelectorAll('td')[1]!.textContent,
  );

describe('the Pool standings mark an out team (ruling 1348)', () => {
  it('overall: Lyon withdrawn reads "Lyon Blades Withdrawn"; Paris and Anna show nothing', async () => {
    await open([LYON, PARIS, ANNA], {});
    expect(names()).toEqual(['Lyon Blades Withdrawn', 'Paris Fers', 'Anna Roux']);
  });

  it('by Pool: the same mark', async () => {
    await open([LYON, PARIS], { byPool: true });
    expect(names()).toEqual(['Lyon Blades Withdrawn', 'Paris Fers']);
  });

  it('Disqualified, and in French a team is feminine: « Disqualifiée »', async () => {
    await open([{ ...LYON, outStatus: 'disqualified' }, PARIS], { locale: 'fr' });
    expect(names()).toEqual(['Lyon Blades Disqualifiée', 'Paris Fers']);
  });

  // During a deploy the page may be newer than the API: no field reads as in, never a crash.
  it('a row with no outStatus, or a word the page does not know, shows no badge', async () => {
    const { outStatus: _none, ...lyonOfAnOlderApi } = LYON;
    const unknown = { ...PARIS, outStatus: 'banana' } as unknown as PoolStandingsRow;
    await open([lyonOfAnOlderApi as PoolStandingsRow, unknown], {});
    expect(names()).toEqual(['Lyon Blades', 'Paris Fers']);
  });
});
