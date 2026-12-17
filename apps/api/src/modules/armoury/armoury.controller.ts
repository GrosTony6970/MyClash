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
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { assertTournamentMember } from '../../common/auth/event-authz';
import { assertCanManageTournament } from '../../common/auth/registration-authz';
import { requireRequestUserId } from '../../common/auth/request-user';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ArmouryService } from './armoury.service';
import { RollDto, StartCallDto } from './dto/armoury.dto';

/**
 * The Armoury page's routes (rulings 1410, 1411; spec "Access"): the Teams page's two bars,
 * checked on the Tournament of the URL. Reading needs membership of the Event's organisation at any
 * role; starting a call and pressing need `editor`, and are refused once the Event is completed.
 */
@ApiTags('armoury')
@ApiBearerAuth()
@Controller()
export class ArmouryController {
  constructor(
    private readonly armoury: ArmouryService,
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
  ) {}

  private get authz() {
    return { supabase: this.supabase, orgs: this.organizations };
  }

  private async assertEditor(req: FastifyRequest, tournamentId: string): Promise<string> {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageTournament(this.authz, tournamentId, userId);
    return userId;
  }

  /** GET /api/v1/tournaments/:tournamentId/armoury */
  @Get('tournaments/:tournamentId/armoury')
  @ApiOperation({ summary: 'The Armoury of a team Tournament: its stock, its calls, its teams' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async view(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertTournamentMember(this.authz, tournamentId, userId);
    return this.armoury.view(tournamentId);
  }

  /** GET /api/v1/tournaments/:tournamentId/armoury/calls/:callId */
  @Get('tournaments/:tournamentId/armoury/calls/:callId')
  @ApiOperation({ summary: 'One Armoury call: its Fighters, its rolls, the rack' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'callId', type: 'string', format: 'uuid' })
  async call(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('callId', ParseUUIDPipe) callId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertTournamentMember(this.authz, tournamentId, userId);
    return this.armoury.callView(tournamentId, callId);
  }

  /** POST /api/v1/tournaments/:tournamentId/armoury/calls */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/armoury/calls')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Start an Armoury call over the bouts ticked' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async start(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: StartCallDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await this.assertEditor(req, tournamentId);
    return this.armoury.start(tournamentId, dto.matchIds, dto.replace ?? false, userId);
  }

  /** POST /api/v1/tournaments/:tournamentId/armoury/calls/:callId/rolls */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/armoury/calls/:callId/rolls')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'One press of an Armoury call: a roll, a typed result or a correction' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'callId', type: 'string', format: 'uuid' })
  async roll(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('callId', ParseUUIDPipe) callId: string,
    @Body() dto: RollDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await this.assertEditor(req, tournamentId);
    return this.armoury.press(tournamentId, callId, dto, userId);
  }

  /** POST /api/v1/tournaments/:tournamentId/armoury/calls/:callId/close */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/armoury/calls/:callId/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close an Armoury call ("Done"): its Fighters can still be corrected' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'callId', type: 'string', format: 'uuid' })
  async close(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Param('callId', ParseUUIDPipe) callId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertEditor(req, tournamentId);
    return this.armoury.close(tournamentId, callId);
  }
}
