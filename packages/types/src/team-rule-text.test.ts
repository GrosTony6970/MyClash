import { describe, expect, it } from 'vitest';
import { teamRuleFindingText } from './team-rule-text';
import { TEAM_RULE_KINDS } from './team-rules';

/** The key and its values, as a translator gets them: the words are the dictionary's. */
const t = (key: string, values: object = {}) =>
  `${key.replace('organizer.teams.composition.', '')} ${JSON.stringify(values)}`;

describe('a finding of the team rules in words', () => {
  it('has a sentence for each kind, with its numbers', () => {
    const lines = TEAM_RULE_KINDS.map((kind) =>
      teamRuleFindingText(t, { kind, numbers: { max: 3 }, reason: null }, 'Anna'),
    );
    expect(lines).toEqual([
      'size {"min":1,"max":3}',
      'reserves {"max":3}',
      'clubSame {"max":3}',
      'clubMixed {"max":3}',
      'women {"max":3}',
      'memberAbove {"max":3,"names":"Anna"}',
      'total {"max":3} ratingsWhenNamed {}',
    ]);
  });

  it('a gender not known names who, or says that somebody has none', () => {
    const women = {
      kind: 'women',
      numbers: { count: 0, min: 1 },
      reason: 'gender_unknown',
    } as const;
    expect(teamRuleFindingText(t, women, 'Anna')).toBe('genderUnknown {"names":"Anna"}');
    expect(teamRuleFindingText(t, women, '')).toBe('womenUnknown {"count":0,"min":1}');
  });
});
