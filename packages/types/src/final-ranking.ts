/**
 * Final-ranking computation for an elimination bracket — shared by the admin
 * Final ranking page, the public tournament page, and the API (fighter career
 * placements, league standings) so every surface renders the exact same order.
 * Adds a tiebreak by the standings of the phase before it (the Pools, or a Swiss phase with no
 * Pools: rulings 1873, 1874), and a tail of everyone there who didn't reach the bracket.
 *
 * SINGLE ELIMINATION order:
 *   1. Champion  = winner of the Final
 *   2. Runner-up = loser of the Final
 *   3rd / 4th    = winner / loser of the Bronze (3rd-place) match, when one
 *                  exists; otherwise the two Semi-final losers, ranked by the
 *                  Pool standings (so the rule "separate same-phase fighters by
 *                  the Pool standings" still applies when there's no playoff).
 *   then         = the losers of each earlier round, grouped by the round they
 *                  were eliminated in (deepest first), and WITHIN a round
 *                  ordered by the Pool standings (decision 40), name as a stable
 *                  fallback.
 *
 * DOUBLE ELIMINATION order lives in `final-ranking-double-elim.ts` — it varies
 * with the podium model and the repechage cutoff, so it needs the room. Both
 * orderings share `Ranking` and `winnerLoser` from `final-ranking-core.ts`, so
 * they cannot disagree about who won a match or how ties break.
 *
 * Every entrant is keyed by its side key (`sideKey`): a Fighter's Registration
 * id, or a team's id in a team Tournament.
 *
 * Winner of a match is the recorded `winnerSideId` when present —
 * forfeits and black cards can complete a match with the LOWER score winning
 * (e.g. an injury forfeit keeps the current 5-3 but awards the opponent).
 * Score comparison is only the fallback for slots without a recorded winner.
 * Pure: no React, no I/O.
 */

import {
  Ranking,
  losersByRound,
  winnerLoser,
  type FinalRankingEntry,
  type FinalRankingResultKind,
  type LevelRun,
  type PoolEntry,
  type RankingBracketShape,
  type RankingSlot,
} from './final-ranking-core';
import type { LevelPick } from './level-picks';
import { extractBronzeMatch } from './bracket-bronze';
import { orderDoubleElim } from './final-ranking-double-elim';

export type {
  FinalRankingAnswer,
  FinalRankingBracketSection,
  FinalRankingEntry,
  FinalRankingResultKind,
  LevelRun,
  PoolEntry,
  RankingBracketShape,
  RankingSlot,
  SecondChanceTarget,
} from './final-ranking-core';

function orderSingleElim(slots: RankingSlot[], bronzeSlotId: string | null, r: Ranking): boolean {
  const maxRound = slots.reduce((m, s) => Math.max(m, s.round), 0);
  const bronzeSlot = bronzeSlotId
    ? (slots.find((s) => s.id === bronzeSlotId) ?? null)
    : extractBronzeMatch(slots, 'single_elim').bronze;

  // Main bracket = everything but the bronze/consolation slot, so each fighter
  // loses at most once and the Final is the only match at maxRound.
  const mainSlots = bronzeSlot ? slots.filter((s) => s.id !== bronzeSlot.id) : slots;
  const finalSlot =
    mainSlots.find((s) => s.round === maxRound && s.position === 1) ??
    mainSlots.find((s) => s.round === maxRound) ??
    null;

  // The ranking is only meaningful once the Final is decided — until then the
  // bracket is mid-play and earlier-round placements (and the non-bracket tail)
  // would be numbered wrong. 1st / 2nd come from the Final.
  const finalWl = finalSlot ? winnerLoser(finalSlot) : null;
  if (!finalWl) return false;
  r.push(finalWl.winner, 'champion');
  r.push(finalWl.loser, 'runnerUp');

  // 3rd / 4th — the Bronze match decides when present.
  if (bronzeSlot) {
    const wl = winnerLoser(bronzeSlot);
    if (wl) {
      r.push(wl.winner, 'third');
      r.push(wl.loser, 'fourth');
    }
  }

  // Everyone else in the bracket: grouped by the round they lost in (the Final
  // is already handled). With a bronze match the Semi-final losers are already
  // placed (3rd/4th) and skipped here; without one they fall into the
  // maxRound-1 group and get separated by the Pool standings.
  const byRound = losersByRound(
    mainSlots.filter((s) => s.round !== maxRound),
    r,
  );
  for (const round of [...byRound.keys()].sort((a, b) => b - a)) {
    r.pushRound(byRound.get(round)!, { eliminationRound: round });
  }
  return true;
}

/**
 * Build the shape argument from a `getTournamentBracket()`-style payload, so
 * every call site derives it identically instead of hand-casting `phaseType`.
 * Anything that isn't explicitly `double_elim` reads as single-elim, which is
 * the safe default for legacy phases with no shape recorded.
 */
export function rankingBracketShape(bracket: {
  phaseType?: string | null;
  wbRounds?: number | null;
  lbRounds?: number | null;
  secondChanceTarget?: string | null;
  bronzeMatch?: boolean | null;
  repechageEntryRound?: number | null;
}): RankingBracketShape {
  return {
    phaseType:
      bracket.phaseType === 'double_elim'
        ? 'double_elim'
        : // A Swiss phase has no bracket at all, so it must NOT fall through to
          // the single-elim default the way an unrecorded legacy shape does.
          bracket.phaseType === 'swiss'
          ? 'swiss'
          : 'single_elim',
    wbRounds: bracket.wbRounds ?? null,
    lbRounds: bracket.lbRounds ?? null,
    // Phases generated before the podium options shipped carry neither field;
    // both defaults reproduce the classical bracket they were built as.
    secondChanceTarget: bracket.secondChanceTarget === 'bronze' ? 'bronze' : 'gold',
    bronzeMatch: bracket.bronzeMatch ?? null,
    repechageEntryRound: bracket.repechageEntryRound ?? null,
  };
}

/** The final places, and the runs of level sides the organiser is asked about. No entry: not decided. */
export interface FinalPlaces {
  entries: FinalRankingEntry[];
  levelRuns: LevelRun[];
}

/** `finalPlaces` with no pick, its entries alone. */
export function computeFinalRanking(
  slots: RankingSlot[],
  poolEntries: PoolEntry[],
  bronzeSlotId?: string | null,
  bracket?: RankingBracketShape | null,
): FinalRankingEntry[] {
  return finalPlaces(slots, poolEntries, { bronzeSlotId, bracket }).entries;
}

/** `picks`: what the organiser answered about level sides, newest first. */
export function finalPlaces(
  slots: RankingSlot[],
  poolEntries: PoolEntry[],
  {
    bronzeSlotId,
    bracket,
    picks,
    before = 'pool',
  }: {
    bronzeSlotId?: string | null | undefined;
    bracket?: RankingBracketShape | null | undefined;
    picks?: readonly LevelPick[] | undefined;
    /** What `poolEntries` are: the Pool standings, or those of a Swiss phase with no Pools (1873, 1874). */
    before?: 'pool' | 'swiss' | undefined;
  } = {},
): FinalPlaces {
  const r = new Ranking(poolEntries, picks);

  // Every side that appears anywhere in the bracket — used to keep the
  // non-bracket tail (pool-only entrants) strictly below all bracket entrants,
  // even bracket entrants not yet placed (an in-progress bracket).
  const bracketSideIds = new Set<string>();
  for (const s of slots) {
    if (s.redSideId) bracketSideIds.add(s.redSideId);
    if (s.blueSideId) bracketSideIds.add(s.blueSideId);
  }

  // Swiss and Pools alone have no slots to read: the standings ARE the result.
  if (bracket?.phaseType === 'swiss') r.pushGroup(poolEntries, swissResultKind);
  if (bracket?.phaseType === 'pools') r.pushGroup(poolEntries, () => 'pool');
  if (bracket?.phaseType === 'swiss' || bracket?.phaseType === 'pools') return placesOf(r);

  const decided =
    bracket?.phaseType === 'double_elim'
      ? orderDoubleElim(slots, bracket, r)
      : orderSingleElim(slots, bronzeSlotId ?? null, r);
  if (!decided) return { entries: [], levelRuns: [] };

  // Tail: everyone who competed in the pools (or the Swiss phase) but never reached the
  // bracket, ranked by those standings. Kept strictly below all bracket entrants.
  const nonBracket = poolEntries.filter((e) => !bracketSideIds.has(e.entrantId));
  r.pushGroup(nonBracket, () => before);

  return placesOf(r);
}

const placesOf = ({ entries, levelRuns }: Ranking): FinalPlaces => ({ entries, levelRuns });

/**
 * How somebody finished in a Swiss phase that decides its own winner. A medal is a medal however it
 * was won, and everyone below fourth is 'swiss' rather than 'round': nobody was eliminated in a round.
 * Never 'pool', which means "never reached the bracket".
 */
function swissResultKind(place: number): FinalRankingResultKind {
  if (place === 1) return 'champion';
  if (place === 2) return 'runnerUp';
  if (place === 3) return 'third';
  if (place === 4) return 'fourth';
  return 'swiss';
}
