'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * A Tournament's penalty ruleset pick, in the wizard's last step and on the Match rules tab: the ONE
 * owner of its markup. Controlled; `''` is None, which plays the Event's ruleset, else the
 * built-in (`card-rules-pin.ts`, `cardRulesPinOf`). The help line says so whatever is picked:
 * no choice is marked as the recommended one (decision 21).
 */
export function PenaltyPickField({
  value,
  options,
  onChange,
}: {
  value: string;
  options: ReadonlyArray<{ id: string; name: string }>;
  onChange: (id: string) => void;
}) {
  const { t } = useI18n();
  const helpId = useId();
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-foreground-secondary">
        {t('organizer.tournaments.wizard.penaltyRuleset')}
      </span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={helpId}
        className="w-full rounded-md border border-border px-3 py-2 text-sm"
      >
        <option value="">{t('common.none')}</option>
        {/* The one in use, when the list was not read or no longer holds it: never shown as "None". */}
        {value && !options.some((p) => p.id === value) && (
          <option value={value}>{t('organizer.tournaments.wizard.penaltyRulesetInUse')}</option>
        )}
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <p id={helpId} className="mt-1 text-xs text-muted">
        {t('organizer.tournaments.wizard.penaltyRulesetHelp')}
      </p>
    </label>
  );
}
