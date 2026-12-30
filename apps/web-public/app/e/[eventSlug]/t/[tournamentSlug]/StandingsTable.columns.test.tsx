// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { StandingsTable } from './StandingsTable';
import type { OverallColumn } from './tournament-data';

/**
 * A public Pool's table shows the numbers its ruleset ranks on. Its columns were fixed (wins, points,
 * doubles, score): on "Wins only" compared per bout, Ada (2 wins of 2) stood above Ben (3 of 4) with
 * nothing to say why, and a Wessex score of 10 read "10.0000".
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

const column = (key: string, decimals?: number): OverallColumn => ({
  key,
  label: key,
  type: 'number',
  ...(decimals === undefined ? {} : { decimals }),
});
const standing = (name: string, stats: Record<string, number>): PoolStandingsRow => ({
  rank: 1,
  entrantId: `reg-${name}`,
  displayName: name,
  club: null,
  status: 'in_progress',
  stats: { ptsScored: 9, ptsConceded: 4, doubles: 1, ...stats },
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
});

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

async function draw(
  columns: OverallColumn[],
  rows: PoolStandingsRow[],
  locale: 'en' | 'fr' = 'en',
) {
  const body = {
    columns,
    cut: null,
    pools: [{ poolId: 'p1', poolName: 'Pool 1', round: 1, rows }],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })),
  );
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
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
const heads = () => [...container.querySelectorAll('thead th')].map((th) => th.textContent);
const cells = () =>
  [...container.querySelectorAll('tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => td.textContent),
  );

describe("the columns of a public Pool's standings", () => {
  it('a club ruleset that ranks on the hits for alone: that column, which a difference replaces', async () => {
    const rows = [standing('Ada', { W: 2, score: 6, hitsFor: 7, hitsAgainst: 5, hitDiff: 2 })];
    await draw([column('score', 4), column('W'), column('hitsFor')], rows);
    expect(heads()).toContain('Hits for');
    act(() => root.unmount());
    root = createRoot(container);
    const both = [column('hitsFor'), column('hitsAgainst'), column('hitDiff')];
    await draw([column('score', 4), column('W'), ...both], rows);
    expect(heads()).toContain('Hit difference');
    expect(heads()).not.toContain('Hits for');
  });

  it('"Wins only" compared per bout: the wins per bout, and no score it does not have', async () => {
    await draw(
      [column('winsPerBout', 4), column('W'), column('diff')],
      [standing('Ada', { W: 2, winsPerBout: 1 }), standing('Ben', { W: 3, winsPerBout: 0.75 })],
    );
    expect(heads()).toEqual(['Fighter', 'V', 'Pts+', 'Pts−', 'Dbl', 'Wins per bout']);
    expect(cells()).toEqual([
      ['Ada', '2', '9', '4', '1', '1.0000'],
      ['Ben', '3', '9', '4', '1', '0.7500'],
    ]);
  });

  it('a Wessex League ruleset: the hit difference, and its score as a whole number', async () => {
    await draw(
      [column('score'), column('W'), column('hitsFor'), column('hitDiff')],
      [standing('Ada', { W: 3, score: 10, hitsFor: 7, hitDiff: -2 })],
      'fr',
    );
    expect(heads().slice(-2)).toEqual(['Différence de touches', 'Score']);
    expect(cells()).toEqual([['Ada', '3', '9', '4', '1', '-2', '10']]);
  });

  it('TF_v1: as it was, the score at four decimals', async () => {
    await draw(
      [column('score', 4), column('W'), column('hitsReceived')],
      [standing('Ada', { W: 3, score: 4.5, hitsReceived: 2 })],
    );
    expect(heads()).toEqual(['Fighter', 'V', 'Pts+', 'Pts−', 'Dbl', 'Score']);
    expect(cells()).toEqual([['Ada', '3', '9', '4', '1', '4.5000']]);
  });
});
