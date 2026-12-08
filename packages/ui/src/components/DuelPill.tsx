/**
 * The duel pill (slice 6 plan, call 44): "Duel 2 of 3 · 1–0", or "Extra duel · 2–2" past the
 * count. The one pill of a running duel bout on every live surface: the hall TV draws it, and the
 * other live boards reuse it. The value is `liveBoardOf`'s (`@myclash/types/series-board`).
 */
import * as React from 'react';
import type { DuelPillValue } from '@myclash/types/series-board';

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
}

export function DuelPill({ pill, t, className, redColor, blueColor, paused }: DuelPillProps) {
  const words =
    pill.current > pill.total
      ? t('scoring.rounds.extraDuel')
      : t('scoring.rounds.duelCounter', { current: pill.current, total: pill.total });
  return (
    <span data-testid="duel-pill" className={className}>
      {words}
      {' · '}
      <span style={redColor ? { color: redColor } : undefined}>{pill.red}</span>
      <span className="mx-0.5">–</span>
      <span style={blueColor ? { color: blueColor } : undefined}>{pill.blue}</span>
      {paused ? ' · ⏸' : ''}
    </span>
  );
}
