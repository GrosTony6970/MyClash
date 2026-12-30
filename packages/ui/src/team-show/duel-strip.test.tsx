// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, OnPisteRow } from '@myclash/types/lineups';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { DisplayMatch } from '../types/match-events';
import { TeamShowLines } from './lines';

/**
 * The duel strip under the clock (slice 6 plan, calls 23 and 33; ruling 1304). Lyon (red: Anna 1,
 * Ben 2, Chloé 3, Dan 4) meets Paris (blue: Xavier 1, Yann 2, Zoé 3, Will 4) in a Pool of 4 duels;
 * Lille has 4 seats and no names. The live read is stubbed, so a static render draws the board.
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

const team = (...names: string[]): BoutTeam => ({
  size: 4,
  members: names.map((name, at) => ({ teamSlotId: name, position: at + 1, name })),
});
const LYON = team('Anna', 'Ben', 'Chloé', 'Dan');
const PARIS = team('Xavier', 'Yann', 'Zoé', 'Will');
const LILLE: BoutTeam = { size: 4, members: [] };

const duels = (pool: number, bracket = pool): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: pool, fightAll: true },
    bracket: { count: bracket, fightAll: false },
    finals: { count: bracket, fightAll: false },
  },
});

let turn = 0;
/** `who` (number `position`) fights duel `duel` for `teamId`. */
const pick = (teamId: string, duel: number, position: number, who: string): OnPisteRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: who,
  name: who,
  removed: false,
  occurredAt: `2026-12-08T10:00:${String(turn).padStart(2, '0')}.000Z`,
  voided: false,
  duel,
});

/** A closed duel, as `rounds_json` holds it. */
const closed = (round: number, redScore: number, blueScore: number, endReason = 'time_limit') => ({
  round,
  redScore,
  blueScore,
  winnerColor: redScore > blueScore ? 'red' : blueScore > redScore ? 'blue' : null,
  endReason,
});

/** The story: Anna 5–2 Xavier, Ben 3–5 Yann, Chloé 5–4 Zoé; duel 4 (Dan–Will) runs. */
const STORY_ROWS = [
  pick('lyon', 1, 1, 'Anna'),
  pick('paris', 1, 1, 'Xavier'),
  pick('lyon', 2, 2, 'Ben'),
  pick('paris', 2, 2, 'Yann'),
  pick('lyon', 3, 3, 'Chloé'),
  pick('paris', 3, 3, 'Zoé'),
  pick('lyon', 4, 4, 'Dan'),
  pick('paris', 4, 4, 'Will'),
];
const STORY_DUELS = [closed(1, 5, 2), closed(2, 3, 5), closed(3, 5, 4)];

const bout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'paused',
  phaseType: 'pool',
  matchNumberLabel: 'L1-P1-M02',
  redScore: 1,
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
  matchFormat: duels(4),
  bestOf: 4,
  currentRound: 4,
  redRoundWins: 2,
  blueRoundWins: 1,
  redTeam: LYON,
  blueTeam: PARIS,
  lineups: STORY_ROWS,
  roundsJson: STORY_DUELS,
  redOnPiste: { position: 4, teamSlotId: 'Dan', name: 'Dan', removed: false },
  blueOnPiste: { position: 4, teamSlotId: 'Will', name: 'Will', removed: false },
  ...more,
});

function render(mirror = false): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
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
  return host;
}

/** Each drawn duel line, its parts in page order. */
const strip = (host: HTMLElement) =>
  [...host.querySelectorAll('[data-testid="tv-duel"]')].map((line) =>
    [...line.children].map((part) => part.textContent).join(' '),
  );
const leg = (host: HTMLElement) => host.querySelector('[data-testid="tv-leg"]');

beforeEach(() => {
  live.match = bout();
});

describe('the duel strip', () => {
  it('the story’s three duels, in order, in the leg’s place', () => {
    const host = render();
    expect(strip(host)).toEqual(['1 Anna 5–2 Xavier', '2 Ben 3–5 Yann', '3 Chloé 5–4 Zoé']);
    expect(leg(host)).toBeNull();
  });

  it('follows the mirror: Paris’s column on the left', () => {
    expect(strip(render(true))[0]).toBe('1 Xavier 2–5 Anna');
  });

  it('ten duels: the last three only (ruling 1304)', () => {
    const ten = Array.from({ length: 9 }, (_, at) => closed(at + 1, 5, at % 5));
    live.match = bout({
      matchFormat: duels(10),
      bestOf: 10,
      currentRound: 10,
      redTeam: { size: 10, members: [] },
      blueTeam: { size: 10, members: [] },
      lineups: [],
      roundsJson: ten,
      redOnPiste: { position: 10, teamSlotId: null, name: null, removed: false },
    });
    expect(strip(render())).toEqual([
      '7 scoring.onPiste.emptySeat(7) 5–1 scoring.onPiste.emptySeat(7)',
      '8 scoring.onPiste.emptySeat(8) 5–2 scoring.onPiste.emptySeat(8)',
      '9 scoring.onPiste.emptySeat(9) 5–3 scoring.onPiste.emptySeat(9)',
    ]);
  });

  it('a duel lost by "Duel lost" says so beside the team that lost it', () => {
    live.match = bout({
      roundsJson: [closed(1, 5, 2), closed(2, 0, 0, 'duel_lost'), closed(3, 5, 4)].map((one) =>
        one.round === 2 ? { ...one, winnerColor: 'red' } : one,
      ),
    });
    expect(strip(render())[1]).toBe('2 Ben 0–0 tv.duelLost Yann');
  });

  it('the extra duel is worded, not numbered; a side with no pair and no number is "—"', () => {
    live.match = bout({
      phaseType: 'single_elim',
      matchNumberLabel: 'SF1',
      matchFormat: duels(4, 2),
      bestOf: 2,
      currentRound: 3,
      blueTeam: LILLE,
      lineups: STORY_ROWS.filter((row) => row.teamId === 'lyon' && (row.duel ?? 0) <= 3),
      roundsJson: [closed(1, 5, 2), closed(2, 3, 5), closed(3, 5, 4)],
      blueOnPiste: null,
    });
    expect(strip(render())).toEqual([
      '1 Anna 5–2 scoring.onPiste.emptySeat(1)',
      '2 Ben 3–5 scoring.onPiste.emptySeat(2)',
      'scoring.rounds.extraDuel Chloé 5–4 —',
    ]);
  });

  it('a team with no names (Lille): its Fighter by number, "Fighter 2"', () => {
    live.match = bout({
      blueTeam: LILLE,
      lineups: STORY_ROWS.filter((row) => row.teamId === 'lyon'),
    });
    expect(strip(render())[1]).toBe('2 Ben 3–5 scoring.onPiste.emptySeat(2)');
  });

  it('an API that sends no closed rounds: no strip, and no leg', () => {
    live.match = bout({ roundsJson: undefined });
    const host = render();
    expect(strip(host)).toEqual([]);
    expect(leg(host)).toBeNull();
  });

  it('a relay bout: no strip, its leg as before', () => {
    live.match = bout({
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      bestOf: 1,
      currentRound: 1,
      lineups: [pick('lyon', 1, 1, 'Anna'), pick('paris', 1, 1, 'Xavier')].map((row) => ({
        ...row,
        duel: null,
      })),
      redOnPiste: { position: 1, teamSlotId: 'Anna', name: 'Anna', removed: false },
      blueOnPiste: { position: 1, teamSlotId: 'Xavier', name: 'Xavier', removed: false },
    });
    const host = render();
    expect(strip(host)).toEqual([]);
    expect(leg(host)?.textContent).toContain('Anna');
  });
});
