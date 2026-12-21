'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { nameOrUnknown } from '@myclash/ui';
import type { RoleHolders } from './role-holders';

const MIXED = '__mixed__';

/**
 * The referee of one role, on one bout or on the whole Pool: a pick replaces everybody who holds the
 * role there. Two people in one role (two assessors) are shown together, as one option of their own:
 * the list used to show the first of them only.
 */
export function RoleRefereeSelect({
  held,
  options,
  disabled,
  onPick,
}: {
  held: RoleHolders | 'mixed';
  options: ReadonlyArray<{ personId: string; displayName: string }>;
  disabled: boolean;
  onPick: (refereeId: string | null) => void;
}) {
  const { t } = useI18n();
  const value = held === 'mixed' ? MIXED : held.value;
  return (
    <select
      value={value}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw !== value) onPick(raw || null);
      }}
      disabled={disabled}
      className="w-full rounded-md border border-border bg-surface px-2 py-1 text-xs"
    >
      {held === 'mixed' && <option value={MIXED}>{t('organizer.pools.matches.mixed')}</option>}
      {held !== 'mixed' && held.names.length > 1 && (
        <option value={held.value}>
          {held.names.map((name) => nameOrUnknown(name, 'referee', t)).join(', ')}
        </option>
      )}
      <option value="">{t('common.none')}</option>
      {options.map((r) => (
        <option key={r.personId} value={r.personId}>
          {nameOrUnknown(r.displayName, 'referee', t)}
        </option>
      ))}
    </select>
  );
}
