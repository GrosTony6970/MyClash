'use client';

/**
 * The TV's team lines (slice 4b; calls 10, 11, 24, 25; rulings 1251, 1304), as `TVScoreboard`
 * mounts them: in a side's corner under its on-piste line, its number's weapon label (slice 7c),
 * "next: Ben" and survivor's "1 of 3 out"; in the centre under the clock, the leg ("Anna 3 – 1
 * Xavier") and the swap countdown ("swap in 0:12", "Lyon: swap in 0:12", "swap in 2 exchanges",
 * "swap at 10", "Swap now", survivor's "Anna 3/5" and "4/15 taken"), and before the Start the
 * declared pair (slice 5, `declared-orders.tsx`); on a series of duels, its last three duels in the
 * leg's place (slice 6, `duel-strip.tsx`); under the verdict, the top scorer of each team (B6).
 * An individual bout draws nothing. No hover, no tooltip: the stage has no pointer.
 *
 * Every line is worked out from what the board read at this render (B4's pure functions): the TV
 * keeps nothing between two reads. The verdict's line alone reads more: "who scored", once per
 * board of a completed bout (`top-scorer.ts`). The running board's lines cut their names on one
 * line, each on its own, so a score or a count is never cut away (ruling 1304); the declared pair
 * (slice 5) and the top scorer's line (ruling 1302) wrap, every name whole.
 */
import type * as React from 'react';
import { useMemo } from 'react';
import type { TopScorer } from '@myclash/types/public-team';
import { onPisteOf, type OnPiste } from '@myclash/types/lineups';
import { seatWeaponOf, sideWeaponsOf } from '@myclash/types/seat-weapons';
import {
  pointsRead,
  ruleInForce,
  swapCountdown,
  usedUpNumbers,
  type SwapCorner,
  type SwapCountdown,
  type SwapAnswers,
} from '@myclash/types/team-swap';
import { onPisteLabel } from '../on-piste';
import { tvPlanOf } from '../tv-plan';
import type { DisplayMatch } from '../types/match-events';
import type { TeamShowBoard, TeamShowProps } from '../types/team-show-slot';
import type { Translator } from '../types/translator';
import { tvAnswers, tvCorners, tvCounters } from './answers';
import { teamIdOf, teamOf, type TvColor, type TvRows } from './bout';
import { DeclaredOrdersLines, declaredOrdersOn } from './declared-orders';
import { DuelStrip, stripDuelsOf } from './duel-strip';
import { QUIET, smallTintOf, tintOf } from './ink';
import { legOf, type Leg } from './leg';
import { lineupRowsOf, nextOnTv, survivorCuesOnTv } from './survivor';
import { useTopScorers } from './top-scorer';

/** The team lines of one slot of the board. */
export function TeamShowLines(props: TeamShowProps): React.ReactElement | null {
  switch (props.slot) {
    case 'corner':
      return <CornerLines board={props.board} color={props.color} />;
    case 'centre':
      return <CentreLines board={props.board} />;
    case 'verdict':
      return <VerdictLines board={props.board} />;
  }
}

/**
 * Under the verdict, one line per team with a top scorer (call 15; rulings 1250, 1299): "top scorer
 * Anna, 6", two tied both named, three or more "3 tied". Over each person's total for the whole
 * Match. A team with no table (ruling 723), or none with a point, as a forfeit with no hit: no
 * line. A forfeit after hits keeps it (ruling 1302): the hits happened.
 */
function VerdictLines({ board }: { board: TeamShowBoard }) {
  const answer = useTopScorers(board);
  const { match, mirror, t } = board;
  const order: Order = mirror ? ['blue', 'red'] : ['red', 'blue'];
  const lines = order.flatMap((color) => {
    const top = answer?.[color]?.top;
    return top ? [{ color, top }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-1">
      {lines.map(({ color, top }) => (
        <p
          key={color}
          data-testid="tv-top-scorer"
          className="text-stage-club font-bold break-words"
          style={{ color: smallTintOf(match, color) }}
        >
          {topWords(top, t)}
        </p>
      ))}
    </div>
  );
}

function topWords(top: TopScorer, t: Translator): string {
  if ('tied' in top) return t('tv.topTied', { n: top.tied, points: top.scored });
  const [first, second] = top.names;
  if (second !== undefined) return t('tv.topTwo', { first: first!, second, points: top.scored });
  return t('tv.topScorer', { name: first!, points: top.scored });
}

/** A side's corner, under its on-piste line (the board draws them only while someone is on). */
function CornerLines({ board, color }: { board: TeamShowBoard; color: TvColor }) {
  const { match, exchanges, t } = board;
  const weapon = seatWeaponOnTv(match, color);
  const next = nextOnTv(match, exchanges, color);
  const out = outOf(match, exchanges, color);
  return (
    <>
      {weapon && (
        <p data-testid="tv-seat-weapon" className={`text-stage-club max-w-full truncate ${QUIET}`}>
          {weapon}
        </p>
      )}
      {next && (
        <p data-testid="tv-next" className={`text-stage-club max-w-full truncate ${QUIET}`}>
          {t('tv.next', { name: onPisteLabel(next, t) })}
        </p>
      )}
      {out && (
        <p data-testid="tv-out" className={`text-stage-club max-w-full truncate ${QUIET}`}>
          {t('tv.out', out)}
        </p>
      )}
    </>
  );
}

/**
 * The weapon label of the person on the piste (slice 7c; rulings 1282, 1334; Calls 64, 68): the
 * label of the number her on-piste row says she fights as, never the duel's nor "next"'s, from the
 * bout's own Match weapons when it holds any (the Armoury, ruling 1418), else the seat list. None
 * while who is on is not known. A label only: the TV decides nothing from it.
 */
function seatWeaponOnTv(match: DisplayMatch, color: TvColor): string | null {
  const on = color === 'red' ? match.redOnPiste : match.blueOnPiste;
  if (!on || on === 'unknown') return null;
  return seatWeaponOf(sideWeaponsOf(match, color), on.position);
}

/** Survivor's numbers used up on a side, of its size (call 11); null before the first. */
function outOf(match: DisplayMatch, exchanges: TeamShowBoard['exchanges'], color: TvColor) {
  const format = match.matchFormat;
  const size = teamOf(match, color)?.size;
  if (!format || !size) return null;
  const cues = survivorCuesOnTv(match, exchanges, lineupRowsOf(match));
  const n = usedUpNumbers(format, cues)?.[color].length ?? 0;
  return n > 0 ? { n, total: size } : null;
}

/**
 * Under the clock: the leg, then the swap countdown; before the Start, the declared pair. A series
 * of duels draws its last duels in place of the leg, which would repeat the board (call 33).
 */
function CentreLines({ board }: { board: TeamShowBoard }) {
  const { match, exchanges, penalties, corrections, clockEvents } = board;
  const { clockStatus, elapsedMs, mirror, t } = board;
  const rows = useMemo<TvRows>(
    () => ({ events: clockEvents ?? [], exchanges, cards: penalties, corrections }),
    [clockEvents, exchanges, penalties, corrections],
  );
  const final = match.status === 'completed' || match.status === 'voided';
  const duels = useMemo(() => stripDuelsOf(match), [match]);
  const duelPlan = useMemo(() => tvPlanOf(match).duels, [match]);
  const leg = useMemo(
    () => (final || duelPlan ? null : legOf(match, rows)),
    [final, duelPlan, match, rows],
  );
  const corners = useMemo(() => tvCorners(match), [match]);
  const answers = useMemo(() => tvAnswers(match, corners, rows), [match, corners, rows]);
  const counts = swapHours(match, clockStatus)
    ? countdowns(match, corners, rows, elapsedMs, answers)
    : [];
  const declared = declaredOrdersOn(match);
  if (!leg && duels.length === 0 && counts.length === 0 && !declared) return null;
  const order: Order = mirror ? ['blue', 'red'] : ['red', 'blue'];
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-1">
      {leg && <LegLine leg={leg} match={match} order={order} t={t} />}
      {duels.length > 0 && <DuelStrip duels={duels} match={match} order={order} t={t} />}
      {counts.length > 0 && (
        <SwapLine counts={counts} names={board.names} match={match} order={order} t={t} />
      )}
      {declared && <DeclaredOrdersLines board={board} orders={declared} />}
    </div>
  );
}

/**
 * The countdown's hours (call 24): the bout running or halted. Never idle, completed or voided,
 * never while a round waits for "Start round" (the pad's cue is off then too): a bout ended on
 * time past a threshold shows its verdict, not "Swap now".
 */
function swapHours(match: DisplayMatch, clockStatus: TeamShowBoard['clockStatus']): boolean {
  const live = match.status === 'running' || match.status === 'paused';
  return (
    live && (clockStatus === 'running' || clockStatus === 'halted') && !match.awaitingRoundAdvance
  );
}

type Count = { color: TvColor; countdown: SwapCountdown };

/** Each side's countdown now (call 25), on the TV's own answers and counters (call 24). */
function countdowns(
  match: DisplayMatch,
  corners: SwapCorner[],
  rows: TvRows,
  elapsedMs: number,
  answers: SwapAnswers,
): Count[] {
  const format = match.matchFormat;
  const counters = format && corners.length > 0 ? tvCounters(match, rows, elapsedMs) : null;
  if (!format || !counters) return [];
  return corners.flatMap((corner) => {
    const countdown = swapCountdown(format, corner, counters, answers);
    return countdown ? [{ color: corner.color, countdown }] : [];
  });
}

/** Who is on for a side, from the line-up rows the leg and the cue read. */
function onOf(match: DisplayMatch, color: TvColor): OnPiste | null {
  const teamId = teamIdOf(match, color);
  return teamId === null ? null : onPisteOf(lineupRowsOf(match), teamId);
}

/** A name cut on its own, in the side's tint. */
function Name({ children, tint }: { children: string; tint: string }) {
  return (
    <span className="min-w-0 truncate" style={{ color: tint }}>
      {children}
    </span>
  );
}

/** "Anna 3 – 1 Xavier": the leg (call 30), in the columns' order; the score is never cut. */
function LegLine({ leg, match, order, t }: LineProps & { leg: Leg }) {
  const [left, right] = order;
  return (
    <p
      data-testid="tv-leg"
      className="text-stage-subtitle flex w-full min-w-0 items-baseline justify-center gap-2 font-bold"
    >
      <Name tint={tintOf(match, left)}>{onPisteLabel(onOf(match, left), t)}</Name>
      <span className="shrink-0 tabular-nums text-stage-foreground">
        {leg[left]} – {leg[right]}
      </span>
      <Name tint={tintOf(match, right)}>{onPisteLabel(onOf(match, right), t)}</Name>
    </p>
  );
}

/** The two sides in the columns' order: blue first on a mirrored screen. */
type Order = readonly [TvColor, TvColor];

interface LineProps {
  match: DisplayMatch;
  order: Order;
  t: Translator;
}

/**
 * The countdown. Both teams together: one count. One team at a time: the side whose swap comes
 * first, named by its team (the corners' colours are the organiser's, not always red and blue);
 * when both sides' swaps are due (nobody halted at two thresholds), both, in the columns' order.
 * Each team on its own (survivor): each side's count, in the columns' order and its tint.
 */
function SwapLine({
  counts,
  names,
  match,
  order,
  t,
}: LineProps & { counts: Count[]; names: TeamShowBoard['names'] }) {
  const who = ruleInForce(match.matchFormat!)?.who;
  const inOrder = (shown: Count[]) =>
    order.flatMap((color) => shown.filter((count) => count.color === color));
  const due = counts.filter((count) => count.countdown.kind === 'now');
  const shown =
    who === 'own'
      ? inOrder(counts)
      : who === 'alternating' && due.length > 1
        ? inOrder(due)
        : [soonest(counts)];
  return (
    <p
      data-testid="tv-swap"
      className={`text-stage-club flex w-full min-w-0 items-baseline justify-center gap-4 ${QUIET}`}
    >
      {shown.map((count) => (
        <span
          key={count.color}
          className="flex min-w-0 items-baseline gap-[0.3em]"
          style={who === 'own' ? { color: smallTintOf(match, count.color) } : undefined}
        >
          {who === 'alternating' && (
            <span className="flex min-w-0">
              <Name tint={smallTintOf(match, count.color)}>{names[count.color]}</Name>
              <span className="shrink-0">{t('tv.afterSide')}</span>
            </span>
          )}
          <CountWords {...count} match={match} t={t} />
        </span>
      ))}
    </p>
  );
}

/** The side whose swap comes first: "now" before any count. */
function soonest(counts: Count[]): Count {
  const rank = ({ countdown }: Count) =>
    countdown.kind === 'now'
      ? -1
      : countdown.kind === 'seconds'
        ? countdown.msLeft
        : countdown.kind === 'exchanges'
          ? countdown.left
          : countdown.kind === 'points'
            ? countdown.at
            : countdown.taken;
  return counts.reduce((first, count) => (rank(count) < rank(first) ? count : first));
}

/** One side's count in words. */
function CountWords({ countdown, match, color, t }: Omit<LineProps, 'order'> & Count) {
  const format = match.matchFormat!;
  switch (countdown.kind) {
    case 'now':
      return <span className="shrink-0 font-bold text-stage-foreground">{t('tv.swapNow')}</span>;
    case 'seconds':
      return (
        <span className="shrink-0">{t('tv.swapIn', { time: minutes(countdown.msLeft) })}</span>
      );
    case 'exchanges':
      return (
        <span className="shrink-0">
          {countdown.left === 1
            ? t('tv.swapInExchange')
            : t('tv.swapInExchanges', { n: countdown.left })}
        </span>
      );
    case 'points':
      return (
        <span className="shrink-0">{t('tv.swapAt', { n: pointsRead(countdown.at, format) })}</span>
      );
    case 'taken':
      return <Survivor countdown={countdown} match={match} color={color} t={t} />;
  }
}

/** "0:12": whole seconds left, rounded up, so 0:00 is never shown before "Swap now". */
function minutes(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Survivor's count for a side, on `swapCountdown`'s own split: counted on a number (the one on the
 * piste of a named team), "Anna 3/5"; else in total, "4/15 taken". A team whose size is not known
 * (its roster was not read) has no total to show: nothing.
 */
function Survivor({
  countdown: { taken, of, number },
  match,
  color,
  t,
}: Omit<LineProps, 'order'> & {
  countdown: Extract<SwapCountdown, { kind: 'taken' }>;
  color: TvColor;
}) {
  if (of === null) return null;
  const on = number === null ? null : onOf(match, color);
  if (on) {
    return (
      <>
        <span className="min-w-0 truncate">{onPisteLabel(on, t)}</span>
        <span className="shrink-0 tabular-nums">{`${taken}/${of}`}</span>
      </>
    );
  }
  return <span className="shrink-0 tabular-nums">{t('tv.survivorTeam', { taken, of })}</span>;
}
