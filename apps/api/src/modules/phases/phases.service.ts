/**
 * PhasesService — orchestrates pool and bracket generation.
 * Persists phases, pools, pool_members, and matches to the DB.
 */
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  snakeSeed,
  localSearch,
  buildCostReport,
  bergerSchedule,
  doubleElimBracket,
  type Fighter,
} from '@myclash/rules/scheduling';
import { SupabaseService } from '../supabase/supabase.service';
import { overBlockMinutes } from '../programme/over-block';
import { formatOrRefused } from './format-damaged';
import { insertAuditLog } from '../../common/audit-log';
import { entrantKindRefusal } from '../../common/entrant-kind-refusal';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { eventHemaRatingsId, type RatedPerson } from '../hema-ratings/event-hema-ratings-id';
import { randomInt } from 'node:crypto';
import type { RegistrationEmbed, TeamEmbed } from '../matches/side-label';
import {
  bracketEntrantIdsOf,
  bracketSlotSides,
  SLOT_TEAM_EMBEDS,
  type EmbeddedSlotSides,
  type WinnerOfBout,
} from '../matches/bracket-slot-sides';
import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import type { ListBoard } from '@myclash/types/screen-board';
import { teamOutStatusOf } from '@myclash/types/team-out';
import { boutsOfSlots } from '../matches/bouts-of-slots';
import {
  duelFlagOf,
  duelFlagsOf,
  LIST_BOARD_COLUMNS,
  listBoardOf,
  NO_BOUT_BOARD,
} from '../matches/list-board';
import { storedKind, type EntrantKind } from '../events/tournament-kind';
import { poolSeatOf, type PoolSeatRegistration } from './pool-seat';
import {
  assertSeatFitsKind,
  poolBoutSides,
  poolEntrantColumns,
  type PoolSeatColumns,
} from './pool-entrant';
import { teamDrawOf, teamPoolMap, type TeamOrder } from './team-pool-draw';
import {
  countBracketEntrants,
  readPoolRegistrations,
  readRatedRegistrations,
  readTeamsForDraw,
  readTournamentRosters,
} from './entrant-reads';
import { slotHolderHemaIds, teamRatings } from '../teams/team-rating';
import {
  assertTeamBracket,
  assertTeamBracketType,
  assertTeamSeeding,
  rankTeamsByRating,
  rankTeamsBySeed,
  rankTeamsRandom,
} from './team-bracket-ranking';
import {
  EMPTY_SLOT_SIDES,
  fillBoutSides,
  holdsSeats,
  seatColumns,
  sidesOfSlot,
  type SlotSides,
} from './seat-columns';
import {
  emptySeatCountOf,
  NONE_MOVABLE,
  outSinceByEntrantOf,
  outTiersOf,
  seatCountOf,
  seatedSidesOf,
  seedLayoutOfRows,
  seedSidesOf,
  seatRankingInTiers,
  skipAppliesTo,
  type OutTiers,
} from './out-entrants';
import { OrganizationsService } from '../organizations/organizations.service';
// Value import: a DI dependency (see di-wiring.regression.test.ts).
import { AssignmentBoardService, type JudgedWrite } from '../referees/assignment-board.service';
import { assertRefereeBoardUnlocked } from '../referees/referee-lock';
import type { GenerateBracketDto, GeneratePoolsDto } from './dto/phases.dto';
import type { EditBracketConfigDto } from './dto/edit-bracket-config.dto';
import type { ReseedBracketDto, SeedingStrategy } from './dto/reseed-bracket.dto';
import { knownSeedingMode, type PopulateBracketDto } from './dto/populate-bracket.dto';
// Value import (not `import type`): NestJS DI dependency. A type-only import is
// erased at runtime so the @Optional() param silently resolves to `undefined`.
import { BracketAdvanceService } from './bracket-advance.service';
import { placeholderMatchRow } from './bracket-placeholder-match';
import { buildBracketShape, refuseBracketAboveEntrants } from './bracket-shape';
import {
  doubleElimConfigJson,
  doubleElimOptionsFromDto,
  structuralConfigChanges,
} from './double-elim-config';
import { MatchPlacementService } from '../matches/match-placement.service';
import { FOUGHT_STATUSES } from '../matches/fought-match';
// Value import: a DI dependency (see di-wiring.regression.test.ts).
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
// Value import: a DI dependency (see di-wiring.regression.test.ts).
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import {
  assertOwnerDiscards,
  deletePhaseWithItsRequests,
  SCORED_BOUTS_WOULD_BE_DISCARDED,
} from './discard-fought-bouts';
import { bracketCodeConfig, buildRoundCode } from '../matches/round-code.helper';
import {
  fetchRefereeAssignmentIndex,
  fetchRefereeSkillIndex,
} from '../matches/referee-assignment-index';
import { resolveMatchReferees } from '../matches/resolve-match-referees';
import {
  matchRulesetForPhase,
  matchRulesetForTournament,
  restampAfterInsert,
  type MatchRulesetStamp,
} from './match-ruleset';
import { computePoolReschedule } from './pool-reschedule';
import { poolMatchSortKey } from './pool-match-sort';
import {
  buildR1SeedingPlan,
  diffR1SeedingPlan,
  parseSeed,
  seedingSourceKind,
  type RankedEntrant,
  type SeedLayout,
} from '@myclash/rules/results';
import { rankBySeed, rankByRating, rankRandom, type SeedableEntrant } from '@myclash/rules/results';
// Value import, not `import type`: Nest DI metadata.
import {
  SwissStandingsService,
  type SwissStandingsResponse,
} from '../swiss/swiss-standings.service';
import { MatchAlertRefresherService } from '../notifications/match-alert-refresher.service';

/**
 * Where a bracket's Round-1 rank order came from. The FE branches its success
 * toast on this, so it names the ORDERING, not just the table the fighters
 * were read from — "populated from pool standings" would be a lie for a draw
 * that was actually shuffled.
 */
type R1RankingSource =
  'pool-standings' | 'swiss-standings' | 'registration-seed' | 'rating' | 'random';

/**
 * Something the organiser should know about a draw that still succeeded.
 *
 * Not an exception: the bracket IS seeded and the tournament can run. But
 * `tied-at-cut` means the fighters either side of the qualification boundary
 * were level on EVERY configured tiebreak, so which of them qualified was
 * arbitrary — the organiser may want to extend the chain or run a barrage, and
 * they can only decide that if they are told.
 *
 * `fighters` carries names rather than ids for the same reason it is returned
 * rather than logged: this ends up in front of a human.
 */
export type SeedingWarning =
  | { code: 'tied-at-cut'; fighters: string[]; ranks: number[] }
  // First-round places the fill left holding nobody (Call 12): no notice is sent (ruling 1395).
  | { code: 'places-empty'; count: number };

/**
 * Where a bracket's seeding stands relative to the standings it was drawn from.
 *
 * FOUR states, not a boolean. `pending` is what an organiser sees the moment a
 * pool bout goes back in play, and the transition out of it is the whole point:
 * `pending → fresh` means the bracket healed itself when the bout was replayed,
 * `pending → stale` means the re-seed was refused because an R1 bout had
 * already started. A boolean would show the same red flag for both.
 */
export interface SeedingDrift {
  state: 'fresh' | 'stale' | 'pending' | 'not-applicable';
  /** The ranking source the diff ran against, or null when it did not run. */
  source: 'pool-standings' | 'swiss-standings' | null;
  /** R1/R0 slots whose seeded fighter no longer matches the standings. */
  changedSlotIds: string[];
  /**
   * Started R0/R1 matches — the reason a stale bracket cannot re-seed itself,
   * and the cheap remedy: put these back to "not started" and the next pool
   * completion heals the draw for free.
   */
  blockingMatchIds: string[];
}

/** A Round-1 rank order, where it came from, and the draw seed of a random one. */
type EntrantRanking = {
  rankings: RankedEntrant[];
  source: R1RankingSource;
  randomSeed?: number;
  warnings: SeedingWarning[];
};

/**
 * What a ranking by rating, draw or stored seed needs to seat an out entrant, a Fighter or a team
 * (ruling 1364, Call 90): the bracket's type (`skipAppliesTo`), its seats (`seatCountOf`), who
 * holds one (`'drop-all'`: nobody kept). `randomSeed` replays a draw. `madeAt`, the bracket
 * phase's `created_at`: an entrant out before it gives its seat before one out since (ruling 1365).
 */
type StaticSeats = {
  randomSeed?: number;
  phaseType: string;
  seatCount: number;
  seated: ReadonlySet<string> | 'drop-all';
  madeAt: string;
};

/** Either the Round-1 rank order, or the gate that is not met yet. */
type SeedingResolution =
  | {
      ok: true;
      rankings: RankedEntrant[];
      source: R1RankingSource;
      warnings: SeedingWarning[];
      randomSeed?: number;
      /** By Pool place only: whether the placement's search ran to its end (its budget). */
      placementExhaustive?: boolean;
    }
  | {
      ok: false;
      reason: 'no_pool_data' | 'pools_not_finished' | 'swiss_not_finished' | 'tiers_cannot_seed';
      refusal: string;
      /** What an organiser's click is answered, when it is not the 409 of the Pool gates. */
      click?: BadRequestException;
    };

/**
 * The Swiss phase a bracket seeds from is not over, or not there yet: not a fault, a wait. Its 400
 * names which in its `code` (`swiss_phase_missing`, `swiss_not_finished`), so the bracket page says
 * it in the reader's language. A phase not over sends its rounds too: the API's error filter puts
 * `roundsCompleted` and `roundCount` in the answer's `details`, and the page says them.
 */
class SwissNotFinished extends BadRequestException {
  constructor(
    message: string,
    code: 'swiss_phase_missing' | 'swiss_not_finished',
    rounds?: { roundsCompleted: number; roundCount: number },
  ) {
    super({ message, code, ...rounds });
  }
}

const swissIsOver = (standings: SwissStandingsResponse): boolean =>
  Boolean(standings.finalized) ||
  (standings.roundCount > 0 && standings.roundsCompleted >= standings.roundCount);

// Value import (not `import type`): NestJS DI dependency. Type-only erases the
// runtime metadata, so the service resolved to `undefined` — which made
// computePoolGate vacuously "complete" and populateBracket fall back to
// registration-seed instead of seeding from pool standings.
import { PoolRoundsService, type RankingAfter } from '../pool-standings/pool-rounds.service';
import { lastRoundGate, lastRoundSeating, tiersSeatingRefusal } from './last-round-seeding';
import { assertLicesBelongToEvent } from '../lices/lices-in-event';
import { seatSlotMatch } from './bracket-match-sync';
import { existingPhase } from './existing-phase';
import {
  bracketTypeOf,
  POOL_TARGET_DEFAULT,
  type PoolRound,
  type PoolTier,
} from '@myclash/types/tournament-format';
import { phaseNotInFormat } from './format-gate';
import {
  formatOfTournament,
  phaseOfRound,
  poolPhasesOf,
  poolsBefore,
  type PoolPhase,
} from './pool-phases';
import { roundHasTiers } from './pool-rounds/round-field';
import {
  assertNoLaterRound,
  assertNoLaterRoundDrawn,
  assertRoundBeforeExists,
  thenRenumber,
} from './pool-rounds/round-locks';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { databaseReason, logReason } from '../../common/log-reason';

@Injectable()
export class PhasesService {
  private readonly logger = new Logger(PhasesService.name);

  constructor(
    private readonly supabase: SupabaseService,
    // Required, and ahead of the optional ones on purpose: an absent placement
    // service would let `reschedulePool` write with no occupancy check and no
    // sign of it. Every hand-built construction in the tests passes it.
    private readonly placement: MatchPlacementService,
    @Optional()
    private readonly hemaRatings?: HemaRatingsService,
    @Optional()
    private readonly orgs?: OrganizationsService,
    @Optional()
    private readonly bracketAdvance?: BracketAdvanceService,
    // The ranking after the format's last pool round: what a bracket seeds from (S2 part 2).
    @Optional()
    private readonly poolRounds?: PoolRoundsService,
    // From the Swiss LEAF module, which PhasesModule already imports for
    // auto-advance. Value-imported so `by-swiss-rank` does not silently
    // resolve to undefined.
    @Optional()
    private readonly swissStandings?: SwissStandingsService,
    // Optional like its neighbours: several tests build this service by hand.
    // The two routes that need it are the two that write match times.
    @Optional()
    private readonly matchAlerts?: MatchAlertRefresherService,
    // Optional for the same reason; the per-Pool crew door refuses to write without it.
    @Optional()
    private readonly refereeBoard?: AssignmentBoardService,
    // Optional and last for the same reason. Closes the correction requests of
    // the bouts a deleted phase takes with it (`discard-fought-bouts.ts`).
    @Optional()
    private readonly frozenResults?: FrozenResultsGuard,
    // Optional and last for the same reason. A Pool deleted may end its Tournament (S4).
    @Optional()
    private readonly tournamentCompletion?: TournamentCompletionService,
  ) {}

  // ── Generate pools ────────────────────────────────────────────────────────

  /**
   * POST /events/:eventId/generate-pools
   *
   * Creates:
   *   - 1 Phase (type='pool')
   *   - N Pools
   *   - pool_members rows
   *   - Round-robin matches (Berger tables) for each pool
   *
   * Idempotent: returns 409 if a pool phase already exists, unless force=true.
   */
  async generatePools(tournamentId: string, dto: GeneratePoolsDto, force = false, userId?: string) {
    // Round 1 is made again only while no later round is drawn (spec, call 9); a prepared one then
    // takes the numbers after the new round 1.
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    assertNoLaterRoundDrawn(phases, 1);
    return thenRenumber(this.renumberDeps(), tournamentId, phases, () =>
      this.generateRoundOne(tournamentId, dto, force, phaseOfRound(phases, 1), userId),
    );
  }

  /** The database and logger `thenRenumber` reports through. */
  private renumberDeps() {
    return { db: this.supabase.service, logger: this.logger };
  }

  /** Generate Pools makes round 1 (0313): the later rounds are prepared and drawn. */
  private async generateRoundOne(
    tournamentId: string,
    dto: GeneratePoolsDto,
    force: boolean,
    existing: PoolPhase | undefined,
    userId?: string,
  ) {
    this.logger.log(
      `generatePools: tournament=${tournamentId} dto=${JSON.stringify(dto)} force=${force}`,
    );
    if (existing && !force) {
      throw new ConflictException(
        'A pool phase already exists for this tournament. Use ?force=true to regenerate.',
      );
    }

    // Read the tournament BEFORE the delete, not after: the override below
    // needs the owning organisation, and asking for it once the phase is gone
    // is asking too late. `weapon` and `event_id` are wanted further down
    // anyway, so this is a move rather than an extra round-trip.
    const { data: tournament, error: tournamentError } = await this.supabase.service
      .from('tournaments')
      .select('weapon, event_id, entrant_kind, format_json, events(organization_id)')
      .eq('id', tournamentId)
      .maybeSingle();
    if (tournamentError) throw databaseFailed('the read of tournaments', tournamentError);
    const kind = storedKind((tournament as { entrant_kind?: unknown } | null)?.entrant_kind);
    // A team Tournament's Pools are drawn by seed, by rating or at random (rulings 971, 1109);
    // refused fields first.
    const teamDraw = teamDrawOf(kind, dto, () => randomInt(2 ** 31));
    // Then the format (S3): Pools must be in it, refused before the delete of a forced redraw.
    const notInFormat = phaseNotInFormat(
      formatOrRefused((tournament as { format_json?: unknown } | null)?.format_json, tournamentId),
      'pool',
    );
    if (notInFormat) throw notInFormat;
    const tournamentWeapon = (tournament as { weapon?: string | null } | null)?.weapon ?? null;
    const eventId = (tournament as { event_id?: string | null } | null)?.event_id ?? null;
    const organizationId =
      (tournament as { events?: { organization_id?: string } | null } | null)?.events
        ?.organization_id ?? null;
    // Before the delete below, so a Lice of another Event is refused while
    // nothing has changed yet.
    if (dto.liceId && eventId) {
      await assertLicesBelongToEvent(this.supabase.service, eventId, [dto.liceId]);
    }

    // The phase a force replaces. Its delete waits until every refusal and read
    // below has passed.
    const replaced = existing && force ? (existing as { id: string }).id : null;

    // Fetch the entrants: the teams of a team Tournament that are in (ruling 1338), else the
    // active registrations.
    const teams = teamDraw ? await readTeamsForDraw(this.supabase.service, tournamentId) : [];
    const allRegs: unknown[] = teamDraw
      ? []
      : await readPoolRegistrations(this.supabase.service, tournamentId);
    const fighterCount = teamDraw ? teams.length : allRegs.length;

    // Resolve pool count. When there are zero fighters we still need a sensible
    // default so the operator can stand up the layout before any registrations
    // exist — fall back to the explicit `poolCount` or 1.
    let poolCount: number;
    if (dto.poolCount !== undefined) {
      poolCount = dto.poolCount;
    } else if (fighterCount === 0) {
      poolCount = 1;
    } else {
      const targetSize = dto.targetSize ?? POOL_TARGET_DEFAULT;
      poolCount = Math.max(1, Math.ceil(fighterCount / targetSize));
      // Round-robin requires ≥ 2 fighters per pool. With a small targetSize
      // and an odd fighterCount, the ceil rounds up and snakeSeed leaves the
      // last pool with one fighter — bergerSchedule(1) throws and the whole
      // request 500s (prod incident 2026-05-29). Cap poolCount at
      // floor(N/2): the operator gets a slightly larger last pool instead of
      // a meaningless singleton.
      const maxRoundRobinPools = Math.floor(fighterCount / 2);
      if (maxRoundRobinPools >= 1 && poolCount > maxRoundRobinPools) {
        poolCount = maxRoundRobinPools;
      }
    }

    // Still guard against an obviously-impossible request (e.g. 5 pools for
    // 3 fighters would leave silent gaps). Allowed when fighterCount is 0
    // because every pool is intentionally empty.
    if (fighterCount > 0 && poolCount > fighterCount) {
      throw new BadRequestException(
        `Cannot create ${poolCount} pools with only ${fighterCount} fighters`,
      );
    }

    // Algorithm phase. When no fighters are registered we skip seeding +
    // local search entirely and just stand up the empty pool layout.
    const poolMap = new Map<number, string[]>();
    let costReport: unknown = null;

    if (fighterCount > 0 && teamDraw) {
      const order: TeamOrder =
        teamDraw.teamSpread === 'rating'
          ? {
              teamSpread: 'rating',
              ratings: await this.teamRatingsOf(tournamentId, tournamentWeapon),
            }
          : teamDraw;
      for (const [poolIndex, ids] of teamPoolMap(teams, poolCount, order)) {
        poolMap.set(poolIndex, ids);
      }
    } else if (fighterCount > 0) {
      const hemaIds = Array.from(
        new Set(
          allRegs
            .map((reg) =>
              eventHemaRatingsId((reg as Record<string, unknown>)['persons'] as RatedPerson | null),
            )
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const weightedRatings =
        this.hemaRatings && tournamentWeapon
          ? await this.hemaRatings.resolveWeightedRatings(hemaIds, tournamentWeapon)
          : new Map<string, number>();

      const fighters: Fighter[] = allRegs.map((reg, idx) => {
        const r = reg as Record<string, unknown>;
        const person = r['persons'] as (RatedPerson & { club_id: string | null }) | null;
        const hemaRatingsId = eventHemaRatingsId(person);
        return {
          entrantId: r['id'] as string,
          clubId: person?.club_id ?? null,
          skillRating: hemaRatingsId ? (weightedRatings.get(hemaRatingsId) ?? null) : null,
          seed: (r['seed'] as number | null) ?? (r['bib_number'] as number | null) ?? idx + 1,
        };
      });

      const settings = {
        enforceSchoolSeparation: dto.enforceSchoolSeparation ?? true,
        schoolSeparationStrictness: 'soft' as const,
        enforceSkillBalance: dto.enforceSkillBalance ?? true,
      };

      const initial = snakeSeed(fighters, poolCount);
      const optimized = localSearch(
        initial,
        fighters,
        poolCount,
        settings,
        undefined,
        dto.seed ?? 42,
      );
      costReport = buildCostReport(optimized, fighters, poolCount, settings);

      for (const a of optimized) {
        const existing = poolMap.get(a.poolIndex) ?? [];
        existing.push(a.entrantId);
        poolMap.set(a.poolIndex, existing);
      }
    }

    // Scoring resolves the engine from the bout's copy of its rules — stamp the
    // tournament's (not a hardcoded TF_v1) or non-TF tournaments score wrong. Read
    // before the force delete and the phase: a read that fails throws, and
    // thrown after them the old phase was gone, or the new one stood with no
    // Pools and the next try was refused as a second one.
    const rulesetStamp = await matchRulesetForTournament(this.supabase.service, tournamentId);

    // The first write. Every refusal above landed while the old phase stood.
    // The count of fought bouts is asked just before it (ruling 288). The race
    // left: a bout fought between that count and the delete, a few reads apart,
    // goes with the phase beyond the count the yes named.
    if (replaced) {
      const confirmed = dto.discardScoredResults ?? 0;
      await this.assertForceRegenerationAllowed(replaced, organizationId, userId, confirmed);
      await this.deletePhaseAndBouts(replaced, userId);
    }

    // Create phase
    const { data: phase, error: phaseError } = await this.supabase.service
      .from('phases')
      .insert({
        tournament_id: tournamentId,
        type: 'pool',
        sort_order: 1,
        status: 'pending',
        config_json: { poolCount, costReport, ...teamDraw },
      })
      .select('id')
      .single();

    // The trigger's refusal (0322) in the race the gate above cannot see: another organiser's
    // format without Pools saved after the gate read the Tournament. A named 409, as the other
    // phase inserts say it, never a fault.
    if (phaseError || !phase) {
      throw (
        entrantKindRefusal(phaseError) ?? databaseFailed('the write of phases', phaseError ?? {})
      );
    }
    const phaseId = (phase as { id: string }).id;

    const createdPools: Array<{ id: string; name: string; matchCount: number }> = [];
    // A team Tournament seats teams and pits team against team (0282).
    const seatColumn = poolEntrantColumns(kind).member;

    // Create pools + pool_members + matches
    for (let i = 0; i < poolCount; i++) {
      const poolName = `Pool ${i + 1}`;
      const entrantIds = poolMap.get(i) ?? [];

      const { data: pool, error: poolError } = await this.supabase.service
        .from('pools')
        .insert({ phase_id: phaseId, name: poolName, sort_order: i })
        .select('id')
        .single();

      if (poolError || !pool) throw databaseFailed('the write of pools', poolError ?? {});
      const poolId = (pool as { id: string }).id;

      // Insert pool_members — only when this pool has fighters. PostgREST
      // doesn't accept empty array inserts (used to surface as an opaque 500).
      let bergerMatches: ReturnType<typeof bergerSchedule> = [];
      if (entrantIds.length > 0) {
        const memberRes = await this.supabase.service.from('pool_members').insert(
          entrantIds.map((entrantId, seed) => ({
            pool_id: poolId,
            [seatColumn]: entrantId,
            seed: seed + 1,
          })),
        );
        if (memberRes.error) throw databaseFailed('the write of pool_members', memberRes.error);

        // bergerSchedule throws for n < 2 ("Need at least 2 players for a
        // round-robin"). The poolCount cap above prevents this on the
        // auto-distribution path, but an explicit dto.poolCount can still
        // land us here when fighterCount === 1. Skip match generation; the
        // pool + lone pool_member row stand on their own.
        if (entrantIds.length >= 2) {
          // The Pool part of the label is its number, never a letter: past 26 Pools the letter
          // was `[` (0313: round 2 goes on from round 1's last number).
          bergerMatches = bergerSchedule(entrantIds.length, {
            liceLabel: '1',
            poolLabel: String(i + 1),
          });

          if (bergerMatches.length > 0) {
            const matchInserts = bergerMatches.map((bm) => ({
              phase_id: phaseId,
              pool_id: poolId,
              lice_id: dto.liceId ?? null,
              ...poolBoutSides(kind, entrantIds, bm),
              ...rulesetStamp,
              match_number_label: bm.label,
              status: 'scheduled',
              red_score: 0,
              blue_score: 0,
            }));
            const matchRes = await this.supabase.service.from('matches').insert(matchInserts);
            if (matchRes.error) throw databaseFailed('the write of matches', matchRes.error);
          }
        }
      }

      createdPools.push({ id: poolId, name: poolName, matchCount: bergerMatches.length });
    }

    await restampAfterInsert(this.supabase.service, { tournamentId }, this.logger);
    this.logger.log(`Generated ${poolCount} pools for tournament ${tournamentId}`);

    return {
      phaseId,
      poolCount,
      pools: createdPools,
      totalMatches: createdPools.reduce((s, p) => s + p.matchCount, 0),
      costReport,
      // Ruling 76: the minutes these bouts need beyond their programme block, or null.
      overBlock: await overBlockMinutes(this.supabase.service, tournamentId, {
        kind: 'pool',
        phaseId,
        round: 1,
      }),
    };
  }

  // ── Generate bracket ──────────────────────────────────────────────────────

  /**
   * POST /events/:eventId/generate-bracket
   *
   * Creates:
   *   - 1 Phase (type='single_elim' or 'double_elim')
   *   - bracket_slots rows (one per match slot)
   *   - Populates seed registrations and creates first-round matches
   *
   * Idempotent: returns 409 if an elim phase already exists, unless force=true.
   */
  async generateBracket(
    tournamentId: string,
    dto: GenerateBracketDto,
    force = false,
    actorUserId = 'system',
  ) {
    // Stamped onto config_json only. generateBracket builds the STRUCTURE;
    // populateBracket resolves the rank order from this value later.
    const seedingStrategy = dto.seedingStrategy ?? 'snake';
    // The type: the one sent, else the format's ending (S3). Refused before anything below.
    const { kind, organizationId, phaseType } = await this.admitBracketGeneration(
      tournamentId,
      actorUserId,
      { phaseType: dto.phaseType, seedingStrategy },
    );
    const isDoubleElim = phaseType === 'double_elim';

    const existing = await existingPhase(this.supabase.service, tournamentId, [
      'single_elim',
      'double_elim',
    ]);
    if (existing && !force) {
      throw new ConflictException(
        'An elimination phase already exists. Use ?force=true to regenerate.',
      );
    }

    // The bracket a force replaces. Its delete waits until every refusal and
    // read below has passed.
    const replaced = existing && force ? (existing as { id: string }).id : null;

    // Ruling 1373: no qualify count above the entrants still in, no size where two byes meet.
    const entrantsIn = await countBracketEntrants(this.supabase.service, tournamentId, kind);
    refuseBracketAboveEntrants(dto, entrantsIn, kind === 'team' ? 'teams' : 'fighters');
    const qualifyCount = dto.qualifyCount ?? entrantsIn;

    // R1 registration seeding is intentionally NOT applied here.
    // generateBracket creates the bracket STRUCTURE only; the
    // operator triggers seeding via POST /populate-bracket once
    // pools are finished (or, for no-pool tournaments, anytime).
    // See populateBracket() below.

    // Generate bracket structure
    const shape = buildBracketShape(qualifyCount, { ...dto, phaseType });

    let configJson: Record<string, unknown>;
    let slotInserts: Array<Record<string, unknown>>;
    // Absolute round of the double-elim reset slot, when one is generated.
    // The reset is CONDITIONAL — it is only played when the losers-bracket
    // entrant wins the grand final — so unlike every other slot it must NOT
    // get a placeholder match at generation time.
    let resetRound: number | null = null;

    if (shape.phaseType === 'double_elim') {
      const { bracket } = shape;
      configJson = doubleElimConfigJson(bracket, seedingStrategy);
      if (bracket.grandFinalReset) resetRound = bracket.wbRounds + bracket.lbRounds + 2;
      slotInserts = bracket.slots.map((slot) => ({
        phase_id: '__PHASE_ID__',
        round: slot.round,
        position: slot.position,
        source_a_type: slot.sourceAType,
        source_a_ref: slot.homeSource,
        source_b_type: slot.sourceBType,
        source_b_ref: slot.awaySource,
        ...EMPTY_SLOT_SIDES,
      }));
    } else {
      const { bracket } = shape;
      configJson = {
        bracketSize: bracket.bracketSize,
        mainBracketSize: bracket.mainBracketSize,
        fighterCount: bracket.fighterCount,
        byeCount: bracket.byeCount,
        byeSeedCount: bracket.byeSeedCount,
        playInMatchCount: bracket.playInMatchCount,
        hasPlayInRound: bracket.hasPlayInRound,
        rounds: bracket.rounds,
        autoAdvance: true,
        seedingStrategy,
      };
      slotInserts = bracket.slots.map((slot) => ({
        phase_id: '__PHASE_ID__',
        round: slot.round,
        position: slot.position,
        source_a_type: slot.sourceAType,
        source_a_ref: slot.homeSource,
        source_b_type: slot.sourceBType,
        source_b_ref: slot.awaySource,
        ...EMPTY_SLOT_SIDES,
      }));
    }

    // The ruleset its bouts are stamped with, read BEFORE the force delete and the phase and
    // its slots: a read that fails throws, and thrown after them the old bracket was gone, or
    // the new one stood with no bouts. A refused bracket, above, reads nothing.
    const rulesetStamp = await matchRulesetForTournament(this.supabase.service, tournamentId);

    // The first write. Every refusal above landed while the old bracket stood.
    if (replaced) {
      await this.replaceBracket(replaced, tournamentId, {
        organizationId,
        actorUserId: actorUserId === 'system' ? undefined : actorUserId,
        confirmed: dto.discardScoredResults ?? 0,
      });
    }

    // Create phase
    const { data: phase, error: phaseError } = await this.supabase.service
      .from('phases')
      .insert({
        tournament_id: tournamentId,
        type: phaseType,
        sort_order: 2,
        status: 'pending',
        config_json: configJson,
      })
      .select('id')
      .single();

    // A switch to team that committed after the kind check above: the database refuses a team
    // Tournament's double elimination (0290), and the door names it as its own check does.
    if (phaseError) {
      throw entrantKindRefusal(phaseError) ?? databaseFailed('the write of phases', phaseError);
    }
    if (!phase) throw new BadRequestException('Failed to create phase');
    const phaseId = (phase as { id: string }).id;

    // Insert bracket slots with real phase ID
    const finalInserts = slotInserts.map((s) => ({ ...s, phase_id: phaseId }));
    const { data: insertedSlots, error: slotInsertError } = await this.supabase.service
      .from('bracket_slots')
      .insert(finalInserts)
      .select(
        'id, phase_id, round, position, source_a_type, source_b_type, registration_a_id, registration_b_id, team_a_id, team_b_id',
      );

    if (slotInsertError) {
      throw databaseFailed('the write of bracket_slots', slotInsertError);
    }

    await this.createInitialBracketMatches(insertedSlots ?? [], rulesetStamp, resetRound);
    await restampAfterInsert(this.supabase.service, { tournamentId }, this.logger);

    // Single-elim: identify the bronze slot (source_a_type === 'loser_of') and
    // record its id in config_json so the frontend can locate it directly. Last: a write that
    // fails leaves a bracket with its bouts, which the organiser generates again.
    if (!isDoubleElim) {
      const bronzeSlot = (insertedSlots ?? []).find(
        (s) => (s as { source_a_type?: string }).source_a_type === 'loser_of',
      ) as { id: string } | undefined;
      if (bronzeSlot) {
        configJson['bronzeSlotId'] = bronzeSlot.id;
        const { error: bronzeErr } = await this.supabase.service
          .from('phases')
          .update({ config_json: configJson })
          .eq('id', phaseId);
        if (bronzeErr) throw databaseFailed('the write of phases', bronzeErr);
      }
    }

    // Note: bye advancement moved to populateBracket — it only
    // makes sense once R1 has registrations.

    this.logger.log(
      `Generated ${phaseType} bracket structure (size ${(configJson['bracketSize'] as number) ?? qualifyCount}, ${(configJson['byeCount'] as number) ?? 0} byes) for tournament ${tournamentId} — call POST /populate-bracket to seed R1`,
    );

    // Read back the canonical bracket so the response shape matches the GET
    // endpoint (includes `slots`, `wbRounds`, etc.) — the bracket
    // page renders <BracketView slots={bracket.slots} /> immediately after a
    // successful POST, and a missing `slots` field crashes the render.
    const bracket = await this.getTournamentBracket(tournamentId);
    if (!bracket?.phaseId) return bracket;
    // Ruling 76: measured against the bracket and Finals blocks together.
    const overBlock = await overBlockMinutes(this.supabase.service, tournamentId, {
      kind: 'bracket',
      phaseId: bracket.phaseId,
    });
    return { ...bracket, overBlock };
  }

  /**
   * The Tournament a bracket is generated for, read once: its organisation and its kind.
   *
   * Authorization, which this endpoint once lacked: its three siblings (populateBracket,
   * reseedBracketRoundOne, deleteBracketPhase) assert org admin, and `?force=true` deletes the
   * phase and every bout under it. A named actor must be an admin of the Tournament's
   * organisation; 'system' is the default no caller passes.
   *
   * The kind is checked for every caller, 'system' included, before any phase is read or written:
   * a team Tournament takes single elimination only, seeded by a strategy a team takes (call 2,
   * `assertTeamBracket`).
   */
  private async admitBracketGeneration(
    tournamentId: string,
    actorUserId: string,
    bracket: {
      phaseType: 'single_elim' | 'double_elim' | undefined;
      seedingStrategy: SeedingStrategy;
    },
  ): Promise<{
    kind: EntrantKind;
    organizationId: string | null;
    phaseType: 'single_elim' | 'double_elim';
  }> {
    const { data: tournamentRow, error } = await this.supabase.service
      .from('tournaments')
      .select('id, entrant_kind, format_json, events!inner(organization_id)')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    let organizationId: string | null = null;
    if (actorUserId !== 'system') {
      const eventEmbed = (tournamentRow as Record<string, unknown> | null)?.['events'];
      const event = Array.isArray(eventEmbed) ? eventEmbed[0] : eventEmbed;
      const orgId = (event as Record<string, unknown> | null)?.['organization_id'];
      if (!this.orgs || typeof orgId !== 'string') {
        throw new BadRequestException('Tournament organization could not be resolved');
      }
      await this.orgs.assertOrgRole(orgId, actorUserId, 'admin');
      organizationId = orgId;
    }
    const kind = storedKind((tournamentRow as { entrant_kind?: unknown } | null)?.entrant_kind);
    const format = formatOrRefused(
      (tournamentRow as { format_json?: unknown } | null)?.format_json,
      tournamentId,
    );
    const phaseType = bracket.phaseType ?? bracketTypeOf(format);
    // The kind first (a team still hears it), then the format (S3), before anything is written.
    if (kind === 'team') assertTeamBracket(phaseType, bracket.seedingStrategy);
    const notInFormat = phaseNotInFormat(format, phaseType);
    if (notInFormat) throw notInFormat;
    return { kind, organizationId, phaseType };
  }

  private async createInitialBracketMatches(
    insertedSlots: unknown[],
    rulesetStamp: MatchRulesetStamp,
    resetRound: number | null = null,
  ): Promise<void> {
    // Pre-create a placeholder matches row for EVERY non-bye bracket
    // slot at generation time, regardless of whether its registrations
    // are resolved yet. Downstream slots whose fighters won't be known
    // until upstream rounds complete carry null registrations on the
    // row; bracket-advance later UPDATEs the registrations into the
    // existing row instead of INSERTing a fresh one. Bye slots stay
    // excluded — no match is ever played at a bye.
    //
    // The schedule grid keys off `matches` rows existing; pre-creating
    // them is what lets an operator drag every R2/QF/SF/F/Bronze slot
    // onto the day's grid before any match has been played.
    // The double-elim reset slot is the one exception: it is only played
    // when the losers-bracket entrant wins the grand final, so it stays
    // match-less until BracketAdvanceService decides it is needed.
    const readySlots = (insertedSlots as Array<Record<string, unknown>>).filter(
      (slot) =>
        slot['source_b_type'] !== 'bye' &&
        (resetRound === null || slot['round'] !== resetRound) &&
        typeof slot['id'] === 'string' &&
        typeof slot['phase_id'] === 'string',
    );

    if (readySlots.length === 0) return;

    const { error } = await this.supabase.service
      .from('matches')
      .insert(readySlots.map((slot) => placeholderMatchRow(slot, rulesetStamp)));
    if (error) throw databaseFailed('the write of matches', error);
  }

  /**
   * PATCH /api/v1/phases/:id/bracket-config
   *
   * Edits a generated bracket's configuration without regenerating slots
   * or destroying match history. Currently only `grandFinalReset` is
   * editable (double-elim). Refuses when the final or bronze match has
   * already completed.
   */
  async editBracketConfig(phaseId: string, actorUserId: string, dto: EditBracketConfigDto) {
    const phase = await this.getPhaseWithOrg(phaseId);
    const phaseType = phase['type'] as string;
    if (phaseType !== 'single_elim' && phaseType !== 'double_elim') {
      throw new BadRequestException(`Phase ${phaseId} is not a bracket phase`);
    }
    const tournament = phase['tournaments'] as Record<string, unknown> | null;
    const event = tournament?.['events'] as Record<string, unknown> | null;
    const orgId = event?.['organization_id'];
    if (!this.orgs || typeof orgId !== 'string') {
      throw new BadRequestException('Phase organization could not be resolved');
    }
    await this.orgs.assertOrgRole(orgId, actorUserId, 'admin');

    const { data: phaseRow, error: phaseErr } = await this.supabase.service
      .from('phases')
      .select('config_json')
      .eq('id', phaseId)
      .maybeSingle();
    if (phaseErr) throw databaseFailed('the read of phases', phaseErr);
    if (!phaseRow) throw new NotFoundException(`Phase ${phaseId} not found`);
    const config = ((phaseRow as { config_json?: Record<string, unknown> }).config_json ??
      {}) as Record<string, unknown>;

    // Refuse if the final or bronze match has already completed.
    const { data: completed, error: completedErr } = await this.supabase.service
      .from('matches')
      .select('id')
      .eq('phase_id', phaseId)
      .eq('status', 'completed')
      .limit(1);
    // A fault is not "none completed": the lock would let the edit through.
    if (completedErr) throw databaseFailed('the read of matches', completedErr);
    if ((completed ?? []).length > 0) {
      throw new ConflictException(
        'Bracket configuration is locked because at least one match has completed.',
      );
    }

    const wantsDoubleElimEdit =
      dto.grandFinalReset !== undefined ||
      dto.secondChanceTarget !== undefined ||
      dto.bronzeMatch !== undefined ||
      dto.repechageEntrySize !== undefined;
    if (wantsDoubleElimEdit && phaseType !== 'double_elim') {
      throw new BadRequestException('Podium options only apply to double-elim brackets');
    }

    // This endpoint updates config_json ONLY — it never rebuilds bracket_slots.
    // The podium model and the repechage cutoff change which slots exist, so
    // applying them here would leave a bracket whose stored shape contradicts
    // its rows. Regenerating is the operation that can do that safely, and it
    // already has its own confirmation in the UI.
    const structural = structuralConfigChanges(dto, config);
    if (structural.length > 0) {
      throw new ConflictException(
        `Changing ${structural.join(', ')} reshapes the losers bracket, so it cannot be ` +
          'edited in place. Regenerate the bracket to apply it.',
      );
    }

    const next = { ...config };
    if (dto.grandFinalReset !== undefined) {
      next['grandFinalReset'] = dto.grandFinalReset;
      await this.syncGrandFinalResetSlot(phaseId, config, dto.grandFinalReset);
    }

    const { data: updated, error: updateErr } = await this.supabase.service
      .from('phases')
      .update({ config_json: next })
      .eq('id', phaseId)
      .select('id, config_json')
      .single();
    if (updateErr) throw databaseFailed('the write of phases', updateErr);

    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: 'phase.bracket_config_edited',
      entityType: 'phase',
      entityId: phaseId,
      payload: { changes: dto, phaseType },
    });

    return updated;
  }

  /**
   * Add or drop the conditional grand-final reset slot so it matches an edited
   * `grandFinalReset` flag.
   *
   * Slice 1 made the reset slot conditional at GENERATION time but left this
   * endpoint writing config only, so turning the option on afterwards flipped
   * the flag without ever creating the slot it controls — the bracket then had
   * no reset to play and the flag was a lie. The reset slot deliberately
   * carries no `matches` row (`createInitialBracketMatches` skips it), so
   * adding or dropping it destroys no history.
   *
   * The slot is taken from the generator rather than hand-written here: the
   * advancement ref strings must agree EXACTLY with what it emits, and a
   * second copy of them is a silent permanent stall waiting to happen.
   *
   * A read of the reset slot that fails is a fault, not "no reset slot yet": a second one would
   * be made (ruling 1162).
   */
  private async syncGrandFinalResetSlot(
    phaseId: string,
    config: Record<string, unknown>,
    enabled: boolean,
  ): Promise<void> {
    const wbRounds = config['wbRounds'];
    const lbRounds = config['lbRounds'];
    const fighterCount = config['fighterCount'];
    const bracketSize = config['bracketSize'];
    if (typeof wbRounds !== 'number' || typeof lbRounds !== 'number') return;
    const resetRound = wbRounds + lbRounds + 2;
    if (!enabled) {
      const { error: deleteErr } = await this.supabase.service
        .from('bracket_slots')
        .delete()
        .eq('phase_id', phaseId)
        .eq('round', resetRound);
      if (deleteErr) throw databaseFailed('the write of bracket_slots', deleteErr);
      return;
    }

    const { data: existing, error: existingErr } = await this.supabase.service
      .from('bracket_slots')
      .select('id')
      .eq('phase_id', phaseId)
      .eq('round', resetRound)
      .limit(1);
    if (existingErr) throw databaseFailed('the read of bracket_slots', existingErr);
    if ((existing ?? []).length > 0) return;
    if (typeof fighterCount !== 'number' || typeof bracketSize !== 'number') return;

    const regenerated = doubleElimBracket(
      fighterCount,
      doubleElimOptionsFromDto({ ...config, grandFinalReset: true }, bracketSize),
    );
    const reset = regenerated.slots.find((s) => s.section === 'RESET');
    if (!reset) return;

    const { error: insertErr } = await this.supabase.service.from('bracket_slots').insert({
      phase_id: phaseId,
      round: reset.round,
      position: reset.position,
      source_a_type: reset.sourceAType,
      source_a_ref: reset.homeSource,
      source_b_type: reset.sourceBType,
      source_b_ref: reset.awaySource,
      ...EMPTY_SLOT_SIDES,
    });
    if (insertErr) throw databaseFailed('the write of bracket_slots', insertErr);
  }

  /**
   * POST /api/v1/phases/:id/reseed
   *
   * "Re-seed Round 1" is a fill (ruling 1391): `populateBracket` with the strategy the organiser
   * picks, the bracket's stored fill choice and the button's seats. So it waits for the Pools,
   * refuses once a Round-1 bout started, stores the strategy before any slot, and advances the
   * byes, as the fill does; the automatic re-fill after it replays it. A draw is drawn fresh and
   * stored, so the re-fill replays the new one.
   */
  async reseedBracketRoundOne(phaseId: string, actorUserId: string, dto: ReseedBracketDto) {
    const phase = await this.getPhaseWithOrg(phaseId);
    const phaseType = phase['type'] as string;
    if (phaseType !== 'single_elim' && phaseType !== 'double_elim') {
      throw new BadRequestException(`Phase ${phaseId} is not a bracket phase`);
    }
    const tournamentId = phase['tournament_id'] as string;
    const { moved: _moved, ...answer } = await this.populateBracket(tournamentId, {}, actorUserId, {
      seats: 'drop-out',
      strategy: dto.strategy,
    });
    return answer;
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/populate-bracket
   *
   * Populate bracket R1 from pool standings (or registration seed when
   * no pool phase exists). Splits the seeding responsibility out of
   * generateBracket so the operator can choose when fighters land in
   * the bracket — typically AFTER all pool matches are complete.
   *
   * Auto-hook path: scoring services pass actorUserId='system' and
   * options.silentIfGateNotMet=true so a no-op return is safe when
   * pools aren't done yet OR a bracket R1 match has already started.
   *
   * `seats` (required, Call 90): the automatic re-fill sends `'keep-seated'`, so an out entrant (a
   * Fighter or a team) that holds a seeded slot keeps it (ruling 1351); the button sends
   * `'drop-out'`, so every out entrant gives its seat when one still in can take it (ruling 1364).
   *
   * `strategy` (a reseed, ruling 1391): the organiser's pick instead of the stored strategy, stored
   * with the config before any slot; a draw is drawn fresh rather than replayed.
   */
  async populateBracket(
    tournamentId: string,
    dto: PopulateBracketDto,
    actorUserId: string,
    options: {
      silentIfGateNotMet?: boolean;
      seats: 'keep-seated' | 'drop-out';
      strategy?: SeedingStrategy;
    },
  ): Promise<{
    phaseId: string;
    seedingMode: 'overall' | 'by-pool-place';
    slotsSeeded: number;
    skipped?: string;
    /** Whether the bracket changed: a populate that draws the same one again moves nothing. */
    moved: boolean;
    /**
     * Which ranking source drove the bracket seeding. The FE branches
     * the success toast on this so straight-to-bracket tournaments
     * (no pool phase → registration-seed fallback) don't display the
     * misleading "Bracket populated from pool standings" message.
     */
    source: R1RankingSource;
    /**
     * Things the organiser should know about a draw that still succeeded —
     * a tie at the qualification cut, or places left empty. Empty on the happy path.
     */
    warnings: SeedingWarning[];
  }> {
    // 1. Bracket phase + auth context (joined via tournaments + events).
    const { data: bracketPhase, error: bracketPhaseErr } = await this.supabase.service
      .from('phases')
      .select(
        'id, type, config_json, created_at, tournament_id, tournaments!inner(event_id, entrant_kind, events!inner(organization_id))',
      )
      .eq('tournament_id', tournamentId)
      .in('type', ['single_elim', 'double_elim'])
      .maybeSingle();
    // A fault is not "no bracket": the organiser would be told to generate one.
    if (bracketPhaseErr) throw databaseFailed('the read of phases', bracketPhaseErr);
    if (!bracketPhase) {
      if (options.silentIfGateNotMet) {
        return {
          phaseId: '',
          seedingMode: 'overall',
          slotsSeeded: 0,
          moved: false,
          skipped: 'no_bracket',
          source: 'pool-standings',
          warnings: [],
        };
      }
      throw new BadRequestException(
        'No bracket phase exists for this tournament. Generate one first.',
      );
    }
    const phaseRow = bracketPhase as Record<string, unknown>;
    const phaseId = phaseRow['id'] as string;
    const config = (phaseRow['config_json'] ?? {}) as Record<string, unknown>;
    const tournamentEmbed = phaseRow['tournaments'] as Record<string, unknown>;
    const eventEmbed = tournamentEmbed['events'] as Record<string, unknown>;
    const organizationId = eventEmbed['organization_id'] as string;
    const kind = storedKind(tournamentEmbed['entrant_kind']);

    // 2. Auth — non-system actors must be org admins. The kind is checked for every actor.
    if (actorUserId !== 'system') {
      if (!this.orgs) throw new BadRequestException('Organizations service not wired');
      await this.orgs.assertOrgRole(organizationId, actorUserId, 'admin');
    }
    if (kind === 'team') assertTeamBracketType(phaseRow['type'] as string);

    // 3. Resolve seeding mode (DTO > persisted > default).
    const persistedMode = knownSeedingMode(config['populateSeedingMode']);
    const seedingMode: 'overall' | 'by-pool-place' = dto.seedingMode ?? persistedMode ?? 'overall';

    // 4. Seed slots for this phase: round 0 (play-in) AND round 1. For
    //    non-power-of-two fields the generator emits a play-in round whose
    //    slots also carry "seed N" refs; without seeding them the R0 matches
    //    stay empty and the play-in can't be played (its winners never reach
    //    the round-1 "winner of R0Px" slots). Power-of-two brackets have no
    //    round-0 slots, so [0, 1] is a no-op for them.
    const { data: seedSlots, error: seedSlotsErr } = await this.supabase.service
      .from('bracket_slots')
      .select(
        'id, round, position, source_a_ref, source_b_ref, registration_a_id, registration_b_id, team_a_id, team_b_id',
      )
      .eq('phase_id', phaseId)
      .in('round', [0, 1])
      .order('round', { ascending: true })
      .order('position', { ascending: true });
    // A fault is not "no Round-1 slot": the started check below would then look at nothing.
    if (seedSlotsErr) throw databaseFailed('the read of bracket_slots', seedSlotsErr);
    const slots = (
      (seedSlots ?? []) as Array<
        SlotSides & {
          id: string;
          round: number;
          position: number;
          source_a_ref: string | null;
          source_b_ref: string | null;
        }
      >
    ).map((s) => ({
      id: s.id,
      position: s.position,
      // Map each side to the fighter whose rank == the slot's intended seed.
      seedA: parseSeed(s.source_a_ref),
      seedB: parseSeed(s.source_b_ref),
      stored: s,
    }));

    // 5. Refuse if any R1 match has already started.
    if (slots.length > 0) {
      const slotIds = slots.map((s) => s.id);
      const { data: blockingMatches, error: blockingErr } = await this.supabase.service
        .from('matches')
        .select('id, bracket_slot_id, status')
        .in('bracket_slot_id', slotIds)
        .not('status', 'eq', 'scheduled')
        .not('status', 'eq', 'voided');
      // A fault is not "none started": the populate would reseed a bracket under way.
      if (blockingErr) throw databaseFailed('the read of matches', blockingErr);
      if ((blockingMatches ?? []).length > 0) {
        if (options.silentIfGateNotMet) {
          return {
            phaseId,
            seedingMode,
            slotsSeeded: 0,
            moved: false,
            skipped: 'r1_already_started',
            source: 'pool-standings',
            warnings: [],
          };
        }
        throw new ConflictException({
          message: 'Cannot populate Round 1 — at least one match has already started.',
          blockingMatchIds: (blockingMatches ?? []).map((m) => (m as { id: string }).id),
        });
      }
    }

    // 6. Resolve rankings. The strategy stamped by generateBracket decides the
    //    ORDER; the pool-completion gate inside still decides the TIMING for
    //    every strategy, because a tournament with pools populates its bracket
    //    after pools regardless of how the fighters are ranked (and the
    //    auto-hook depends on that gate firing exactly once). A reseed's pick wins.
    const strategy =
      options.strategy ?? (config['seedingStrategy'] as SeedingStrategy | undefined) ?? 'snake';
    const { lastRound } = await this.loadPoolSeedingContext(tournamentId);
    // The sides as stored, read before this populate writes them (ruling 1351).
    const storedSides = slots.map((s) => {
      const sides = sidesOfSlot(s.stored);
      return { seedA: s.seedA, seedB: s.seedB, entrantAId: sides.a, entrantBId: sides.b };
    });
    const resolved = await this.resolveSeedingRankings(tournamentId, {
      strategy,
      seedingMode,
      layout: seedLayoutOfRows(slots.map((s) => s.stored)),
      // A reseed draws fresh: the organiser pressing it asks for a new draw, not a replay.
      randomSeed: options.strategy
        ? undefined
        : (config['seedingRandomSeed'] as number | undefined),
      lastRound,
      kind,
      phaseType: phaseRow['type'] as string,
      seatCount: seatCountOf(slots),
      seated: options.seats === 'keep-seated' ? seatedSidesOf(storedSides) : 'drop-all',
      madeAt: phaseRow['created_at'] as string,
    });
    if (!resolved.ok) {
      // A gate the next bouts open waits in silence; levels that can never seed are a setting no
      // bout mends, so they throw: the fill after the last bout logs them and tells the organisers.
      if (options.silentIfGateNotMet && resolved.reason !== 'tiers_cannot_seed') {
        return {
          phaseId,
          seedingMode,
          slotsSeeded: 0,
          moved: false,
          skipped: resolved.reason,
          source: 'pool-standings',
          warnings: [],
        };
      }
      throw (
        resolved.click ??
        new ConflictException({ message: resolved.refusal, reason: resolved.reason })
      );
    }
    const { rankings, source, warnings, placementExhaustive } = resolved;
    const usedRandomSeed = resolved.randomSeed;

    // 7. Compute the plan.
    const rulesetStamp = await matchRulesetForTournament(this.supabase.service, tournamentId);
    const plan = buildR1SeedingPlan(rankings, slots);
    // The seed sides this plan leaves holding nobody (Call 12): each plan row on its slot, by id.
    const slotOf = new Map(slots.map((slot) => [slot.id, slot]));
    const emptySeats = emptySeatCountOf(
      plan.map((row) => ({ ...slotOf.get(row.slotId)!, ...row })),
    );
    if (emptySeats > 0) warnings.push({ code: 'places-empty', count: emptySeats });

    // 8. Persist the seeding mode this fill used on the phase config: the
    //    automatic re-fill reads it back (step 3), and the drift check compares
    //    with this fill. An N stored before ruling 1393 is left as it is and
    //    never read (the wipe clears it). And
    //    the PRNG seed so it reproduces this draw exactly (and a contested draw
    //    can be replayed). Written FIRST, before any slot: a failure here writes
    //    nothing, and a failure in the slots below leaves the seed stored, so
    //    the next populate draws the same bracket and then advances the byes.
    //    Written last, its failure left a bracket that looked seeded with its
    //    byes never advanced (step 10 is the only place they advance). A
    //    reseed stores its strategy here too, so a re-fill after it, and the
    //    drift check, replay the reseed.
    if (options.strategy) config['seedingStrategy'] = options.strategy;
    config['populateSeedingMode'] = seedingMode;
    if (usedRandomSeed !== undefined) {
      config['seedingRandomSeed'] = usedRandomSeed;
    }
    const { error: configErr } = await this.supabase.service
      .from('phases')
      .update({ config_json: config })
      .eq('id', phaseId);
    if (configErr) throw databaseFailed('the write of phases', configErr);

    // 9. Apply per-slot updates + match upsert.
    let slotsSeeded = 0;
    let moved = false;
    const slotById = new Map(slots.map((s) => [s.id, s]));
    for (const update of plan) {
      const seats = {
        ...seatColumns(kind, 'a', update.entrantAId),
        ...seatColumns(kind, 'b', update.entrantBId),
      };
      const { error: slotErr } = await this.supabase.service
        .from('bracket_slots')
        .update(seats)
        .eq('id', update.slotId);
      if (slotErr) throw databaseFailed('the write of bracket_slots', slotErr);
      const stored = slotById.get(update.slotId)?.stored;
      if (!stored || !holdsSeats(stored, seats)) moved = true;

      // Match row: push whatever sides we know into the placeholder row
      // pre-created at generation (createInitialBracketMatches), inserting
      // only as a fallback when that row is missing.
      //
      // Writing ONLY when both sides are known was wrong, because a slot
      // with one null side is not necessarily a bye. Double elim never
      // emits byes at all — a play-in bracket's WB-R1 slot has a null side
      // because it waits on `winner of WBR0Px`. Skipping the write there
      // left the seeded side NULL on the matches row forever: writeSlotSide
      // later fills only the side IT advances, so resolveLoser could not
      // tell who lost, every `loser of WBR1Px` ref went unfilled, and the
      // entire losers bracket (plus the grand final and reset) stalled
      // permanently. Byes need no special case here: they never get a
      // matches row, so the UPDATE below simply matches nothing. A seed side
      // this fill leaves empty is cleared on the bout too, as on its slot.
      const sides = fillBoutSides(kind, update, slotById.get(update.slotId)!);
      const bothSidesKnown = !!update.entrantAId && !!update.entrantBId;

      if (Object.keys(sides).length > 0) {
        const toMake = bothSidesKnown
          ? {
              phase_id: phaseId,
              bracket_slot_id: update.slotId,
              ...seatColumns(kind, 'red', update.entrantAId),
              ...seatColumns(kind, 'blue', update.entrantBId),
              ...rulesetStamp,
              status: 'scheduled',
              red_score: 0,
              blue_score: 0,
              match_number_label: String(slotById.get(update.slotId)?.position ?? ''),
            }
          : null;
        // The slot's LIVE bout: a voided one keeps its slot beside it (0094).
        if (await seatSlotMatch(this.supabase.service, update.slotId, sides, toMake)) {
          moved = true;
        }
      }
      // Counts slots seeded on BOTH sides, i.e. playable now — unchanged.
      if (bothSidesKnown) slotsSeeded++;
    }

    // 10. Advance bye slots so single-side R1 slots cascade.
    if (this.bracketAdvance) {
      if (await this.bracketAdvance.advanceByeSlots(phaseId)) moved = true;
    }

    // 11. Audit log.
    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: options.strategy ? 'phase.bracket_reseeded' : 'phase.bracket_populated',
      entityType: 'phase',
      entityId: phaseId,
      payload: {
        seedingMode,
        slotsSeeded,
        emptySeats,
        rankingsCount: rankings.length,
        strategy,
        source,
        // Recorded so a contested draw can be replayed exactly.
        randomSeed: usedRandomSeed ?? null,
        // By Pool place: false when the placement's search ran out of budget (best found kept).
        ...(placementExhaustive === undefined ? {} : { placementExhaustive }),
      },
    });

    this.logger.log(
      `Populated bracket (phase=${phaseId}, mode=${seedingMode}, strategy=${strategy}, slotsSeeded=${slotsSeeded}, source=${source})`,
    );
    await restampAfterInsert(this.supabase.service, { tournamentId }, this.logger);
    return { phaseId, seedingMode, slotsSeeded, moved, source, warnings };
  }

  /**
   * The ranking after the format's last pool round (`rankingAfter(t, 'last')`), which the
   * seeding branch reads, or null when the pool branch does not apply at all.
   *
   * Null covers both "no pool phase" and "the rounds service is not wired",
   * which is exactly what `populateBracket`'s `poolPhase && this.poolRounds`
   * meant when this was inline. Extracted so the bracket READ can hand the
   * rows it already fetched to `resolveSeedingRankings` instead of recomputing
   * standings a second time on a hot page.
   *
   * Deliberately does not swallow a standings error: `populateBracket` has
   * always let that propagate, and `computePoolGate` owns its own tolerance.
   */
  private async loadPoolSeedingContext(
    tournamentId: string,
  ): Promise<{ hasPoolPhase: boolean; lastRound: RankingAfter | null }> {
    // A fault throws, never "no pool phase": that would seed the bracket from the Registrations.
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    if (phases.length === 0) return { hasPoolPhase: false, lastRound: null };
    if (!this.poolRounds) return { hasPoolPhase: true, lastRound: null };
    // One read for the gate, the overall seeds and the Pools of "By Pool place".
    return {
      hasPoolPhase: true,
      lastRound: await this.poolRounds.rankingAfter(tournamentId, 'last'),
    };
  }

  /**
   * The Round-1 rank order, or the gate that says it is not available yet.
   *
   * Extracted from `populateBracket` so a READ can ask the same question
   * without a write path's right to throw: the bracket page needs to know
   * whether the slots still agree with the standings, and a 409 is not an
   * answer it can render. The two pool gates and the Swiss one therefore come
   * back as `ok: false`; `populateBracket` maps them onto the `skipped` strings
   * and exception it has always returned, so nothing about that endpoint changed.
   * The auto-populate asks after EVERY Pool and Swiss bout, so "not yet" must
   * never read as a failure to fill the bracket (ruling 1176).
   *
   * The two BadRequests below stay throws on purpose. They are not "not yet" —
   * they are a misconfigured tournament, and the read never reaches them (it
   * only resolves for result-derived strategies, and only once the source is
   * final).
   */
  private async resolveSeedingRankings(
    tournamentId: string,
    input: {
      strategy: SeedingStrategy;
      seedingMode: 'overall' | 'by-pool-place';
      /** Where each seed meets the draw, from the R0+R1 slots: the placement by Pool place's. */
      layout: SeedLayout;
      randomSeed?: number;
      lastRound: RankingAfter | null;
      /** The Tournament's kind: a team Tournament ranks its teams (call 3). */
      kind: EntrantKind;
      /** The bracket's type: a double-elimination bracket moves nobody (ruling 1354). */
      phaseType: string;
      /** The seeded sides of the R0+R1 slots (`seatCountOf`): the seats an out entrant may give. */
      seatCount: number;
      /**
       * The entrants that hold a seeded side, ranked as in (rulings 1349, 1351); `'drop-all'`
       * ranks every out entrant as movable (the button, ruling 1364).
       */
      seated: ReadonlySet<string> | 'drop-all';
      /** The bracket phase's `created_at`: who went out before it was made (ruling 1365). */
      madeAt: string;
    },
  ): Promise<SeedingResolution> {
    const { strategy, lastRound } = input;

    if (!lastRound) {
      // No pool phase → rank straight from registrations. `by-pool-rank` is
      // the one strategy that cannot degrade here: an operator who explicitly
      // asked to seed from pool rank must not silently get registration order
      // instead. Refusing is the entire behavioural difference between
      // `by-pool-rank` and the default.
      if (strategy === 'by-pool-rank') {
        const click = new BadRequestException({
          message:
            'Seeding strategy "by-pool-rank" requires a pool phase — this tournament has none. Pick another strategy or generate pools first.',
          code: 'pool_rank_needs_pools',
        });
        if (!(await this.swissUnderWay(tournamentId))) throw click;
        return { ok: false, reason: 'swiss_not_finished', refusal: click.message, click };
      }
      // FE branches the success toast on `source` so straight-to-bracket
      // tournaments see an honest message instead of the pool-standings text.
      return this.rankedByRegistrations(tournamentId, input);
    }

    // No Pool in the last round means "pool phase exists but no pools created yet" (or the
    // standings query produced nothing). `.every()` returns true vacuously for
    // an empty array, which silently bypassed the gate before this guard —
    // operator would see a 200 with slotsSeeded:0 and a misleading "populated
    // from pool standings" toast. The format's last round missing or not drawn is
    // "not finished", as open Pools are.
    const gate = lastRoundGate(lastRound);
    if (gate === 'no_pool_data') {
      return {
        ok: false,
        reason: 'no_pool_data',
        refusal: 'No pool data available — generate pools and play matches first.',
      };
    }
    if (gate === 'not_finished') {
      return { ok: false, reason: 'pools_not_finished', refusal: 'Pools have not finished yet' };
    }

    if (strategy === 'by-rating' || strategy === 'random' || strategy === 'by-swiss-rank') {
      // Pools decided WHEN we populate; these strategies decide the order from
      // data that has nothing to do with pool results. `by-swiss-rank` is here
      // because a three-stage tournament (pools → Swiss → bracket) HAS a pool
      // phase but seeds its bracket from the Swiss phase that came after it.
      return this.rankedByRegistrations(tournamentId, input);
    }

    // A last round with levels that cannot seed this bracket (S2 part 3): its code, by the page.
    const refused = tiersSeatingRefusal(lastRound, input);
    if (refused) {
      return { ok: false, reason: 'tiers_cannot_seed', refusal: refused.message, click: refused };
    }
    // After the gates: "not yet" reads nothing more (Call 90).
    const movable = await this.movableOut(tournamentId, input);
    // The last round's Fighters only: one cut before it never takes a seat (spec, call 2).
    return {
      ok: true,
      source: 'pool-standings',
      warnings: [],
      ...lastRoundSeating(lastRound, input, movable),
    };
  }

  /**
   * The out entrants a fill by Pool rank may replace (Call 90): the Tournament's out Fighters or
   * teams, less those `seated` (`'drop-all'`: none kept), in ruling 1365's tiers. A single-
   * elimination bracket only: a double-elimination one moves nobody (ruling 1354).
   */
  private async movableOut(
    tournamentId: string,
    input: {
      kind: EntrantKind;
      phaseType: string;
      seated: ReadonlySet<string> | 'drop-all';
      madeAt: string;
    },
  ): Promise<OutTiers> {
    if (!skipAppliesTo(input.phaseType)) return NONE_MOVABLE;
    const out = await outSinceByEntrantOf(this.supabase.service, tournamentId, input.kind);
    return outTiersOf(out, input.seated, input.madeAt);
  }

  /** `resolveRegistrationRanking`, its Swiss gate as the Pool gates are: "not yet", not a throw. */
  private async rankedByRegistrations(
    tournamentId: string,
    input: { kind: EntrantKind; strategy: SeedingStrategy } & StaticSeats,
  ): Promise<SeedingResolution> {
    const { kind, strategy } = input;
    try {
      const ranking = await this.resolveRegistrationRanking(tournamentId, kind, strategy, input);
      return { ok: true, ...ranking };
    } catch (err) {
      if (!(err instanceof SwissNotFinished)) throw err;
      return { ok: false, reason: 'swiss_not_finished', refusal: err.message, click: err };
    }
  }

  /** A Swiss phase of this Tournament still has rounds to fight. */
  private async swissUnderWay(tournamentId: string): Promise<boolean> {
    const standings = await this.swissStandings?.getSwissStandings(tournamentId);
    return standings?.phaseId != null && !swissIsOver(standings);
  }

  /** Every pool round's phase, and every Pool, each with its round (0313). */
  async listTournamentPools(tournamentId: string) {
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    const rounds = phases.map((p) => ({ round: p.round, phaseId: p.id, drawnAt: p.drawnAt }));
    if (phases.length === 0) return { rounds, pools: [] };
    const roundOfPhase = new Map(phases.map((p) => [p.id, p.round]));

    const { data, error } = await this.supabase.service
      .from('pools')
      .select(
        // 0083 retired registrations.fighter_id; identity flows via
        // persons.global_person_id. A seat holds a Registration or a team (0282).
        'id, name, tier, sort_order, phase_id, pool_members(registration_id, team_id, seed, registrations(id, persons(given_name, family_name, clubs(name), hema_ratings_id, global_persons(hema_ratings_id))), teams(id, name, color, logo_url))',
      )
      .in('phase_id', [...roundOfPhase.keys()])
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of pools', error);

    const weightedRatings = await this.weightedRatingsForTournament(tournamentId, true);
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const teamRatings = await this.poolTeamRatings(tournamentId, rows);

    return {
      rounds,
      pools: rows.map((pool) => ({
        id: pool['id'],
        name: pool['name'],
        round: roundOfPhase.get(pool['phase_id'] as string) ?? 1,
        tier: (pool['tier'] as PoolTier | null) ?? null,
        // By seed: an embed has no order, and a draw of round 2 writes its seats in another.
        members: ((pool['pool_members'] ?? []) as Array<Record<string, unknown>>)
          .map((member) => ({
            ...poolSeatOf(
              member['registrations'] as PoolSeatRegistration | null,
              member['teams'] as TeamEmbed | null,
              weightedRatings,
              teamRatings,
            ),
            seed: (member['seed'] as number | null) ?? 0,
          }))
          .sort((a, b) => a.seed - b.seed),
      })),
    };
  }

  /**
   * Load the registrations eligible for bracket seeding, in seed order.
   *
   * `withRatings` gates a `persons → global_persons` embed that only
   * `by-rating` needs — the default path keeps its narrow select so the common
   * case doesn't pay for a two-level join. The rating is the roster row's,
   * else the profile's (eventHemaRatingsId).
   *
   * An out Fighter (Withdrawn, Disqualified) is read too, marked `out`, with when she went out
   * (`outSince`, ruling 1365): she is ranked, and seated when nobody still in can take her seat
   * (ruling 1364), so no seed is left empty by her.
   */
  private async loadSeedableRegistrations(
    tournamentId: string,
    opts: { withRatings: boolean },
  ): Promise<Array<SeedableEntrant & { out: boolean; outSince: string | null }>> {
    const select = opts.withRatings
      ? 'id, seed, bib_number, status, out_since, persons(hema_ratings_id, global_persons(hema_ratings_id))'
      : 'id, seed, bib_number, status, out_since';
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select(select)
      .eq('tournament_id', tournamentId)
      .in('status', ['registered', 'checked_in', 'done', 'withdrawn', 'disqualified'])
      .order('seed', { ascending: true, nullsFirst: false });
    // A fault is not "nobody to seed": the bracket would be filled with empty slots.
    if (error) throw databaseFailed('the read of registrations', error);
    return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => {
      // registrations.person_id is a plain FK, so `persons` embeds as an
      // object, not an array (see the embed-flip trap in the docs).
      return {
        id: row['id'] as string,
        seed: (row['seed'] as number | null) ?? null,
        bibNumber: (row['bib_number'] as number | null) ?? null,
        hemaRatingsId: eventHemaRatingsId(row['persons'] as RatedPerson | null),
        out: row['status'] === 'withdrawn' || row['status'] === 'disqualified',
        outSince: (row['out_since'] as string | null) ?? null,
      };
    });
  }

  /**
   * Resolve the R1 rank order for the strategies that read registrations
   * rather than pool standings (`snake`, `by-rating`, `random`).
   *
   * `by-pool-rank` never reaches here — callers that have no pool standings to
   * offer reject it outright, which is the whole point of the option: it makes
   * the otherwise-silent fallback to registration seed an explicit error.
   *
   * Returns the PRNG seed actually used for `random` so the caller can persist
   * it. A draw nobody can replay is not defensible when someone contests it.
   *
   * The ranker ranks the out Fighters too, then `seatRankingInTiers` replaces those an entrant
   * still in can stand for (ruling 1364, Call 90), one out before the bracket was made first
   * (ruling 1365). A draw runs over the whole list, so a re-fill with nothing else changed draws
   * the same. A double-elimination bracket ranks the Fighters still in only (ruling 1354), as
   * before 1364. `by-swiss-rank` ranks from the Swiss standings.
   */
  private async resolveRegistrationRanking(
    tournamentId: string,
    kind: EntrantKind,
    strategy: SeedingStrategy,
    opts: StaticSeats,
  ): Promise<EntrantRanking> {
    if (kind === 'team') return this.resolveTeamRanking(tournamentId, strategy, opts);
    const listed = await this.loadSeedableRegistrations(tournamentId, {
      withRatings: strategy === 'by-rating',
    });
    // The Swiss standings move nobody: no tiers, so the bracket time is never asked of them.
    if (strategy === 'by-swiss-rank') {
      const { rankings, warnings } = await this.rankFromSwiss(tournamentId);
      return { rankings, source: 'swiss-standings', warnings };
    }
    const regs = skipAppliesTo(opts.phaseType) ? listed : listed.filter((reg) => !reg.out);
    const tiers = outTiersOf(
      new Map(regs.filter((reg) => reg.out).map((reg) => [reg.id, reg.outSince])),
      opts.seated,
      opts.madeAt,
    );
    const toSeats = (rankings: RankedEntrant[]) =>
      seatRankingInTiers(rankings, tiers, opts.seatCount);

    if (strategy === 'by-rating') {
      const ratings = await this.weightedRatingsForTournament(tournamentId);
      return { rankings: toSeats(rankByRating(regs, ratings)), source: 'rating', warnings: [] };
    }
    if (strategy === 'random') {
      const randomSeed = opts.randomSeed ?? Math.floor(Math.random() * 0x7fffffff);
      const rankings = toSeats(rankRandom(regs, randomSeed));
      return { rankings, source: 'random', randomSeed, warnings: [] };
    }
    return { rankings: toSeats(rankBySeed(regs)), source: 'registration-seed', warnings: [] };
  }

  /**
   * The Round-1 order of a team Tournament's teams (ruling 982, call 3): by seed, ranked 1..N in
   * that order; by the teams' rating (ruling 1109), the unrated last; or a draw its seed replays.
   * A strategy a team does not take is refused before the read.
   *
   * Every team is ranked, out ones too, then `seatRankingInTiers` replaces an out team only when a
   * team still in can take its seat (ruling 1364), one out before the bracket was made first
   * (ruling 1365). A team bracket is single elimination only (0290). A draw runs over every team,
   * so a re-fill with nothing else changed draws the same.
   */
  private async resolveTeamRanking(
    tournamentId: string,
    strategy: SeedingStrategy,
    opts: StaticSeats,
  ): Promise<EntrantRanking> {
    assertTeamSeeding(strategy);
    const teams = await readTeamsForDraw(this.supabase.service, tournamentId, { withOut: true });
    const out = new Map(
      teams
        .filter((team) => teamOutStatusOf(team.out_status) !== null)
        .map((team) => [team.id, team.out_since]),
    );
    const tiers = outTiersOf(out, opts.seated, opts.madeAt);
    const toSeats = (rankings: RankedEntrant[]) =>
      seatRankingInTiers(rankings, tiers, opts.seatCount);
    if (strategy === 'by-rating') {
      const ratings = await this.teamRatingsOf(tournamentId, await this.ratingWeapon(tournamentId));
      return {
        rankings: toSeats(rankTeamsByRating(teams, ratings)),
        source: 'rating',
        warnings: [],
      };
    }
    if (strategy !== 'random') {
      return {
        rankings: toSeats(rankTeamsBySeed(teams)),
        source: 'registration-seed',
        warnings: [],
      };
    }
    const randomSeed = opts.randomSeed ?? Math.floor(Math.random() * 0x7fffffff);
    return {
      rankings: toSeats(rankTeamsRandom(teams, randomSeed)),
      source: 'random',
      randomSeed,
      warnings: [],
    };
  }

  /**
   * Round-1 order from a finished Swiss phase.
   *
   * No snake flattening, unlike `by-pool-rank`: pool standings are N separate
   * lists that have to be interleaved, whereas Swiss standings are already ONE
   * ranked list. Rank K becomes seed K.
   *
   * Refuses an unfinished phase rather than seeding from a mid-event snapshot,
   * which would look like a real seeding and be defended as one.
   */
  private async rankFromSwiss(
    tournamentId: string,
  ): Promise<{ rankings: RankedEntrant[]; warnings: SeedingWarning[] }> {
    if (!this.swissStandings) {
      throw new BadRequestException('Swiss standings are unavailable on this server');
    }
    const standings = await this.swissStandings.getSwissStandings(tournamentId);
    if (!standings.phaseId) {
      throw new SwissNotFinished(
        'by-swiss-rank seeding needs a Swiss phase on this tournament; none was found.',
        'swiss_phase_missing',
      );
    }
    if (!swissIsOver(standings)) {
      const { roundsCompleted, roundCount } = standings;
      throw new SwissNotFinished(
        `by-swiss-rank seeding needs the Swiss phase to be finished — ${roundsCompleted} of ${roundCount} rounds are complete. Finalise it early if the phase is being cut short.`,
        'swiss_not_finished',
        { roundsCompleted, roundCount },
      );
    }
    if (standings.rows.length === 0) {
      throw new BadRequestException('The Swiss phase has no ranked fighters to seed from.');
    }

    const warnings = this.tiedAtCutWarnings(standings.rows);

    return {
      rankings: standings.rows.map((row) => ({
        rank: row.rank,
        entrantId: row.entrantId,
      })),
      warnings,
    };
  }

  /**
   * Fighters left level on EVERY configured tiebreak.
   *
   * `applyRanking` writes `decidingTiebreak: null` on a row it could not
   * separate from the one above, which is exactly the condition: if such a row
   * straddles the qualification cut, which of the two qualified was arbitrary.
   *
   * RETURNED, not just logged. A server log is not somewhere an organiser looks
   * between rounds, and a rank is not something they can act on — so the
   * warning names the fighters and can be read straight off a toast.
   */
  private tiedAtCutWarnings(
    rows: Array<{ rank: number; displayName: string; decidingTiebreak?: unknown }>,
  ): SeedingWarning[] {
    const tied = rows.filter((row, index) => index > 0 && row.decidingTiebreak === null);
    if (tied.length === 0) return [];

    this.logger.warn(
      `by-swiss-rank: ${tied.length} fighter(s) tied on every configured key — ` +
        `${tied.map((row) => `${row.displayName} (rank ${row.rank})`).join(', ')}. ` +
        `Seeding order between them is arbitrary.`,
    );
    return [
      {
        code: 'tied-at-cut',
        fighters: tied.map((row) => row.displayName).filter(Boolean),
        ranks: tied.map((row) => row.rank),
      },
    ];
  }

  /** The Tournament's weapon, to rate by; null with no ratings service or no weapon. */
  private async ratingWeapon(tournamentId: string): Promise<string | null> {
    if (!this.hemaRatings) return null;
    const { data: tournament, error } = await this.supabase.service
      .from('tournaments')
      .select('weapon')
      .eq('id', tournamentId)
      .maybeSingle();
    // A failed read is not "no weapon": that would seed by seed and still say "by rating".
    if (error) throw databaseFailed('the read of tournaments', error);
    return (tournament as { weapon?: string | null } | null)?.weapon ?? null;
  }

  /** The ratings of the teams seated in these Pools. A Pool of Fighters reads no roster. */
  private async poolTeamRatings(
    tournamentId: string,
    pools: Array<Record<string, unknown>>,
  ): Promise<Map<string, number>> {
    const seatsATeam = pools.some((pool) =>
      ((pool['pool_members'] ?? []) as Array<Record<string, unknown>>).some(
        (member) => member['teams'] != null,
      ),
    );
    if (!seatsATeam) return new Map<string, number>();
    return this.teamRatingsOf(tournamentId, await this.ratingWeapon(tournamentId), true);
  }

  private async weightedRatingsForTournament(
    tournamentId: string,
    display = false,
  ): Promise<Map<string, number>> {
    const weapon = await this.ratingWeapon(tournamentId);
    if (!this.hemaRatings || !weapon) return new Map<string, number>();
    const regs = await readRatedRegistrations(this.supabase.service, tournamentId);
    const hemaIds = Array.from(
      new Set(
        regs
          .map((reg) => eventHemaRatingsId(reg['persons'] as RatedPerson | null))
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (hemaIds.length === 0) return new Map<string, number>();
    // A draw reads strict (a failed read stops it); a screen that only paints ratings best-effort.
    return display
      ? this.hemaRatings.resolveWeightedRatings(hemaIds, weapon, { bestEffort: true })
      : this.hemaRatings.resolveWeightedRatings(hemaIds, weapon);
  }

  /**
   * Each rated team's rating, by team id (`teamRatings`, ruling 1109). No ratings service or no
   * weapon rates nobody, so every order falls back to seed order, as a Fighter's does. A team the
   * roster read does not return is unrated, never dropped: the draw keeps its own team read.
   */
  private async teamRatingsOf(
    tournamentId: string,
    weapon: string | null,
    display = false,
  ): Promise<Map<string, number>> {
    if (!this.hemaRatings || !weapon) return new Map<string, number>();
    const rosters = await readTournamentRosters(this.supabase.service, tournamentId);
    const holders = slotHolderHemaIds(rosters);
    // A draw reads strict; a screen that only paints each seat's rating, best-effort.
    const ratings = display
      ? await this.hemaRatings.resolveWeightedRatings(holders, weapon, { bestEffort: true })
      : await this.hemaRatings.resolveWeightedRatings(holders, weapon);
    return teamRatings(rosters, ratings);
  }

  /**
   * DELETE /api/v1/phases/:phaseId
   *
   * Delete a bracket phase end-to-end. Cascades via existing FKs:
   *   - bracket_slots.phase_id ON DELETE CASCADE (migration 0001)
   *   - matches.phase_id       ON DELETE CASCADE (migration 0057)
   *   - match_events.match_id  ON DELETE CASCADE (migration 0001)
   * referee_assignments.match_id is ON DELETE SET NULL, which would leave
   * orphan rows with scope_type='match' + match_id=NULL — clean those up
   * explicitly before deleting the phase so the assignment board stays tidy.
   *
   * Refuses pool-type phases — those go through DELETE /pools/:poolId.
   */
  async deleteBracketPhase(phaseId: string, actorUserId: string, confirmed = 0): Promise<void> {
    const phase = await this.getPhaseWithOrg(phaseId);
    const phaseType = phase['type'] as string;
    if (phaseType !== 'single_elim' && phaseType !== 'double_elim') {
      throw new BadRequestException(
        `Phase ${phaseId} is type "${phaseType}" — pool phases are deleted via DELETE /pools/:poolId`,
      );
    }

    const tournament = phase['tournaments'] as Record<string, unknown> | null;
    const event = tournament?.['events'] as Record<string, unknown> | null;
    const orgId = event?.['organization_id'];
    if (!this.orgs || typeof orgId !== 'string') {
      throw new BadRequestException('Phase organization could not be resolved');
    }
    await this.orgs.assertOrgRole(orgId, actorUserId, 'admin');
    await this.assertForceRegenerationAllowed(phaseId, orgId, actorUserId, confirmed);

    // Counted for the audit payload only. This used to hand-delete the phase's
    // referee_assignments first, on the stated grounds that the ON DELETE SET
    // NULL "would leave dangling rows" — it would not; it ABORTED the delete,
    // because referee_assignments_scope_check forbids a null match_id at
    // scope_type='match'. Migration 0179 makes those FKs CASCADE, so the DB is
    // now the one owner of this cleanup and every other delete path gets it too.
    const { data: matchRows, error: matchesErr } = await this.supabase.service
      .from('matches')
      .select('id')
      .eq('phase_id', phaseId);
    // Read before the delete, so a fault stops it: the audit trail would count no bout gone.
    if (matchesErr) throw databaseFailed('the read of matches', matchesErr);
    const matchIds = ((matchRows ?? []) as Array<{ id: string }>).map((m) => m.id);

    // Drop the phase — bracket_slots, matches, and match_events cascade.
    await this.deletePhaseAndBouts(phaseId, actorUserId);

    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: 'phase.bracket_deleted',
      entityType: 'phase',
      entityId: phaseId,
      payload: { phaseType, matchCount: matchIds.length },
    });
    await this.completeAfterDelete(phase['tournament_id'] as string);
  }

  /**
   * "Regenerate bracket": the old bracket goes, with its bouts.
   *
   * Counted before the delete, because afterwards there is nothing to count. A
   * regenerate cascades through matches to their exchanges, cards, forfeits and
   * referee assignments, and drops every lice_id + scheduled_at with them, so
   * it is written in the audit trail. The count of fought bouts is asked just
   * before (ruling 288); the race left is the one `generatePools` names.
   */
  private async replaceBracket(
    phaseId: string,
    tournamentId: string,
    by: { organizationId: string | null; actorUserId: string | undefined; confirmed: number },
  ): Promise<void> {
    const { organizationId, actorUserId, confirmed } = by;
    await this.assertForceRegenerationAllowed(phaseId, organizationId, actorUserId, confirmed);
    const { data: doomed, error: doomedErr } = await this.supabase.service
      .from('matches')
      .select('id, status')
      .eq('phase_id', phaseId);
    // Read before the delete, so a fault stops it: the audit trail would count no bout gone.
    if (doomedErr) throw databaseFailed('the read of matches', doomedErr);
    const doomedRows = (doomed ?? []) as Array<{ status: string }>;

    await this.deletePhaseAndBouts(phaseId, actorUserId);

    await insertAuditLog(this.supabase.service, {
      actorUserId: actorUserId ?? null,
      action: 'phase.bracket_regenerated',
      entityType: 'phase',
      entityId: phaseId,
      payload: {
        tournamentId,
        matchCount: doomedRows.length,
        playedMatchCount: doomedRows.filter((m) => m.status !== 'scheduled').length,
      },
    });
  }

  /** The one delete of the three doors that take a phase's bouts with it. */
  private async deletePhaseAndBouts(phaseId: string, userId: string | undefined): Promise<void> {
    const deps = { supabase: this.supabase.service, frozenResults: this.frozenResults };
    await deletePhaseWithItsRequests(deps, phaseId, userId);
  }

  async getTournamentBracket(tournamentId: string) {
    const { data: phase, error: phaseError } = await this.supabase.service
      .from('phases')
      .select('id, type, config_json, created_at')
      .eq('tournament_id', tournamentId)
      .in('type', ['single_elim', 'double_elim'])
      .maybeSingle();
    if (phaseError) throw databaseFailed('the read of phases', phaseError);
    if (!phase) return null;

    const phaseId = (phase as { id: string }).id;
    const phaseType = (phase as { type: string }).type;
    const { data: slots, error } = await this.supabase.service
      .from('bracket_slots')
      .select(
        `id, round, position, source_a_type, source_a_ref, source_b_type, source_b_ref, registration_a_id, registration_b_id, ${SLOT_TEAM_EMBEDS}`,
      )
      .eq('phase_id', phaseId)
      .order('round', { ascending: true });
    if (error) throw databaseFailed('the read of bracket_slots', error);

    // Enrich slots so the response shape matches BracketSlotData on
    // the frontend. The projection used to return raw bracket_slots
    // rows, which left `redFighterName`, scores, status etc. as
    // undefined — every MatchCard rendered the '-' placeholder,
    // including after a successful manual override. Two extra
    // fetches: the matches keyed by bracket_slot_id (status +
    // scores + matchId), and the registrations referenced by either
    // side of any slot (with persons + clubs embeds for the name +
    // club label). A team side comes with the slot (`SLOT_TEAM_EMBEDS`).
    type RawSlot = EmbeddedSlotSides & {
      id: string;
      round: number;
      position: number;
      source_a_type: string | null;
      source_a_ref: string | null;
      source_b_type: string | null;
      source_b_ref: string | null;
    };
    // A many-to-one embed is one row, not the array the untyped client infers.
    const rawSlots = (slots ?? []) as unknown as RawSlot[];
    const slotIds = rawSlots.map((s) => s.id);

    const matchBySlot = new Map<
      string,
      WinnerOfBout & {
        id: string;
        status: string;
        red_score: number | null;
        blue_score: number | null;
        lice_id: string | null;
        scheduled_at: string | null;
        board: ListBoard;
      }
    >();
    // Strict: who won each bout ranks the Tournament (`tournament-placement`), and a fault is not
    // "no bout played". In pieces: a bracket of 256 has 255 slots.
    const matchRows = await boutsOfSlots<{
      id: string;
      bracket_slot_id: string;
      status: string;
      red_score: number | null;
      blue_score: number | null;
      winner_registration_id: string | null;
      winner_team_id: string | null;
      lice_id: string | null;
      scheduled_at: string | null;
    }>(
      this.supabase.service,
      'id, bracket_slot_id, status, red_score, blue_score, winner_registration_id, winner_team_id, lice_id, scheduled_at, ' +
        // Each bout's board (slice 6, call 36): its round wins, label, copy and phase.
        `${LIST_BOARD_COLUMNS}, phases(type)`,
      slotIds,
    );
    for (const m of matchRows) {
      matchBySlot.set(m.bracket_slot_id, {
        id: m.id,
        status: m.status,
        red_score: m.red_score,
        blue_score: m.blue_score,
        winner_registration_id: m.winner_registration_id ?? null,
        winner_team_id: m.winner_team_id ?? null,
        lice_id: m.lice_id ?? null,
        scheduled_at: m.scheduled_at ?? null,
        board: listBoardOf(m),
      });
    }

    type Club = { name: string | null };
    type EmbeddedPerson = {
      given_name: string | null;
      family_name: string | null;
      clubs: Club | Club[] | null;
    };
    type RegRow = { id: string; persons: EmbeddedPerson | EmbeddedPerson[] | null };
    const regIds = Array.from(
      new Set(
        rawSlots
          .flatMap((s) => [s.registration_a_id, s.registration_b_id])
          .filter((v): v is string => Boolean(v)),
      ),
    );
    const regById = new Map<string, RegistrationEmbed<Club>>();
    if (regIds.length > 0) {
      // Strict: the final ranking skips a side with no name (`final-ranking-core.ts`), so a
      // nameless bracket ranks nobody, and a League recompute would delete its results. In
      // pieces, as the bouts above: a bracket of 256 has 256 Fighters.
      const regRows = await readEveryRowOfListOrFault<RegRow>(
        'the read of registrations',
        regIds,
        (ids) =>
          this.supabase.service
            .from('registrations')
            .select('id, persons(given_name, family_name, clubs(name))')
            .in('id', ids),
      );
      for (const r of regRows) {
        const person = Array.isArray(r.persons) ? (r.persons[0] ?? null) : r.persons;
        const clubsEmbed = person?.clubs ?? null;
        const club = Array.isArray(clubsEmbed) ? (clubsEmbed[0] ?? null) : clubsEmbed;
        regById.set(r.id, { id: r.id, persons: person && { ...person, clubs: club } });
      }
    }

    // Piste name + officiating crew per slot, so a bracket card can say WHERE a
    // bout runs and WHO calls it. Both are read from the event, which means one
    // extra hop to find it — guarded on there being slots at all, so an
    // ungenerated bracket costs exactly what it did before.
    const liceNameById = new Map<string, string>();
    let assignmentIndex: Awaited<ReturnType<typeof fetchRefereeAssignmentIndex>> = [];
    // The Tournament's kind rides on the same read, for the seeding drift: no slot, no drift.
    // Its weapon too, for each slot's bout code.
    let entrantKind: unknown;
    let weapon: string | null = null;
    if (rawSlots.length > 0) {
      const { data: tournamentRow, error: tournamentErr } = await this.supabase.service
        .from('tournaments')
        .select('event_id, entrant_kind, weapon')
        .eq('id', tournamentId)
        .maybeSingle();
      // Strict: the seeding drift judges by the kind, and a guessed one could raise a false banner.
      if (tournamentErr) throw databaseFailed('the read of tournaments', tournamentErr);
      const row = tournamentRow as {
        event_id: string | null;
        entrant_kind?: unknown;
        weapon?: string | null;
      } | null;
      entrantKind = row?.entrant_kind;
      weapon = row?.weapon ?? null;
      const eventId = row?.event_id ?? null;
      if (eventId) {
        const { data: liceRows, error: liceErr } = await this.supabase.service
          .from('lices')
          .select('id, name')
          .eq('event_id', eventId);
        // Best-effort, logged (ruling 1162): a piste name only paints a card, nothing decides
        // with it, so a fault shows the bracket without them rather than taking the page down.
        if (liceErr) {
          this.logger.warn(
            `the read of lices failed, the bracket is shown without piste names: ${databaseReason(liceErr)}`,
          );
        }
        for (const l of (liceRows ?? []) as Array<{ id: string; name: string | null }>) {
          if (l.name) liceNameById.set(l.id, l.name);
        }
        assignmentIndex = await fetchRefereeAssignmentIndex(this.supabase.service, eventId);
      }
    }

    // The bracket shape of the bout code, as the bracket screen reads it (`BracketView`): the
    // winners/losers split only for double elimination.
    const codeShape = bracketCodeConfig((phase as { config_json?: unknown }).config_json);
    const isDoubleElim = phaseType === 'double_elim';
    const enrichedSlots = rawSlots.map((s): TournamentBracketSlotWire => {
      const match = matchBySlot.get(s.id) ?? null;
      // poolId is null by construction: a bracket match sits in an elimination
      // phase, so the scope ladder here is match → lice, never match → pool.
      const referees = match
        ? resolveMatchReferees(assignmentIndex, {
            matchId: match.id,
            poolId: null,
            liceId: match.lice_id,
          })
        : [];
      return {
        id: s.id,
        round: s.round,
        position: s.position,
        // The name people see for the bout. A slot with no bout yet has one too: it has a round
        // and a position, and every bracket bout stamps its position as its number.
        roundCode: buildRoundCode({
          weapon,
          poolNumber: null,
          bracketRound: s.round,
          bracketSize: codeShape.bracketSize,
          matchNumberLabel: String(s.position),
          roundNumber: null,
          wbRounds: isDoubleElim ? codeShape.wbRounds : null,
          lbRounds: isDoubleElim ? codeShape.lbRounds : null,
        }),
        // Names, clubs, side keys and the typed sides (call 6 of 1c-1).
        ...bracketSlotSides(s, match, regById, (club) => club?.name ?? null),
        redScore: match?.red_score ?? null,
        blueScore: match?.blue_score ?? null,
        ...(match?.board ?? NO_BOUT_BOARD),
        // Recorded winner — forfeits can award the lower-scored fighter, so
        // ranking consumers must not re-derive the winner from the score.
        winnerRegistrationId: match?.winner_registration_id ?? null,
        status: match?.status ?? 'scheduled',
        matchId: match?.id ?? null,
        // The planned start, threaded through the slot map so the printed
        // piste sheet can put a clock against a bracket bout the way it can
        // against a pool one. Null for a slot with no match yet.
        scheduledAt: match?.scheduled_at ?? null,
        liceId: match?.lice_id ?? null,
        liceName: match?.lice_id ? (liceNameById.get(match.lice_id) ?? null) : null,
        // BracketReferee shape (packages/ui) — the card renders the name, the
        // role chip and a status dot, so all three travel together.
        referees: referees.map((r) => ({
          role: r.role,
          roleLabel: r.roleLabel,
          displayName: r.name,
          status: r.status,
          skillColor: r.roleColor,
        })),
        // CamelCase aliases for the BracketSlotData shape on the FE
        // (the inline forfeit modal needs both regIds without an
        // extra fetch). Snake-case copies stay for backwards
        // compatibility with consumers that already key on them.
        redRegistrationId: s.registration_a_id,
        blueRegistrationId: s.registration_b_id,
        source_a_type: s.source_a_type,
        source_a_ref: s.source_a_ref,
        source_b_type: s.source_b_type,
        source_b_ref: s.source_b_ref,
        registration_a_id: s.registration_a_id,
        registration_b_id: s.registration_b_id,
      };
    });

    const config = ((phase as { config_json?: Record<string, unknown> }).config_json ?? {}) as {
      bracketSize?: number;
      mainBracketSize?: number;
      fighterCount?: number;
      byeCount?: number;
      byeSeedCount?: number;
      playInMatchCount?: number;
      hasPlayInRound?: boolean;
      rounds?: number;
      wbRounds?: number;
      lbRounds?: number;
      autoAdvance?: boolean;
      grandFinalReset?: boolean;
      secondChanceTarget?: 'gold' | 'bronze';
      bronzeMatch?: boolean;
      repechageEntrySize?: number | null;
      repechageEntryRound?: number;
      seedingStrategy?: string;
      bronzeSlotId?: string;
      // Stamped by populateBracket so the auto-hook can reapply the operator's
      // last choice — and so the drift diff can replay the same draw exactly.
      populateSeedingMode?: unknown;
      seedingRandomSeed?: number;
    };
    // Surface the same "pools done" gate the populateBracket
    // endpoint uses ([phases.service.ts:populateBracket]), so the FE
    // can warn the operator before the click instead of catching a
    // 409 after. Straight-to-bracket tournaments (no pool phase) and
    // setups without the standings service wired report `true` —
    // populate falls through to the registration-seed fallback in
    // those cases.
    const poolGate = await this.computePoolGate(tournamentId);
    const { hasPoolPhase, poolsCompleted } = poolGate;
    // A banner must never take the bracket page down with it. Everything the
    // diff touches is a read, so failing closed to `not-applicable` loses only
    // the warning — the same tolerance `computePoolGate` already applies.
    const seedingDrift = await this.computeSeedingDrift(tournamentId, {
      entrantKind,
      phaseType,
      madeAt: (phase as { created_at: string }).created_at,
      strategy: (config.seedingStrategy as SeedingStrategy | undefined) ?? 'snake',
      seedingMode: knownSeedingMode(config.populateSeedingMode) ?? 'overall',
      randomSeed: config.seedingRandomSeed,
      rawSlots,
      matchBySlot,
      lastRound: poolGate.lastRound,
    }).catch((error: unknown) => {
      this.logger.warn(
        `Seeding-drift check failed for tournament ${tournamentId}: ${logReason(error)}`,
      );
      return {
        state: 'not-applicable',
        source: null,
        changedSlotIds: [],
        blockingMatchIds: [],
      } satisfies SeedingDrift;
    });

    return {
      phaseId,
      phaseType,
      bracketSize: config.bracketSize ?? 0,
      mainBracketSize: config.mainBracketSize ?? config.bracketSize ?? 0,
      fighterCount: config.fighterCount ?? 0,
      byeCount: config.byeCount ?? 0,
      byeSeedCount: config.byeSeedCount ?? 0,
      playInMatchCount: config.playInMatchCount ?? 0,
      hasPlayInRound: config.hasPlayInRound ?? false,
      rounds: config.rounds ?? 0,
      wbRounds: config.wbRounds ?? null,
      lbRounds: config.lbRounds ?? null,
      autoAdvance: config.autoAdvance ?? true,
      grandFinalReset: config.grandFinalReset ?? false,
      // Phases generated before the podium options shipped carry none of these;
      // the defaults reproduce the classical bracket they were built as.
      secondChanceTarget: config.secondChanceTarget ?? 'gold',
      bronzeMatch: config.bronzeMatch ?? false,
      repechageEntrySize: config.repechageEntrySize ?? null,
      repechageEntryRound: config.repechageEntryRound ?? 1,
      seedingStrategy: config.seedingStrategy ?? 'snake',
      // The last fill's choice: the page's fill form starts from it (null: never filled).
      populateSeedingMode: knownSeedingMode(config.populateSeedingMode) ?? null,
      // The first-round places that hold nobody, once a fill has run (Call 12; no notice, 1395).
      emptySeats:
        knownSeedingMode(config.populateSeedingMode) !== undefined
          ? emptySeatCountOf(seedSidesOf(rawSlots))
          : 0,
      // Who holds a place in the bracket: the Standings tab's "In the bracket" (rulings 1390, 1400).
      seatedEntrantIds: bracketEntrantIdsOf(rawSlots),
      bronzeSlotId: config.bronzeSlotId ?? null,
      totalSlots: enrichedSlots.length,
      slots: enrichedSlots,
      hasPoolPhase,
      poolsCompleted,
      seedingDrift,
    };
  }

  /**
   * Does this bracket still hold the fighters the current standings would put
   * in it?
   *
   * Diff-on-read, no endpoint and no migration: `getTournamentBracket` already
   * has the slots and the matches, and `computePoolGate` already has the
   * standings. Most of the time the app heals itself — replay a reopened pool
   * bout and the auto-hook re-seeds — so the only case worth a banner is the
   * one where re-seeding is REFUSED because an R1 bout has already started, and
   * today nobody is told.
   */
  private async computeSeedingDrift(
    tournamentId: string,
    input: {
      /** The Tournament's `entrant_kind`, as the bracket read read it (`storedKind` judges it). */
      entrantKind: unknown;
      /** The bracket's type (ruling 1354: a double-elimination bracket moves nobody). */
      phaseType: string;
      /** The bracket phase's `created_at` (ruling 1365). */
      madeAt: string;
      strategy: SeedingStrategy;
      seedingMode: 'overall' | 'by-pool-place';
      randomSeed?: number;
      rawSlots: Array<
        EmbeddedSlotSides & {
          id: string;
          round: number;
          position: number;
          source_a_ref: string | null;
          source_b_ref: string | null;
        }
      >;
      matchBySlot: Map<string, { id: string; status: string }>;
      /** Already fetched by `computePoolGate` — never re-read here. */
      lastRound: RankingAfter | null;
    },
  ): Promise<SeedingDrift> {
    const notApplicable: SeedingDrift = {
      state: 'not-applicable',
      source: null,
      changedSlotIds: [],
      blockingMatchIds: [],
    };

    // Rounds 0 and 1, the same set populateBracket seeds — a play-in round's
    // slots carry "seed N" refs too.
    const roundsOneAndZero = input.rawSlots.filter((slot) => slot.round === 0 || slot.round === 1);
    const seedSlots = seedSidesOf(roundsOneAndZero);
    // Nothing seeded means nothing to diff — an ungenerated bracket, or one
    // whose first round is entirely fed by advancement.
    if (!seedSlots.some((slot) => slot.seedA != null || slot.seedB != null)) return notApplicable;

    const kind = seedingSourceKind(input.strategy, input.lastRound !== null);
    if (kind === 'static') return notApplicable;
    const source = kind === 'swiss' ? 'swiss-standings' : 'pool-standings';

    const blockingMatchIds = seedSlots
      .map((slot) => input.matchBySlot.get(slot.id))
      .filter((match): match is { id: string; status: string } => Boolean(match))
      .filter((match) => match.status !== 'scheduled' && match.status !== 'voided')
      .map((match) => match.id);
    const pending: SeedingDrift = {
      state: 'pending',
      source,
      changedSlotIds: [],
      blockingMatchIds,
    };

    // Swiss finality is asked HERE rather than let `rankFromSwiss` refuse it: a
    // read has no business turning a mid-event snapshot into a 400, and "the
    // source is not final yet" is a state the organiser needs to see.
    if (kind === 'swiss' && !(await this.swissPhaseFinished(tournamentId))) return pending;

    const resolved = await this.resolveSeedingRankings(tournamentId, {
      strategy: input.strategy,
      seedingMode: input.seedingMode,
      // The fill's layout, from the same slots: the drift reproduces its placement (Call 11).
      layout: seedLayoutOfRows(roundsOneAndZero),
      randomSeed: input.randomSeed,
      lastRound: input.lastRound,
      kind: storedKind(input.entrantKind),
      phaseType: input.phaseType,
      seatCount: seatCountOf(seedSlots),
      // An out entrant still seated is ranked as in: no bracket is stale because someone went
      // out after the fill (ruling 1349).
      seated: seatedSidesOf(seedSlots),
      madeAt: input.madeAt,
    });
    // The pool gates come back here, not as a throw — a bout back in play, or
    // no pools at all. Both mean "the source is not final", never a drift
    // claim. This is the state an organiser sees the instant they reopen a
    // pool bout, and it must not read as an error: the bracket is about to
    // heal itself when the bout is replayed.
    if (!resolved.ok) return pending;

    const changedSlotIds = diffR1SeedingPlan(
      buildR1SeedingPlan(resolved.rankings, seedSlots),
      seedSlots,
    );
    return {
      state: changedSlotIds.length === 0 ? 'fresh' : 'stale',
      source,
      changedSlotIds,
      blockingMatchIds,
    };
  }

  /**
   * Is the Swiss phase this bracket seeds from over?
   *
   * The same predicate `rankFromSwiss` refuses on, asked ahead of it so an
   * unfinished phase reports `pending` instead of raising the 400 that path
   * throws — a read has no business turning a mid-event snapshot into an error.
   */
  private async swissPhaseFinished(tournamentId: string): Promise<boolean> {
    if (!this.swissStandings) return false;
    try {
      const standings = await this.swissStandings.getSwissStandings(tournamentId);
      if (!standings.phaseId || standings.rows.length === 0) return false;
      return swissIsOver(standings);
    } catch {
      return false;
    }
  }

  /**
   * Two orthogonal signals the bracket-summary read returns so the FE
   * can choose between (a) gating the auto-populate button and (b)
   * surfacing a confirm dialog before falling back to registration
   * seeds:
   *
   * - `hasPoolPhase` — does a pool phase row exist for this tournament?
   *   When false, populateBracket will go down the registration-seed
   *   branch; the FE shows a confirm modal first so the operator
   *   doesn't accidentally seed from the registration list when they
   *   thought pools would drive the bracket.
   * - `poolsCompleted` — when a pool phase exists, are ALL pools in
   *   `status === 'completed'`? Mirrors the gate populateBracket
   *   enforces server-side; the FE disables the button when this is
   *   false. No Pool reads as not-completed (no pools = nothing
   *   to be completed). When no pool phase exists at all, returns
   *   `true` (no gate to enforce).
   *
   * Defensive: when `poolRounds` is not wired, return
   * `{ hasPoolPhase, poolsCompleted: true }` — the populate endpoint
   * re-checks the gate, so the FE just doesn't block the click.
   */
  private async computePoolGate(tournamentId: string): Promise<{
    hasPoolPhase: boolean;
    /** Null when the standings could not be read: not known, never "finished". */
    poolsCompleted: boolean | null;
    /** Handed to the drift diff so it never recomputes standings. */
    lastRound: RankingAfter | null;
  }> {
    try {
      const { hasPoolPhase, lastRound } = await this.loadPoolSeedingContext(tournamentId);
      if (!hasPoolPhase) return { hasPoolPhase: false, poolsCompleted: true, lastRound: null };
      if (!lastRound) return { hasPoolPhase: true, poolsCompleted: true, lastRound: null };
      // The format's last round: missing, not drawn or not over is "not completed".
      return {
        hasPoolPhase: true,
        poolsCompleted: lastRoundGate(lastRound) === 'ready',
        lastRound,
      };
    } catch (error) {
      this.logger.warn(`The Pools gate of tournament ${tournamentId}: ${logReason(error)}`);
      return { hasPoolPhase: true, poolsCompleted: null, lastRound: null };
    }
  }

  private async getPhaseWithOrg(phaseId: string): Promise<Record<string, unknown>> {
    const { data, error } = await this.supabase.service
      .from('phases')
      .select(
        'id, tournament_id, type, created_at, tournaments(event_id, entrant_kind, events(organization_id))',
      )
      .eq('id', phaseId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of phases', error);
    if (!data) throw new NotFoundException(`Phase ${phaseId} not found`);
    return data as Record<string, unknown>;
  }

  // ── Pool edit endpoints ──────────────────────────────────────────────────

  private async getPoolContext(poolId: string) {
    const { data, error } = await this.supabase.service
      .from('pools')
      .select(
        'id, name, phase_id, sort_order, phases!inner(id, tournament_id, round, drawn_at, tournaments!inner(event_id, weapon, entrant_kind, events!inner(organization_id)))',
      )
      .eq('id', poolId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of pools', error);
    if (!data) throw new NotFoundException(`Pool ${poolId} not found`);
    const row = data as Record<string, unknown>;
    const phase = row['phases'] as Record<string, unknown>;
    const tournament = phase['tournaments'] as Record<string, unknown>;
    const event = tournament['events'] as Record<string, unknown>;
    return {
      poolId: row['id'] as string,
      poolName: row['name'] as string,
      /** Its number in every bout code: its place among the Tournament's Pools, from 1. */
      poolNumber: ((row['sort_order'] as number | null) ?? 0) + 1,
      phaseId: phase['id'] as string,
      tournamentId: (tournament['tournament_id'] as string) ?? (phase['tournament_id'] as string),
      eventId: tournament['event_id'] as string,
      weapon: (tournament['weapon'] as string | null) ?? null,
      organizationId: event['organization_id'] as string,
      /** Its seats hold teams or Registrations (0282). */
      entrantKind: storedKind(tournament['entrant_kind']),
      /** A pool round prepared and not drawn takes no seat by hand (0313: round 1 is drawn). */
      roundDrawn: ((phase['round'] as number | null) ?? 1) === 1 || phase['drawn_at'] != null,
    };
  }

  /**
   * Matches in this scope that scoring has touched. Empty means the layout can
   * still be restructured.
   *
   * One owner for the predicate, two scopes: a single pool for the per-pool
   * edits, and the whole phase for `deleteAllPools`, which removes every match
   * at once and so cannot ask the per-pool question.
   *
   * THE SAME THREE STATUSES as `hasBeenFought` (matches/fought-match.ts) — it
   * reads the same `FOUGHT_STATUSES` — asked for a different reason. That one
   * adds a `started_at` disjunct which cannot
   * currently fire — the two columns are only ever written together — so today
   * the two predicates agree on every row that exists. They are still separate,
   * because the questions and the costs are not the same:
   *
   *   hasBeenFought      has this bout EVER been fought? Guards bracket
   *                      advancement and un-completion, where the cost of a
   *                      wrong "no" is a played result silently discarded.
   *   scoredMatchesIn    is scoring under way RIGHT NOW? Guards pool layout and
   *                      schedule edits (a wrong "yes" blocks an organiser) and
   *                      the three delete doors (a wrong "no" loses results).
   *
   * Agreeing today is not a reason to merge them. Widening this one to match
   * `hasBeenFought` if that disjunct ever starts firing is a behaviour change
   * affecting ten call sites, most of them pure scheduling — setPoolLice,
   * reschedulePool, the pool-member edits — and needs to be
   * taken as a decision, not slipped in as a tidy-up.
   */
  private async scoredMatchesIn(column: 'pool_id' | 'phase_id', id: string): Promise<string[]> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('id, status')
      .eq(column, id)
      .in('status', [...FOUGHT_STATUSES]);
    if (error) throw databaseFailed('the read of matches', error);
    return (data ?? []).map((row) => (row as { id: string }).id);
  }

  private async assertPoolEditable(poolId: string) {
    const started = await this.scoredMatchesIn('pool_id', poolId);
    if (started.length > 0) {
      throw new ConflictException({
        message: 'Pool is locked because scoring has started in at least one match.',
        poolId,
        startedMatches: started.length,
      });
    }
  }

  /**
   * The phase-wide twin, for the one caller that deletes every pool at once.
   *
   * `deletePool` and `regeneratePoolMatches` both refuse once a bout in the pool
   * has been scored; `deleteAllPools` did the strictly more destructive thing —
   * `DELETE FROM matches WHERE phase_id = ...` across every pool — behind an
   * org-role check alone. A played round of pools could be erased outright, and
   * the deletion takes each match's exchanges, penalties, events and forfeit
   * records with it through ON DELETE CASCADE, so there is nothing left to
   * recover the result from.
   */
  private async assertPoolPhaseEditable(phaseId: string) {
    const started = await this.scoredMatchesIn('phase_id', phaseId);
    if (started.length > 0) {
      throw new ConflictException({
        message: 'Pools are locked because scoring has started in at least one match.',
        phaseId,
        startedMatches: started.length,
      });
    }
  }

  /**
   * `generatePools(force=true)`'s twin of {@link assertPoolPhaseEditable}, with
   * a way through. "Regenerate bracket" and "Delete bracket" ask it too: a
   * bracket with a fought bout is its owner's to redraw or delete (ruling 279),
   * on the count THIS read finds, not the one a page made (ruling 285).
   * `confirmed` is how many fought bouts the caller's confirm named: another
   * number than this read finds, and the refusal comes back with the count
   * (ruling 288). Exact, so no large number is a yes to everything.
   *
   * The force path raw-DELETEs the phase row, and the CASCADE takes pools,
   * pool_members, bracket_slots, swiss_rounds and matches — and from matches,
   * exchanges, match_events, match_penalties, match_forfeits and
   * referee_assignments. It checked only that the phase existed. An admin could
   * destroy a played round through it, and as assertPoolPhaseEditable's docblock
   * puts it, "there is nothing left to recover the result from".
   *
   * Unlike the referee board, this surface has no UI affordance that would tell
   * an operator what to unlock — so refusing outright would leave them stuck.
   * Hence three states rather than two: clean regenerations pass, a scored phase
   * stops with a message naming what dies, and an org OWNER can say so
   * explicitly. Owner rather than the admin the sibling pool paths require:
   * discarding fought results should cost more than editing a pool.
   *
   * The message is the only thing between the operator and irreversible loss, so
   * it names the count, the cascade and the way through. API exception messages
   * are English and not i18n'd.
   */
  private async assertForceRegenerationAllowed(
    phaseId: string,
    organizationId: string | null,
    userId: string | undefined,
    confirmed: number,
  ) {
    const scored = await this.scoredMatchesIn('phase_id', phaseId);
    if (scored.length === 0) return;

    if (confirmed !== scored.length) {
      throw new ConflictException({
        message:
          `${scored.length} ${scored.length === 1 ? 'bout' : 'bouts'} in this phase ` +
          'have been scored. This deletes them permanently, together with their ' +
          'exchanges, penalties, match events, forfeits and referee assignments — there is ' +
          `no undo. Re-send with discardScoredResults: ${scored.length} to proceed.`,
        // A page tells this 409 from "it already exists" by its code, and shows
        // the count in a confirm (rulings 280, 285).
        code: SCORED_BOUTS_WOULD_BE_DISCARDED,
        phaseId,
        scoredMatches: scored.length,
      });
    }

    await assertOwnerDiscards(this.orgs, organizationId, userId);
  }

  private async assertPoolEditAuth(poolId: string, userId: string) {
    const ctx = await this.getPoolContext(poolId);
    if (!this.orgs) {
      throw new BadRequestException('Organizations service not wired');
    }
    await this.orgs.assertOrgRole(ctx.organizationId, userId, 'admin');
    return ctx;
  }

  /**
   * Set (or clear) the lice for every match in a pool.
   *
   * Mirrors the per-match `liceId` field on PATCH /matches/:id but applied
   * to every match in the pool in one UPDATE — the matches-tab pool-header
   * lets the operator pick once instead of N times.
   *
   * Deliberately NOT guarded against piste collisions, unlike every door that
   * picks a (piste, time) pair — those go through `MatchPlacementService`. This
   * one changes the piste and leaves every clock alone, and "assign pistes for
   * referee staffing, fix the times after" is a real two-step workflow
   * (`07-populate-event` does exactly it), so any overlap it creates is a step
   * in that order of work rather than a bad choice.
   */
  async setPoolLice(
    poolId: string,
    liceId: string | null,
    userId: string,
  ): Promise<{ poolId: string; liceId: string | null }> {
    const ctx = await this.assertPoolEditAuth(poolId, userId);
    await this.assertPoolEditable(poolId);
    await assertLicesBelongToEvent(this.supabase.service, ctx.eventId, [liceId]);

    const { data, error } = await this.supabase.service
      .from('matches')
      .update({ lice_id: liceId })
      // The ids come back from the write itself. The filter is the pool, so a
      // read afterwards would work too — but reading the rows the statement
      // just changed is one round trip instead of two, and cannot drift.
      .eq('pool_id', poolId)
      .select('id');
    if (error) throw databaseFailed('the write of matches', error);

    // The time did not move, only the piste, and a queued alert names the piste
    // as well as the time. Frozen at enqueue, it would go on naming the piste
    // this pool has just left.
    await this.matchAlerts?.refresh(((data ?? []) as Array<{ id: string }>).map((row) => row.id));

    return { poolId, liceId };
  }

  /**
   * Move a whole pool to (liceId, startAtIso): set every match's lice to
   * `liceId` and shift the timed matches so the pool starts at
   * `startAtIso`, preserving their internal spacing. Backs the referee
   * board's drag-drop (drop a pool card on a lice/timeslot cell). It keeps
   * the existing layout instead of re-fanning.
   */
  async reschedulePool(
    poolId: string,
    dto: { liceId: string | null; startAtIso: string },
    userId: string,
  ): Promise<{
    poolId: string;
    updated: Array<{ matchId: string; liceId: string | null; scheduledAt: string | null }>;
  }> {
    const ctx = await this.assertPoolEditAuth(poolId, userId);
    await this.assertPoolEditable(poolId);

    const { data: matchesData, error: matchesErr } = await this.supabase.service
      .from('matches')
      .select('id, scheduled_at')
      .eq('pool_id', poolId)
      .order('match_number_label', { ascending: true });
    if (matchesErr) throw databaseFailed('the read of matches', matchesErr);
    const matches = ((matchesData ?? []) as Array<{ id: string; scheduled_at: string | null }>).map(
      (m) => ({ id: m.id, scheduledAt: m.scheduled_at }),
    );
    if (matches.length === 0) return { poolId, updated: [] };

    const updates = computePoolReschedule(matches, dto.liceId ?? null, dto.startAtIso);

    // One batch: `MatchPlacementService` checks the WHOLE proposed set — its own
    // rows against each other as well as against the strip's occupants — before
    // the first write, so a refusal cannot leave half a Pool moved. It owns the
    // Lice check, the writes and the alert refresh too.
    await this.placement.placeMatches(
      ctx.eventId,
      updates.map((u) => ({
        matchId: u.matchId,
        liceId: u.liceId,
        scheduledAt: u.scheduledAt,
      })),
    );

    return { poolId, updated: updates };
  }

  /**
   * Set (or clear) the referee for one role on every bout of a pool.
   *
   * Mirrors `MatchesService.setRefereeRoleAssignment` over the pool's bouts: 409 while
   * the referee board is locked, then the one referee checker (ADR-016) through the
   * board's `judgeWrite`. The bouts the person fights are LEFT OUT (`skippedMatchIds`):
   * judged, each would be own_match and the own-Pool confirm could never be reached; left
   * out, they keep whoever holds the role on them. The replace is one database call
   * (`replace_match_referee_role`, 0207) carrying the reasons confirmed over, so a failed
   * insert keeps the pool's referees. A null `refereeId` clears the role on every bout.
   */
  async setPoolRefereeRoleAssignment(
    poolId: string,
    role: string,
    refereeId: string | null,
    userId: string,
    confirm = false,
  ): Promise<{
    poolId: string;
    role: string;
    refereeId: string | null;
    skippedMatchIds: string[];
  }> {
    const ctx = await this.assertPoolEditAuth(poolId, userId);
    await this.assertPoolEditable(poolId);
    await assertRefereeBoardUnlocked(this.supabase.service, ctx.eventId);

    const { data: matches, error: matchesErr } = await this.supabase.service
      .from('matches')
      .select('id')
      .eq('pool_id', poolId);
    if (matchesErr) throw databaseFailed('the read of matches', matchesErr);
    const matchIds = ((matches ?? []) as Array<{ id: string }>).map((m) => m.id);

    let judged: JudgedWrite = { stored: [], matchIds, skippedMatchIds: [] };
    if (refereeId !== null && matchIds.length > 0) {
      if (!this.refereeBoard) throw new Error('PhasesService has no referee checker wired in');
      judged = await this.refereeBoard.judgeWrite(ctx.eventId, {
        matchIds,
        role,
        personId: refereeId,
        confirm,
        skipOwnBouts: true,
      });
    }

    if (judged.matchIds.length > 0) {
      const { error } = await this.supabase.service.rpc('replace_match_referee_role', {
        p_event_id: ctx.eventId,
        p_role: role,
        p_person_id: refereeId,
        p_match_ids: judged.matchIds,
        p_conflicts: judged.stored,
      });
      if (error) throw databaseFailed('the call of replace_match_referee_role', error);
    }

    return { poolId, role, refereeId, skippedMatchIds: judged.skippedMatchIds };
  }

  async renamePool(poolId: string, name: string, userId: string) {
    const trimmed = name?.trim();
    if (!trimmed) throw new BadRequestException('Pool name is required');
    await this.assertPoolEditAuth(poolId, userId);
    await this.assertPoolEditable(poolId);

    const { data, error } = await this.supabase.service
      .from('pools')
      .update({ name: trimmed })
      .eq('id', poolId)
      .select('id, name')
      .single();
    if (error) throw databaseFailed('the write of pools', error);
    return data;
  }

  async addPoolMember(poolId: string, registrationId: string, userId: string) {
    const dst = await this.assertPoolEditAuth(poolId, userId);
    assertSeatFitsKind(dst.entrantKind, 'individual');
    await this.assertPoolEditable(poolId);

    // Defence in depth: only ACTIVE registrations can be pooled. The
    // unassigned panel filters these out too, but a stale FE list (or any
    // other caller) must not be able to pool a waitlisted/withdrawn fighter.
    // The Registration must be of the Pool's own Tournament: an editor of one club's Event must
    // not pool a Registration of another's. The refusal is the one of a missing id, so an
    // outsider learns nothing about an id that exists elsewhere.
    const { data: registration, error } = await this.supabase.service
      .from('registrations')
      .select('id, status')
      .eq('id', registrationId)
      .eq('tournament_id', dst.tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of registrations', error);
    if (!registration) {
      throw new BadRequestException(`Registration ${registrationId} not found`);
    }
    const regStatus = (registration as { status: string }).status;
    if (regStatus !== 'registered' && regStatus !== 'checked_in') {
      throw new BadRequestException(
        `Cannot add a '${regStatus}' registration to a pool — only active (registered / checked-in) fighters can be pooled`,
      );
    }

    const moved = await this.seatEntrant(dst, poolId, 'registration_id', registrationId);
    return { poolId, registrationId, moved };
  }

  /** A team into a team Tournament's Pool, or moved there from another of its Pools. */
  async addPoolTeam(poolId: string, teamId: string, userId: string) {
    const dst = await this.assertPoolEditAuth(poolId, userId);
    assertSeatFitsKind(dst.entrantKind, 'team');
    await this.assertPoolEditable(poolId);

    // The team must be of the Pool's own Tournament; another's is refused as a missing id.
    const { data: team, error } = await this.supabase.service
      .from('teams')
      .select('id, out_status')
      .eq('id', teamId)
      .eq('tournament_id', dst.tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of teams', error);
    if (!team) throw new BadRequestException(`Team ${teamId} not found`);
    // An out team takes no Pool seat, as an out Fighter (ruling 1338). The race (Race 6): a
    // take-out that lands between this read and the seat write seats a team that is out, and its
    // new bouts miss the take-out's forfeits. It is closed by the follow after the write
    // (`BoutWritesService`, ruling 1375), which forfeits them. `addPoolMember` has the same window
    // for a Fighter, closed the same way.
    if (teamOutStatusOf((team as { out_status: unknown }).out_status) !== null) {
      throw new BadRequestException({
        code: 'team_is_out',
        message: 'This team is out of the Tournament: bring it back first.',
      });
    }

    const moved = await this.seatEntrant(dst, poolId, 'team_id', teamId);
    return { poolId, teamId, moved };
  }

  /**
   * Seats one entrant in `poolId`, out of any other Pool of its Tournament, and makes the bouts
   * of every Pool it touched again. False when it already sits there and the bouts say so.
   *
   * There is no transaction. What the move is decided from is read before the first write, so a
   * failed read there changes nothing; each Pool's bouts are made after the seats, and a fault there
   * leaves a half move that a second call finishes: the Pools are found by the bouts that name the
   * entrant too, and a Pool keeps its old bouts until the new ones are in. Anna, moved out of Pool 1,
   * whose bouts still name her; Anna, seated in Pool 2, which has no bout of hers, or still has the
   * bouts of before her: a second call makes both Pools again.
   */
  private async seatEntrant(
    dst: { tournamentId: string; phaseId: string; roundDrawn: boolean },
    poolId: string,
    column: 'registration_id' | 'team_id',
    entrantId: string,
  ): Promise<boolean> {
    refuseUndrawnRound(dst.roundDrawn);
    // Her other seats of the same pool round: a seat in round 2 never takes her out of round 1.
    const { data: existing, error: existingErr } = await this.supabase.service
      .from('pool_members')
      .select('id, pool_id, pools!inner(phase_id, phases!inner(tournament_id))')
      .eq(column, entrantId);
    // A fault is not "seated nowhere": the entrant would sit in two Pools.
    if (existingErr) throw databaseFailed('the read of pool_members', existingErr);
    const stale = ((existing ?? []) as Array<Record<string, unknown>>).filter((row) => {
      const pool = row['pools'] as Record<string, unknown>;
      return (pool['phase_id'] as string) === dst.phaseId;
    });

    const { data: dstMembers, error: dstErr } = await this.supabase.service
      .from('pool_members')
      .select('seed')
      .eq('pool_id', poolId);
    if (dstErr) throw databaseFailed('the read of pool_members', dstErr);
    const seeds = ((dstMembers ?? []) as Array<{ seed: number }>).map((m) => m.seed ?? 0);

    const boutPoolIds = await this.poolsWithBoutsOf(dst.phaseId, column, entrantId);
    const seatPoolIds = stale.map((row) => row['pool_id'] as string);
    const seatedHere = seatPoolIds.includes(poolId);
    const sourcePoolIds = new Set(
      [...seatPoolIds, ...boutPoolIds].filter((fromPoolId) => fromPoolId !== poolId),
    );
    const boutsHere = boutPoolIds.has(poolId) || seeds.length < 2;
    if (seatedHere && boutsHere && sourcePoolIds.size === 0) {
      if (await this.hasOneRoundRobin(poolId, seeds.length)) return false;
    }
    for (const fromPoolId of sourcePoolIds) await this.assertPoolEditable(fromPoolId);

    const rulesetStamp = await this.poolRulesetStamp(dst.phaseId);

    // Remove any stale membership rows for this entrant
    const left = seatPoolIds.filter((fromPoolId) => fromPoolId !== poolId);
    if (left.length > 0) {
      const { error: delErr } = await this.supabase.service
        .from('pool_members')
        .delete()
        .eq(column, entrantId)
        .in('pool_id', left);
      if (delErr) throw databaseFailed('the write of pool_members', delErr);
    }

    // Append at the end (next seed in destination)
    if (!seatedHere) {
      const { error: insErr } = await this.supabase.service.from('pool_members').insert({
        pool_id: poolId,
        [column]: entrantId,
        seed: Math.max(0, ...seeds) + 1,
      });
      if (insErr) throw databaseFailed('the write of pool_members', insErr);
    }

    await this.regeneratePoolMatches(poolId, rulesetStamp);
    for (const sourcePoolId of sourcePoolIds) {
      await this.regeneratePoolMatches(sourcePoolId, rulesetStamp);
    }
    await restampAfterInsert(
      this.supabase.service,
      { tournamentId: dst.tournamentId },
      this.logger,
    );
    return true;
  }

  /** The Pools of a phase whose bouts name this entrant. */
  private async poolsWithBoutsOf(
    phaseId: string,
    column: 'registration_id' | 'team_id',
    entrantId: string,
  ): Promise<Set<string>> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('pool_id')
      .eq('phase_id', phaseId)
      .not('pool_id', 'is', null)
      .or(`red_${column}.eq.${entrantId},blue_${column}.eq.${entrantId}`);
    if (error) throw databaseFailed('the read of matches', error);
    return new Set(((data ?? []) as Array<{ pool_id: string }>).map((bout) => bout.pool_id));
  }

  /** Not two sets of bouts: the old ones stay when the new ones are in and their delete failed. */
  private async hasOneRoundRobin(poolId: string, seats: number): Promise<boolean> {
    const { count, error } = await this.supabase.service
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('pool_id', poolId);
    if (error) throw databaseFailed('the read of matches', error);
    return count === (seats * (seats - 1)) / 2;
  }

  /**
   * `entrantId` is the seat's side key: a team id in a team Tournament, else a Registration id.
   *
   * The bouts without her come first, then her seat. There is no transaction: she stays on the
   * screen until her seat goes, so a second call repairs a Remove that stopped half-way. A move that
   * stopped half-way may have left her bouts in a Pool she sits in no more: that Pool is made again
   * too, unless it has started (`unstartedPools`).
   *
   * THE RACES. A set of bouts made from seats read before her seat goes has her in it. Another
   * organiser seats somebody in this Pool, or takes a second Fighter out of it, in that moment. She
   * is then on no seat with bouts in the Pool; the next seat edit of this Pool, or of hers, makes
   * them again. One organiser's page sends one seat edit at a time, but a first Remove whose answer
   * was lost may still run behind the second one: it takes a seat given back in that moment.
   */
  async removePoolMember(poolId: string, entrantId: string, userId: string) {
    const pool = await this.assertPoolEditAuth(poolId, userId);
    refuseUndrawnRound(pool.roundDrawn);
    await this.assertPoolEditable(poolId);
    const { member } = poolEntrantColumns(pool.entrantKind);
    const leftPoolIds = await this.unstartedPools(
      await this.poolsLeftWithBoutsOf(poolId, pool.phaseId, member, entrantId),
      entrantId,
    );
    const rulesetStamp = await this.poolRulesetStamp(pool.phaseId);

    await this.regeneratePoolMatches(poolId, rulesetStamp, entrantId);
    // No seat of hers to leave out there: one given to her since the read above is hers.
    for (const leftPoolId of leftPoolIds) {
      await this.regeneratePoolMatches(leftPoolId, rulesetStamp);
    }
    await restampAfterInsert(this.supabase.service, { phaseId: pool.phaseId }, this.logger);

    const { error } = await this.supabase.service
      .from('pool_members')
      .delete()
      .eq('pool_id', poolId)
      .eq(member, entrantId);
    if (error) throw databaseFailed('the write of pool_members', error);
    return { poolId, entrantId };
  }

  /**
   * The Pools, `poolId` aside, whose bouts name an entrant who sits in none of them. A Pool she sits
   * in is hers: a Remove of a seat she has left already must not make its placed bouts again.
   */
  private async poolsLeftWithBoutsOf(
    poolId: string,
    phaseId: string,
    column: 'registration_id' | 'team_id',
    entrantId: string,
  ): Promise<string[]> {
    const left = await this.poolsWithBoutsOf(phaseId, column, entrantId);
    left.delete(poolId);
    if (left.size === 0) return [];
    const { data, error } = await this.supabase.service
      .from('pool_members')
      .select('pool_id')
      .eq(column, entrantId);
    if (error) throw databaseFailed('the read of pool_members', error);
    for (const seat of (data ?? []) as Array<{ pool_id: string }>) left.delete(seat.pool_id);
    return [...left];
  }

  /**
   * Those of the Pools she left that have not started. A started one keeps its bouts, hers too: a
   * refusal would keep her in the Pool she sits in, which has not started.
   */
  private async unstartedPools(poolIds: string[], entrantId: string): Promise<string[]> {
    const unstarted: string[] = [];
    for (const poolId of poolIds) {
      const started = await this.scoredMatchesIn('pool_id', poolId);
      if (started.length === 0) unstarted.push(poolId);
      else {
        this.logger.warn(
          `Pool ${poolId} has started: its bouts of ${entrantId}, who sits there no more, stay`,
        );
      }
    }
    return unstarted;
  }

  /**
   * The ruleset a Pool's bouts made again are stamped with, read BEFORE a member is added or
   * removed: a read that fails throws, and nothing is written yet (one Tournament's Pools share it).
   */
  private poolRulesetStamp(phaseId: string): Promise<MatchRulesetStamp> {
    return matchRulesetForPhase(this.supabase.service, phaseId);
  }

  /**
   * Make a Pool's bouts again after a member came or went, then bring its referees' alerts in
   * line. The new bouts have no time, so a locked duty on the Pool has no start any more, and
   * its "your duty starts soon" would still ring at the old minute (operator ruling 221).
   * `finally`: the old bouts can be gone under a delete whose answer was lost.
   */
  private async regeneratePoolMatches(
    poolId: string,
    rulesetStamp: MatchRulesetStamp,
    leavingId?: string,
  ) {
    try {
      await this.remakePoolMatches(poolId, rulesetStamp, leavingId);
    } finally {
      await this.matchAlerts?.refreshPools([poolId]);
    }
  }

  /**
   * One Pool's bouts, made from its seats (less `leavingId`'s). A failed read of the seats is a fault,
   * not an empty Pool (ruling 1162). The new bouts go in BEFORE the old ones go: there is no
   * transaction, and a Pool left with no bout names nobody, so no second call would find it. A
   * failed insert leaves the old bouts; a failed delete, or an insert that landed with its answer
   * lost, leaves both sets. Both are repaired by the next edit of the Pool.
   *
   * THE RACES. A reader between the two calls (a pad's list, the schedule board, a realtime refetch)
   * sees both sets for that moment, the new ones with no time and on no piste; the delete's own
   * event reads it again. An old bout started on a pad after `assertPoolEditable` goes with the old
   * set. Two edits of one Pool at once: each deletes the bouts OLDER than its own, so the later set
   * stays (made later, not always from later seats). Deleting "every bout but mine" would leave the
   * Pool with none. An edit that leaves one seat or none makes no set, so its delete has no bound: it
   * takes the other edit's set too, and that edit's second call makes it again.
   */
  private async remakePoolMatches(
    poolId: string,
    rulesetStamp: MatchRulesetStamp,
    leavingId?: string,
  ) {
    const ctx = await this.getPoolContext(poolId);
    const { data: members, error: membersErr } = await this.supabase.service
      .from('pool_members')
      .select('id, registration_id, team_id, seed')
      .eq('pool_id', poolId)
      .order('seed', { ascending: true });
    if (membersErr) throw databaseFailed('the read of pool_members', membersErr);
    const { member } = poolEntrantColumns(ctx.entrantKind);
    const ordered = (
      (members ?? []) as Array<{ id: string; seed: number } & PoolSeatColumns>
    ).filter((seat) => seat[member] !== leavingId);

    await this.renumberSeats(ordered);
    const madeAt = await this.insertPoolBouts(
      ctx,
      ordered.map((seat) => seat[member]),
      rulesetStamp,
    );

    const old = this.supabase.service.from('matches').delete().eq('pool_id', poolId);
    const { error: delErr } = await (madeAt === null ? old : old.lt('created_at', madeAt));
    if (delErr) throw databaseFailed('the write of matches', delErr);
  }

  /** When the new bouts were made, by the database's clock; null when one seat or none makes no bout. */
  private async insertPoolBouts(
    pool: { poolId: string; poolNumber: number; phaseId: string; entrantKind: EntrantKind },
    entrantIds: Array<string | null>,
    rulesetStamp: MatchRulesetStamp,
  ): Promise<string | null> {
    if (entrantIds.length < 2) return null;

    // The Pool's number from its place (`sort_order`), as every bout code reads it: a name typed by
    // hand ("Final pool", "Pool B2") names no number.
    const bergerMatches = bergerSchedule(entrantIds.length, {
      liceLabel: '1',
      poolLabel: String(pool.poolNumber),
    });
    const matchInserts = bergerMatches.map((bm) => ({
      phase_id: pool.phaseId,
      pool_id: pool.poolId,
      ...poolBoutSides(pool.entrantKind, entrantIds, bm),
      ...rulesetStamp,
      match_number_label: bm.label,
      status: 'scheduled',
      red_score: 0,
      blue_score: 0,
    }));
    const { data, error } = await this.supabase.service
      .from('matches')
      .insert(matchInserts)
      .select('created_at');
    if (error) throw databaseFailed('the write of matches', error);
    return (data as Array<{ created_at: string }>)[0]!.created_at;
  }

  /**
   * Seeds 1..N in the order read. A seat number that cannot be written costs nothing (the bouts are
   * made from that order): it is reported, and the bouts are made.
   */
  private async renumberSeats(ordered: Array<{ id: string; seed: number }>) {
    for (let i = 0; i < ordered.length; i++) {
      if (ordered[i]!.seed === i + 1) continue;
      const { error } = await this.supabase.service
        .from('pool_members')
        .update({ seed: i + 1 })
        .eq('id', ordered[i]!.id);
      if (error) reportDatabaseFault('the write of pool_members', error, 'phases/pool-seats');
    }
  }

  async listUnassignedFighters(tournamentId: string, round: PoolRound = 1) {
    // 1. Fetch the tournament's ACTIVE registrations. Same status filter as
    //    generatePools: waitlist / withdrawn / disqualified rows must never
    //    surface in the unassigned panel — they'd look like fighters waiting
    //    to be pooled and could be dragged into a pool.
    const { data: regs, error: regErr } = await this.supabase.service
      .from('registrations')
      .select(
        // 0083 retired registrations.fighter_id; identity nests
        // through persons.global_person_id.
        'id, persons(given_name, family_name, clubs(name), hema_ratings_id, global_persons(hema_ratings_id))',
      )
      .eq('tournament_id', tournamentId)
      .in('status', ['registered', 'checked_in']);
    if (regErr) throw databaseFailed('the read of registrations', regErr);

    // 2. The seats of THIS pool round (0313): round 2's list holds everyone still in who is not in
    //    round 2, those who sit in round 1 too.
    const assignedIds = await this.seatedIn(tournamentId, round);

    const weightedRatings = await this.weightedRatingsForTournament(tournamentId, true);
    // A later round says who was drawn into it and is not seated now ("did not go on" else).
    const drawn = round > 1 ? await this.drawnInto(tournamentId, round) : new Set<string>();

    return ((regs ?? []) as unknown as PoolSeatRegistration[])
      .filter((reg) => !assignedIds.has(reg.id))
      .map((reg) => ({
        ...poolSeatOf(reg, null, weightedRatings, new Map()),
        ...(round > 1 ? { wentOn: drawn.has(reg.id) } : {}),
      }));
  }

  /** The entrants seated in one pool round's Pools: its Registrations, or its teams (ruling 1427). */
  private async seatedIn(
    tournamentId: string,
    round: PoolRound,
    kind: EntrantKind = 'individual',
  ): Promise<Set<string>> {
    const { member } = poolEntrantColumns(kind);
    const { data, error } = await this.supabase.service
      .from('pool_members')
      .select(`${member}, pools!inner(phase_id, phases!inner(tournament_id, round))`)
      .eq('pools.phases.tournament_id', tournamentId)
      .eq('pools.phases.round', round);
    if (error) throw databaseFailed('the read of pool_members', error);
    return new Set(
      ((data ?? []) as Array<Record<string, unknown>>).map((row) => row[member] as string),
    );
  }

  /** Those a later pool round's draw took in (its `config_json.draw.field`). */
  private async drawnInto(tournamentId: string, round: PoolRound): Promise<Set<string>> {
    const phase = phaseOfRound(await poolPhasesOf(this.supabase.service, tournamentId), round);
    return new Set(((phase?.config['draw'] as { field?: string[] }) ?? {}).field ?? []);
  }

  /**
   * The entrants of a Tournament not yet in a Pool: its teams when it is a team Tournament, else
   * its active Registrations (`listUnassignedFighters`).
   */
  async listUnassignedEntrants(tournamentId: string, round: PoolRound = 1) {
    const kind = await this.readEntrantKind(tournamentId);
    return kind === 'team'
      ? this.listUnassignedTeams(tournamentId, round)
      : this.listUnassignedFighters(tournamentId, round);
  }

  /** The Tournament's kind of entrant (`storedKind`: throws when it was not read). */
  private async readEntrantKind(tournamentId: string): Promise<EntrantKind> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('entrant_kind')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    return storedKind((data as { entrant_kind?: unknown } | null)?.entrant_kind);
  }

  /**
   * A team Tournament's teams not in one pool round's Pools, as `listUnassignedFighters` lists
   * Fighters (ruling 1427): a later round says who was drawn into it. An out team is not offered
   * (ruling 1338).
   */
  private async listUnassignedTeams(tournamentId: string, round: PoolRound) {
    const { data: teams, error: teamErr } = await this.supabase.service
      .from('teams')
      .select('id, name, color, logo_url')
      .eq('tournament_id', tournamentId)
      .is('out_status', null)
      .order('name', { ascending: true });
    if (teamErr) throw databaseFailed('the read of teams', teamErr);

    const seated = await this.seatedIn(tournamentId, round, 'team');
    const drawn = round > 1 ? await this.drawnInto(tournamentId, round) : new Set<string>();
    const waiting = ((teams ?? []) as TeamEmbed[]).filter((team) => !seated.has(team.id));
    const ratings =
      waiting.length > 0
        ? await this.teamRatingsOf(tournamentId, await this.ratingWeapon(tournamentId), true)
        : new Map<string, number>();

    return waiting.map((team) => ({
      ...poolSeatOf(null, team, new Map(), ratings),
      ...(round > 1 ? { wentOn: drawn.has(team.id) } : {}),
    }));
  }

  // ── Pool lifecycle (delete one / delete all / add empty) ─────────────────

  /**
   * Delete a single pool: clears the matches scheduled in it, removes the
   * pool_members rows, drops the pool itself. If the pool's phase ends up
   * with no remaining pools, the phase row is dropped too so operators
   * return to the "no pool layout yet" state cleanly.
   *
   * Then the Tournament is asked (S4): the Pools left may be the whole last round, all fought.
   */
  async deletePool(poolId: string, userId: string): Promise<void> {
    const ctx = await this.assertPoolEditAuth(poolId, userId);
    await this.assertPoolEditable(poolId);
    const phases = await poolPhasesOf(this.supabase.service, ctx.tournamentId);
    const round = phases.find((phase) => phase.id === ctx.phaseId)?.round ?? 1;
    assertNoLaterRoundDrawn(phases, round);
    // Its last Pool takes the phase with it (`deletePoolRows`): a later round would stand on none.
    if ((await this.poolCountOf(ctx.phaseId)) === 1) assertNoLaterRound(phases, round);
    await thenRenumber(this.renumberDeps(), ctx.tournamentId, phases, () =>
      this.deletePoolRows(poolId, ctx.phaseId),
    );
    await this.completeAfterDelete(ctx.tournamentId);
  }

  /**
   * Bouts were deleted: the Tournament may be over now (S4). Asked by the three deletes that take
   * bouts (a Pool, a round's Pools, a bracket); `completeIfOver` never reopens one ended by hand.
   * A failure is logged, never fails the delete already done.
   */
  private async completeAfterDelete(tournamentId: string): Promise<void> {
    try {
      await this.tournamentCompletion?.completeIfOver(tournamentId);
    } catch (err) {
      this.logger.warn(
        `Tournament completion after a delete of bouts of ${tournamentId} failed: ${logReason(err)}`,
      );
    }
  }

  private async poolCountOf(phaseId: string): Promise<number> {
    const { count, error } = await this.supabase.service
      .from('pools')
      .select('id', { count: 'exact', head: true })
      .eq('phase_id', phaseId);
    if (error) throw databaseFailed('the read of pools', error);
    return count ?? 0;
  }

  /** A Pool's bouts, seats and row, then its phase when it was the last Pool. */
  private async deletePoolRows(poolId: string, phaseId: string): Promise<void> {
    // Cascade by hand — FK cascade is not enabled everywhere in the schema.
    const matchesRes = await this.supabase.service.from('matches').delete().eq('pool_id', poolId);
    if (matchesRes.error) throw databaseFailed('the write of matches', matchesRes.error);

    const membersRes = await this.supabase.service
      .from('pool_members')
      .delete()
      .eq('pool_id', poolId);
    if (membersRes.error) throw databaseFailed('the write of pool_members', membersRes.error);

    const poolRes = await this.supabase.service.from('pools').delete().eq('id', poolId);
    if (poolRes.error) throw databaseFailed('the write of pools', poolRes.error);

    // If this was the last pool in the phase, drop the phase too. The Pool is gone by now: a step
    // that fails is reported, and the empty phase stays (a new Pool uses it, "delete all" drops it).
    // Read after the delete on purpose: a Pool added meanwhile keeps its phase.
    const { data: siblings, error: siblingsErr } = await this.supabase.service
      .from('pools')
      .select('id')
      .eq('phase_id', phaseId);
    // A fault is not "none left": the phase delete cascades to every other Pool and its bouts.
    if (siblingsErr) {
      reportDatabaseFault('the read of pools', siblingsErr, 'phases/pool-delete');
      return;
    }
    if (!siblings || siblings.length === 0) {
      const phaseRes = await this.supabase.service.from('phases').delete().eq('id', phaseId);
      if (phaseRes.error) {
        reportDatabaseFault('the write of phases', phaseRes.error, 'phases/pool-delete');
      }
    }
  }

  /**
   * Drop the entire pool layout for a tournament — every pool, every member
   * row, every match in those pools, and the phase row. No-op when there is
   * no pool phase yet.
   */
  async deleteAllPools(tournamentId: string, userId: string, round?: PoolRound): Promise<void> {
    // The caller first: an answer or a refusal before it would tell a stranger what rounds exist.
    if (this.orgs) {
      const { data: tournament, error: tournamentErr } = await this.supabase.service
        .from('tournaments')
        .select('events ( organization_id )')
        .eq('id', tournamentId)
        .maybeSingle();
      if (tournamentErr) throw databaseFailed('the read of tournaments', tournamentErr);
      const organizationId = (tournament as { events?: { organization_id?: string } | null } | null)
        ?.events?.organization_id;
      if (!organizationId) throw new BadRequestException('Could not resolve organization');
      await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    }
    // One pool round, the last by default; never one a later round stands on (0315).
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    const phase = round === undefined ? phases.at(-1) : phaseOfRound(phases, round);
    if (!phase) return;
    assertNoLaterRound(phases, phase.round);

    const phaseId = (phase as { id: string }).id;
    // Same rule its two siblings enforce per pool — see assertPoolPhaseEditable.
    await this.assertPoolPhaseEditable(phaseId);

    // Order matters: matches → pool_members → pools → phase.
    const matchesRes = await this.supabase.service.from('matches').delete().eq('phase_id', phaseId);
    if (matchesRes.error) throw databaseFailed('the write of matches', matchesRes.error);

    const { data: pools, error: poolsErr } = await this.supabase.service
      .from('pools')
      .select('id')
      .eq('phase_id', phaseId);
    if (poolsErr) throw databaseFailed('the read of pools', poolsErr);
    const poolIds = (pools ?? []).map((p) => (p as { id: string }).id);
    if (poolIds.length > 0) {
      const membersRes = await this.supabase.service
        .from('pool_members')
        .delete()
        .in('pool_id', poolIds);
      if (membersRes.error) throw databaseFailed('the write of pool_members', membersRes.error);

      const poolsRes = await this.supabase.service.from('pools').delete().eq('phase_id', phaseId);
      if (poolsRes.error) throw databaseFailed('the write of pools', poolsRes.error);
    }

    const phaseRes = await this.supabase.service.from('phases').delete().eq('id', phaseId);
    if (phaseRes.error) throw databaseFailed('the write of phases', phaseRes.error);
    await this.completeAfterDelete(tournamentId);
  }

  /**
   * Append a single empty pool to the existing layout. If no pool phase
   * exists yet, this stands one up first. Useful when operators want to
   * pre-stage pools before fighters register, or carve out an extra pool
   * by hand after generation.
   */
  async addEmptyPool(
    tournamentId: string,
    userId: string,
    round: PoolRound = 1,
  ): Promise<{ id: string; name: string; sortOrder: number }> {
    // Org auth — same check generatePools does (org admin).
    if (this.orgs) {
      const { data: tournament, error: tournamentErr } = await this.supabase.service
        .from('tournaments')
        .select('events ( organization_id )')
        .eq('id', tournamentId)
        .maybeSingle();
      if (tournamentErr) throw databaseFailed('the read of tournaments', tournamentErr);
      const organizationId = (tournament as { events?: { organization_id?: string } | null } | null)
        ?.events?.organization_id;
      if (!organizationId) throw new BadRequestException('Could not resolve organization');
      await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    }

    let phaseId: string;
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    assertNoLaterRoundDrawn(phases, round);
    assertRoundBeforeExists(phases, round);
    // A round with levels takes its Pools from "Prepare", by level (S2 part 3, plan call 8).
    if (
      round > 1 &&
      roundHasTiers(await formatOfTournament(this.supabase.service, tournamentId), round)
    ) {
      throw new ConflictException({
        code: 'round_has_tiers',
        message: `Pool round ${round} has levels: prepare it again with another number of Pools.`,
      });
    }
    const existing = phaseOfRound(phases, round);
    if (existing) {
      phaseId = existing.id;
    } else {
      // A new Pool phase must be in the format (S3). Round 2 or 3 always is: two or three rounds
      // need a start of Pools (0322's CHECK), so this refuses a round 1 of a format without Pools.
      const notInFormat = phaseNotInFormat(
        await formatOfTournament(this.supabase.service, tournamentId),
        'pool',
      );
      if (notInFormat) throw notInFormat;
      const { data: phase, error: phaseError } = await this.supabase.service
        .from('phases')
        .insert({
          tournament_id: tournamentId,
          type: 'pool',
          round,
          sort_order: 1,
          status: 'pending',
          config_json: { poolCount: 0, costReport: null },
        })
        .select('id')
        .single();
      if (phaseError || !phase) {
        throw (
          entrantKindRefusal(phaseError) ?? databaseFailed('the write of phases', phaseError ?? {})
        );
      }
      phaseId = (phase as { id: string }).id;
    }

    // Next sort_order = max existing + 1, after every Pool of the rounds before (decision 30).
    const { data: existingPools, error: poolsErr } = await this.supabase.service
      .from('pools')
      .select('sort_order')
      .eq('phase_id', phaseId);
    // A fault is not "no Pool yet": a second "Pool 1" would be made.
    if (poolsErr) throw databaseFailed('the read of pools', poolsErr);
    const first = await poolsBefore(this.supabase.service, tournamentId, round);
    const nextSortOrder =
      (existingPools ?? []).reduce(
        (max, p) => Math.max(max, (p as { sort_order: number }).sort_order ?? 0),
        first - 1,
      ) + 1;

    return thenRenumber(this.renumberDeps(), tournamentId, phases, () =>
      this.insertEmptyPool(phaseId, nextSortOrder),
    );
  }

  private async insertEmptyPool(
    phaseId: string,
    sortOrder: number,
  ): Promise<{ id: string; name: string; sortOrder: number }> {
    const { data: pool, error: poolError } = await this.supabase.service
      .from('pools')
      .insert({
        phase_id: phaseId,
        name: `Pool ${sortOrder + 1}`,
        sort_order: sortOrder,
      })
      .select('id, name, sort_order')
      .single();
    if (poolError || !pool) throw databaseFailed('the write of pools', poolError ?? {});

    const row = pool as { id: string; name: string; sort_order: number };
    return { id: row.id, name: row.name, sortOrder: row.sort_order };
  }

  /**
   * Returns pools with their enriched matches for the Matches tab.
   * Queries the vw_tournament_query_matches view (red_name, blue_name, lice_id …);
   * each bout's crew comes from `referee_assignments` (`referees`).
   */
  async listPoolsWithMatches(tournamentId: string): Promise<
    Array<{
      poolId: string;
      poolName: string;
      /** The pool round the Pool is in (0313). */
      round: PoolRound;
      /** Its level in a round with levels (S2 part 3), null in any other. */
      tier: PoolTier | null;
      /** Pool-scope referee defaults — the pool's crew, not a per-match override. */
      referees: Array<{ role: string; roleLabel: string; roleColor: string; name: string }>;
      /** Distinct pistes this pool's matches run on. A pool is NOT pinned to one. */
      liceNames: string[];
      matches: unknown[];
    }>
  > {
    // 1. The Pool phases, every pool round (0313).
    // Every read below is strict: a fault is not "no Pools" or "no bouts", which the Matches tab
    // and the piste screen would show as true.
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    if (phases.length === 0) return [];
    const roundOfPhase = new Map(phases.map((p) => [p.id, p.round]));
    const phaseIds = [...roundOfPhase.keys()];

    // 1b. Tournament weapon — needed by buildRoundCode so the FE
    // renders the same canonical code (LSW-P1-M1) that the
    // scoreboard ships from getMatchSummary.
    // event_id is read alongside the weapon so the referee_assignments
    // fetch below can scope by event (post-0063 the FK lives on
    // referee_assignments.event_id → events.id and the table is shared
    // across every tournament in the deploy).
    const { data: tournament, error: tournamentErr } = await this.supabase.service
      .from('tournaments')
      .select('event_id, weapon')
      .eq('id', tournamentId)
      .maybeSingle();
    if (tournamentErr) throw databaseFailed('the read of tournaments', tournamentErr);
    const weapon = (tournament as { weapon: string | null } | null)?.weapon ?? null;
    const eventId = (tournament as { event_id: string | null } | null)?.event_id ?? null;

    // 2. Get pools ordered by sort_order
    const { data: pools, error: poolsErr } = await this.supabase.service
      .from('pools')
      .select('id, name, tier, sort_order, phase_id')
      .in('phase_id', phaseIds)
      .order('sort_order', { ascending: true });
    if (poolsErr) throw databaseFailed('the read of pools', poolsErr);
    if (!pools || pools.length === 0) return [];

    // 3. Get enriched matches from view
    const { data: viewMatches, error: viewErr } = await this.supabase.service
      .from('vw_tournament_query_matches')
      .select(
        'match_id, pool_id, lice_id, lice_name, lice_number, red_registration_id, blue_registration_id, red_name, blue_name, red_club, blue_club, red_score, blue_score, winner_registration_id, status, match_number_label, scheduled_at, red_team_id, blue_team_id, winner_team_id, red_team_color, blue_team_color, red_round_wins, blue_round_wins',
      )
      .in('phase_id', phaseIds)
      .order('match_number_label', { ascending: true });
    if (viewErr) throw databaseFailed('the read of vw_tournament_query_matches', viewErr);

    // 4. Per-role match referee assignments (scope_type='match').
    // The pool tab renders one column per role with the referee's NAME.
    //
    // Post-0063: referee_assignments.person_id → global_persons(id).
    // The legacy `persons(...)` embed silently 400'd because there is
    // no FK from referee_assignments to the per-event persons table;
    // matching shape is at conflict-check.controller.ts:80.
    type GlobalPersonEmbed = {
      display_name: string | null;
      given_name: string | null;
      family_name: string | null;
    };
    // Referee assignments live in two row shapes:
    //   - scope_type='pool', pool_id=X, match_id=null
    //       Written by the Referees → Assignments tab. Acts as the
    //       DEFAULT for every match in pool X.
    //   - scope_type='match', match_id=Y, pool_id=null
    //       Written by the Matches tab (per-row picker + pool-header
    //       strip). Acts as an OVERRIDE for one specific match.
    // The Matches tab read merges them: pool defaults flow onto every
    // match, per-match rows replace the role for that one match.
    type RefereeAssignmentRow = {
      match_id: string | null;
      pool_id: string | null;
      role: string;
      person_id: string;
      // PostgREST returns embedded relations as either a single row or
      // an array depending on the resolved FK cardinality; tolerate both.
      global_persons: GlobalPersonEmbed | GlobalPersonEmbed[] | null;
    };
    // roleLabel/roleColor ride along so a consumer can render the role as a
    // human chip. `role` is a `referee_skills.id` (possibly a `custom-…` one),
    // never an enum — without the join every surface prints the raw id.
    type RoleAssignment = {
      refereeId: string;
      refereeName: string;
      roleLabel: string;
      roleColor: string;
    };

    const matchIds = ((viewMatches ?? []) as Array<{ match_id: string }>).map((m) => m.match_id);
    // Each bout's duel flag, from its own copy: the view holds none (slice 6, call 36).
    const duelFlags = await duelFlagsOf(this.supabase.service, matchIds);
    const poolDefaults = new Map<string, Map<string, RoleAssignment>>();
    const perMatchAssignments = new Map<string, Map<string, RoleAssignment>>();
    let assignmentRows: RefereeAssignmentRow[] = [];
    if (matchIds.length > 0 && eventId) {
      const { data, error: assignErr } = await this.supabase.service
        .from('referee_assignments')
        .select(
          'match_id, pool_id, role, person_id, global_persons(display_name, given_name, family_name)',
        )
        .eq('event_id', eventId)
        .in('scope_type', ['pool', 'match']);
      if (assignErr) throw databaseFailed('the read of referee_assignments', assignErr);
      assignmentRows = (data ?? []) as unknown as RefereeAssignmentRow[];
    }
    // One skills query for the whole tournament, however many assignments it
    // holds — same helper the lice payload uses, so a role renders identically
    // on the piste screen and in the admin table.
    const skillById = await fetchRefereeSkillIndex(
      this.supabase.service,
      assignmentRows.map((row) => row.role).filter((role): role is string => !!role),
    );
    for (const row of assignmentRows) {
      const person: GlobalPersonEmbed | null = Array.isArray(row.global_persons)
        ? (row.global_persons[0] ?? null)
        : row.global_persons;
      const display =
        person?.display_name ?? [person?.given_name, person?.family_name].filter(Boolean).join(' ');
      const skill = skillById.get(row.role);
      const entry: RoleAssignment = {
        refereeId: row.person_id,
        // Blank when no name is known: the page words it (`nameOrUnknown`), never the id.
        refereeName: display.trim(),
        // A deleted or event-scoped-elsewhere skill still has to render: the raw
        // id beats a blank chip.
        roleLabel: skill?.name ?? row.role,
        roleColor: skill?.color ?? 'slate',
      };
      if (row.match_id) {
        const byRole = perMatchAssignments.get(row.match_id) ?? new Map<string, RoleAssignment>();
        byRole.set(row.role, entry);
        perMatchAssignments.set(row.match_id, byRole);
      } else if (row.pool_id) {
        const byRole = poolDefaults.get(row.pool_id) ?? new Map<string, RoleAssignment>();
        byRole.set(row.role, entry);
        poolDefaults.set(row.pool_id, byRole);
      }
    }

    function resolveReferees(
      matchId: string,
      poolId: string | null,
    ): Array<{ role: string } & RoleAssignment> {
      const merged = new Map<string, RoleAssignment>();
      if (poolId) {
        const defaults = poolDefaults.get(poolId);
        if (defaults) for (const [role, val] of defaults) merged.set(role, val);
      }
      const overrides = perMatchAssignments.get(matchId);
      if (overrides) for (const [role, val] of overrides) merged.set(role, val);
      return Array.from(merged, ([role, val]) => ({ role, ...val }));
    }

    // 5. Group matches by pool
    type ViewMatch = {
      match_id: string;
      pool_id: string | null;
      lice_id: string | null;
      /** Both were already in the view select and dropped here for two years. */
      lice_name: string | null;
      lice_number: number | null;
      red_registration_id: string | null;
      blue_registration_id: string | null;
      red_name: string | null;
      blue_name: string | null;
      red_club: string | null;
      blue_club: string | null;
      red_score: number | null;
      blue_score: number | null;
      /** Authoritative over the scores — a forfeit or a referee_decision
       *  override can award the bout to the fighter BEHIND on points. */
      winner_registration_id: string | null;
      status: string;
      match_number_label: string | null;
      /**
       * The planned start. Already a column of the view (migration 0164) and
       * simply never selected, so the printed piste sheet listed a day's bouts
       * with no times on it — the one thing a piste sheet is for.
       */
      scheduled_at: string | null;
      /** A team bout's sides and winner (0284); `red_name`/`blue_name` are then the teams'. */
      red_team_id: string | null;
      blue_team_id: string | null;
      winner_team_id: string | null;
      red_team_color: string | null;
      blue_team_color: string | null;
      /** Rounds won; a series of duels' duels won (0303). The tab prints them on a duel bout. */
      red_round_wins: number;
      blue_round_wins: number;
    };

    const matchesByPool = new Map<string, ViewMatch[]>();
    for (const m of (viewMatches ?? []) as ViewMatch[]) {
      if (!m.pool_id) continue;
      const existing = matchesByPool.get(m.pool_id) ?? [];
      existing.push(m);
      matchesByPool.set(m.pool_id, existing);
    }

    // The view query orders by match_number_label as a string, which
    // puts M10 ahead of M2 once a pool reaches double-digit fights.
    // Re-sort each pool by the numeric M-suffix so the Matches tab
    // renders LSW-P1-…-M1, M2, M3, …, M10, M11.
    for (const arr of matchesByPool.values()) {
      arr.sort(
        (a, b) => poolMatchSortKey(a.match_number_label) - poolMatchSortKey(b.match_number_label),
      );
    }

    return (
      (pools ?? []) as Array<{
        id: string;
        name: string;
        tier: PoolTier | null;
        sort_order: number;
        phase_id: string;
      }>
    ).map((pool) => {
      const poolNumber = pool.sort_order + 1;
      const poolMatches = matchesByPool.get(pool.id) ?? [];
      return {
        poolId: pool.id,
        poolName: pool.name,
        round: roundOfPhase.get(pool.phase_id) ?? 1,
        tier: pool.tier ?? null,
        // Pool-scope defaults only. The per-match merge belongs on the rows:
        // projecting it here would put one match's override in a header that
        // does not describe every match under it.
        referees: Array.from(poolDefaults.get(pool.id) ?? [], ([role, val]) => ({
          role,
          roleLabel: val.roleLabel,
          roleColor: val.roleColor,
          name: val.refereeName,
        })),
        // An array, not a field: `pools` has no lice_id, a pool's piste is
        // derived from its matches, and nothing in the schema stops a pool
        // being split across two pistes.
        liceNames: Array.from(
          new Set(poolMatches.map((m) => m.lice_name).filter((n): n is string => !!n)),
        ),
        matches: poolMatches.map((m, idx) => ({
          id: m.match_id,
          pool_id: m.pool_id,
          round_number: idx + 1,
          red_registration_id: m.red_registration_id,
          blue_registration_id: m.blue_registration_id,
          red_name: m.red_name ?? '',
          red_club_abbrev: m.red_club ?? null,
          blue_name: m.blue_name ?? '',
          blue_club_abbrev: m.blue_club ?? null,
          red_score: m.red_score,
          blue_score: m.blue_score,
          // Snake, as the tab and a realtime row name them (correction 23).
          red_round_wins: m.red_round_wins,
          blue_round_wins: m.blue_round_wins,
          // A bout deleted between the two reads has no copy read: no duels, and a log line.
          duels: duelFlagOf(duelFlags, m.match_id),
          winner_registration_id: m.winner_registration_id,
          red_team_id: m.red_team_id,
          blue_team_id: m.blue_team_id,
          winner_team_id: m.winner_team_id,
          red_team_color: m.red_team_color,
          blue_team_color: m.blue_team_color,
          status: m.status,
          lice_id: m.lice_id,
          lice_name: m.lice_name ?? null,
          lice_number: m.lice_number ?? null,
          scheduled_at: m.scheduled_at,
          match_number_label: m.match_number_label,
          referees: resolveReferees(m.match_id, m.pool_id),
          roundCode: buildRoundCode({
            weapon,
            poolNumber,
            bracketRound: null,
            bracketSize: null,
            matchNumberLabel: m.match_number_label,
            roundNumber: idx + 1,
          }),
        })),
      };
    });
  }

  /**
   * Lightweight per-tournament match-score snapshot. Used by the pools
   * Matches tab's 30s fallback poll to merge score updates in place
   * without re-fetching the whole `pools-with-matches` payload.
   *
   * Deliberately narrow SELECT: only the four fields the FE needs to
   * decide "did the score / status change for this row?". Privileged
   * fields (the crew, lice_id) intentionally not exposed here so
   * this cheap polling endpoint can't be used to siphon assignment
   * data.
   */
  async listMatchScores(tournamentId: string): Promise<
    Array<{
      id: string;
      status: string;
      red_score: number | null;
      blue_score: number | null;
      /** Rounds won; a series of duels' duels won. The duel flag stays the full read's. */
      red_round_wins: number;
      blue_round_wins: number;
      /** Carried because the Matches tab bolds the WINNER, not the higher
       *  score. Without it the 30s poll re-staled every corrected result it
       *  touched. */
      winner_registration_id: string | null;
      /** The winner of a team bout (0282): a team bout's Registration winner is always null. */
      winner_team_id: string | null;
    }>
  > {
    // `matches` has NO tournament_id — it hangs off phases (0001). Filtering on
    // it 400'd, and `if (error) return []` turned that into "this tournament has
    // no matches", so the Matches tab's fallback poll silently merged NOTHING
    // for its entire life. The !inner embed is the established traversal here
    // (deletion-requests.service.ts:108, leagues.service.ts:1902).
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        'id, status, red_score, blue_score, red_round_wins, blue_round_wins, winner_registration_id, winner_team_id, phases!inner(tournament_id)',
      )
      .eq('phases.tournament_id', tournamentId);
    // A fault, never "no bout": the tab keeps its rows and reads a failed poll as a blip.
    if (error) throw databaseFailed('the read of matches', error);
    // Map explicitly so the embed stays out of the payload — this endpoint is
    // deliberately narrow, per the note above.
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: row['id'] as string,
      status: row['status'] as string,
      red_score: row['red_score'] as number | null,
      blue_score: row['blue_score'] as number | null,
      red_round_wins: row['red_round_wins'] as number,
      blue_round_wins: row['blue_round_wins'] as number,
      winner_registration_id: row['winner_registration_id'] as string | null,
      winner_team_id: row['winner_team_id'] as string | null,
    }));
  }
}

/**
 * A prepared round's seats come with its draw: a seat by hand, or a Remove, would make its bouts
 * again without their pistes and times (S2 part 2). The writer's own refusal, so the assistant and
 * the page read the same.
 */
function refuseUndrawnRound(roundDrawn: boolean): void {
  if (roundDrawn) return;
  throw new ConflictException({
    code: 'round_not_drawn',
    message: 'This pool round is prepared and not drawn yet: its seats come with the draw.',
  });
}
