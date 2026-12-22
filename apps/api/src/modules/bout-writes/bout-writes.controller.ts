import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { assertCanManagePhase, assertCanManagePool } from '../../common/auth/event-authz';
import { assertCanManageTournament } from '../../common/auth/registration-authz';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { QueryValue, queryFlag } from '../../common/query-value';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import { CreateMatchDto } from '../matches/dto/matches.dto';
import { OrganizationsService } from '../organizations/organizations.service';
import { AddPoolMemberDto, GeneratePoolsDto } from '../phases/dto/phases.dto';
import {
  DrawRoundDto,
  PrepareRoundDto,
  ReplaceSeatDto,
} from '../phases/pool-rounds/pool-rounds.dto';
import { poolRoundOfQuery } from '../phases/pool-phases';
import { SupabaseService } from '../supabase/supabase.service';
import { BoutWritesService } from './bout-writes.service';

/**
 * The routes that write Pool bouts, each through `BoutWritesService`, which re-checks the out
 * entrants after the write (ruling 1375). Paths, decorators and checks as they were where they
 * came from. The tag is the class's: with none there, Swagger tags every route "BoutWrites" on top
 * of its own (`autoTagControllers`), and a class tag and a method tag add up. So the routes that
 * came from the matches controller keep their tag in a class of their own,
 * `BoutWritesMatchesController`, below.
 */
@ApiTags('phases')
@ApiBearerAuth()
@Controller()
export class BoutWritesController {
  constructor(
    private readonly boutWrites: BoutWritesService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * POST /api/v1/tournaments/:tournamentId/generate-pools
   *
   * Generates pool phase: creates phase, pools, pool_members, and
   * round-robin matches (Berger tables) for each pool.
   *
   * Idempotent: returns 409 if pool phase already exists.
   * Use ?force=true to regenerate (deletes existing phase first).
   *
   * Admin of the Event's club (operator ruling 103), as the Swiss generate and
   * the other Pool writes; discarding scored bouts also needs the owner, checked
   * in the service.
   */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/generate-pools')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generate pool phase with Berger round-robin matches' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiQuery({
    name: 'force',
    required: false,
    type: Boolean,
    description: 'Overwrite existing pool phase',
  })
  @ApiResponse({ status: 201, description: 'Pool phase created' })
  @ApiResponse({ status: 409, description: 'Pool phase already exists (use ?force=true)' })
  async generatePools(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: GeneratePoolsDto,
    @Req() req: FastifyRequest,
    @Query('force', QueryValue(queryFlag)) force?: string,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManageTournament(
      { supabase: this.supabase, orgs: this.orgs },
      tournamentId,
      userId,
      'admin',
    );
    return this.boutWrites.generatePools(tournamentId, dto, force === 'true', userId);
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/pool-rounds/:round/prepare
   *
   * Prepares pool round 2 or 3 before the round before it ends (S2 part 2): its Pools and bouts
   * with nobody in them. Again on a prepared round, another number of Pools keeps the pistes, times
   * and referees of the Pools that stay. Admin of the Event's club, as Generate Pools.
   */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/pool-rounds/:round/prepare')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Prepare a pool round's Pools and bouts with no name in them" })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'round', enum: ['1', '2', '3'] })
  async prepareRound(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('round') roundRaw: string,
    @Body() dto: PrepareRoundDto,
    @Req() req: FastifyRequest,
  ) {
    const round = poolRoundOfQuery(roundRaw)!;
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManageTournament(
      { supabase: this.supabase, orgs: this.orgs },
      tournamentId,
      userId,
      'admin',
    );
    return this.boutWrites.prepareRound(tournamentId, round, dto);
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/pool-rounds/:round/draw
   *
   * Draws pool round 2 or 3 once the round before is over (S2 part 2): who goes on, into its
   * prepared Pools, in one write; with nothing prepared it prepares first. `again` draws it anew:
   * fought bouts are discarded only with their exact count, by the club's owner, as Generate Pools.
   * Admin of the Event's club.
   */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/pool-rounds/:round/draw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Draw a pool round: who goes on, into its prepared Pools' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'round', enum: ['1', '2', '3'] })
  async drawRound(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('round') roundRaw: string,
    @Body() dto: DrawRoundDto,
    @Req() req: FastifyRequest,
  ) {
    const round = poolRoundOfQuery(roundRaw)!;
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManageTournament(
      { supabase: this.supabase, orgs: this.orgs },
      tournamentId,
      userId,
      'admin',
    );
    return this.boutWrites.drawRound(tournamentId, round, dto, userId);
  }

  /**
   * POST /api/v1/pools/:poolId/members
   *
   * A Registration into an individual Tournament's Pool, or a team into a team Tournament's
   * (exactly one, `AddPoolMemberDto`); the other kind is a 409.
   */
  @Post('pools/:poolId/members')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add or move a registration or a team into a pool (org admin+)' })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async addPoolMember(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Body() dto: AddPoolMemberDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.boutWrites.addPoolMember(poolId, dto, userId);
  }

  /**
   * POST /api/v1/pools/:poolId/members/:entrantId/replace
   *
   * A reserve takes the seat of a Fighter who left pool round 2 or 3 (S2 part 2): her bouts become
   * the reserve's, on their pistes, times and referees, in one write. Refused by name while a bout
   * of hers started, or holds a forfeit or a card recorded by hand. Admin of the Event's club.
   */
  @BlockOnCompletedEvent()
  @Post('pools/:poolId/members/:entrantId/replace')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "A reserve takes a Fighter's seat of a pool round (org admin+)" })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'entrantId', type: 'string', format: 'uuid' })
  async replaceSeat(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Param('entrantId', ParseUUIDPipe) entrantId: string,
    @Body() dto: ReplaceSeatDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManagePool(
      { supabase: this.supabase, orgs: this.orgs },
      poolId,
      userId,
      'admin',
    );
    return this.boutWrites.replaceSeat(poolId, entrantId, dto, userId);
  }

  /**
   * DELETE /api/v1/pools/:poolId/members/:entrantId
   *
   * The entrant is the seat's side key: a Registration id in an individual Tournament, a team id
   * in a team Tournament. The service reads it by the Tournament's kind.
   */
  @Delete('pools/:poolId/members/:entrantId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a member from a pool back to unassigned (org admin+)' })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'entrantId', type: 'string', format: 'uuid' })
  async removePoolMember(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Param('entrantId', ParseUUIDPipe) entrantId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.boutWrites.removePoolMember(poolId, entrantId, userId);
  }
}

/** The bout made by hand, under the tag of the matches controller it came from. */
@ApiTags('matches')
@ApiBearerAuth()
@Controller()
export class BoutWritesMatchesController {
  constructor(
    private readonly boutWrites: BoutWritesService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  @Post('phases/:phaseId/matches')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a match (org admin+)' })
  @ApiParam({ name: 'phaseId', type: 'string', format: 'uuid' })
  async createMatch(
    @Param('phaseId', ParseUUIDPipe) phaseId: string,
    @Body() dto: CreateMatchDto,
    @Req() req: FastifyRequest,
  ) {
    // The summary claimed "(org admin+)" and nothing enforced it — the same
    // shape `scheduleMatch` carried, and the same fix. Two faults, both
    // here: the handler also ignored its own path parameter and wrote whatever
    // phase the BODY named, so authorizing the path alone would have checked one
    // event and written to another. The phase is pinned first, then checked.
    if (dto.phaseId !== phaseId) {
      throw new BadRequestException('phaseId in the body must match the phase in the path');
    }
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManagePhase({ supabase: this.supabase, orgs: this.orgs }, phaseId, userId);
    return this.boutWrites.createMatch(dto, userId);
  }
}
