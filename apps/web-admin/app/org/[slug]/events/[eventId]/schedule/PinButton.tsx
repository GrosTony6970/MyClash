'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * The pin of a bout placed by hand (ruling 1852): Generate leaves it where it is. One click frees it,
 * and the next Generate places it again. On a block it stands for every pinned bout in it.
 */
export function PinButton({
  label,
  count,
  disabled,
  onFree,
}: {
  /** The bout's code, or the block's name. */
  label: string;
  count: number;
  disabled: boolean;
  onFree: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={t('organizer.schedulePage.grid.pinFree', { label })}
      title={t('organizer.schedulePage.grid.pinTitle', { count })}
      onClick={(e) => {
        e.stopPropagation();
        onFree();
      }}
      className="shrink-0 rounded px-0.5 text-[11px] leading-none hover:bg-surface/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span aria-hidden="true">📌</span>
    </button>
  );
}
