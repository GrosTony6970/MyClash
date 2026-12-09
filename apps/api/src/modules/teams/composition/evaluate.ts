import {
  acceptableKindsFor,
  type TeamComposition,
  type TeamRule,
  type TeamRuleFinding,
  type TeamVerdict,
} from '@myclash/types/team-rules';
import { capCountOf, type TeamFacts } from './facts';
import { JUDGES, judgeRule } from './judges';
import { rosterKeyOf, ruleKeyOf } from './keys';

/**
 * A team's roster judged against its Tournament's team rules (slice 7a, Call 3). The API owns the
 * verdict (Call 9): the screens word it.
 */

/** An organiser's "accept as it is" (`team_rule_exceptions`): what it was given for. */
export interface TeamRuleAcceptance {
  kind: string;
  status: string;
  rosterKey: string;
  ruleKey: string;
}

/** Worst first (Call 3). */
const WORST_FIRST: readonly TeamVerdict[] = ['breaks', 'missing', 'incomplete'];

function verdictOf(findings: readonly TeamRuleFinding[]): TeamComposition['verdict'] {
  const open = findings.filter((found) => found.status !== 'meets' && !found.accepted);
  const worst = WORST_FIRST.find((status) => open.some((found) => found.status === status));
  if (worst !== undefined) return worst;
  return findings.some((found) => found.accepted) ? 'accepted' : 'meets';
}

/**
 * Null for no rule (Call 17: a Tournament with no rule looks as today); "missing" with
 * `rulesUnreadable` for a stored list that cannot be read (Call 10). Else each rule judged. A
 * finding is acceptable when it breaks or misses data and its kind may be accepted now (Call 36:
 * `size` once the team's size is locked). It is accepted when it is acceptable and an acceptance
 * of its kind holds this roster, this rule and this status (Calls 5 and 34).
 */
export function compositionOf(
  rules: readonly TeamRule[] | null,
  facts: TeamFacts,
  exceptions: readonly TeamRuleAcceptance[],
  sizeLocked: boolean,
): TeamComposition | null {
  if (rules === null) return { verdict: 'missing', findings: [], rulesUnreadable: true };
  if (rules.length === 0) return null;
  const rosterKey = rosterKeyOf(facts);
  const count = capCountOf(facts);
  const kinds = acceptableKindsFor(sizeLocked);
  const findings = rules.map((rule): TeamRuleFinding => {
    const judged = judgeRule(rule, facts);
    const acceptable =
      (judged.status === 'breaks' || judged.status === 'missing') && kinds.includes(rule.kind);
    const ruleKey = ruleKeyOf(rule, { count });
    const accepted =
      acceptable &&
      exceptions.some(
        (held) =>
          held.kind === rule.kind &&
          held.status === judged.status &&
          held.rosterKey === rosterKey &&
          held.ruleKey === ruleKey,
      );
    return { ...judged, acceptable, accepted };
  });
  return { verdict: verdictOf(findings), findings, rulesUnreadable: false };
}

/**
 * Whether the list holds a `size` rule these facts break. The readers ask it first and read the
 * team's size lock only when it is true (Call 36); `JUDGES.size` stays the one judge of size.
 */
export function sizeBreaksOf(rules: readonly TeamRule[] | null, facts: TeamFacts): boolean {
  return (rules ?? []).some(
    (rule) => rule.kind === 'size' && JUDGES.size(rule, facts).status === 'breaks',
  );
}
