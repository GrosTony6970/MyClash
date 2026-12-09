'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { GENDER_CATEGORIES, type GenderCategory } from '@myclash/types/gender';
import { FormField } from '@myclash/ui';
import { GENDER_WORD, NOT_SAID } from '@/lib/gender-words';

/**
 * The gender of a Person of the Event (slice 7b, ruling 1224): not said (`''`, sent as null) or one
 * of the three values. On `FormField` (known-deviations D6). A wrapped field's label points at no
 * control, so the select carries the name itself. No role gate (Call 52): the API decides who reads
 * the value and who may save it.
 */
export function GenderSelect({
  value,
  onChange,
}: {
  value: GenderCategory | '';
  onChange: (value: GenderCategory | '') => void;
}) {
  const { t } = useI18n();
  return (
    <FormField label={t('admin.orgPersons.gender')} hint={t('admin.orgPersons.genderHint')}>
      <select
        aria-label={t('admin.orgPersons.gender')}
        data-testid="person-gender"
        value={value}
        onChange={(e) => onChange(GENDER_CATEGORIES.find((g) => g === e.target.value) ?? '')}
        className="w-full border border-border rounded-lg bg-surface px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
      >
        <option value="">{t(NOT_SAID)}</option>
        {GENDER_CATEGORIES.map((gender) => (
          <option key={gender} value={gender}>
            {t(GENDER_WORD[gender])}
          </option>
        ))}
      </select>
    </FormField>
  );
}
