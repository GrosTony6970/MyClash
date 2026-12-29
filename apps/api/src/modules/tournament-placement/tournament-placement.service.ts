import { createHash } from 'node:crypto';
import { Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import {
  finalPlaces,
  rankingBracketShape,
  type FinalRankingAnswer,
  type FinalPlaces,
  type FinalRankingResultKind,
  type LevelRun,
  type PoolEntry,
} from '@myclash/types';
import type { LevelPick } from '@myclash/types/level-picks';
// Value imports (NOT `import type`) — DI-injected, so the runtime needs the
// class metadata preserved.
import { FormatProgressService } from '../format-progress/format-progress.service';
import { PhasesService } from '../phases/phases.service';
import { poolPhasesOf, shownRound } from '../phases/pool-phases';
import { levelPicksOf } from '../pool-standings/level-picks-store';
import { PoolRoundsService, type RankingAfter } from '../pool-standings/pool-rounds.service';
import { databaseFailed } from '../../common/database-failed';
import { SupabaseService } from '../supabase/supabase.service';
import { SwissStandingsService } from '../swiss/swiss-standings.service';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';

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
  /** Everything is fought, and level entrants wait for the organiser: no place is to be shown. */
  waitsForOrganiser?: true;
}

/** The places a Tournament has once everything is fought, or null; and the phase to follow. */
interface Placed {
  source: 'bracket' | 'swiss' | 'pools';
  places: FinalPlaces;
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
 * Fighters exactly level wait for the organiser, down to the last place (operator, 2026-12-27): until
 * every run is answered there is no final ranking, for any reader (`waitsForOrganiser`), and the
 * League counts nothing. `TournamentCompletionService` asks here whom to tell when it ends.
 * A Tournament that isn't decided yet returns `decided:false`, never a guessed mid-play ranking. A
 * failed read THROWS: read as "no Pools", a League recompute deleted its points.
 */
@Injectable()
export class TournamentPlacementService implements OnModuleInit {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly phases: PhasesService,
    private readonly rounds: PoolRoundsService,
    private readonly progress: FormatProgressService,
    // From the Swiss LEAF module, never SwissModule — this service is reachable
    // from PhasesModule and the full module would close a cycle.
    @Optional() private readonly swissStandings?: SwissStandingsService,
    @Optional() private readonly completion?: TournamentCompletionService,
  ) {}

  /** The completion is a leaf that this module reaches, not the other way: so it is handed the question. */
  onModuleInit(): void {
    this.completion?.askPlacesOf((tournamentId) => this.waitsForOrganiser(tournamentId));
  }

  /**
   * Everything is fought and some sides are level, with no answer yet: a key of those runs, so that
   * another tie is another notice. Null: nothing waits.
   */
  async waitsForOrganiser(tournamentId: string): Promise<string | null> {
    const open = (await this.levelRunsOf(tournamentId)).filter((run) => run.state === 'open');
    if (open.length === 0) return null;
    const ids = open.flatMap((run) => run.sides.map((side) => side.entrantId)).sort();
    return createHash('sha256').update(ids.join()).digest('hex').slice(0, 16);
  }

  /** Every run of level sides of a Tournament that is over, answered or not; none before. */
  async levelRunsOf(tournamentId: string): Promise<LevelRun[]> {
    return (await this.placed(tournamentId)).placed?.places.levelRuns ?? [];
  }

  /** The final places of one Tournament, as `GET /tournaments/:id/final-ranking` sends them. */
  async getFinalRanking(tournamentId: string): Promise<FinalRankingAnswer> {
    const { placed, livePhaseId } = await this.placed(tournamentId);
    // No entry is "not decided": never fall back from the bracket to the Pools here.
    if (!placed || placed.places.entries.length === 0) return undecided(livePhaseId);
    if (placed.places.levelRuns.some((run) => run.state === 'open')) {
      return { ...undecided(livePhaseId), waitsForOrganiser: true };
    }
    return { decided: true, source: placed.source, entries: placed.places.entries, livePhaseId };
  }

  private async placed(
    tournamentId: string,
  ): Promise<{ placed: Placed | null; livePhaseId: string | null }> {
    // First: a damaged format answers here, before the pool ranking reads (and throws on) it.
    const { over, lastPart, livePhaseId } = await this.progress.lastPartOver(tournamentId);
    if (!lastPart || !over) return { placed: null, livePhaseId };
    const picks = await levelPicksOf(this.supabase.service, tournamentId);
    if (lastPart.kind === 'swiss') return this.swissPlaces(tournamentId, livePhaseId, picks);

    const round =
      lastPart.kind === 'pools' ? lastPart.round : await this.lastPoolRound(tournamentId);
    // Swiss, then a bracket, no Pools: the Swiss standings part the losers of a round, and place those
    // who missed the bracket (rulings 1873, 1874).
    if (round === null) {
      return this.bracketPlaces(
        tournamentId,
        await this.swissEntries(tournamentId),
        picks,
        'swiss',
      );
    }
    const poolEntries = poolEntriesOf(await this.rounds.rankingAfter(tournamentId, round));
    if (lastPart.kind === 'bracket') return this.bracketPlaces(tournamentId, poolEntries, picks);
    const places = finalPlaces([], poolEntries, { bracket: { phaseType: 'pools' }, picks });
    return { placed: { source: 'pools', places }, livePhaseId };
  }

  /** The pool round whose standings are the Tournament's, or null when it has no Pools. */
  private async lastPoolRound(tournamentId: string) {
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    return phases.length > 0 ? shownRound(phases) : null;
  }

  /** A bracket over: its places, the phase `before` it placing those it did not reach. */
  private async bracketPlaces(
    tournamentId: string,
    poolEntries: PoolEntry[],
    picks: LevelPick[],
    before: 'pool' | 'swiss' = 'pool',
  ) {
    const bracket = await this.phases.getTournamentBracket(tournamentId);
    const livePhaseId = bracket?.phaseId ?? null;
    if (!bracket?.slots?.length) return { placed: null, livePhaseId };
    // The slots as the bracket read sends them (`TournamentBracketSlotWire`): their side keys
    // rank a team bracket by team. No explicit bronzeSlotId, to match the bracket's own read.
    // The bracket shape IS passed: without it a double-elim tournament is ranked as if a
    // winners-bracket loss eliminated the fighter, and an unplayed grand-final reset makes the
    // whole ranking come back empty.
    const shape = rankingBracketShape(bracket);
    const places = finalPlaces(bracket.slots, poolEntries, { bracket: shape, picks, before });
    return { placed: { source: 'bracket' as const, places }, livePhaseId };
  }

  /** The placements of one Tournament: its final ranking, by side key. */
  async getTournamentPlacements(tournamentId: string): Promise<TournamentPlacements> {
    const { decided, entries, waitsForOrganiser } = await this.getFinalRanking(tournamentId);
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
    return { byEntrantId, ordered, decided, ...(waitsForOrganiser ? { waitsForOrganiser } : {}) };
  }

  /**
   * The final places of a finished Swiss phase (finished: `FormatProgressService`, finalised early
   * or every configured round complete, decision 13). Its standings ARE the result.
   */
  private async swissPlaces(tournamentId: string, livePhaseId: string | null, picks: LevelPick[]) {
    const standings = await this.swissStandings?.getSwissStandings(tournamentId);
    if (!standings?.phaseId) return { placed: null, livePhaseId };
    const entries = swissEntriesOf(standings.rows);
    const places = finalPlaces([], entries, { bracket: { phaseType: 'swiss' }, picks });
    return { placed: { source: 'swiss' as const, places }, livePhaseId: standings.phaseId };
  }

  /**
   * The Swiss standings under a bracket; none when the Tournament has no Swiss phase. Asked first: the
   * standings need its ruleset, which a bracket alone does not.
   */
  private async swissEntries(tournamentId: string): Promise<PoolEntry[]> {
    const { data, error } = await this.supabase.service
      .from('phases')
      .select('id')
      .eq('tournament_id', tournamentId)
      .eq('type', 'swiss')
      .maybeSingle();
    if (error) throw databaseFailed('the read of phases', error);
    if (!data) return [];
    const standings = await this.swissStandings?.getSwissStandings(tournamentId);
    return standings?.phaseId ? swissEntriesOf(standings.rows) : [];
  }
}

type SwissRow = Awaited<ReturnType<SwissStandingsService['getSwissStandings']>>['rows'][number];

/** Swiss has no team path: every row is a Fighter. */
const swissEntriesOf = (rows: readonly SwissRow[]): PoolEntry[] =>
  rows.map((row): PoolEntry => ({
    entrantId: row.entrantId,
    kind: 'individual',
    fighterName: row.displayName,
    clubAbbrev: row.club?.abbreviation ?? row.club?.name ?? null,
    colour: null,
    poolScore: null,
    poolRank: row.levelRank ?? row.rank,
  }));

/**
 * The Pools' entrants, best first: the ranking over the rounds, its rank their Pool place, one rank for
 * those level before any answer (`levelRank`). Exported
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
      poolRank: row.levelRank ?? row.rank,
    };
  });
}
