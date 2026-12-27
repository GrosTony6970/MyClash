/**
 * workshops.controller.ts — T-801 + T-802
 *
 * All workshop endpoints from ARCHITECTURE.md §14.
 *
 * Authorization: write endpoints resolve the caller via `getUserId`
 * and the service asserts the org role (`workshop_lead`+), mirroring
 * the events controller convention. The organiser reads need any member of
 * the Event's organisation (operator ruling 75); the public site reads
 * through the slug routes below.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseBoolPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { SLUG_PATTERN } from '@myclash/types';
import type { FastifyRequest } from 'fastify';
import { ParticipantIdentityService } from '../auth/participant-identity.service';
import { BroadcastNotificationsService } from '../notifications/broadcast-notifications.service';
import { SupabaseService } from '../supabase/supabase.service';
import { EnrollmentService } from './enrollment.service';
import { FeedbackService } from './feedback.service';
import { publicReader } from '../../common/auth/competition-visibility';
import { Public } from '../../common/auth/public.decorator';
import { AllowOnArchivedEvent } from '../../common/event-readonly/allow-on-archived.decorator';
import { requireRequestUserId } from '../../common/auth/request-user';
import { QueryValue, queryFlag, queryText } from '../../common/query-value';
import { NO_UPLOAD, readUpload } from '../../common/read-upload';
import { WORKSHOP_LOGO_UPLOAD } from './workshop-assets';
import { PREREQUISITES_MAX, SHORT_DESCRIPTION_MAX } from './workshop-text';
import { isSessionCancelled, sessionCancelledRefusal } from './session-cancelled';
import { tickByHand } from './workshop-check-in';
import { WorkshopsService } from './workshops.service';

const WORKSHOP_STATUSES = ['draft', 'published', 'running', 'completed'] as const;

async function getUserId(req: FastifyRequest, supabase: SupabaseService): Promise<string> {
  const authHeader = req.headers['authorization'];
  const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : cookies?.['sb-access-token'];
  if (!token) return 'anonymous';
  const user = await supabase.getAuthUser(token);
  return user?.id ?? 'anonymous';
}

// ── DTOs ──────────────────────────────────────────────────────────────────────

const createWorkshopSchema = z
  .object({
    // The Workshop's link name, fixed once created (finding E5: any text was taken).
    slug: z.string().regex(SLUG_PATTERN, 'Slug must be lowercase letters, digits, and hyphens'),
    title: z.string(),
    // A line on the catalogue card, and what a learner should know or bring (ruling 557).
    shortDescription: z.string().max(SHORT_DESCRIPTION_MAX).nullish(),
    prerequisites: z.string().max(PREREQUISITES_MAX).nullish(),
    descriptionMd: z.string().nullish(),
    category: z.string().nullish(),
    level: z.string().nullish(),
    weapon: z.string().nullish(),
    language: z.string().nullish(),
    capacity: z.number().int().min(1).nullish(),
    durationMinutes: z.number().int().min(1).nullish(),
    status: z.enum(WORKSHOP_STATUSES).nullish(),
    color: z.string().nullish(),
    venueId: z.uuid().nullish(),
    autoCheckIn: z.boolean().optional(),
    waitlistEnabled: z.boolean().optional(),
  })
  .strict();
class CreateWorkshopBody extends createZodDto(createWorkshopSchema) {}

const updateWorkshopSchema = z
  .object({
    title: z.string().optional(),
    // A line on the catalogue card, and what a learner should know or bring (ruling 557).
    shortDescription: z.string().max(SHORT_DESCRIPTION_MAX).nullish(),
    prerequisites: z.string().max(PREREQUISITES_MAX).nullish(),
    descriptionMd: z.string().nullish(),
    category: z.string().nullish(),
    level: z.string().nullish(),
    weapon: z.string().nullish(),
    language: z.string().nullish(),
    capacity: z.number().int().min(1).nullish(),
    durationMinutes: z.number().int().min(1).nullish(),
    status: z.enum(WORKSHOP_STATUSES).nullish(),
    color: z.string().nullish(),
    // Logo is set via POST /workshops/:id/logo; the update path only
    // carries it so the operator can clear it (send null).
    coverImageUrl: z.string().nullish(),
    venueId: z.uuid().nullish(),
    autoCheckIn: z.boolean().optional(),
    waitlistEnabled: z.boolean().optional(),
  })
  .strict();
class UpdateWorkshopBody extends createZodDto(updateWorkshopSchema) {}

// Instructor-scoped edit: only the fields an instructor may change (557 adds the two texts, 0280
// the waiting-list switch). `.nullish()` (= nullable + optional) lets the FE send null to clear a field.
const instructorUpdateWorkshopSchema = z
  .object({
    weapon: z.string().nullish(),
    descriptionMd: z.string().nullish(),
    level: z.string().nullish(),
    language: z.string().nullish(),
    shortDescription: z.string().max(SHORT_DESCRIPTION_MAX).nullish(),
    prerequisites: z.string().max(PREREQUISITES_MAX).nullish(),
    waitlistEnabled: z.boolean().optional(),
  })
  .strict();
class InstructorUpdateWorkshopBody extends createZodDto(instructorUpdateWorkshopSchema) {}

const notifyWorkshopSchema = z
  .object({
    title: z.string().min(1).max(120),
    body: z.string().min(1).max(1000),
    // One session's people (the organiser's roster, ruling 530); none = the whole Workshop.
    sessionId: z.uuid().optional(),
  })
  .strict();
class NotifyWorkshopBody extends createZodDto(notifyWorkshopSchema) {}

const submitFeedbackSchema = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(2000).nullish(),
  })
  .strict();
class SubmitFeedbackBody extends createZodDto(submitFeedbackSchema) {}

const createSessionSchema = z
  .object({
    startTime: z.iso.datetime(),
    endTime: z.iso.datetime(),
    location: z.string().optional(),
    status: z.enum(['scheduled', 'running', 'completed', 'cancelled']).optional(),
    venueId: z.uuid().nullish(),
    areaId: z.uuid().nullish(),
  })
  .strict();
class CreateSessionBody extends createZodDto(createSessionSchema) {}
// A move names only what it changes; a null venue or room clears it. A class of its own: a
// `Partial<CreateSessionBody>` parameter erases to `Object`, and nothing validated it.
class UpdateSessionBody extends createZodDto(createSessionSchema.partial()) {}

const checkInSchema = z.object({ present: z.boolean() }).strict();
class CheckInBody extends createZodDto(checkInSchema) {}

const addInstructorSchema = z.object({ globalPersonId: z.uuid() }).strict();
class AddInstructorBody extends createZodDto(addInstructorSchema) {}

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const createBreakSchema = z
  .object({
    dayIndex: z.number().int().min(0).optional(),
    startTime: z.string().regex(HHMM_RE),
    endTime: z.string().regex(HHMM_RE),
    label: z.string().nullish(),
    color: z.string().nullish(),
  })
  .strict();
class CreateBreakBody extends createZodDto(createBreakSchema) {}

const updateBreakSchema = z
  .object({
    dayIndex: z.number().int().min(0).optional(),
    startTime: z.string().regex(HHMM_RE).optional(),
    endTime: z.string().regex(HHMM_RE).optional(),
    label: z.string().nullish(),
    color: z.string().nullish(),
  })
  .strict();
class UpdateBreakBody extends createZodDto(updateBreakSchema) {}

// ── Controller ────────────────────────────────────────────────────────────────

@ApiTags('workshops')
@ApiBearerAuth()
@Controller()
export class WorkshopsController {
  constructor(
    private readonly workshops: WorkshopsService,
    private readonly enrollment: EnrollmentService,
    private readonly supabase: SupabaseService,
    private readonly broadcasts: BroadcastNotificationsService,
    private readonly feedback: FeedbackService,
    // Value import: a type-only import erases the metadata Nest resolves this by.
    private readonly identity: ParticipantIdentityService,
  ) {}

  // ── Workshops CRUD ────────────────────────────────────────────────────────────

  @Get('events/:eventId/workshops')
  @ApiOperation({ summary: 'List workshops for an event (org member)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async list(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.workshops.listWorkshops(eventId, userId);
  }

  @Post('events/:eventId/workshops')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a workshop (workshop_lead+)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async create(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreateWorkshopBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.createWorkshop(eventId, dto, userId);
  }

  @Get('workshops/:id')
  @ApiOperation({ summary: 'Get workshop detail (org member)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async getOne(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.workshops.getWorkshop(id, userId);
  }

  // ── Public reads (slug-based; a draft or test Event only for insiders) ──────

  @Public()
  @Get('events/:eventSlug/public-workshops')
  @ApiOperation({ summary: 'List public (published+) workshops for an event by slug' })
  @ApiParam({ name: 'eventSlug', type: 'string' })
  async listPublic(@Param('eventSlug') eventSlug: string, @Req() req: FastifyRequest) {
    return this.workshops.listPublicWorkshops(eventSlug, publicReader(req));
  }

  @Public()
  @Get('events/:eventSlug/public-workshop-breaks')
  @ApiOperation({ summary: 'List workshop break bars for an event by slug (no auth)' })
  @ApiParam({ name: 'eventSlug', type: 'string' })
  async listPublicBreaks(@Param('eventSlug') eventSlug: string, @Req() req: FastifyRequest) {
    // Distinct path from the organizer `events/:eventId/workshop-breaks` below:
    // that one pipes a UUID and would 400 on a slug.
    return this.workshops.listPublicWorkshopBreaks(eventSlug, publicReader(req));
  }

  @Public()
  @Get('workshops/slug/:slug')
  @ApiOperation({ summary: 'Get a public workshop by event slug + workshop slug' })
  @ApiParam({ name: 'slug', type: 'string' })
  async getPublicBySlug(
    @Param('slug') slug: string,
    @Query('eventSlug', QueryValue(queryText(200))) eventSlug: string,
    @Req() req: FastifyRequest,
  ) {
    // Stays @Public() — anonymous browsing is the norm here. The guard's reader
    // decides whether a draft Event's workshop is visible; the GoTrue identity
    // and the caller's roster row (a guest has one too) only set
    // `viewerIsInstructor` for the caller.
    return this.workshops.getPublicWorkshopBySlug(
      eventSlug,
      slug,
      publicReader(req),
      await getUserId(req, this.supabase),
      (eventId) => this.identity.resolvePersonId(req, eventId),
    );
  }

  @Patch('workshops/:id')
  @ApiOperation({ summary: 'Update workshop (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkshopBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    const workshop = await this.workshops.updateWorkshop(id, dto, userId);
    // The waiting list takes the new seats before anybody else books one (ruling 1864).
    if (dto.capacity !== undefined) await this.enrollment.giveNewSeats(id);
    return workshop;
  }

  @Delete('workshops/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Delete a workshop nobody is booked on (workshop_lead+). 409 WorkshopHasBookings while a seat, a waitlist place or an intent remains.',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.deleteWorkshop(id, userId);
  }

  @Patch('workshops/:id/instructor')
  @ApiOperation({
    summary:
      'Edit weapon/description/level/language/short description/prerequisites (workshop instructor or workshop_lead+)',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async instructorUpdate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InstructorUpdateWorkshopBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.updateWorkshopByInstructor(id, dto, userId);
  }

  @Post('workshops/:id/notify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Message the people booked in one session (sessionId) or in every session of a workshop; a cancelled session tells nobody, and a message to one answers 409 WorkshopSessionCancelled (workshop instructor or workshop_lead+)',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async notifyEnrollees(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NotifyWorkshopBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.assertCanManageWorkshopAsInstructorOrLead(id, userId);
    const { eventId, personIds } = await this.workshops.getWorkshopEnrolleeRecipients(
      id,
      dto.sessionId,
    );
    if (personIds.length === 0) return { id: null, recipientCount: 0 };
    return this.broadcasts.sendToEventPersons(eventId, userId, personIds, dto.title, dto.body);
  }

  // ── Workshop feedback (ratings) ─────────────────────────────────────────────────

  @Post('workshops/:id/feedback')
  @AllowOnArchivedEvent() // ruling 223: a rating outlives the Event
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit/update your rating for a workshop (enrolled + started)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async submitFeedback(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitFeedbackBody,
    @Req() req: FastifyRequest,
  ) {
    const personId = await this.resolvePersonIdForWorkshop(req, id);
    return this.feedback.submitFeedback(id, personId, dto.rating, dto.comment ?? null);
  }

  @Get('workshops/:id/my-feedback')
  @ApiOperation({ summary: 'Your existing rating for a workshop (prefill)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async myFeedback(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const personId = await this.resolvePersonIdForWorkshop(req, id);
    return this.feedback.getMyFeedback(id, personId);
  }

  @Get('workshops/:id/feedback')
  @ApiOperation({
    summary: 'Anonymous feedback for a workshop (workshop instructor or workshop_lead+)',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async workshopFeedback(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.assertCanManageWorkshopAsInstructorOrLead(id, userId);
    return this.feedback.getWorkshopFeedback(id);
  }

  /** POST /api/v1/workshops/:id/logo — square logo (workshop_lead+). */
  @Post('workshops/:id/logo')
  @HttpCode(HttpStatus.CREATED)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @ApiOperation({ summary: 'Upload workshop logo (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async uploadLogo(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    const upload = (await readUpload(req, WORKSHOP_LOGO_UPLOAD)) ?? NO_UPLOAD;
    return this.workshops.uploadLogo(id, userId, upload);
  }

  // ── Instructors ───────────────────────────────────────────────────────────────

  @Post('workshops/:id/instructors')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add instructor to workshop (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async addInstructor(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddInstructorBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.addInstructor(id, dto.globalPersonId, userId);
  }

  @Delete('workshops/:id/instructors/:globalPersonId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove instructor from workshop (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'globalPersonId', type: 'string', format: 'uuid' })
  async removeInstructor(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('globalPersonId', ParseUUIDPipe) globalPersonId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.removeInstructor(id, globalPersonId, userId);
  }

  // ── Event instructor roster (mirrors event referees) ───────────────────────────

  @Get('events/:eventId/instructors')
  @ApiOperation({ summary: 'List instructors tagged for an event' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async listInstructors(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.listEventInstructors(eventId, userId);
  }

  @Post('events/:eventId/instructors/:personId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Tag a person as an instructor for this event (workshop_lead+)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async tagInstructor(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.tagEventInstructor(eventId, personId, userId);
  }

  @Delete('events/:eventId/instructors/:personId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Untag a person as an instructor for this event (workshop_lead+)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async untagInstructor(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.untagEventInstructor(eventId, personId, userId);
  }

  // ── Workshop-only break blocks ──────────────────────────────────────────────────

  @Get('events/:eventId/workshop-breaks')
  @ApiOperation({ summary: 'List workshop-only break blocks for an event (org member)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async listBreaks(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    const userId = await requireRequestUserId(req, this.supabase);
    return this.workshops.listEventWorkshopBreaks(eventId, userId);
  }

  @Post('events/:eventId/workshop-breaks')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a workshop break block (workshop_lead+)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async createBreak(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: CreateBreakBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.createWorkshopBreak(eventId, dto, userId);
  }

  @Patch('workshop-breaks/:id')
  @ApiOperation({ summary: 'Update a workshop break block (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async updateBreak(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBreakBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.updateWorkshopBreak(id, dto, userId);
  }

  @Delete('workshop-breaks/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a workshop break block (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async deleteBreak(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.deleteWorkshopBreak(id, userId);
  }

  // ── Sessions ──────────────────────────────────────────────────────────────────

  @Post('workshops/:id/sessions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a workshop session (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async createSession(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSessionBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.createSession(id, dto, userId);
  }

  @Patch('workshop-sessions/:id')
  @ApiOperation({ summary: 'Update a workshop session (workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async updateSession(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSessionBody,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.updateSession(id, dto, userId);
  }

  @Delete('workshop-sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete one session of a workshop; its people are told first (workshop_lead+)',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async deleteSession(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await getUserId(req, this.supabase);
    await this.workshops.deleteSession(id, userId);
  }

  @Get('workshop-sessions/:id/roster')
  @ApiOperation({ summary: 'Get session roster (workshop instructor, or workshop_lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async getRoster(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const userId = await getUserId(req, this.supabase);
    return this.workshops.getSessionRoster(id, userId);
  }

  // ── Enrollment ────────────────────────────────────────────────────────────────

  @Post('workshop-sessions/:id/enroll')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Enroll in a session (authenticated). Waitlisted if full. `again=true` removes the caller’s own refusal first.',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'again', required: false, enum: ['true'] })
  async enroll(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
    @Query('again', QueryValue(queryFlag)) again?: string,
  ) {
    const personId = await this.resolvePersonId(req, id);
    return this.enrollment.enrollOwn(id, personId, again === 'true');
  }

  @Delete('workshop-sessions/:id/enroll')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel enrollment (authenticated)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: FastifyRequest) {
    const personId = await this.resolvePersonId(req, id);
    await this.enrollment.cancel(id, personId);
  }

  @Post('workshop-sessions/:id/enrollments/:personId')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Enroll a specified person into a session — organizer adds an attendee (workshop_lead+). Waitlisted if full.',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async enrollPerson(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.workshops.authorizeSession(id, await getUserId(req, this.supabase));
    return this.enrollment.enroll(id, personId);
  }

  @Delete('workshop-sessions/:id/enrollments/:personId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Remove a specified person from a session — organizer deletes the booking, and the person may book again (workshop_lead+). A freed seat goes to the top of the waitlist, unless the session is above its capacity.',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async removeBooking(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.workshops.authorizeSession(id, await getUserId(req, this.supabase));
    await this.enrollment.cancel(id, personId);
  }

  @Post('workshop-sessions/:id/promote/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Promote waitlisted person to confirmed (workshop_lead+). 409 workshop_session_full, with taken and capacity, when every seat is taken; overCapacity=true adds a seat.',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'userId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'overCapacity', required: false, enum: ['true'] })
  async promote(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Req() req: FastifyRequest,
    @Query('overCapacity', new ParseBoolPipe({ optional: true })) overCapacity?: boolean,
  ) {
    // userId here is personId (named userId in the API spec for consistency)
    await this.workshops.authorizeSession(id, await getUserId(req, this.supabase));
    await this.enrollment.promote(id, userId, overCapacity);
    return { ok: true };
  }

  @Post('workshop-sessions/:id/enrollments/:personId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Accept an enrollee — confirm a waitlisted/refused person (workshop instructor or workshop_lead+)',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async acceptEnrollee(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.workshops.assertCanManageSessionAsInstructorOrLead(
      id,
      await getUserId(req, this.supabase),
    );
    await this.enrollment.accept(id, personId);
    return { ok: true };
  }

  @Post('workshop-sessions/:id/enrollments/:personId/refuse')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Refuse an enrollee — soft-remove, blocks re-registration (workshop instructor or workshop_lead+)',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async refuseEnrollee(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.workshops.assertCanManageSessionAsInstructorOrLead(
      id,
      await getUserId(req, this.supabase),
    );
    await this.enrollment.refuse(id, personId);
    return { ok: true };
  }

  @Put('workshop-sessions/:id/enrollments/:personId/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Tick a person present in a session, or clear the tick (workshop instructor or workshop_lead+). Information only: the booking does not change.',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiParam({ name: 'personId', type: 'string', format: 'uuid' })
  async checkIn(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('personId', ParseUUIDPipe) personId: string,
    @Body() body: CheckInBody,
    @Req() req: FastifyRequest,
  ) {
    await this.workshops.assertCanManageSessionAsInstructorOrLead(
      id,
      await getUserId(req, this.supabase),
    );
    // A cancelled session's roster is read only (526). Read before the write: a cancel landing in
    // between leaves a tick on a cancelled session, shown greyed; harmless.
    if (await isSessionCancelled(this.supabase.service, id)) throw sessionCancelledRefusal();
    return tickByHand(this.supabase.service, id, personId, body.present);
  }

  // ── Private ───────────────────────────────────────────────────────────────────

  /**
   * The caller's person at the Event that owns this session. The Event comes
   * first so the answer is scoped to it: `persons` is event-scoped, and a guest
   * cookie names its own Event.
   */
  private async resolvePersonId(req: FastifyRequest, sessionId: string): Promise<string> {
    const eventId = await this.eventIdForSession(sessionId);
    if (!eventId) throw new NotFoundException(`Workshop session ${sessionId} not found`);
    return this.identity.requirePersonId(req, eventId);
  }

  /** Workshop-scoped variant (feedback is per-workshop, not per-session). */
  private async resolvePersonIdForWorkshop(
    req: FastifyRequest,
    workshopId: string,
  ): Promise<string> {
    const { data, error } = await this.supabase.service
      .from('workshops')
      .select('event_id')
      .eq('id', workshopId)
      .maybeSingle();
    // A failed read is not "no such workshop": telling a participant their
    // workshop does not exist during a database blip would be a lie.
    if (error) throw new Error(`Workshop ${workshopId} unreadable: ${error.message}`);
    const eventId = (data as { event_id?: string } | null)?.event_id ?? null;
    if (!eventId) throw new NotFoundException(`Workshop ${workshopId} not found`);
    return this.identity.requirePersonId(req, eventId);
  }

  /** Resolve a workshop session's owning event id (session → workshop → event). */
  private async eventIdForSession(sessionId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('workshop_sessions')
      .select('workshops ( event_id )')
      .eq('id', sessionId)
      .maybeSingle();
    if (error) throw new Error(`Workshop session ${sessionId} unreadable: ${error.message}`);
    const raw = (data as { workshops?: unknown } | null)?.workshops;
    const workshop = (Array.isArray(raw) ? raw[0] : raw) as { event_id?: string } | null;
    return workshop?.event_id ?? null;
  }
}
