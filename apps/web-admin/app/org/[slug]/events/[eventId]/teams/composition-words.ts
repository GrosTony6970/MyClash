import {
  TEAM_RULE_BOUNDS,
  type TeamComposition,
  type TeamRuleFinding,
} from '@myclash/types/team-rules';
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
 * One finding of the API, in one sentence (slice 7a, Calls 8 and 20). The web never judges: it
 * words the finding's kind, reason and numbers. The members it names are named from the team's
 * own roster (`members`, the same answer), in roster order, never by an id. A size rule with one
 * bound says the other as its limit (`TEAM_RULE_BOUNDS.size`, as Call 39 does). The one owner of
 * these words on the web: every screen that words a finding calls it.
 */
export function findingLine(
  finding: TeamRuleFinding,
  members: readonly TeamMemberWire[],
  t: Translate,
): string {
  const { numbers } = finding;
  const named = new Set(finding.personIds);
  const names = members
    .filter((member) => named.has(member.personId))
    .map((member) => member.name)
    .join(', ');
  if (finding.reason === 'no_weapon') return t('organizer.teams.composition.noWeapon');
  if (finding.reason === 'rating_not_taken') {
    return t('organizer.teams.composition.ratingNotTaken', { names });
  }
  if (finding.reason === 'gender_unknown') {
    return t('organizer.teams.composition.genderUnknown', { names });
  }
  switch (finding.kind) {
    case 'size':
      return t('organizer.teams.composition.size', { ...TEAM_RULE_BOUNDS.size, ...numbers });
    case 'reserves':
      return t('organizer.teams.composition.reserves', numbers);
    case 'club_same':
      return t('organizer.teams.composition.clubSame', numbers);
    case 'club_mixed':
      return t('organizer.teams.composition.clubMixed', numbers);
    case 'women':
      return t('organizer.teams.composition.women', numbers);
    case 'member_rating':
      // The judge sends the bounds the members crossed: `max` above, `min` below, both for both.
      if ('min' in numbers && 'max' in numbers) {
        return t('organizer.teams.composition.memberOutside', { ...numbers, names });
      }
      return 'max' in numbers
        ? t('organizer.teams.composition.memberAbove', { ...numbers, names })
        : t('organizer.teams.composition.memberBelow', { ...numbers, names });
    case 'team_rating_total':
      // The cap adds the ratings taken when each member was named, not today's (C13).
      return `${t('organizer.teams.composition.total', numbers)} ${t('organizer.teams.composition.ratingsWhenNamed')}`;
  }
}
