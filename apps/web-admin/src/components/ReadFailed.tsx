'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * What stands in the place of a list or a form that could not be read: what failed, and a Retry.
 * In its PLACE, never above it: an empty list under an error still says "there is none", and a form
 * filled with defaults saves them over the real settings.
 */
export function ReadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger sm:flex-row sm:items-center sm:justify-between"
    >
      <span>{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="w-fit rounded-md border border-danger/30 bg-surface px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10"
      >
        {t('actions.retry')}
      </button>
    </div>
  );
}
