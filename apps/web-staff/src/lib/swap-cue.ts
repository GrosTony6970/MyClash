/**
 * The swap cue on the pad (slice 3a, calls 10, 11 and 15-17; rulings 1227, 1287): which side's swap
 * is due, for the light at a halt and for the beep. Pure: no store, no React (the pad has no React
 * test setup). The hooks are `useSwapAnswers` (the answers) and `useSwapCue` (the light and the beep).
 *
 * It decides only through `swapDue` (`@myclash/types/team-swap`), which takes the bout's FORMAT and
 * reads the rule in force itself (`ruleInForce`, call 8): no function here takes a rule. Survivor's
 * input asks the End's own test (`survivorEndOf`), and the numbers it used up (slice 3b, S6) read
 * the rule's `every` through `ruleInForce`, never `teamSwap` raw. A rule the refusal names is no rule: no cue, no light,
 * no "Swap done". The kept hits of a send are read here only (`swapExchanges`, `survivorCueTally`).
 */
import {
  effectiveTimeLimitSeconds,
  pendingLevelStep,
  type MatchFormatConfig,
} from '@myclash/types';
import { onPisteOf } from '@myclash/types/lineups';
import {
  canSwap,
  pointsTaken,
  ruleInForce,
  survivorInForce,
  swapDue,
  type SurvivorCue,
  type SwapAnswers,
  type SwapCorner,
  type SwapCounters,
  type SwapDue,
} from '@myclash/types/team-swap';
import type { MatchInfo } from '../components/MatchView';
import type { ClockState, ClockStatus } from '../components/scoreboard-clock';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import {
  boutOver,
  listedRound,
  queuedRound,
  serverStands,
  type PadSeries,
} from '../offline/pad-series';
import { takenRowOf, teamSizeOf, type TallyBout } from '../offline/pad-tally';
import { changeFighterLive, namedCorners, type PickerCorner, type UsedUp } from './fighter-picker';

/** Both sides are teams: the cue keys on it, never on the format alone (call 8). */
export const bothTeams = (
  match: MatchInfo,
): match is MatchInfo & { redTeamId: string; blueTeamId: string } =>
  !!match.redTeamId && !!match.blueTeamId;

/**
 * The bout is fought under survivor, as the server's End reads it: both team ids set (call 18).
 * The pad's End, its gold and its cap print key on it, never on the tally, which a bout copy kept
 * before the members were read cannot count (no sizes).
 */
export const survivorEndOf = (match: MatchInfo, matchFormat: MatchFormatConfig): boolean =>
  survivorInForce(matchFormat, { bothTeams: bothTeams(match) });

/**
 * The sides a swap can be due for. None on a Fighter's bout (`bothTeams`). None with no rule in
 * force. A team with one Slot and no Reserve has nobody to swap to; a roster that could not be read
 * gets the cue (call 15).
 */
export function swapCorners(match: MatchInfo, matchFormat: MatchFormatConfig): SwapCorner[] {
  if (!bothTeams(match) || ruleInForce(matchFormat) === null) return [];
  const sides = [
    { color: 'red' as const, teamId: match.redTeamId, team: match.redTeam },
    { color: 'blue' as const, teamId: match.blueTeamId, team: match.blueTeam },
  ];
  // A copy kept before the bout read carried the members holds none: its roster was not read.
  return sides
    .filter(({ team }) => canSwap(team === undefined ? 'unknown' : team))
    .map(({ color, teamId }) => ({ color, teamId }));
}

/** The sides that get "Swap done": a team with no named member, with a rule (design decision 2b). */
export const swapDoneCorners = (match: MatchInfo, matchFormat: MatchFormatConfig): PickerCorner[] =>
  swapCorners(match, matchFormat)
    .map(({ color }) => color)
    .filter((color) => !namedCorners(match).includes(color));

/**
 * The points a points rule counts (call 10; ruling 1284): the board as the pad shows it, cards
 * included. A board that counts up: the higher score. One that counts down from the cap: the
 * points the other side earned, the higher of `cap − score`.
 */
export function swapPoints(
  series: Pick<PadSeries, 'redScore' | 'blueScore'>,
  matchFormat: MatchFormatConfig,
): number {
  if (matchFormat.scoringDirection !== 'reverse_zero_loses') {
    return Math.max(series.redScore, series.blueScore);
  }
  return Math.max(matchFormat.pointCap - series.redScore, matchFormat.pointCap - series.blueScore);
}

/** What the cue reads of a bout, all but the time on its clock. */
export interface SwapBout {
  matchId: string;
  /** The bout's format: `swapDue` reads the rule in force from it. */
  matchFormat: MatchFormatConfig;
  corners: readonly SwapCorner[];
  /** The counters, all but the time (`swapDue` adds it). Survivor's are per side. */
  counts: Omit<SwapCounters, 'elapsedMs'>;
  answers: SwapAnswers;
}

export interface SwapBoutArgs {
  match: MatchInfo;
  matchFormat: MatchFormatConfig;
  /** The rounds the screen shows. Not their Exchanges: the counter counts rows (`swapExchanges`). */
  series: Pick<PadSeries, 'round' | 'redScore' | 'blueScore' | 'awaitingStart'>;
  /** The Exchanges of the round shown, `swapExchanges`'s count. */
  exchanges: number;
  /** Each side under survivor (`survivorCueOf`); null when the bout is not fought under it. */
  survivor: SwapCounters['survivor'];
  /** The clock's `levelResolutionSteps`: the steps of the level chain the round has taken. */
  levelSteps: number;
  /** The answers `useSwapAnswers` read; null before its first read lands. */
  answers: SwapAnswers | null;
}

/** The rows of the bout's hits on screen: three lists with no hit in two (`sentHitsOnScreen`). */
export type SwapRows = Pick<
  MatchScoringData,
  'activeExchanges' | 'pendingExchanges' | 'sentExchanges' | 'boutHeld'
>;

/**
 * The Exchanges of the round shown, for the swap cue (call 10; ruling 1294; review FX3 I-B): the
 * server's list on screen, the queue and the hits the server took that the list has not brought yet
 * (`sent-rows.ts`). Each hit is in one of the three only, matched by `client_uuid`, so each counts
 * once. Without the kept hits the counter dipped after a send, and the light went out.
 *
 * It counts rows, never a count of the view: the view shown can be the screen's memory
 * (`pad-series-memory.ts`), drawn while a hit was still queued, which already holds the hit that is
 * now kept. It reads only the view's round: the light and the taps count the round they show.
 *
 * Each row counts in the round `padSeries` counts it in, by its own rules (`listedRound`,
 * `queuedRound`, `serverStands`): a kept one in the round the server put it in. A bout of one round
 * has round 1 only. "No exchange" counts; a card is no Exchange, and the rows hold none.
 */
export function swapExchanges(
  match: Pick<MatchInfo, 'currentRound' | 'status'>,
  shown: Pick<PadSeries, 'round'>,
  rows: SwapRows,
): number {
  const { listed, queued, kept } = roundRows(match, shown, rows);
  return listed.length + queued.length + kept.length;
}

/** The rows of the round shown, each in the round `padSeries` counts it in, by its own rules. */
function roundRows(
  match: Pick<MatchInfo, 'currentRound' | 'status'>,
  { round }: Pick<PadSeries, 'round'>,
  rows: SwapRows,
) {
  const open = match.currentRound ?? 1;
  const stands = serverStands(rows.boutHeld, boutOver(match.status));
  return {
    listed: rows.activeExchanges.filter((row) => listedRound(row) === round),
    queued: rows.pendingExchanges.filter(
      (row) => (stands ? open : queuedRound(row, open)) === round,
    ),
    kept: rows.sentExchanges.filter(({ hit }) => hit.round === round),
  };
}

/**
 * The points each team side took in the round shown, for survivor's CUE only (ruling 1295, "Exact
 * cue, as 3a"): the rows of the server's list and of the queue, priced as the scorer prices them
 * (`takenRowOf`), plus what the hits the server took and its list has not brought yet took
 * (`KeptHit.took`), each hit once by `client_uuid`, as `swapExchanges` counts them. So the cue does
 * not dip after a send. Rows, never a view: the view shown may already hold a kept hit.
 *
 * The one place a kept hit's `took` is read. Survivor's tally (`padSeries`), the gold, the End and
 * the board read no kept hit (ruling 1294): they lag one hit for a round trip, never high. A hit
 * kept from an API before the slot stamps (migration 0297) has no `took`: it counts nothing here
 * (low, never high). A side whose size is not known (`null`) counts every stamped number as itself.
 */
export function survivorCueTally(
  match: Pick<MatchInfo, 'currentRound' | 'status'>,
  shown: Pick<PadSeries, 'round'>,
  rows: SwapRows,
  bout: TallyBout,
) {
  const { listed, queued, kept } = roundRows(match, shown, rows);
  const priced = [...listed, ...queued].map(takenRowOf(bout));
  const took = kept.flatMap(({ hit }) => (hit.took ? [hit.took] : []));
  const fromKept = took.map(({ red, blue }) => ({
    red: blue.points,
    blue: red.points,
    redPosition: red.position,
    bluePosition: blue.position,
  }));
  return pointsTaken([...priced, ...fromKept], { red: bout.redTeamSize, blue: bout.blueTeamSize });
}

/** The rows survivor's cue reads: the swap cue's, and who is on (`lineups`). */
export type SurvivorRows = SwapRows & Pick<MatchScoringData, 'lineups'>;

/**
 * Each side under survivor, for `swapDue` (call 22); null unless the bout is fought under survivor
 * as the End reads it (`survivorEndOf`: both team ids set). Not both sizes: the cue still lights on a bout
 * copy kept before the members were read (call 15), counted with no size.
 */
export function survivorCueOf(args: {
  match: MatchInfo;
  matchFormat: MatchFormatConfig;
  shown: Pick<PadSeries, 'round'>;
  rows: SurvivorRows;
  afterblowMode: TallyBout['afterblowMode'];
}): SwapCounters['survivor'] {
  const { match, matchFormat, rows } = args;
  if (!bothTeams(match) || !survivorEndOf(match, matchFormat)) return null;
  const sizes = {
    redTeamSize: teamSizeOf(match.redTeam),
    blueTeamSize: teamSizeOf(match.blueTeam),
  };
  const bout = { matchFormat, afterblowMode: args.afterblowMode, ...sizes };
  const taken = survivorCueTally(match, args.shown, rows, bout);
  const named = namedCorners(match);
  const cue = (color: PickerCorner, teamId: string): SurvivorCue => ({
    taken: taken[color],
    onPiste: onPisteOf(rows.lineups, teamId)?.position ?? null,
    named: named.includes(color),
  });
  return { red: cue('red', match.redTeamId), blue: cue('blue', match.blueTeamId) };
}

/**
 * The Slot numbers survivor has used up on each side (call 22): taken N or more. The picker's
 * proposal skips them; null when none is.
 */
export function usedUpOf(matchFormat: MatchFormatConfig, counters: SwapCounters): UsedUp | null {
  const every = ruleInForce(matchFormat)?.every;
  const { survivor } = counters;
  if (!survivor || every === undefined) return null;
  const of = ({ taken }: SurvivorCue) =>
    Object.entries(taken.byNumber).flatMap(([n, points]) => (points >= every ? [Number(n)] : []));
  const usedUp = { red: of(survivor.red), blue: of(survivor.blue) };
  return usedUp.red.length + usedUp.blue.length > 0 ? usedUp : null;
}

/**
 * The bout's counters, all but the time. The step applied is the chain's, whatever the board (call
 * 11): `pendingLevelStep(…, levelSteps − 1)`. Never MatchView's `levelApplied`, which is null once a
 * hit breaks the level: a hit in extra time is the ordinary case, and the period must stay extra
 * time after it. The Exchanges are `swapExchanges`'s; survivor's sides, `survivorCueOf`'s.
 */
export function swapCountsOf(args: Omit<SwapBoutArgs, 'answers'>): SwapBout['counts'] {
  const { match, matchFormat, series, exchanges, survivor, levelSteps } = args;
  const phase = match.phaseType ?? undefined;
  const label = match.matchNumberLabel;
  const limit = effectiveTimeLimitSeconds(matchFormat, phase, label);
  const appliedStep =
    levelSteps > 0 ? pendingLevelStep(matchFormat, phase, label, levelSteps - 1) : null;
  return {
    exchanges,
    points: swapPoints(series, matchFormat),
    limitMs: limit === null ? null : limit * 1000,
    round: series.round,
    levelSteps,
    appliedStep,
    survivor,
  };
}

/**
 * The bout as the cue reads it, or null when no swap can be due: no side to cue, the answers not
 * read yet (no light before them, call 17), or a round waiting for "Start round".
 */
export function swapBoutOf(args: SwapBoutArgs): SwapBout | null {
  const { match, matchFormat, series, answers } = args;
  const corners = swapCorners(match, matchFormat);
  if (corners.length === 0 || answers === null || series.awaitingStart) return null;
  return { matchId: match.id, matchFormat, corners, answers, counts: swapCountsOf(args) };
}

/**
 * The cue's numbers at the screen's last draw (`useSwapCue` keeps them), for the picker's taps:
 * Resume asks "Swap due", "Change fighter" answers a swap due. The answers are not here: a tap reads
 * them from the tablet (Dexie wins over the screen's copy, call 17).
 */
export interface SwapTap {
  matchFormat: MatchFormatConfig;
  counters: SwapCounters;
}

/** A swap due on one side: `due` is what a writer answers (`answerSwap`). */
export interface SwapDueSide {
  color: PickerCorner;
  due: SwapDue;
}

/** The swaps due at `elapsedMs` of the open round: one per side at most (ruling 1230). */
export function dueSides(bout: SwapBout, elapsedMs: number): SwapDueSide[] {
  const counters: SwapCounters = { ...bout.counts, elapsedMs };
  return bout.corners.flatMap((corner) => {
    const due = swapDue(bout.matchFormat, corner, counters, bout.answers);
    return due ? [{ color: corner.color, due }] : [];
  });
}

/** Each side's swap due, as the light shows it; null where none is. */
export type SwapLight = Readonly<Record<PickerCorner, SwapDue | null>>;
export const NO_LIGHT: SwapLight = { red: null, blue: null };

/**
 * The light (call 17; ruling 1227): only at a halt of a bout in play that is not locked
 * (`changeFighterLive`), when hits are entered. A halted clock stands still, so its time is its
 * active time.
 */
export function swapLight(
  bout: SwapBout | null,
  at: { boutStatus: string; clock: ClockState | null; locked: boolean },
): SwapLight {
  if (!bout || !changeFighterLive(at.boutStatus, at.clock?.status, at.locked)) return NO_LIGHT;
  const light: Record<PickerCorner, SwapDue | null> = { red: null, blue: null };
  for (const { color, due } of dueSides(bout, at.clock?.activeMs ?? 0)) light[color] = due;
  return light;
}

/**
 * The beep's memory on one screen (call 16). Each swap due beeps once: `heard` holds it by side,
 * period and k, so a counter that dips and comes back (a drain, a held hit) does not beep twice, and
 * extra time or round 2 (new periods, never through idle) beep their own k = 1.
 */
export interface BeepMemory {
  matchId: string | null;
  /** The clock's status at the reading before; null when no clock was known. */
  status: ClockStatus | null;
  /**
   * The screen saw the clock start running, from a status it knew: a Start or a Resume. Before
   * that it beeps nothing: a screen opens with its lists still on the way, and a count that jumps
   * when they land is no swap that fell due here.
   */
  armed: boolean;
  heard: readonly string[];
}

export const NO_BEEPS: BeepMemory = { matchId: null, status: null, armed: false, heard: [] };

/**
 * One reading of the clock: the memory after it, and whether a swap just fell due. A reading at
 * `idle` clears the memory (a Reset; the next press is a Start). A `reset_clock` leaves the clock
 * halted, not idle, so a swap already beeped lights again at its threshold and does not beep: the
 * official heard it. A new bout on the same screen starts with no memory.
 */
export function nextBeep(
  memory: BeepMemory,
  bout: SwapBout | null,
  clock: ClockState | null,
  elapsedMs: number,
): { memory: BeepMemory; beep: boolean } {
  const status = clock?.status ?? null;
  const matchId = bout?.matchId ?? memory.matchId;
  // A memory of no known bout adopts the first one read (T7 review Minor 1): a Start that beats
  // the answers' first read keeps its arming. A reading at `idle` forgets the bout before.
  const same = matchId === memory.matchId || memory.matchId === null;
  const before = same ? { ...memory, matchId } : { ...NO_BEEPS, matchId };
  if (status === 'idle') {
    return { memory: { ...NO_BEEPS, matchId: bout?.matchId ?? null, status }, beep: false };
  }
  const started = status === 'running' && before.status !== null && before.status !== 'running';
  const armed = before.armed || started;
  const live = bout !== null && (status === 'running' || status === 'halted');
  const heard = (live ? dueSides(bout, elapsedMs) : []).map(
    ({ color, due }) => `${color}:${due.key}:${due.k}`,
  );
  const fresh = heard.filter((id) => !before.heard.includes(id));
  return {
    memory: { matchId, status, armed, heard: [...before.heard, ...fresh] },
    beep: armed && fresh.length > 0,
  };
}
