'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { HemaNumberProblem } from './hema-ratings-number';

const SITE = 'hemaratings.com';
const INPUT_ID = 'hema-ratings-number';
const HELP_ID = `${INPUT_ID}-help`;
const ERROR_ID = `${INPUT_ID}-error`;

const PROBLEM_KEYS: Record<HemaNumberProblem, string> = {
  notDigits: 'publicApp.fighterProfile.errors.hemaNumberDigits',
  taken: 'publicApp.fighterProfile.errors.hemaNumberTaken',
};

/**
 * The Fighter's own HEMA Ratings number. Hand-rolled on this page's tokens, as `GenderField` is
 * (known-deviations D6). The help stays outside the label: it holds a link, and it is not the name
 * of the box.
 */
export function HemaRatingsNumberField({
  value,
  onChange,
  problem,
}: {
  value: string;
  onChange: (value: string) => void;
  problem: HemaNumberProblem | null;
}) {
  const { t } = useI18n();
  return (
    <div className="text-sm">
      <label className="block text-foreground-secondary" htmlFor={INPUT_ID}>
        {t('publicApp.fighterProfile.hemaNumber')}
      </label>
      <input
        id={INPUT_ID}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${ERROR_ID} ${HELP_ID}` : HELP_ID}
        className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent aria-[invalid=true]:border-danger"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {problem && (
        <p id={ERROR_ID} role="alert" className="mt-1 text-xs text-danger">
          {t(PROBLEM_KEYS[problem])}
        </p>
      )}
      <NumberHelp />
    </div>
  );
}

/** Where the number is. `t()` fills in text, not elements, so its two slots are split out here. */
function NumberHelp() {
  const { t } = useI18n();
  const parts = t('publicApp.fighterProfile.hemaNumberHelp').split(/(\{site\}|\{number\})/);
  return (
    <p id={HELP_ID} className="mt-1 break-words text-xs text-muted">
      {parts.map((part) => {
        if (part === '{site}') {
          return (
            <a
              key={part}
              href={`https://${SITE}/fighters/`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-accent underline underline-offset-2"
            >
              {SITE}
            </a>
          );
        }
        if (part === '{number}') {
          return (
            <strong key={part} className="whitespace-nowrap font-semibold text-foreground">
              {t('publicApp.fighterProfile.hemaNumberHelpYours')}
            </strong>
          );
        }
        return part;
      })}
    </p>
  );
}
