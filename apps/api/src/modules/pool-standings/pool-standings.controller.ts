import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { poolRoundOfQuery } from '../phases/pool-phases';
import { canReadTournament, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { QueryValue, queryText } from '../../common/query-value';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { PoolRoundsService } from './pool-rounds.service';
import { PoolStandingsService } from './pool-standings.service';

@ApiTags('pool-standings')
@ApiBearerAuth()
// Anonymous by evidence, not by assumption: the PUBLIC tournament page fetches
// this client-side with no credentials —
// apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]/FinalRankingTab.tsx:72.
// The class-level @ApiBearerAuth() here is Swagger decoration and enforces
// nothing; the data is the same public standings already served by
// events.controller's unauthenticated standings route.
@Public()
@Controller()
export class PoolStandingsController {
  constructor(
    private readonly service: PoolStandingsService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly rounds: PoolRoundsService,
  ) {}

  /**
   * GET /api/v1/tournaments/:tournamentId/pool-standings?mode=by-pool|overall
   *
   * A Tournament hidden from the caller answers as an unknown one, in the
   * service's own words (rulings 81-83). Gated here, not in the service: seeding
   * and placements call the service for Tournaments nobody is reading.
   */
  @Get('tournaments/:tournamentId/pool-standings')
  @ApiOperation({ summary: 'Compute pool standings for a tournament' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'mode', enum: ['by-pool', 'overall'], required: false })
  @ApiQuery({ name: 'round', enum: ['1', '2', '3'], required: false })
  async get(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query('mode', QueryValue(queryText(200))) modeRaw: string | undefined,
    @Query('round', QueryValue(queryText(200))) roundRaw: string | undefined,
    @Req() req: FastifyRequest,
  ) {
    const round = poolRoundOfQuery(roundRaw);
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadTournament(deps, tournamentId, publicReader(req)))) {
      throw new NotFoundException(`Tournament ${tournamentId} not found`);
    }
    // No round: by Pool, every round; overall, the round a reader is shown. Overall, a later round
    // is the ranking that decides who goes on, among its Fighters (call 4).
    const table = await (modeRaw === 'by-pool'
      ? this.service.getPoolStandings(tournamentId, 'by-pool', round ?? 'every')
      : this.rounds.overallTable(tournamentId, round ?? 'shown'));
    // The line under who goes on (S2 part 2), of the round asked, else of the round a reader sees.
    const cut = await this.rounds.cutOf(tournamentId, round ?? 'shown');
    return { ...table, cut };
  }
}
