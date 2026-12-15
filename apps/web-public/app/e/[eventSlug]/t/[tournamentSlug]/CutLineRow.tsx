'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * The line under who goes on, in a public standings table (S2 part 2, Task 17): "Above the line:
 * go on to round 2", and "not final" until the round is over. Where it goes is `cutMarks`'s.
 */
export function CutLineRow({ span, final, next }: { span: number; final: boolean; next: number }) {
  const { t } = useI18n();
  return (
    <tr>
      <td
        colSpan={span}
        className="border-t-2 border-accent px-3 py-1 text-xs font-semibold text-accent"
      >
        {t('common.standingsCut.goOn', { round: next })}
        {!final && (
          <span className="font-normal text-muted"> · {t('common.standingsCut.notFinal')}</span>
        )}
      </td>
    </tr>
  );
}
