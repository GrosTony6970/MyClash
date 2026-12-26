// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolStandingsRow, StandingsCut } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { StandingsView } from './StandingsView';

/**
 * The cut line in the public overall standings (S2 part 2, Task 17): round 1 is over, two go on,
 * Marc and Ana above the line, which is final now.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

const standing = (rank: number, name: string): PoolStandingsRow => ({
  rank,
  entrantId: `reg-${name}`,
  displayName: name,
  club: null,
  status: 'completed',
  stats: {},
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
});
const ROWS = [standing(1, 'Marc'), standing(2, 'Ana'), standing(3, 'Ivan'), standing(4, 'Lea')];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.location.hash = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function open(cut: StandingsCut | null) {
  const body = { rulesetCode: 'tf_v1', rulesetVersion: '1.0.0', columns: [], rows: ROWS, cut };
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })),
  );
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <StandingsView tournamentId="t-1" pools={[]} teams={false} />
      </I18nProvider>,
    );
  });
  await act(async () => {});
}

const bodyRows = () =>
  [...container.querySelectorAll('tbody tr')].map((tr) =>
    tr.querySelector('td[colspan]')
      ? `— ${tr.textContent} —`
      : (tr.querySelector('span.truncate')?.textContent ?? ''),
  );

/** Whether the header has its own line: with a cut line at the same place there would be two. */
const headerLine = () => container.querySelector('thead tr')!.className.includes('border-b');

describe('the cut line in the public overall standings', () => {
  it('under the second, final once the round is over', async () => {
    await open({
      round: 1,
      final: true,
      lines: [{ into: 'next', from: 'all', lastRank: 2, poolPlaces: null }],
    });
    expect(bodyRows()).toEqual([
      'Marc',
      'Ana',
      '— Above the line: go on to round 2 —',
      'Ivan',
      'Lea',
    ]);
  });

  it('no cut: no line', async () => {
    await open(null);
    expect(bodyRows()).toEqual(['Marc', 'Ana', 'Ivan', 'Lea']);
    expect(headerLine()).toBe(true);
  });

  it('above the first row, it takes the place of the line under the header', async () => {
    await open({
      round: 1,
      final: true,
      lines: [{ into: 'next', from: 'all', lastRank: 0, poolPlaces: null }],
    });
    expect(bodyRows()[0]).toBe('— Above the line: go on to round 2 —');
    expect(headerLine()).toBe(false);
  });
});
