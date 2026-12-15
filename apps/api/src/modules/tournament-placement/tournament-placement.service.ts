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
import { PhasesService } from '../phases/phases.service';
import { isDrawn, phaseOfRound, poolPhasesOf, shownRound } from '../phases/pool-phases';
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
 * career, the statistics, the recap and the League scoring — reads one list. A Tournament with no
 * bracket and no Swiss phase is decided by the format's last pool round, once it exists, is drawn
 * and is over (decision 41): after round 1 of 2 nobody is crowned. A Tournament that isn't decided
 * yet returns `decided:false`, never a guessed mid-play ranking. A failed read THROWS: read as "no
 * Pools", a League recompute deleted its points.
 */
@Injectable()
export class TournamentPlacementService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly phases: PhasesService,
    private readonly rounds: PoolRoundsService,
    // From the Swiss LEAF module, never SwissModule — this service is reachable
    // from PhasesModule and the full module would close a cycle.
    @Optional() private readonly swissStandings?: SwissStandingsService,
  ) {}

  /** The final places of one Tournament, as `GET /tournaments/:id/final-ranking` sends them. */
  async getFinalRanking(tournamentId: string): Promise<FinalRankingAnswer> {
    const after = await this.rounds.rankingAfter(
      tournamentId,
      shownRound(await poolPhasesOf(this.supabase.service, tournamentId)),
    );
    const poolEntries = poolEntriesOf(after);

    const bracket = await this.phases.getTournamentBracket(tournamentId);
    if (bracket?.slots?.length) {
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
      // A bracket that is not decided has no placement: falling back to the Pools here would
      // crown the mid-event pool leader. computeFinalRanking's [] is that "not decided".
      const live = bracket.phaseId ?? null;
      return entries.length > 0
        ? { decided: true, source: 'bracket', entries, livePhaseId: live }
        : undecided(live);
    }

    // A Swiss phase with no bracket after it decides: its standings ARE the result, once it is
    // finished; before, nobody is placed, though the Pools are over. Checked before the Pools
    // because a three-stage tournament has both, and the Swiss phase is the later one.
    const swiss = await this.swissRanking(tournamentId);
    if (swiss) return swiss;

    // Pools only: the format's last round, drawn and over (decision 41). Drawn, it is the round
    // shown, the one `after` ranked and judged over.
    const live = after.phases.at(-1)?.id ?? null;
    const last = phaseOfRound(after.phases, after.format.poolRounds);
    if (!last || !isDrawn(last) || !after.roundOver || poolEntries.length === 0) {
      return undecided(live);
    }
    const entries = poolEntries.map((entry, i): FinalRankingEntry => ({
      ...entryOf(entry),
      place: i + 1,
      resultKind: 'pool',
    }));
    return { decided: true, source: 'pools', entries, livePhaseId: live };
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
   * The final ranking of a Swiss phase; null when there is none. A Swiss phase not finished places
   * nobody: its leader is not a champion, and the Pools before it decide nothing. "Finished" means
   * every configured round is complete OR the organiser finalised early (decision 13): a phase cut
   * short by the venue closing still produces a podium.
   */
  private async swissRanking(tournamentId: string): Promise<FinalRankingAnswer | null> {
    if (!this.swissStandings) return null;
    const standings = await this.swissStandings.getSwissStandings(tournamentId);
    if (!standings.phaseId) return null;

    const complete =
      Boolean(standings.finalized) ||
      (standings.roundCount > 0 && standings.roundsCompleted >= standings.roundCount);
    if (!complete || standings.rows.length === 0) return undecided(standings.phaseId);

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
