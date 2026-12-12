'use client';

import type { ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { EntrantKind } from './entrant-kind';

interface CapacityFieldsProps {
  kind: EntrantKind;
  /** The fields' text: blank is no cap. */
  maxParticipants: string;
  maxWaitlist: string;
  onMaxParticipants: (text: string) => void;
  onMaxWaitlist: (text: string) => void;
}

/**
 * A Tournament's capacity caps, the same in the wizard's first step and the settings Tournament
 * tab. Blank is no cap. A team Tournament caps its teams (`max_participants` counted over teams) and
 * has no waitlist: the waitlist field is not drawn, and the saves do not send it (`bodyForKind`).
 */
export function CapacityFields(props: CapacityFieldsProps) {
  const { kind, maxParticipants, maxWaitlist, onMaxParticipants, onMaxWaitlist } = props;
  const { t } = useI18n();
  const team = kind === 'team';
  return (
    <div className="grid grid-cols-2 gap-3">
      <CapField
        label={
          team
            ? t('organizer.tournaments.kind.maxTeams')
            : t('admin.orgTournaments.maxParticipants')
        }
        help={
          team
            ? t('organizer.tournaments.kind.maxTeamsHelp')
            : t('admin.orgTournaments.maxParticipantsHelp')
        }
        min={1}
        value={maxParticipants}
        onChange={onMaxParticipants}
      />
      {!team && (
        <CapField
          label={t('admin.orgTournaments.maxWaitlist')}
          help={t('admin.orgTournaments.maxWaitlistHelp')}
          min={0}
          value={maxWaitlist}
          onChange={onMaxWaitlist}
        >
          {Number(maxWaitlist) > 0 && !maxParticipants && (
            <p className="mt-1 text-xs text-warning">
              {t('admin.orgTournaments.waitlistNeedsCap')}
            </p>
          )}
        </CapField>
      )}
    </div>
  );
}

/** One cap, its help under it; `children` is a warning about its value. */
function CapField({
  label,
  help,
  min,
  value,
  onChange,
  children,
}: {
  label: string;
  help: string;
  min: number;
  value: string;
  onChange: (text: string) => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div>
      <label className="block">
        <span className="block text-xs font-medium text-foreground-secondary mb-1">{label}</span>
        <input
          aria-label={label}
          type="number"
          min={min}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('admin.orgTournaments.noCap')}
          className="w-full rounded-md border border-border px-3 py-2 text-sm"
        />
      </label>
      <p className="mt-1 text-xs text-muted">{help}</p>
      {children}
    </div>
  );
}
