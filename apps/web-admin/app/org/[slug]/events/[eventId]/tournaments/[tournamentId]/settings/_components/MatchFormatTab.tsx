'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { MATCH_FORMAT_FORM } from '../../../_shared/match-format-form';
import { MatchRulesFields, matchRulesHeld } from '../../../_shared/MatchRulesFields';
import { RulesFormState } from '../../../_shared/RulesFormState';
import { useTabRules } from './useTabRules';
import type { TabProps } from './tab-props';

/**
 * The match format in force (`effectiveRules`), and a Save of only what the organiser changed
 * (operator rulings 43, 46). The fields are the shared Match rules form; this tab owns its
 * heading, its Save and the audit dialog.
 */
export function MatchFormatTab({ tournamentId, readOnly, readOnlyWhy, ...props }: TabProps) {
  const { t } = useI18n();
  const rules = useTabRules(tournamentId, MATCH_FORMAT_FORM, props);

  return (
    <div className="space-y-4">
      <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
        {t('organizer.tournaments.settings.tabs.matchRules')}
      </h2>
      <p className="text-xs text-muted">{t('admin.orgTournaments.matchFormatHint')}</p>
      {rules.form ? (
        <>
          <MatchRulesFields rules={rules} tournamentId={tournamentId} />
          <button
            type="button"
            onClick={() => void rules.saveTab()}
            disabled={rules.saving || readOnly || matchRulesHeld(rules)}
            title={readOnlyWhy}
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
          >
            {rules.saving ? t('common.saving') : t('organizer.tournaments.settings.save')}
          </button>
          {rules.auditDialog}
        </>
      ) : (
        <RulesFormState status={rules.status} onRetry={rules.reload} />
      )}
    </div>
  );
}
