'use client';

import { useI18n } from '@myclash/next-i18n/client';

/**
 * The rule-8 notice of a team (CLAUDE.md rule 8; ADR-016; slice 1c-2a, call 9). When a seat has
 * no name, or a named member has no MyClash profile, the one checker cannot stop that Fighter
 * being booked to referee while the team fights. The screens that assign referees say so. Every
 * screen shows it from `uncheckedTeam` (the API) or a team's `unchecked` flag, or when the team
 * list is not read.
 *
 * A note, not a verdict: it blocks nothing, and it is not a fourth level beside Impossible,
 * Discouraged and Fine. So it takes the info ink, not the danger or warning one.
 */
export function UncheckedFightersNotice({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <p
      role="note"
      className={[
        'border border-info/30 bg-info/10 text-info',
        compact ? 'rounded-md px-2 py-1 text-xs' : 'rounded-xl px-4 py-3 text-sm',
      ].join(' ')}
    >
      {t('organizer.refereesPage.uncheckedFighters')}
    </p>
  );
}
