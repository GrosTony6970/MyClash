import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import type { RecapAnswer } from '@myclash/types/recap';
import { ApiCookieAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { requireRequestUserId } from '../../common/auth/request-user';
import { SupabaseService } from '../supabase/supabase.service';
import { RecapService } from './recap.service';

/** A signed-in person's own recap of an Event, from the personal space. Nobody can open another's (ruling 1908). */
@ApiTags('me')
@ApiCookieAuth('sb-access-token')
@Controller()
export class RecapController {
  constructor(
    private readonly recaps: RecapService,
    private readonly supabase: SupabaseService,
  ) {}

  @Get('me/events/:eventId/recap')
  @ApiOperation({ summary: 'The cards of what the current user did at an Event, once it is over' })
  @ApiParam({ name: 'eventId', format: 'uuid' })
  async recap(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ): Promise<RecapAnswer> {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.recaps.recapOf(userId, eventId, new Date());
  }
}
