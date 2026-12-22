import { TEAM_RULE_BOUNDS, type TeamRuleFinding } from './team-rules';

/**
 * One finding of the team rules in one sentence (slice 7a, Calls 8 and 20), for every screen that says one
 * and for Claude: the Teams tab, a draft of teams, and the API's MCP tools. The API judges; this words the
 * finding's kind, reason and numbers. A size rule with one bound says the other as its limit
 * (`TEAM_RULE_BOUNDS.size`, as Call 39 does).
 *
 * `names`: the members the finding names, as the caller shows them. A women finding may come with nobody
 * (ruling 1080): who has no known gender is then not said, only that somebody has none.
 *
 * Whole literal keys, for the i18n sweep. The translator is a parameter: this package has no i18n
 * dependency. A subpath: no page loads it through the package root.
 */
export function teamRuleFindingText(
  t: (key: string, values?: Record<string, string | number>) => string,
  finding: Pick<TeamRuleFinding, 'kind' | 'numbers' | 'reason'>,
  names: string,
): string {
  const { numbers } = finding;
  if (finding.reason === 'no_weapon') return t('organizer.teams.composition.noWeapon');
  if (finding.reason === 'rating_not_taken') {
    return t('organizer.teams.composition.ratingNotTaken', { names });
  }
  if (finding.reason === 'gender_unknown') {
    return names === ''
      ? t('organizer.teams.composition.womenUnknown', numbers)
      : t('organizer.teams.composition.genderUnknown', { names });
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
