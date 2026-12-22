import { teamRuleFindingText } from '@myclash/types/team-rule-text';
import type { TeamComposition, TeamRuleFinding } from '@myclash/types/team-rules';
import type { TeamMemberWire } from '@myclash/types/team-view';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The chip of each verdict (slice 7a, Call 8): never rule 8's "MyClash cannot check…" words. */
export const VERDICT_WORD: Record<TeamComposition['verdict'], string> = {
  meets: 'organizer.teams.composition.meets',
  incomplete: 'organizer.teams.composition.incomplete',
  breaks: 'organizer.teams.composition.breaks',
  missing: 'organizer.teams.composition.missing',
  accepted: 'organizer.teams.composition.accepted',
};

/**
 * One finding of the API, in one sentence (`teamRuleFindingText`). The members it names are named from the
 * team's own roster (`members`, the same answer), in roster order, never by an id. Every screen of the
 * Teams tab that words a finding calls it.
 */
export function findingLine(
  finding: TeamRuleFinding,
  members: readonly TeamMemberWire[],
  t: Translate,
): string {
  const named = new Set(finding.personIds);
  const names = members
    .filter((member) => named.has(member.personId))
    .map((member) => member.name)
    .join(', ');
  return teamRuleFindingText(t, finding, names);
}
