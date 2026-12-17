import type { ApiFailure } from '@myclash/api-client';
import { mostDuelsOf } from '@myclash/types';
import {
  TEAM_RULE_KINDS,
  teamRuleIssuesOf,
  teamRuleNumbersOf,
  type TeamRule,
  type TeamRuleField,
  type TeamRuleIssue,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import { defaultSizeValues, kindRefusal } from '@/lib/named-refusal';
import { armouryServerRefusal } from './armoury-form';
import type { TeamDuels } from '@/lib/duel-seats';

/**
 * The "Team rules" tab's form (slice 7a T9; Calls 21, 39, 40; rulings 1315, 1316). A block per
 * kind, switched on or off, each number as typed. The tab sends numbers, never a formula (hard
 * rule 5). Which numbers a kind holds, which it needs, and their bounds come from
 * `@myclash/types/team-rules`: this file types none of them.
 */

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** One kind's block: switched on, and each of its numbers as typed. */
export interface RuleBlock {
  on: boolean;
  values: Partial<Record<TeamRuleField, string>>;
}

export type TeamRulesForm = Record<TeamRuleKind, RuleBlock>;

/** Each block's title, and the `{rule}` of its sentences. Literal keys: the i18n sweep reads them. */
export const RULE_TITLE: Record<TeamRuleKind, string> = {
  size: 'organizer.teams.rules.size',
  reserves: 'organizer.teams.rules.reserves',
  club_same: 'organizer.teams.rules.clubSame',
  club_mixed: 'organizer.teams.rules.clubMixed',
  women: 'organizer.teams.rules.women',
  member_rating: 'organizer.teams.rules.memberRating',
  team_rating_total: 'organizer.teams.rules.teamTotal',
};

/** Each number's label: "At least", "At most", "An unrated Fighter counts as". */
export const FIELD_LABEL: Record<TeamRuleField, string> = {
  min: 'organizer.teams.rules.sizeMin',
  max: 'organizer.teams.rules.sizeMax',
  unratedAs: 'organizer.teams.rules.unratedAs',
};

/** The stored list as the form shows it; null (cannot be read, Call 10) gives an empty form. */
export function formOf(rules: readonly TeamRule[] | null): TeamRulesForm {
  const blockOf = (kind: TeamRuleKind): RuleBlock => {
    const rule = rules?.find((stored) => stored.kind === kind);
    const stored = rule as Partial<Record<TeamRuleField, number>> | undefined;
    const values: RuleBlock['values'] = {};
    for (const { field } of teamRuleNumbersOf(kind)) {
      if (stored?.[field] !== undefined) values[field] = String(stored[field]);
    }
    return { on: rule !== undefined, values };
  };
  return Object.fromEntries(TEAM_RULE_KINDS.map((kind) => [kind, blockOf(kind)])) as TeamRulesForm;
}

/**
 * The list typed, each block switched on, in the kinds' order. A blank number is no bound; where
 * the kind needs it, it is NaN, so the one check (`teamRuleIssuesOf`) names it: no check here.
 */
export function rulesOf(form: TeamRulesForm): TeamRule[] {
  return TEAM_RULE_KINDS.filter((kind) => form[kind].on).map((kind) => {
    const rule: Record<string, unknown> = { kind };
    for (const { field, required } of teamRuleNumbersOf(kind)) {
      const text = form[kind].values[field]?.trim() ?? '';
      if (text !== '') rule[field] = Number(text);
      else if (required) rule[field] = Number.NaN;
    }
    return rule as TeamRule;
  });
}

/** One issue's sentence, and the number it is about (null: the rule as a whole). */
export interface IssueLine {
  field: TeamRuleField | null;
  sentence: string;
}

function issueSentence(issue: TeamRuleIssue, t: Translate): string {
  const rule = t(RULE_TITLE[issue.kind]);
  if (issue.issue === 'range') {
    const field = t(FIELD_LABEL[issue.field]);
    return t('organizer.teams.rules.refusal.range', {
      rule,
      field,
      min: issue.min,
      max: issue.max,
    });
  }
  if (issue.issue === 'order') return t('organizer.teams.rules.refusal.order', { rule });
  return t('organizer.teams.rules.refusal.noneSet', { rule });
}

/**
 * What is wrong with the list typed (Call 40), by block: a number out of its own bounds is said
 * under its input, with that number's limits (`field`); "at least" above "at most" and a range
 * with no number are said under the block (`field` null). A sentence said twice is said once.
 * Empty: the list may be sent.
 */
export function issuesOf(rules: readonly TeamRule[], t: Translate): Map<TeamRuleKind, IssueLine[]> {
  const lines = new Map<TeamRuleKind, IssueLine[]>();
  for (const issue of teamRuleIssuesOf(rules)) {
    const said = lines.get(issue.kind) ?? [];
    const line = { field: issue.field, sentence: issueSentence(issue, t) };
    if (!said.some((other) => other.sentence === line.sentence)) {
      lines.set(issue.kind, [...said, line]);
    }
  }
  return lines;
}

const wholeOf = (text: string | undefined): number | null => {
  const value = text?.trim() ? Number(text) : Number.NaN;
  return Number.isInteger(value) ? value : null;
};

/** The size every team has: a size rule switched on whose two numbers are typed and equal. */
function fixedSizeOf(form: TeamRulesForm): number | null {
  if (!form.size.on) return null;
  const min = wholeOf(form.size.values.min);
  return min !== null && min === wholeOf(form.size.values.max) ? min : null;
}

/**
 * The cap's count line (ruling 1316): the best `max(size, most duels)` members, from the size rule
 * as typed and the series of duels. Never the default size: without a size rule fixing it, each
 * team has its own size, so the line says "as many as its seats".
 */
export function capCountWords(
  form: TeamRulesForm,
  teamDuels: TeamDuels | null,
): { key: string; values?: Record<string, number> } {
  const duels = teamDuels ? mostDuelsOf(teamDuels) : null;
  const size = fixedSizeOf(form);
  if (size !== null) {
    return duels !== null && duels > size
      ? { key: 'organizer.teams.rules.capCountsDuels', values: { count: duels, duels, size } }
      : { key: 'organizer.teams.rules.capCounts', values: { count: size } };
  }
  return duels === null
    ? { key: 'organizer.teams.rules.capCountsSeats' }
    : { key: 'organizer.teams.rules.capCountsSeatsDuels', values: { duels } };
}

/** The number and the name of a `seat_weapon_unknown` refusal (slice 7c, Call 69); else null. */
export function seatWeaponUnknownOf(r: ApiFailure): { seat: number; value: string } | null {
  if (r.kind !== 'http' || r.code !== 'seat_weapon_unknown') return null;
  const [seat, value] = [r.details?.['seat'], r.details?.['value']];
  return Number.isInteger(seat) && typeof value === 'string'
    ? { seat: seat as number, value }
    : null;
}

/**
 * A refused Team rules save, in words (Calls 39, 40): the default size against the rule names the
 * way out with its numbers; a weapon label that left the weapon list names its number (slice 7c);
 * a rating rule with no weapon names the Tournament tab; an Armoury's refusal says its own
 * sentence (`armouryServerRefusal`); a refusal of the Tournament's kind (`entrant_kind_field`:
 * the Tournament turned individual meanwhile) says so; any other 400 is a bound, never the
 * server's English (`failureMessage` puts `validationErrors` first). Null for any other answer:
 * the caller's `failureMessage` says it.
 */
export function teamRulesRefusal(r: ApiFailure, t: Translate): string | null {
  if (r.kind !== 'http' || r.status !== 400) return null;
  if (r.code === 'team_default_size_outside_rule') {
    const values = defaultSizeValues(r);
    return values
      ? t('organizer.teams.rules.refusal.defaultSizeOutsideRule', values)
      : t('organizer.teams.rules.refusal.defaultSizeOutside');
  }
  const unknown = seatWeaponUnknownOf(r);
  if (unknown) {
    const seat = t('organizer.teams.seat', { n: unknown.seat });
    return t('organizer.teams.seatWeapons.refusal.unknown', { seat, value: unknown.value });
  }
  if (r.code === 'team_rule_needs_weapon') return t('organizer.teams.rules.refusal.needsWeapon');
  return (
    armouryServerRefusal(r, t) ?? kindRefusal(r, t) ?? t('organizer.teams.rules.refusal.bounds')
  );
}
