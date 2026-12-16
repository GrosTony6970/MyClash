'use client';

import { useI18n, type Translator } from '@myclash/next-i18n/client';
import type { TournamentWarning } from '@myclash/types';

/** Each note's sentence, its key written whole so the i18n sweep sees it. */
function noteOf(warning: TournamentWarning, t: Translator): string {
  const values = { tournament: warning.tournamentName };
  switch (warning.code) {
    case 'too_few_entrants':
      return t('organizer.schedulePage.planner.tournamentWarning.tooFewEntrants', values);
    case 'format_damaged':
      return t('organizer.schedulePage.planner.tournamentWarning.formatDamaged', values);
  }
}

/**
 * What Suggest could not estimate (S4, ruling 74), one line a Tournament: its format is damaged,
 * or it has fewer than two to count and nothing drawn. Shown above the blocks after a Suggest;
 * nothing when there is none.
 */
export function SuggestNotes({ warnings }: { warnings: TournamentWarning[] }) {
  const { t } = useI18n();
  if (warnings.length === 0) return null;
  return (
    <ul className="bg-warning/10 border border-warning/30 text-warning rounded-lg px-4 py-3 text-sm mb-4 space-y-1">
      {warnings.map((warning) => (
        <li key={`${warning.code}-${warning.tournamentId}`} role="status">
          {noteOf(warning, t)}
        </li>
      ))}
    </ul>
  );
}
