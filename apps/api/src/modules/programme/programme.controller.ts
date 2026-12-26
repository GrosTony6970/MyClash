import { Public } from '../../common/auth/public.decorator';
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
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { ProgrammeService } from './programme.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ScheduleChangesService } from '../schedule/changes/schedule-changes.service';
import { publicReader } from '../../common/auth/competition-visibility';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import {
  CreateBlockDto,
  DelayDayDto,
  GenerateProgrammeDto,
  MoveBlockDto,
  ProgrammeConfigDto,
  ResizeBlockDto,
  SaveProgrammeDto,
  ScheduleGroupDto,
  UpdateBlockLabelDto,
} from './dto/programme.dto';

/**
 * `@Public()` is METHOD-level on `listBlocks`, never on the class. The public
 * event site reads the programme logged out, so a class-level guard here would
 * take that read down along with every write.
 *
 * Those ten had no authorization of any kind — including
 * `DELETE /programme/full`, which unschedules every match in the event. The
 * service asserts the caller's org role now; since every query runs as the
 * BYPASSRLS service role, that assertion is the whole boundary.
 */
@ApiTags('programme')
@Controller()
export class ProgrammeController {
  constructor(
    private readonly programme: ProgrammeService,
    private readonly supabase: SupabaseService,
    private readonly changes: ScheduleChangesService,
  ) {}

  private callerOf(req: FastifyRequest): Promise<string> {
    return resolveRequestUserId(req, this.supabase);
  }

  /** GET /api/v1/events/:eventId/programme */
  @Public()
  @Get('events/:eventId/programme')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List all programme blocks for an event' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  listBlocks(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    return this.programme.listBlocks(eventId, publicReader(req));
  }

  /**
   * GET /api/v1/events/:eventId/programme/planner/blocks
   *
   * Not public, nor its sheet below (ruling 166b): the planner saves what it reads whole, so it
   * reads as the organiser. An expired login is a 401 here, never a stranger's view.
   */
  @Get('events/:eventId/programme/planner/blocks')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "The programme planner's blocks, every one, draft Tournaments included (a member of the Event's club only)",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async getPlannerBlocks(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.programme.getPlannerBlocks(eventId, await this.callerOf(req));
  }

  /** GET /api/v1/events/:eventId/programme/planner/sheet */
  @Get('events/:eventId/programme/planner/sheet')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "The programme planner's sheet whole and the Event's Tournaments, draft ones included (a member of the Event's club only)",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async getPlannerSheet(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.programme.getPlannerSheet(eventId, await this.callerOf(req));
  }

  /** PUT /api/v1/events/:eventId/programme */
  @Put('events/:eventId/programme')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Replace all programme blocks for an event (bulk save)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async saveBlocks(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: SaveProgrammeDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'save_programme', gesture }, () =>
      this.programme.saveBlocks(eventId, dto, userId),
    );
  }

  /** POST /api/v1/events/:eventId/programme/suggest */
  @Post('events/:eventId/programme/suggest')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Auto-generate a suggested programme (does not persist)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async suggest(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: ProgrammeConfigDto,
    @Req() req: FastifyRequest,
  ) {
    return this.programme.suggest(eventId, dto, await this.callerOf(req));
  }

  /**
   * GET /api/v1/events/:eventId/programme/config
   *
   * Public like the list above (ruling 85): the service applies the Event's
   * visibility gate, so anyone who can see the Event may read the sheet (ADR-018).
   */
  @Public()
  @Get('events/:eventId/programme/config')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Read the Event's planner sheet: day bounds, bout lengths per Event and per Tournament, and block durations. The defaults when none was saved.",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  getConfig(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    return this.programme.getConfig(eventId, publicReader(req));
  }

  /** PUT /api/v1/events/:eventId/programme/config */
  @BlockOnCompletedEvent()
  @Put('events/:eventId/programme/config')
  @ApiBearerAuth()
  @ApiOperation({ summary: "Replace the Event's planner sheet (the organiser's team only)" })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async putConfig(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: ProgrammeConfigDto,
    @Req() req: FastifyRequest,
  ) {
    return this.programme.putConfig(eventId, dto, await this.callerOf(req));
  }

  /** POST /api/v1/events/:eventId/programme/generate */
  @BlockOnCompletedEvent()
  @Post('events/:eventId/programme/generate')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Generate the match schedule from the saved blocks. Optional dayIndices scopes generation to those days only.',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async generate(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
    @Body() dto: GenerateProgrammeDto,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'generate', gesture }, () =>
      this.programme.generate(eventId, dto, userId),
    );
  }

  /** POST /api/v1/events/:eventId/programme/blocks */
  @Post('events/:eventId/programme/blocks')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Create a single programme block (admin / break bar). Appends one row at the next sort_order on its day — used by the grid add-break + undo-after-delete paths.',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async createBlock(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreateBlockDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'add_bar', gesture }, () =>
      this.programme.createBlock(eventId, dto, userId),
    );
  }

  /** PATCH /api/v1/events/:eventId/programme/blocks/:blockId/move */
  @Patch('events/:eventId/programme/blocks/:blockId/move')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Move a fixed programme block to a new start time; cascade-shifts every match scheduled at or after the old start on the same day by the same Δ',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'blockId', type: 'string', format: 'uuid' })
  async moveBlock(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Body() dto: MoveBlockDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'edit_bar', gesture }, () =>
      this.programme.moveBlock(eventId, blockId, dto, userId),
    );
  }

  /** POST /api/v1/events/:eventId/programme/delay */
  @Post('events/:eventId/programme/delay')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Push the rest of one event day back by N minutes: every programme bar and every not-yet-started match starting at or after fromTime shifts together. Refused with a 400 if any of them would cross midnight',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async delayDay(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: DelayDayDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'delay', gesture }, () =>
      this.programme.delayDay(eventId, dto, userId),
    );
  }

  /** PATCH /api/v1/events/:eventId/programme/blocks/:blockId/resize */
  @Patch('events/:eventId/programme/blocks/:blockId/resize')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Resize a programme block by changing its end_time. The block's start_time stays put — only the duration changes. Validates newEndTime > startTime.",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'blockId', type: 'string', format: 'uuid' })
  async resizeBlock(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Body() dto: ResizeBlockDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'edit_bar', gesture }, () =>
      this.programme.resizeBlock(eventId, blockId, dto, userId),
    );
  }

  /** POST /api/v1/events/:eventId/programme/schedule-group */
  @Post('events/:eventId/programme/schedule-group')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Re-fan a group of matches (a pool or a bracket sub-tree) across the given lices from a start time, branch-aware for brackets, appending after existing occupants.',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async scheduleGroup(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: ScheduleGroupDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'group', gesture }, () =>
      this.programme.scheduleGroup(eventId, dto, userId),
    );
  }

  /** PATCH /api/v1/events/:eventId/programme/blocks/:blockId */
  @Patch('events/:eventId/programme/blocks/:blockId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Rename a single programme block (admin / break / workshop bar)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'blockId', type: 'string', format: 'uuid' })
  async updateBlockLabel(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Body() dto: UpdateBlockLabelDto,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'edit_bar', gesture }, () =>
      this.programme.updateBlockLabel(eventId, blockId, dto, userId),
    );
  }

  /** DELETE /api/v1/events/:eventId/programme/blocks/:blockId */
  @BlockOnCompletedEvent()
  @Delete('events/:eventId/programme/blocks/:blockId')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete a single programme block. Every Match keeps its Lice and its time.',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'blockId', type: 'string', format: 'uuid' })
  async deleteBlock(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'delete_bar', gesture }, () =>
      this.programme.deleteBlock(eventId, blockId, userId),
    );
  }

  /** DELETE /api/v1/events/:eventId/programme/full */
  @BlockOnCompletedEvent()
  @Delete('events/:eventId/programme/full')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Reset the schedule: delete every programme block AND null scheduled_at + lice_id on every match in the event that has not started',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async resetAll(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
    @Query('gesture', new ParseUUIDPipe({ optional: true })) gesture?: string,
  ) {
    const userId = await this.callerOf(req);
    return this.changes.record({ eventId, userId, kind: 'reset', gesture }, () =>
      this.programme.resetAll(eventId, userId),
    );
  }
}
