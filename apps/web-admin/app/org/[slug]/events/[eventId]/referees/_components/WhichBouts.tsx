'use client';

/**
 * "Which bouts?" on a place that somebody holds on some of its bouts only (ruling 1072). Marc directs
 * Pool 3 and fights in it: his own three bouts are empty. Marie assigns Anna to those three, or to
 * the whole Pool in his place. Neither is chosen for her.
 */

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { AssignmentBoardPool } from './useAssignmentBoard';

/** The bouts nobody holds, or every bout that waits. */
export type Bouts = 'empty' | 'all';

export function WhichBouts({
  count,
  kind,
  chosen,
  disabled,
  onChoose,
}: {
  /** How many bouts are empty. */
  count: number;
  kind: AssignmentBoardPool['kind'];
  chosen: Bouts | null;
  disabled: boolean;
  onChoose: (bouts: Bouts) => void;
}) {
  const { t } = useI18n();
  const name = useId();
  const radio = (value: Bouts) => ({
    name,
    checked: chosen === value,
    onPick: () => onChoose(value),
  });
  return (
    <fieldset className="mb-3 space-y-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium text-foreground">
        {t('organizer.refereeBoard.fillQuestion')}
      </legend>
      <BoutsRadio
        {...radio('empty')}
        label={
          count === 1
            ? t('organizer.refereeBoard.fillEmptyOne')
            : t('organizer.refereeBoard.fillEmpty', { count: String(count) })
        }
        hint={t('organizer.refereeBoard.fillEmptyHint')}
      />
      <BoutsRadio
        {...radio('all')}
        label={
          kind === 'swiss'
            ? t('organizer.refereeBoard.fillWholeRound')
            : t('organizer.refereeBoard.fillWholePool')
        }
        hint={t('organizer.refereeBoard.fillWholeHint')}
      />
    </fieldset>
  );
}

function BoutsRadio({
  name,
  checked,
  onPick,
  label,
  hint,
}: {
  name: string;
  checked: boolean;
  onPick: () => void;
  label: string;
  hint: string;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="radio" name={name} className="mt-1" checked={checked} onChange={onPick} />
      <span>
        <span className="font-medium text-foreground">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </label>
  );
}
