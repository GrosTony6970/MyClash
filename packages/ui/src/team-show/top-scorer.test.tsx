// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BoutTeam } from '@myclash/types/lineups';
import type { BoutScorers, TeamScorers, TopScorer } from '@myclash/types/public-team';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { DisplayMatch, ExchangeRow, Penalty } from '../types/match-events';
import { legibleOn } from '../utils/side-color';
import { TeamShowLines } from './lines';

/**
 * The top scorer under the verdict (slice 4b, B6; call 15; rulings 1250, 1299, 1302). Lyon (red)
 * meets Paris (blue) on the hall TV; the board's live read is stubbed, `fetch` answers "who scored"
 * (`GET matches/:id/team-scorers`). The rule of the bout page: one read when the bout is
 * completed, one more each time a completed bout's board changes, none on a refresh that changes
 * nothing.
 */
const live = vi.hoisted(() => ({
  match: null as unknown,
  penalties: [] as unknown[],
  exchanges: [] as unknown[],
  clock: null as unknown,
}));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: live.penalties,
    corrections: [],
    protests: [],
    exchanges: live.exchanges,
    clock: live.clock,
    elapsedMs: 180_000,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join()})` : key;

const TEAM: BoutTeam = { size: 3, members: [] };

const bout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'completed',
  phaseType: 'pool',
  matchNumberLabel: '1',
  redScore: 15,
  blueScore: 12,
  redSideId: 'lyon',
  blueSideId: 'paris',
  winnerSideId: 'lyon',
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
  redTeam: TEAM,
  blueTeam: TEAM,
  lineups: [],
  ...more,
});

let n = 0;
const hit = (more: Partial<ExchangeRow> = {}): ExchangeRow => {
  n += 1;
  return {
    id: `x${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: '2026-12-04T10:00:00.000Z',
    red_score_delta: 1,
    blue_score_delta: 0,
    ...more,
  };
};

const side = (top: TopScorer | null): TeamScorers => ({
  rows: [],
  fromCards: [],
  fromCorrections: [],
  top,
});
const answer = (red: TopScorer | null, blue: TopScorer | null = null): BoutScorers => ({
  rounds: [{ round: 1, red: 15, blue: 12, zeroed: false }],
  roundsWon: { red: 0, blue: 0 },
  red: side(red),
  blue: blue === null ? null : side(blue),
  duels: null,
});
const ANNA_6: TopScorer = { scored: 6, names: ['Anna'] };

/** What the stubbed API answers next, per bout id; an Error is a failed read. */
let answers: Record<string, BoutScorers | number> = {};
const fetchStub = vi.fn(async (url: string) => {
  const id = /matches\/([^/]+)\/team-scorers$/.exec(url)?.[1] ?? '';
  const a = answers[id] ?? 500;
  return typeof a === 'number'
    ? new Response('{}', { status: a })
    : new Response(JSON.stringify(a), { status: 200 });
});
const reads = () => fetchStub.mock.calls.filter(([url]) => url.endsWith('/team-scorers')).length;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('fetch', fetchStub);
  fetchStub.mockClear();
  answers = {};
  live.exchanges = [hit(), hit()];
  live.penalties = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The board drawn on `match`, the clock `status`; the reads it starts are settled. */
async function show(match: DisplayMatch, status = 'ended') {
  live.match = match;
  live.clock = { status, activeMs: 180_000, runningFrom: null, events: [] };
  await act(async () => {
    root.render(
      <TVScoreboard
        matchId={match.id}
        apiBaseUrl="http://api.test"
        supabaseClient={{} as SupabaseClient}
        onBoutOver={() => {}}
        teamShow={TeamShowLines}
        presentation={null}
        t={words}
      />,
    );
  });
}

const lines = () =>
  Array.from(host.querySelectorAll('[data-testid="tv-top-scorer"]')).map((p) => p.textContent);

describe('the top scorer under the verdict: when it is read', () => {
  it('one read when the bout is completed; a refresh with an unchanged board reads nothing', async () => {
    answers = { m1: answer(ANNA_6) };
    await show(bout());
    expect(lines()).toEqual(['tv.topScorer(Anna,6)']);
    // The next refresh: new objects, the same board.
    live.exchanges = [...(live.exchanges as ExchangeRow[])];
    await show(bout());
    await show(bout());
    expect(reads()).toBe(1);
    expect(fetchStub).toHaveBeenCalledWith('http://api.test/api/v1/matches/m1/team-scorers', {
      cache: 'no-store',
      credentials: 'include',
    });
  });

  it('none while the bout runs, nor on its halt; one at completion', async () => {
    answers = { m1: answer(ANNA_6) };
    await show(bout({ status: 'running' }), 'running');
    await show(bout({ status: 'paused' }), 'halted');
    // The clock ended a moment before the bout's own row says completed.
    await show(bout({ status: 'paused' }), 'ended');
    expect(reads()).toBe(0);
    await show(bout());
    expect(reads()).toBe(1);
  });

  it('none on a bout of Fighters', async () => {
    await show(bout({ redTeam: null, blueTeam: null }));
    expect(reads()).toBe(0);
    expect(lines()).toEqual([]);
  });

  it('a void on the completed bout: one more read, and the line follows', async () => {
    answers = { m1: answer(ANNA_6) };
    await show(bout());
    answers = { m1: answer({ scored: 5, names: ['Ben'] }) };
    const [first, second] = live.exchanges as ExchangeRow[];
    live.exchanges = [first!, { ...second!, voided: true }];
    await show(bout({ redScore: 14 }));
    expect(reads()).toBe(2);
    expect(lines()).toEqual(['tv.topScorer(Ben,5)']);
  });

  it('a void inside a round the doubles limit wiped (0-0 stays): one more read', async () => {
    answers = { m1: answer(ANNA_6) };
    const zeroed = bout({
      redScore: 0,
      blueScore: 0,
      endReason: 'max_doubles',
      winnerSideId: null,
    });
    await show(zeroed);
    live.exchanges = [(live.exchanges as ExchangeRow[])[0]!, { ...hit(), voided: true }];
    await show(zeroed);
    expect(reads()).toBe(2);
  });

  it('an edit of a hit in an earlier closed round (the scores and live counts unchanged): one more read', async () => {
    answers = { m1: answer(ANNA_6) };
    const b = bout({ bestOf: 3, currentRound: 3, redRoundWins: 2, blueRoundWins: 1 });
    await show(b);
    const [first, second] = live.exchanges as ExchangeRow[];
    live.exchanges = [
      { ...first!, voided: true },
      second!,
      hit({ corrected_exchange_id: first!.id, round_number: 1 }),
    ];
    await show(b);
    expect(reads()).toBe(2);
  });

  it('a card voided on the completed bout: one more read', async () => {
    answers = { m1: answer(ANNA_6) };
    const card = { id: 'c1', voided: false } as Penalty;
    live.penalties = [card];
    await show(bout());
    live.penalties = [{ ...card, voided: true }];
    await show(bout());
    expect(reads()).toBe(2);
  });

  // The answer is by colour, and a level board has the same scores after the swap (ruling 1982).
  it('a colour swap of a level board: one more read, and the line follows its team', async () => {
    answers = { m1: answer(ANNA_6, { scored: 4, names: ['Xavier'] }) };
    const level = { redScore: 12, blueScore: 12, winnerSideId: null };
    await show(bout(level));
    answers = { m1: answer({ scored: 4, names: ['Xavier'] }, ANNA_6) };
    await show(bout({ ...level, redSideId: 'paris', blueSideId: 'lyon' }));
    expect(reads()).toBe(2);
    expect(lines()).toEqual(['tv.topScorer(Xavier,4)', 'tv.topScorer(Anna,6)']);
  });

  it('a bout reopened into play hides the line; completed again, it is read again', async () => {
    answers = { m1: answer(ANNA_6) };
    await show(bout());
    await show(bout({ status: 'paused' }), 'ended');
    expect(lines()).toEqual([]);
    await show(bout());
    expect(reads()).toBe(2);
    expect(lines()).toEqual(['tv.topScorer(Anna,6)']);
  });

  it('the line follows the bout when the piste TV moves on: a new id reads again', async () => {
    answers = { m1: answer(ANNA_6), m2: answer({ scored: 4, names: ['Cara'] }) };
    await show(bout());
    await show(bout({ id: 'm2' }));
    expect(reads()).toBe(2);
    expect(lines()).toEqual(['tv.topScorer(Cara,4)']);
  });

  it('a failed read draws nothing and is logged once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    answers = { m1: 500 };
    await show(bout());
    await show(bout());
    expect(lines()).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  // An API older than the route (deploy skew) answers 404: no line, a warning, as the bout page.
  it('an API without the route draws nothing and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    answers = { m1: 404 };
    await show(bout());
    await show(bout());
    expect(lines()).toEqual([]);
    expect(warn.mock.calls).toEqual([
      ['[tv] the top-scorer read failed', { matchId: 'm1', status: 404 }],
    ]);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('the top scorer under the verdict: what it says', () => {
  it('one name; two tied, both names; three or more, the count', async () => {
    answers = {
      m1: answer({ scored: 6, names: ['Anna', 'Ben'] }, { scored: 4, tied: 3 }),
    };
    await show(bout());
    expect(lines()).toEqual(['tv.topTwo(Anna,Ben,6)', 'tv.topTied(3,4)']);
  });

  it('in the columns` order on a mirrored screen', async () => {
    answers = { m1: answer(ANNA_6, { scored: 4, names: ['Xavier'] }) };
    live.match = bout();
    live.clock = { status: 'ended', activeMs: 180_000, runningFrom: null, events: [] };
    await act(async () => {
      root.render(
        <TVScoreboard
          matchId="m1"
          apiBaseUrl="http://api.test"
          supabaseClient={{} as SupabaseClient}
          onBoutOver={() => {}}
          teamShow={TeamShowLines}
          presentation={null}
          mirror
          t={words}
        />,
      );
    });
    expect(lines()).toEqual(['tv.topScorer(Xavier,4)', 'tv.topScorer(Anna,6)']);
  });

  // Bold `text-stage-club` is large text only from about 1494 px wide: the tint is the small
  // text's, 4.5:1 on the stage (closing review 4b, I1).
  it("each line in its side's small-text tint", async () => {
    answers = { m1: answer(ANNA_6, { scored: 4, names: ['Xavier'] }) };
    await show(bout());
    const drawn = Array.from(host.querySelectorAll<HTMLElement>('[data-testid="tv-top-scorer"]'));
    // The page's own spelling of a colour (jsdom writes it as rgb()).
    const asDrawn = (hex: string) =>
      Object.assign(document.createElement('p').style, { color: hex }).color;
    expect(drawn.map((p) => p.style.color)).toEqual([
      asDrawn(legibleOn('#dc2626', 'dark', 'small')),
      asDrawn(legibleOn('#2563eb', 'dark', 'small')),
    ]);
    expect(asDrawn(legibleOn('#2563eb', 'dark', 'small'))).not.toBe(asDrawn('#2563eb'));
  });

  it('a team with no table (ruling 723): no line for it', async () => {
    answers = { m1: answer(ANNA_6, null) };
    await show(bout());
    expect(lines()).toEqual(['tv.topScorer(Anna,6)']);
  });

  it('a forfeit after hits keeps its line under the forfeit`s verdict (ruling 1302)', async () => {
    answers = { m1: answer(ANNA_6) };
    await show(bout({ endReason: 'forfeit', redScore: 0, blueScore: 10, winnerSideId: 'paris' }));
    expect(lines()).toEqual(['tv.topScorer(Anna,6)']);
  });

  it('a forfeit with no hit (`top` null): no line', async () => {
    answers = { m1: { ...answer(null), blue: side(null) } };
    live.exchanges = [];
    await show(bout({ endReason: 'forfeit', redScore: 0, blueScore: 10, winnerSideId: 'paris' }));
    expect(reads()).toBe(1);
    expect(host.querySelector('[data-testid="tv-top-scorer"]')).toBeNull();
  });

  it('a black card`s verdict has it too', async () => {
    answers = { m1: answer(ANNA_6) };
    await show(bout({ endReason: 'black_card' }));
    expect(lines()).toEqual(['tv.topScorer(Anna,6)']);
  });
});
