/**
 * The settings Match rules tab's form (wizard plan, D18): the match format, the penalty ruleset
 * pin and the Tournament's forfeit changes, in one state, so one Save, one dirty report and one
 * audit dialog cover them. Flat: the shared Match rules fields read and set the match format part
 * unchanged (`matchRulesPart`). The server takes the mixed save (`updateTournament`).
 */

import {
  applyForfeitPatch,
  type ForfeitChanges,
  type ForfeitPatch,
} from '@myclash/types/forfeit-rules';
import { matchFormatBody, matchFormatForm, type WizardMatchFormat } from './match-format-form';
import type { SwapRules } from './TeamSwapFields';
import type { RulesForm, RulesFormSpec, RulesRow } from './useEffectiveRules';
import type { StoredForfeit } from './useForfeitRules';

export type MatchRulesForm = WizardMatchFormat & {
  /** The penalty ruleset pinned; null is None (the Event's, else the built-in). */
  penaltyRulesetId: string | null;
  /** The forfeit changes in the form: a leaf at null is a Reset not saved yet (ruling 65). */
  forfeitRules: ForfeitPatch | null;
};

/** The card pin and the forfeit changes a row stores: what the forfeit block lays the form over. */
export function storedForfeitOf(row: RulesRow): StoredForfeit {
  return {
    pin: (row['penalty_ruleset_id'] as string | null | undefined) ?? null,
    // As stored: a restored archive's `{}` is no change, as the server reads it.
    forfeit: applyForfeitPatch((row['forfeit_rules'] as ForfeitChanges | null) ?? null, {}),
  };
}

/**
 * The PATCH body of the whole form; `patchOf` keeps only what changed. The forfeit changes are
 * compared from `{}`, so a Reset leaf goes as null (the server deletes it) and an untouched form
 * sends none. A team Tournament hides the forfeit block, so it never sends them (ruling 972).
 */
export function matchRulesBody(form: MatchRulesForm): Record<string, unknown> {
  const { penaltyRulesetId, forfeitRules, ...format } = form;
  return { ...matchFormatBody(format), penaltyRulesetId, forfeitRules: forfeitRules ?? {} };
}

export const MATCH_RULES_FORM: RulesFormSpec<MatchRulesForm> = {
  formOf: (rules, row) => {
    const stored = storedForfeitOf(row);
    return {
      ...matchFormatForm(rules),
      penaltyRulesetId: stored.pin,
      forfeitRules: stored.forfeit,
    };
  },
  bodyOf: matchRulesBody,
};

/**
 * The match format part of the tab's rules, for the shared fields (`MatchRulesFields`, the team
 * bout cards). What they set is a match format, laid over the whole form: the pin and the forfeit
 * changes stay, whatever keys the format they hand back carries.
 */
export function matchRulesPart(rules: RulesForm<MatchRulesForm>): SwapRules {
  return {
    row: rules.row,
    rules: rules.rules,
    form: rules.form,
    setForm: (format) => rules.setForm((now) => now && { ...now, ...format }),
  };
}
