/**
 * @myclash/rulesets — public API
 */

// Types
export type {
  Ruleset,
  Exchange,
  Match,
  AfterblowMode,
  MatchScore,
  MatchEndDecision,
  FighterAggregates,
  StandingsColumn,
  RankingRule,
  RulesetMetadata,
} from './types';

// Registry
export { RulesetRegistry } from './registry';
export { TeamDuelsSchema } from './series-schema';
export {
  DEFAULT_MATCH_FORMAT_CONFIG,
  MatchFormatConfigSchema,
  EDITION_2026_10,
  effectiveTimeLimitSeconds,
  evaluateRound,
  getEffectiveBestOf,
  getPointCapWinnerSideId,
  boutOutcomes,
  isDoubleLossBout,
  leadingColor,
  formatInForce,
  normalizeMatchFormatConfig,
  parseMatchFormatConfig,
  pendingLevelStep,
  pointCapWinnerColor,
  seriesResult,
  timeIsFinished,
} from './match-format';
export type {
  BoutOutcome,
  DecisionEdition,
  LevelStep,
  MatchFormatConfig,
  MaxDoubleHitEndReason,
  RoundEvaluation,
} from './match-format';

// Forfeit policies
export {
  BLACK_CARD_REASONS,
  BlackCardEffectSchema,
  COUNTED_FORFEIT_REASONS,
  FORFEIT_REASONS,
  forfeitOutcomeOf,
  ForfeitReasonSchema,
  ForfeitRulesInForceSchema,
  ForfeitRulesPatchSchema,
  ForfeitRulesSchema,
  isBlackCardReason,
  isOverrideReason,
  OVERRIDE_OUTCOME,
  OVERRIDE_REASONS,
} from './forfeits';
export type { BlackCardEffect, BlackCardReason, ForfeitOutcome, ForfeitReason } from './forfeits';

// Every built-in engine, each version of it
export { BUILT_IN_RULESETS } from './built-ins';

// The three Wessex League rulesets
export {
  startWithoutPoolDraws,
  Wessex_League,
  Wessex_League_Doubles,
  Wessex_League_Wins,
  WessexConfigSchema,
  wessexDefaultConfig,
} from './wessex';
export type { WessexConfig } from './wessex';

// TF_v1 ruleset
export { TF_v1, TF_v1_1_0_0 } from './tf_v1';
export { TFv1ConfigSchema, TFv1DefaultConfig } from './tf_v1/config';
export type { TFv1Config } from './tf_v1/config';
// TF_v1 as a club formula ruleset: what a copy of TF_v1 starts from.
export { tfV1AsFormula } from './tf_v1/as-formula';
// The other built-ins, for the same.
export { builtInAsFormula, type BuiltInAsFormula } from './built-in-as-formula';
// Named targets — the grammar half of a ruleset. Exported so the API validates
// authored targets against the same schema the engine parses.
export {
  AuthoredTargetsSchema,
  DEFAULT_TARGETS,
  MAX_TARGETS,
  MAX_AUTHORED_TARGET_VALUE,
  type Target,
} from './tf_v1/targets';
export { doublePenalty, computeScore, computeAggregates } from './tf_v1/score';
// The double-penalty whitelist. Exported so the API validates authored formulas
// against the same keys the engine dispatches on, instead of eval'ing a string.
export {
  DOUBLE_PENALTY_FORMULA_KEYS,
  DOUBLE_PENALTY_VARIABLE,
  FEDERAL_DOUBLE_PENALTY_AST,
  DoublePenaltySpecSchema,
  FormulaDoublePenaltySchema,
  isDoublePenaltyAst,
  type DoublePenaltySpec,
  type FormulaDoublePenalty,
} from './tf_v1/double-penalty';

// Generic_PointsCap ruleset
export {
  Generic_PointsCap,
  GenericPointsCapConfigSchema,
  GenericPointsCapDefaultConfig,
} from './generic_points_cap';
export type { GenericPointsCapConfig } from './generic_points_cap';

// FormulaRuleset (data-driven, DB-authored)
export {
  DEFAULT_FORMULA_CONSTANTS,
  FORMULA_VARIABLE_KEYS,
  FormulaConfigSchema,
  FormulaConstantsSchema,
  FormulaNodeSchema,
  TiebreakerSchema,
  createFormulaRuleset,
  buildFormulaScope,
  TIEBREAK_VARIABLES,
  type RulesetGrammar,
  deriveFighterStats,
  evaluateFormula,
  renderFormula,
  previewFormulaScoring,
} from './formula';
export type {
  BinaryOperator,
  FormulaConfig,
  FormulaConstants,
  FormulaNode,
  FormulaScoringPreview,
  Tiebreaker,
  VariableKey,
} from './formula';

// Ruleset lineage (fork-vs-parent bucket diff)
export { diffRulesetBuckets, projectRulesetBuckets } from './lineage';
export type { BucketStatus, BucketDiff, RulesetBucketInputs } from './lineage';
export { diffPenaltyBucket, projectPenaltyBucketFromLive } from './penalty-lineage';

// Content-hash identity (canonical serialization; sha256 lives in the API)
export {
  canonicalizeScoringBehaviour,
  canonicalizePenaltyDefinition,
  stableStringify,
} from './content-hash';
export type { ScoringBehaviourInput, PenaltyBehaviourInput } from './content-hash';

// What changed in a Tournament's scoring rules, and which changes the rules lock refuses
export { buttonValuesOf, clockLocks, lockedChanges, scoringDiff } from './scoring-diff';
export { forfeitRulesChanges } from './forfeit-rules-diff';
export type { RulesClock } from './scoring-diff';

// Penalty rulesets
export {
  computeDirectPenaltySanction,
  computePenaltySanction,
  parsePenaltyRulesetCsv,
} from './penalties';
export type { ExistingPenaltyForSanction, PenaltyCard, PenaltyRulesetEntry } from './penalties';
