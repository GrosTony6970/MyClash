'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { PRESENTATION_TEXT_MAX, pasteOnOneLine } from '@myclash/types/presentation';

const INPUT_ID = 'presentation-text';
const HELP_ID = `${INPUT_ID}-help`;
const LEFT_ID = `${INPUT_ID}-left`;

/**
 * The Fighter's short text for the big screen (ruling 1825): one line of 80 characters. Hand-rolled
 * on this page's tokens, as `HemaRatingsNumberField` is (known-deviations D6).
 */
export function PresentationTextField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-3 text-sm">
      <label className="block text-foreground-secondary" htmlFor={INPUT_ID}>
        {t('publicApp.fighterProfile.bigScreenText')}
      </label>
      <input
        id={INPUT_ID}
        type="text"
        maxLength={PRESENTATION_TEXT_MAX}
        aria-describedby={`${HELP_ID} ${LEFT_ID}`}
        className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          const box = event.currentTarget;
          if (!pasteOnOneLine(box, event.clipboardData.getData('text'))) return;
          event.preventDefault();
          box.dispatchEvent(new Event('input', { bubbles: true }));
        }}
      />
      <div className="mt-1 flex flex-wrap justify-between gap-x-4 text-xs text-muted">
        <p id={HELP_ID}>{t('publicApp.fighterProfile.bigScreenTextHelp')}</p>
        <p id={LEFT_ID} className="tabular-nums">
          {t('publicApp.fighterProfile.charactersLeft', {
            count: PRESENTATION_TEXT_MAX - value.length,
          })}
        </p>
      </div>
    </div>
  );
}
