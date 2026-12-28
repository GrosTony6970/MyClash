'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * What stands in the PLACE of a list the server refused: what is missing, and a Retry of 44px. In its
 * place, never above it: an empty list under an error still says "there is none". No network with a copy
 * on the tablet is not this case: the copy shows.
 */
export function ReadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      data-testid="read-failed"
      className="rounded-lg border border-dashed border-border bg-surface px-4 py-4 text-center text-sm text-foreground"
    >
      <p>{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 min-h-[44px] rounded-lg border border-border px-4 text-sm font-semibold hover:border-muted"
      >
        {t('scoring.lice.retry')}
      </button>
    </div>
  );
}
