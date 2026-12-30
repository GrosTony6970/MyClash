import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import { canReadMatch, publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { AllowOnArchivedEvent } from '../../common/event-readonly/allow-on-archived.decorator';
import { PUBLIC_LIVE_READ_THROTTLE } from '../../common/throttling/throttle-profiles';
import { OrganizationsService } from '../organizations/organizations.service';
import { StaffService } from '../staff/staff.service';
import { SupabaseService } from '../supabase/supabase.service';
import { CreateScoreCorrectionDto } from './dto/score-corrections.dto';
import { ScoreCorrectionsService } from './score-corrections.service';

/** A Match's score corrections, in the style of its cards' and protests' doors. */
@ApiTags('score-corrections')
@ApiBearerAuth()
@Controller()
export class ScoreCorrectionsController {
  constructor(
    private readonly corrections: ScoreCorrectionsService,
    private readonly supabase: SupabaseService,
    private readonly staff: StaffService,
    private readonly orgs: OrganizationsService,
  ) {}

  @Public()
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('matches/:id/score-corrections')
  @ApiOperation({ summary: 'List the score corrections of a match, voided ones included' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async list(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    // A hidden bout answers as an unknown one: no corrections, as no cards (rulings 81-83, 89).
    const deps = { supabase: this.supabase, orgs: this.orgs };
    if (!(await canReadMatch(deps, id, publicReader(req)))) return [];
    return this.corrections.list(id);
  }

  @Post('matches/:id/score-corrections')
  @AllowOnArchivedEvent() // as a card (ruling 240): a saved correction is answered
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add points to one side of a match, or take some, with no hit' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async create(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateScoreCorrectionDto,
    @Req() req: FastifyRequest,
  ) {
    const actor = await this.staff.authorizeMatchScoring(req, id, 'leave-to-handler');
    return this.corrections.create(id, dto, actor);
  }

  @Patch('match-score-corrections/:id/void')
  @AllowOnArchivedEvent() // as a card's void (ruling 222a)
  @ApiOperation({ summary: 'Void a score correction without deleting it' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async void(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const actor = await this.staff.authorizeEntryScoring(req, 'match_score_corrections', id);
    return this.corrections.void(id, actor);
  }
}
