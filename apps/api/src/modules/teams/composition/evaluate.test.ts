/**
 * A team's composition (slice 7a): the worst finding not accepted (Call 3), what an acceptance
 * holds (Calls 5 and 34), when a finding may be accepted (Calls 15 and 36), no rule and an
 * unreadable list (Calls 10 and 17).
 */
import type { TeamRule } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { factsOf, type Named } from './composition.fixtures';
import { compositionOf, sizeBreaksOf, type TeamRuleAcceptance } from './evaluate';
import { capCountOf, type TeamFacts } from './facts';
import { rosterKeyOf, ruleKeyOf } from './keys';

const LYON = 'lyon-amhe';
const cap = (max: number): TeamRule => ({ kind: 'team_rating_total', max, unratedAs: 1200 });

/** An acceptance of `rule` for these facts, as "Accept as it is" stores it. */
function acceptance(
  rule: TeamRule,
  facts: TeamFacts,
  status: 'breaks' | 'missing',
  count = capCountOf(facts),
): TeamRuleAcceptance {
  return {
    kind: rule.kind,
    status,
    rosterKey: rosterKeyOf(facts),
    ruleKey: ruleKeyOf(rule, { count }),
  };
}

/** Lyon: Anna 1500, Ben 1300 and Paul 2000 on the seats: 4800 over a cap of 4500. */
const lyon = (seat2: Named = { name: 'Ben', rated: 1300 }, mostDuels: number | null = null) =>
  factsOf({
    size: 3,
    seats: [{ name: 'Anna', rated: 1500 }, seat2, { name: 'Paul', rated: 2000 }],
    mostDuels,
  });

describe('no rule, and a list that cannot be read', () => {
  it('no rule: no composition (Call 17)', () => {
    expect(compositionOf([], lyon(), [], false)).toBeNull();
  });

  it('a stored list that cannot be read: missing data, never "no rule" (Call 10)', () => {
    expect(compositionOf(null, lyon(), [], false)).toEqual({
      verdict: 'missing',
      findings: [],
      rulesUnreadable: true,
    });
  });
});

describe('the verdict is the worst finding not accepted (Call 3)', () => {
  const nantes = factsOf({
    size: 3,
    seats: [
      { name: 'Anna', club: LYON, rated: 900 },
      { name: 'Ben', club: LYON, rated: 'none' },
      null,
    ],
    reserves: [{ name: 'David' }, { name: 'Elsa' }],
  });
  const incomplete: TeamRule = { kind: 'club_same', min: 3 };
  const missing: TeamRule = cap(5000);
  const breaks: TeamRule = { kind: 'reserves', max: 1 };

  it('breaks, then missing, then not complete, then meets', () => {
    const verdict = (rules: TeamRule[]) => compositionOf(rules, nantes, [], false)?.verdict;
    expect(verdict([incomplete, missing, breaks])).toBe('breaks');
    expect(verdict([incomplete, missing])).toBe('missing');
    expect(verdict([incomplete])).toBe('incomplete');
    expect(verdict([{ kind: 'reserves', max: 2 }])).toBe('meets');
  });

  it('every finding not met accepted: accepted', () => {
    const facts = lyon();
    const composition = compositionOf(
      [cap(4500)],
      facts,
      [acceptance(cap(4500), facts, 'breaks')],
      false,
    );
    expect(composition).toEqual({
      verdict: 'accepted',
      findings: [
        {
          kind: 'team_rating_total',
          status: 'breaks',
          numbers: { total: 4800, max: 4500, count: 3 },
          personIds: [],
          reason: null,
          acceptable: true,
          accepted: true,
        },
      ],
      rulesUnreadable: false,
    });
  });

  it('an acceptance of another roster (Ben in seat 2 swapped for Victor) holds nothing', () => {
    const held = acceptance(cap(4500), lyon(), 'breaks');
    const swapped = lyon({ name: 'Victor', rated: 1300 });
    const composition = compositionOf([cap(4500)], swapped, [held], false);
    expect(composition?.verdict).toBe('breaks');
    expect(composition?.findings[0]).toMatchObject({ acceptable: true, accepted: false });
  });

  it('an acceptance of another rule (the cap 4500 lowered to 4000) holds nothing', () => {
    const facts = lyon();
    const held = acceptance(cap(4500), facts, 'breaks');
    expect(compositionOf([cap(4000)], facts, [held], false)?.verdict).toBe('breaks');
  });

  it('the count the cap sums moves from 3 to 4 (a series of 4 duels): another rule, not held', () => {
    const held = acceptance(cap(4500), lyon(), 'breaks');
    const fourDuels = lyon(undefined, 4);
    expect(rosterKeyOf(fourDuels)).toBe(held.rosterKey);
    expect(compositionOf([cap(4500)], fourDuels, [held], false)?.verdict).toBe('breaks');
  });

  it('a finding not complete is never acceptable, an acceptance row or not (Call 15)', () => {
    const rule: TeamRule = { kind: 'club_same', min: 3 };
    const held: TeamRuleAcceptance = {
      kind: 'club_same',
      status: 'incomplete',
      rosterKey: rosterKeyOf(nantes),
      ruleKey: ruleKeyOf(rule, { count: 3 }),
    };
    const composition = compositionOf([rule], nantes, [held], true);
    expect(composition?.verdict).toBe('incomplete');
    expect(composition?.findings[0]).toMatchObject({
      status: 'incomplete',
      acceptable: false,
      accepted: false,
    });
  });
});

describe('the roster key leaves the Captain out (ruling 1121, Call 5)', () => {
  it('a Captain change keeps the key; a seat change moves it', () => {
    const members = (captain: string) => [
      { position: 1, personId: 'anna', captain: captain === 'anna' },
      { position: 2, personId: 'ben', captain: captain === 'ben' },
      { position: null, personId: 'david', captain: false },
    ];
    const key = (captain: string) => rosterKeyOf({ size: 2, members: members(captain) });
    expect(key('ben')).toBe(key('anna'));
    expect(
      rosterKeyOf({
        size: 2,
        members: [
          { position: 2, personId: 'anna' },
          { position: 1, personId: 'ben' },
          { position: null, personId: 'david' },
        ],
      }),
    ).not.toBe(key('anna'));
    expect(rosterKeyOf({ size: 3, members: members('anna') })).not.toBe(key('anna'));
  });
});

describe("Lyon's size, once a bout of Lyon started (Call 36)", () => {
  const sizeRule: TeamRule = { kind: 'size', min: 3, max: 3 };
  const lyonOf4 = factsOf({
    size: 4,
    seats: [{ name: 'Anna' }, { name: 'Ben' }, { name: 'Chloe' }, { name: 'David' }],
  });
  const held = acceptance(sizeRule, lyonOf4, 'breaks');

  it('Lyon fought: its size finding is acceptable, and the acceptance holds', () => {
    const composition = compositionOf([sizeRule], lyonOf4, [held], true);
    expect(composition?.verdict).toBe('accepted');
    expect(composition?.findings[0]).toMatchObject({
      kind: 'size',
      status: 'breaks',
      acceptable: true,
      accepted: true,
    });
  });

  it('no bout yet: the size is changed in the dialog, never accepted', () => {
    const composition = compositionOf([sizeRule], lyonOf4, [held], false);
    expect(composition?.verdict).toBe('breaks');
    expect(composition?.findings[0]).toMatchObject({ acceptable: false, accepted: false });
  });

  it('a Club rule that breaks is acceptable, locked or not', () => {
    const club: TeamRule = { kind: 'club_mixed', max: 1 };
    const seats = factsOf({
      size: 2,
      seats: [
        { name: 'Anna', club: LYON },
        { name: 'Ben', club: LYON },
      ],
    });
    for (const sizeLocked of [true, false]) {
      expect(compositionOf([club], seats, [], sizeLocked)?.findings[0]).toMatchObject({
        status: 'breaks',
        acceptable: true,
        accepted: false,
      });
    }
  });

  it('sizeBreaksOf: size 4 under 3 to 3 breaks; size 3 does not; no size rule does not', () => {
    expect(sizeBreaksOf([cap(4500), sizeRule], lyonOf4)).toBe(true);
    expect(sizeBreaksOf([sizeRule], factsOf({ size: 3 }))).toBe(false);
    expect(sizeBreaksOf([cap(4500)], lyonOf4)).toBe(false);
    expect(sizeBreaksOf(null, lyonOf4)).toBe(false);
  });
});

describe('an acceptance holds only while its finding is what was accepted (Call 34)', () => {
  const rule = cap(4500);
  /** Lyon with Paul not rated yet: 2800 known, under the cap, Paul missing. */
  const before = factsOf({
    size: 3,
    seats: [
      { name: 'Anna', rated: 1500 },
      { name: 'Ben', rated: 1300 },
      { name: 'Paul', rated: 'none' },
    ],
  });
  const held = acceptance(rule, before, 'missing');

  it('while the cap still misses Paul: accepted', () => {
    expect(compositionOf([rule], before, [held], false)).toMatchObject({
      verdict: 'accepted',
      findings: [{ status: 'missing', personIds: ['paul'], accepted: true }],
    });
  });

  it('Paul is then rated 2000: the cap breaks, same roster and rule, and the acceptance is gone', () => {
    const after = factsOf({
      size: 3,
      seats: [
        { name: 'Anna', rated: 1500 },
        { name: 'Ben', rated: 1300 },
        { name: 'Paul', rated: 2000 },
      ],
    });
    expect(rosterKeyOf(after)).toBe(held.rosterKey);
    expect(compositionOf([rule], after, [held], false)).toMatchObject({
      verdict: 'breaks',
      findings: [{ status: 'breaks', acceptable: true, accepted: false }],
    });
  });

  it('Paris accepted while Zoé was not known; her entry now says man: breaks, not held (slice 7b)', () => {
    const women: TeamRule = { kind: 'women', min: 1 };
    const paris = (zoe: Named) =>
      factsOf({
        size: 3,
        seats: [{ name: 'Xavier', gender: 'man' }, { name: 'Yann', gender: 'man' }, zoe],
      });
    const before = paris({ name: 'Zoe' });
    const missing = acceptance(women, before, 'missing');
    expect(compositionOf([women], before, [missing], false)?.verdict).toBe('accepted');
    const after = paris({ name: 'Zoe', gender: 'man' });
    expect(compositionOf([women], after, [missing], false)).toMatchObject({
      verdict: 'breaks',
      findings: [{ kind: 'women', status: 'breaks', acceptable: true, accepted: false }],
    });
  });
});
