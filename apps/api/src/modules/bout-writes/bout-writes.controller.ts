import {
  Body,
  Controller,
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
import { assertCanManageTournament } from '../../common/auth/registration-authz';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import { OrganizationsService } from '../organizations/organizations.service';
import { GeneratePoolsDto } from '../phases/dto/phases.dto';
import { SupabaseService } from '../supabase/supabase.service';
import { BoutWritesService } from './bout-writes.service';

/**
 * The routes that write Pool bouts, each through `BoutWritesService`, which re-checks the out
 * entrants after the write (ruling 1375). Paths, decorators and checks as they were where they
 * came from. The tag is the class's: with none there, Swagger tags every route "BoutWrites" on top
 * of its own (`autoTagControllers`), and a class tag and a method tag add up.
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
    @Query('force') force?: string,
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
}
