import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { PoolStandingsRow, StandingsCut } from '@myclash/types/pool-standings';
import { I18nProvider } from '@/i18n/I18nProvider';
import { StandingsTab } from './StandingsTab';

/**
 * The cut line in round 1's standings, while it is fought (S2 part 2, Task 17; spec "The cut
 * line"). Two go on: Marc and Ana are above the line, "not final" until the round is over. By Pool
 * place, each Pool's winner is sure, and its seconds share the last place. A table sorted another
 * way draws no line: it would cut nothing true.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const row = (rank: number, displayName: string): PoolStandingsRow => ({
  rank,
  entrantId: `reg-${displayName}`,
  displayName,
  club: null,
  status: 'in_progress',
  stats: { W: 4 - rank },
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
  decidingTiebreak: null,
});
const COLUMNS = [{ key: 'W', label: 'Wins', type: 'int', sortDesc: true }];
const META = { rulesetCode: 'TF_v1', rulesetVersion: '1.0.0', columns: COLUMNS };
const OVERALL_CUT: StandingsCut = {
  round: 1,
  final: false,
  lines: [{ into: 'next', from: 'all', lastRank: 2, poolPlaces: null }],
};
const BY_PLACE: StandingsCut = {
  round: 1,
  final: true,
  lines: [{ into: 'next', from: 'all', lastRank: 3, poolPlaces: { whole: 1, shared: 2 } }],
};

let container: HTMLDivElement;
let root: Root;
const paths: string[] = [];

async function open(cut: StandingsCut | null, byPool = false) {
  window.location.hash = byPool ? '#standings-by-pool' : '';
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    paths.push(path);
    if (path.endsWith('/bracket')) return { ok: true, data: null } as never;
    const data = path.includes('mode=by-pool')
      ? {
          ...META,
          cut,
          pools: [
            {
              poolId: 'p1',
              poolName: 'Pool 1',
              round: 1,
              status: 'in_progress',
              rows: [row(1, 'Marc'), row(2, 'Lea')],
            },
          ],
        }
      : { ...META, cut, rows: [row(1, 'Marc'), row(2, 'Ana'), row(3, 'Ivan'), row(4, 'Lea')] };
    return { ok: true, data } as never;
  });
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <StandingsTab tournamentId="t-1" poolPhaseId="ph-1" teams={false} round={1} />
      </I18nProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The body's rows as text: a name, or the line's words. */
const bodyRows = () =>
  [...container.querySelectorAll('tbody tr')].map((tr) =>
    tr.querySelector('td[colspan]')
      ? `— ${tr.textContent} —`
      : (tr.querySelectorAll('td')[1]?.textContent ?? ''),
  );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  paths.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("the cut line in round 1's standings", () => {
  it('overall: under the second, "not final" while the round is fought; the round is asked', async () => {
    await open(OVERALL_CUT);
    expect(bodyRows()).toEqual([
      'Marc',
      'Ana',
      '— Above the line: go on to round 2 · not final —',
      'Ivan',
      'Lea',
    ]);
    expect(paths).toContain('/api/v1/tournaments/t-1/pool-standings?mode=overall&round=1');
  });

  // S2 part 3: 1 goes Upper, the next 2 Lower.
  it('a round with levels: one line under the Upper level, one under the Lower, each its words', async () => {
    await open({
      round: 1,
      final: false,
      lines: [
        { into: 'upper', from: 'all', lastRank: 1, poolPlaces: null },
        { into: 'lower', from: 'all', lastRank: 3, poolPlaces: null },
      ],
    });
    expect(bodyRows()).toEqual([
      'Marc',
      '— Above the line: the Upper Pools of round 2 · not final —',
      'Ana',
      'Ivan',
      '— Above the line: the Lower Pools of round 2 · not final —',
      'Lea',
    ]);
  });

  it('a table sorted by name draws no line', async () => {
    await open(OVERALL_CUT);
    const byName = [...container.querySelectorAll('thead button')].find((b) =>
      b.textContent?.includes('Fighter'),
    )!;
    await act(async () => (byName as HTMLButtonElement).click());
    expect(bodyRows().some((text) => text.startsWith('—'))).toBe(false);
  });

  it('a Pool, by Pool place: under its winner, its second marked "some of these go on"', async () => {
    await open(BY_PLACE, true);
    expect(bodyRows()).toEqual(['Marc', '— Above the line: go on to round 2 —', 'Lea']);
    expect(container.textContent).toContain('some of these go on');
  });

  it('no cut: no line', async () => {
    await open(null);
    expect(bodyRows()).toEqual(['Marc', 'Ana', 'Ivan', 'Lea']);
  });
});
