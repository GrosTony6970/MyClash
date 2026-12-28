'use client';

import { useState } from 'react';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import type { DayToExtend } from './day-hours-refusal';

/** Each button in words, its key written whole so the i18n sweep sees it. */
function extendLabel({ start, end }: DayToExtend, dayName: string | null, t: Translator): string {
  const day = dayName
    ? t('organizer.schedulePage.grid.extendNamedDay', { date: dayName })
    : t('organizer.schedulePage.grid.extendThisDay');
  if (start && end) return t('organizer.schedulePage.grid.extendDayBoth', { day, start, end });
  return start
    ? t('organizer.schedulePage.grid.extendDayStart', { day, start })
    : t('organizer.schedulePage.grid.extendDayEnd', { day, end: end ?? '' });
}

interface Props {
  prefix: string;
  reason: string;
  onDismiss: () => void;
  /** The day to make longer, when that is the way out. */
  day: DayToExtend | null;
  /** Its name when it is another day than the one on screen; null: "this day". */
  dayName: string | null;
  /** Answers why the hours were not saved, or null: the banner then goes. */
  onExtend: (day: DayToExtend) => Promise<string | null>;
}

/**
 * Why the board did not keep a change. For a drop outside the hours of its day, the button that makes the
 * day long enough (ruling 1877): the organiser then drops it again. Give it a `key` per refusal: why the
 * hours were not saved belongs to one.
 */
export function RefusalBanner(props: Props) {
  const { t } = useI18n();
  const { day, onDismiss } = props;
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function extend(longer: DayToExtend) {
    setSaving(true);
    const reason = await props.onExtend(longer);
    setSaving(false);
    setFailure(reason);
    if (reason === null) onDismiss();
  }

  return (
    <div
      role="alert"
      className="bg-danger/10 border border-danger/30 rounded-xl px-4 py-3 mb-4 text-sm flex items-start gap-3"
    >
      <span className="font-bold text-danger">{props.prefix}</span>
      <span className="text-danger">
        {props.reason}
        {failure && <span className="mt-1 block font-semibold">{failure}</span>}
      </span>
      {day && (
        <button
          type="button"
          disabled={saving}
          onClick={() => void extend(day)}
          className="ml-auto shrink-0 rounded-md border border-danger/30 bg-surface px-3 py-1 text-xs font-semibold hover:bg-background disabled:opacity-50"
        >
          {extendLabel(day, props.dayName, t)}
        </button>
      )}
      <button
        type="button"
        aria-label={t('actions.close')}
        onClick={onDismiss}
        className={`${day ? '' : 'ml-auto '}text-danger hover:text-danger-hover font-bold`}
      >
        ✕
      </button>
    </div>
  );
}
