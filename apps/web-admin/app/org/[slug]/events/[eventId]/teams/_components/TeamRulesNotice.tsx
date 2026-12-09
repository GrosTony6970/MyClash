'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { teamRulesLineOf, type TeamListRead } from '../breaking-teams';

/**
 * The Generate banner of a team Tournament (slice 7a T13, Call 23): on the Pools page and the
 * bracket page, it names the teams that break a team rule or miss data. It blocks nothing:
 * Generate is unchanged. One owner for both pages. What it says is `teamRulesLineOf`'s answer
 * (`rules`: the chosen Tournament's stored `team_rules`; `list`: `useTeamList`'s answer).
 *
 * THE RACE, named: the rules come from the page's Tournament list, read once; the team list is
 * read after it. A rule saved in another tab in between is not seen until the page is read again:
 * the Tournament read of the page wins.
 */
export function TeamRulesNotice({ rules, list }: { rules: unknown; list: TeamListRead }) {
  const { t } = useI18n();
  const said = teamRulesLineOf(rules, list);
  if (said === null) return null;
  return (
    <p
      role="status"
      className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-foreground"
    >
      {said === 'notChecked'
        ? t('organizer.teams.rules.notChecked')
        : t('organizer.teams.composition.notice', { names: said.join(', ') })}
    </p>
  );
}
