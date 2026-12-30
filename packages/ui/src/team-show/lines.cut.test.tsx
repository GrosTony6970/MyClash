// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import type { OnPisteRow } from '@myclash/types/lineups';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import { describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { DisplayMatch, ExchangeRow } from '../types/match-events';
import { TeamShowLines } from './lines';

/**
 * Ruling 1304's cut can happen (review B5, I1): a line that does not wrap is cut with "…" only when
 * every box between it and the board's grid may be narrower than the line. A flex or grid item
 * with no `min-w-0` takes its content's width as its minimum, so the column widens and the "…"
 * never shows. jsdom lays nothing out: the test reads the class chain, from each of the six cut
 * lines up to the grid's item.
 */
const live = vi.hoisted(() => ({ match: null as unknown, exchanges: [] as unknown[] }));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: [],
    corrections: [],
    protests: [],
    exchanges: live.exchanges,
    clock: {
      status: 'halted',
      activeMs: 10_000,
      runningFrom: null,
      events: [
        { type: 'start', occurredAt: '2026-12-04T10:00:00.000Z' },
        { type: 'halt', occurredAt: '2026-12-04T10:00:10.000Z' },
      ],
    },
    elapsedMs: 10_000,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

const LONG = 'Marie-Charlotte de Montmorency-Laval';
const SECOND = 'Bartholomew Fitzgerald';
const member = (name: string, position: number) => ({ teamSlotId: name, position, name });
const on = (teamId: string, who: string, position = 1, turn = teamId === 'lyon' ? 1 : 2) =>
  ({
    teamId,
    turn,
    position,
    teamSlotId: who,
    name: who,
    removed: false,
    occurredAt: '2026-12-04T10:00:00.000Z',
    voided: false,
  }) satisfies OnPisteRow;

const format = (teamSwap: TeamSwapRule) => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap,
});

const teamBout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'paused',
  phaseType: 'pool',
  matchNumberLabel: '1',
  redScore: 1,
  blueScore: 0,
  redSideId: 'lyon',
  blueSideId: 'paris',
  winnerSideId: null,
  redFighterName: LONG,
  blueFighterName: 'Paris',
  redColour: 'green',
  blueColour: 'violet',
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  redTeam: { size: 2, members: [member(LONG, 1), member(SECOND, 2)] },
  blueTeam: { size: 2, members: [member('Xavier', 1), member('Yann', 2)] },
  lineups: [on('lyon', LONG), on('paris', 'Xavier')],
  redOnPiste: { position: 1, teamSlotId: LONG, name: LONG, removed: false },
  blueOnPiste: { position: 1, teamSlotId: 'Xavier', name: 'Xavier', removed: false },
  ...more,
});

const hit = (red: number, blue: number): ExchangeRow => ({
  id: 'x1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-04T10:00:05.000Z',
  clockTimeMs: 5000,
  recorded_at: '2026-12-04T10:00:05.000Z',
  round_number: 1,
  scoringSide: red > 0 ? 'red' : 'blue',
  scoreDelta: Math.max(red, blue),
  first_striker_color: red > 0 ? 'red' : 'blue',
  red_score_delta: red,
  blue_score_delta: blue,
  red_team_slot_id: LONG,
  red_position: 1,
  blue_team_slot_id: 'Xavier',
  blue_position: 1,
});

/** Draws the board of `match` with these hits into the page. */
function mount(match: DisplayMatch, exchanges: ExchangeRow[]) {
  live.match = match;
  live.exchanges = exchanges;
  document.body.innerHTML = renderToStaticMarkup(
    <TVScoreboard
      matchId="m1"
      apiBaseUrl="http://api.test"
      supabaseClient={{} as SupabaseClient}
      onBoutOver={() => {}}
      teamShow={TeamShowLines}
      presentation={null}
      t={(key) => key}
    />,
  );
}

/** The boxes from `el`'s parent up to the board grid's item: each must allow a narrower width. */
function chainToGrid(el: Element): Element[] {
  const chain: Element[] = [];
  for (let box = el.parentElement; box; box = box.parentElement) {
    chain.push(box);
    if (box.parentElement?.classList.contains('grid')) return chain;
  }
  throw new Error('not inside the board grid');
}

const cut = (el: Element) => ({
  truncate: el.classList.contains('truncate'),
  boxesWithoutMinW0: chainToGrid(el)
    .filter((box) => !box.classList.contains('min-w-0'))
    .map((box) => box.className),
});

const CUT = { truncate: true, boxesWithoutMinW0: [] };

describe('ruling 1304: each one-line name can be cut', () => {
  it.each(['tv-on-piste', 'tv-next'])('%s, in both corners', (testId) => {
    mount(teamBout(), [hit(1, 0)]);
    const lines = document.querySelectorAll(`[data-testid="${testId}"]`);
    expect(lines).toHaveLength(2);
    for (const el of lines) expect(cut(el)).toEqual(CUT);
  });

  it("the leg's two names", () => {
    mount(teamBout(), [hit(1, 0)]);
    const names = document.querySelectorAll('[data-testid="tv-leg"] > .truncate');
    expect(Array.from(names, (el) => el.textContent)).toEqual([LONG, 'Xavier']);
    for (const el of names) expect(cut(el)).toEqual(CUT);
  });

  it("the countdown's team name, one team at a time", () => {
    mount(teamBout({ matchFormat: format({ who: 'alternating', count: 'seconds', every: 30 }) }), [
      hit(1, 0),
    ]);
    const name = document.querySelector('[data-testid="tv-swap"] .truncate')!;
    expect(name.textContent).toBe(LONG);
    expect(cut(name)).toEqual(CUT);
  });

  // Survivor: the long name's number is used up (5 taken), the second member is on.
  it("survivor's name on the piste, and the corner's numbers out", () => {
    mount(
      teamBout({
        matchFormat: format({ who: 'own', count: 'points', every: 5 }),
        lineups: [on('lyon', LONG), on('paris', 'Xavier'), on('lyon', SECOND, 2, 3)],
        redOnPiste: { position: 2, teamSlotId: SECOND, name: SECOND, removed: false },
      }),
      [hit(0, 5)],
    );
    const name = document.querySelector('[data-testid="tv-swap"] .truncate')!;
    expect(name.textContent).toBe(SECOND);
    expect(cut(name)).toEqual(CUT);
    const out = document.querySelectorAll('[data-testid="tv-out"]');
    expect(Array.from(out, (el) => el.textContent)).toEqual(['tv.out']);
    expect(cut(out[0]!)).toEqual(CUT);
  });
});
