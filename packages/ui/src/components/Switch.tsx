'use client';

export interface SwitchProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  /** Accessible name when there is no associated visible <label>. */
  ariaLabel?: string;
  id?: string;
}

/**
 * Switch — tokenized on/off toggle. Accent track when on, border track when
 * off, surface-coloured knob. Shared promotion of the admin "Toggle" pattern
 * so boolean settings render consistently.
 *
 * Finding G6: an "off" track alone is 1.26 to 1 on a white card, so it carries an edge in the
 * muted ink (3 to 1 or more in both themes). The switch is 24 px tall, the smallest target a finger
 * is promised, and its focus ring shows to the keyboard only.
 */
export function Switch({ checked, onChange, disabled, ariaLabel, id }: SwitchProps) {
  return (
    <button
      type="button"
      id={id}
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={[
        'relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 transition-colors duration-200 ease-in-out focus-visible:outline-hidden focus-visible:ring-2 ring-accent focus-visible:ring-offset-1 disabled:opacity-50',
        checked ? 'bg-accent border-accent' : 'bg-border border-muted',
      ].join(' ')}
    >
      <span
        className={[
          'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-surface shadow ring-0 transition duration-200 ease-in-out',
          checked ? 'translate-x-5' : 'translate-x-0',
        ].join(' ')}
      />
    </button>
  );
}
