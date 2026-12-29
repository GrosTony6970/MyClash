'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * What stands in the PLACE of a list the server refused: what is missing, and a Retry of 44px. In its
 * place, never above it: an empty list under an error still says "there is none". No network with a copy
 * on the tablet is not this case: the copy shows.
 */
export function ReadFailed({
  message,
  onRetry,
  compact = false,
}: {
  message: string;
  onRetry: () => void;
  /** The words and the button on one line, where the height is counted. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      data-testid="read-failed"
      className={`rounded-lg border border-dashed border-border bg-surface text-sm text-foreground ${
        compact ? 'flex items-center justify-between gap-3 px-3' : 'px-4 py-4 text-center'
      }`}
    >
      <p>{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className={`min-h-[44px] rounded-lg border border-border px-4 text-sm font-semibold hover:border-muted ${
          compact ? 'shrink-0' : 'mt-3'
        }`}
      >
        {t('scoring.lice.retry')}
      </button>
    </div>
  );
}
