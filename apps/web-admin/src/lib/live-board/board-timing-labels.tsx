'use client';
import { formatMinuteSpan } from '@myclash/time';
import type { AppLocale } from '@myclash/time';
import { formatMatchClock } from '@myclash/ui';
import { isLate } from './live-board-state';
import { dueForSec, elapsedSec, runningOverSec, startedLateSec } from './live-board-timing';
import type { BoardRow } from './types';

/**
 * The timing readout for one piste, as text.
 *
 * Returned as data rather than JSX so the desktop row, the phone card and the
 * wall can each place it themselves — they agree on WHAT is late, not on how
 * to lay it out.
 */
/** A delay is said from its first whole minute; the warning colour waits for `isLate`. */
const SAID_FROM_SEC = 60;

export interface TimingReadout {
  /** Elapsed on a running bout, or how overdue a scheduled one is. */
  clock: string | null;
  /** The reason this piste is behind, when it is. */
  behind: string | null;
  /** True when `behind` should read as a warning rather than as context. */
  warn: boolean;
}

export function timingReadout(
  row: BoardRow,
  nowMs: number,
  locale: AppLocale,
  t: (key: string, params?: Record<string, string | number>) => string,
): TimingReadout {
  if (!row.currentMatch) return { clock: null, behind: null, warn: false };
  const span = (sec: number) => formatMinuteSpan(sec * 1000, locale);
  const warn = isLate(row, nowMs);

  const elapsed = elapsedSec(row, nowMs);
  if (elapsed !== null) {
    const over = runningOverSec(row, nowMs);
    const late = startedLateSec(row);
    // The bout clock stays MM:SS — it is a stopwatch a human watches tick.
    // Everything else is minute-scaled, because "over by 3 min" is what the
    // organizer acts on and seconds there are noise.
    return {
      clock: formatMatchClock(elapsed * 1000),
      behind:
        over !== null && over >= SAID_FROM_SEC
          ? t('organizer.live.timing.over', { span: span(over) })
          : late !== null && late >= SAID_FROM_SEC
            ? t('organizer.live.timing.startedLate', { span: span(late) })
            : null,
      warn,
    };
  }

  const due = dueForSec(row, nowMs);
  if (due !== null && due >= SAID_FROM_SEC) {
    return { clock: null, behind: t('organizer.live.timing.due', { span: span(due) }), warn };
  }
  return { clock: null, behind: null, warn: false };
}
