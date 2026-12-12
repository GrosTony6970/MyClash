import { describe, expect, it, vi } from 'vitest';
import type { EffectiveRules } from '@myclash/types';
import { EFFECTIVE_RULES } from '../[tournamentId]/settings/page.fixtures';
import { matchFormatForm } from './match-format-form';
import { MATCH_RULES_FORM, matchRulesPart, type MatchRulesForm } from './match-rules-form';
import { patchOf } from './patch-of';
import type { RulesForm } from './useEffectiveRules';

const RULES = EFFECTIVE_RULES as EffectiveRules;
/** A Tournament pinned to its club's list, with a MARKER forfeit change stored. */
const ROW = {
  penalty_ruleset_id: 'pr-2',
  forfeit_rules: { reasons: { voluntary: { opponentScore: 37 } } },
};

describe('the Match rules form', () => {
  it('reads the pin and the forfeit changes the row stores', () => {
    const form = MATCH_RULES_FORM.formOf(RULES, ROW);
    expect(form.penaltyRulesetId).toBe('pr-2');
    expect(form.forfeitRules).toEqual(ROW.forfeit_rules);
    // A restored archive's `{}` is no change, as the server reads it.
    expect(MATCH_RULES_FORM.formOf(RULES, { forfeit_rules: {} }).forfeitRules).toBeNull();
  });

  it('sends a Reset of a stored change as null, and nothing for an untouched form', () => {
    const read = MATCH_RULES_FORM.formOf(RULES, ROW);
    const reset: MatchRulesForm = {
      ...read,
      forfeitRules: { reasons: { voluntary: { opponentScore: null } } },
    };
    const body = (form: MatchRulesForm) => MATCH_RULES_FORM.bodyOf(form);
    expect(patchOf(body(read), body(read))).toBeNull();
    expect(patchOf(body(read), body(reset))).toEqual({
      forfeitRules: { reasons: { voluntary: { opponentScore: null } } },
    });
  });
});

describe('matchRulesPart', () => {
  it('lays a plain match format over the whole form: the pin and the forfeit changes stay', () => {
    const now = MATCH_RULES_FORM.formOf(RULES, ROW);
    const setForm = vi.fn();
    const rules = {
      row: ROW,
      rules: RULES,
      form: now,
      setForm,
    } as unknown as RulesForm<MatchRulesForm>;
    matchRulesPart(rules).setForm({ ...matchFormatForm(RULES), pointCap: 7 });

    const next = setForm.mock.calls[0]![0] as (form: MatchRulesForm) => MatchRulesForm;
    expect(next(now)).toEqual({ ...now, pointCap: 7 });
  });
});
