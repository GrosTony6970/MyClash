import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import type { LevelRun } from '@myclash/types';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { SupabaseService } from '../supabase/supabase.service';
import { LevelPickDto } from './level-picks.dto';
import { LevelPicksService } from './level-picks.service';

/**
 * Entrants exactly level, and the organiser's answer. Open on a completed Event: its final ranking
 * waits for this answer, and no score changes. An archived one refuses it, as every write.
 */
@ApiTags('level-picks')
@ApiBearerAuth()
@Controller()
export class LevelPicksController {
  constructor(
    private readonly picks: LevelPicksService,
    private readonly supabase: SupabaseService,
  ) {}

  /** GET /api/v1/tournaments/:tournamentId/level-runs */
  @Get('tournaments/:tournamentId/level-runs')
  @ApiOperation({ summary: 'Who is exactly level in the final ranking, answered or not (admin+)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async runs(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ): Promise<{ runs: LevelRun[] }> {
    return this.picks.runsOf(tournamentId, await resolveRequestUserId(req, this.supabase));
  }

  /** POST /api/v1/tournaments/:tournamentId/level-picks */
  @Post('tournaments/:tournamentId/level-picks')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Say who comes first among entrants exactly level (admin+)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Saved' })
  @ApiResponse({
    status: 409,
    description: 'They are not that run any more (level_run_changed): nothing was saved',
  })
  async pick(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: LevelPickDto,
    @Req() req: FastifyRequest,
  ): Promise<void> {
    await this.picks.pick(tournamentId, dto, await resolveRequestUserId(req, this.supabase));
  }
}
