// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { MedalPodium } from '@myclash/ui';
import { computeFinalRanking } from '@myclash/types';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { FinalRankingTab } from './FinalRankingTab';
import { StandingsTable } from './StandingsTable';
import { podiumLabels } from './podium-labels';
import { derivePodium, toStandingRow, type BracketSlot } from './tournament-data';

const LABELS = podiumLabels(createTranslator(getMessages('en')));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

/**
 * The team links of a Tournament's page (slice 4 plan, A7): a team's name leads to its page. An
 * individual Tournament draws exactly what it drew before (its markup is pinned below).
 */

const fighterStanding: PoolStandingsRow = {
  rank: 1,
  entrantId: 'reg-ada',
  displayName: 'Ada Lovelace',
  club: { name: 'Salle Lyon', abbreviation: 'SL' } as never,
  status: 'completed',
  stats: { W: 2, L: 0, D: 0, ptsScored: 10, ptsConceded: 4, doubles: 1, score: 2 },
  kind: 'individual',
  colour: null,
  logoUrl: null,
  outStatus: null,
};

/** A final between two Fighters: Ada beat Mary. */
const FIGHTER_FINAL = {
  id: 's-final',
  round: 1,
  position: 1,
  status: 'completed',
  matchId: 'm-final',
  redFighterName: 'Ada Lovelace',
  blueFighterName: 'Mary Somerville',
  redScore: 5,
  blueScore: 3,
  redSideId: 'reg-ada',
  blueSideId: 'reg-mary',
  winnerSideId: 'reg-ada',
  red: { kind: 'individual', name: 'Ada Lovelace', colour: null },
  blue: { kind: 'individual', name: 'Mary Somerville', colour: null },
  referees: [],
} as unknown as BracketSlot;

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
  vi.restoreAllMocks();
});

/** Draw `node`, its reads answered with `body`, and let them land. */
async function draw(node: React.ReactNode, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })),
  );
  await act(async () => {
    root.render(<I18nProvider locale="en">{node}</I18nProvider>);
  });
  await act(async () => {});
}

/** Lyon Blades (teal) and Paris Rapiers (amber): the team Tournament's two teams. */
const LYON_PAGE = '/e/open/t/team-open/team/lyon';
const PARIS_PAGE = '/e/open/t/team-open/team/paris';
const HREFS = { 'team-lyon': LYON_PAGE, 'team-paris': PARIS_PAGE };

const teamStanding: PoolStandingsRow = {
  ...fighterStanding,
  entrantId: 'team-lyon',
  displayName: 'Lyon Blades',
  club: null,
  kind: 'team',
  colour: 'teal',
};

const teamSide = (sideId: string, name: string, colour: string) => ({
  sideId,
  kind: 'team',
  registrationId: null,
  teamId: sideId,
  name,
  clubAbbrev: null,
  colour,
});

/** The team final: Paris beat Lyon. */
const TEAM_FINAL = {
  ...FIGHTER_FINAL,
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  redSideId: 'team-lyon',
  blueSideId: 'team-paris',
  winnerSideId: 'team-paris',
  red: teamSide('team-lyon', 'Lyon Blades', 'teal'),
  blue: teamSide('team-paris', 'Paris Rapiers', 'amber'),
} as unknown as BracketSlot;

/** Each link in `scope`: its words and the address it leads to. */
const linksOf = (scope: ParentNode) =>
  [...scope.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);

describe('a team`s name leads to its page', () => {
  it('in a Pool`s standings', async () => {
    await draw(
      <StandingsTable
        poolId="p1"
        poolName="Pool A"
        initialStandings={[toStandingRow(teamStanding)]}
        tournamentId="t1"
        teams
        teamHrefs={HREFS}
        seated={new Set()}
      />,
      { pools: [{ poolId: 'p1', poolName: 'Pool A', rows: [teamStanding] }] },
    );

    expect(linksOf(container.querySelector('tbody tr')!)).toEqual([['Lyon Blades', LYON_PAGE]]);
  });

  it('in the final ranking', async () => {
    await draw(
      <FinalRankingTab tournamentId="t1" bracketSlots={[TEAM_FINAL]} teamHrefs={HREFS} />,
      // The API's final places of that bracket (`GET final-ranking`).
      {
        decided: true,
        source: 'bracket',
        entries: computeFinalRanking([TEAM_FINAL], [], null),
        livePhaseId: null,
      },
    );

    expect(linksOf(container.querySelector('tbody')!)).toEqual([
      ['Paris Rapiers', PARIS_PAGE],
      ['Lyon Blades', LYON_PAGE],
    ]);
  });

  it('on the podium, and a place with no page stays text', () => {
    const podium = derivePodium([TEAM_FINAL])!;
    const hrefOf = (place: { sideId?: string | null }) =>
      place.sideId === 'team-paris' ? PARIS_PAGE : null;
    container.innerHTML = renderToStaticMarkup(
      <MedalPodium podium={podium} hrefOf={hrefOf} labels={LABELS} />,
    );

    expect(linksOf(container)).toEqual([['Paris Rapiers', PARIS_PAGE]]);
    expect(container.textContent).toContain('Lyon Blades');
  });
});

describe('an individual Tournament draws what it drew before', () => {
  it('one standings row', async () => {
    await draw(
      <StandingsTable
        poolId="p1"
        poolName="Pool A"
        initialStandings={[toStandingRow(fighterStanding)]}
        tournamentId="t1"
        teams={false}
        seated={new Set()}
      />,
      { pools: [{ poolId: 'p1', poolName: 'Pool A', rows: [fighterStanding] }] },
    );

    expect(container.querySelector('tbody tr')!.outerHTML).toMatchInlineSnapshot(
      `"<tr data-glide-id="reg-ada" class="[&amp;&gt;td]:border-b [&amp;&gt;td]:border-border last:[&amp;&gt;td]:border-b-0  text-foreground"><td class="py-2 pr-3"><p class="flex items-center gap-1 font-medium leading-tight text-foreground">Ada Lovelace</p><p class="text-xs text-muted">Salle Lyon</p></td><td class="px-2 py-2 text-center font-bold">2</td><td class="px-2 py-2 text-center">10</td><td class="px-2 py-2 text-center">4</td><td class="px-2 py-2 text-center">1</td><td class="bg-accent/5 py-2 px-2 text-right font-mono font-bold text-foreground">2.0000</td></tr>"`,
    );
  });

  it('the podium', () => {
    const podium = derivePodium([FIGHTER_FINAL])!;

    expect(
      renderToStaticMarkup(<MedalPodium podium={podium} showBronze={false} labels={LABELS} />),
    ).toMatchInlineSnapshot(
      `"<div class="w-full"><h3 class="mb-3 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-slate-500">Podium</h3><div class="mx-auto flex w-fit items-end justify-center gap-3"><div class="flex w-[120px] flex-col items-center" role="status"><span class="mb-1 text-2xl leading-none" aria-hidden="true">🥈</span><div class="flex w-full items-end justify-center rounded-t-md bg-slate-100 border border-slate-300 border-t-2 border-t-slate-400 h-[72px]"></div><div class="mt-2 flex min-h-[2.5em] w-full items-start justify-center px-0.5 text-xs"><span class="text-center font-semibold leading-tight break-words text-slate-900">Mary Somerville</span></div></div><div class="flex w-[120px] flex-col items-center" role="status"><span class="mb-1 text-2xl leading-none" aria-hidden="true">🥇</span><div class="flex w-full items-end justify-center rounded-t-md bg-amber-50 border border-amber-300 border-t-2 border-t-amber-400 h-[96px]"></div><div class="mt-2 flex min-h-[2.5em] w-full items-start justify-center px-0.5 text-xs"><span class="text-center font-semibold leading-tight break-words text-slate-900">Ada Lovelace</span></div></div></div></div>"`,
    );
  });
});
