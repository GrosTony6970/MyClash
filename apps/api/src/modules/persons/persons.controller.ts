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
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { mayReadContactFields } from '../../common/auth/contact-fields';
import { assertCanManageEvent, assertEventMember } from '../../common/auth/event-authz';
import { assertCanManagePerson, assertPersonEventMember } from '../../common/auth/person-authz';
import { requireRequestUserId } from '../../common/auth/request-user';
import { QueryValue, queryFlag, queryText } from '../../common/query-value';
import { OrganizationsService } from '../organizations/organizations.service';
import { AllowOnArchivedEvent } from '../../common/event-readonly/allow-on-archived.decorator';
import { SupabaseService } from '../supabase/supabase.service';
import { readUploadParts, type UploadLimit } from '../../common/read-upload';
import { ImportEntriesService } from './import-entries.service';
import { PersonsService } from './persons.service';
import { noFilePreview, noFileReport } from './import-no-file';
import { AssignmentsService } from '../registrations/assignments.service';
import { CreatePersonDto, parseImportDecisions, UpdatePersonDto } from './dto/persons.dto';

/** A roster CSV, read with its `decisions` field (operator ruling, 2026-10-30: 10 MB). */
export const ROSTER_IMPORT_UPLOAD: UploadLimit = {
  maxBytes: 10 * 1024 * 1024,
  tooLarge: 'Roster import file exceeds the 10 MB size limit.',
};

/**
 * An Event's roster: emails, dates of birth, notes.
 *
 * AUTHORIZATION IS PER ROUTE. Until 2026-09-18 no route here had any: with the
 * guard in shadow mode a caller with no token read, edited and force-deleted any
 * person, and the import preview answered an uploaded name with that person's
 * email from any organisation's Event. Create and import resolved the caller only
 * to stamp `created_by_user_id`.
 *
 * Two bars, the referee board's: reading needs membership at any role, changing
 * needs `editor`. What a reader sees is by role too: below `editor`, names and Clubs, not the
 * contact fields (rulings 1259, 1267, `mayReadContactFields`). The preview is a change — the first step of an import, and it
 * names people from any organisation's roster (their email masked). A route
 * addressed by person id checks the Event the PERSON is on, never an id the caller
 * sends. Every check runs before any upload is read.
 *
 * Deleting is `editor` too, although RLS `persons_delete` asked `admin` (dropped by 0247): the
 * operator's ruling (2026-09-18), not an oversight.
 */
@ApiTags('persons')
@ApiBearerAuth()
@Controller()
export class PersonsController {
  constructor(
    private readonly persons: PersonsService,
    private readonly supabase: SupabaseService,
    private readonly assignments: AssignmentsService,
    private readonly organizations: OrganizationsService,
    private readonly entries: ImportEntriesService,
  ) {}

  /** Deps in the shape `event-authz` takes. */
  private get authz() {
    return { supabase: this.supabase, orgs: this.organizations };
  }

  /**
   * GET /api/v1/events/:eventId/persons
   * List all persons for an event (any member of its organisation).
   */
  @Get('events/:eventId/persons')
  @ApiOperation({ summary: 'List persons for an event' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Person list' })
  async list(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    const role = await assertEventMember(this.authz, eventId, userId);
    const contact = await mayReadContactFields(this.supabase, role, userId);
    return this.persons.listPersons(eventId, contact);
  }

  /**
   * POST /api/v1/events/:eventId/persons
   * Manually create a person (organizer only).
   */
  @Post('events/:eventId/persons')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a person manually' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 201, description: 'Person created' })
  @ApiResponse({ status: 409, description: 'Email already exists in this event' })
  async create(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreatePersonDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageEvent(this.authz, eventId, userId);
    return this.persons.createPerson(eventId, dto, userId);
  }

  /**
   * POST /api/v1/events/:eventId/persons/import/preview
   * Dry-run CSV import — no DB writes.
   * Returns per-row resolution info including club matches and global person candidates.
   */
  @Post('events/:eventId/persons/import/preview')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Preview CSV import (dry run)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Preview report' })
  async previewImport(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManageEvent(this.authz, eventId, await requireRequestUserId(req, this.supabase));
    const { buffer } = await readUploadParts(req, ROSTER_IMPORT_UPLOAD);
    if (!buffer) return noFilePreview();
    return this.persons.previewImport(eventId, buffer, (cells) =>
      this.entries.unknownNames(eventId, cells),
    );
  }

  /**
   * POST /api/v1/events/:eventId/persons/import
   * CSV bulk import (organizer only).
   * Accepts multipart/form-data with a 'file' field (CSV) and optional 'decisions' JSON field.
   */
  @Post('events/:eventId/persons/import')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        decisions: { type: 'string', description: 'JSON array of ImportDecision' },
        tournamentId: {
          type: 'string',
          format: 'uuid',
          description:
            'Enter everybody of the file there; read only when it has no Tournament column',
        },
      },
    },
  })
  @ApiOperation({ summary: 'Import persons from CSV' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Import report' })
  async importCsv(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageEvent(this.authz, eventId, userId);
    const { buffer, fields } = await readUploadParts(req, ROSTER_IMPORT_UPLOAD);

    if (!buffer) return noFileReport();

    const decisions = fields['decisions'] ? parseImportDecisions(fields['decisions']) : [];
    const chosen = fields['tournamentId'] || null;
    // Refused before a row is written, not after the roster is.
    if (chosen) await this.entries.assertMayEnter(eventId, chosen);
    return this.persons.importCsv(eventId, buffer, userId, decisions, (people, byColumn) =>
      this.entries.enter(eventId, people, byColumn ? null : chosen),
    );
  }

  /**
   * GET /api/v1/persons/:id
   * Get a single person (any member of their Event's organisation).
   */
  @Get('persons/:id')
  @ApiOperation({ summary: 'Get a person by ID' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Person detail' })
  @ApiResponse({ status: 404, description: 'Not found' })
  async getOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    const role = await assertPersonEventMember(this.authz, id, userId);
    return this.persons.getPerson(id, await mayReadContactFields(this.supabase, role, userId));
  }

  /**
   * PATCH /api/v1/persons/:id
   * Update a person (organizer only).
   */
  @Patch('persons/:id')
  @AllowOnArchivedEvent() // ruling 222b: the roster is still corrected
  @ApiOperation({ summary: 'Update a person' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Updated person' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePersonDto,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManagePerson(this.authz, id, await requireRequestUserId(req, this.supabase));
    return this.persons.updatePerson(id, dto);
  }

  /**
   * DELETE /api/v1/persons/:id
   *
   * No query params → legacy behaviour: refuses if the person has any
   * registrations.
   *
   * `?force=true&eventId=…` → force-purge from the named event:
   * removes their registrations + scheduled matches + referee
   * assignments, then deletes the person. Refuses with 409 if any
   * match in that event has status running/paused/completed/forfeit/
   * disqualified. The named event must be the person's own: the purge probes
   * that event's bouts, then deletes the person wherever they are.
   */
  @Delete('persons/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Delete a person. `?force=true&eventId=…` force-purges them from that event (409 on blocking matches).',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({
    status: 400,
    description: "Has registrations — cannot delete; or eventId is not the person's event",
  })
  @ApiResponse({
    status: 409,
    description:
      'Has blocking matches, force-purge refused; or is on a team (person_in_team) or was on one when one of its bouts was played or due (person_fought_for_team), plain delete refused',
  })
  async delete(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
    @Query('force', QueryValue(queryFlag)) force?: string,
    @Query('eventId', QueryValue(queryText(200))) eventId?: string,
  ) {
    const personEventId = await assertCanManagePerson(
      this.authz,
      id,
      await requireRequestUserId(req, this.supabase),
    );
    if (force === 'true') {
      if (!eventId) {
        throw new BadRequestException('force=true requires eventId');
      }
      if (eventId !== personEventId) {
        throw new BadRequestException(`Person ${id} is not on the roster of event ${eventId}`);
      }
      await this.assignments.forceDeletePersonInEvent(id, eventId);
      return;
    }
    await this.persons.deletePerson(id, personEventId);
  }
}
