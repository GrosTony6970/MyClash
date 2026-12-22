import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { mayReadContactFields } from '../../common/auth/contact-fields';
import { assertTournamentMember } from '../../common/auth/event-authz';
import { assertCanManageTournament } from '../../common/auth/registration-authz';
import { requireRequestUserId } from '../../common/auth/request-user';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import { NO_UPLOAD, readUpload } from '../../common/read-upload';
import { EVENT_LOGO_UPLOAD } from '../events/event-assets';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  AcceptTeamRulesDto,
  CreateTeamDto,
  DrawCandidatesQueryDto,
  DrawTeamsDto,
  ReplaceTeamMembersDto,
  SetTeamOutDto,
  UpdateTeamDto,
} from './dto/teams.dto';
import { TeamCompositionService } from './team-composition.service';
import { TeamDrawService } from './team-draw.service';
import { TeamStatusService } from './team-status.service';
import { TeamsService } from './teams.service';

/**
 * The teams of a team Tournament. The Registrations' two bars: reading needs membership of the
 * Event's organisation at any role, changing needs `editor`, both checked on the Tournament of the
 * URL (`tournaments/:tournamentId/…`, which also places the route for the archived-Event lock).
 * The service holds every team id to that Tournament. The writes are refused once the Event is
 * completed, as the Pool writes are (`phases.controller.ts`), but "Take out" and "Bring back",
 * which are a super admin's there (`setOut`).
 */
@ApiTags('teams')
@ApiBearerAuth()
@Controller()
export class TeamsController {
  constructor(
    private readonly teams: TeamsService,
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly composition: TeamCompositionService,
    private readonly status: TeamStatusService,
    private readonly drawing: TeamDrawService,
  ) {}

  /** Deps in the shape `event-authz` takes. */
  private get authz() {
    return { supabase: this.supabase, orgs: this.organizations };
  }

  /** The editor's user id: the members write and "Accept as it is" store it on an acceptance. */
  private async assertEditor(req: FastifyRequest, tournamentId: string): Promise<string> {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageTournament(this.authz, tournamentId, userId);
    return userId;
  }

  /** GET /api/v1/tournaments/:tournamentId/teams */
  @Get('tournaments/:tournamentId/teams')
  @ApiOperation({ summary: 'List the teams of a team Tournament' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async list(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    const role = await assertTournamentMember(this.authz, tournamentId, userId);
    // Asked by the service only for a list that holds a women finding (C12, Call 56).
    const contact = () => mayReadContactFields(this.supabase, role, userId);
    return this.teams.list(tournamentId, contact);
  }

  /** POST /api/v1/tournaments/:tournamentId/teams */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/teams')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a team (slug from its name; size defaults to the Tournament)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async create(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: CreateTeamDto,
    @Req() req: FastifyRequest,
  ) {
    await this.assertEditor(req, tournamentId);
    return this.teams.create(tournamentId, dto);
  }

  /** PATCH /api/v1/tournaments/:tournamentId/teams/:teamId */
  @BlockOnCompletedEvent()
  @Patch('tournaments/:tournamentId/teams/:teamId')
  @ApiOperation({ summary: "Save a team's name, colour, seed, or remove its logo" })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'teamId', type: 'string', format: 'uuid' })
  async update(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: UpdateTeamDto,
    @Req() req: FastifyRequest,
  ) {
    await this.assertEditor(req, tournamentId);
    return this.teams.update(tournamentId, teamId, dto);
  }

  /** PUT /api/v1/tournaments/:tournamentId/teams/:teamId/members */
  @BlockOnCompletedEvent()
  @Put('tournaments/:tournamentId/teams/:teamId/members')
  @ApiOperation({
    summary:
      "Save a team's size, seats, reserves and captain at once (409 by name; none while its bout runs; 409 team_composition when it breaks a team rule not accepted)",
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'teamId', type: 'string', format: 'uuid' })
  async replaceMembers(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: ReplaceTeamMembersDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await this.assertEditor(req, tournamentId);
    return this.teams.replaceMembers(tournamentId, teamId, dto, userId);
  }

  /** POST /api/v1/tournaments/:tournamentId/teams/:teamId/accept */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/teams/:teamId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Accept a team as it is, for the team rules it breaks or misses data on, each as it was shown and for the roster it was shown for (409 team_changed, team_rule_holds, team_rule_not_acceptable, team_finding_changed, team_rules_unreadable)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'teamId', type: 'string', format: 'uuid' })
  async accept(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: AcceptTeamRulesDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await this.assertEditor(req, tournamentId);
    return this.composition.accept(tournamentId, teamId, dto, userId);
  }

  /**
   * PATCH /api/v1/tournaments/:tournamentId/teams/:teamId/out
   *
   * Not refused once the Event is completed: the service refuses it there unless the caller is a
   * super admin, as the Fighter's hand (`registrations/:id/status`; Call 84).
   */
  @Patch('tournaments/:tournamentId/teams/:teamId/out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Take a team out of its Tournament, Withdrawn or Disqualified: its unfought Pool Matches are forfeited; outStatus null brings it back: what its status forfeited comes back (409 team_status_changed, team_out_switch, team_withdraw_bout_running, team_back_full, forfeit_rules_invalid; an Event over: super admin only)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'teamId', type: 'string', format: 'uuid' })
  async setOut(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body() dto: SetTeamOutDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await this.assertEditor(req, tournamentId);
    return this.status.setOut(tournamentId, teamId, dto, userId);
  }

  /** GET /api/v1/tournaments/:tournamentId/teams/draw-candidates */
  @Get('tournaments/:tournamentId/teams/draw-candidates')
  @ApiOperation({
    summary:
      'The Persons of the Event on no team of the Tournament, for Team draw: rated in the weapon asked (else the Tournament weapon) from high to low, then by name (409 entrant_kind_mismatch)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async drawCandidates(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query() query: DrawCandidatesQueryDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertTournamentMember(this.authz, tournamentId, userId);
    return this.drawing.drawCandidates(tournamentId, query.weapon);
  }

  /** POST /api/v1/tournaments/:tournamentId/teams/draw */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/teams/draw')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Draw new teams from the people ticked, in a snake over the order sent or at random; all or none (400 team_size_required, team_draw_too_few; 409 team_draw_drawn, team_draw_full, team_member_elsewhere, team_name_taken, entrant_kind_mismatch)',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async draw(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: DrawTeamsDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await this.assertEditor(req, tournamentId);
    return this.drawing.draw(tournamentId, dto, userId);
  }

  /** POST /api/v1/tournaments/:tournamentId/teams/refresh-ratings */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/teams/refresh-ratings')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Read every team member's rating again, before the draw (409 entrant_kind_mismatch, team_rules_unreadable, team_rule_no_rating, ratings_frozen_by_draw, hema_ratings_not_synced)",
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async refreshRatings(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertEditor(req, tournamentId);
    return this.composition.refreshRatings(tournamentId);
  }

  /** DELETE /api/v1/tournaments/:tournamentId/teams/:teamId */
  @BlockOnCompletedEvent()
  @Delete('tournaments/:tournamentId/teams/:teamId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a team (409 while a bout names it)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'teamId', type: 'string', format: 'uuid' })
  async remove(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertEditor(req, tournamentId);
    await this.teams.remove(tournamentId, teamId);
  }

  /** POST /api/v1/tournaments/:tournamentId/teams/:teamId/logo */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/teams/:teamId/logo')
  @HttpCode(HttpStatus.CREATED)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @ApiOperation({ summary: 'Upload a team logo (PNG, JPEG or WebP, 10 MB)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'teamId', type: 'string', format: 'uuid' })
  async uploadLogo(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertEditor(req, tournamentId);
    const upload = (await readUpload(req, EVENT_LOGO_UPLOAD)) ?? NO_UPLOAD;
    return this.teams.uploadLogo(tournamentId, teamId, upload);
  }
}
