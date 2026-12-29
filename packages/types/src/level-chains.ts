/**
 * What is wrong with a level-at-time chain: what the referee does, step after step, with a bout
 * that is level when its time is over. One owner for the organiser's editor, which says it in place
 * and holds the save, and for the API, which refuses it (`assertLevelChainsPlayable`).
 *
 * Types and pure functions, on a subpath: it ships to no page through the package root.
 */
import type { LevelStep, MatchFormatConfig } from '@myclash/rules/pad';

/**
 * - `ends_in_extra_time`: the bout can come back level for ever.
 * - `level_step_never_played`: a draw ends the bout, and sudden death goes on until one side leads,
 *   so nothing after either is ever played.
 * - `level_bracket_draw`: a bracket bout recorded as a draw sends nobody to the next round. So too
 *   in a series of duels: its extra duel is played as a single bracket bout is (ruling 1241).
 * - `level_pool_draw`: the ruleset has no draws, so a Pool or a Swiss bout needs a winner too.
 */
export type LevelDrawFault = 'level_bracket_draw' | 'level_pool_draw';
export type LevelChainFault = 'ends_in_extra_time' | 'level_step_never_played' | LevelDrawFault;

/** The first fault of one chain, or null. `noDraw`: the fault of a draw here, null where it may be. */
export function levelChainFault(
  steps: readonly LevelStep[],
  noDraw: LevelDrawFault | null,
): LevelChainFault | null {
  if (noDraw && steps.some((step) => step.kind === 'draw')) return noDraw;
  const end = steps.findIndex((step) => step.kind !== 'extra_time');
  if (end === -1) return 'ends_in_extra_time';
  return end < steps.length - 1 ? 'level_step_never_played' : null;
}

/** The chains of a format, phase by phase. A stored format may be partial. */
export type LevelChains = Partial<MatchFormatConfig['levelAtTime']>;

/**
 * The first fault of a format's chains; null when they can all be played. `poolDraws`: whether the
 * ruleset has draws at all (its `hasPoolDraws`).
 */
export function levelChainsFault(
  chains: LevelChains = {},
  poolDraws = true,
): LevelChainFault | null {
  const { pool, swiss, bracket, finals } = chains;
  const faults = [
    ...[pool, swiss].map(
      (steps) => steps && levelChainFault(steps, poolDraws ? null : 'level_pool_draw'),
    ),
    ...[bracket, finals].map((steps) => steps && levelChainFault(steps, 'level_bracket_draw')),
  ];
  return faults.find((fault) => fault) ?? null;
}

/**
 * Whether this result of the doubles limit can record a draw: it says so, or the board stands and is
 * level. Only a loss for both cannot. For a ruleset with no draws, whose limit may do neither.
 */
export function doublesMayDraw(outcome: MatchFormatConfig['maxDoubleHitOutcome']): boolean {
  return outcome !== 'double_loss_zero_scores';
}
