'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { ReadFailed } from '@/components/ReadFailed';
import type { useRulesetChoices } from './useRulesetChoices';

/** Above the two pickers when a list of rulesets did not come: one she looks for may be missing. */
export function RulesetsUnread({ choices }: { choices: ReturnType<typeof useRulesetChoices> }) {
  const { t } = useI18n();
  if (!choices.incomplete) return null;
  return (
    <ReadFailed
      message={t('organizer.tournaments.wizard.rulesetsUnread')}
      onRetry={choices.retry}
    />
  );
}
