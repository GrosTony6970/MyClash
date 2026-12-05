/**
 * @myclash/rulesets — public API
 */

// Types
export type {
  Ruleset,
  Exchange,
  ExchangeType,
  StrikerColor,
  Match,
  ScoredMatch,
  ScorePoolFightersInput,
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
export { BestOfConfigSchema, TeamDuelsSchema } from './series-schema';
export {
  DEFAULT_MATCH_FORMAT_CONFIG,
  LevelAtTimeConfigSchema,
  LevelChainSchema,
  LevelStepSchema,
  MatchFormatConfigSchema,
  ScoringDirectionSchema,
  TimerModeSchema,
  applyScoringDirection,
  computeMatchFormatScore,
  displayClockMs,
  EDITION_2026_10,
  effectiveTimeLimitSeconds,
  evaluateRound,
  getEffectiveBestOf,
  getEffectiveMatchTimeLimitSeconds,
  getEffectiveMaxDoubles,
  getPointCapWinnerSideId,
  isMedalMatchLabel,
  isPointCapReached,
  pointCapEndsBout,
  boutOutcomes,
  chainAllowsLevelEnd,
  isDoubleLossBout,
  isSoftClockLocked,
  leadingColor,
  maxDoubleHitEndReason,
  maxDoubleHitZeroesScores,
  formatInForce,
  normalizeMatchFormatConfig,
  parseMatchFormatConfig,
  pendingLevelStep,
  pointCapWinnerColor,
  roundWinTarget,
  seriesResult,
  timeIsFinished,
  winnerColorFrom,
} from './match-format';
export type {
  BoutOutcome,
  DecisionEdition,
  LevelStep,
  MatchFormatConfig,
  MaxDoubleHitEndReason,
  MaxDoubleHitOutcome,
  RoundEvaluation,
  RoundScorer,
  ScoringDirection,
  TimerMode,
} from './match-format';

// Forfeit policies
export {
  BLACK_CARD_REASONS,
  BlackCardEffectSchema,
  COUNTED_FORFEIT_REASONS,
  FORFEIT_REASONS,
  forfeitOutcomeOf,
  ForfeitReasonRuleSchema,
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

// TF_v1 ruleset
export { TF_v1, TF_v1_1_0_0 } from './tf_v1';
export { TFv1ConfigSchema, TFv1DefaultConfig } from './tf_v1/config';
export type { TFv1Config } from './tf_v1/config';
// TF_v1 as a club formula ruleset: what a copy of TF_v1 starts from.
export { tfV1AsFormula } from './tf_v1/as-formula';
export type { TfV1AsFormula } from './tf_v1/as-formula';
// Named targets — the grammar half of a ruleset. Exported so the API validates
// authored targets against the same schema the engine parses.
export {
  TargetSchema,
  TargetsSchema,
  AuthoredTargetsSchema,
  DEFAULT_TARGETS,
  MAX_TARGETS,
  MAX_STORED_TARGET_VALUE,
  MAX_AUTHORED_TARGET_VALUE,
  withDerivedTargets,
  type Target,
} from './tf_v1/targets';
export { computeMatchScore, isMatchOver } from './tf_v1';
export { doublePenalty, computeScore, computeAggregates } from './tf_v1/score';
// The double-penalty whitelist. Exported so the API validates authored formulas
// against the same keys the engine dispatches on, instead of eval'ing a string.
export {
  DOUBLE_PENALTY_FORMULAS,
  DOUBLE_PENALTY_FORMULA_KEYS,
  DOUBLE_PENALTY_VARIABLE,
  DEFAULT_DOUBLE_PENALTY_FORMULA,
  FEDERAL_DOUBLE_PENALTY_AST,
  DoublePenaltySpecSchema,
  evaluateDoublePenaltyAst,
  isDoublePenaltyAst,
  formatDoublePenalty,
  type DoublePenaltyFormula,
  type DoublePenaltySpec,
} from './tf_v1/double-penalty';

// Generic_PointsCap ruleset
export {
  Generic_PointsCap,
  Generic_PointsCap_1_0_0,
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
  isVariableKey,
  previewFormulaScoring,
  DEFAULT_PREVIEW_SAMPLES,
} from './formula';
export type {
  BinaryOperator,
  DerivedFighterStats,
  FormulaConfig,
  FormulaConstants,
  FormulaNode,
  FormulaScope,
  FormulaScoringPreview,
  FormulaScoringSampleRow,
  RenderFormulaOptions,
  Tiebreaker,
  VariableKey,
} from './formula';

// Ruleset lineage (fork-vs-parent bucket diff)
export { diffRulesetBuckets, projectRulesetBuckets } from './lineage';
export type { BucketStatus, BucketDiff, RulesetBucketInputs, RulesetBucketRow } from './lineage';
export { diffPenaltyBucket, projectPenaltyBucketFromLive } from './penalty-lineage';

// Content-hash identity (canonical serialization; sha256 lives in the API)
export {
  canonicalizeScoringBehaviour,
  canonicalizePenaltyDefinition,
  stableStringify,
} from './content-hash';
export type {
  ScoringBehaviourInput,
  CodedScoringBehaviour,
  FormulaScoringBehaviour,
  ScoringGrammarInput,
  PenaltyBehaviourInput,
} from './content-hash';

// What changed in a Tournament's scoring rules, and which changes the rules lock refuses
export { buttonValuesOf, clockLocks, lockedChanges, scoringDiff } from './scoring-diff';
export { forfeitRulesChanges } from './forfeit-rules-diff';
export type { ButtonValues, RulesClock, ScoringSide } from './scoring-diff';

// Penalty rulesets
export {
  computeDirectPenaltySanction,
  computePenaltySanction,
  normalizePenaltyCard,
  parsePenaltyRulesetCsv,
  penaltyCausesMatchForfeit,
  penaltyScoreDelta,
} from './penalties';
export type {
  ExistingPenaltyForSanction,
  PenaltyAccumulationScope,
  PenaltyCard,
  PenaltyRulesetDefinition,
  PenaltyRulesetEntry,
  PenaltyRulesetMetadata,
  PenaltySanctionResult,
  PenaltySource,
} from './penalties';
