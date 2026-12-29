import {
  BadRequestException,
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
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { mayReadContactFields } from '../../common/auth/contact-fields';
import { assertEventMember, assertTournamentMember } from '../../common/auth/event-authz';
import { assertCanManagePerson } from '../../common/auth/person-authz';
import {
  assertCanManageRegistration,
  assertCanManageTournament,
} from '../../common/auth/registration-authz';
import { requireRequestUserId } from '../../common/auth/request-user';
import { QueryValue, queryFlag, queryText } from '../../common/query-value';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { RegistrationsService } from './registrations.service';
import { AssignmentsService } from './assignments.service';
import {
  CreateRegistrationDto,
  ReorderWaitlistDto,
  UpdateRegistrationSeedDto,
  UpdateRegistrationStatusDto,
} from './dto/registrations.dto';

/**
 * A tournament's entries: who is registered, on the waitlist, checked in.
 *
 * The persons routes' two bars: reading needs membership of the Event's
 * organisation at any role (the rows carry each entrant's email for an editor and above, ruling 1267);
 * changing needs `editor`; the database refuses a web delete (0238). A route addressed by a
 * tournament, a registration or a person checks the Event that row is on, never
 * an id the caller sends. Callers are the admin pages only.
 */
@ApiTags('registrations')
@ApiBearerAuth()
@Controller()
export class RegistrationsController {
  constructor(
    private readonly registrations: RegistrationsService,
    private readonly assignments: AssignmentsService,
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
  ) {}

  /** Deps in the shape `event-authz` takes. */
  private get authz() {
    return { supabase: this.supabase, orgs: this.organizations };
  }

  /**
   * GET /api/v1/events/:eventId/persons/:personId/assignments
   *
   * Checked on the PERSON's Event, which must be the one in the path: the
   * referee half of the report reads the person's rows in every Event.
   */
  @Get('events/:eventId/persons/:personId/assignments')
  @ApiOperation({
    summary:
      'Where is this person assigned in this event? Used by the participant-delete modal to surface pool/bracket/match conflicts before force-delete.',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async getAssignments(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
    @Query('tournamentId', QueryValue(queryText(200))) tournamentId?: string,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    if ((await assertCanManagePerson(this.authz, personId, userId, 'read_only')) !== eventId) {
      throw new BadRequestException(`Person ${personId} is not on the roster of event ${eventId}`);
    }
    return this.assignments.getEventAssignments(eventId, personId, tournamentId);
  }

  /** GET /api/v1/tournaments/:tournamentId/registrations */
  @Get('tournaments/:tournamentId/registrations')
  @ApiOperation({ summary: 'List registrations for a tournament' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async list(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    const role = await assertTournamentMember(this.authz, tournamentId, userId);
    const contact = await mayReadContactFields(this.supabase, role, userId);
    return this.registrations.list(tournamentId, contact);
  }

  /** GET /api/v1/events/:eventId/registrations */
  @Get('events/:eventId/registrations')
  @ApiOperation({ summary: 'List every registration across all tournaments under an event' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async listForEvent(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    await assertEventMember(this.authz, eventId, await requireRequestUserId(req, this.supabase));
    return this.registrations.listForEvent(eventId);
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/registrations
   *
   * Refused once the Event is completed: nobody is entered after the end (ruling 1051).
   */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/registrations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a person to a tournament (bib auto-assigned if omitted)' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async create(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: CreateRegistrationDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageTournament(this.authz, tournamentId, userId);
    return this.registrations.create(tournamentId, dto);
  }

  /**
   * POST /api/v1/tournaments/:tournamentId/waitlist
   *
   * Slice 2: explicit waitlist add. Operator calls this after the regular
   * create returned 409 reason='tournament_full'. Inserts at the next
   * waitlist_position; returns 409 reason='waitlist_full' when capped. Refused once the Event is
   * completed, as the entry itself (ruling 1051).
   */
  @BlockOnCompletedEvent()
  @Post('tournaments/:tournamentId/waitlist')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a person to the tournament waitlist' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async addToWaitlist(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: CreateRegistrationDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageTournament(this.authz, tournamentId, userId);
    return this.registrations.addToWaitlist(tournamentId, dto);
  }

  // (`POST tournaments/:tournamentId/registrations/import` was removed —
  // superseded by the persons importer, `events/:eventId/persons/import`,
  // which is what the CSV-import UI calls.)

  /**
   * PATCH /api/v1/registrations/:id/status
   * The organiser's hand, by the transitions table: check-in, a withdrawal and its undo.
   */
  @Patch('registrations/:id/status')
  @ApiOperation({ summary: 'Update registration status (enforces valid transitions)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRegistrationStatusDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageRegistration(this.authz, id, userId);
    return this.registrations.updateStatus(id, dto.status, userId);
  }

  /**
   * PATCH /api/v1/registrations/:id/seed
   * Could be set at the entry alone: a mistake meant taking the Fighter out and in again.
   */
  @Patch('registrations/:id/seed')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Set or clear a Fighter's seed in the tournament (null clears it)" })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async updateSeed(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRegistrationSeedDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageRegistration(this.authz, id, userId);
    await this.registrations.updateSeed(id, dto.seed);
  }

  /**
   * POST /api/v1/registrations/:id/promote
   *
   * Slice 3b: promote any waitlist entry directly to registered. Capacity
   * stays enforced — pass ?force=true to override.
   */
  @Post('registrations/:id/promote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Promote a waitlist entry to registered (?force=true to override cap)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async promote(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
    @Query('force', QueryValue(queryFlag)) forceParam?: string,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageRegistration(this.authz, id, userId);
    const force = forceParam === 'true';
    await this.registrations.promoteFromWaitlist(id, force, userId);
    return { promoted: true };
  }

  /**
   * PATCH /api/v1/tournaments/:tournamentId/waitlist/reorder
   *
   * Slice 3c: rewrite the waitlist order in one bulk call. The service refuses
   * an id that is not on this tournament's waitlist.
   */
  @Patch('tournaments/:tournamentId/waitlist/reorder')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Bulk reorder the tournament waitlist' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async reorderWaitlist(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Body() dto: ReorderWaitlistDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageTournament(this.authz, tournamentId, userId);
    await this.registrations.reorderWaitlist(tournamentId, dto.orderedRegistrationIds);
  }

  /** DELETE /api/v1/registrations/:id */
  @Delete('registrations/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a registration' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async delete(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    await assertCanManageRegistration(
      this.authz,
      id,
      await requireRequestUserId(req, this.supabase),
    );
    await this.registrations.delete(id);
  }

  /**
   * POST /api/v1/registrations/:id/force-delete
   *
   * Force-delete a single registration after the FE has confirmed the
   * usage modal. Refuses with 409 if any blocking match exists for the
   * person in this tournament (running/paused/completed/forfeit/
   * disqualified). Otherwise deletes the unplayed matches that
   * reference this registration, then deletes the registration.
   */
  @Post('registrations/:id/force-delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Force-delete a registration and its unplayed matches; 409 if any blocking match exists',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async forceDelete(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    await assertCanManageRegistration(
      this.authz,
      id,
      await requireRequestUserId(req, this.supabase),
    );
    await this.assignments.forceDeleteRegistration(id);
  }
}
