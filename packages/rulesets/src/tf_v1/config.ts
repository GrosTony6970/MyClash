/**
 * packages/rulesets/src/tf_v1/config.ts
 *
 * TF_v1 configuration schema (Zod) and defaults.
 * Matches ARCHITECTURE.md §6.5.
 *
 * AGENTS.md hard rule #5: no eval, no Function(). The double_penalty_formula
 * is a whitelisted key, not an evaluated expression.
 */
import { z } from 'zod';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  MatchFormatConfigSchema,
  parseMatchFormatConfig,
} from '../match-format';
import { DEFAULT_DOUBLE_PENALTY_FORMULA, DoublePenaltySpecSchema } from './double-penalty';
import { DEFAULT_TARGETS, TargetsSchema, withDerivedTargets } from './targets';

/**
 * No forfeit or disqualification rule lives here: the penalty ruleset owns them all (operator
 * rulings 63 and 68, 2026-10-20). A stored `forfeitPolicy` or `tournamentPolicy` key is stripped
 * by the parse, like every key this object does not name.
 */
const TFv1ConfigObjectSchema = z.object({
  /**
   * Points added to the numerator per pool win.
   *
   * `min(0)`, not `positive()`: a ruleset where wins carry no bonus — score is
   * purely the hits ratio — is a legitimate house rule, and the organizer UI
   * has always offered 0 on this spinner. Requiring >= 1 meant the field
   * accepted a value the save then rejected with a raw Zod message.
   */
  winBonus: z.number().int().min(0).default(3),
  /**
   * Named targets — any count, any names. The grammar half of the ruleset.
   * Derived from the legacy `targetValues` pair when absent (see
   * `withDerivedTargets`), so a config written before this field existed keeps
   * parsing and lands with the same two values it always had.
   */
  targets: TargetsSchema.default(DEFAULT_TARGETS),
  /**
   * @deprecated Superseded by `targets`. Retained so the admin surfaces and
   * API paths that still read the pair keep working while they migrate; the
   * preprocess above derives `targets` FROM this, never the reverse, so
   * `targets` is the one to read.
   */
  targetValues: z
    .object({
      deepTarget: z.number().int().positive().default(2),
      shallowTarget: z.number().int().positive().default(1),
    })
    .default({ deepTarget: 2, shallowTarget: 1 }),
  matchFormat: z
    .preprocess((value) => parseMatchFormatConfig(value), MatchFormatConfigSchema)
    .default(DEFAULT_MATCH_FORMAT_CONFIG),
  /**
   * Either a whitelisted formula KEY (selecting one of DOUBLE_PENALTY_FORMULAS)
   * or an authored `FormulaNode` AST evaluated by our own `evaluateFormula`.
   * Never eval'd in either form — see the docblock on `double-penalty.ts`.
   *
   * Widening key → key|AST is a strict superset, so every stored 'n*(n-1)/3'
   * keeps validating. The DEFAULT stays the federal KEY rather than the
   * equivalent AST: they are bit-identical, and keeping the key leaves
   * `TFv1DefaultConfig` — and the metadata string every admin surface renders
   * off it — unchanged.
   */
  doublePenaltyFormula: DoublePenaltySpecSchema.default(DEFAULT_DOUBLE_PENALTY_FORMULA),
  /**
   * Rank the Pools per bout fought. For a club FORMULA ruleset, whose settings this schema parses
   * too: TF_v1 and its forks do not offer it (`hasPerBout`), and the API refuses it there.
   */
  comparePerBout: z.boolean().optional(),
});

/**
 * Wrapped in a preprocess so `targets` can be derived from the sibling
 * `targetValues` key. Only `.parse()` is ever called on this schema, so the
 * ZodObject -> ZodEffects change is invisible to callers.
 */
export const TFv1ConfigSchema = z.preprocess(withDerivedTargets, TFv1ConfigObjectSchema);

export type TFv1Config = z.infer<typeof TFv1ConfigSchema>;

export const TFv1DefaultConfig: TFv1Config = TFv1ConfigSchema.parse({});
