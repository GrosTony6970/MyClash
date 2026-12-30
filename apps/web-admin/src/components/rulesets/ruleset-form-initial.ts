/**
 * Hydration shared by every RulesetForm mount (super-admin edit, org
 * read-only edit, org clone): turn a `custom_rulesets` row into the
 * form's own match format, double-penalty formula, TF v1 dials, targets and
 * afterblow.
 *
 * The form starts from the ruleset's OWN values, exactly as stored (operator
 * ruling 59): nothing is filled in, so a field the ruleset does not store stays
 * empty and follows the engine. What the box shows for it is
 * `ruleset-own-values`' business. For TF v1 and its copies the store is the
 * `tf_config` JSONB column (the PATCH writes `tfConfig`), and so for the match
 * format of any other built-in; for a club formula
 * ruleset it is the flat `match_format_defaults` / `double_penalty_formula`
 * columns. Reading the wrong one is the bug where the org view of TF v1 showed
 * the editor's own fallbacks instead of the configured values.
 *
 * Pure: no React, no I/O.
 */

import {
  DEFAULT_TARGETS,
  type DoublePenaltySpec,
  type FormulaDoublePenalty,
  type Target,
} from '@myclash/rulesets';
import { DEFAULT_AFTERBLOW_GRAMMAR, type AfterblowGrammar } from './AfterblowGrammarEditor';
import { rulesetEditorKind } from './ruleset-kind';
import type { OwnCoded, OwnMatchFormat } from './ruleset-own-values';

export interface RulesetRowLike {
  code: string;
  /** Set on a coded fork: the built-in coded engine it reuses (e.g. 'TF_v1'). */
  base_code?: string | null;
  match_format_defaults: OwnMatchFormat | null;
  double_penalty_formula: FormulaDoublePenalty | null;
  /** False: no draws in its Pools (migration 0373). */
  has_pool_draws?: boolean;
  /** The grammar columns (migrations 0143/0145). Null on a row predating them. */
  targets?: Target[] | null;
  has_afterblow?: boolean | null;
  afterblow_mode?: 'full' | 'deductive' | null;
  afterblow_valuation?: 'fixed' | 'weighted' | null;
  afterblow_fixed_value?: number | null;
  tf_config?: {
    winBonus?: number;
    targets?: Target[];
    targetValues?: { deepTarget?: number; shallowTarget?: number };
    matchFormat?: OwnMatchFormat;
    doublePenaltyFormula?: DoublePenaltySpec;
  } | null;
}

/**
 * Named targets for the form: what the engine plays. A TF v1 ruleset plays
 * `tf_config.targets`, else the engine's own (its defaults always hold a list, so
 * a stored legacy `targetValues` pair alone is never read, and the flat column is
 * the Discover card's count, not what is scored). A club formula ruleset plays
 * its `targets` column.
 */
function initialTargets(row: RulesetRowLike, isCoded: boolean): Target[] {
  const own = isCoded ? row.tf_config?.targets : row.targets;
  return own && own.length > 0 ? own : [...DEFAULT_TARGETS];
}

/** The TF v1 dials the ruleset stores as its own: absent ones follow the engine. */
function initialOwnCoded(tfCfg: NonNullable<RulesetRowLike['tf_config']>): OwnCoded {
  const own: OwnCoded = {};
  if (tfCfg.winBonus !== undefined) own.winBonus = tfCfg.winBonus;
  if (tfCfg.doublePenaltyFormula !== undefined) {
    own.doublePenaltyFormula = tfCfg.doublePenaltyFormula;
  }
  return own;
}

export function rulesetFormInitial(row: RulesetRowLike): {
  ownMatchFormat: OwnMatchFormat;
  ownCoded: OwnCoded;
  /** A club formula ruleset's own double penalty (a TF v1 ruleset's is in `ownCoded`). */
  doublePenaltyFormula: FormulaDoublePenalty | null;
  hasPoolDraws: boolean;
  targets: Target[];
  afterblow: AfterblowGrammar;
} {
  const kind = rulesetEditorKind(row.code, row.base_code);
  const isCoded = kind === 'tf';
  const tfCfg = row.tf_config ?? {};
  // A built-in keeps its match format in tf_config, where its Tournaments read it (ruling 139).
  const ownFormat = kind === 'formula' ? row.match_format_defaults : tfCfg.matchFormat;

  return {
    ownMatchFormat: { ...(ownFormat ?? {}) },
    ownCoded: isCoded ? initialOwnCoded(tfCfg) : {},
    doublePenaltyFormula: kind === 'formula' ? (row.double_penalty_formula ?? null) : null,
    hasPoolDraws: row.has_pool_draws !== false,
    targets: initialTargets(row, isCoded),
    afterblow: {
      // TF_v1's afterblow grammar is federal and lives in code, not the row —
      // its columns are null on the mirror. Default to the federal fixed/1/full,
      // so the read-only-for-TF_v1 controls show its real behaviour.
      hasAfterblow: row.has_afterblow ?? (isCoded ? true : DEFAULT_AFTERBLOW_GRAMMAR.hasAfterblow),
      afterblowValuation: row.afterblow_valuation ?? DEFAULT_AFTERBLOW_GRAMMAR.afterblowValuation,
      afterblowFixedValue:
        row.afterblow_fixed_value ?? DEFAULT_AFTERBLOW_GRAMMAR.afterblowFixedValue,
      afterblowMode:
        row.afterblow_mode ?? (isCoded ? 'deductive' : DEFAULT_AFTERBLOW_GRAMMAR.afterblowMode),
    },
  };
}
