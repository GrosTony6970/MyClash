// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { StandingsView } from './StandingsView';

/** Why a Fighter is below another one, in the figures the table prints (ruling 1880). */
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
const BELOW = {
  ...standing(2, 'Ana'),
  stats: { score: 1.125 },
  decidingTiebreak: { key: 'score', mine: 1.125, theirs: 1.1327 },
};
const ROWS = [{ ...standing(1, 'Marc'), stats: { score: 1.1327 } }, BELOW];
const COLUMNS = [{ key: 'score', label: 'Score', type: 'number', decimals: 4 }];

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

async function open() {
  const body = {
    rulesetCode: 'tf_v1',
    rulesetVersion: '1.0.0',
    columns: COLUMNS,
    rows: ROWS,
    cut: null,
  };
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

it('says why Ana is below Marc in the same decimals as the table', async () => {
  await open();
  expect(container.textContent).toContain('1.1250');
  await act(async () => {
    for (const toggle of container.querySelectorAll<HTMLElement>('summary, tbody button'))
      toggle.click();
  });
  expect(container.textContent).toContain('Ranked below Marc on Score (1.1250 vs 1.1327).');
});
