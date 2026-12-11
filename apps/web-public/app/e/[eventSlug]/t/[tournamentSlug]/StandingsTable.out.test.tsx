// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { StandingsTable } from './StandingsTable';
import { StandingsView } from './StandingsView';
import { toStandingRow } from './tournament-data';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The live refetch needs a websocket; these tables are drawn from one read.
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

/**
 * An out team's public standings row is marked (slice 8, rulings 1343, 1348; Call 93): Marc
 * withdrew Lyon Blades from Team Longsword. Lyon keeps its row, its name followed by the word;
 * Paris Rapiers, still in, shows none; a Fighter's row is as it was. The Pool's table (its rows
 * through `toStandingRow`) and the overall table (the API's rows as sent) each on its own.
 */
const standing = (over: Partial<PoolStandingsRow>): PoolStandingsRow => ({
  rank: 1,
  entrantId: 'team-lyon',
  displayName: 'Lyon Blades',
  club: null,
  status: 'in_progress',
  stats: { W: 1, L: 0, D: 0, ptsScored: 5, ptsConceded: 2, doubles: 0, score: 1 },
  kind: 'team',
  colour: 'teal',
  logoUrl: null,
  outStatus: 'withdrawn',
  decidingTiebreak: null,
  ...over,
});
const LYON = standing({});
const PARIS = standing({
  rank: 2,
  entrantId: 'team-paris',
  displayName: 'Paris Rapiers',
  colour: 'amber',
  outStatus: null,
});
const ANNA = standing({
  rank: 3,
  entrantId: 'reg-anna',
  displayName: 'Anna Roux',
  kind: 'individual',
  colour: null,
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

/** Each row's name line of the Pool's table, as a screen reader reads it. */
function poolNames(rows: PoolStandingsRow[], locale: 'en' | 'fr' = 'en'): string[] {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <StandingsTable
        poolId="p-1"
        poolName="Pool A"
        tournamentId="t-1"
        initialStandings={rows.map(toStandingRow)}
        teams
      />
    </I18nProvider>,
  );
  return [...host.querySelectorAll('tbody tr td:first-child p:first-child')].map(
    (line) => line.textContent ?? '',
  );
}

describe("a Pool's table marks an out team (ruling 1348)", () => {
  it('Lyon withdrawn reads "Lyon Blades Withdrawn"; Paris and Anna show nothing', () => {
    expect(poolNames([LYON, PARIS, ANNA])).toEqual([
      'Lyon Blades Withdrawn',
      'Paris Rapiers',
      'Anna Roux',
    ]);
  });

  // Closing review 8-5 / D11 M3: the line is a flex box with a gap; the badge adds no margin to it.
  it('the badge in the flex line takes no margin of its own', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(
      <I18nProvider locale="en">
        <StandingsTable
          poolId="p-1"
          poolName="Pool A"
          tournamentId="t-1"
          initialStandings={[LYON].map(toStandingRow)}
          teams
        />
      </I18nProvider>,
    );
    const line = host.querySelector('tbody tr td:first-child p:first-child')!;
    expect(line.className).toContain('gap-1');
    const badge = [...line.querySelectorAll('span')].find((s) => s.textContent === 'Withdrawn')!;
    expect(badge.className).not.toContain('ml-2');
  });

  it('in French, a team is feminine: « Retirée », « Disqualifiée »', () => {
    expect(poolNames([LYON, { ...PARIS, outStatus: 'disqualified' }], 'fr')).toEqual([
      'Lyon Blades Retirée',
      'Paris Rapiers Disqualifiée',
    ]);
  });

  // During a deploy the page may be newer than the API: no field reads as in, never a crash.
  it('a row with no outStatus, or a word the page does not know, shows no badge', () => {
    const { outStatus: _none, ...lyonOfAnOlderApi } = LYON;
    const unknown = { ...PARIS, outStatus: 'banana' } as unknown as PoolStandingsRow;
    expect(poolNames([lyonOfAnOlderApi as PoolStandingsRow, unknown])).toEqual([
      'Lyon Blades',
      'Paris Rapiers',
    ]);
  });
});

describe('the overall table marks an out team (ruling 1348)', () => {
  it('Lyon withdrawn reads "Lyon Blades Withdrawn"; Paris and Anna show nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              rulesetCode: 'tf_v1',
              rulesetVersion: '1.0.0',
              columns: [],
              rows: [LYON, PARIS, ANNA],
            }),
        }),
      ),
    );
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <StandingsView tournamentId="t-1" pools={[]} teams />
        </I18nProvider>,
      );
    });
    await act(async () => {});

    const names = [...container.querySelectorAll('tbody span.truncate')].map(
      (name) => name.parentElement?.textContent ?? '',
    );
    expect(names).toEqual(['Lyon Blades Withdrawn', 'Paris Rapiers', 'Anna Roux']);
  });
});
