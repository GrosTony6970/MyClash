// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { PoolMatchesView } from './PoolMatchesView';
import { PoolsCompositionView, type PoolMember } from './PoolsCompositionView';
import { buildSelfPoolHighlight } from './self-pool-highlight';
import { StandingsTable } from './StandingsTable';
import { toStandingRow } from './tournament-data';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The live refetch needs a websocket; these pages are drawn from one read.
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

/**
 * The personal Tournament page marks the reader's own row by her side key (ruling 1145, G4): her
 * Registration in an individual Tournament, her team in a team one. A member has no Registration
 * here, so a mark by Registration found no row of hers.
 */
const TEAM_BOUT = {
  matchId: 'm-1',
  roundCode: 'LSW-P1-M1',
  status: 'completed',
  scheduledAt: null,
  redFighterName: 'Lyon Blades',
  redClubAbbrev: null,
  redRegistrationId: null,
  redSideId: 'team-lyon',
  redColour: 'teal',
  redLogoUrl: null,
  redScore: 5,
  blueFighterName: 'Paris Rapiers',
  blueClubAbbrev: null,
  blueRegistrationId: null,
  blueSideId: 'team-paris',
  blueColour: 'amber',
  blueLogoUrl: null,
  blueScore: 2,
  winnerRegistrationId: null,
  winnerSideId: 'team-paris',
  liceName: null,
  liceColorHex: null,
};

const teamSeat = (sideId: string, name: string, colour: string): PoolMember => ({
  sideId,
  registrationId: null,
  fighterName: name,
  clubName: null,
  clubAbbreviation: null,
  colour,
  logoUrl: null,
  seed: null,
});

const teamStanding = (entrantId: string, name: string, colour: string): PoolStandingsRow => ({
  rank: 1,
  entrantId,
  displayName: name,
  club: null,
  status: 'completed',
  stats: { W: 1, L: 0, D: 0, ptsScored: 5, ptsConceded: 2, doubles: 0, score: 1 },
  kind: 'team',
  colour,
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

/** The cell of a side's name: the chip, then the name, then the reader's mark. */
const nameCell = (name: string) =>
  [...container.querySelectorAll('td')].find((td) => td.textContent?.includes(name))!;

describe("the reader's own row, by side key", () => {
  const standings = [
    toStandingRow(teamStanding('team-lyon', 'Lyon Blades', 'teal')),
    toStandingRow(teamStanding('team-paris', 'Paris Rapiers', 'amber')),
  ];
  const seats = [
    teamSeat('team-lyon', 'Lyon Blades', 'teal'),
    teamSeat('team-paris', 'Paris Rapiers', 'amber'),
  ];
  const table = (highlightSideId: string | null) =>
    renderToStaticMarkup(
      <I18nProvider locale="en">
        <StandingsTable
          poolId="p-1"
          poolName="Pool A"
          tournamentId="t-1"
          initialStandings={standings}
          teams
          highlightSideId={highlightSideId}
          seated={new Set()}
        />
      </I18nProvider>,
    );

  it("marks her team's bout side, and no other", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              tournamentId: 't-1',
              sideColors: { red: 'red', blue: 'blue' },
              timezone: 'Europe/Paris',
              pools: [{ poolId: 'p-1', poolName: 'Pool A', matches: [TEAM_BOUT] }],
            }),
        }),
      ),
    );
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <PoolMatchesView eventSlug="e" tournamentSlug="t" teams highlightSideId="team-lyon" />
        </I18nProvider>,
      );
    });
    await act(async () => {});
    expect(nameCell('Lyon Blades').textContent).toContain('You');
    expect(nameCell('Paris Rapiers').textContent).not.toContain('You');
  });

  it("tints her team's seat in the Pool card, and no other", () => {
    act(() =>
      root.render(
        <PoolsCompositionView
          pools={[
            {
              id: 'p-1',
              name: 'Pool A',
              members: seats,
              referees: [],
              liceName: null,
              liceColorHex: null,
              startAt: null,
            },
          ]}
          accentColor="#64748b"
          teams
          highlightSideId="team-paris"
          locale="en"
          timezone="Europe/Paris"
        />,
      ),
    );
    const [lyon, paris] = [...container.querySelectorAll('li')];
    expect(lyon!.className).not.toContain('bg-accent/5');
    expect(paris!.className).toContain('bg-accent/5');
  });

  it("marks her team's standings row, and no other", () => {
    const html = table('team-lyon');
    // The row tint sits on the <tr>; the Score cell carries its own `bg-accent/5`.
    expect(html.match(/<tr [^>]*class="[^"]*bg-accent\/5/g)).toHaveLength(1);
    expect(html.match(/You/g)).toHaveLength(1);
    expect(html.indexOf('You')).toBeGreaterThan(html.indexOf('Lyon Blades'));
    expect(html.indexOf('You')).toBeLessThan(html.indexOf('Paris Rapiers'));
  });

  it('marks no row for a reader with no side', () => {
    const html = table(null);
    expect(html).not.toMatch(/<tr class="[^"]*bg-accent\/5/);
    expect(html).not.toContain('You');
  });
});

it('writes the start of a Pool on the clock of the Event, whoever draws it', () => {
  const pool = {
    id: 'p-1',
    name: 'Pool A',
    members: [],
    referees: [],
    liceName: null,
    liceColorHex: null,
    // Saturday 23:30 in Montreal, Sunday in Paris.
    startAt: '2027-03-07T04:30:00.000Z',
  };
  act(() =>
    root.render(
      <PoolsCompositionView
        pools={[pool]}
        accentColor="#000000"
        teams={false}
        locale="en"
        timezone="America/Montreal"
      />,
    ),
  );
  expect(container.querySelector('h3')!.textContent).toBe('Saturday 6 March · 23:30');
});

it('the referees of a Pool: "You" is on the reader, never on who shares her role', () => {
  const chip = (displayName: string) => ({
    role: 'director',
    roleLabel: 'Director',
    displayName,
    status: 'assigned',
    skillColor: 'orange',
  });
  const pool = {
    id: 'pool-1',
    name: 'Pool 1',
    members: [],
    referees: [chip('Marc Blanc'), chip('Rita Ref')],
    liceName: null,
    liceColorHex: null,
    startAt: null,
  };
  const duty = { tournamentName: 'Open', poolName: 'Pool 1', role: 'director' };
  const page = (refereeName: string | null) => {
    const self = buildSelfPoolHighlight({
      refereeOf: [{ ...duty, refereeName }],
      tournamentName: 'Open',
      pools: [pool],
      highlightSideId: null,
    });
    act(() =>
      root.render(
        <PoolsCompositionView
          pools={[pool]}
          accentColor="#000000"
          refereeRowKeys={self.refereeRowKeys}
          teams={false}
          locale="en"
          timezone="Europe/Paris"
        />,
      ),
    );
    return [...container.querySelectorAll('footer li')].map((li) => li.textContent);
  };
  const marked = page('Rita Ref').map((line) => /you/i.test(line ?? ''));
  expect(marked).toEqual([false, true]);
  // No name known: nobody is marked, rather than both.
  expect(page(null).some((line) => /you/i.test(line ?? ''))).toBe(false);
});
