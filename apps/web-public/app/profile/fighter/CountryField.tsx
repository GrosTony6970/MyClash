'use client';

import { useId } from 'react';
import { CountryCombobox } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * The Fighter's country, picked from the list and never typed: a typed `F` used to break every
 * page that showed the Fighter (old-code review finding G2). Empty is no country; the profile
 * sends it as `null`, which clears it.
 */
export function CountryField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (code: string) => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  return (
    <div className="block text-sm">
      <label htmlFor={id} className="text-foreground-secondary">
        {label}
      </label>
      <CountryCombobox
        id={id}
        className="mt-1"
        value={value || null}
        onChange={(code) => onChange(code ?? '')}
        locale={locale}
        aria-label={label}
        clearLabel={t('common.country.clear')}
        noMatchLabel={t('common.country.noMatch')}
      />
    </div>
  );
}
