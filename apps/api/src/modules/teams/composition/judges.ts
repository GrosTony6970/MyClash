import type { TeamRule, TeamRuleFinding, TeamRuleKind } from '@myclash/types/team-rules';
import { capCountOf, type MemberFact, type TeamFacts } from './facts';

/**
 * One judge per kind of team rule (slice 7a, Calls 2 and 3), in a closed record: a kind with no
 * judge does not compile, and a rule is dispatched by its kind from the closed list, never by a
 * string compiled (hard rule 5). A judge never decides acceptance: `compositionOf` adds it.
 */
export type Judged = Omit<TeamRuleFinding, 'accepted' | 'acceptable'>;

type RuleOf<K extends TeamRuleKind> = Extract<TeamRule, { kind: K }>;

/** The numbers a finding prints; an absent bound is no number. */
function numbersOf(values: Record<string, number | undefined>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, number] => entry[1] !== undefined),
  );
}

function finding(
  kind: TeamRuleKind,
  status: Judged['status'],
  numbers: Record<string, number | undefined>,
  personIds: string[] = [],
  reason: Judged['reason'] = null,
): Judged {
  return { kind, status, numbers: numbersOf(numbers), personIds, reason };
}

const slotHolders = (facts: TeamFacts) => facts.members.filter((m) => m.position !== null);

/** The largest count of one Club among the Slot holders (ruling 1315); no Club matches nobody. */
function bestClubCount(facts: TeamFacts): number {
  const counts = new Map<string, number>();
  for (const { clubId } of slotHolders(facts)) {
    if (clubId !== null) counts.set(clubId, (counts.get(clubId) ?? 0) + 1);
  }
  return Math.max(0, ...counts.values());
}

/** What a taken rating counts as: an unrated member counts `unratedAs` (ruling 1221). */
function valueOf(member: MemberFact, unratedAs: number): number | null {
  return member.rating.taken ? (member.rating.rating ?? unratedAs) : null;
}

const idsOf = (members: readonly MemberFact[]) => members.map((m) => m.personId);

function judgeSize(rule: RuleOf<'size'>, facts: TeamFacts): Judged {
  const { size } = facts;
  const outside =
    (rule.min !== undefined && size < rule.min) || (rule.max !== undefined && size > rule.max);
  return finding('size', outside ? 'breaks' : 'meets', { size, min: rule.min, max: rule.max });
}

function judgeReserves(rule: RuleOf<'reserves'>, facts: TeamFacts): Judged {
  const count = facts.members.length - slotHolders(facts).length;
  return finding('reserves', count > rule.max ? 'breaks' : 'meets', { count, max: rule.max });
}

/** A floor the empty seats can still reach is not complete; one they cannot is broken. */
function judgeClubSame(rule: RuleOf<'club_same'>, facts: TeamFacts): Judged {
  const best = bestClubCount(facts);
  const empty = Math.max(0, facts.size - slotHolders(facts).length);
  const status = best >= rule.min ? 'meets' : best + empty >= rule.min ? 'incomplete' : 'breaks';
  return finding('club_same', status, { best, min: rule.min });
}

function judgeClubMixed(rule: RuleOf<'club_mixed'>, facts: TeamFacts): Judged {
  const best = bestClubCount(facts);
  return finding('club_mixed', best > rule.max ? 'breaks' : 'meets', { best, max: rule.max });
}

/**
 * Women on the seats (slice 7b, Call 54): Slot holders only (ruling 1222), a Reserve never counts.
 * `other` is known and is not a woman; a gender not known is missing data, never a woman (ruling
 * 1224). W women, U not known, E empty seats: W >= min meets; W + U + E < min breaks (no filling
 * and no knowing can fix it); else U > 0 is missing, naming the members not known; else only an
 * empty seat can fix it, not complete.
 */
function judgeWomen(rule: RuleOf<'women'>, facts: TeamFacts): Judged {
  const holders = slotHolders(facts);
  const count = holders.filter((member) => member.gender === 'woman').length;
  const unknown = holders.filter((member) => member.gender === null);
  const empty = Math.max(0, facts.size - holders.length);
  const numbers = { count, min: rule.min };
  if (count >= rule.min) return finding('women', 'meets', numbers);
  if (count + unknown.length + empty < rule.min) return finding('women', 'breaks', numbers);
  return unknown.length > 0
    ? finding('women', 'missing', numbers, idsOf(unknown), 'gender_unknown')
    : finding('women', 'incomplete', numbers);
}

/**
 * Slot holders only (Call 32): a Reserve out of the range breaks nothing until she holds a seat.
 * A finding that breaks names every member out of the range, above and below, and sends the
 * bounds they crossed (`max` above, `min` below, both when both are crossed): a save that fixes
 * one side is not refused again for the other.
 */
function judgeMemberRating(rule: RuleOf<'member_rating'>, facts: TeamFacts): Judged {
  const { min, max, unratedAs } = rule;
  if (facts.weapon === null) {
    return finding('member_rating', 'missing', { min, max }, [], 'no_weapon');
  }
  const holders = slotHolders(facts);
  const outOf = (test: (value: number) => boolean) =>
    holders.filter((member) => {
      const value = valueOf(member, unratedAs);
      return value !== null && test(value);
    });
  const above = max === undefined ? [] : outOf((value) => value > max);
  const below = min === undefined ? [] : outOf((value) => value < min);
  if (above.length > 0 || below.length > 0) {
    const crossed = {
      min: below.length > 0 ? min : undefined,
      max: above.length > 0 ? max : undefined,
    };
    return finding('member_rating', 'breaks', crossed, idsOf([...above, ...below]));
  }
  const notTaken = holders.filter((member) => !member.rating.taken);
  return notTaken.length > 0
    ? finding('member_rating', 'missing', { min, max }, idsOf(notTaken), 'rating_not_taken')
    : finding('member_rating', 'meets', { min, max });
}

/**
 * The cap, judged ahead on the strongest line-up (rulings 1222, 1316): the best `count` known
 * values of every named member, Reserves in. An empty seat counts nothing. Over the cap breaks
 * even with members not taken: a member more can only raise the best `count`.
 */
function judgeTeamRatingTotal(rule: RuleOf<'team_rating_total'>, facts: TeamFacts): Judged {
  const count = capCountOf(facts);
  if (facts.weapon === null) {
    return finding('team_rating_total', 'missing', { max: rule.max, count }, [], 'no_weapon');
  }
  const total = facts.members
    .map((member) => valueOf(member, rule.unratedAs))
    .filter((value): value is number => value !== null)
    .sort((a, b) => b - a)
    .slice(0, count)
    .reduce((sum, value) => sum + value, 0);
  const numbers = { total, max: rule.max, count };
  if (total > rule.max) return finding('team_rating_total', 'breaks', numbers);
  const notTaken = facts.members.filter((member) => !member.rating.taken);
  return notTaken.length > 0
    ? finding('team_rating_total', 'missing', numbers, idsOf(notTaken), 'rating_not_taken')
    : finding('team_rating_total', 'meets', numbers);
}

/** The closed record: one judge per kind. */
export const JUDGES: { [K in TeamRuleKind]: (rule: RuleOf<K>, facts: TeamFacts) => Judged } = {
  size: judgeSize,
  reserves: judgeReserves,
  club_same: judgeClubSame,
  club_mixed: judgeClubMixed,
  women: judgeWomen,
  member_rating: judgeMemberRating,
  team_rating_total: judgeTeamRatingTotal,
};

/** A rule judged by the judge of its kind. */
export function judgeRule<K extends TeamRuleKind>(rule: RuleOf<K>, facts: TeamFacts): Judged {
  const judge: (rule: RuleOf<K>, facts: TeamFacts) => Judged = JUDGES[rule.kind as K];
  return judge(rule, facts);
}
