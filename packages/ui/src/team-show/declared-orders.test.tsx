// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import type { BoutTeam, DeclaredOrders, DeclaredPlace } from '@myclash/types/lineups';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { DisplayMatch } from '../types/match-events';
import { legibleOn, sideStyle } from '../utils/side-color';
import { TeamShowLines } from './lines';

/**
 * The declared pair under the clock (slice 5; Call 18, ruling 1252). Lyon (red, team `team-2`:
 * Anna 1, Ben 2, Cara 3) meets Paris (blue, team `team-1`: Xavier 1, Yann 2, Zoé 3). The pair
 * lists Paris first, as the server sorts it by team id: each line must find its team by id and
 * stand in its colour's column. The live read is stubbed, so a static render draws the whole board.
 */
const live = vi.hoisted(() => ({ match: null as unknown, clock: null as unknown }));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: [],
    corrections: [],
    protests: [],
    exchanges: [],
    clock: live.clock,
    elapsedMs: 0,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

/** Words as their key and values, so a line reads as what it asks for. */
const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join()})` : key;

const member = (name: string, position: number) => ({ teamSlotId: name, position, name });
const LYON: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Cara', 3)],
};
const PARIS: BoutTeam = {
  size: 3,
  members: [member('Xavier', 1), member('Yann', 2), member('Zoé', 3)],
};

const place = (name: string, position: number): DeclaredPlace => ({
  position,
  teamSlotId: name,
  name,
  removed: false,
});
/** Lyon comes on Ben, Cara, Anna; Paris Zoé, Xavier, Yann. Paris first: its id sorts first. */
const PAIR: DeclaredOrders = {
  clientUuid: 'pair-1',
  recordedAt: '2026-12-05T10:00:00.000Z',
  teams: [
    { teamId: 'team-1', places: [place('Zoé', 3), place('Xavier', 1), place('Yann', 2)] },
    { teamId: 'team-2', places: [place('Ben', 2), place('Cara', 3), place('Anna', 1)] },
  ],
};

const IDLE = { status: 'idle', activeMs: 0, runningFrom: null, events: [] };

/** A team bout waiting for its Start, its pair declared. */
const idleBout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'scheduled',
  phaseType: 'pool',
  matchNumberLabel: '1',
  redScore: 0,
  blueScore: 0,
  redSideId: 'team-2',
  blueSideId: 'team-1',
  winnerSideId: null,
  redFighterName: 'Lyon',
  blueFighterName: 'Paris',
  redColour: 'green',
  blueColour: 'violet',
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  currentRound: 1,
  bestOf: 1,
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  redTeam: LYON,
  blueTeam: PARIS,
  lineups: [],
  redOnPiste: null,
  blueOnPiste: null,
  orders: PAIR,
  ...more,
});

function render(mirror = false): string {
  return renderToStaticMarkup(
    <TVScoreboard
      matchId="m1"
      apiBaseUrl="http://api.test"
      supabaseClient={{} as SupabaseClient}
      onBoutOver={() => {}}
      teamShow={TeamShowLines}
      presentation={null}
      mirror={mirror}
      t={words}
    />,
  );
}

/** The drawn elements with `testId`, in page order. */
function drawn(html: string, testId: string): Element[] {
  const host = document.createElement('div');
  host.innerHTML = html;
  return [...host.querySelectorAll(`[data-testid="${testId}"]`)];
}

const lines = (html: string) => drawn(html, 'tv-order').map((line) => line.textContent);

const smallTint = (color: 'red' | 'blue') =>
  legibleOn(sideStyle((live.match as DisplayMatch).scoringConfig, color).border, 'dark', 'small');

beforeEach(() => {
  live.match = idleBout();
  live.clock = IDLE;
});

describe('an idle team bout with a declared pair', () => {
  it("shows each team's order under the clock, red's column first, each team found by its id", () => {
    const html = render();
    expect(drawn(html, 'tv-orders-heading').map((line) => line.textContent)).toEqual(['tv.orders']);
    expect(lines(html)).toEqual([
      'Lyontv.afterSideBen · Cara · Anna',
      'Paristv.afterSideZoé · Xavier · Yann',
    ]);
    // Under the clock: the centre column draws them, before the Match history.
    expect(html.indexOf('data-testid="tv-orders-heading"')).toBeGreaterThan(
      html.indexOf('text-stage-clock'),
    );
    expect(html.indexOf('data-testid="tv-orders-heading"')).toBeLessThan(
      html.indexOf('scoring.lice.eventsHeader'),
    );
  });

  it("follows the columns on a mirrored screen: blue's order first", () => {
    expect(lines(render(true))).toEqual([
      'Paristv.afterSideZoé · Xavier · Yann',
      'Lyontv.afterSideBen · Cara · Anna',
    ]);
  });

  it("names each team in its side's small tint; each line wraps at the separators, every name whole", () => {
    const [red, blue] = drawn(render(), 'tv-order');
    const team = (line: Element) => line.children[0] as HTMLElement;
    const names = (line: Element) => [...line.querySelectorAll('[data-testid="tv-order-name"]')];
    expect(team(red!).textContent).toBe('Lyon');
    expect(team(red!).style.color).toBe(hexToRgb(smallTint('red')));
    expect(team(blue!).style.color).toBe(hexToRgb(smallTint('blue')));
    // One piece per name, the separator kept with the name before it: a break falls between.
    expect(names(red!).map((name) => name.textContent)).toEqual(['Ben ·', 'Cara ·', 'Anna']);
    for (const line of [red!, blue!]) {
      // The line wraps: it is cut nowhere, and it is no one-line row.
      expect(line.className).not.toMatch(/\b(truncate|flex|whitespace-nowrap)\b/);
      // Below 1000 px of height, four lines a team, the last cut (the 720p shots).
      expect(line.className).toMatch(
        /\bline-clamp-4\b.*\[@media\(min-height:1000px\)\]:line-clamp-none/,
      );
      expect(team(line).className).toMatch(/\binline-block\b.*\btruncate\b.*\bmax-w-\[90%\]/);
      // A name is never broken; one longer than the whole line is cut, with "…".
      for (const name of names(line)) {
        expect(name.className).toMatch(/\binline-block\b.*\btruncate\b.*\bmax-w-full\b/);
      }
    }
  });

  it('says a number with no named member, and a member who was removed, as the on-piste line does', () => {
    live.match = idleBout({
      orders: {
        ...PAIR,
        teams: [
          PAIR.teams[0]!,
          {
            teamId: 'team-2',
            places: [
              { position: 2, teamSlotId: null, name: null, removed: false },
              { position: 3, teamSlotId: 'Cara', name: null, removed: true },
              place('Anna', 1),
            ],
          },
        ],
      },
    });
    expect(lines(render())[0]).toBe(
      'Lyontv.afterSidescoring.onPiste.emptySeat(2) · scoring.onPiste.removedSeat(3) · Anna',
    );
  });
});

describe('no pair to show', () => {
  /** The idle team bout's board before slice 5: the same with no pair, whatever says so. */
  const before = () => {
    live.match = idleBout({ orders: undefined });
    return render();
  };

  it('draws nothing new without a pair, an unread pair or an API of before slice 5', () => {
    const html = before();
    expect(drawn(html, 'tv-orders-heading')).toHaveLength(0);
    for (const orders of [null, 'unknown'] as const) {
      live.match = idleBout({ orders });
      expect(render()).toBe(html);
    }
  });

  it('keeps the markup of before slice 5 under the clock', () => {
    const html = before();
    const underTheClock = html.slice(
      html.indexOf('text-stage-clock'),
      html.indexOf('scoring.lice.eventsHeader'),
    );
    expect(underTheClock).toMatchInlineSnapshot(
      `"text-stage-clock font-mono font-black tabular-nums leading-none text-gray-600">01:30:00</p><div class="mt-4 w-full min-w-0"></div><div class="mt-4 w-full min-w-0"><p class="text-stage-meta mb-2 text-center font-bold uppercase tracking-widest text-gray-500">"`,
    );
  });

  it("draws nothing when the pair does not hold a side's team (a re-fill since)", () => {
    live.match = idleBout({ blueSideId: 'team-3' });
    const withPair = render();
    expect(drawn(withPair, 'tv-order')).toHaveLength(0);
    live.match = idleBout({ blueSideId: 'team-3', orders: undefined });
    expect(withPair).toBe(render());
  });

  it('draws nothing once the bout has started: the corners\' "next" carries the order', () => {
    for (const status of ['running', 'paused', 'completed'] as const) {
      live.match = idleBout({ status });
      expect(drawn(render(), 'tv-orders-heading')).toHaveLength(0);
    }
  });

  it('draws nothing on an individual bout', () => {
    live.match = idleBout({
      redSideId: 'reg-red',
      blueSideId: 'reg-blue',
      redTeam: null,
      blueTeam: null,
      lineups: null,
      orders: null,
    });
    const html = render();
    expect(drawn(html, 'tv-orders-heading')).toHaveLength(0);
    expect(html).not.toContain('tv.orders');
  });
});

/** jsdom reads a style colour back as `rgb(r, g, b)`. */
function hexToRgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}
