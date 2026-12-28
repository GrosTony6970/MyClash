// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { PoolMatchesView } from './PoolMatchesView';
import { PoolsCompositionView } from './PoolsCompositionView';
import { StandingsView } from './StandingsView';
import { poolsByRound, roundTitleAt } from './pool-sections';
import { buildSelfPoolHighlight } from './self-pool-highlight';
import { poolEntrantCount, type Pool } from './tournament-data';

/**
 * The public page of a Tournament of two pool rounds (S2 part 2, Task 19). Round 1: Ann and Ben in
 * Pool 1, Cleo and Dan in Pool 2. Ann and Cleo went on to Pool 3, round 2. Pool 4 of round 2 is
 * prepared: nobody is named in it yet.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

const member = (name: string) =>
  ({ sideId: `reg-${name}`, fighterName: name }) as unknown as Pool['members'][number];
const pool = (id: string, round: number, names: string[]): Pool => ({
  id,
  name: `Pool ${id}`,
  round,
  members: names.map(member),
  referees: [],
  standings: [],
});
const POOLS = [
  pool('1', 1, ['Ann', 'Ben']),
  pool('2', 1, ['Cleo', 'Dan']),
  pool('3', 2, ['Ann', 'Cleo']),
  pool('4', 2, []),
];

describe('the rounds of a public Tournament', () => {
  it('counts each Fighter once: 4, not the 6 seats of the two rounds', () => {
    expect(poolEntrantCount(POOLS)).toBe(4);
  });

  it('lists the Pools round by round, a title above the first of each', () => {
    expect(poolsByRound(POOLS).map((g) => [g.round, g.pools.map((p) => p.id)])).toEqual([
      [1, ['1', '2']],
      [2, ['3', '4']],
    ]);
    expect(POOLS.map((_, i) => roundTitleAt(POOLS, i))).toEqual([1, null, 2, null]);
    expect(roundTitleAt([POOLS[0]!], 0)).toBeNull();
  });

  it('"YOU" rings her Pool of the last round she sits in', () => {
    const highlight = buildSelfPoolHighlight({
      refereeOf: [],
      tournamentName: 'Longsword',
      pools: POOLS,
      highlightSideId: 'reg-Ann',
    });
    expect(highlight.scrollTargetPoolId).toBe('3');
  });
});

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

describe('a prepared Pool on the public page', () => {
  it('the Pool list says its seats are to be decided', async () => {
    await act(async () => {
      root.render(
        <PoolsCompositionView
          pools={[{ ...POOLS[3]!, liceName: null, liceColorHex: null, startAt: null }]}
          accentColor="#000000"
          teams={false}
          locale="en"
          timezone="Europe/Paris"
        />,
      );
    });
    expect(container.textContent).toContain('To be decided');
  });

  // S2 part 3, Task 14: Pool 4 is round 2's Lower Pool; the Pool's name is stored data.
  it('the Pool list names its level, in French too', async () => {
    await act(async () => {
      root.render(
        <PoolsCompositionView
          pools={[
            { ...POOLS[3]!, tier: 'lower', liceName: null, liceColorHex: null, startAt: null },
            { ...POOLS[0]!, liceName: null, liceColorHex: null, startAt: null },
          ]}
          accentColor="#000000"
          teams={false}
          locale="fr"
          timezone="Europe/Paris"
        />,
      );
    });
    const titles = [...container.querySelectorAll('h3')].map((h) => h.textContent);
    // The section title, "not scheduled", then each Pool.
    expect(titles.slice(1)).toEqual(['Pool 4 · Niveau inférieur', 'Pool 1']);
  });

  it('the standings by Pool name its level', async () => {
    window.location.hash = '#standings-by-pool';
    const body = { rulesetCode: 'tf_v1', rulesetVersion: '1.0.0', columns: [], rows: [] };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })),
    );
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <StandingsView
            tournamentId="t-1"
            pools={[{ ...POOLS[3]!, tier: 'lower' }, POOLS[0]!]}
            teams={false}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {});
    const titles = [...container.querySelectorAll('[role="region"] h3')].map((h) => h.textContent);
    expect(titles).toEqual(['Pool 4 · Lower', 'Pool 1']);
  });

  it('the bouts list: a title per round, and its bout "to be decided"', async () => {
    const bout = (names: [string | null, string | null]) => ({
      matchId: `m-${names.join()}`,
      roundCode: 'LSW-P1-M1',
      status: 'scheduled',
      scheduledAt: null,
      redFighterName: names[0],
      redClubAbbrev: null,
      redRegistrationId: null,
      blueFighterName: names[1],
      blueClubAbbrev: null,
      blueRegistrationId: null,
      refereeNames: [],
    });
    const body = {
      sideColors: null,
      pools: [
        { poolId: 'p1', poolName: 'Pool 1', round: 1, matches: [bout(['Ann', 'Ben'])] },
        {
          poolId: 'p4',
          poolName: 'Pool 4',
          round: 2,
          tier: 'upper',
          matches: [bout([null, null])],
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })),
    );
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <PoolMatchesView eventSlug="open" tournamentSlug="longsword" teams={false} />
        </I18nProvider>,
      );
    });
    await act(async () => {});
    const titles = [...container.querySelectorAll('h2')].map((h) => h.textContent);
    expect(titles).toEqual(['Round 1', 'Round 2']);
    // S2 part 3, Task 14: Pool 4 is round 2's Upper Pool.
    const pools = [...container.querySelectorAll('h3')].map((h) => h.textContent);
    expect(pools).toEqual(['Pool 1', 'Pool 4 · Upper']);
    // Both sides of the prepared bout.
    expect(container.textContent?.match(/To be decided/g)).toHaveLength(2);
  });
});
