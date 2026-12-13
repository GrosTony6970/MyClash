'use client';

import type { ComponentProps } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { ruleInForce, type TeamSwapRule } from '@myclash/types/team-swap';
import {
  ruleWords,
  swapHeld,
  TeamSwapControl,
  type SwapScoring,
} from '@/components/TeamSwapControl';
import { kindOfRow } from './entrant-kind';
import type { WizardMatchFormat } from './match-format-form';
import { startAffordance } from './start-affordance';
import type { RulesForm } from './useEffectiveRules';

/**
 * The swap rule on a Tournament's rules screens, the wizard's last step and the settings tab (slice
 * 3a, calls 6 and 8): its fields (`TeamSwapControl`, the one owner) on a team Tournament only,
 * whether a save must wait for it (`swapRefused`), and whether survivor hides the point cap.
 */

/**
 * What the shared Match rules fields read and set: the match format, never a wider form's other
 * keys, which a host keeps itself (`matchRulesPart`).
 */
export type SwapRules = Pick<RulesForm<WizardMatchFormat>, 'row' | 'form' | 'rules'> & {
  setForm: (next: WizardMatchFormat) => void;
};

/** The Tournament's kind, as `GET /tournaments/:id` answers it (call 8), read by the folder's one reader. */
export const isTeam = (rules: SwapRules) =>
  rules.row != null && kindOfRow(rules.row).kind === 'team';

/**
 * What the rule is played with, as the form holds it: survivor reads best-of and direction too,
 * and any rule is refused beside a series of duels (`swap_with_duels`). The form holds three
 * phases' best-of; a Swiss one no screen shows (set by Import or the API) is read from the rules
 * in force, so survivor's one check sees every phase.
 */
export const scoringOf = (
  rules: SwapRules,
  form: WizardMatchFormat,
  venues: boolean,
): SwapScoring => ({
  scoringUnit: venues ? 'venues' : 'points',
  bestOf: { ...rules.rules?.matchFormat.bestOf, ...form.bestOf },
  scoringDirection: form.scoringDirection,
  teamDuels: form.teamDuels ?? undefined,
});

/**
 * Whether survivor hides the point cap (ruling 1231): a team Tournament whose rule in force is
 * "each team on its own". A cap still in force is never hidden: an individual Tournament's (call
 * 8), and one under a survivor rule the scoring refuses (kept by a kind switch), show theirs.
 */
export function survivorHidesCap(rules: SwapRules, venues: boolean): boolean {
  const { form } = rules;
  if (form === null || !isTeam(rules)) return false;
  return (
    ruleInForce({ ...scoringOf(rules, form, venues), teamSwap: form.teamSwap ?? undefined })
      ?.who === 'own'
  );
}

/**
 * The rule's fields, on a team Tournament only (call 8). `start` (the settings tab) is the rule
 * the ruleset starts a Tournament from: the badge and Reset compare the whole rule, as one value.
 * `whos`: the "who" choices the team bout card offers.
 */
export function TeamSwapFields({
  rules,
  venues,
  start,
  whos,
}: {
  rules: SwapRules;
  venues: boolean;
  start?: TeamSwapRule | null;
  whos?: ComponentProps<typeof TeamSwapControl>['whos'];
}) {
  const { t } = useI18n();
  const { form, setForm } = rules;
  if (!form || !isTeam(rules)) return null;
  const set = (teamSwap: TeamSwapRule | null) => setForm({ ...form, teamSwap });
  const affordance = startAffordance(
    JSON.stringify(form.teamSwap),
    start === undefined ? undefined : JSON.stringify(start),
    () => ruleWords(start ?? null, t),
    () => set(start ?? null),
  );
  return (
    <TeamSwapControl
      value={form.teamSwap}
      scoring={scoringOf(rules, form, venues)}
      affordance={affordance}
      onChange={set}
      whos={whos}
    />
  );
}

/**
 * Whether a save must wait: a team Tournament whose rule the scoring refuses (rulings 1231, 1286,
 * 1288), or whose "Every" does not fit, which the server would refuse whole (`swapHeld`). An
 * individual Tournament's rule is never read (call 8).
 */
export function swapRefused(rules: SwapRules, venues: boolean): boolean {
  const { form } = rules;
  return isTeam(rules) && form !== null && swapHeld(form.teamSwap, scoringOf(rules, form, venues));
}
