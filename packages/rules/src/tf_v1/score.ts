/**
 * The TF_v1 ranking score, and the aggregates it reads.
 *
 * SCORE = (wins x winBonus + targetPoints) / max(1, timesHit + doublePenalty(doubles))
 * ARCHITECTURE.md 6.1 and 6.2.
 *
 * ── What stayed behind ──────────────────────────────────────────────────────
 * `computeMatchScore` and `isMatchOver` are `Ruleset` CONTRACT methods, and the
 * contract hands them an unvalidated config blob which they must normalise
 * before use. Normalising is resolution, so it needs zod, so those two remain in
 * `@myclash/rulesets`. Everything below is application: give it aggregates or
 * exchanges and it answers with no schema, no registry and no database.
 *
 * The afterblow mode is threaded, not defaulted, wherever it reaches this file.
 * Covered end to end in both modes by
 * `packages/rulesets/test/tf_v1.afterblow-golden.test.ts`.
 */
import { exchangeDeltas, type AfterblowMode } from '../afterblow';
import type { Exchange, Match } from '../domain';
import type { ScoringUnit } from '../match-format';
import { doublePenalty, type DoublePenaltySpec } from './double-penalty';

export const WIN_BONUS = 3;

// ── Per-fighter aggregates ────────────────────────────────────────────────────

export interface FighterAggregates {
  wins: number;
  targetPoints: number;
  timesHit: number;
  doubles: number;
}

/** What an exchange is worth to the bout it was fought in: the Tournament's mode and unit. */
export interface ExchangePricing {
  afterblowMode: AfterblowMode;
  unit: ScoringUnit;
}

/**
 * Compute per-fighter aggregates from non-voided exchanges.
 * ARCHITECTURE.md §6.1.
 *
 * Each exchange is priced as the bout priced it (`exchangeDeltas`, the one pricer): in venues a
 * clean hit is 1 whatever its button, and an afterblow is nothing, neither points nor a time hit
 * (operator, 2026-12-25). This table used to price them by itself, in points: an afterblow left
 * the bout at 0-0 and gave both fighters a point here. `pricing` is required for that reason.
 *
 * `match` is narrowed to the one field this reads. It used to take a whole
 * `Match`, which meant the API's standings builder -- holding PostgREST rows,
 * not domain objects -- had to invent one with `as unknown as Match` and a
 * comment explaining that only two fields were needed. A signature that asks
 * for what it uses removes both.
 */
export function computeAggregates(
  entrantId: string,
  match: Pick<Match, 'redSideId'>,
  exchanges: Exchange[],
  isWinner: boolean,
  { afterblowMode, unit }: ExchangePricing,
): FighterAggregates {
  const mine = match.redSideId === entrantId ? 'red' : 'blue';
  const agg: FighterAggregates = {
    wins: isWinner ? 1 : 0,
    targetPoints: 0,
    timesHit: 0,
    doubles: 0,
  };
  for (const ex of exchanges) {
    if (ex.voided) continue;
    // Both struck at once: no points, and it counts toward the penalty.
    if (ex.type === 'double') agg.doubles += 1;
    agg.targetPoints += exchangeDeltas(ex, afterblowMode, unit)[mine];
    if (ex.firstStrikerColor === null) continue;
    const struckFirst = ex.firstStrikerColor === mine;
    // A clean hit lands on the other fighter. In an afterblow it is the FIRST striker who is hit back.
    if (ex.type === 'clean' && !struckFirst) agg.timesHit += 1;
    if (ex.type === 'afterblow' && struckFirst && unit !== 'venues') agg.timesHit += 1;
  }
  return agg;
}

/**
 * Ranking inputs a ruleset can tune. Both were hardcoded, so a super-admin
 * amending the federal rulebook changed a stored number that nothing read.
 * Omitted values fall back to the federal defaults, so callers that pass
 * nothing (and the FAL 2026 golden test) behave exactly as before.
 */
export interface ScoreOptions {
  winBonus?: number;
  /** Whitelisted key or authored AST — see `double-penalty.ts`. */
  doublePenaltyFormula?: DoublePenaltySpec;
}

/**
 * Compute TF_v1 score for a fighter.
 * ARCHITECTURE.md §6.2:
 *   SCORE = (wins * winBonus + targetPoints) / max(1, timesHit + doublePenalty(doubles))
 *
 * Never divided by less than 1 (operator, 2026-12-25). A Fighter never hit is divided by the penalty
 * alone, and the federal one is 2/3 for two doubles: she scored 16.5 with two doubles, and 11 with none.
 */
export function computeScore(agg: FighterAggregates, opts: ScoreOptions = {}): number {
  const numerator = agg.wins * (opts.winBonus ?? WIN_BONUS) + agg.targetPoints;
  const denominator = agg.timesHit + doublePenalty(agg.doubles, opts.doublePenaltyFormula);
  return numerator / Math.max(1, denominator);
}

// ── Match score ───────────────────────────────────────────────────────────────

/**
 * Compute the full match score from exchanges.
 * Returns scores for both red and blue.
 */
