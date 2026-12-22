import {
  isContactRuleKind,
  type ShownFinding,
  type TeamComposition,
  type TeamRuleFinding,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import { isSameRoster, type RosterAsRead } from '@myclash/types/team-view';
import { teamChanged } from '../team-member-refusals';
import {
  teamFindingChanged,
  teamRuleHolds,
  teamRuleNotAcceptable,
  teamRulesUnreadable,
} from '../team-refusals';
import type { TeamJudgement } from './composition-read';
import { compositionOf } from './evaluate';
import { acceptanceKeysOf } from './keys';
import { acceptanceOf } from './stored-rows';

/**
 * "Accept as it is" on a team (slice 7a T7, ruling 1220, Calls 15, 34, 36): which acceptances a
 * team's judgement allows, and the composition once they are stored. Pure: the service reads and
 * writes.
 */

/** One row of `team_rule_exceptions`, as the upsert writes it. */
export interface AcceptanceWrite {
  team_id: string;
  kind: TeamRuleKind;
  /** The status accepted (Call 34): the acceptance holds only while the finding keeps it. */
  status: 'breaks' | 'missing';
  roster_key: string;
  rule_key: string;
  accepted_by_user_id: string;
  /** As the roster write sets it on a new acceptance (0304 `accepted_at = now()`). */
  accepted_at: string;
}

/** What "Accept as it is" sends: the findings as the row showed them, and the roster it showed. */
export interface ShownOnRow {
  findings: readonly ShownFinding[];
  expected: RosterAsRead;
}

const isOpen = (
  found: TeamRuleFinding | undefined,
): found is TeamRuleFinding & { status: 'breaks' | 'missing' } =>
  found?.status === 'breaks' || found?.status === 'missing';

/**
 * What the members write's `accept` may still take: a finding that may be accepted now and is not
 * accepted yet. One whose acceptance still holds this roster, this rule and this status is accepted
 * already: nothing is written for it again.
 */
export const isLeftToAccept = (found: TeamRuleFinding): boolean =>
  found.acceptable && !found.accepted;

const samePersons = (a: readonly string[], b: readonly string[]) =>
  [...new Set(a)].sort().join() === [...new Set(b)].sort().join();

function sameNumbers(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/**
 * Whether `found` is the finding the organiser was shown (ruling 1080): its kind, its status, its
 * numbers key by key and the people it names as a set. The one comparison of every door that accepts.
 * A contact finding (the women rule) is compared without its people, which no door sends.
 */
export function isAsShown(found: TeamRuleFinding, shown: ShownFinding): boolean {
  return (
    found.kind === shown.kind &&
    found.status === shown.status &&
    sameNumbers(found.numbers, shown.numbers) &&
    (isContactRuleKind(found.kind) || samePersons(found.personIds, shown.personIds))
  );
}

/**
 * One row per finding left to accept, with the keys and the status of this judgement. A kind accepted
 * already gives no row, whoever accepted it. Refused, before any row, when the stored rules cannot be
 * read (409 `team_rules_unreadable`, Call 10: "this rule holds" would be false), and when `roster`,
 * the one judged, is not the one the findings were shown for (409 `team_changed`, ruling 1080): a
 * finding that names nobody ("2 of one Club") reads the same with somebody else on the team, and the
 * rows are keyed on this roster. Then, kind by kind: a finding that breaks or misses data but may not be
 * accepted now (a `size` finding before the team fought, 409 `team_rule_not_acceptable`), a kind
 * with no such finding, the team meeting the rule or the Tournament holding none of that kind
 * (409 `team_rule_holds`), and a finding still open that is not the one shown (409
 * `team_finding_changed`).
 */
export function acceptanceRowsOf(
  judgement: TeamJudgement,
  roster: RosterAsRead,
  shown: ShownOnRow,
  by: { teamId: string; userId: string; at: string },
): AcceptanceWrite[] {
  const { rules, facts, composition } = judgement;
  if (rules === null) throw teamRulesUnreadable();
  const foundOf = (kind: TeamRuleKind) =>
    composition?.findings.find((finding) => finding.kind === kind);
  const left = shown.findings.filter(({ kind }) => !foundOf(kind)?.accepted);
  if (left.length > 0 && !isSameRoster(roster, shown.expected)) throw teamChanged();
  return left.map((sent) => {
    const { kind } = sent;
    const found = foundOf(kind);
    if (!isOpen(found)) throw teamRuleHolds(kind);
    if (!found.acceptable) throw teamRuleNotAcceptable(kind);
    if (!isAsShown(found, sent)) throw teamFindingChanged(kind);
    // One rule per kind (`teamRulesOf`), and a finding is judged from its own rule.
    const keys = acceptanceKeysOf(
      rules.find((held) => held.kind === kind)!,
      facts,
    );
    return {
      team_id: by.teamId,
      kind,
      status: found.status,
      roster_key: keys.rosterKey,
      rule_key: keys.ruleKey,
      accepted_by_user_id: by.userId,
      accepted_at: by.at,
    };
  });
}

/** The composition once `rows` are stored: the upsert replaces the team's row of each kind. */
export function acceptedComposition(
  judgement: TeamJudgement,
  rows: readonly AcceptanceWrite[],
): TeamComposition | null {
  const kept = judgement.acceptances.filter((held) => !rows.some((row) => row.kind === held.kind));
  return compositionOf(
    judgement.rules,
    judgement.facts,
    [...kept, ...rows.map(acceptanceOf)],
    judgement.sizeLocked,
  );
}
