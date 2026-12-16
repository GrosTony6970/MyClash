'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { formatUses } from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';
import { FormatFields } from '../../_shared/FormatFields';
import { PhaseVenuePicks } from '../../_shared/PhaseVenuePicks';
import { usePhaseVenues } from '../../_shared/usePhaseVenues';
import { useDirtyReport } from '../../_shared/useSavedSnapshot';
import { useTournamentFormat } from '../../_shared/useTournamentFormat';
import { StepNav, StepTitle, type StepProps } from './StepNav';

const apiUrl = getPublicApiUrl();

/**
 * Step 2, the settings Format tab's fields: the format's card (S3; "Resume setup" opens on the
 * stored one) and its parts, then where each phase the format uses runs. Next saves the format,
 * then the venues, each when it changed, then records the step; it
 * stops at the first refusal, and what was saved before it stays. A step that cannot be recorded
 * keeps them saved: the next Next sends the step alone.
 */
export function Step2Format({
  tournamentId,
  eventId,
  onBack,
  onNext,
  readOnly,
  ...report
}: StepProps & {
  tournamentId: string;
  eventId: string;
  onBack: () => void;
  onNext: () => void;
}) {
  const { t } = useI18n();
  const phases = usePhaseVenues(tournamentId, eventId);
  const format = useTournamentFormat(tournamentId);
  const rounds = format.team ? 1 : format.format.poolRounds;
  const { recording, record } = useRecordStep(tournamentId, onNext);
  const busy = phases.saving || format.saving || recording;
  useDirtyReport(phases.dirty || format.dirty, report.onDirtyChange);
  useDirtyReport(busy, report.onBusyChange);

  async function next() {
    if (!(await format.save())) return;
    if (phases.dirty && !(await phases.save(rounds))) return;
    await record();
  }

  return (
    <div className="space-y-4">
      <StepTitle>{t('organizer.tournaments.settings.tabs.format')}</StepTitle>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <FormatFields format={format} />
        <p className="text-sm text-muted">{t('organizer.tournaments.venuesEditor.help')}</p>
        <PhaseVenuePicks phases={phases} uses={formatUses(format.format)} rounds={rounds} />
      </fieldset>
      <StepNav
        onBack={onBack}
        onNext={() => void next()}
        nextLabel={t('actions.next')}
        busy={busy}
        held={phases.status === 'loading' || format.status === 'loading'}
        readOnly={readOnly}
      />
    </div>
  );
}

/** Records the step, then goes on; a refusal is said and the step stays. */
function useRecordStep(tournamentId: string, onNext: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const [recording, setRecording] = useState(false);
  async function record() {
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
  return { recording, record };
}
