'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { GENDER_CATEGORIES, type GenderCategory } from '@myclash/types/gender';

/** One literal key per stored value (ruling 1325): a screen never prints the code word. */
const PROFILE_GENDER_WORD: Record<GenderCategory, string> = {
  woman: 'publicApp.fighterProfile.genderWoman',
  man: 'publicApp.fighterProfile.genderMan',
  other: 'publicApp.fighterProfile.genderOther',
};

/**
 * The Fighter's own gender on her profile (slice 7b, Call 53): not said (`''`, sent as null) or one
 * of the three values. Hand-rolled on this page's tokens, as its `Field` is: `FormField` is the
 * light admin field, and its use on the public app is known-deviations D6's open decision.
 */
export function GenderField({
  value,
  onChange,
}: {
  value: GenderCategory | '';
  onChange: (value: GenderCategory | '') => void;
}) {
  const { t } = useI18n();
  const selectId = useId();
  const hintId = `${selectId}-hint`;
  return (
    <label className="block text-sm" htmlFor={selectId}>
      <span className="text-foreground-secondary">{t('publicApp.fighterProfile.gender')}</span>
      <select
        id={selectId}
        aria-label={t('publicApp.fighterProfile.gender')}
        aria-describedby={hintId}
        className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
        value={value}
        onChange={(event) =>
          onChange(GENDER_CATEGORIES.find((gender) => gender === event.target.value) ?? '')
        }
      >
        <option value="">{t('publicApp.fighterProfile.genderNotSaid')}</option>
        {GENDER_CATEGORIES.map((gender) => (
          <option key={gender} value={gender}>
            {t(PROFILE_GENDER_WORD[gender])}
          </option>
        ))}
      </select>
      <span id={hintId} className="mt-1 block text-xs text-muted">
        {t('publicApp.fighterProfile.genderHint')}
      </span>
    </label>
  );
}
