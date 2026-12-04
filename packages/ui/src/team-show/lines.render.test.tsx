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
    expect(html).toMatchInlineSnapshot(
      `"<div class="flex min-h-screen flex-col bg-gray-950 text-white "><header class="border-b border-slate-700 bg-white px-6 py-4 text-slate-900"><div class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-6"><div class="text-stage-row flex min-w-0 flex-col items-start gap-1 text-left font-semibold text-slate-600"><span role="status" class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide bg-success/15 text-success"><span class="h-2 w-2 rounded-full bg-success animate-pulse"></span>scoring.freshness.live</span></div><div class="flex flex-col items-center gap-1"><span class="rounded-full border-2 border-amber-300 bg-amber-50 px-4 py-1 font-mono text-xl font-bold tracking-widest text-amber-700">1</span><p class="text-stage-club font-bold"><span style="color:#dc2626">Ada Lovelace</span> <span class="text-slate-500">scoring.liveMatch.versus</span> <span style="color:#2563eb">Mary Somerville</span></p></div><div class="flex min-w-0 justify-end"></div></div></header><div class="grid flex-1 grid-cols-[1fr_minmax(min(380px,30vw),28%)_1fr] gap-6 px-6 py-4"><div class="flex flex-col items-center justify-start gap-6 pt-6"><p class="text-stage-score font-black leading-none tabular-nums" style="color:#dc2626">2</p><div class="h-[clamp(3rem,6.67vw,8rem)] w-[clamp(3rem,6.67vw,8rem)] text-stage-name flex items-center justify-center rounded-full border-4 bg-white/5 font-black" style="border-color:#dc2626;color:#dc2626">AL</div><p data-theme="dark" class="text-stage-name text-center font-bold leading-tight"><span>Ada Lovelace</span></p><div class="flex flex-wrap items-center justify-center gap-3 pt-2"><span class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity bg-yellow-400 text-yellow-950 opacity-30"><span class="inline-block h-3 w-3 rounded-sm bg-white/70"></span>0</span><span class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity bg-red-600 text-white opacity-30"><span class="inline-block h-3 w-3 rounded-sm bg-white/70"></span>0</span><span class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity bg-gray-900 text-white border border-gray-600 opacity-30"><span class="inline-block h-3 w-3 rounded-sm bg-white/70"></span>0</span><span title="scoring.lice.protestsChipTooltip(Ada Lovelace)" class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold bg-stage-foreground/10 text-stage-foreground opacity-30"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-[1em] w-[1em]"><path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"></path><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"></path><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"></path><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"></path></svg>0</span></div></div><div class="flex min-w-0 flex-col items-center gap-4 pt-6"><span class="text-stage-label rounded-full px-4 py-1 font-bold uppercase tracking-widest bg-green-900 text-green-300">common.status.clock.running</span><p class="text-stage-clock font-mono font-black tabular-nums leading-none text-white">01:18:00</p><div class="mt-4 w-full min-w-0"><div class="w-full rounded-lg border border-gray-800 bg-gray-900/50 p-3 "><div class="mb-1 flex items-baseline justify-between gap-2"><p class="text-sm font-bold uppercase tracking-widest text-gray-500">scoring.boutFlow.title</p><p class="inline-flex items-center gap-1 font-mono text-xl font-bold tabular-nums"><span aria-hidden="true" class="inline-block h-2 w-2 shrink-0 rounded-full ring-1 ring-inset ring-foreground/50" style="background-color:#dc2626"></span>2<span class="text-gray-400">:</span>1<span aria-hidden="true" class="inline-block h-2 w-2 shrink-0 rounded-full ring-1 ring-inset ring-foreground/50" style="background-color:#2563eb"></span></p></div><svg viewBox="0 0 600 190" role="img" aria-label="scoring.boutFlow.ariaLabel(Ada Lovelace,Mary Somerville)" class="h-auto w-full touch-none"><g><line x1="34" y1="10" x2="588" y2="10" class="text-gray-700" stroke="currentColor" stroke-width="1" stroke-dasharray="4 4"></line><text x="29" y="10" text-anchor="end" dominant-baseline="middle" class="fill-current text-gray-400" font-size="14">10</text><text x="34" y="185" text-anchor="start" class="fill-current text-gray-400" font-size="14">00:00</text><text x="588" y="185" text-anchor="end" class="fill-current text-gray-400" font-size="14">00:09</text><text x="317" y="185" text-anchor="middle" class="fill-current text-gray-400" font-size="14">scoring.boutFlow.axisTime</text></g><g><rect x="341.77777777777777" y="136.4" width="246.22222222222223" height="31.599999999999994" fill="#dc2626" opacity="0.13"></rect></g><g></g><path d="M 34.0 168.0 H 341.8 V 136.4 H 588.0 V 136.4" fill="none" stroke="#dc2626" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"></path><path d="M 34.0 168.0 H 341.8 V 168.0 H 588.0 V 152.2" fill="none" stroke="#2563eb" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"></path></svg><p class="mt-1 text-xs text-gray-500" aria-live="polite">scoring.boutFlow.leadChanges(0) · scoring.boutFlow.longestRun(2,Ada Lovelace) · scoring.boutFlow.doublesCount(0,4)</p></div></div><div class="mt-4 w-full min-w-0"><p class="text-stage-meta mb-2 text-center font-bold uppercase tracking-widest text-gray-500">scoring.lice.eventsHeader</p><ol tabindex="0" role="region" aria-label="scoring.lice.eventsHeader" class="w-full max-h-[42vh] overflow-y-auto rounded-lg border border-gray-800 bg-gray-900/50 p-3 space-y-1.5 "><li data-event-number="2" class="flex items-center gap-2 text-stage-row py-0.5"><span class="font-mono text-gray-500 tabular-nums w-9 flex-shrink-0">#2</span><span class="font-mono text-gray-400 tabular-nums flex-shrink-0">00:09</span><span class="inline-block h-3 w-3 rounded-full flex-shrink-0" style="background-color:#2563eb"></span><span class="font-semibold text-gray-100 truncate min-w-0 flex-auto">Mary Somerville</span><span class="text-gray-400 truncate min-w-0">scoring.lice.eventRowClean</span><span class="font-bold text-gray-100 flex-shrink-0">+1</span></li><li data-event-number="1" class="flex items-center gap-2 text-stage-row py-0.5"><span class="font-mono text-gray-500 tabular-nums w-9 flex-shrink-0">#1</span><span class="font-mono text-gray-400 tabular-nums flex-shrink-0">00:05</span><span class="inline-block h-3 w-3 rounded-full flex-shrink-0" style="background-color:#dc2626"></span><span class="font-semibold text-gray-100 truncate min-w-0 flex-auto">Ada Lovelace</span><span class="text-gray-400 truncate min-w-0">scoring.lice.eventRowClean</span><span class="font-bold text-gray-100 flex-shrink-0">+2</span></li></ol></div></div><div class="flex flex-col items-center justify-start gap-6 pt-6"><p class="text-stage-score font-black leading-none tabular-nums" style="color:#2563eb">1</p><div class="h-[clamp(3rem,6.67vw,8rem)] w-[clamp(3rem,6.67vw,8rem)] text-stage-name flex items-center justify-center rounded-full border-4 bg-white/5 font-black" style="border-color:#2563eb;color:#2563eb">MS</div><p data-theme="dark" class="text-stage-name text-center font-bold leading-tight"><span>Mary Somerville</span></p><div class="flex flex-wrap items-center justify-center gap-3 pt-2"><span class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity bg-yellow-400 text-yellow-950 opacity-30"><span class="inline-block h-3 w-3 rounded-sm bg-white/70"></span>0</span><span class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity bg-red-600 text-white opacity-30"><span class="inline-block h-3 w-3 rounded-sm bg-white/70"></span>0</span><span class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold transition-opacity bg-gray-900 text-white border border-gray-600 opacity-30"><span class="inline-block h-3 w-3 rounded-sm bg-white/70"></span>0</span><span title="scoring.lice.protestsChipTooltip(Mary Somerville)" class="text-stage-club inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-bold bg-stage-foreground/10 text-stage-foreground opacity-30"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="h-[1em] w-[1em]"><path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2"></path><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2"></path><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8"></path><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"></path></svg>0</span></div></div></div><footer class="border-t border-slate-700 bg-white px-6 py-2 text-center text-sm text-slate-600"></footer></div>"`,
    );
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
