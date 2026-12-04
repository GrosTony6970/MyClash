import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import type { BoutTeam, OnPisteRow } from '@myclash/types/lineups';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import { describe, expect, it } from 'vitest';

import type { ClockEvent, DisplayMatch, ExchangeRow } from '../types/match-events';
import type { TeamShowBoard } from '../types/team-show-slot';
import { legibleOn } from '../utils/side-color';
import { TeamShowLines } from './lines';

/**
 * The countdown's sides under the clock (closing review 4b: I1, I2, M1). Lyon (red: Anna 1, Ben 2,
 * Cara 3) meets Paris (blue: Xavier 1, Yann 2, Zoé 3), bouts of 3:00, the default corners. The
 * centre's lines are drawn alone, on a board as `TVScoreboard` hands it.
 */
const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join()})` : key;

const T0 = Date.parse('2026-12-04T10:00:00.000Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const ev = (type: string, s: number): ClockEvent => ({ type, occurredAt: iso(s) });

const member = (name: string, position: number) => ({ teamSlotId: name, position, name });
const LYON: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Cara', 3)],
};
const PARIS: BoutTeam = {
  size: 3,
  members: [member('Xavier', 1), member('Yann', 2), member('Zoé', 3)],
};

/** `who` put on for `teamId` at server second `s`. */
const on = (teamId: string, who: string, position: number, turn: number, s = 1): OnPisteRow => ({
  teamId,
  turn,
  position,
  teamSlotId: who,
  name: who,
  removed: false,
  occurredAt: iso(s),
  voided: false,
});
const ANNA = on('lyon', 'Anna', 1, 1);
const XAVIER = on('paris', 'Xavier', 1, 1);

const format = (teamSwap: TeamSwapRule) => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap,
});
const SURVIVOR = format({ who: 'own', count: 'points', every: 5 });

const bout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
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
  matchFormat: SURVIVOR,
  redTeam: LYON,
  blueTeam: PARIS,
  lineups: [ANNA, XAVIER],
  ...more,
});

let n = 0;
/** A stored hit at clock second `at`: what each side gained, and the numbers on. */
function hit(red: number, blue: number, at: number, positions = { red: 1, blue: 1 }): ExchangeRow {
  n += 1;
  return {
    id: `x${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: iso(at),
    clockTimeMs: at * 1000,
    recorded_at: iso(at),
    round_number: 1,
    scoringSide: red > 0 ? 'red' : 'blue',
    scoreDelta: Math.max(red, blue),
    first_striker_color: red > 0 ? 'red' : 'blue',
    red_score_delta: red,
    blue_score_delta: blue,
    red_position: positions.red,
    blue_position: positions.blue,
  };
}

interface Centre {
  exchanges?: ExchangeRow[];
  status?: TeamShowBoard['clockStatus'];
  elapsed?: number;
  events?: ClockEvent[];
  mirror?: boolean;
}

/** The centre's markup on `match`: halted at 0:10 unless told otherwise. */
function centre(match: DisplayMatch, more: Centre = {}): string {
  const board: TeamShowBoard = {
    match,
    exchanges: more.exchanges ?? [],
    penalties: [],
    clockEvents: more.events ?? [ev('start', 0), ev('halt', 10)],
    clockStatus: more.status ?? 'halted',
    elapsedMs: (more.elapsed ?? 10) * 1000,
    mirror: more.mirror ?? false,
    names: { red: 'Lyon', blue: 'Paris' },
    apiBaseUrl: 'http://api.test',
    t: words,
  };
  return renderToStaticMarkup(<TeamShowLines slot="centre" board={board} />);
}

/** The countdown's text, its tags dropped; undefined when it is not drawn. */
function swapLine(html: string): string | undefined {
  const start = html.indexOf('data-testid="tv-swap"');
  if (start === -1) return undefined;
  const end = html.indexOf('</p>', start);
  return html.slice(html.indexOf('>', start) + 1, end).replace(/<[^>]+>/g, '');
}

describe('the small lines read at 4.5:1 in the side tint (I1)', () => {
  const RED = legibleOn('#dc2626', 'dark', 'small');
  const BLUE = legibleOn('#2563eb', 'dark', 'small');

  it("survivor: each side's count in its small-text tint, blue's too", () => {
    const html = centre(bout(), { exchanges: [hit(2, 0, 3)] });
    expect(swapLine(html)).toBe('Anna0/5Xavier2/5');
    expect(RED).not.toBe('#dc2626');
    expect(BLUE).not.toBe('#2563eb');
    expect(html).toContain(`style="color:${RED}"><span class="min-w-0 truncate">Anna`);
    expect(html).toContain(`style="color:${BLUE}"><span class="min-w-0 truncate">Xavier`);
  });

  it("one team at a time: the team's name in its small-text tint", () => {
    const html = centre(
      bout({ matchFormat: format({ who: 'alternating', count: 'seconds', every: 30 }) }),
      {
        elapsed: 18,
        events: [ev('start', 0), ev('halt', 18)],
      },
    );
    expect(swapLine(html)).toBe('Lyontv.afterSidetv.swapIn(0:12)');
    expect(html).toContain(`<span class="min-w-0 truncate" style="color:${RED}">Lyon</span>`);
  });
});

// The rule is "one team at a time, every 30 s"; nobody halts at 0:30 nor at 1:00. At 1:05 red owes
// swap 1 and blue swap 2, neither answered: both are due, and the hall is told both.
describe('one team at a time, both swaps due (I2)', () => {
  const ALTERNATING = bout({
    status: 'running',
    matchFormat: format({ who: 'alternating', count: 'seconds', every: 30 }),
  });
  const RUNNING_AT_65: Centre = { status: 'running', elapsed: 65, events: [ev('start', 0)] };

  it('names both teams, "Swap now" each, in the columns order', () => {
    expect(swapLine(centre(ALTERNATING, RUNNING_AT_65))).toBe(
      'Lyontv.afterSidetv.swapNowParistv.afterSidetv.swapNow',
    );
    expect(swapLine(centre(ALTERNATING, { ...RUNNING_AT_65, mirror: true }))).toBe(
      'Paristv.afterSidetv.swapNowLyontv.afterSidetv.swapNow',
    );
  });

  it('still shows one "Swap now" when both teams swap together', () => {
    const together = bout({
      status: 'running',
      matchFormat: format({ who: 'together', count: 'seconds', every: 30 }),
    });
    expect(swapLine(centre(together, RUNNING_AT_65))).toBe('tv.swapNow');
  });
});

// The 2b rule: a lost read is never "no names" or "nobody on". Survivor, every 5: Anna took 3,
// then Ben came on and took 2. No number has taken 5; Lyon's total has.
describe('survivor on a read the server lost (M1)', () => {
  const BEN = on('lyon', 'Ben', 2, 2, 6);
  const rows = [hit(0, 3, 3), hit(0, 2, 8, { red: 2, blue: 1 })];

  it('reads "Ben 2/5" while every read answers', () => {
    expect(swapLine(centre(bout({ lineups: [ANNA, XAVIER, BEN] }), { exchanges: rows }))).toBe(
      'Ben2/5Xavier0/5',
    );
  });

  it('no count for a side whose roster was not read, never its total\'s "Swap now"', () => {
    const html = centre(bout({ redTeam: 'unknown', lineups: [ANNA, XAVIER, BEN] }), {
      exchanges: rows,
    });
    expect(swapLine(html)).toBe('Xavier0/5');
  });

  it('no count on either side when the line-ups were not read', () => {
    expect(centre(bout({ lineups: 'unknown' }), { exchanges: rows })).not.toContain('tv-swap');
  });
});
