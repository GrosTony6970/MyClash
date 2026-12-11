import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
import { assertCanManageTournament } from '../../common/auth/registration-authz';
import { OrganizationsService } from '../organizations/organizations.service';
import { PhasesService } from './phases.service';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { SupabaseService } from '../supabase/supabase.service';
import { AddPoolMemberDto, GenerateBracketDto, GeneratePoolsDto } from './dto/phases.dto';
import { EditBracketConfigDto } from './dto/edit-bracket-config.dto';
import { ReseedBracketDto } from './dto/reseed-bracket.dto';
import { PopulateBracketDto } from './dto/populate-bracket.dto';
import { PoolRefereeRoleDto } from './dto/pool-referee-role.dto';
import type { FastifyRequest } from 'fastify';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';

@ApiTags('phases')
@ApiBearerAuth()
@Controller()
export class PhasesController {
  constructor(
    private readonly phases: PhasesService,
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
   * this controller's other Pool writes; discarding scored bouts also needs the
   * owner, checked in the service.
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
    @Query('force') force?: string,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManageTournament(
      { supabase: this.supabase, orgs: this.orgs },
      tournamentId,
      userId,
      'admin',
    );
    return this.phases.generatePools(tournamentId, dto, force === 'true', userId);
  }

  /** PATCH /api/v1/pools/:poolId */
  @Patch('pools/:poolId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rename a pool (org admin+)' })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async renamePool(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Body() dto: { name: string },
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.renamePool(poolId, dto.name, userId);
  }

  /** PUT /api/v1/pools/:poolId/lice */
  @Put('pools/:poolId/lice')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk-assign one lice to every match in a pool (org admin+)' })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async setPoolLice(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Body() dto: { liceId: string | null },
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.setPoolLice(poolId, dto.liceId ?? null, userId);
  }

  /** POST /api/v1/pools/:poolId/reschedule */
  @Post('pools/:poolId/reschedule')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Move a whole pool to a lice + start time (shifts its matches, preserving spacing) (org admin+)',
  })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async reschedulePool(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Body() dto: { liceId: string | null; startAtIso: string },
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.reschedulePool(poolId, dto, userId);
  }

  /** PUT /api/v1/pools/:poolId/referee-role-assignments */
  @Put('pools/:poolId/referee-role-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Assign (or clear) one referee for one role on every bout of a pool, the bouts they fight left out (org admin+): 409 when locked or Impossible, 409 when Discouraged unless confirm',
  })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async setPoolRefereeRoleAssignment(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Body() dto: PoolRefereeRoleDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.setPoolRefereeRoleAssignment(
      poolId,
      dto.role,
      dto.refereeId,
      userId,
      dto.confirm === true,
    );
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
    if (dto.teamId !== undefined) return this.phases.addPoolTeam(poolId, dto.teamId, userId);
    // The schema takes exactly one of the two.
    return this.phases.addPoolMember(poolId, dto.registrationId!, userId);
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
    return this.phases.removePoolMember(poolId, entrantId, userId);
  }

  /** DELETE /api/v1/pools/:poolId */
  @BlockOnCompletedEvent()
  @Delete('pools/:poolId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a single pool and its matches (org admin+)' })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async deletePool(@Param('poolId', ParseUUIDPipe) poolId: string, @Req() req: FastifyRequest) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await this.phases.deletePool(poolId, userId);
  }

  /** DELETE /api/v1/tournaments/:tournamentId/pools */
  @BlockOnCompletedEvent()
  @Delete('tournaments/:tournamentId/pools')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete every pool in this tournament (org admin+)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async deleteAllPools(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await this.phases.deleteAllPools(tournamentId, userId);
  }

  /** POST /api/v1/tournaments/:tournamentId/pools/empty */
  @Post('tournaments/:tournamentId/pools/empty')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Append a single empty pool to the layout (org admin+)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async addEmptyPool(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.addEmptyPool(tournamentId, userId);
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/generate-bracket
   *
   * Generates single-elimination bracket phase from top-N qualifiers.
   *
   * Idempotent: returns 409 if elim phase already exists.
   * Use ?force=true to regenerate.
   */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/generate-bracket')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generate single-elimination bracket phase' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiQuery({
    name: 'force',
    required: false,
    type: Boolean,
    description: 'Overwrite existing bracket phase',
  })
  @ApiResponse({ status: 201, description: 'Bracket phase created' })
  @ApiResponse({ status: 409, description: 'Bracket phase already exists (use ?force=true)' })
  async generateBracket(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: GenerateBracketDto,
    @Req() req: FastifyRequest,
    @Query('force') force?: string,
  ) {
    // The actor was never resolved here at all, so `?force=true` — which deletes
    // the phase and everything cascading from it — ran for anyone the global
    // AuthGuard let through, regardless of organisation. Its three siblings
    // (populate, reseed, delete) have always taken one.
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.generateBracket(tournamentId, dto, force === 'true', userId);
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/populate-bracket
   *
   * Seed bracket R1 from the global cross-pool ranking (default) or
   * cross-pool snake-fanned top-N per pool. Refuses with 409 if the
   * pool phase exists but at least one pool is still in progress.
   */
  @Post('tournaments/:tournamentId/populate-bracket')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Populate bracket R1 from pool standings (or registration seed when no pool phase exists)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Bracket populated' })
  @ApiResponse({ status: 409, description: 'Pools have not finished yet' })
  async populateBracket(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: PopulateBracketDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    // `moved` is the completion's own signal (ruling 1214): no screen reads it.
    // The organiser's click: every out entrant gives its seat when one still in can take it (1364).
    const { moved: _moved, ...answer } = await this.phases.populateBracket(
      tournamentId,
      dto,
      userId,
      { seats: 'drop-out' },
    );
    return answer;
  }

  @Patch('phases/:phaseId/bracket-config')
  @ApiOperation({ summary: 'Edit a bracket phase configuration (org admin+)' })
  @ApiParam({ name: 'phaseId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Bracket configuration updated' })
  @ApiResponse({ status: 409, description: 'Configuration locked because matches have completed' })
  async editBracketConfig(
    @Param('phaseId', ParseUUIDPipe) phaseId: string,
    @Body() dto: EditBracketConfigDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.editBracketConfig(phaseId, userId, dto);
  }

  @BlockOnCompletedEvent()
  @Post('phases/:phaseId/reseed')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-apply Round 1 seeding without regenerating (org admin+)' })
  @ApiParam({ name: 'phaseId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Round 1 reseeded' })
  @ApiResponse({ status: 409, description: 'At least one R1 match has already started' })
  @ApiResponse({ status: 501, description: 'Seeding strategy not yet implemented' })
  async reseedBracket(
    @Param('phaseId', ParseUUIDPipe) phaseId: string,
    @Body() dto: ReseedBracketDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.phases.reseedBracketRoundOne(phaseId, userId, dto);
  }

  @BlockOnCompletedEvent()
  @Delete('phases/:phaseId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a bracket phase (admin+) — cascades slots, matches, and assignments',
  })
  @ApiParam({ name: 'phaseId', type: 'string', format: 'uuid' })
  @ApiQuery({
    name: 'discardScoredResults',
    required: false,
    type: Number,
    description: 'How many fought bouts the caller accepts to lose (owner only)',
  })
  @ApiResponse({ status: 204, description: 'Phase deleted' })
  @ApiResponse({ status: 400, description: 'Pool phases are deleted via DELETE /pools/:poolId' })
  @ApiResponse({ status: 409, description: 'Fought bouts would go: the body carries the count' })
  async deleteBracket(
    @Param('phaseId', ParseUUIDPipe) phaseId: string,
    @Req() req: FastifyRequest,
    @Query('discardScoredResults') discard?: string,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    // Digits only: `Number()` also reads '1e3', '0x2' and ' 3 '.
    const count = /^[0-9]+$/.test(discard ?? '') ? Number(discard) : 0;
    await this.phases.deleteBracketPhase(phaseId, userId, count);
  }
}
