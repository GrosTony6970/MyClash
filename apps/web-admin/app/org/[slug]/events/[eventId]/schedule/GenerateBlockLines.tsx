'use client';

import type { BlockDiagnostic } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';

/** Generate laid bouts in this bar, or had none to lay since all of them stay: nothing to fix. */
export function isBlockFine(d: BlockDiagnostic): boolean {
  const staying = d.startedMatches + d.pinnedMatches;
  return d.scheduledMatches > 0 || (d.fetchedMatches > 0 && staying === d.fetchedMatches);
}

function markOf(d: BlockDiagnostic): string {
  if (isBlockFine(d)) return '✓';
  if (d.fetchedMatches === 0) return '∅';
  return d.licesAvailable === 0 ? '⚠' : '×';
}

/** What Generate did with each competition bar, one line each. */
export function GenerateBlockLines({
  diagnostics,
  className,
}: {
  diagnostics: readonly BlockDiagnostic[];
  className: string;
}) {
  const { t } = useI18n();
  return (
    <ul className={className}>
      {diagnostics.map((d) => (
        <li key={d.blockId}>
          <span className="font-mono">{markOf(d)}</span>{' '}
          <span className="font-medium">{d.blockLabel}</span>
          {' — '}
          {t('organizer.schedulePage.generateToastBlockLine', {
            scheduled: d.scheduledMatches,
            fetched: d.fetchedMatches,
            lices: d.licesAvailable,
          })}
          {d.startedMatches > 0 &&
            t('organizer.schedulePage.planner.diagStarted', { count: d.startedMatches })}
          {d.pinnedMatches > 0 &&
            t('organizer.schedulePage.planner.diagPinned', { count: d.pinnedMatches })}
          {d.fetchedMatches === 0 && t('organizer.schedulePage.planner.diagNoMatches')}
          {d.fetchedMatches > 0 &&
            d.licesAvailable === 0 &&
            t('organizer.schedulePage.planner.diagNoLices')}
        </li>
      ))}
    </ul>
  );
}
