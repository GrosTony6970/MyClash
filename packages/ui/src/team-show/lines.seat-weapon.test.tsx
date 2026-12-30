// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, DeclaredOrders, OnPisteRow } from '@myclash/types/lineups';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { DisplayMatch } from '../types/match-events';
import { TeamShowLines } from './lines';

/**
 * The weapon per number in the TV's corner (slice 7c; rulings 1282, 1334; Calls 64, 68): one quiet
 * line under the on-piste line, the label of the number the person ON the piste fights as, read
 * from the on-piste row. Lyon (red: Anna 1, Ben 2, Chloé 3, Dan a Reserve) meets Paris (blue:
 * Xavier 1, Yann 2, Zoé 3). Team Mixed names 1 Longsword, 2 Rapier, 3 Sabre. The live read is
 * stubbed, so a static render draws the board.
 */
const live = vi.hoisted(() => ({ match: null as unknown }));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: [],
    corrections: [],
    protests: [],
    exchanges: [],
    clock: { status: 'halted', activeMs: 10_000, runningFrom: null, events: [] },
    elapsedMs: 10_000,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

/** Words as their key and values, so a line reads as what it asks for. */
const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join()})` : key;

const LABELS = ['Longsword', 'Rapier', 'Sabre'];
/** Slot holders by number, then a Reserve (no number) when `reserve` names one. */
const team = (names: string[], reserve?: string): BoutTeam => ({
  size: 3,
  members: [
    ...names.map((name, at) => ({ teamSlotId: name, position: at + 1, name })),
    ...(reserve ? [{ teamSlotId: reserve, position: null, name: reserve }] : []),
  ],
});
const LYON = team(['Anna', 'Ben', 'Chloé'], 'Dan');
const PARIS = team(['Xavier', 'Yann', 'Zoé']);

/** Who is on as number `position`, as the payload says it. */
const onPiste = (who: string, position: number) => ({
  position,
  teamSlotId: who,
  name: who,
  removed: false,
});
let turn = 0;
/** `who` put on for `teamId` as number `position` (in duel `duel` of a series). */
const on = (teamId: string, who: string, position: number, duel?: number): OnPisteRow => ({
  ...onPiste(who, position),
  teamId,
  turn: ++turn,
  occurredAt: `2026-12-10T10:00:${String(turn).padStart(2, '0')}.000Z`,
  voided: false,
  ...(duel === undefined ? {} : { duel }),
});

const format = (teamSwap: TeamSwapRule): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap,
});

const relay = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'paused',
  phaseType: 'pool',
  matchNumberLabel: '1',
  redScore: 0,
  blueScore: 0,
  redSideId: 'lyon',
  blueSideId: 'paris',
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
  matchFormat: format({ who: 'together', count: 'seconds', every: 30 }),
  redTeam: LYON,
  blueTeam: PARIS,
  lineups: [on('lyon', 'Anna', 1), on('paris', 'Xavier', 1)],
  redOnPiste: onPiste('Anna', 1),
  blueOnPiste: onPiste('Xavier', 1),
  seatWeapons: LABELS,
  ...more,
});

function render(): string {
  return renderToStaticMarkup(
    <TVScoreboard
      matchId="m1"
      apiBaseUrl="http://api.test"
      supabaseClient={{} as SupabaseClient}
      onBoutOver={() => {}}
      teamShow={TeamShowLines}
      presentation={null}
      t={words}
    />,
  );
}

/** The board split at the centre column: the left (red) column before it, the right one after. */
function columns(html: string): { left: string; right: string } {
  const centre = html.indexOf('scoring.lice.eventsHeader');
  const header = html.indexOf('</header>');
  return { left: html.slice(header, centre), right: html.slice(centre) };
}

/** The text of the first element with `testId`; undefined when it is not drawn. */
function line(html: string, testId: string): string | undefined {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.querySelector(`[data-testid="${testId}"]`)?.textContent ?? undefined;
}
const label = (html: string) => line(html, 'tv-seat-weapon');

beforeEach(() => {
  live.match = relay();
});

describe('the label of the number on the piste', () => {
  it('Ben on as 2, "next" Chloé (3): "Rapier", never "Sabre"; one quiet line, cut with "…"', () => {
    live.match = relay({
      lineups: [on('lyon', 'Anna', 1), on('paris', 'Xavier', 1), on('lyon', 'Ben', 2)],
      redOnPiste: onPiste('Ben', 2),
    });
    const { left, right } = columns(render());
    // The change rule proposes the number after Ben's.
    expect(line(left, 'tv-next')).toBe('tv.next(Chloé)');
    expect(label(left)).toBe('Rapier');
    expect(label(right)).toBe('Longsword');
    expect(left).toMatch(
      /tv-on-piste"[^>]*>[^<]*<\/p><p data-testid="tv-seat-weapon" class="text-stage-club max-w-full truncate [^"]+">Rapier<\/p>/,
    );
  });

  it('Dan, a Reserve, on as 1: the row’s number, "Longsword"', () => {
    live.match = relay({
      lineups: [on('lyon', 'Dan', 1), on('paris', 'Xavier', 1)],
      redOnPiste: onPiste('Dan', 1),
    });
    expect(label(columns(render()).left)).toBe('Longsword');
  });

  it('a number past the list: no line (number 4 of a list of 3)', () => {
    live.match = relay({
      redTeam: { ...LYON, size: 4 },
      lineups: [on('lyon', 'Dan', 4), on('paris', 'Xavier', 1)],
      redOnPiste: onPiste('Dan', 4),
    });
    const html = render();
    expect(label(columns(html).left)).toBeUndefined();
    expect(label(columns(html).right)).toBe('Longsword');
  });
});

describe('no line', () => {
  it.each([
    ['no list (an API of before 7c)', undefined],
    ['an empty list', []],
  ])('%s: no line on either side', (_, none) => {
    live.match = relay({ seatWeapons: none });
    expect(render()).not.toContain('tv-seat-weapon');
  });

  it("the line-ups could not be read ('unknown'): no line on that side", () => {
    live.match = relay({ redOnPiste: 'unknown' });
    const html = render();
    expect(label(columns(html).right)).toBe('Longsword');
    expect(html.split('data-testid="tv-seat-weapon"')).toHaveLength(2);
  });

  it('a completed bout: no one on, no line', () => {
    live.match = relay({ status: 'completed', winnerSideId: 'lyon' });
    expect(render()).not.toContain('tv-seat-weapon');
  });

  // The payload is read through the one reader, never with an array method on the raw value.
  it.each([
    ['a string', 'Rapier'],
    ['an object', { 0: 'Rapier' }],
    ['a list of objects', [{}, {}]],
    ['a list of numbers', [1, 2]],
    ['a number', 7],
  ])('a damaged list (%s): no label, no throw', (_, damaged) => {
    live.match = relay({ seatWeapons: damaged as never });
    expect(render()).not.toContain('tv-seat-weapon');
  });
});

// The Armoury (rulings 1405, 1418): the bout's own weapons take the place of the seat list.
describe('the bout’s own weapon (Match weapons)', () => {
  it('Ben on as 2, red holds [null, "Rapier"], the seats say Sabre: "Rapier"', () => {
    live.match = relay({
      lineups: [on('lyon', 'Anna', 1), on('paris', 'Xavier', 1), on('lyon', 'Ben', 2)],
      redOnPiste: onPiste('Ben', 2),
      seatWeapons: ['Sabre', 'Sabre'],
      matchWeapons: { red: [null, 'Rapier'], blue: [] },
    });
    const { left, right } = columns(render());
    expect(label(left)).toBe('Rapier');
    // A bout with Match weapons never falls back to the seat list, on either side.
    expect(label(right)).toBeUndefined();
  });

  it('no Match weapons: the seat label, "Sabre"', () => {
    live.match = relay({
      lineups: [on('lyon', 'Anna', 1), on('paris', 'Xavier', 1), on('lyon', 'Ben', 2)],
      redOnPiste: onPiste('Ben', 2),
      seatWeapons: ['Sabre', 'Sabre'],
    });
    expect(label(columns(render()).left)).toBe('Sabre');
  });

  it("Match weapons not read ('unknown'): the seat label", () => {
    live.match = relay({ matchWeapons: 'unknown' });
    expect(label(columns(render()).left)).toBe('Longsword');
  });

  it("who is on is not known ('unknown'): no line on that side", () => {
    live.match = relay({ redOnPiste: 'unknown', matchWeapons: { red: ['Rapier'], blue: [] } });
    expect(render()).not.toContain('tv-seat-weapon');
  });
});

// Ruling 1334: each Fighter shows the label of the number she fights as, so one duel may show two.
describe('the number is not the duel’s', () => {
  it('Lyon’s Order 3, 1, 2, duel 1: Chloé on as 3 "Sabre", Xavier on as 1 "Longsword"', () => {
    const places = [onPiste('Chloé', 3), onPiste('Anna', 1), onPiste('Ben', 2)];
    const orders: DeclaredOrders = {
      clientUuid: 'pair-1',
      recordedAt: '2026-12-10T09:58:00.000Z',
      teams: [{ teamId: 'lyon', places }],
    };
    const series = { count: 3, fightAll: true };
    live.match = relay({
      matchFormat: {
        ...DEFAULT_MATCH_FORMAT_CONFIG,
        teamDuels: { pool: series, bracket: series, finals: series },
      },
      bestOf: 3,
      currentRound: 1,
      orders,
      lineups: [on('lyon', 'Chloé', 3, 1), on('paris', 'Xavier', 1, 1)],
      redOnPiste: onPiste('Chloé', 3),
      blueOnPiste: onPiste('Xavier', 1),
    });
    const { left, right } = columns(render());
    expect(label(left)).toBe('Sabre');
    expect(label(right)).toBe('Longsword');
  });
});
