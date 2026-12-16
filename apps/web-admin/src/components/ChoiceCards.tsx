'use client';

import { useId, type ReactNode } from 'react';

/**
 * A choice drawn as cards: one radio group, each option a card with a title, a sentence and an
 * optional picture (DESIGN.md, Components). Native radios inside labels, so the arrow keys, the
 * focus ring and a screen reader's "1 of 3" come from the browser.
 *
 * A card that cannot be picked stays shown, closed, and says why (`disabledWhy`): the organiser
 * sees the option exists and what stands in its way. It lives in web-admin, not in the
 * `@myclash/ui` root barrel, which ships to every app (`packages/ui/package.json`, `perf:bundle`).
 */
export interface ChoiceCard<V extends string> {
  value: V;
  title: string;
  description: string;
  /** A drawing that explains the choice: information, not ornament. */
  picture?: ReactNode;
  /** Why this card cannot be picked now; null or absent: it can. */
  disabledWhy?: string | null;
}

export function ChoiceCards<V extends string>({
  legend,
  value,
  options,
  onChange,
  disabled = false,
}: {
  legend: string;
  value: V | null;
  options: ReadonlyArray<ChoiceCard<V>>;
  onChange: (value: V) => void;
  /** The whole group is closed (a read-only screen). */
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-foreground">{legend}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        {options.map((option) => (
          <Card
            key={option.value}
            name={name}
            option={option}
            checked={option.value === value}
            disabled={disabled || Boolean(option.disabledWhy)}
            onPick={() => onChange(option.value)}
          />
        ))}
      </div>
    </fieldset>
  );
}

function Card<V extends string>({
  name,
  option,
  checked,
  disabled,
  onPick,
}: {
  name: string;
  option: ChoiceCard<V>;
  checked: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const id = useId();
  // A closed card is dimmed, but never its reason: dimmed, the warning would lose its contrast.
  const dim = disabled ? 'opacity-60' : '';
  return (
    <label
      className={[
        'flex flex-col gap-2 rounded-xl border bg-surface p-4 transition-colors',
        checked ? 'border-accent ring-1 ring-accent' : 'border-border',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:border-accent',
      ].join(' ')}
    >
      <span className={`flex items-center gap-2 ${dim}`}>
        <input
          type="radio"
          name={name}
          value={option.value}
          checked={checked}
          disabled={disabled}
          onChange={onPick}
          aria-describedby={`${id}-text`}
          className="accent-accent"
        />
        <span className="text-sm font-semibold text-foreground">{option.title}</span>
      </span>
      {/* The picture names itself to a screen reader (its own label), or hides itself. */}
      {option.picture && <span className={`block ${dim}`}>{option.picture}</span>}
      <span id={`${id}-text`} className="text-xs text-foreground-secondary">
        <span className={dim}>{option.description}</span>
        {option.disabledWhy && (
          <span className="mt-1 block font-medium text-warning">{option.disabledWhy}</span>
        )}
      </span>
    </label>
  );
}
