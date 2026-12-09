import { createHash } from 'node:crypto';
import type { TeamRule, TeamRuleField } from '@myclash/types/team-rules';
import { capCountOf, type TeamFacts } from './facts';

/**
 * What an acceptance was given for (slice 7a, Call 5): a change of either cancels it.
 */

/**
 * The roster: the size, and who holds which seat and who is a Reserve. The Captain is out of it
 * (ruling 1121: a mark no rule reads), so a Captain change keeps an acceptance. Sha-256 hex.
 */
export function rosterKeyOf(roster: {
  size: number;
  members: readonly { position: number | null; personId: string }[];
}): string {
  const pairs = roster.members.map((member) => `${member.position ?? 'R'}:${member.personId}`);
  return createHash('sha256')
    .update(`${roster.size}|${pairs.sort().join(',')}`)
    .digest('hex');
}

const NUMBER_ORDER = ['min', 'max', 'unratedAs'] as const satisfies readonly TeamRuleField[];

/**
 * Every number of a rule is in its key: a field added to `TeamRuleField` and not to `NUMBER_ORDER`
 * fails to compile, so an acceptance cannot outlive a change of that number. A `never` assignment
 * would pin nothing; a type parameter does.
 */
type AssertNever<T extends never> = T;
export type NumberOrderHoldsEveryField = AssertNever<
  Exclude<TeamRuleField, (typeof NUMBER_ORDER)[number]>
>;

/**
 * The rule: its kind and its numbers in a fixed order, and for the cap the count it sums
 * (ruling 1316): a change of the duel count that changes the count cancels its acceptance.
 */
export function ruleKeyOf(rule: TeamRule, { count }: { count: number }): string {
  const values = rule as Partial<Record<TeamRuleField, number>>;
  const parts = [
    rule.kind,
    ...NUMBER_ORDER.filter((key) => values[key] !== undefined).map(
      (key) => `${key}=${values[key]}`,
    ),
  ];
  if (rule.kind === 'team_rating_total') parts.push(`count=${count}`);
  return parts.join('|');
}

/**
 * The two keys of an acceptance of `rule` for the roster `facts` describe: the one pairing of
 * `rosterKeyOf` and `ruleKeyOf` with the cap's count (`capCountOf`). The evaluator compares with
 * them, and both doors that store an acceptance ("Accept as it is", "Save and accept") write them:
 * a count read one way here and another there would void every acceptance in silence.
 */
export function acceptanceKeysOf(
  rule: TeamRule,
  facts: TeamFacts,
): { rosterKey: string; ruleKey: string } {
  return {
    rosterKey: rosterKeyOf(facts),
    ruleKey: ruleKeyOf(rule, { count: capCountOf(facts) }),
  };
}
