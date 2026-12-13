import { BadRequestException } from '@nestjs/common';
import {
  holdsRatingRule,
  TEAM_RULE_BOUNDS,
  teamRulesOf,
  type TeamRule,
} from '@myclash/types/team-rules';
import type { EntrantKind } from '../../events/tournament-kind';

/**
 * A Tournament save's team rules against the rest of the Tournament (slice 7a, Calls 4 and 39).
 * Each value is the one IN FORCE: the body's when it sends one, else the stored one.
 *
 * - The default team size must fit the `size` rule, from either side: a Team rules save, or a
 *   Tournament tab's save of the default size. The 400 carries the rule's bounds and the default size, so
 *   each tab names the way out (Call 39). An absent bound is sent as its `TEAM_RULE_BOUNDS.size`
 *   limit, never as nothing.
 * - A rating rule needs a weapon: a save that SENDS one while the weapon is empty is refused. A
 *   later removal of the weapon is taken, and the rating findings then say `no_weapon` (Call 4).
 *
 * A stored list that cannot be read, with no list sent, holds no rule this check can read: the
 * save is taken, and the Teams list and the Team rules tab say the list cannot be read (Call 10).
 *
 * THE RACE, named: the check reads the row before the write, as `assertFitsKind` does. A Tournament tab
 * save and a Team rules save at once can each pass against the other's old value, and leave a
 * default size outside the rule. It stays so until the next save of either side, which is refused
 * with the numbers. Accepted: both are the organiser's own saves, milliseconds apart.
 */

/** The Tournament columns the check reads (`select('*')` of the save). */
export interface StoredRulesFit {
  team_rules?: unknown;
  team_default_size?: unknown;
  weapon?: unknown;
}

/** The fields of a save the check reads. */
export interface RulesFitBody {
  teamRules?: readonly TeamRule[];
  teamDefaultSize?: number | null;
  weapon?: string | null;
}

/** `entrant` is the kind the save leaves: an individual Tournament never reads team rules. */
export function assertTeamRulesFit(
  entrant: EntrantKind,
  stored: StoredRulesFit,
  body: RulesFitBody,
): void {
  if (entrant === 'individual') return;
  const rules = body.teamRules ?? teamRulesOf(stored.team_rules);
  if (rules === null) return;
  assertDefaultSizeFits(rules, stored, body);
  if (
    body.teamRules !== undefined &&
    holdsRatingRule(body.teamRules) &&
    !weaponInForce(stored, body)
  ) {
    throw new BadRequestException({
      code: 'team_rule_needs_weapon',
      message: 'A rating rule needs the Tournament weapon: set the weapon first.',
    });
  }
}

/** Only a save that sends the rules or the default size can move one against the other. */
function assertDefaultSizeFits(
  rules: readonly TeamRule[],
  stored: StoredRulesFit,
  body: RulesFitBody,
): void {
  if (body.teamRules === undefined && body.teamDefaultSize === undefined) return;
  const size = rules.find((rule) => rule.kind === 'size');
  const defaultSize =
    body.teamDefaultSize !== undefined ? body.teamDefaultSize : stored.team_default_size;
  if (size === undefined || typeof defaultSize !== 'number') return;
  const min = size.min ?? TEAM_RULE_BOUNDS.size.min;
  const max = size.max ?? TEAM_RULE_BOUNDS.size.max;
  if (defaultSize >= min && defaultSize <= max) return;
  throw new BadRequestException({
    code: 'team_default_size_outside_rule',
    message: 'The default team size is outside the size rule.',
    min,
    max,
    defaultSize,
  });
}

/** The weapon the save leaves: the body's when sent (null or blank clears it), else the stored. */
function weaponInForce(stored: StoredRulesFit, body: RulesFitBody): string {
  if (body.weapon !== undefined) return body.weapon?.trim() ?? '';
  return typeof stored.weapon === 'string' ? stored.weapon.trim() : '';
}
