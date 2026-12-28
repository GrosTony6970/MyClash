/**
 * Shared vocabulary for final-ranking computation: the slot/entry shapes, the
 * winner-resolution rule, and the accumulator that assigns place numbers.
 *
 * Split out of `final-ranking.ts` so the single-elim and double-elim orderings
 * can each live in a readable module while provably sharing one definition of
 * "who won" and one place counter. Re-exported from `final-ranking.ts`, which
 * stays the public entry point.
 *
 * A side is a Fighter's Registration or a team (ADR-022): every key here is a side key
 * (`sideKey`), the Registration id or the team id, so a team bracket ranks its teams.
 *
 * Two sides that only their names part are never parted in silence (operator, 2026-12-27): the
 * organiser says who comes first, or that they share the place (`LevelPick`). Until then the places
 * are open (`levelRuns`), and the API shows no final ranking.
 *
 * Pure: no React, no I/O.
 */

import { pickedParts, type LevelPick } from './level-picks';
import type { BracketSideWire, BracketSlotWire } from './bracket-side';

/**
 * A bracket slot as the ranking reads it: the fields of the slot both bracket reads send
 * (`BracketSlotWire`), so a field renamed on the wire is a compile error here. `winnerSideId` is
 * the recorded winner, authoritative over the scores: a forfeit can award the lower score.
 */
export type RankingSlot = Pick<
  BracketSlotWire,
  | 'id'
  | 'round'
  | 'position'
  | 'status'
  | 'redSideId'
  | 'blueSideId'
  | 'winnerSideId'
  | 'red'
  | 'blue'
  | 'redScore'
  | 'blueScore'
>;

/** An entrant of the pools (every Fighter or team that competed in them). */
export interface PoolEntry {
  /** The side key (`sideKey`): the Registration id, or the team id. */
  entrantId: string;
  kind: BracketSideWire['kind'];
  /** The side's label: the Fighter's name, or the team's. */
  fighterName: string;
  clubAbbrev: string | null;
  /** A team's colour name (`TOURNAMENT_COLORS`), or none. A Fighter has no colour. */
  colour: string | null;
  /** The score column, for the page's column only: the order reads `poolRank`. */
  poolScore: number | null;
  /**
   * Her place in the Pool standings, tie-breaks included (decision 40): the ranking over the pool
   * rounds. Entrants exactly level have the SAME rank. Null when she has none (nothing before the bracket). It orders
   * those who never reached the bracket and those who lost in one bracket round.
   */
  poolRank: number | null;
}

/**
 * Which podium model a double-elim bracket uses, and how a fighter's placing
 * was arrived at. Both are implemented in `@myclash/rules`: the bracket
 * generator there emits the shape these read, and this module used to declare
 * its own copy of each.
 */
export type { FinalRankingResultKind, SecondChanceTarget } from '@myclash/rules/pad';
import {
  winnerColorFrom,
  type FinalRankingResultKind,
  type SecondChanceTarget,
} from '@myclash/rules/pad';

/**
 * Bracket shape, needed to read a double-elim bracket's round numbering.
 * Omit it (or pass single_elim) for the single-elimination ordering.
 */
export interface RankingBracketShape {
  /**
   * `swiss` is not a bracket shape — it is the absence of one. A Swiss phase
   * decides its podium from the standings, so `computeFinalRanking` takes a
   * third branch rather than reading slots. It belongs in this union because
   * every caller derives the value from `phases.type` and the alternative was
   * coercing it to `single_elim`, which silently produced a bracket ordering
   * for a phase with no bracket. `pools` is the same absence: the last pool round decides.
   */
  phaseType: 'single_elim' | 'double_elim' | 'swiss' | 'pools';
  wbRounds?: number | null;
  lbRounds?: number | null;
  /**
   * 'gold' (default): the losers bracket plays into a grand final and its
   * winner can take the title. 'bronze': the winners-bracket final decides
   * gold and silver by itself and the repechage plays for third.
   */
  secondChanceTarget?: SecondChanceTarget | null;
  /**
   * Bronze mode only. When false the repechage stops one round early and the
   * two survivors are separated by the Pool standings instead of playing.
   */
  bronzeMatch?: boolean | null;
  /**
   * First winners-bracket round whose losers drop into the repechage.
   * 1 (or omitted) means everyone gets a second chance; anything higher means
   * losers of the rounds BEFORE it are eliminated on a single loss.
   */
  repechageEntryRound?: number | null;
}

/** Which part of a double-elim bracket a fighter was eliminated in. */
export type FinalRankingBracketSection = 'WB' | 'LB' | 'PLAYIN';

export interface FinalRankingEntry {
  place: number;
  /** The side key (`sideKey`): the Registration id, or the team id. */
  entrantId: string;
  kind: BracketSideWire['kind'];
  /** The side's label: the Fighter's name, or the team's. */
  fighterName: string;
  clubAbbrev: string | null;
  colour: string | null;
  poolScore: number | null;
  resultKind: FinalRankingResultKind;
  /** Bracket round the fighter was eliminated in — only when resultKind === 'round'.
   *  Single-elim: the absolute round. Double-elim: the LB-RELATIVE round (1 =
   *  the first losers round) for an LB exit, the absolute WB round for a
   *  pre-cutoff WB exit, or 0 for a play-in loser. */
  eliminationRound?: number;
  /** Only set for double-elim, so surfaces can label "Losers R3" rather than
   *  printing a meaningless absolute round number. */
  bracketSection?: FinalRankingBracketSection;
}

/**
 * `GET /tournaments/:id/final-ranking`: the final places, made by the API alone so the admin and
 * the public page, the League and the careers read one list. `decided: false` (and no entry) while
 * the bracket's final, the Swiss phase or the format's last pool round is still to be fought.
 */
export interface FinalRankingAnswer {
  decided: boolean;
  /** What decided the places: the bracket, the Swiss phase, or the last pool round. */
  source: 'bracket' | 'swiss' | 'pools' | null;
  entries: FinalRankingEntry[];
  /**
   * The phase whose bouts change the places now, for a page to follow live: the bracket's, else the
   * Swiss phase's, else the last pool round's; null with none.
   */
  livePhaseId: string | null;
  /**
   * Everything is fought, and some sides are exactly level: the organiser says who comes first, or
   * that they share the place, and the ranking is decided then. Absent when nothing waits.
   */
  waitsForOrganiser?: true;
}

/**
 * Sides exactly level for `place` and the places after it: `open` while the organiser did not answer
 * for all of them, else in the order they picked (`ordered`) or on one place (`shared`).
 */
export interface LevelRun {
  place: number;
  sides: Side[];
  state: 'open' | 'ordered' | 'shared';
}

/** One ranked side: what a ranking entry says of the Fighter or the team. */
export type Side = Pick<PoolEntry, 'entrantId' | 'kind' | 'fighterName' | 'clubAbbrev' | 'colour'>;

/** A side of a slot that can be ranked: filled and named, else null. */
function rankedSide(side: BracketSideWire | null): Side | null {
  if (!side?.name) return null;
  return {
    entrantId: side.sideId,
    kind: side.kind,
    fighterName: side.name,
    clubAbbrev: side.clubAbbrev,
    colour: side.colour,
  };
}

export function winnerLoser(slot: RankingSlot): { winner: Side; loser: Side } | null {
  if (slot.status !== 'completed') return null;
  const red = rankedSide(slot.red);
  const blue = rankedSide(slot.blue);
  if (!red || !blue) return null;
  // The recorded winner, never the scores (`winnerColorFrom`, the one owner): a keep-current
  // forfeit stores the pre-forfeit score (possibly favouring the forfeiter, or 0-0) with the
  // OPPONENT as winner. No winner, no winner and loser: the score fallback that stood here named
  // the leader of a bout the doubles limit called a draw (spec 2026-11-27-bout-result-is-stored).
  const side = winnerColorFrom(slot);
  if (side === 'red') return { winner: red, loser: blue };
  if (side === 'blue') return { winner: blue, loser: red };
  return null;
}

/** Shared accumulator: assigns place numbers and dedupes by side key. */
export class Ranking {
  readonly entries: FinalRankingEntry[] = [];
  /** Every run of level sides, answered or not, best place first. */
  readonly levelRuns: LevelRun[] = [];
  private readonly picks: readonly LevelPick[];
  private readonly placed = new Set<string>();
  private readonly poolScoreByEntrant = new Map<string, number>();
  private readonly poolRankByEntrant = new Map<string, number>();

  constructor(
    poolEntries: PoolEntry[],
    /** Newest first. */
    picks: readonly LevelPick[] = [],
  ) {
    // Who took the bracket seats was not asked who comes first after it.
    this.picks = picks.filter((pick) => pick.kind === 'places');
    for (const e of poolEntries) {
      if (e.poolScore !== null && Number.isFinite(e.poolScore)) {
        this.poolScoreByEntrant.set(e.entrantId, e.poolScore);
      }
      if (e.poolRank !== null) this.poolRankByEntrant.set(e.entrantId, e.poolRank);
    }
  }

  poolScoreOf(entrantId: string): number | null {
    return this.poolScoreByEntrant.get(entrantId) ?? null;
  }

  poolRankOf(entrantId: string): number | null {
    return this.poolRankByEntrant.get(entrantId) ?? null;
  }

  has(entrantId: string): boolean {
    return this.placed.has(entrantId);
  }

  push(
    side: Side,
    resultKind: FinalRankingResultKind,
    extra: Pick<FinalRankingEntry, 'eliminationRound' | 'bracketSection'> = {},
    place = this.entries.length + 1,
  ): void {
    if (this.placed.has(side.entrantId)) return;
    this.entries.push({
      place,
      entrantId: side.entrantId,
      kind: side.kind,
      fighterName: side.fighterName,
      clubAbbrev: side.clubAbbrev,
      colour: side.colour,
      poolScore: this.poolScoreOf(side.entrantId),
      resultKind,
      ...(extra.eliminationRound !== undefined ? { eliminationRound: extra.eliminationRound } : {}),
      ...(extra.bracketSection !== undefined ? { bracketSection: extra.bracketSection } : {}),
    });
    this.placed.add(side.entrantId);
  }

  /**
   * Within a round: the Pool standings' order (`poolRank`, tie-breaks included, decision 40), an
   * entrant with none last, then the name. Before, the Pool score alone, then the name: two
   * Fighters level on score were parted by the alphabet, not by the ruleset's next tie-break.
   */
  byPoolOrder = (a: Side, b: Side): number => {
    const ra = this.poolRankOf(a.entrantId) ?? Number.POSITIVE_INFINITY;
    const rb = this.poolRankOf(b.entrantId) ?? Number.POSITIVE_INFINITY;
    if (ra !== rb) return ra - rb;
    return a.fighterName.localeCompare(b.fighterName);
  };

  /**
   * Place sides that nothing but the Pool standings parts: the losers of one round, those who never
   * reached the bracket. Sides level there too take the organiser's answer: an order, or one place
   * for all; with none they are placed together for now, and the run is open. `kindOf`: how somebody at that place finished.
   */
  pushGroup(
    sides: readonly Side[],
    kindOf: (place: number) => FinalRankingResultKind,
    extra: Pick<FinalRankingEntry, 'eliminationRound' | 'bracketSection'> = {},
  ): void {
    const left = sides.filter((side) => !this.placed.has(side.entrantId)).sort(this.byPoolOrder);
    for (const run of this.runsOf(left)) {
      const byId = new Map(run.map((side) => [side.entrantId, side]));
      const parts = pickedParts([...byId.keys()], this.picks);
      if (run.length > 1) {
        const open = parts.some((part) => part.entrantIds.length > 1 && !part.shared);
        this.levelRuns.push({
          place: this.entries.length + 1,
          sides: parts.flatMap((part) => part.entrantIds.map((id) => byId.get(id)!)),
          state: open ? 'open' : parts.length > 1 ? 'ordered' : 'shared',
        });
      }
      for (const { entrantIds } of parts) {
        const place = this.entries.length + 1;
        for (const id of entrantIds) this.push(byId.get(id)!, kindOf(place), extra, place);
      }
    }
  }

  /** Sorted sides, those with one Pool rank together. With nothing before the bracket nobody has a rank: each alone. */
  private runsOf(sorted: readonly Side[]): Side[][] {
    const runs: Side[][] = [];
    for (const side of sorted) {
      const rank = this.poolRankOf(side.entrantId);
      const above = runs.at(-1)?.[0];
      if (above && rank !== null && rank === this.poolRankOf(above.entrantId)) {
        runs.at(-1)!.push(side);
      } else runs.push([side]);
    }
    return runs;
  }

  /**
   * Push one round's worth of losers. `podiumKinds` lets double-elim mark the
   * LB-final and LB-semi losers as 3rd/4th, which is what those placings are.
   */
  pushRound(
    losers: Side[],
    extra: Pick<FinalRankingEntry, 'eliminationRound' | 'bracketSection'>,
    podiumKinds = false,
  ): void {
    const podium = (place: number) => (place === 3 ? 'third' : place === 4 ? 'fourth' : 'round');
    this.pushGroup(losers, podiumKinds ? podium : () => 'round', extra);
  }
}

/** Losers of every completed slot in `slots`, keyed by round. */
export function losersByRound(slots: RankingSlot[], r: Ranking): Map<number, Side[]> {
  const out = new Map<number, Side[]>();
  for (const slot of slots) {
    const wl = winnerLoser(slot);
    if (!wl || r.has(wl.loser.entrantId)) continue;
    const group = out.get(slot.round) ?? [];
    group.push(wl.loser);
    out.set(slot.round, group);
  }
  return out;
}
