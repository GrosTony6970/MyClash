// @vitest-environment jsdom
import { act, isValidElement, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Relative: this app's tsconfig leaves test files out, and Vite applies its `@/` to the files it holds.
import { I18nProvider } from '../../../../../../src/i18n/I18nProvider';
import { PoolsCompositionView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/PoolsCompositionView';
import { PoolListSelfFocus } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/PoolListSelfFocus';
import { PoolMatchesView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/PoolMatchesView';
import { StandingsView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/StandingsView';
import { SwissRoundsView } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/SwissRoundsView';
import { FinalRankingTab } from '../../../../../e/[eventSlug]/t/[tournamentSlug]/FinalRankingTab';
import PersonalTournamentPage from './page';

/**
 * Ruling 1137: the personal Tournament page rings the reader's own Pool by her side key. Anna
 * holds Slot 2 of Lyon Blades: her entry has no Registration, so a ring by Registration found
 * no Pool. Her side is her team, and Lyon Blades sits in Pool B.
 */
const captured = vi.hoisted(() => ({
  tabs: null as Array<{ key: string; panel: ReactNode }> | null,
  tournament: null as Record<string, unknown> | null,
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'open', tournamentSlug: 'team-melee' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('../../../../../../src/lib/supabase-browser', () => ({
  useRealtimeWithFallback: () => {},
}));
vi.mock('../../../../../../src/components/me/hooks', () => ({
  useMyEvents: () => ({
    events: [
      {
        event: { slug: 'open' },
        refereeOf: [],
        tournaments: [captured.tournament],
      },
    ],
    loading: false,
    error: false,
    retry: () => {},
  }),
}));
vi.mock('../../../../../e/[eventSlug]/t/[tournamentSlug]/TournamentTabs', () => ({
  TournamentTabs: (props: { tabs: Array<{ key: string; panel: ReactNode }> }) => {
    captured.tabs = props.tabs;
    return null;
  },
}));

const member = (sideId: string, name: string) => ({
  sideId,
  registrationId: null,
  fighterName: name,
  clubName: null,
  clubAbbreviation: null,
  seed: null,
  colour: null,
  logoUrl: null,
});
const STANDINGS = {
  tournament: {
    id: 't-team',
    name: 'Team Melee',
    weapon: 'longsword',
    rulesetCode: 'TF_v1',
    status: 'running',
    rulesetRepins: [],
    entrantKind: 'team',
  },
  pools: [
    { id: 'pool-a', name: 'Pool A', members: [member('team-x', 'X')], referees: [], standings: [] },
    {
      id: 'pool-b',
      name: 'Pool B',
      members: [member('team-lyon', 'Lyon Blades')],
      referees: [],
      standings: [],
    },
  ],
  bracketSlots: [],
  bracketSize: 0,
  bracketRounds: 0,
};
const entryWith = (over: Record<string, unknown>) => ({
  id: 't-team',
  slug: 'team-melee',
  name: 'Team Melee',
  registered: true,
  registrationId: null,
  team: null,
  ...over,
});

/** The first element of `type` in a drawn tree, looked for through every element's children. */
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, type);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === type) return node as ReactElement<Record<string, unknown>>;
  return find(node.props.children, type);
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  captured.tabs = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

/** The Pool tab's ring and scroll target, for a reader whose entry here is `tournament`. */
async function poolTabFor(tournament: Record<string, unknown>) {
  captured.tournament = tournament;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(STANDINGS) })),
  );
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <PersonalTournamentPage />
      </I18nProvider>,
    );
  });
  await act(async () => {});
  expect(captured.tabs, 'the page drew no tabs').not.toBeNull();
  const panel = captured.tabs!.find((tab) => tab.key === 'pools')!.panel;
  return {
    ring: find(panel, PoolsCompositionView)!.props['ringPoolIds'],
    target: find(panel, PoolListSelfFocus)!.props['targetPoolId'],
  };
}

describe("the personal Tournament page rings the reader's own Pool by side key (1137)", () => {
  it("rings her team's Pool for a member of the team", async () => {
    const team = { id: 'team-lyon', name: 'Lyon Blades', position: 2 };
    expect(await poolTabFor(entryWith({ team }))).toEqual({ ring: ['pool-b'], target: 'pool-b' });
  });

  it('rings no Pool when she has no entry here', async () => {
    expect(await poolTabFor(entryWith({ registered: false }))).toEqual({ ring: [], target: null });
  });
});

/** The side key every "this is you" mark of the page reads (ruling 1145, G4). */
async function marksFor(tournament: Record<string, unknown>) {
  await poolTabFor(tournament);
  const panel = (key: string) => captured.tabs!.find((tab) => tab.key === key)!.panel;
  return {
    poolCard: find(panel('pools'), PoolsCompositionView)!.props['highlightSideId'],
    bouts: find(panel('poolmatches'), PoolMatchesView)!.props['highlightSideId'],
    standings: find(panel('standings'), StandingsView)!.props['highlightSideId'],
    swiss: find(panel('swiss'), SwissRoundsView)!.props['highlightSideId'],
    ranking: find(panel('finalranking'), FinalRankingTab)!.props['highlightSideId'],
  };
}

describe('every "this is you" mark of the page reads her side key (1145)', () => {
  const all = (key: string | null) => ({
    poolCard: key,
    bouts: key,
    standings: key,
    swiss: key,
    ranking: key,
  });

  it('is her team for a member of the team', async () => {
    const team = { id: 'team-lyon', name: 'Lyon Blades', position: 2 };
    expect(await marksFor(entryWith({ team }))).toEqual(all('team-lyon'));
  });

  it('is her Registration for a Fighter, as it was', async () => {
    expect(await marksFor(entryWith({ registrationId: 'reg-ada' }))).toEqual(all('reg-ada'));
  });

  it('is nobody for a reader with no entry here', async () => {
    expect(await marksFor(entryWith({ registered: false }))).toEqual(all(null));
  });
});
