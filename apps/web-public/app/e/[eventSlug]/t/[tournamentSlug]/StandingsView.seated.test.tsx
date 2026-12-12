// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { StandingsTable } from './StandingsTable';
import { StandingsView } from './StandingsView';
import { toStandingRow } from './tournament-data';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The live refetch needs a websocket; these tables are drawn from one read.
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

/**
 * "In the bracket" replaces the "made the bracket" line on the public Standings (ruling 1390;
 * Calls 14, 15): the bracket seats Marc and Ivan, not Ana and Lea. The page reads the seated set
 * once with the Tournament (`seatedEntrantIds`) and hands it to the overall table and to each
 * Pool's table, whose server render already carries the mark. No row is ruled off under a rank.
 */
const standing = (rank: number, entrantId: string, displayName: string): PoolStandingsRow => ({
  rank,
  entrantId,
  displayName,
  club: null,
  status: 'completed',
  stats: { W: 4 - rank, L: rank - 1, D: 0, ptsScored: 5, ptsConceded: 2, doubles: 0, score: 1 },
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
  decidingTiebreak: null,
});
const MARC = standing(1, 'reg-marc', 'Marc');
const ANA = standing(2, 'reg-ana', 'Ana');
const IVAN = standing(3, 'reg-ivan', 'Ivan');
const LEA = standing(4, 'reg-lea', 'Lea');
const SEATED = ['reg-marc', 'reg-ivan'];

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
  window.location.hash = '';
});

/** Each row's name line of a Pool's table, as its server render reads. */
function poolNames(seated: ReadonlySet<string>, locale: 'en' | 'fr' = 'en'): string[] {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <StandingsTable
        poolId="p-1"
        poolName="Pool A"
        tournamentId="t-1"
        initialStandings={[MARC, ANA, IVAN, LEA].map(toStandingRow)}
        teams={false}
        seated={seated}
      />
    </I18nProvider>,
  );
  return [...host.querySelectorAll('tbody tr td:first-child p:first-child')].map(
    (line) => line.textContent ?? '',
  );
}

/** The page's Standings tab, its overall table drawn from one read of the overall standings. */
async function openView(seatedEntrantIds: readonly string[] | undefined, byPool = false) {
  window.location.hash = byPool ? '#standings-by-pool' : '';
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            url.includes('mode=by-pool')
              ? { pools: [{ poolId: 'p-1', rows: [MARC, ANA, IVAN, LEA] }] }
              : {
                  rulesetCode: 'tf_v1',
                  rulesetVersion: '1.0.0',
                  columns: [],
                  rows: [MARC, ANA, IVAN, LEA],
                },
          ),
      }),
    ),
  );
  const pools = [{ id: 'p-1', name: 'Pool A', members: [], referees: [], standings: [] }];
  // The bracket's size, as the page used to hand it: a view that still drew the line reads it.
  const bracketOfTwo = { bracketSize: 2 } as object;
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <StandingsView
          {...bracketOfTwo}
          tournamentId="t-1"
          pools={pools as never}
          teams={false}
          seatedEntrantIds={seatedEntrantIds}
        />
      </I18nProvider>,
    );
  });
  await act(async () => {});
}

const overallNames = () =>
  [...container.querySelectorAll('tbody span.truncate')].map(
    (name) => name.parentElement?.textContent ?? '',
  );

describe("a Pool's table marks who is in the bracket (ruling 1390)", () => {
  it('server render: Marc and Ivan read "In the bracket"; Ana and Lea show nothing', () => {
    expect(poolNames(new Set(SEATED))).toEqual([
      'Marc In the bracket',
      'Ana',
      'Ivan In the bracket',
      'Lea',
    ]);
  });

  it('in French: « Dans le tableau »', () => {
    expect(poolNames(new Set(SEATED), 'fr')).toEqual([
      'Marc Dans le tableau',
      'Ana',
      'Ivan Dans le tableau',
      'Lea',
    ]);
  });

  it('nobody seated: no mark', () => {
    expect(poolNames(new Set())).toEqual(['Marc', 'Ana', 'Ivan', 'Lea']);
  });
});

describe('the Standings tab marks who is in the bracket (ruling 1390)', () => {
  it('overall: Marc and Ivan marked, Ana and Lea not', async () => {
    await openView(SEATED);
    expect(overallNames()).toEqual(['Marc In the bracket', 'Ana', 'Ivan In the bracket', 'Lea']);
  });

  it('by Pool: the page hands the set to each Pool table', async () => {
    await openView(SEATED, true);
    const lines = [...container.querySelectorAll('tbody tr td:first-child p:first-child')];
    expect(lines.map((line) => line.textContent)).toEqual([
      'Marc In the bracket',
      'Ana',
      'Ivan In the bracket',
      'Lea',
    ]);
  });

  // Base: the thick line under row `bracketSize` (2), wherever the seated rows are.
  it('no row is ruled off under a rank', async () => {
    await openView(SEATED);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(container.querySelectorAll('tbody tr.border-b-2')).toHaveLength(0);
  });

  it.each([
    ['nobody seated yet', []],
    ['no list (an API older than the page)', undefined],
  ])('%s: no mark', async (_, seatedEntrantIds) => {
    await openView(seatedEntrantIds);
    expect(overallNames()).toEqual(['Marc', 'Ana', 'Ivan', 'Lea']);
  });
});
