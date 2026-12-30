'use client';

import { useEffect, useState } from 'react';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { formatMatchClock, isRowOfSide, type MatchScoreCorrection } from '@myclash/ui';
import { ReadFailed } from '@/components/ReadFailed';
import { getPublicApiUrl } from '@/lib/api-url';

/** The list, read again each time the page is. `failed`: why the last read brought nothing. */
function useCorrections(matchId: string, refreshKey: number) {
  const { t } = useI18n();
  const [rows, setRows] = useState<MatchScoreCorrection[]>([]);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<MatchScoreCorrection[]>(
      getPublicApiUrl(),
      `/api/v1/matches/${matchId}/score-corrections`,
      { signal: controller.signal },
    ).then((read) => {
      if (controller.signal.aborted) return;
      setFailed(
        read.ok ? null : failureMessage(read, t, t('organizer.matchDetail.correctionsUnread')),
      );
      if (read.ok) setRows(read.data);
    });
    return () => controller.abort();
  }, [matchId, refreshKey, t]);

  return { rows, failed };
}

/**
 * The points the head referee added to a side, or took, with no hit (ruling 2054). They are in the
 * score above and in no hit of the list, so the page says them; nothing on a bout that has none.
 */
export function ScoreCorrections({
  matchId,
  refreshKey,
  red,
  blue,
  onRetry,
}: {
  matchId: string;
  /** The page reads again: so does this list. */
  refreshKey: number;
  /** Each side's key (a Registration or a team) and its name. */
  red: { id: string | null; name: string };
  blue: { id: string | null; name: string };
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const { rows, failed } = useCorrections(matchId, refreshKey);
  if (failed) return <ReadFailed message={failed} onRetry={onRetry} />;
  if (rows.length === 0) return null;
  return (
    <div className="mt-6">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
        {t('organizer.matchDetail.correctionsHeading')}
      </h3>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <CorrectionRow
            key={row.id}
            row={row}
            name={(isRowOfSide(row, red.id) ? red : blue).name}
          />
        ))}
      </ul>
    </div>
  );
}

function CorrectionRow({ row, name }: { row: MatchScoreCorrection; name: string }) {
  const { t } = useI18n();
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
      <span className="font-mono text-xs text-muted">{formatMatchClock(row.clock_time_ms)}</span>
      <span className={row.voided ? 'text-muted line-through' : 'text-foreground'}>
        {name} {row.points > 0 ? `+${row.points}` : row.points}
      </span>
      {row.voided && (
        <span className="rounded bg-danger/10 px-1.5 py-0.5 text-xs font-medium text-danger">
          {t('organizer.matchDetail.voidedBadge')}
        </span>
      )}
    </li>
  );
}
