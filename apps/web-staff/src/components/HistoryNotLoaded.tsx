'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { MatchScoringData } from '../hooks/useMatchScoringData';
import { ReadFailed } from './ReadFailed';

/**
 * The bout's history when the server refused its hits or its cards: said in the history's own place, so
 * the score and the buttons stay as they are. Nothing when the history was read.
 */
export function HistoryNotLoaded({
  scoring,
  compact,
}: {
  scoring: Pick<MatchScoringData, 'historyUnread' | 'readEventsAgain'>;
  /** On one line, for the bar at the foot of the pad. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  if (!scoring.historyUnread) return null;
  return (
    <ReadFailed
      message={t('scoring.lice.historyUnread')}
      onRetry={scoring.readEventsAgain}
      compact={compact}
    />
  );
}
