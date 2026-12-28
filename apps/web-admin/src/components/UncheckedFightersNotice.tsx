'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';

/**
 * The rule-8 notice (CLAUDE.md rule 8; ADR-016; slice 1c-2a, call 9). When a team's seat has no
 * name, or a Fighter has no MyClash profile, the one checker cannot stop that person being booked to
 * referee while they fight. The screens that assign referees say so: from a unit's
 * `uncheckedFighters` (the API), a team's `unchecked` flag, or when the team list is not read.
 *
 * A note, not a verdict: it blocks nothing, and it is not a fourth level beside Impossible,
 * Discouraged and Fine. So it takes the info ink, not the danger or warning one.
 */
export function UncheckedFightersNotice({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return <Note compact={compact}>{t('organizer.refereesPage.uncheckedFighters')}</Note>;
}

/**
 * The same note for the Workshop instructors with no MyClash profile (the board's
 * `uncheckedInstructors`): nothing stops one being booked to referee while they teach.
 */
export function UncheckedInstructorsNotice({ names }: { names: readonly string[] | undefined }) {
  const { t } = useI18n();
  if (!names?.length) return null;
  return (
    <Note compact>
      {t('organizer.refereesPage.uncheckedInstructors', { names: names.join(', ') })}
    </Note>
  );
}

function Note({ compact, children }: { compact: boolean; children: ReactNode }) {
  return (
    <p
      role="note"
      className={[
        'border border-info/30 bg-info/10 text-info',
        compact ? 'rounded-md px-2 py-1 text-xs' : 'rounded-xl px-4 py-3 text-sm',
      ].join(' ')}
    >
      {children}
    </p>
  );
}
