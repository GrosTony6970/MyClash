/**
 * The API's Zod schema of a team rules list and the lenient reader on both sides of the wire,
 * `teamRulesOf`, held together (slice 7a, Call 9); the bounds and the order check read from their
 * one owner in `@myclash/types/team-rules` (Call 40). Story: Marc's settings form runs
 * `teamRuleIssuesOf` before the save; a list the form lets through is a list the API takes, and a
 * list the API stored is a list every screen reads back the same.
 */
import {
  TEAM_RULE_BOUNDS,
  teamRuleIssuesOf,
  teamRulesOf,
  type TeamRule,
} from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { teamRulesSchema } from './team-rules.schema';

const ALL_KINDS: TeamRule[] = [
  { kind: 'size', min: 3, max: 4 },
  { kind: 'reserves', max: 2 },
  { kind: 'club_same', min: 2 },
  { kind: 'club_mixed', max: 3 },
  { kind: 'women', min: 1 },
  { kind: 'member_rating', min: 1000, max: 1800, unratedAs: 1200 },
  { kind: 'team_rating_total', max: 6000, unratedAs: 1200 },
];

describe('what Zod takes, the reader reads the same (Call 9)', () => {
  it.each<[string, unknown[]]>([
    ['no rule', []],
    ['all seven kinds', ALL_KINDS],
    ['a size with only a floor', [{ kind: 'size', min: 2 }]],
    ['a rating range with only a ceiling', [{ kind: 'member_rating', max: 1700, unratedAs: 0 }]],
  ])('%s', (_, list) => {
    const parsed = teamRulesSchema.parse(list);
    expect(teamRulesOf(list)).toEqual(parsed);
    expect(parsed).toEqual(list);
  });
});

describe('what the reader refuses, Zod refuses too (Call 9)', () => {
  it.each<[string, unknown]>([
    ['an unknown kind', [{ kind: 'age', min: 1 }]],
    ['a women rule with no floor', [{ kind: 'women' }]],
    [
      'two women rules',
      [
        { kind: 'women', min: 1 },
        { kind: 'women', min: 2 },
      ],
    ],
    ['a fraction', [{ kind: 'reserves', max: 1.5 }]],
    [
      'two rules of one kind',
      [
        { kind: 'reserves', max: 1 },
        { kind: 'reserves', max: 2 },
      ],
    ],
    ['a stray key', [{ kind: 'reserves', max: 1, min: 0 }]],
    ['a required number left out', [{ kind: 'team_rating_total', max: 4000 }]],
    ['no list', { kind: 'reserves', max: 1 }],
  ])('%s', (_, value) => {
    expect(teamRulesOf(value)).toBeNull();
    expect(teamRulesSchema.safeParse(value).success).toBe(false);
  });
});

/**
 * For each entry of the bounds, the rules whose numbers it bounds, every such number set to
 * `value`. A bound added with no entry here does not compile.
 */
const RULES_AT: Record<
  Exclude<keyof typeof TEAM_RULE_BOUNDS, 'rules'>,
  (value: number) => TeamRule[]
> = {
  size: (value) => [{ kind: 'size', min: value, max: value }],
  reserves: (value) => [{ kind: 'reserves', max: value }],
  clubCount: (value) => [
    { kind: 'club_same', min: value },
    { kind: 'club_mixed', max: value },
  ],
  women: (value) => [{ kind: 'women', min: value }],
  memberRating: (value) => [{ kind: 'member_rating', min: value, max: value, unratedAs: 1000 }],
  teamTotal: (value) => [{ kind: 'team_rating_total', max: value, unratedAs: 1000 }],
  unratedAs: (value) => [
    { kind: 'member_rating', max: 1000, unratedAs: value },
    { kind: 'team_rating_total', max: 1000, unratedAs: value },
  ],
};

describe('the bounds have one owner (Call 40)', () => {
  const cases = Object.entries(RULES_AT).flatMap(([name, rulesAt]) => {
    const { min, max } = TEAM_RULE_BOUNDS[name as keyof typeof RULES_AT];
    return [
      { name, at: min, past: min - 1, rulesAt },
      { name, at: max, past: max + 1, rulesAt },
    ];
  });

  it.each(cases)('$name: $at is taken, $past is refused by both', ({ at, past, rulesAt }) => {
    expect(teamRulesSchema.safeParse(rulesAt(at)).success).toBe(true);
    expect(teamRuleIssuesOf(rulesAt(at))).toEqual([]);
    expect(teamRulesSchema.safeParse(rulesAt(past)).success).toBe(false);
    const issues = teamRuleIssuesOf(rulesAt(past));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((found) => found.issue === 'range')).toBe(true);
  });

  it('a list of as many rules as the bound allows is taken', () => {
    expect(ALL_KINDS).toHaveLength(TEAM_RULE_BOUNDS.rules.max);
    expect(teamRulesSchema.safeParse(ALL_KINDS).success).toBe(true);
  });

  it('"Au moins 4, au plus 3" in Team size: both refuse it, as an order issue', () => {
    const list: TeamRule[] = [{ kind: 'size', min: 4, max: 3 }];
    expect(teamRuleIssuesOf(list).map((found) => found.issue)).toEqual(['order']);
    const result = teamRulesSchema.safeParse(list);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual(['order']);
  });

  it('a rating range with neither bound: both refuse it, as no bound set', () => {
    const list: TeamRule[] = [{ kind: 'member_rating', unratedAs: 1200 }];
    expect(teamRuleIssuesOf(list).map((found) => found.issue)).toEqual(['none_set']);
    expect(teamRulesSchema.safeParse(list).error?.issues.map((issue) => issue.message)).toEqual([
      'none_set',
    ]);
  });
});
