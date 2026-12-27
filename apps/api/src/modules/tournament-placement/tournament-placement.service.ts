import { Injectable, Optional } from '@nestjs/common';
import {
  computeFinalRanking,
  rankingBracketShape,
  type FinalRankingAnswer,
  type FinalRankingEntry,
  type FinalRankingResultKind,
  type PoolEntry,
} from '@myclash/types';
// Value imports (NOT `import type`) — DI-injected, so the runtime needs the
// class metadata preserved.
import { FormatProgressService } from '../format-progress/format-progress.service';
import { PhasesService } from '../phases/phases.service';
import { poolPhasesOf, shownRound } from '../phases/pool-phases';
import { PoolRoundsService, type RankingAfter } from '../pool-standings/pool-rounds.service';
import { SupabaseService } from '../supabase/supabase.service';
import { SwissStandingsService } from '../swiss/swiss-standings.service';

/** A single registration's final placement in one decided tournament, derived
 *  from the shared `computeFinalRanking` — the SAME ordering the public
 *  tournament page, fighter profiles, and now league scoring all render.
 *  `place` is 1-indexed; `totalRanked` is the size of the ranked field. */
export interface TournamentPlacement {
  place: number;
  resultKind: FinalRankingResultKind;
  totalRanked: number;
}

/** The full-field placement of a tournament: the ordered list, a lookup by side
 *  key (`sideKey`: a Fighter's Registration id, or a team's id), and whether the
 *  tournament is decided at all. `decided:false` (empty map) means the Final
 *  isn't settled yet, or a pool-only tournament still has matches to play —
 *  callers must award nothing in that case. */
export interface TournamentPlacements {
  byEntrantId: Map<string, TournamentPlacement>;
  ordered: Array<{ entrantId: string } & TournamentPlacement>;
  decided: boolean;
}

/** Who a career asks for the places of a Tournament: this service, or a caller that keeps its answers. */
export type PlacesOf = (tournamentId: string) => Promise<Pick<TournamentPlacements, 'byEntrantId'>>;

/** Not decided yet: no place, and the phase to follow until it is. */
const undecided = (livePhaseId: string | null): FinalRankingAnswer => ({
  decided: false,
  source: null,
  entries: [],
  livePhaseId,
});

/**
 * The single authority for "where did each fighter finish in this tournament".
 *
 * Combines the ranking over the pool rounds (`PoolRoundsService`: the Pool standings, tie-breaks
 * included, decision 40) with the bracket (`PhasesService`) through the shared
 * `computeFinalRanking`, so every surface — both final ranking pages, a person's page, the fighter
 * career, the statistics, the recap and the League scoring — reads one list.
 *
 * Nobody is placed before the last part of the FORMAT is over (S4, ruling 78): the same check that
 * ends the Tournament (`FormatProgressService`), so its places appear the moment it ends. Before
 * S4 a "Pools, then bracket" Tournament showed its Pool places as final before its bracket was
 * drawn. The last part picks the branch: the bracket (a bronze bout unfought keeps it undecided),
 * the Swiss phase, or the last pool round (decision 41: after round 1 of 2 nobody is crowned). A
 * damaged format places nobody and throws nothing: the statistics read every Tournament together.
 * A Tournament that isn't decided yet returns `decided:false`, never a guessed mid-play ranking. A
 * failed read THROWS: read as "no Pools", a League recompute deleted its points.
 */
@Injectable()
export class TournamentPlacementService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly phases: PhasesService,
    private readonly rounds: PoolRoundsService,
    private readonly progress: FormatProgressService,
    // From the Swiss LEAF module, never SwissModule — this service is reachable
    // from PhasesModule and the full module would close a cycle.
    @Optional() private readonly swissStandings?: SwissStandingsService,
  ) {}

  /** The final places of one Tournament, as `GET /tournaments/:id/final-ranking` sends them. */
  async getFinalRanking(tournamentId: string): Promise<FinalRankingAnswer> {
    // First: a damaged format answers here, before the pool ranking reads (and throws on) it.
    const { over, lastPart, livePhaseId } = await this.progress.lastPartOver(tournamentId);
    if (!lastPart || !over) return undecided(livePhaseId);
    if (lastPart.kind === 'swiss') return this.swissRanking(tournamentId, livePhaseId);

    const after = await this.rounds.rankingAfter(
      tournamentId,
      lastPart.kind === 'pools'
        ? lastPart.round
        : shownRound(await poolPhasesOf(this.supabase.service, tournamentId)),
    );
    const poolEntries = poolEntriesOf(after);
    if (lastPart.kind === 'bracket') return this.bracketRanking(tournamentId, poolEntries);

    const entries = poolEntries.map((entry, i): FinalRankingEntry => ({
      ...entryOf(entry),
      place: i + 1,
      resultKind: 'pool',
    }));
    return entries.length > 0
      ? { decided: true, source: 'pools', entries, livePhaseId }
      : undecided(livePhaseId);
  }

  /** A bracket over: its places, the Pools placing those it did not reach. */
  private async bracketRanking(
    tournamentId: string,
    poolEntries: PoolEntry[],
  ): Promise<FinalRankingAnswer> {
    const bracket = await this.phases.getTournamentBracket(tournamentId);
    const live = bracket?.phaseId ?? null;
    if (!bracket?.slots?.length) return undecided(live);
    // The slots as the bracket read sends them (`TournamentBracketSlotWire`): their side keys
    // rank a team bracket by team. No explicit bronzeSlotId, to match the bracket's own read.
    // The bracket shape IS passed: without it a double-elim tournament is ranked as if a
    // winners-bracket loss eliminated the fighter, and an unplayed grand-final reset makes the
    // whole ranking come back empty.
    const entries = computeFinalRanking(
      bracket.slots,
      poolEntries,
      null,
      rankingBracketShape(bracket),
    );
    // computeFinalRanking's [] is "not decided": never fall back to the Pools here.
    return entries.length > 0
      ? { decided: true, source: 'bracket', entries, livePhaseId: live }
      : undecided(live);
  }

  /** The placements of one Tournament: its final ranking, by side key. */
  async getTournamentPlacements(tournamentId: string): Promise<TournamentPlacements> {
    const { decided, entries } = await this.getFinalRanking(tournamentId);
    const totalRanked = entries.length;
    const ordered = entries.map((entry) => ({
      entrantId: entry.entrantId,
      place: entry.place,
      resultKind: entry.resultKind,
      totalRanked,
    }));
    const byEntrantId = new Map(
      ordered.map(({ entrantId, ...placement }) => [entrantId, placement]),
    );
    return { byEntrantId, ordered, decided };
  }

  /**
   * The final ranking of a finished Swiss phase (finished: `FormatProgressService`, finalised early
   * or every configured round complete, decision 13). Its standings ARE the result.
   */
  private async swissRanking(
    tournamentId: string,
    livePhaseId: string | null,
  ): Promise<FinalRankingAnswer> {
    if (!this.swissStandings) return undecided(livePhaseId);
    const standings = await this.swissStandings.getSwissStandings(tournamentId);
    if (!standings.phaseId) return undecided(livePhaseId);

    // Swiss has no team path: every row is a Fighter.
    const entries: PoolEntry[] = standings.rows.map((row) => ({
      entrantId: row.entrantId,
      kind: 'individual',
      fighterName: row.displayName,
      clubAbbrev: row.club?.abbreviation ?? row.club?.name ?? null,
      colour: null,
      poolScore: null,
      poolRank: row.rank,
    }));
    // No slots: computeFinalRanking's Swiss branch takes the order as given,
    // which is the standings order the configured tiebreak chain produced.
    const ranking = computeFinalRanking([], entries, null, { phaseType: 'swiss' });
    return ranking.length > 0
      ? { decided: true, source: 'swiss', entries: ranking, livePhaseId: standings.phaseId }
      : undecided(standings.phaseId);
  }
}

/**
 * The Pools' entrants, best first: the ranking over the rounds, its rank their Pool place. Exported
 * for the pool rounds' simulation, which ranks a whole Tournament through it.
 */
export function poolEntriesOf(after: RankingAfter): PoolEntry[] {
  return after.rows.map((row) => {
    const rawScore = row.stats?.['score'];
    const score = typeof rawScore === 'number' ? rawScore : Number(rawScore);
    return {
      entrantId: row.entrantId,
      kind: row.kind,
      fighterName: row.displayName,
      clubAbbrev: row.club?.abbreviation ?? row.club?.name ?? null,
      colour: row.colour,
      poolScore: Number.isFinite(score) ? score : null,
      poolRank: row.rank,
    };
  });
}

const entryOf = ({ poolRank: _rank, ...side }: PoolEntry) => side;
