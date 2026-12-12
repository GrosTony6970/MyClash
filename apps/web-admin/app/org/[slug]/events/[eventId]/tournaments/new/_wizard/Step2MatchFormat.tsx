'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { useToast } from '@myclash/ui';
import { MATCH_FORMAT_FORM } from '../../_shared/match-format-form';
import { MatchRulesFields, matchRulesHeld } from '../../_shared/MatchRulesFields';
import { RulesFormState } from '../../_shared/RulesFormState';
import { useEffectiveRules } from '../../_shared/useEffectiveRules';
import { RulesChangeElsewhere } from './RulesChangeElsewhere';

/**
 * The match format in force (`effectiveRules`), and a Next that sends only what the organiser
 * changed, with the step (operator rulings 43, 46): an untouched Next sends `{ wizardStep: 2 }`.
 * The fields are the shared Match rules form; this step owns its heading and its way on.
 */
export function Step2MatchFormat({
  tournamentId,
  onNext,
  onBack,
  readOnly,
}: {
  tournamentId: string;
  onNext: () => void;
  onBack: () => void;
  /** The Event is archived: the server refuses the step's save, so its button is closed. */
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const rules = useEffectiveRules(tournamentId, MATCH_FORMAT_FORM);
  const heading = (
    <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
      {t('organizer.tournaments.wizard.matchFormat')}
    </h2>
  );
  if (!rules.form) {
    // The step indicator above stays the way out (Back, or another step).
    return (
      <div className="space-y-4">
        {heading}
        <RulesFormState status={rules.status} onRetry={rules.reload} />
      </div>
    );
  }

  async function saveAndAdvance() {
    // Recorded, not inferred: the step is sent with whatever changed, alone when nothing did.
    if ((await rules.save({ wizardStep: 2 })) !== 'saved') return;
    toast.success(t('organizer.tournaments.settings.saved'));
    window.history.replaceState(null, '', `${window.location.pathname}?id=${tournamentId}&step=3`);
    onNext();
  }

  return (
    <div className="space-y-4">
      {heading}
      <MatchRulesFields rules={rules} tournamentId={tournamentId} />
      {rules.needsAudit && <RulesChangeElsewhere tournamentId={tournamentId} tab="match-format" />}
      <div className="flex justify-between mt-6">
        <button
          type="button"
          onClick={onBack}
          className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background"
        >
          {t('actions.back')}
        </button>
        <button
          type="button"
          onClick={() => void saveAndAdvance()}
          // A save the API or the scoring would refuse waits, and the form says why in place.
          disabled={rules.saving || readOnly || matchRulesHeld(rules)}
          title={readOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
          className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
        >
          {rules.saving ? t('common.saving') : t('actions.next')}
        </button>
      </div>
    </div>
  );
}
