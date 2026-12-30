import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ThrottleByStaffAccount } from '../../common/throttling/throttle-by-staff-account';
import {
  ADMIN_READ_THROTTLE,
  CATALOG_READ_THROTTLE,
  PUBLIC_LIVE_READ_THROTTLE,
} from '../../common/throttling/throttle-profiles';
import { buildClearCookieOptions, buildSessionCookieOptions } from '../../security/http-security';
import {
  canReadMatch,
  matchVisibility,
  publicReader,
} from '../../common/auth/competition-visibility';
import { OrganizationsService } from '../organizations/organizations.service';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { SupabaseService } from '../supabase/supabase.service';
import {
  CreateStaffAccountDto,
  ResetStaffPinDto,
  SetLiceScorerDto,
  SetStaffLicesDto,
  StaffCallDto,
  StaffHeartbeatDto,
  StaffLoginDto,
  UpdateStaffAccountDto,
} from './dto';
import { Public } from '../../common/auth/public.decorator';
import { STAFF_COOKIE_NAME, StaffService } from './staff.service';

@ApiTags('staff')
@Controller()
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly supabase: SupabaseService,
    // Value import, not `import type` — a type-only import erases the DI metadata.
    private readonly orgs: OrganizationsService,
  ) {}

  @Get('events/:eventId/staff-accounts')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List local event staff accounts' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async listAccounts(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.staff.listAccounts(eventId, userId);
  }

  @Post('events/:eventId/staff-accounts')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a local event staff account' })
  async createAccount(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreateStaffAccountDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.staff.createAccount(eventId, dto, userId);
  }

  @Patch('events/:eventId/staff-accounts/:staffAccountId')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update or disable a local event staff account' })
  async updateAccount(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('staffAccountId', ParseUUIDPipe) staffAccountId: string,
    @Body() dto: UpdateStaffAccountDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.staff.updateAccount(eventId, staffAccountId, dto, userId);
  }

  @Post('events/:eventId/staff-accounts/:staffAccountId/reset-pin')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Reset a local event staff PIN' })
  async resetPin(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('staffAccountId', ParseUUIDPipe) staffAccountId: string,
    @Body() dto: ResetStaffPinDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.staff.resetPin(eventId, staffAccountId, dto, userId);
  }

  @Put('events/:eventId/staff-accounts/:staffAccountId/lices')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Replace local event staff Lice assignments' })
  async setLices(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('staffAccountId', ParseUUIDPipe) staffAccountId: string,
    @Body() dto: SetStaffLicesDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    return this.staff.setLices(eventId, staffAccountId, dto, userId);
  }

  // Polled every 7s by every open Live board tab, and an event is run from
  // several at once (control desk, head ref, a phone in the hall). On the
  // global 120/min bucket three tabs behind one venue IP already sit at the
  // ceiling; ADMIN_READ_THROTTLE is the profile written for exactly this.
  @Get('events/:eventId/live-board')
  @Throttle(ADMIN_READ_THROTTLE)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Live control-room board: per-lice score + scorer + tablet health' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async liveBoard(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    return this.staff.getLiveBoard(req, eventId);
  }

  @Post('events/:eventId/live/attention/:staffAccountId/ack')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Acknowledge (clear) a scorer needs-attention flag from the Live board',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'staffAccountId', type: 'string', format: 'uuid' })
  async ackAttention(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('staffAccountId', ParseUUIDPipe) staffAccountId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.acknowledgeAttention(req, eventId, staffAccountId);
  }

  @Post('events/:eventId/live/decisions/:recordId/ack')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Acknowledge a winner decision: it leaves the Live board' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'recordId', type: 'string', format: 'uuid' })
  async ackDecision(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('recordId', ParseUUIDPipe) recordId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.acknowledgeDecision(req, eventId, recordId);
  }

  // No @Throttle: writes stay on the global limit, per the rule
  // throttle-profiles.ts states for itself.
  @Put('events/:eventId/live/lices/:liceId/scorer')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Set (or clear) the scorer on one piste from the Live board',
    description:
      'Replaces every assignment on the lice; returns the ids it removed so the caller can report them.',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'liceId', type: 'string', format: 'uuid' })
  @ApiBody({ type: SetLiceScorerDto })
  async setLiceScorer(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('liceId', ParseUUIDPipe) liceId: string,
    @Body() dto: SetLiceScorerDto,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.setLiceScorer(req, eventId, liceId, dto);
  }

  /**
   * The login page's event picker.
   *
   * Unauthenticated by necessity, not by oversight: staff usernames are unique
   * per EVENT (`idx_event_staff_accounts_event_username`), so there is nothing
   * to authenticate against until an event has been chosen. The response
   * projection is therefore the security boundary — see `StaffPickerEvent`.
   */
  @Public()
  @Get('staff-auth/events')
  @Throttle(CATALOG_READ_THROTTLE)
  @ApiOperation({
    summary: 'Events a volunteer can sign into, for the staff login picker',
    description:
      'Only events with at least one ACTIVE staff account, and only the six fields the picker renders. Unauthenticated: the event must be chosen before there is a username namespace to authenticate against.',
  })
  async pickerEvents() {
    return this.staff.listPickerEvents();
  }

  @Public()
  @Post('staff-auth/login')
  @HttpCode(HttpStatus.OK)
  // Keyed on (event, username), never req.ip — a venue shares one NAT address,
  // so an IP bucket would ban the hall while a distributed attacker stayed
  // under it. Without this the ceiling is the global 120/min ≈ 7,200 guesses
  // an hour, which is a week's work against a 6-digit PIN.
  @ThrottleByStaffAccount()
  @ApiOperation({ summary: 'Create a local event staff session' })
  async login(@Body() dto: StaffLoginDto, @Res({ passthrough: true }) reply: FastifyReply) {
    const result = await this.staff.login(dto);
    const cookieReply = reply as FastifyReply & {
      setCookie: (name: string, value: string, opts: Record<string, unknown>) => void;
    };
    cookieReply.setCookie(
      STAFF_COOKIE_NAME,
      result.token,
      buildSessionCookieOptions({ expires: result.expiresAt }),
    );
    return result.me;
  }

  // Logout is idempotent and reads no identity — it clears the cookie and
  // returns ok. 401ing someone for logging out when their session already
  // expired is user-hostile and would strand a stale scoring tablet on a
  // dead cookie. Mirrors auth/logout, which is public for the same reason.
  @Public()
  @Post('staff-auth/logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Clear the local event staff session' })
  async logout(@Res({ passthrough: true }) reply: FastifyReply) {
    const cookieReply = reply as FastifyReply & {
      clearCookie: (name: string, opts: Record<string, unknown>) => void;
    };
    cookieReply.clearCookie(STAFF_COOKIE_NAME, buildClearCookieOptions());
    return { ok: true };
  }

  @Get('staff-auth/me')
  @ApiOperation({ summary: 'Return the current local event staff session' })
  async me(@Req() req: FastifyRequest) {
    return this.staff.getMe(req);
  }

  @Get('staff/assigned-lices')
  @ApiOperation({ summary: 'List Lices assigned to the current local event staff session' })
  async assignedLices(@Req() req: FastifyRequest) {
    return this.staff.listAssignedLices(req);
  }

  @Post('staff/heartbeat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Report scoring-tablet sync health for the Live board' })
  async heartbeat(@Body() dto: StaffHeartbeatDto, @Req() req: FastifyRequest) {
    return this.staff.recordHeartbeat(req, dto);
  }

  @Post('staff/attention')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "A referee's call from the pad: raises Needs attention on the board" })
  async call(@Body() dto: StaffCallDto, @Req() req: FastifyRequest) {
    return this.staff.raiseAttention(req, dto);
  }

  @Get('staff/lices/:liceId/current-match')
  @ApiOperation({ summary: 'Get the current match for an assigned Lice' })
  async assignedCurrentMatch(
    @Param('liceId', ParseUUIDPipe) liceId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.getAssignedLiceCurrent(req, liceId);
  }

  @Get('staff/lices/:liceId/matches')
  @ApiOperation({ summary: 'All matches on an assigned Lice, in schedule order' })
  @ApiParam({ name: 'liceId', type: 'string', format: 'uuid' })
  async assignedLiceMatches(
    @Param('liceId', ParseUUIDPipe) liceId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.getAssignedLiceMatches(req, liceId);
  }

  @Get('staff/lices/:liceId/bouts')
  @ApiOperation({
    summary:
      'Every bout of an assigned Lice, each with its row and its summary, for the tablet to keep',
  })
  @ApiParam({ name: 'liceId', type: 'string', format: 'uuid' })
  async assignedLiceBouts(
    @Param('liceId', ParseUUIDPipe) liceId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.getAssignedLiceBouts(req, liceId);
  }

  // The piste screen's pool + bracket views. Staff-scoped rather than reusing
  // /tournaments/:id/* directly: those are for members of the tournament's club
  // (ruling 79), and a staff session is not one.
  @Get('staff/lices/:liceId/tournaments/:tournamentId/pools')
  @ApiOperation({ summary: 'Pools with matches for a tournament running on an assigned Lice' })
  @ApiParam({ name: 'liceId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async assignedLiceTournamentPools(
    @Param('liceId', ParseUUIDPipe) liceId: string,
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.getAssignedLiceTournamentPools(req, liceId, tournamentId);
  }

  @Get('staff/lices/:liceId/tournaments/:tournamentId/bracket')
  @ApiOperation({ summary: 'Bracket for a tournament running on an assigned Lice' })
  @ApiParam({ name: 'liceId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async assignedLiceTournamentBracket(
    @Param('liceId', ParseUUIDPipe) liceId: string,
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.getAssignedLiceTournamentBracket(req, liceId, tournamentId);
  }

  /**
   * The piste name arrives DECODED — Fastify's router percent-decodes a path
   * parameter itself. This used to decode it a second time, which is the same
   * defect the lookup behind it had: the name searched for was not the name in
   * the URL. A piste called `Piste%201` reached the service as `Piste 1` and
   * the screen showed the wrong board, and one called `100% Cotton` made
   * `decodeURIComponent` throw `URIError` — an unhandled 500 on a public route.
   */
  @Public()
  // Every piste screen of a venue shares one address, and a signed-in one on a
  // hidden board polls this every 5 s (ruling 92): ten pistes spent the global
  // 120/min limit.
  @Throttle(PUBLIC_LIVE_READ_THROTTLE)
  @Get('events/:eventSlug/lices/:liceName/current')
  @ApiOperation({ summary: 'Public current match and queue for a Lice' })
  async publicLiceCurrent(
    @Param('eventSlug') eventSlug: string,
    @Param('liceName') liceName: string,
    @Req() req: FastifyRequest,
  ) {
    return this.staff.getPublicLiceCurrent(eventSlug, liceName, publicReader(req));
  }

  @Public()
  @Get('matches/:id/display')
  @ApiOperation({ summary: 'Public read-only match display payload' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async publicMatchDisplay(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    // A hidden bout answers as an unknown one (rulings 81-83, 89).
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const reader = publicReader(req);
    const visibility = await matchVisibility(deps, id, reader);
    if (visibility === 'refused') throw new NotFoundException('Match not found');
    // The public live channel never carries a hidden bout: the screen polls it (ruling 92).
    const display = await this.staff.getPublicMatchDisplay(id, reader);
    return { ...display, hiddenFromPublic: visibility === 'hidden' };
  }

  @Public()
  @Get('matches/:id/neighbors')
  @ApiOperation({ summary: 'Public previous + next match on the same lice' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async matchNeighbors(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    // A hidden bout answers as an unknown one; its hidden neighbours are skipped (rulings 81-83).
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const reader = publicReader(req);
    if (!(await canReadMatch(deps, id, reader))) throw new NotFoundException('Match not found');
    return this.staff.getMatchNeighbors(id, reader);
  }
}
