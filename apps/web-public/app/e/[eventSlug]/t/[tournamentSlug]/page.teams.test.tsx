// @vitest-environment jsdom
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { MedalPodium } from '@myclash/ui';
import type { PublicTeam } from '@myclash/types/public-team';
import TournamentPage from './(tournament)/page';
import { FinalRankingTab } from './FinalRankingTab';
import { ParticipantsTab } from './ParticipantsTab';
import { PoolsCompositionView } from './PoolsCompositionView';
import { StandingsView } from './StandingsView';
import { TeamsPanel } from './TeamsPanel';
import { TournamentTabs } from './TournamentTabs';

/**
 * A team Tournament's page (slice 4 plan, A7): its Teams tab and every team link come from its
 * teams list, read with the login. Its participants route is never read: that route will carry
 * the members as entries (A9), and would turn the tab on from another source.
 */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('../../../../../src/lib/api-url', () => ({
  getServerApiUrl: () => 'http://api.test',
  getPublicApiUrl: () => 'http://api.test',
}));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
const LOGIN = { cookie: 'myclash-login=member' };
vi.mock('../../../../../src/lib/login-cookie', () => ({ requestLoginHeader: async () => LOGIN }));
vi.mock('@myclash/next-i18n/server', () => ({
  getServerT: async () => createTranslator(getMessages('en')),
  resolveServerLocale: async () => 'en',
}));
vi.mock('../../_lib/event-or-not-found', () => ({
  readEventOnce: async () => ({ kind: 'notFound' }),
}));

const TEAMS_PATH = '/api/v1/events/open/tournaments/team-open/teams';
const PARTICIPANTS_PATH = '/api/v1/events/open/participants';
const LYON_PAGE = '/e/open/t/team-open/team/lyon';

const LYON: PublicTeam = {
  sideId: 'team-lyon',
  name: 'Lyon Blades',
  slug: 'lyon',
  colour: 'teal',
  logoUrl: null,
  size: 3,
  captainName: 'Chloé',
  members: [
    { name: 'Anna', position: 1, captain: false },
    { name: 'Ben', position: 2, captain: false },
    { name: 'Chloé', position: null, captain: true },
  ],
  outStatus: null,
};

const side = (sideId: string, name: string, kind: 'team' | 'individual') => ({
  sideId,
  kind,
  registrationId: kind === 'team' ? null : sideId,
  teamId: kind === 'team' ? sideId : null,
  name,
  clubAbbrev: null,
  colour: null,
});

/** The standings of a Tournament of `kind`; `final`: Lyon beat Paris in a decided final. */
function standingsOf(kind: 'individual' | 'team', { pools = true, final = false } = {}) {
  const [red, blue] = kind === 'team' ? ['team-lyon', 'team-paris'] : ['reg-ada', 'reg-mary'];
  return {
    ok: true,
    data: {
      tournament: {
        id: 't1',
        name: 'Team Open',
        weapon: 'longsword',
        rulesetCode: 'TF_v1',
        status: 'running',
        rulesetRepins: [],
        entrantKind: kind,
      },
      pools: pools ? [{ id: 'p1', name: 'Pool A', members: [], referees: [], standings: [] }] : [],
      bracketSlots: final
        ? [
            {
              id: 's1',
              round: 1,
              position: 1,
              status: 'completed',
              redFighterName: 'Lyon Blades',
              blueFighterName: 'Paris Rapiers',
              redSideId: red,
              blueSideId: blue,
              winnerSideId: red,
              red: side(red!, 'Lyon Blades', kind),
              blue: side(blue!, 'Paris Rapiers', kind),
              referees: [],
            },
          ]
        : [],
      bracketSize: 2,
      bracketRounds: 1,
    },
  };
}

/** The participants route as it will answer after A9: a team's members, as entries. */
const MEMBERS_AS_ENTRIES = {
  ok: true,
  data: [
    {
      personId: 'p-anna',
      displayName: 'Anna',
      clubName: null,
      clubAbbrev: null,
      tournaments: [{ slug: 'team-open', registrationState: 'active' }],
    },
  ],
} as never;

const FAILED = { ok: false, kind: 'http', status: 500, message: 'boom' } as never;

/** Answer the standings with `standings`, the teams list with `teams`, the rest as below. */
function serve(standings: unknown, teams: unknown) {
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    if (path.endsWith('/standings')) return standings as never;
    if (path === TEAMS_PATH) return teams as never;
    if (path === PARTICIPANTS_PATH) return MEMBERS_AS_ENTRIES;
    return { ok: false, kind: 'http', status: 404 } as never;
  });
}

const asked = () => vi.mocked(apiRequest).mock.calls.map(([, path]) => path);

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

interface Tab {
  key: string;
  label: string;
  visible: boolean;
  panel: ReactNode;
}

async function tabs(): Promise<Tab[]> {
  const page = await TournamentPage({
    params: Promise.resolve({ eventSlug: 'open', tournamentSlug: 'team-open' }),
  });
  return find(page, TournamentTabs)!.props['tabs'] as Tab[];
}
const tabOf = (all: Tab[], key: string) => all.find((tab) => tab.key === key)!;

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

// S2 part 3, Task 16: the page copies each Pool's fields by hand; spec 68 found its level dropped.
describe('the Pool list of a round with levels', () => {
  it('hands each Pool its level', async () => {
    const standings = standingsOf('individual');
    standings.data.pools = [
      {
        id: 'p7',
        name: 'Pool 7',
        round: 2,
        tier: 'lower',
        members: [],
        referees: [],
        standings: [],
      },
    ] as never;
    serve(standings, { ok: true, data: [] });

    const list = find(tabOf(await tabs(), 'pools').panel, PoolsCompositionView)!;

    expect(list.props['pools']).toMatchObject([{ name: 'Pool 7', tier: 'lower' }]);
  });
});

describe('a team Tournament`s Teams tab', () => {
  it('reads the teams list with the login, and never the participants route', async () => {
    serve(standingsOf('team'), { ok: true, data: [LYON] });

    await tabs();

    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith('http://api.test', TEAMS_PATH, {
      cache: 'no-store',
      headers: LOGIN,
    });
    expect(asked()).not.toContain(PARTICIPANTS_PATH);
  });

  it('shows the teams before any Pool exists: the name leads to the team`s page', async () => {
    serve(standingsOf('team', { pools: false }), { ok: true, data: [LYON] });

    const teamsTab = tabOf(await tabs(), 'participants');

    expect(teamsTab).toMatchObject({ label: 'Teams', visible: true });
    expect(find(teamsTab.panel, TeamsPanel)).toBeDefined();
    const html = renderToStaticMarkup(teamsTab.panel as ReactElement);
    expect(html).toContain(`href="${LYON_PAGE}"`);
    expect(html).toContain('Captain');
    expect(html).toContain('Fighter 3');
  });

  it('a failed list: no tab, no Participants list, the route not asked, and logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    serve(standingsOf('team'), FAILED);

    const participants = tabOf(await tabs(), 'participants');

    expect(participants.visible).toBe(false);
    expect(find(participants.panel, ParticipantsTab)).toBeUndefined();
    expect(asked()).not.toContain(PARTICIPANTS_PATH);
    expect(logged).toHaveBeenCalledWith(
      '[tournament-page] the teams list read failed',
      expect.objectContaining({ eventSlug: 'open', tournamentSlug: 'team-open' }),
    );
  });

  it('a failed list leaves the standings as they are, with no link', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    serve(standingsOf('team'), FAILED);

    const standings = find(tabOf(await tabs(), 'standings').panel, StandingsView)!.props;

    expect(standings['pools']).toEqual(standingsOf('team').data.pools);
    expect(standings['teamHrefs']).toEqual({});
  });
});

describe('a team Tournament hands each team`s page to its tables', () => {
  it('the standings, the final ranking and the podium', async () => {
    serve(standingsOf('team', { final: true }), { ok: true, data: [LYON] });

    const all = await tabs();

    const hrefs = { 'team-lyon': LYON_PAGE };
    expect(find(tabOf(all, 'standings').panel, StandingsView)!.props['teamHrefs']).toEqual(hrefs);
    expect(find(tabOf(all, 'finalranking').panel, FinalRankingTab)!.props['teamHrefs']).toEqual(
      hrefs,
    );
    const podium = renderToStaticMarkup(find(tabOf(all, 'podium').panel, MedalPodium)!);
    expect(podium).toContain(`<a href="${LYON_PAGE}" class="hover:underline">Lyon Blades</a>`);
    expect(podium).not.toContain('Paris Rapiers</a>');
  });
});

describe('an individual Tournament', () => {
  it('lists its participants from their route, reads no teams list, and links no name', async () => {
    serve(standingsOf('individual', { final: true }), { ok: true, data: [LYON] });

    const all = await tabs();

    const participants = tabOf(all, 'participants');
    expect(participants).toMatchObject({ label: 'Participants', visible: true });
    expect(find(participants.panel, ParticipantsTab)).toBeDefined();
    expect(find(participants.panel, TeamsPanel)).toBeUndefined();
    expect(asked()).toContain(PARTICIPANTS_PATH);
    expect(asked()).not.toContain(TEAMS_PATH);
    const podium = renderToStaticMarkup(find(tabOf(all, 'podium').panel, MedalPodium)!);
    expect(podium).not.toContain('<a ');
  });
});
