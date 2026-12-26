import {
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
import { resolveRequestUserId } from '../../../common/auth/request-user';
import { SupabaseService } from '../../supabase/supabase.service';
import { ScheduleUndoService } from './schedule-undo.service';

/**
 * Undo and Redo of the schedule board. The browser sends the id of a change, never a position: the
 * server puts back only what it stored. The boundary is in the service: a member of the Event's club
 * reads their own list, and an editor presses a button. On a completed Event the
 * service closes what is closed there: Generate, Reset and the delete of a bar.
 */
@ApiTags('schedule')
@Controller()
export class ScheduleChangesController {
  constructor(
    private readonly undoService: ScheduleUndoService,
    private readonly supabase: SupabaseService,
  ) {}

  /** GET /api/v1/events/:eventId/schedule/changes */
  @Get('events/:eventId/schedule/changes')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "The caller's own last change of the plan, which Undo takes back, and the last one undone, which Redo does again.",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async listChanges(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    return this.undoService.list(eventId, await resolveRequestUserId(req, this.supabase));
  }

  /** POST /api/v1/events/:eventId/schedule/changes/:changeId/undo */
  @Post('events/:eventId/schedule/changes/:changeId/undo')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      "Put one of the caller's own changes of the plan back, whole. A bout that has started stays; nothing is written when somebody changed one of its rows since.",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'changeId', type: 'string', format: 'uuid' })
  async undoChange(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.undoService.press({ eventId, changeId, userId, redo: false });
  }

  /** POST /api/v1/events/:eventId/schedule/changes/:changeId/redo */
  @Post('events/:eventId/schedule/changes/:changeId/redo')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Do one of the caller's own undone changes of the plan again, whole.",
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'changeId', type: 'string', format: 'uuid' })
  async redoChange(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('changeId', ParseUUIDPipe) changeId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.undoService.press({ eventId, changeId, userId, redo: true });
  }
}
