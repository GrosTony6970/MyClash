import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, OnPisteRow } from '@myclash/types/lineups';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TVScoreboard } from '../components/TVScoreboard';
import type { ClockEvent, DisplayMatch, ExchangeRow } from '../types/match-events';
import type { TeamShow } from '../types/team-show-slot';
import { TeamShowLines } from './lines';

/**
 * The TV's team lines on the board (slice 4b; calls 10, 11, 24, 25; rulings 1251, 1304). Lyon
 * (red: Anna 1, Ben 2, Cara 3) meets Paris (blue: Xavier 1, Yann 2, Zoé 3), bouts of 3:00. The
 * live read is stubbed, so a static render draws the whole board. A clock row and a hit's
 * `recorded_at` are on the server's clock, in seconds from the bout's start; a hit's clock
 * position is in seconds of the bout clock.
 */
const live = vi.hoisted(() => ({
  match: null as unknown,
  penalties: [] as unknown[],
  exchanges: [] as unknown[],
  clock: null as unknown,
  elapsedMs: 0,
}));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: live.penalties,
    protests: [],
    exchanges: live.exchanges,
    clock: live.clock,
    elapsedMs: live.elapsedMs,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

/** Words as their key and values, so a line reads as what it asks for. */
const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join()})` : key;

const T0 = Date.parse('2026-12-04T10:00:00.000Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const ev = (type: string, s: number): ClockEvent => ({ type, occurredAt: iso(s) });

const member = (teamSlotId: string, position: number) => ({
  teamSlotId,
  position,
  name: teamSlotId,
});
const LYON: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Cara', 3)],
};
const PARIS: BoutTeam = {
  size: 3,
  members: [member('Xavier', 1), member('Yann', 2), member('Zoé', 3)],
};
const NO_NAMES: BoutTeam = { size: 3, members: [] };

let turn = 0;
/** `who` put on for `teamId` at server second 1. */
const on = (teamId: string, who: string, position: number): OnPisteRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: who,
  name: who,
  removed: false,
  occurredAt: iso(1),
  voided: false,
});
const ANNA = on('lyon', 'Anna', 1);
const XAVIER = on('paris', 'Xavier', 1);

const format = (teamSwap: TeamSwapRule, more: Partial<MatchFormatConfig> = {}) => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap,
  ...more,
});
const TOGETHER_30S: TeamSwapRule = { who: 'together', count: 'seconds', every: 30 };

const teamBout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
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
  matchFormat: format(TOGETHER_30S),
  redTeam: LYON,
  blueTeam: PARIS,
  lineups: [ANNA, XAVIER],
  redOnPiste: { position: 1, teamSlotId: 'Anna', name: 'Anna', removed: false },
  blueOnPiste: { position: 1, teamSlotId: 'Xavier', name: 'Xavier', removed: false },
  ...more,
});

let n = 0;
/** A stored hit: what each side gained, at clock second `at`, stamped with who was on. */
function hit(red: number, blue: number, at: number, more: Partial<ExchangeRow> = {}): ExchangeRow {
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
    red_team_slot_id: 'Anna',
    red_position: 1,
    blue_team_slot_id: 'Xavier',
    blue_position: 1,
    ...more,
  };
}

/** The clock as the TV reads it: `status`, at `elapsed` seconds, these rows. */
function clockAt(status: string, elapsed: number, events: ClockEvent[]) {
  live.clock = { status, activeMs: elapsed * 1000, runningFrom: null, events };
  live.elapsedMs = elapsed * 1000;
}

function render(teamShow: TeamShow | null = TeamShowLines, mirror = false): string {
  return renderToStaticMarkup(
    <TVScoreboard
      matchId="m1"
      apiBaseUrl="http://api.test"
      supabaseClient={{} as SupabaseClient}
      onBoutOver={() => {}}
      teamShow={teamShow}
      mirror={mirror}
      t={words}
    />,
  );
}

/** The text of the element with `testId`, its tags dropped; undefined when it is not drawn. */
function line(html: string, testId: string): string | undefined {
  const start = html.indexOf(`data-testid="${testId}"`);
  if (start === -1) return undefined;
  const open = html.lastIndexOf('<', start);
  const tag = /^<(\w+)/.exec(html.slice(open))![1]!;
  let depth = 0;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g');
  re.lastIndex = open;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) {
      return html
        .slice(open, m.index)
        .replace(/<[^>]+>/g, '')
        .replace(/&#x27;/g, "'");
    }
  }
  return undefined;
}

/** Every drawn element with `testId`, in page order. */
const all = (html: string, testId: string) => html.split(`data-testid="${testId}"`).length - 1;

/** The board split at the centre column: the left column before it, the right one after. */
function columns(html: string): { left: string; right: string } {
  const centre = html.indexOf('scoring.lice.eventsHeader');
  const header = html.indexOf('</header>');
  return { left: html.slice(header, centre), right: html.slice(centre) };
}

beforeEach(() => {
  live.match = teamBout();
  live.penalties = [];
  live.exchanges = [];
  clockAt('halted', 10, [ev('start', 0), ev('halt', 10)]);
});

describe('an individual bout draws nothing new', () => {
  it('renders the same markup as before slice 4b, with or without the team lines', () => {
    live.match = teamBout({
      status: 'running',
      redSideId: 'reg-red',
      blueSideId: 'reg-blue',
      redFighterName: 'Ada Lovelace',
      blueFighterName: 'Mary Somerville',
      redColour: null,
      blueColour: null,
      redTeam: null,
      blueTeam: null,
      lineups: null,
      redOnPiste: null,
      blueOnPiste: null,
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      redScore: 2,
      blueScore: 1,
    });
    live.exchanges = [
      hit(2, 0, 5, { scoringRegistrationId: 'reg-red' }),
      hit(0, 1, 9, { scoringRegistrationId: 'reg-blue' }),
    ];
    clockAt('running', 12, [ev('start', 0)]);
    const html = render();
    expect(html).toBe(render(null));
    expect(html).toMatchSnapshot();
  });
});

describe('a team bout shows each line', () => {
  it('shows "next" under each on-piste line, in one group with it', () => {
    const { left, right } = columns(render());
    expect(line(left, 'tv-next')).toBe('tv.next(Ben)');
    expect(line(right, 'tv-next')).toBe('tv.next(Yann)');
    // The on-piste line is cut on one line (ruling 1304), and "next" sits right under it.
    expect(left).toMatch(/data-testid="tv-on-piste" class="[^"]*\btruncate\b/);
    expect(left).toMatch(/tv-on-piste"[^>]*>[^<]*<\/p><p data-testid="tv-next"/);
  });

  it('shows the leg in the side tints, each name cut on its own and the score whole', () => {
    live.exchanges = [hit(1, 0, 3), hit(1, 0, 5), hit(0, 1, 7), hit(1, 0, 9)];
    const html = render();
    expect(line(html, 'tv-leg')).toBe('Anna3 – 1Xavier');
    const leg = html.slice(html.indexOf('data-testid="tv-leg"'));
    expect(leg).toMatch(/^[^>]*><span class="min-w-0 truncate" style="color:#[0-9a-f]{6}">Anna/);
    expect(leg).toMatch(/<span class="shrink-0 tabular-nums[^"]*">3 – 1<\/span>/);
  });

  it('counts down to the next swap, both teams together', () => {
    clockAt('halted', 18, [ev('start', 0), ev('halt', 18)]);
    expect(line(render(), 'tv-swap')).toBe('tv.swapIn(0:12)');
  });

  it('names the side whose swap comes first, one team at a time', () => {
    live.match = teamBout({
      matchFormat: format({ who: 'alternating', count: 'seconds', every: 30 }),
    });
    clockAt('halted', 18, [ev('start', 0), ev('halt', 18)]);
    expect(line(render(), 'tv-swap')).toBe('Lyontv.afterSidetv.swapIn(0:12)');
    // Swap 1 is red's; once it is answered, blue's swap 2 is next.
    clockAt('running', 40, [ev('start', 0), ev('halt', 31), ev('resume', 35)]);
    expect(line(render(), 'tv-swap')).toBe('Paristv.afterSidetv.swapIn(0:20)');
  });

  it('counts exchanges, one and many', () => {
    live.match = teamBout({
      matchFormat: format({ who: 'together', count: 'exchanges', every: 3 }),
    });
    live.exchanges = [hit(1, 0, 3)];
    expect(line(render(), 'tv-swap')).toBe('tv.swapInExchanges(2)');
    live.exchanges = [hit(1, 0, 3), hit(0, 1, 6)];
    expect(line(render(), 'tv-swap')).toBe('tv.swapInExchange');
  });

  it('says the board number a points rule swaps at', () => {
    live.match = teamBout({ matchFormat: format({ who: 'together', count: 'points', every: 5 }) });
    live.exchanges = [hit(2, 0, 3)];
    expect(line(render(), 'tv-swap')).toBe('tv.swapAt(5)');
  });

  // The controller's amendment: on a board that counts down from the cap, the swap falls when a
  // side has earned 5, and the board then shows cap − 5, never the earned count.
  it('says the number a board that counts down shows at the swap', () => {
    live.match = teamBout({
      matchFormat: format(
        { who: 'together', count: 'points', every: 5 },
        { scoringDirection: 'reverse_zero_loses', pointCap: 12 },
      ),
    });
    live.exchanges = [hit(2, 0, 3)];
    expect(line(render(), 'tv-swap')).toBe('tv.swapAt(7)');
  });

  it('shows survivor: the number on the piste of a named team, the total of a team with none', () => {
    const own = format({ who: 'own', count: 'points', every: 5 });
    live.match = teamBout({ matchFormat: own, blueTeam: NO_NAMES, lineups: [ANNA] });
    // Paris has no names, so its hits carry no Slot; a point taken is the other side's gain.
    const stamps = { blue_team_slot_id: null, blue_position: null };
    live.exchanges = [hit(0, 3, 3, stamps), hit(4, 0, 5, stamps)];
    expect(line(render(), 'tv-swap')).toBe('Anna3/5tv.survivorTeam(4,15)');
    // Mirrored: Paris's count first, as its column is.
    expect(line(render(TeamShowLines, true), 'tv-swap')).toBe('tv.survivorTeam(4,15)Anna3/5');
  });

  it('shows how many numbers survivor put out, in the corner', () => {
    live.match = teamBout({
      matchFormat: format({ who: 'own', count: 'points', every: 5 }),
      lineups: [ANNA, XAVIER, on('lyon', 'Ben', 2)],
      redOnPiste: { position: 2, teamSlotId: 'Ben', name: 'Ben', removed: false },
    });
    live.exchanges = [hit(0, 5, 3)];
    const { left, right } = columns(render());
    expect(line(left, 'tv-out')).toBe('tv.out(1,3)');
    expect(line(right, 'tv-out')).toBeUndefined();
    // Anna's number is used up: the tablet will propose Cara after Ben.
    expect(line(left, 'tv-next')).toBe('tv.next(Cara)');
  });
});

// Ruling 1251: "Swap now" from the threshold until the clock next runs, whatever the official
// pressed. The referee halts at 0:41, after the 0:30 threshold.
describe('"Swap now" reads until the resume', () => {
  it('reads "Swap now" at the halt after 0:30, then counts to 1:00 once the clock runs', () => {
    clockAt('halted', 41, [ev('start', 0), ev('halt', 41)]);
    expect(line(render(), 'tv-swap')).toBe('tv.swapNow');
    clockAt('running', 45, [ev('start', 0), ev('halt', 41), ev('resume', 51)]);
    expect(line(render(), 'tv-swap')).toBe('tv.swapIn(0:15)');
  });
});

// Call 24: the countdown's hours are the bout's, running or halted. Each case is past the 0:30
// threshold, where "Swap now" would show.
describe('no countdown and no "Swap now" outside the bout', () => {
  it('shows nothing before the start', () => {
    live.match = teamBout({ status: 'scheduled' });
    clockAt('idle', 0, []);
    expect(render()).not.toContain('tv-swap');
  });

  // A time rule ended on time past a threshold: the board shows its verdict. The clock read can
  // lag the bout's own row: the bout's status decides.
  it('shows nothing on a completed bout, even while the clock read still says halted', () => {
    live.match = teamBout({ status: 'completed', winnerSideId: 'lyon' });
    clockAt('halted', 180, [ev('start', 0), ev('halt', 180)]);
    expect(render()).not.toContain('tv-swap');
  });

  it('shows nothing on a voided bout', () => {
    live.match = teamBout({ status: 'voided' });
    clockAt('halted', 41, [ev('start', 0), ev('halt', 41)]);
    expect(render()).not.toContain('tv-swap');
  });

  it('shows nothing while a round waits for "Start round"', () => {
    live.match = teamBout({ awaitingRoundAdvance: true });
    clockAt('halted', 41, [ev('start', 0), ev('halt', 41)]);
    expect(render()).not.toContain('tv-swap');
  });
});

// Call 10: the leg needs someone recorded on both sides; ruling 723: a team with no names has no
// "next".
describe('a side with no names', () => {
  it('shows no "next" and no leg', () => {
    // Its corner group is drawn (someone on), so its own "next" is asked and gives nothing. It has
    // no line-up row (ruling 723: no picker), so the leg has no one on that side.
    const fighter1 = { position: 1, teamSlotId: null, name: null, removed: false };
    live.match = teamBout({ blueTeam: NO_NAMES, lineups: [ANNA], blueOnPiste: fighter1 });
    live.exchanges = [hit(1, 0, 3, { blue_team_slot_id: null, blue_position: null })];
    const html = render();
    expect(all(html, 'tv-on-piste')).toBe(2);
    expect(all(html, 'tv-next')).toBe(1);
    expect(line(columns(html).left, 'tv-next')).toBe('tv.next(Ben)');
    expect(html).not.toContain('tv-leg');
  });
});

describe('a mirrored screen', () => {
  it('draws the leg in the columns order: blue first', () => {
    live.exchanges = [hit(1, 0, 3), hit(1, 0, 5), hit(0, 1, 7)];
    expect(line(render(TeamShowLines, true), 'tv-leg')).toBe('Xavier1 – 2Anna');
    const { left } = columns(render(TeamShowLines, true));
    expect(line(left, 'tv-next')).toBe('tv.next(Yann)');
  });
});

describe('the Match history on a team bout', () => {
  // Ruling 1304: shorter on a team bout, so the board with its team lines fits a 1080p screen.
  it('is shorter on a team bout than on a Fighter bout', () => {
    expect(render()).toContain('max-h-[18vh]');
    expect(render()).not.toContain('max-h-[42vh]');
    live.match = teamBout({ redTeam: null, blueTeam: null, lineups: null });
    expect(render()).toContain('max-h-[42vh]');
  });
});
