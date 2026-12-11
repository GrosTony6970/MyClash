'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { Button, Modal } from '@myclash/ui';
import type { TeamOutStatus } from '@myclash/types/team-out';
import { TEAM_OUT_WORD } from './TeamOutBadge';

/** The two words of ruling 1341, the badge's own, Withdrawn first (checked when the dialog opens). */
const CHOICES = Object.entries(TEAM_OUT_WORD) as Array<[TeamOutStatus, string]>;

/**
 * "Take out" asked first (Calls 84, 85): what it does to the team's Matches, and the word the team
 * is shown with. `busy` while the press is sent: one press at a time, and no close until it answers.
 */
export function TeamOutDialog(props: {
  name: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (outStatus: TeamOutStatus) => void;
}) {
  const { name, busy, onCancel, onConfirm } = props;
  const { t } = useI18n();
  const [outStatus, setOutStatus] = useState<TeamOutStatus>('withdrawn');
  return (
    <Modal
      open
      onClose={onCancel}
      busy={busy}
      size="md"
      title={t('organizer.teams.out.title', { name })}
      description={t('organizer.teams.out.body')}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            {t('actions.cancel')}
          </Button>
          <Button variant="danger" onClick={() => onConfirm(outStatus)} disabled={busy}>
            {t('organizer.teams.out.confirm')}
          </Button>
        </>
      }
    >
      <fieldset className="space-y-1.5 text-sm text-foreground">
        <legend className="mb-1 font-semibold">{t('organizer.teams.out.legend')}</legend>
        {CHOICES.map(([value, labelKey]) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name="team-out-status"
              value={value}
              checked={outStatus === value}
              onChange={() => setOutStatus(value)}
            />
            {t(labelKey)}
          </label>
        ))}
      </fieldset>
    </Modal>
  );
}
