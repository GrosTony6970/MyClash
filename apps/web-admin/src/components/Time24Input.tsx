'use client';

import { useId, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { normalizeTime24 } from './time24';

interface Props {
  /** Canonical `HH:MM` (24h), or '' when empty. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
}

/**
 * 24-hour time input. Renders a plain text field (never AM/PM, unlike
 * native `type="time"` which follows the OS locale). The operator can type
 * "9", "9h30", "0900"… and on blur it snaps to canonical `HH:MM` via
 * {@link normalizeTime24}; what is not a time goes back to the last good value,
 * and the field says so.
 */
export function Time24Input({ value, onChange, disabled, id, className, ...aria }: Props) {
  const { t } = useI18n();
  const messageId = useId();
  const [text, setText] = useState(value);
  /** The words that were no time, until the next key. */
  const [refused, setRefused] = useState<string | null>(null);
  // Re-sync the field when the parent value changes (e.g. prefill on edit) —
  // the "adjust state during render" pattern, no effect needed.
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    setText(value);
  }

  function commit() {
    const trimmed = text.trim();
    if (trimmed === '') {
      if (value !== '') onChange('');
      setText('');
      return;
    }
    const normalized = normalizeTime24(trimmed);
    if (normalized) {
      setText(normalized);
      if (normalized !== value) onChange(normalized);
    } else {
      setText(value);
      setRefused(trimmed);
    }
  }

  return (
    <>
      <input
        type="text"
        // "14 h 30" whole: cut at five it read as 14:00.
        maxLength={8}
        placeholder="HH:MM"
        aria-invalid={refused !== null}
        aria-describedby={refused === null ? undefined : messageId}
        id={id}
        aria-label={aria['aria-label']}
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          setRefused(null);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
        className={
          className ??
          'w-full border border-border rounded-lg px-3 py-1.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent'
        }
      />
      {refused !== null && (
        <span id={messageId} role="alert" className="block text-xs text-danger">
          {t('organizer.newEvent.notATime', { typed: refused })}
        </span>
      )}
    </>
  );
}
