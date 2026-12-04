// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import type { OnPisteRow } from '@myclash/types/lineups';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { DisplayMatch, ExchangeRow } from '../types/match-events';
import { TeamShowLines } from './lines';

/**
 * Ruling 1304's cut can happen (review B5, I1): a line that does not wrap is cut with "…" only when
 * every box between it and the board's grid may be narrower than the line. A flex or grid item
 * with no `min-w-0` takes its content's width as its minimum, so the column widens and the "…"
 * never shows. jsdom lays nothing out: the test reads the class chain, from each cut line up to
 * the grid's item.
 */
const live = vi.hoisted(() => ({ match: null as unknown, exchanges: [] as unknown[] }));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: [],
    protests: [],
    exchanges: live.exchanges,
    clock: { status: 'halted', activeMs: 10_000, runningFrom: null, events: [] },
    elapsedMs: 10_000,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

const LONG = 'Marie-Charlotte de Montmorency-Laval';
const member = (name: string, position: number) => ({ teamSlotId: name, position, name });
const on = (teamId: string, who: string): OnPisteRow => ({
  teamId,
  turn: teamId === 'lyon' ? 1 : 2,
  position: 1,
  teamSlotId: who,
  name: who,
  removed: false,
  occurredAt: '2026-12-04T10:00:00.000Z',
  voided: false,
});

const teamBout = (): DisplayMatch => ({
  id: 'm1',
  status: 'paused',
  phaseType: 'pool',
  matchNumberLabel: '1',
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
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  redTeam: { size: 2, members: [member(LONG, 1), member('Bartholomew Fitzgerald', 2)] },
  blueTeam: { size: 2, members: [member('Xavier', 1), member('Yann', 2)] },
  lineups: [on('lyon', LONG), on('paris', 'Xavier')],
  redOnPiste: { position: 1, teamSlotId: LONG, name: LONG, removed: false },
  blueOnPiste: { position: 1, teamSlotId: 'Xavier', name: 'Xavier', removed: false },
});

const hit: ExchangeRow = {
  id: 'x1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-04T10:00:05.000Z',
  clockTimeMs: 5000,
  recorded_at: '2026-12-04T10:00:05.000Z',
  round_number: 1,
  red_score_delta: 1,
  blue_score_delta: 0,
  red_team_slot_id: LONG,
  red_position: 1,
  blue_team_slot_id: 'Xavier',
  blue_position: 1,
};

beforeEach(() => {
  live.match = teamBout();
  live.exchanges = [hit];
  document.body.innerHTML = renderToStaticMarkup(
    <TVScoreboard
      matchId="m1"
      apiBaseUrl="http://api.test"
      supabaseClient={{} as SupabaseClient}
      onBoutOver={() => {}}
      teamShow={TeamShowLines}
      t={(key) => key}
    />,
  );
});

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

describe('ruling 1304: each one-line name can be cut', () => {
  it.each(['tv-on-piste', 'tv-next'])('%s, in both corners', (testId) => {
    const lines = document.querySelectorAll(`[data-testid="${testId}"]`);
    expect(lines).toHaveLength(2);
    for (const el of lines) expect(cut(el)).toEqual({ truncate: true, boxesWithoutMinW0: [] });
  });

  it("the leg's two names", () => {
    const names = document.querySelectorAll('[data-testid="tv-leg"] > .truncate');
    expect(Array.from(names, (el) => el.textContent)).toEqual([LONG, 'Xavier']);
    for (const el of names) expect(cut(el).boxesWithoutMinW0).toEqual([]);
  });
});
