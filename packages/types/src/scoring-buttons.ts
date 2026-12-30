/**
 * scoring-buttons.ts — the pad's buttons, derived from a ruleset's grammar or from a bout's scoring
 * unit. Read through `scoring-config.ts`, which holds their shapes.
 */

import type { ScoringUnit } from '@myclash/rules/pad';
import type { AfterblowButton, CleanButton, ScoringButtonConfig } from './scoring-config';

// ── Deriving the scoring buttons from a ruleset's grammar ────────────────────

/**
 * How an afterblow is worth points.
 *
 *  - `fixed`    — the retaliation is always worth the same, whatever it landed
 *                 on. FFAMHE's convention: its published results carry `1-1`
 *                 and `2-1` columns and no `2-2`, and every afterblow stat
 *                 bucket in the database keys on `first_strike_value`, never on
 *                 `afterblow_value`.
 *  - `weighted` — the retaliation is worth the target it hit, so the grid is
 *                 the full attacker x defender product.
 *
 * `RulesetMetadata.afterblowValuation` in @myclash/rulesets is this type — it
 * used to be a second hand-written copy of the union, on the claim that neither
 * package may import the other. That was never true in this direction:
 * @myclash/rulesets already depends on @myclash/types, and only the reverse
 * edge is forbidden. A drift guard in the API asserted the two copies stayed
 * identical; the import makes them one, so the guard is gone.
 */
export type AfterblowValuation = 'fixed' | 'weighted';

/** What a ruleset declares about what an exchange can be and what it is worth. */
export interface ScoringGrammar {
  targets: ReadonlyArray<{ name: string; value: number }>;
  hasAfterblow: boolean;
  afterblowValuation: AfterblowValuation;
  /** The retaliation's worth under `fixed` valuation. Ignored when weighted. */
  afterblowFixedValue: number;
}

/**
 * Derive a tournament's scoring buttons from its ruleset's grammar.
 *
 * This is what stops the pad being a hardcoded pair. The button values were
 * `+2 / +1` and `2-1 / 1-1` constants in DEFAULT_SCORING_CONFIG, which happened
 * to agree with TF_v1's targets by coincidence rather than by derivation — so a
 * federation with different targets got FFAMHE's buttons.
 *
 * Author order is preserved rather than sorted: the operator controls the order
 * of their own targets, and the pad should show what they arranged.
 *
 * Each button takes the name of its target. An afterblow button names the target of the afterblow
 * too, but only under `weighted`: a fixed value says nothing of where the afterblow landed.
 *
 * Note the afterblow list is returned EMPTY (not omitted) for a ruleset without
 * afterblow. An empty array survives `ensureButtonArray`, whereas a missing key
 * gets DEFAULT_SCORING_CONFIG's `2-1 / 1-1` pair injected on the next PATCH —
 * handing afterblow buttons to a ruleset that has no afterblow.
 */
export function buildScoringButtons(grammar: ScoringGrammar): ScoringButtonConfig {
  const clean: CleanButton[] = grammar.targets.map((target) => ({
    label: target.name,
    value: target.value,
    visible: true,
  }));

  if (!grammar.hasAfterblow) return { clean, afterblow: [] };

  const afterblow: AfterblowButton[] = [];
  for (const attacker of grammar.targets) {
    const defenders =
      grammar.afterblowValuation === 'weighted'
        ? grammar.targets
        : [{ name: '', value: grammar.afterblowFixedValue }];
    for (const defender of defenders) {
      afterblow.push({
        label: attacker.name,
        defenderLabel: defender.name,
        attackerPts: attacker.value,
        defenderPts: defender.value,
        visible: true,
      });
    }
  }
  return { clean, afterblow };
}

/**
 * The buttons a bout scores with: its stored buttons, as its scoring unit puts them in force.
 *
 * A venues bout scores a touch, not a target, so it shows one `+1` per side, and, where the
 * pad shows an afterblow button at all (one stored button is visible), one `1-1` (it is still
 * recorded, and wins no venue). Derived at read, never written: the stored buttons stay as
 * `buildScoringButtons` seeded them, so switching the unit back and forth needs no write. The
 * server prices a venues clean hit as 1 whatever value arrives, so a pad holding stale buttons
 * cannot inflate a score.
 *
 * Points mode gives the stored buttons themselves, the same object.
 */
export function buttonsInForce(
  buttons: ScoringButtonConfig,
  unit: ScoringUnit,
): ScoringButtonConfig {
  if (unit !== 'venues') return buttons;
  return {
    clean: [{ label: '', value: 1, visible: true }],
    afterblow: buttons.afterblow.some((button) => button.visible)
      ? [{ label: '', defenderLabel: '', attackerPts: 1, defenderPts: 1, visible: true }]
      : [],
  };
}
