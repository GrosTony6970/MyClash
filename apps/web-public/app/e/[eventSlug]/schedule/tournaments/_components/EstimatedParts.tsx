'use client';

import { accentClassFor } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { GridEstimate } from '../_lib/schedule-grid-data';

/** "Estimated": a part not drawn yet, its time an estimate (S4, ruling 75). */
export function EstimatedChip() {
  const { t } = useI18n();
  return (
    <span className="ml-1 inline-block shrink-0 rounded-full border border-info/30 bg-info/10 px-1.5 text-[10px] font-semibold normal-case tracking-normal text-info">
      {t('common.programme.estimated')}
    </span>
  );
}

/**
 * A competition block of a part with no bouts yet: across every column, as a break is, with its
 * Tournament's colour as its edge when the page knows it, its name and the chip.
 */
export function EstimateBar({ bar, gridRow }: { bar: GridEstimate; gridRow: string }) {
  return (
    <div
      className="relative flex items-center justify-center overflow-hidden border-y border-border bg-surface px-2 text-[11px] font-semibold uppercase tracking-wide text-foreground-secondary"
      style={{ gridColumn: '2 / -1', gridRow, zIndex: 6 }}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-1 ${accentClassFor(bar.tournamentColor)}`}
      />
      <span className="truncate">{`${bar.label} (${bar.startTime}–${bar.endTime})`}</span>
      <EstimatedChip />
    </div>
  );
}
