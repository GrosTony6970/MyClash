import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import type { RemovalCounts } from '@myclash/types';
import { assertCanManagePool, assertTournamentMember } from '../../common/auth/event-authz';
import { requireRequestUserId } from '../../common/auth/request-user';
import { QueryValue, queryText } from '../../common/query-value';
import { PhasesService } from './phases.service';
import { bracketEntrantsOf } from './entrant-reads';
import { poolRoundStates, type RankingAfterRead } from './pool-rounds/round-states';
import { ReserveService } from './pool-rounds/reserve.service';
import { poolRoundOfQuery } from './pool-phases';
import { removalCounts } from './removal-counts';
import { boutsUnfoughtBy } from '../matches/out-bouts';
// Value import ON PURPOSE: `import type` erases the DI metadata Nest needs.
import { PoolRoundsService } from '../pool-standings/pool-rounds.service';
import { SupabaseService } from '../supabase/supabase.service';
import { OrganizationsService } from '../organizations/organizations.service';

/**
 * The organiser's reads of a Tournament's Pools, bouts, scores, unplaced
 * fighters and bracket. They carry the whole roster and every bout's referee
 * crew, draft Events included, so they are for any member of the Tournament's
 * own club (operator ruling 79). Spectators read the public slug routes; the
 * pad and the staff desk read their staff-cookie routes.
 *
 * The caller is resolved first: no token is a 401 before any read.
 */
@ApiTags('phases')
@ApiBearerAuth()
@Controller()
export class PhaseReadsController {
  constructor(
    private readonly phases: PhasesService,
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly rounds: PoolRoundsService,
    private readonly reserves: ReserveService,
  ) {}

  /** Refuses anyone but a member of the Tournament's own club. */
  private async assertMember(req: FastifyRequest, tournamentId: string): Promise<void> {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertTournamentMember(
      { supabase: this.supabase, orgs: this.organizations },
      tournamentId,
      userId,
    );
  }

  @Get('tournaments/:tournamentId/pools')
  @ApiOperation({ summary: 'List generated pools for a tournament (org member)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async listPools(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertMember(req, tournamentId);
    return this.phases.listTournamentPools(tournamentId);
  }

  /** GET /api/v1/tournaments/:tournamentId/pool-rounds: each pool round of the format (0315). */
  @Get('tournaments/:tournamentId/pool-rounds')
  @ApiOperation({
    summary:
      'Each pool round of the format: missing, prepared or drawn, its Fighters, Pools and bouts with no time (org member)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async listPoolRounds(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertMember(req, tournamentId);
    const rankingAfter: RankingAfterRead = (id, round) => this.rounds.rankingAfter(id, round);
    return poolRoundStates(this.supabase.service, rankingAfter, tournamentId);
  }

  /**
   * GET /api/v1/tournaments/:tournamentId/registrations/:registrationId/bouts-left: the bouts a
   * withdrawal forfeits, by its one owner (`boutsUnfoughtBy`): Pool and Swiss, a halted one too.
   */
  @Get('tournaments/:tournamentId/registrations/:registrationId/bouts-left')
  @ApiOperation({ summary: 'How many bouts a withdrawal would forfeit (org member)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'registrationId', type: 'string', format: 'uuid' })
  async boutsLeft(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('registrationId', ParseUUIDPipe) registrationId: string,
    @Req() req: FastifyRequest,
  ): Promise<{ bouts: number }> {
    await this.assertMember(req, tournamentId);
    const side = {
      kind: 'registration',
      id: registrationId,
      tournamentId,
      outSince: null,
    } as const;
    return { bouts: (await boutsUnfoughtBy(this.supabase.service, side)).length };
  }

  /** GET /api/v1/tournaments/:tournamentId/removal-counts: what a delete would take with it. */
  @Get('tournaments/:tournamentId/removal-counts')
  @ApiOperation({
    summary:
      'What goes with a phase, or with the whole tournament, when it is deleted (org member)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'phaseId', required: false, type: 'string', format: 'uuid' })
  async removalCounts(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
    @Query('phaseId', new ParseUUIDPipe({ optional: true })) phaseId?: string,
  ): Promise<RemovalCounts> {
    await this.assertMember(req, tournamentId);
    return removalCounts(this.supabase.service, tournamentId, phaseId);
  }

  /**
   * GET /api/v1/pools/:poolId/members/:entrantId/reserve: who would take a Fighter's seat of pool
   * round 2 or 3, or why "Replace" waits (S2 part 2). Org member.
   */
  @Get('pools/:poolId/members/:entrantId/reserve')
  @ApiOperation({ summary: "Who would take a Fighter's seat of a pool round (org member)" })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'entrantId', type: 'string', format: 'uuid' })
  async reserveOf(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Param('entrantId', ParseUUIDPipe) entrantId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManagePool(
      { supabase: this.supabase, orgs: this.organizations },
      poolId,
      userId,
      'read_only',
    );
    return this.reserves.reserveOf(poolId, entrantId);
  }

  /** GET /api/v1/tournaments/:tournamentId/pools-with-matches */
  @Get('tournaments/:tournamentId/pools-with-matches')
  @ApiOperation({
    summary: 'List pools with enriched match rows for the Matches tab (org member)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async listPoolsWithMatches(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertMember(req, tournamentId);
    return this.phases.listPoolsWithMatches(tournamentId);
  }

  /**
   * Lightweight score snapshot for the pools Matches tab's 30s fallback
   * poll. Returns only `(id, status, red_score, blue_score)` so the FE
   * can merge changes in place without re-rendering the whole table.
   *
   * GET /api/v1/tournaments/:tournamentId/match-scores
   */
  @Get('tournaments/:tournamentId/match-scores')
  @ApiOperation({
    summary: 'Per-tournament match scores (lightweight, for surgical FE polling) (org member)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async listMatchScores(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertMember(req, tournamentId);
    return this.phases.listMatchScores(tournamentId);
  }

  /** GET /api/v1/tournaments/:tournamentId/unassigned-fighters */
  @Get('tournaments/:tournamentId/unassigned-fighters')
  @ApiOperation({
    summary: 'List tournament registrations, or teams, not yet assigned to any pool (org member)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'round', enum: ['1', '2', '3'], required: false })
  async listUnassignedFighters(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
    @Query('round', QueryValue(queryText(200))) roundRaw?: string,
  ) {
    await this.assertMember(req, tournamentId);
    return this.phases.listUnassignedEntrants(tournamentId, poolRoundOfQuery(roundRaw) ?? 1);
  }

  @Get('tournaments/:tournamentId/bracket')
  @ApiOperation({ summary: 'Get generated bracket for a tournament (org member)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async getBracket(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertMember(req, tournamentId);
    return this.phases.getTournamentBracket(tournamentId);
  }

  /** The entrants still in, shown under the bracket page's qualify box (ruling 1373). */
  @Get('tournaments/:tournamentId/bracket-entrants')
  @ApiOperation({ summary: 'Count the entrants still in for a bracket (org member)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async getBracketEntrants(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ): Promise<{ entrantsIn: number }> {
    await this.assertMember(req, tournamentId);
    return { entrantsIn: await bracketEntrantsOf(this.supabase.service, tournamentId) };
  }
}
