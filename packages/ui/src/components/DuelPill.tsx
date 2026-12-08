/**
 * The duel pill (slice 6 plan, call 44): "Duel 2 of 3 · 1–0", or "Extra duel · 2–2" past the
 * count. The one pill of a running duel bout on every live surface: the hall TV draws it, and the
 * other live boards reuse it. The value is `liveBoardOf`'s (`@myclash/types/screen-board`).
 */
import * as React from 'react';
import type { DuelPillValue } from '@myclash/types/screen-board';

export interface DuelPillProps {
  pill: DuelPillValue;
  /** Any translator that takes numbers as values (the TV header's narrow one too). */
  t: (key: string, values?: Record<string, string | number>) => string;
  /** The surface's own pill box. */
  className?: string;
  /** Each side's ink for its duels won; the pill's own ink when absent. */
  redColor?: string;
  blueColor?: string;
  /** The bout waits for "Start duel": a pause mark after the tally. */
  paused?: boolean;
  /** The surface draws blue on the left (a mirrored piste): the tally reads blue first too. */
  mirror?: boolean;
  /** The dash's ink (a token class), as the surface's other counters draw theirs; the pill's own
   *  when absent. */
  dashClassName?: string;
}

/**
 * The pill's words: "Duel 2 of 3", or "Extra duel" past the count. The one owner: the pill draws
 * them, and so does the pad's round chip (`MatchHeader`), beside its own tally with corner dots.
 */
export function duelPillWords(
  pill: Pick<DuelPillValue, 'current' | 'total'>,
  t: DuelPillProps['t'],
): string {
  return pill.current > pill.total
    ? t('scoring.rounds.extraDuel')
    : t('scoring.rounds.duelCounter', { current: pill.current, total: pill.total });
}

export function DuelPill({
  pill,
  t,
  className,
  redColor,
  blueColor,
  paused,
  mirror = false,
  dashClassName,
}: DuelPillProps) {
  const words = duelPillWords(pill, t);
  const red = <span style={redColor ? { color: redColor } : undefined}>{pill.red}</span>;
  const blue = <span style={blueColor ? { color: blueColor } : undefined}>{pill.blue}</span>;
  return (
    <span data-testid="duel-pill" className={className}>
      {words}
      {' · '}
      {mirror ? blue : red}
      <span className={dashClassName ? `mx-0.5 ${dashClassName}` : 'mx-0.5'}>–</span>
      {mirror ? red : blue}
      {paused ? ' · ⏸' : ''}
    </span>
  );
}
