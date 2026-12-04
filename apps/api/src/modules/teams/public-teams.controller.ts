import { Controller, Get, Param, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { PublicTeam, PublicTeamPage } from '@myclash/types/public-team';
import type { FastifyRequest } from 'fastify';
import { publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
// Value import, not `import type`: Nest needs the runtime class for DI metadata.
import { PublicTeamsService } from './public-teams.service';

/**
 * The public teams of a team Tournament and a team's page (slice 4 plan, A4). Anyone may read a
 * published Tournament's; a hidden one answers 404 to all but its club (call 20). Nothing on these
 * wires names a Person or a member's row (call 18).
 */
@ApiTags('teams')
@Controller()
export class PublicTeamsController {
  constructor(private readonly teams: PublicTeamsService) {}

  /** GET /api/v1/events/:eventSlug/tournaments/:tournamentSlug/teams */
  @Public()
  @Get('events/:eventSlug/tournaments/:tournamentSlug/teams')
  @ApiOperation({ summary: 'Public list of the teams of a team Tournament' })
  list(
    @Param('eventSlug') eventSlug: string,
    @Param('tournamentSlug') tournamentSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<PublicTeam[]> {
    return this.teams.list(eventSlug, tournamentSlug, publicReader(req));
  }

  /** GET /api/v1/events/:eventSlug/tournaments/:tournamentSlug/teams/:teamSlug */
  @Public()
  // Re-read while the team's bouts run (call 13).
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('events/:eventSlug/tournaments/:tournamentSlug/teams/:teamSlug')
  @ApiOperation({ summary: 'Public page of a team: its members, its bouts and who scored' })
  page(
    @Param('eventSlug') eventSlug: string,
    @Param('tournamentSlug') tournamentSlug: string,
    @Param('teamSlug') teamSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<PublicTeamPage> {
    return this.teams.page(eventSlug, tournamentSlug, teamSlug, publicReader(req));
  }
}
