'use client';

import { formatDayLabel } from '@myclash/schedule-core';
import { useI18n } from '@myclash/next-i18n/client';
import { localeToBcp47 } from '@myclash/time';
import type { SuggestConfig } from '@myclash/types';
import { BOX_CLASS, sheetValid, TIME_PATTERN, type SheetEdit } from './sheet-box';
import { daysInOrder, withDayHours } from './sheet-rows';

/** One day: when it opens and when it closes. A blank box shows the Event's hour, and follows it. */
function DayRow(props: {
  label: string;
  dayIndex: number;
  config: SuggestConfig;
  onEdit: SheetEdit;
}) {
  const { t } = useI18n();
  const { label, dayIndex, config } = props;
  const own = config.dayHours.find((row) => row.dayIndex === dayIndex);
  const box = (field: 'start' | 'end', ariaLabel: string, ofEvent: string) => (
    <input
      type="text"
      inputMode="numeric"
      pattern={TIME_PATTERN}
      maxLength={5}
      aria-label={ariaLabel}
      placeholder={ofEvent}
      value={own?.[field] ?? ''}
      onChange={(e) => {
        const change = { [field]: e.target.value === '' ? undefined : e.target.value };
        const dayHours = withDayHours(config.dayHours, dayIndex, change);
        props.onEdit({ ...config, dayHours }, sheetValid(e.currentTarget));
      }}
      className={BOX_CLASS}
    />
  );
  return (
    <>
      <span className="min-w-0 truncate text-xs text-foreground-secondary">{label}</span>
      {box(
        'start',
        t('organizer.schedulePage.planner.config.dayHours.startAria', { day: label }),
        config.dayStartTime,
      )}
      {box(
        'end',
        t('organizer.schedulePage.planner.config.dayHours.endAria', { day: label }),
        config.dayEndTime,
      )}
    </>
  );
}

/**
 * What the hours do, and on an Event of several days a line for each (ruling 1875): Friday opens at
 * 18:00, Sunday closes at 16:00.
 */
export function DayHoursRows(props: {
  /** The Event's days, `YYYY-MM-DD`. */
  days: readonly string[];
  config: SuggestConfig;
  onEdit: SheetEdit;
}) {
  const { t, locale } = useI18n();
  const { days, config, onEdit } = props;
  return (
    <div className="col-span-2 space-y-1">
      <p className="text-xs text-muted">
        {t('organizer.schedulePage.planner.config.dayHours.hint')}
      </p>
      {!daysInOrder(config) && (
        <p role="alert" className="text-xs text-danger">
          {t('organizer.schedulePage.planner.config.dayHours.reversed')}
        </p>
      )}
      {/* A one-day Event has the hours above; a line shows when that day was given its own before. */}
      {(days.length > 1 || config.dayHours.length > 0) && (
        <>
          <p className="text-xs text-muted">
            {t('organizer.schedulePage.planner.config.dayHours.blankMeansEvent')}
          </p>
          <div className="grid grid-cols-[minmax(0,1fr)_repeat(2,4.5rem)] items-center gap-1">
            {days.map((day, dayIndex) => (
              <DayRow
                key={day}
                label={formatDayLabel(day, localeToBcp47(locale))}
                dayIndex={dayIndex}
                config={config}
                onEdit={onEdit}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
