'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { AssistantDraft } from './assistant-draft';

/**
 * The team rules line of a draft that generates a team Tournament's Pools or bracket (slice 7a
 * T14, Call 25): the assistant page and the chat's proposal card show it, beside the rule-8
 * notice. The API decides which teams it names (`teamsBreakingRules`):
 *
 * - names → "Teams that break a team rule or miss data: …";
 * - null → "Team rules could not be checked" (the rules or the teams could not be read: never silence);
 * - `[]` (no team breaks a rule, or the Tournament holds none) or no flag → nothing.
 *
 * It blocks nothing: Apply and Confirm stay.
 */
export function DraftTeamRulesLine({
  teamsBreakingRules,
  compact = false,
}: Pick<AssistantDraft, 'teamsBreakingRules'> & { compact?: boolean }) {
  const { t } = useI18n();
  if (teamsBreakingRules === undefined || teamsBreakingRules?.length === 0) return null;
  return (
    <p
      role="status"
      className={[
        'rounded-md border border-warning/30 bg-warning/10 text-foreground',
        // Compact on the chat card, whose blocks each open with their own top margin.
        compact ? 'mt-2 px-2 py-1 text-xs' : 'px-4 py-3 text-sm',
      ].join(' ')}
    >
      {teamsBreakingRules === null
        ? t('organizer.teams.rules.notChecked')
        : t('organizer.teams.composition.draftLine', { names: teamsBreakingRules.join(', ') })}
    </p>
  );
}
