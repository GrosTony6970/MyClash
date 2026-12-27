/**
 * me.controller.ts
 *
 * Personal-space cross-event endpoints for the redesigned /me:
 *   GET /api/v1/me/events           — events the current user is involved in
 *   GET /api/v1/me/upcoming         — next N fights + referee slots across all events
 *   GET /api/v1/me/leagues          — published leagues the user is ranked in
 *   GET /api/v1/me/workshop-history — attended workshops grouped by event
 *
 * Auth: resolves the claimed user from the Supabase access token (Bearer header
 * or `sb-access-token` cookie), mirroring the other authenticated /me routes.
 */

import { Controller, Get, Query, Req, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import type { PublicReader } from '../../common/auth/competition-visibility';
import { getStaffSession } from '../../common/auth/identity';
import { QueryValue, queryWholeNumber } from '../../common/query-value';
import { SupabaseService } from '../supabase/supabase.service';
import { UpcomingResponseDto } from './dto/upcoming-response.dto';
import { RecapPartsService } from '../recap/recap-parts.service';
import { withOwnPhotos } from './me-event-photos';
import { withRecapReady } from './me-event-recap';
import { MeEventsService, type UpcomingAnswer } from './me-events.service';

async function resolveUserId(req: FastifyRequest, supabase: SupabaseService): Promise<string> {
  const authHeader = req.headers['authorization'];
  const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : cookies?.['sb-access-token'];
  if (!token) throw new UnauthorizedException('Authentication required');
  const user = await supabase.getAuthUser(token);
  if (!user) throw new UnauthorizedException('Invalid session');
  return user.id;
}

/**
 * The signed-in caller as the draft bar reads her (ruling 164): her checked login, and the
 * request's staff cookie, which makes her an insider of that one Event while it is active.
 */
async function resolveReader(
  req: FastifyRequest,
  supabase: SupabaseService,
): Promise<PublicReader> {
  return { userId: await resolveUserId(req, supabase), staff: getStaffSession(req) };
}

@ApiTags('me')
@ApiBearerAuth()
@Controller('me')
export class MeController {
  constructor(
    private readonly me: MeEventsService,
    private readonly supabase: SupabaseService,
    private readonly recap: RecapPartsService,
  ) {}

  @Get('events')
  @ApiOperation({
    summary: 'List the events the current user is involved in (competitor / referee / workshops)',
  })
  async events(@Req() req: FastifyRequest) {
    const reader = await resolveReader(req, this.supabase);
    const now = new Date();
    // Each Event also says whether she has photos there, for the Photos tab (slice 6), and whether
    // her recap is ready, for the Recap tab (ruling 1907).
    const events = await withOwnPhotos(
      this.supabase,
      await this.me.listMyEvents(reader),
      reader.userId,
      now,
    );
    return withRecapReady(this.recap, events, reader.userId, now);
  }

  @Get('upcoming')
  @ApiOperation({ summary: "Next N fights + referee slots across all the user's events" })
  @ApiOkResponse({ type: UpcomingResponseDto })
  async upcoming(
    @Req() req: FastifyRequest,
    @Query('limit', QueryValue(queryWholeNumber)) limit?: string,
  ): Promise<UpcomingAnswer> {
    const reader = await resolveReader(req, this.supabase);
    const parsed = Number.parseInt(limit ?? '5', 10);
    const n = Math.min(20, Math.max(1, Number.isFinite(parsed) ? parsed : 5));
    return this.me.getUpcoming(reader, n);
  }

  @Get('leagues')
  @ApiOperation({
    summary: 'Published leagues the current user is ranked in (with their standings)',
  })
  async leagues(@Req() req: FastifyRequest) {
    const userId = await resolveUserId(req, this.supabase);
    return this.me.listMyLeagues(userId);
  }

  @Get('workshop-history')
  @ApiOperation({
    summary: 'Workshops the current user has attended (confirmed/intent), grouped by event',
  })
  async workshopHistory(@Req() req: FastifyRequest) {
    const userId = await resolveUserId(req, this.supabase);
    return { events: await this.me.getMyWorkshopHistory(userId) };
  }

  @Get('instructor-workshops')
  @ApiOperation({
    summary: 'Workshops the current user teaches, grouped by event, with roster counts',
  })
  async instructorWorkshops(@Req() req: FastifyRequest) {
    const userId = await resolveUserId(req, this.supabase);
    return { events: await this.me.getInstructorWorkshops(userId) };
  }
}
