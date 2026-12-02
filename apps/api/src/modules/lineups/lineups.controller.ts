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
import { Throttle } from '@nestjs/throttler';
import type { LineupRow } from '@myclash/types/lineups';
import type { FastifyRequest } from 'fastify';
import { canReadMatch, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { AllowOnArchivedEvent } from '../../common/event-readonly/allow-on-archived.decorator';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { OrganizationsService } from '../organizations/organizations.service';
import { StaffService } from '../staff/staff.service';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateLineupDto } from './dto/lineups.dto';
import { LineupsService } from './lineups.service';

/** Who is on the piste for each team of a Match, in the protest doors' style. */
@ApiTags('lineups')
@ApiBearerAuth()
@Controller()
export class LineupsController {
  constructor(
    private readonly lineups: LineupsService,
    private readonly supabase: SupabaseService,
    private readonly staff: StaffService,
    private readonly orgs: OrganizationsService,
  ) {}

  @Public()
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('matches/:id/lineups')
  @ApiOperation({ summary: 'List the line-ups of a match, voided ones included' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async listMatchLineups(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
  ): Promise<LineupRow[]> {
    // A hidden bout answers as an unknown one: no line-ups, as no protests (rulings 81-83, 89).
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadMatch(deps, id, publicReader(req)))) return [];
    return this.lineups.listMatchLineups(id);
  }

  @Post('matches/:id/lineups')
  @AllowOnArchivedEvent() // as a card (ruling 240): a saved line-up is answered
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Record who is on the piste for a team of a match' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async createLineup(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateLineupDto,
    @Req() req: FastifyRequest,
  ): Promise<LineupRow> {
    const actor = await this.staff.authorizeMatchScoring(req, id, 'leave-to-handler');
    return this.lineups.createLineup(id, dto, actor);
  }
}
