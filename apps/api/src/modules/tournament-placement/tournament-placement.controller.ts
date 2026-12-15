import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import type { FinalRankingAnswer } from '@myclash/types';
import { canReadTournament, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { TournamentPlacementService } from './tournament-placement.service';

/**
 * The final places of a Tournament, made by the API alone: the admin and the public final ranking
 * pages read the same list as the League and the careers (S2 part 2, Task 4). Before, both pages
 * calculated it in the browser from the bracket and the Pool score.
 *
 * Public, as the Pool standings are (`pool-standings.controller.ts`): a Tournament hidden from the
 * caller answers as an unknown one (rulings 81-83).
 */
@ApiTags('tournament-placement')
@Public()
@Controller()
export class TournamentPlacementController {
  constructor(
    private readonly placement: TournamentPlacementService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** GET /api/v1/tournaments/:tournamentId/final-ranking */
  @Get('tournaments/:tournamentId/final-ranking')
  @ApiOperation({ summary: 'The final places of a tournament, once it is decided' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async get(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ): Promise<FinalRankingAnswer> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadTournament(deps, tournamentId, publicReader(req)))) {
      throw new NotFoundException(`Tournament ${tournamentId} not found`);
    }
    return this.placement.getFinalRanking(tournamentId);
  }
}
