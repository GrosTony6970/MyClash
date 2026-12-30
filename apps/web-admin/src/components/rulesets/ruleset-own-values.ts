/**
 * A ruleset's OWN values against the engine's, for the ruleset editor: the ONE owner of what a
 * field shows, whether it is "modified", and what an edit or a Reset leaves stored (operator
 * rulings 59, 60, 134, 136-138, 2026-10-20/22).
 *
 * A ruleset stores only what its author set; a field it does not store follows the engine. So an
 * edit that types the engine's value back empties the field (ruling 137), Reset empties it
 * (ruling 60), and the badge shows when what the field SHOWS differs from the engine (ruling 134).
 * A stored leaf the engine refuses is shown as the engine's value, never thrown on.
 *
 * Pure: no React, no I/O.
 */
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  MatchFormatConfigSchema,
  TFv1ConfigSchema,
  TFv1DefaultConfig,
  type DoublePenaltySpec,
} from '@myclash/rulesets';
import { COUNTS_OF_WHO, EVERY_BOUNDS } from '@myclash/rulesets/team-swap-bounds';
import type { SwapFormat, TeamSwapRule } from '@myclash/types/team-swap';

/** A ruleset's own match format as stored: any subset, keys the box does not show included. */
export type OwnMatchFormat = Record<string, unknown>;

export type PhaseLeaf = 'pool' | 'bracket' | 'finals';
export type BestOfLeaf = 'bestOfPool' | 'bestOfBracket' | 'bestOfFinals';
export type VenuesLeaf = 'venuesPerRoundPool' | 'venuesPerRoundBracket' | 'venuesPerRoundFinals';
/**
 * The match format values the editor's box shows. The time limits are the three phases; the
 * best-of and won-venues leaves are the three phases of `bestOf` and `venuesPerRound`.
 */
export type MatchFormatLeaf =
  | 'pointCap'
  | 'timerMode'
  | 'scoringDirection'
  | 'scoringUnit'
  | 'stopWhenDecided'
  | 'softClockLimitSeconds'
  | 'maxDoubleHits'
  | PhaseLeaf
  | BestOfLeaf
  | VenuesLeaf;
export type LeafValue = number | string | boolean | null;

type PhasedLeaf = PhaseLeaf | BestOfLeaf | VenuesLeaf;
/** Each leaf stored inside a per-phase object: that object's key, and the phase. */
const PHASED: Record<
  PhasedLeaf,
  { parent: 'timeLimitsSeconds' | 'bestOf' | 'venuesPerRound'; phase: PhaseLeaf }
> = {
  pool: { parent: 'timeLimitsSeconds', phase: 'pool' },
  bracket: { parent: 'timeLimitsSeconds', phase: 'bracket' },
  finals: { parent: 'timeLimitsSeconds', phase: 'finals' },
  bestOfPool: { parent: 'bestOf', phase: 'pool' },
  bestOfBracket: { parent: 'bestOf', phase: 'bracket' },
  bestOfFinals: { parent: 'bestOf', phase: 'finals' },
  venuesPerRoundPool: { parent: 'venuesPerRound', phase: 'pool' },
  venuesPerRoundBracket: { parent: 'venuesPerRound', phase: 'bracket' },
  venuesPerRoundFinals: { parent: 'venuesPerRound', phase: 'finals' },
};
const isPhased = (leaf: MatchFormatLeaf): leaf is PhasedLeaf => leaf in PHASED;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function leafSchema(leaf: MatchFormatLeaf) {
  if (!isPhased(leaf)) return MatchFormatConfigSchema.shape[leaf];
  const { parent, phase } = PHASED[leaf];
  const { shape } = MatchFormatConfigSchema;
  if (parent === 'venuesPerRound') return shape.venuesPerRound.unwrap().shape[phase];
  const phases =
    parent === 'bestOf' ? shape.bestOf.unwrap().shape : shape.timeLimitsSeconds.unwrap().shape;
  return phases[phase];
}

/** The engine's value of `leaf`. */
export function engineLeaf(leaf: MatchFormatLeaf): LeafValue {
  if (!isPhased(leaf)) return DEFAULT_MATCH_FORMAT_CONFIG[leaf];
  const { parent, phase } = PHASED[leaf];
  return DEFAULT_MATCH_FORMAT_CONFIG[parent][phase];
}

/** Whether the engine takes `value` for `leaf` (a time limit's null is "no limit"). */
export function acceptsLeaf(leaf: MatchFormatLeaf, value: unknown): boolean {
  return value !== undefined && leafSchema(leaf).safeParse(value).success;
}

function stored(own: OwnMatchFormat, leaf: MatchFormatLeaf): unknown {
  if (!isPhased(leaf)) return own[leaf];
  const { parent, phase } = PHASED[leaf];
  const phases = own[parent];
  return isObject(phases) ? phases[phase] : undefined;
}

/** What the field of `leaf` shows: the ruleset's own value when the engine takes it, else the engine's. */
export function shownLeaf(own: OwnMatchFormat, leaf: MatchFormatLeaf): LeafValue {
  const value = stored(own, leaf);
  return acceptsLeaf(leaf, value) ? (value as LeafValue) : engineLeaf(leaf);
}

export function differsFromEngine(own: OwnMatchFormat, leaf: MatchFormatLeaf): boolean {
  return shownLeaf(own, leaf) !== engineLeaf(leaf);
}

/** `own` without `leaf`: the field follows the engine. An emptied per-phase object goes too. */
export function withoutOwn(own: OwnMatchFormat, leaf: MatchFormatLeaf): OwnMatchFormat {
  const next = { ...own };
  if (!isPhased(leaf)) {
    delete next[leaf];
    return next;
  }
  const { parent, phase } = PHASED[leaf];
  const current = own[parent];
  const phases: Record<string, unknown> = isObject(current) ? { ...current } : {};
  delete phases[phase];
  if (Object.keys(phases).length > 0) next[parent] = phases;
  else delete next[parent];
  return next;
}

/** `own` with `leaf` set to `value`, or without it when that is the engine's value (ruling 137). */
export function withOwn(
  own: OwnMatchFormat,
  leaf: MatchFormatLeaf,
  value: LeafValue,
): OwnMatchFormat {
  if (value === engineLeaf(leaf)) return withoutOwn(own, leaf);
  if (!isPhased(leaf)) return { ...own, [leaf]: value };
  const { parent, phase } = PHASED[leaf];
  const current = own[parent];
  return { ...own, [parent]: { ...(isObject(current) ? current : {}), [phase]: value } };
}

// ── The swap rule (slice 3a, call 3) ─────────────────────────────────────────

/**
 * The ruleset's own swap rule: one value, never three leaves, read by its three keys only. Never
 * through the bounds of `every`: a rule being typed ("4" on the way to "45") stays on screen, and
 * the box's Save waits on `swapHeld` until it fits. The engine holds no rule to follow
 * (`DEFAULT_MATCH_FORMAT_CONFIG` has no `teamSwap`), so anything else reads as none.
 */
export function ownTeamSwap(own: OwnMatchFormat): TeamSwapRule | null {
  const rule = own['teamSwap'];
  if (!isObject(rule)) return null;
  const { count, every, who } = rule;
  const known =
    typeof count === 'string' &&
    Object.hasOwn(EVERY_BOUNDS, count) &&
    typeof every === 'number' &&
    typeof who === 'string' &&
    Object.hasOwn(COUNTS_OF_WHO, who);
  return known
    ? { count: count as TeamSwapRule['count'], every, who: who as TeamSwapRule['who'] }
    : null;
}

/**
 * What the ruleset's swap rule is played with: the unit, best-of and direction the box shows (its
 * own, else the engine's). An engine with no venues (Points cap) scores in points. A Swiss best-of
 * the box does not show (set by Import or the API) is read as stored, so survivor's one check sees
 * every phase.
 */
export function swapScoringOf(
  own: OwnMatchFormat,
  hasVenues: boolean,
): Omit<SwapFormat, 'teamSwap'> {
  const venues = hasVenues && shownLeaf(own, 'scoringUnit') === 'venues';
  const swiss = isObject(own['bestOf']) ? own['bestOf']['swiss'] : undefined;
  return {
    scoringUnit: venues ? 'venues' : 'points',
    bestOf: {
      ...(typeof swiss === 'number' && { swiss }),
      pool: shownLeaf(own, 'bestOfPool') as number,
      bracket: shownLeaf(own, 'bestOfBracket') as number,
      finals: shownLeaf(own, 'bestOfFinals') as number,
    },
    scoringDirection: shownLeaf(own, 'scoringDirection') as SwapFormat['scoringDirection'],
  };
}

/** `own` with `rule` stored whole; "No swap rule" leaves the key out (a ruleset saves whole). */
export function withTeamSwap(own: OwnMatchFormat, rule: TeamSwapRule | null): OwnMatchFormat {
  const next = { ...own };
  delete next['teamSwap'];
  return rule ? { ...next, teamSwap: rule } : next;
}

/** What a Save stores: null when the ruleset sets nothing of its own. */
export function storedOwn(own: OwnMatchFormat): OwnMatchFormat | null {
  return Object.keys(own).length > 0 ? own : null;
}

/**
 * `own` for a ruleset with no draws: without a Pool or Swiss chain that records one, nor a doubles limit
 * that may. The box shows neither, and a copy of a customised TF v1 holds both, written there by its
 * Tournament: left in, the API refuses the save and the author has nothing to correct.
 */
export function withoutPoolDraws(own: OwnMatchFormat): OwnMatchFormat {
  const next = { ...own };
  if (isObject(own['levelAtTime'])) {
    const chains = Object.entries(own['levelAtTime']).filter(
      ([phase, steps]) => !['pool', 'swiss'].includes(phase) || !recordsDraw(steps),
    );
    next['levelAtTime'] = Object.fromEntries(chains);
    if (chains.length === 0) delete next['levelAtTime'];
  }
  if (own['maxDoubleHitOutcome'] !== 'double_loss_zero_scores') delete next['maxDoubleHitOutcome'];
  return next;
}

const recordsDraw = (steps: unknown): boolean =>
  Array.isArray(steps) && steps.some((step) => isObject(step) && step['kind'] === 'draw');

// ── The TF_v1 dials (ruling 136) ─────────────────────────────────────────────

/** A TF_v1 ruleset's own win bonus and double penalty, each absent when it follows the engine. */
export interface OwnCoded {
  winBonus?: number;
  doublePenaltyFormula?: DoublePenaltySpec;
}
export type Dial = keyof OwnCoded;

const ENGINE_DIALS: Required<OwnCoded> = {
  winBonus: TFv1DefaultConfig.winBonus,
  doublePenaltyFormula: TFv1DefaultConfig.doublePenaltyFormula,
};

/** "No double-hit penalty" on a TF_v1 ruleset: the engine's '0' formula (ruling 138). */
export const NO_DOUBLE_PENALTY: DoublePenaltySpec = '0';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function engineDial<K extends Dial>(dial: K): Required<OwnCoded>[K] {
  return ENGINE_DIALS[dial];
}

export function shownDial<K extends Dial>(own: OwnCoded, dial: K): Required<OwnCoded>[K] {
  return (own[dial] ?? ENGINE_DIALS[dial]) as Required<OwnCoded>[K];
}

export function dialDiffers(own: OwnCoded, dial: Dial): boolean {
  return !same(shownDial(own, dial), ENGINE_DIALS[dial]);
}

export function withoutDial(own: OwnCoded, dial: Dial): OwnCoded {
  const next = { ...own };
  delete next[dial];
  return next;
}

export function withDial<K extends Dial>(
  own: OwnCoded,
  dial: K,
  value: Required<OwnCoded>[K],
): OwnCoded {
  return same(value, ENGINE_DIALS[dial]) ? withoutDial(own, dial) : { ...own, [dial]: value };
}

/** Whether the engine takes `value` as a win bonus. */
export function acceptsWinBonus(value: number | null): boolean {
  return value !== null && TFv1ConfigSchema.safeParse({ winBonus: value }).success;
}
