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
}: {
  scoring: Pick<MatchScoringData, 'historyUnread' | 'readEventsAgain'>;
}) {
  const { t } = useI18n();
  if (!scoring.historyUnread) return null;
  return <ReadFailed message={t('scoring.lice.historyUnread')} onRetry={scoring.readEventsAgain} />;
}
