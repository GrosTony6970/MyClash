import { Injectable, Optional } from '@nestjs/common';
import {
  computeFinalRanking,
  rankingBracketShape,
  type FinalRankingResultKind,
  type PoolEntry,
} from '@myclash/types';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { SupabaseService } from '../supabase/supabase.service';
// Value imports (NOT `import type`) — DI-injected, so the runtime needs the
// class metadata preserved.
import { PhasesService } from '../phases/phases.service';
import { PoolStandingsService } from '../pool-standings/pool-standings.service';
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

const UNDECIDED: TournamentPlacements = Object.freeze({
  byEntrantId: new Map(),
  ordered: [],
  decided: false,
});

/**
 * The single authority for "where did each fighter finish in this tournament".
 *
 * Combines the overall pool standings (`PoolStandingsService`) with the bracket
 * (`PhasesService`) through the shared `computeFinalRanking` so every surface —
 * public FinalRankingTab, fighter career, and league scoring — agrees on the
 * podium. Pool-only tournaments fall back to the overall pool rank once every
 * match is in. A tournament that isn't decided yet returns `decided:false` with
 * an empty map, never a guessed mid-play ranking.
 */
@Injectable()
export class TournamentPlacementService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly phases: PhasesService,
    private readonly poolStandings: PoolStandingsService,
    // From the Swiss LEAF module, never SwissModule — this service is reachable
    // from PhasesModule and the full module would close a cycle.
    @Optional() private readonly swissStandings?: SwissStandingsService,
  ) {}

  /**
   * Full-field placement for one tournament. Best-effort on the two external
   * reads: a failing pool-standings fetch degrades to an empty pool tail rather
   * than throwing, matching the career-dashboard contract.
   */
  async getTournamentPlacements(tournamentId: string): Promise<TournamentPlacements> {
    let rows: PoolStandingsRow[];
    try {
      const standings = (await this.poolStandings.getPoolStandings(
        tournamentId,
        'overall',
        'shown',
      )) as {
        rows?: PoolStandingsRow[];
      };
      rows = standings.rows ?? [];
    } catch {
      rows = [];
    }
    const poolEntries: PoolEntry[] = rows.map((row) => {
      const rawScore = row.stats?.['score'];
      const score = typeof rawScore === 'number' ? rawScore : Number(rawScore);
      return {
        entrantId: row.entrantId,
        kind: row.kind,
        fighterName: row.displayName,
        clubAbbrev: row.club?.abbreviation ?? row.club?.name ?? null,
        colour: row.colour,
        poolScore: Number.isFinite(score) ? score : null,
      };
    });

    const bracket = await this.phases.getTournamentBracket(tournamentId);
    const hasBracket = Boolean(bracket?.slots?.length);
    if (bracket?.slots?.length) {
      // The slots as the bracket read sends them (`TournamentBracketSlotWire`): their side keys
      // rank a team bracket by team. No explicit bronzeSlotId, to match the public FinalRankingTab.
      // The bracket shape IS passed: without it a double-elim tournament is ranked as if a
      // winners-bracket loss eliminated the fighter, and an unplayed grand-final reset makes the
      // whole ranking come back empty.
      const ranking = computeFinalRanking(
        bracket.slots,
        poolEntries,
        null,
        rankingBracketShape(bracket),
      );
      if (ranking.length > 0) {
        const totalRanked = ranking.length;
        const byEntrantId = new Map<string, TournamentPlacement>();
        const ordered = ranking.map((entry) => {
          const placement: TournamentPlacement = {
            place: entry.place,
            resultKind: entry.resultKind,
            totalRanked,
          };
          byEntrantId.set(entry.entrantId, placement);
          return { entrantId: entry.entrantId, ...placement };
        });
        return { byEntrantId, ordered, decided: true };
      }
    }

    // A bracket that exists but isn't decided yet has NO placement — falling back
    // to pool rank here would crown the mid-event pool leader (a bracket entrant
    // can still lose in the quarters). computeFinalRanking returning [] is exactly
    // that "not decided" signal, so bail rather than guess.
    if (hasBracket) return UNDECIDED;

    // Swiss with no bracket after it: the standings ARE the result, so this
    // phase can decide the podium on its own. Checked before the pool-only
    // path below because a three-stage tournament has BOTH, and the Swiss
    // phase is the later one.
    const swiss = await this.swissPlacements(tournamentId);
    if (swiss) return swiss;

    // Pool-only tournament: the overall pool rank IS the final result — but only
    // once every match is in, otherwise the standings are a mid-play snapshot.
    if (!(await this.isTournamentFullyPlayed(tournamentId))) return UNDECIDED;
    const ranked = rows.filter((row) => Number.isFinite(row.rank)).sort((a, b) => a.rank - b.rank);
    if (ranked.length === 0) return UNDECIDED;
    const totalRanked = ranked.length;
    const byEntrantId = new Map<string, TournamentPlacement>();
    const ordered = ranked.map((row) => {
      const placement: TournamentPlacement = {
        place: row.rank,
        resultKind: 'pool',
        totalRanked,
      };
      byEntrantId.set(row.entrantId, placement);
      return { entrantId: row.entrantId, ...placement };
    });
    return { byEntrantId, ordered, decided: true };
  }

  /**
   * Placements from a Swiss phase, or null when there is no Swiss phase or it
   * has not finished.
   *
   * "Finished" means every configured round is complete OR the organiser
   * finalised early — decision 13 exists precisely so a phase cut short by the
   * venue closing still produces a podium. Anything less returns null and the
   * caller falls through to UNDECIDED, because a mid-Swiss leader is not a
   * champion.
   */
  private async swissPlacements(tournamentId: string): Promise<TournamentPlacements | null> {
    if (!this.swissStandings) return null;
    const standings = await this.swissStandings.getSwissStandings(tournamentId);
    if (!standings.phaseId) return null;

    const complete =
      Boolean(standings.finalized) ||
      (standings.roundCount > 0 && standings.roundsCompleted >= standings.roundCount);
    if (!complete || standings.rows.length === 0) return null;

    // Swiss has no team path: every row is a Fighter.
    const entries: PoolEntry[] = standings.rows.map((row) => ({
      entrantId: row.entrantId,
      kind: 'individual',
      fighterName: row.displayName,
      clubAbbrev: row.club?.abbreviation ?? row.club?.name ?? null,
      colour: null,
      poolScore: null,
    }));
    // No slots: computeFinalRanking's Swiss branch takes the order as given,
    // which is the standings order the configured tiebreak chain produced.
    const ranking = computeFinalRanking([], entries, null, { phaseType: 'swiss' });
    if (ranking.length === 0) return null;

    const totalRanked = ranking.length;
    const byEntrantId = new Map<string, TournamentPlacement>();
    const ordered = ranking.map((entry) => {
      const placement: TournamentPlacement = {
        place: entry.place,
        resultKind: entry.resultKind,
        totalRanked,
      };
      byEntrantId.set(entry.entrantId, placement);
      return { entrantId: entry.entrantId, ...placement };
    });
    return { byEntrantId, ordered, decided: true };
  }

  /** True when a tournament has no unfinished match left (voided ones don't
   *  block). On error, assume NOT decided — better a missing placement than a
   *  wrong one. */
  private async isTournamentFullyPlayed(tournamentId: string): Promise<boolean> {
    const { count, error } = await this.supabase.service
      .from('matches')
      .select('id, phases!inner(tournament_id)', { count: 'exact', head: true })
      .eq('phases.tournament_id', tournamentId)
      .not('status', 'in', '("completed","voided")');
    return !error && (count ?? 1) === 0;
  }
}
