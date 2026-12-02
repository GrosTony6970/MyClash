'use client';

import type { ReactNode } from 'react';
import { onPisteOf } from '@myclash/types/lineups';
import { useI18n } from '@myclash/next-i18n/client';
import { onPisteLabel } from '@myclash/ui/on-piste';
import type { UnionRow } from '../offline/kept-lineups';
import type { QueuedSide } from '../offline/queued-side';

/**
 * Who is on the piste for a team, under its name (slice 2b, call 9): "On piste: Anna", a number
 * with no named member, a removed member's seat, or "—" before the first line-up (ruling 1188).
 * "Change fighter" sits on the line (`children`, call 8): the column hands it only to a team with
 * a named member, while the bout is not locked.
 *
 * `rows` is the bout's one line-up read (`useLineups`): the tablet's merged copy and the queued
 * changes. So a change shows as soon as it is written, and still shows once sent, before the next
 * read. A Fighter's side draws nothing; so does a team with no line-up and no button to make one.
 */
export function OnPisteLine({
  side,
  rows,
  children,
}: {
  side: QueuedSide | null;
  rows: readonly UnionRow[];
  children?: ReactNode;
}) {
  const { t } = useI18n();
  if (side?.kind !== 'team') return null;
  const onPiste = onPisteOf(rows, side.id);
  if (onPiste === null && !children) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      <p
        data-testid="on-piste-line"
        className="max-w-full truncate text-lg font-bold text-foreground"
      >
        {t('scoring.onPiste.line', { who: onPisteLabel(onPiste, t) })}
      </p>
      {children}
    </div>
  );
}
