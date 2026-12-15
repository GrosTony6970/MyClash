// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolStandingsRow, StandingsCut } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { StandingsTable } from './StandingsTable';

/**
 * The cut line in a public Pool's standings (S2 part 2, Task 17). Round 1, by Pool place, three go
 * on from two Pools: each winner is sure, the seconds share the last place. A Pool of round 2 is
 * not the line's round: it draws none.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

const standing = (rank: number, name: string): PoolStandingsRow => ({
  rank,
  entrantId: `reg-${name}`,
  displayName: name,
  club: null,
  status: 'in_progress',
  stats: { W: 3 - rank, score: 3 - rank },
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
});
const CUT: StandingsCut = {
  round: 1,
  lastRank: 3,
  poolPlaces: { whole: 1, shared: 2 },
  final: false,
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function draw(round: number) {
  const body = {
    cut: CUT,
    pools: [
      { poolId: 'p1', poolName: 'Pool 1', round, rows: [standing(1, 'Ada'), standing(2, 'Ben')] },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })),
  );
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <StandingsTable
          poolId="p1"
          poolName="Pool 1"
          initialStandings={[]}
          tournamentId="t1"
          teams={false}
          seated={new Set()}
        />
      </I18nProvider>,
    );
  });
  await act(async () => {});
}

const bodyRows = () =>
  [...container.querySelectorAll('tbody tr')].map((tr) =>
    tr.querySelector('td[colspan]')
      ? `— ${tr.textContent} —`
      : (tr.querySelector('td')?.textContent ?? ''),
  );

describe("the cut line in a public Pool's standings", () => {
  it('under its winner, "not final"; its second marked "some of these go on"', async () => {
    await draw(1);
    expect(bodyRows()).toEqual([
      'Ada',
      '— Above the line: go on to round 2 · not final —',
      'Bensome of these go on',
    ]);
  });

  it('a Pool of another round than the line: none', async () => {
    await draw(2);
    expect(bodyRows()).toEqual(['Ada', 'Ben']);
  });
});
