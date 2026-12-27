'use client';

import { useId } from 'react';
import { PRESENTATION_FROM, type PresentationFrom } from '@myclash/types/presentation';
import { useI18n } from '@myclash/next-i18n/client';

const LABEL_KEYS: Record<PresentationFrom, string> = {
  off: 'organizer.tournaments.settings.presentation.off',
  finals: 'organizer.tournaments.settings.presentation.finals',
  semis: 'organizer.tournaments.settings.presentation.semis',
  quarters: 'organizer.tournaments.settings.presentation.quarters',
};

/** Which bouts of the Tournament the table referee can present on the big screen (ruling 1823). */
export function PresentationField({
  value,
  onChange,
  disabled,
}: {
  value: PresentationFrom;
  onChange: (from: PresentationFrom) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const helpId = useId();
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-xs font-medium text-foreground-secondary">
          {t('organizer.tournaments.settings.presentation.label')}
        </span>
        <select
          value={value}
          onChange={(e) => onChange(e.target.value as PresentationFrom)}
          disabled={disabled}
          aria-describedby={helpId}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        >
          {PRESENTATION_FROM.map((from) => (
            <option key={from} value={from}>
              {t(LABEL_KEYS[from])}
            </option>
          ))}
        </select>
      </label>
      <p id={helpId} className="mt-1 text-xs text-muted">
        {t('organizer.tournaments.settings.presentation.help')}
      </p>
    </div>
  );
}
