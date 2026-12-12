'use client';

import { useId } from 'react';
import { startAffordance } from './start-affordance';

/**
 * The fields of the Match rules form (`MatchRulesFields`, the wizard and the settings tab): a name
 * linked to its control by id, with the "modified" badge and Reset beside it.
 */

/**
 * A field's name, linked to its control by id, with the "modified" badge and Reset beside it
 * (`startAffordance`, outside the `<label>`). A null start value (no limit) reads as the 0 the
 * field shows for it, and Reset puts the null back. `hideLabel`: a cell of the per-phase grid,
 * whose row and column headers name it on screen; the label stays for a screen reader.
 */
function FieldHead<T>({
  id,
  label,
  value,
  start,
  onReset,
  hideLabel = false,
  describe = (s) => String(s ?? 0),
}: {
  id: string;
  label: string;
  value: T;
  start: T | undefined;
  onReset: (v: T) => void;
  hideLabel?: boolean;
  /** How the start value reads in the badge's words. */
  describe?: (s: T) => string;
}) {
  const shown = startAffordance(value, start, describe, onReset);
  return (
    <div className="mb-1 flex items-center gap-2 text-xs font-medium text-foreground-secondary">
      <label htmlFor={id} className={hideLabel ? 'sr-only' : undefined}>
        {label}
      </label>
      {shown.badge}
      <span className="ml-auto">{shown.reset}</span>
    </div>
  );
}

/** A number; a nullable one (a time limit, the doubles ceiling) shows its null as 0. */
export function NumberField<T extends number | null>({
  label,
  value,
  defaultValue,
  onChange,
  min,
  max,
  suffix,
  hint,
  hideLabel,
}: {
  label: string;
  value: T;
  /** What the ruleset starts from; Reset puts it back. None: no badge, no Reset. */
  defaultValue?: T;
  onChange: (v: T) => void;
  min: number;
  max: number;
  suffix?: string;
  hint?: string;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <FieldHead
        id={id}
        label={label}
        value={value}
        start={defaultValue}
        onReset={onChange}
        hideLabel={hideLabel}
      />
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="number"
          value={value ?? 0}
          min={min}
          max={max}
          onChange={(e) => onChange(Number(e.target.value) as T)}
          className="w-24 rounded-md border border-border px-3 py-2 text-sm"
        />
        {suffix && <span className="text-xs text-muted">{suffix}</span>}
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function SelectField({
  label,
  value,
  defaultValue,
  onChange,
  options,
  hint,
  hideLabel,
}: {
  label: string;
  value: string;
  /** What the ruleset starts from; Reset puts it back. None: no badge, no Reset. */
  defaultValue?: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
  hint?: string;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <FieldHead
        id={id}
        label={label}
        value={value}
        start={defaultValue}
        onReset={onChange}
        hideLabel={hideLabel}
      />
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-md border border-border px-3 py-2 text-sm"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** A yes/no setting; its badge and Reset read the start value as "on" / "off". */
export function CheckField({
  label,
  checked,
  defaultValue,
  onChange,
  hint,
  on,
  off,
}: {
  label: string;
  checked: boolean;
  defaultValue?: boolean;
  onChange: (v: boolean) => void;
  hint?: string;
  /** The words the badge shows for a start of yes and of no. */
  on: string;
  off: string;
}) {
  const id = useId();
  return (
    <div>
      <FieldHead
        id={id}
        label={label}
        value={checked}
        start={defaultValue}
        onReset={onChange}
        describe={(s) => (s ? on : off)}
      />
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}
