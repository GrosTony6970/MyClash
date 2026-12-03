'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import { ruleWords, swapHeld, TeamSwapControl } from '@/components/TeamSwapControl';
import { kindOfRow } from './entrant-kind';
import type { WizardMatchFormat } from './match-format-form';
import { startAffordance } from './start-affordance';
import type { RulesForm } from './useEffectiveRules';

/**
 * The swap rule on a Tournament's rules screens, the wizard's Step 2 and the settings tab (slice
 * 3a, calls 6 and 8): its fields (`TeamSwapControl`, the one owner) on a team Tournament only, and
 * whether a save must wait for it (`swapRefused`).
 */

type SwapRules = Pick<RulesForm<WizardMatchFormat>, 'row' | 'form' | 'setForm'>;

/** The Tournament's kind, as `GET /tournaments/:id` answers it (call 8), read by the folder's one reader. */
const isTeam = (rules: SwapRules) => rules.row != null && kindOfRow(rules.row).kind === 'team';

/**
 * The rule's fields, on a team Tournament only (call 8). `start` (the settings tab) is the rule
 * the ruleset starts a Tournament from: the badge and Reset compare the whole rule, as one value.
 */
export function TeamSwapFields({
  rules,
  venues,
  start,
}: {
  rules: SwapRules;
  venues: boolean;
  start?: TeamSwapRule | null;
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
    <TeamSwapControl value={form.teamSwap} venues={venues} affordance={affordance} onChange={set} />
  );
}

/**
 * Whether a save must wait: a team Tournament whose rule the scoring refuses (ruling 1288), or
 * whose "Every" does not fit, which the server would refuse whole (`swapHeld`). An individual
 * Tournament's rule is never read (call 8).
 */
export function swapRefused(rules: SwapRules, venues: boolean): boolean {
  return isTeam(rules) && rules.form !== null && swapHeld(rules.form.teamSwap, venues);
}
