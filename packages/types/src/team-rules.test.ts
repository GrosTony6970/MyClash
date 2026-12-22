import { describe, expect, it } from 'vitest';
import {
  CONTACT_RULE_KINDS,
  TEAM_RULE_KINDS,
  acceptableKindsFor,
  breakingVerdictOf,
  holdsRatingRule,
  isContactRuleKind,
  shownFindingOf,
  teamRuleIssuesOf,
  teamRuleNumbersOf,
  teamRulesOf,
  type TeamComposition,
  type TeamRule,
} from './team-rules';

/** One rule of each kind, in the order of `TEAM_RULE_KINDS`. */
const ALL_KINDS: TeamRule[] = [
  { kind: 'size', min: 3, max: 4 },
  { kind: 'reserves', max: 1 },
  { kind: 'club_same', min: 2 },
  { kind: 'club_mixed', max: 3 },
  { kind: 'women', min: 1 },
  { kind: 'member_rating', min: 1000, max: 1800, unratedAs: 1200 },
  { kind: 'team_rating_total', max: 6000, unratedAs: 1200 },
];

describe('teamRulesOf, the lenient reader (Call 10)', () => {
  it('reads no rule as no rule', () => {
    expect(teamRulesOf([])).toEqual([]);
  });

  it('reads a list of all seven kinds as it is, the women rule among them (slice 7b)', () => {
    expect(ALL_KINDS.map((rule) => rule.kind)).toEqual([...TEAM_RULE_KINDS]);
    expect(teamRulesOf(ALL_KINDS)).toEqual(ALL_KINDS);
  });

  it('reads a size or rating range with one bound, as stored', () => {
    const rules = [
      { kind: 'size', max: 4 },
      { kind: 'member_rating', min: 900, unratedAs: 1000 },
    ];
    expect(teamRulesOf(rules)).toEqual(rules);
  });

  it('reads a size rule with no bound as stored: the check, not the reader, says none is set', () => {
    expect(teamRulesOf([{ kind: 'size' }])).toEqual([{ kind: 'size' }]);
  });

  it.each([
    ['null', null],
    ['an object', {}],
    ['a string', 'x'],
    ['an unknown kind', [{ kind: 'age', min: 1 }]],
    ['a women rule with no floor', [{ kind: 'women' }]],
    [
      'two women rules',
      [
        { kind: 'women', min: 1 },
        { kind: 'women', min: 2 },
      ],
    ],
    ['a kind named after an object key', [{ kind: 'toString' }]],
    ['a number that is not whole', [{ kind: 'size', min: 2.5 }]],
    ['a number in a string', [{ kind: 'reserves', max: '1' }]],
    [
      'two rules of one kind',
      [
        { kind: 'reserves', max: 1 },
        { kind: 'reserves', max: 2 },
      ],
    ],
    ['a missing number', [{ kind: 'reserves' }]],
    ['a key of another kind', [{ kind: 'reserves', max: 1, min: 0 }]],
    ['an entry that is not an object', [3]],
  ])('cannot read %s: null, never "no rule"', (_label, value) => {
    expect(teamRulesOf(value)).toBeNull();
  });
});

describe('holdsRatingRule', () => {
  it('is true for a member rating range and a total cap only', () => {
    const ratingKinds = ALL_KINDS.filter((rule) => holdsRatingRule([rule])).map(
      (rule) => rule.kind,
    );
    expect(ratingKinds).toEqual(['member_rating', 'team_rating_total']);
    expect(holdsRatingRule(ALL_KINDS)).toBe(true);
    expect(holdsRatingRule([])).toBe(false);
  });
});

describe('acceptableKindsFor (Call 36)', () => {
  it('leaves size out while the team can still change its size, in order', () => {
    expect(acceptableKindsFor(false)).toEqual([
      'reserves',
      'club_same',
      'club_mixed',
      'women',
      'member_rating',
      'team_rating_total',
    ]);
  });

  it('is the whole kinds list once the size is locked by a started bout', () => {
    expect(acceptableKindsFor(true)).toBe(TEAM_RULE_KINDS);
  });
});

describe('teamRuleIssuesOf, the one check of the numbers (Call 40)', () => {
  it('finds "at least" above "at most": Marc\'s co-organiser types 4, then 3', () => {
    expect(teamRuleIssuesOf([{ kind: 'size', min: 4, max: 3 }])).toEqual([
      { kind: 'size', issue: 'order', field: null, min: 1, max: 10 },
    ]);
    expect(
      teamRuleIssuesOf([{ kind: 'member_rating', min: 1500, max: 1400, unratedAs: 1000 }]),
    ).toEqual([{ kind: 'member_rating', issue: 'order', field: null, min: 0, max: 5000 }]);
  });

  it('names the bounds of a number outside them', () => {
    expect(teamRuleIssuesOf([{ kind: 'reserves', max: 10 }])).toEqual([
      { kind: 'reserves', issue: 'range', field: 'max', min: 0, max: 9 },
    ]);
  });

  it("finds a number that is not whole, or not a number, as the API's .int() refuses it", () => {
    expect(teamRuleIssuesOf([{ kind: 'reserves', max: 2.5 }])).toEqual([
      { kind: 'reserves', issue: 'range', field: 'max', min: 0, max: 9 },
    ]);
    expect(teamRuleIssuesOf([{ kind: 'size', min: Number.NaN }])).toEqual([
      { kind: 'size', issue: 'range', field: 'min', min: 1, max: 10 },
    ]);
  });

  it('finds a range with neither bound set', () => {
    expect(teamRuleIssuesOf([{ kind: 'member_rating', unratedAs: 1200 }])).toEqual([
      { kind: 'member_rating', issue: 'none_set', field: null, min: 0, max: 5000 },
    ]);
    expect(teamRuleIssuesOf([{ kind: 'size' }])).toEqual([
      { kind: 'size', issue: 'none_set', field: null, min: 1, max: 10 },
    ]);
  });

  it('takes each bound itself', () => {
    const atBounds: TeamRule[] = [
      { kind: 'size', min: 1, max: 10 },
      { kind: 'reserves', max: 0 },
      { kind: 'club_same', min: 1 },
      { kind: 'club_mixed', max: 10 },
      { kind: 'women', min: 10 },
      { kind: 'member_rating', min: 0, max: 5000, unratedAs: 5000 },
      { kind: 'team_rating_total', max: 50000, unratedAs: 0 },
    ];
    expect(teamRuleIssuesOf(atBounds)).toEqual([]);
    expect(teamRuleIssuesOf([{ kind: 'reserves', max: 9 }])).toEqual([]);
    expect(teamRuleIssuesOf([{ kind: 'women', min: 1 }])).toEqual([]);
    expect(teamRuleIssuesOf(ALL_KINDS)).toEqual([]);
  });

  it.each<[TeamRule, string, number, number]>([
    [{ kind: 'size', min: 0 }, 'min', 1, 10],
    [{ kind: 'size', max: 11 }, 'max', 1, 10],
    [{ kind: 'reserves', max: -1 }, 'max', 0, 9],
    [{ kind: 'club_same', min: 0 }, 'min', 1, 10],
    [{ kind: 'club_mixed', max: 11 }, 'max', 1, 10],
    [{ kind: 'women', min: 0 }, 'min', 1, 10],
    [{ kind: 'women', min: 11 }, 'min', 1, 10],
    [{ kind: 'member_rating', min: -1, unratedAs: 0 }, 'min', 0, 5000],
    [{ kind: 'member_rating', max: 5001, unratedAs: 0 }, 'max', 0, 5000],
    [{ kind: 'member_rating', max: 2000, unratedAs: 5001 }, 'unratedAs', 0, 5000],
    [{ kind: 'team_rating_total', max: 50001, unratedAs: 0 }, 'max', 0, 50000],
    [{ kind: 'team_rating_total', max: -1, unratedAs: 0 }, 'max', 0, 50000],
    [{ kind: 'team_rating_total', max: 100, unratedAs: -1 }, 'unratedAs', 0, 5000],
  ])('finds one past a bound: %j', (rule, field, min, max) => {
    expect(teamRuleIssuesOf([rule])).toEqual([
      { kind: rule.kind, issue: 'range', field, min, max },
    ]);
  });

  it('names each number out of its bounds by its field, even when two share the bounds', () => {
    expect(
      teamRuleIssuesOf([{ kind: 'member_rating', min: -1, max: 9000, unratedAs: 1000 }]),
    ).toEqual([
      { kind: 'member_rating', issue: 'range', field: 'min', min: 0, max: 5000 },
      { kind: 'member_rating', issue: 'range', field: 'max', min: 0, max: 5000 },
    ]);
  });
});

describe('teamRuleNumbersOf, the numbers a form shows (Call 40)', () => {
  it('gives each kind its fields in order, whether it needs them, and their bounds', () => {
    expect(teamRuleNumbersOf('size')).toEqual([
      { field: 'min', required: false, min: 1, max: 10 },
      { field: 'max', required: false, min: 1, max: 10 },
    ]);
    expect(teamRuleNumbersOf('reserves')).toEqual([
      { field: 'max', required: true, min: 0, max: 9 },
    ]);
    expect(teamRuleNumbersOf('women')).toEqual([{ field: 'min', required: true, min: 1, max: 10 }]);
    expect(teamRuleNumbersOf('team_rating_total')).toEqual([
      { field: 'max', required: true, min: 0, max: 50000 },
      { field: 'unratedAs', required: true, min: 0, max: 5000 },
    ]);
  });

  it('names exactly the keys of each kind the reader takes', () => {
    for (const rule of ALL_KINDS) {
      const keys = Object.keys(rule).filter((key) => key !== 'kind');
      expect(teamRuleNumbersOf(rule.kind).map((n) => n.field)).toEqual(keys);
    }
  });
});

describe('breakingVerdictOf, the verdict a warning counts', () => {
  const of = (verdict: TeamComposition['verdict']): TeamComposition => ({
    verdict,
    findings: [],
    rulesUnreadable: false,
  });

  it('counts a broken rule and missing data', () => {
    expect(breakingVerdictOf(of('breaks'))).toBe('breaks');
    expect(breakingVerdictOf(of('missing'))).toBe('missing');
  });

  it('counts nothing for an accepted, open or met team, or no composition', () => {
    expect(breakingVerdictOf(of('accepted'))).toBeNull();
    expect(breakingVerdictOf(of('incomplete'))).toBeNull();
    expect(breakingVerdictOf(of('meets'))).toBeNull();
    expect(breakingVerdictOf(null)).toBeNull();
  });
});

describe('shownFindingOf, what an acceptance sends (ruling 1080)', () => {
  const found = {
    kind: 'member_rating',
    status: 'breaks',
    numbers: { max: 1600 },
    personIds: ['p-marc'],
    reason: null,
    acceptable: true,
    accepted: false,
  } as const;

  it('sends the kind, the status, the numbers and the people', () => {
    expect(shownFindingOf({ ...found, personIds: [...found.personIds] })).toEqual({
      kind: 'member_rating',
      status: 'breaks',
      numbers: { max: 1600 },
      personIds: ['p-marc'],
    });
  });

  it('sends nobody for the women rule', () => {
    const women = { ...found, kind: 'women', personIds: ['p-zoe'] } as const;
    expect(shownFindingOf({ ...women, personIds: [...women.personIds] }).personIds).toEqual([]);
  });
});

describe('the contact kinds (C12, Call 56)', () => {
  it('are the women rule alone: no other kind speaks of a contact field', () => {
    expect(TEAM_RULE_KINDS.filter(isContactRuleKind)).toEqual(['women']);
  });

  it('decide for every kind, and for nothing else (closing review 7b, part 2 m1)', () => {
    expect(Object.keys(CONTACT_RULE_KINDS).sort()).toEqual([...TEAM_RULE_KINDS].sort());
  });
});
