'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { PhaseVenuePicks } from '../../_shared/PhaseVenuePicks';
import { usePhaseVenues } from '../../_shared/usePhaseVenues';
import { useDirtyReport } from '../../_shared/useSavedSnapshot';
import { StepNav, StepTitle } from './StepNav';

const apiUrl = getPublicApiUrl();

/**
 * Step 2, where each phase runs: the venue picks of the settings Format tab. Next saves them when
 * one changed (they used to be lost unless their own Save was pressed), then records the step. A
 * step that cannot be recorded keeps the venues saved: the next Next sends the step alone.
 */
export function Step2Format({
  tournamentId,
  eventId,
  onBack,
  onNext,
  readOnly,
  onDirtyChange,
}: {
  tournamentId: string;
  eventId: string;
  onBack: () => void;
  onNext: () => void;
  readOnly: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const phases = usePhaseVenues(tournamentId, eventId);
  useDirtyReport(phases.dirty, onDirtyChange);
  const [recording, setRecording] = useState(false);

  async function next() {
    if (phases.dirty && !(await phases.save())) return;
    setRecording(true);
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
      method: 'PATCH',
      body: { wizardStep: 2 },
    });
    setRecording(false);
    if (r.ok) return onNext();
    const message = failureMessage(r, t, t('admin.common.saveFailed'));
    if (message) toast.error(message);
  }

  return (
    <div className="space-y-4">
      <StepTitle>{t('organizer.tournaments.settings.tabs.format')}</StepTitle>
      <p className="text-sm text-muted">{t('organizer.tournaments.venuesEditor.help')}</p>
      <PhaseVenuePicks phases={phases} />
      <StepNav
        onBack={onBack}
        onNext={() => void next()}
        nextLabel={t('actions.next')}
        busy={phases.saving || recording}
        held={phases.status === 'loading'}
        readOnly={readOnly}
      />
    </div>
  );
}
