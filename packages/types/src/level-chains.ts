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
 * - `level_step_after_draw`: a draw ends the bout, so nothing after it is ever played.
 * - `level_bracket_draw`: a bracket bout recorded as a draw sends nobody to the next round.
 */
export type LevelChainFault = 'ends_in_extra_time' | 'level_step_after_draw' | 'level_bracket_draw';

/** The first fault of one chain, or null. `mayDraw`: may a bout of this phase end level? */
export function levelChainFault(
  steps: readonly LevelStep[],
  mayDraw: boolean,
): LevelChainFault | null {
  const last = steps[steps.length - 1];
  if (!last || last.kind === 'extra_time') return 'ends_in_extra_time';
  const draw = steps.findIndex((step) => step.kind === 'draw');
  if (draw === -1) return null;
  if (!mayDraw) return 'level_bracket_draw';
  return draw < steps.length - 1 ? 'level_step_after_draw' : null;
}

/** The keys of a format the check reads. A stored format may be partial. */
export interface LevelChainsFormat {
  levelAtTime?: Partial<MatchFormatConfig['levelAtTime']>;
  teamDuels?: MatchFormatConfig['teamDuels'];
}

/**
 * May a bout of the bracket or the finals be recorded level? Only in a series of duels: there the
 * chain is each duel's, a duel may be drawn, and an extra duel decides the bout.
 */
export const bracketMayDraw = (format: Pick<LevelChainsFormat, 'teamDuels'>): boolean =>
  Boolean(format.teamDuels);

/** The first fault of a format's chains, phase by phase; null when they can all be played. */
export function levelChainsFault(format: LevelChainsFormat): LevelChainFault | null {
  const { pool, swiss, bracket, finals } = format.levelAtTime ?? {};
  const inBracket = bracketMayDraw(format);
  const faults = [
    ...[pool, swiss].map((steps) => steps && levelChainFault(steps, true)),
    ...[bracket, finals].map((steps) => steps && levelChainFault(steps, inBracket)),
  ];
  return faults.find((fault) => fault) ?? null;
}
