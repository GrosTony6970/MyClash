'use client';

import { useState } from 'react';
import { PromptDialog } from '@myclash/ui';
import { hhmmToMinutes } from '@myclash/time';
import { SLOT_MINUTES } from '@myclash/schedule-core';
import { useI18n } from '@myclash/next-i18n/client';

/** Can the board draw a card that starts then? Its rows are of five minutes, from its first hour. */
function boardStart(value: string, firstHour: number): boolean {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  const minutes = hhmmToMinutes(value);
  return minutes % SLOT_MINUTES === 0 && minutes >= firstHour * 60;
}

interface Props {
  /** HH:MM on the Event's clock. */
  start: string;
  end: string;
  title: string;
  /** The hour of the board's first row. */
  firstHour: number;
  /** An archived Event or a cancelled session: its hours are read alone. */
  fixed: boolean;
  className: string;
  onStart: (start: string) => void;
}

function StartPrompt({
  start,
  title,
  firstHour,
  onStart,
  onClose,
}: Pick<Props, 'start' | 'title' | 'firstHour' | 'onStart'> & { onClose: () => void }) {
  const { t } = useI18n();
  const opening = `${String(firstHour).padStart(2, '0')}:00`;
  return (
    <PromptDialog
      open
      title={t('organizer.workshopsPage.board.startTitle', { title })}
      fieldLabel={t('organizer.schedulePage.editPopover.startLabel')}
      placeholder="HH:MM"
      initialValue={start}
      validate={(value) =>
        boardStart(value, firstHour)
          ? null
          : t('organizer.workshopsPage.board.startUnreadable', { opening })
      }
      confirmLabel={t('organizer.schedulePage.editPopover.save')}
      cancelLabel={t('actions.cancel')}
      onCancel={onClose}
      onConfirm={(value) => {
        onClose();
        if (value !== start) onStart(value);
      }}
    />
  );
}

/**
 * The hours of a card. Pressed, they ask for another start, typed: the board's only way was to drag, and a
 * drag lands on a quarter of an hour (UX U38). The session keeps its length, as after a drag.
 */
export function CardTime(props: Props) {
  const { start, end, title, fixed, className } = props;
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const hours = `${start}–${end}`;
  if (fixed) return <span className={`block font-mono text-sm ${className}`}>{hours}</span>;
  return (
    <>
      <button
        type="button"
        // A press or a key on the hours is not the card's, which opens the roster. Beside them it is.
        onClick={(e) => {
          e.stopPropagation();
          setAsking(true);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        aria-label={t('organizer.workshopsPage.board.changeStart', { title, hours })}
        className={`block rounded font-mono text-sm underline decoration-dotted underline-offset-2 hover:decoration-solid ${className}`}
      >
        {hours}
      </button>
      {asking && (
        // The window is drawn on the page, and its presses still climb to the card.
        <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <StartPrompt {...props} onClose={() => setAsking(false)} />
        </span>
      )}
    </>
  );
}
