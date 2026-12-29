'use client';
import { formatTime } from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { isLate, type HealthState } from '@/lib/live-board/live-board-state';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import { projectedFinishMs } from '@/lib/live-board/live-board-timing';
import type { BoardRow, LiveBoardProgress } from '@/lib/live-board/types';

type T = ReturnType<typeof useI18n>['t'];

/**
 * The strip above the board: what is running, what is behind, how much of the
 * day is left, and when it is likely to end.
 *
 * v1 showed "N pistes · N need attention", which answered neither of the two
 * questions an organizer actually asks between bouts — am I behind, and how
 * much is left.
 */
type Freshness = { readAt: number | null; failed: number };

interface StatsProps {
  rows: BoardRow[];
  stateOf: (row: BoardRow) => HealthState;
  attention: number;
  progress: LiveBoardProgress | null;
  nowMs: number;
  t: T;
}

interface SummaryProps extends StatsProps {
  mode: 'piste' | 'worst';
  onModeChange: (mode: 'piste' | 'worst') => void;
  freshness: Freshness;
}

/** One lost read is a blip on a hall's wifi; two in a row (14 seconds) are said out loud. */
const FAILED_READS_SAID = 2;

/** When the board was read, on the clock of whoever reads it: how old it is, not when a bout is. */
function useReadAt({ readAt }: Freshness): string | null {
  const { locale } = useI18n();
  return readAt === null ? null : formatTime(new Date(readAt).toISOString(), locale);
}

/** Said out loud once the server stopped answering, wherever the board's numbers show. */
export function StaleNumbers({ freshness }: { freshness: Freshness }) {
  const { t } = useI18n();
  const readAt = useReadAt(freshness);
  if (freshness.failed < FAILED_READS_SAID || !readAt) return null;
  return (
    <p
      role="status"
      className="mb-3 rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm font-medium text-foreground"
    >
      {t('organizer.live.staleRefresh', { time: readAt })}
    </p>
  );
}

export function BoardSummary({ mode, onModeChange, freshness, ...stats }: SummaryProps) {
  const { t } = stats;
  const readAt = useReadAt(freshness);
  return (
    <>
      <StaleNumbers freshness={freshness} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <SummaryStats {...stats} />
        <div className="flex shrink-0 gap-2 text-sm">
          {readAt && (
            <span className="text-muted">{t('organizer.live.updatedAt', { time: readAt })}</span>
          )}
          <button
            type="button"
            onClick={() => onModeChange('piste')}
            className={mode === 'piste' ? 'font-semibold text-foreground' : 'text-muted'}
          >
            {t('organizer.live.sortPiste')}
          </button>
          <button
            type="button"
            onClick={() => onModeChange('worst')}
            className={mode === 'worst' ? 'font-semibold text-foreground' : 'text-muted'}
          >
            {t('organizer.live.sortWorst')}
          </button>
        </div>
      </div>
    </>
  );
}

/** The at-a-glance numbers: what is running, what is behind, what is left. */
export function SummaryStats({ rows, stateOf, attention, progress, nowMs, t }: StatsProps) {
  const { locale } = useI18n();
  const { currentEvent } = useOrganizerSelectedEvent();
  const states = rows.map(stateOf);
  const runningBouts = rows.flatMap((r) => (r.currentMatch?.startedAt ? [r.currentMatch] : []));
  const running = runningBouts.length;
  // Off the rows, not off the dots: a piste with no scorekeeper has its own dot, and was counted
  // neither idle nor late.
  const idle = rows.filter((r) => !r.currentMatch).length;
  const behind = rows.filter((r, i) => isLate(r, nowMs) || states[i] === 'idle_stalled').length;

  const remaining = progress ? Math.max(0, progress.total - progress.completed) : 0;
  // Projected off bouts actually RUNNING, not off pistes that exist: an event
  // with ten pistes and two scorers finishes at the pace of two.
  const finishMs = projectedFinishMs(nowMs, remaining, runningBouts);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      <span>{t('organizer.live.summary', { pistes: rows.length, attention })}</span>
      <span>{t('organizer.live.counts', { running, idle })}</span>
      {behind > 0 && (
        <span className="text-warning">{t('organizer.live.behind', { count: behind })}</span>
      )}
      {progress && progress.total > 0 && (
        <span>
          {t('organizer.live.progress', { done: progress.completed, total: progress.total })}
        </span>
      )}
      {finishMs !== null && (
        <span>
          {t('organizer.live.projectedFinish', {
            time: formatTime(
              new Date(finishMs).toISOString(),
              locale,
              undefined,
              currentEvent?.timezone,
            ),
          })}
        </span>
      )}
    </div>
  );
}
