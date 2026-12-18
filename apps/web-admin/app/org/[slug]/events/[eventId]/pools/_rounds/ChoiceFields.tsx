'use client';

import { useId } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { DrawChoices } from './round-actions';

/**
 * "New Pools (•) Balanced ( ) By strength ( ) At random" (rulings 1428, 1429), and the boxes that
 * keep entrants apart. A team Tournament has no club box: a team has no club (ruling 1433); its
 * draw sends `keepClubsApart: false` (`RoundPanel`).
 */
export function ChoiceFields({
  choices,
  team,
  onChange,
}: {
  choices: DrawChoices;
  team: boolean;
  onChange: (choices: DrawChoices) => void;
}) {
  const { t } = useI18n();
  const name = useId();
  const ways: Array<[DrawChoices['how'], string]> = [
    ['balanced', t('organizer.pools.rounds.balanced')],
    ['by-strength', t('organizer.pools.rounds.byStrength')],
    ['random', t('organizer.pools.rounds.random')],
  ];
  const box = (key: 'keepMetApart' | 'keepClubsApart', label: string) => (
    <Box
      label={label}
      checked={choices[key]}
      onChange={(checked) => onChange({ ...choices, [key]: checked })}
    />
  );
  return (
    <fieldset className="space-y-2 border-t border-border pt-4">
      <legend className="text-xs font-semibold uppercase tracking-wider text-muted">
        {t('organizer.pools.rounds.how')}
      </legend>
      {ways.map(([how, label]) => (
        <label key={how} className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="radio"
            name={name}
            checked={choices.how === how}
            onChange={() => onChange({ ...choices, how })}
            className="accent-accent"
          />
          {label}
        </label>
      ))}
      {box(
        'keepMetApart',
        team
          ? t('organizer.pools.rounds.keepMetApartTeams')
          : t('organizer.pools.rounds.keepMetApart'),
      )}
      {!team && box('keepClubsApart', t('organizer.pools.rounds.keepClubsApart'))}
    </fieldset>
  );
}

/** One box of the draw: its words, then the box. */
function Box({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-sm text-foreground-secondary">
      {label}
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
