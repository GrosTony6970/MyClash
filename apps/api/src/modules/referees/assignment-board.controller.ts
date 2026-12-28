import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import {
  assertCanManageEvent,
  assertCanManagePool,
  assertCanManageRefereeAssignment,
  assertCanManageSwissRound,
  assertEventMember,
  assertTournamentMember,
} from '../../common/auth/event-authz';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { AssignmentBoardService } from './assignment-board.service';
import { RefereeLockService } from './referee-lock.service';
import { BlockOnCompletedEvent } from '../../common/event-readonly/block-on-completed.decorator';

const manualAssignmentRequestSchema = z
  .object({
    // The board's own name for a unit: a Pool's id, `match-<id>` for a bracket bout,
    // `swiss-<round>-<piste>` for a Swiss round. One the board does not hold is a 404.
    poolId: z.string().min(1).max(200),
    // Any skill, the club's own included: the service checks it against the unit's places.
    role: z.string().min(1).max(200),
    personId: z.uuid(),
    // The place of the unit: whom she replaces leaves every role of that place.
    slotIndex: z.number().int().optional(),
    // ADR-016: go ahead over Discouraged reasons. An Impossible one has no override.
    confirm: z.boolean().optional(),
    // Whom the person replaces. Absent: every holder of the role. Named: those people only, the
    // others stay; an empty list: nobody (a second place with the same role).
    replaces: z.array(z.uuid()).max(100).optional(),
    // Only the bouts nobody holds in that place; nobody is replaced. The server finds them.
    onlyEmptyBouts: z.boolean().optional(),
    // Go through a locked board: unlock, assign, lock again as it was (UX U4).
    throughLock: z.boolean().optional(),
  })
  .strict();
export class ManualAssignmentRequestDto extends createZodDto(manualAssignmentRequestSchema) {}

/**
 * `planKey` names the plan the caller was shown (`plan.key` of the preview). An absent body is
 * `{}`, so the apply still takes none; a malformed one is refused, 400, before the handler runs.
 */
export class ApplyRefereePlanDto extends createZodDto(
  z
    .object({ planKey: z.string().max(100).optional() })
    .strict()
    .default({}),
) {}

const legacyManualAssignmentRequestSchema = manualAssignmentRequestSchema
  .extend({
    eventId: z.uuid(),
  })
  .strict();
export class LegacyManualAssignmentRequestDto extends createZodDto(
  legacyManualAssignmentRequestSchema,
) {}

/**
 * The referee assignment board.
 *
 * AUTHORIZATION IS PER ROUTE, and every route has it. Until 2026-08-15 not one
 * of them did: under the global `AuthGuard` they required *a* logged-in
 * account, but nothing tied that account to the event, so any authenticated user
 * could read any event's roster — or wipe it.
 *
 * Two bars. A read needs membership at any role (`assertEventMember`), because
 * the crew rostered to run an event has to be able to see it. A write needs the
 * event-management bar, the same one the schedule writes use.
 *
 * `referees-authz.test.ts` counts the routes here as well as checking them, so
 * a new one is a deliberate edit to that test rather than a quiet addition.
 *
 * Deliberately not a guard. These routes address the event through SIX
 * different keys — event, tournament, pool, Swiss round, assignment id, and one
 * legacy route carrying the id in its BODY. `EventReadOnlyGuard` resolves by
 * path and has FAILED OPEN twice when a params name did not match; an explicit
 * assertion per route is longer, and a missed one is visible rather than silent.
 */
@ApiTags('referees')
@Controller()
export class AssignmentBoardController {
  constructor(
    private readonly assignments: AssignmentBoardService,
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly lock: RefereeLockService,
  ) {}

  /** Deps in the shape `event-authz` takes. */
  private get authz() {
    return { supabase: this.supabase, orgs: this.organizations };
  }

  /** The sentinel, not a throw: the org-role assertion turns an anonymous
   *  caller into a 401, on which the web client renews the login (ruling 154). */
  private userId(req: FastifyRequest): Promise<string> {
    return resolveRequestUserId(req, this.supabase);
  }

  @Get('events/:eventId/referee-assignment-board')
  @ApiOperation({
    summary:
      'Read the referee assignment board (persisted assignments only — no auto-assign engine run)',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async getBoard(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    await assertEventMember(this.authz, eventId, await this.userId(req));
    return this.assignments.getBoard(eventId);
  }

  /**
   * The schedule board polls this after every card move, so it is the slim
   * read: the conflicts and the toggles that gate them, not the workspace.
   */
  @Get('events/:eventId/referee-crew-conflicts')
  @ApiOperation({
    summary: 'Read referee scheduling conflicts only, with the rule toggles that gate them',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async getCrewConflicts(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertEventMember(this.authz, eventId, await this.userId(req));
    return this.assignments.getCrewConflicts(eventId);
  }

  /**
   * The Workshop board's red card (rulings 553-555): when the Workshops' instructors fight or
   * referee. The crew-conflicts bar: any member of the Event, who can already read the board.
   */
  @Get('events/:eventId/workshop-instructor-busy')
  @ApiOperation({
    summary: 'Read when the Workshop instructors of an Event fight or referee',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async getInstructorBusy(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertEventMember(this.authz, eventId, await this.userId(req));
    return this.assignments.getInstructorBusy(eventId);
  }

  @Post('events/:eventId/referee-assignment-board/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run the auto-assign engine and return the board with proposals overlaid (isProposal: true on engine chips)',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async previewBoard(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    // Persists nothing, but it runs the engine over the whole roster and hands
    // back names — a read, at the read bar.
    await assertEventMember(this.authz, eventId, await this.userId(req));
    return this.assignments.previewBoard(eventId);
  }

  @Get('tournaments/:tournamentId/pool-match-role-config')
  @ApiOperation({
    summary:
      'Distinct referee roles to render as columns in the pool-match table. Returns system + per-event custom skills.',
  })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async getPoolMatchRoleConfig(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertTournamentMember(this.authz, tournamentId, await this.userId(req));
    return this.assignments.getPoolMatchRoleConfig(tournamentId);
  }

  @Post('events/:eventId/referee-assignment-preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview referee auto-assignment without persisting' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async preview(@Param('eventId', ParseUUIDPipe) eventId: string, @Req() req: FastifyRequest) {
    await assertEventMember(this.authz, eventId, await this.userId(req));
    return this.assignments.preview(eventId);
  }

  @BlockOnCompletedEvent()
  @Post('events/:eventId/referee-assignment-preview/apply')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Apply the referee auto-assignment: 409 when locked, or when the plan is not the one of planKey any more',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async applyPreview(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() body: ApplyRefereePlanDto,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManageEvent(this.authz, eventId, await this.userId(req));
    return this.assignments.applyPreview(eventId, body);
  }

  @Post('events/:eventId/referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Assign one referee to one pool role: 409 when Impossible, 409 when Discouraged unless confirm',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async manualAssign(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() dto: ManualAssignmentRequestDto,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManageEvent(this.authz, eventId, await this.userId(req));
    const { throughLock, ...pick } = dto;
    return throughLock
      ? this.lock.assignThroughLock(eventId, pick)
      : this.assignments.applyManual(eventId, pick);
  }

  @Post('referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Legacy manual referee assignment endpoint' })
  async legacyManualAssign(
    @Body() dto: LegacyManualAssignmentRequestDto,
    @Req() req: FastifyRequest,
  ) {
    // The one route that names its event in the BODY rather than the path. It is
    // authorized against that id, so a caller cannot borrow one event's
    // permission to write to another.
    await assertCanManageEvent(this.authz, dto.eventId, await this.userId(req));
    return this.assignments.applyManual(dto.eventId, dto);
  }

  @Delete('referee-assignments/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Take the referees off one place of a unit: 409 when locked, or when all of it has started; a started bout keeps its referee',
  })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async deleteAssignment(
    @Param('id', ParseUUIDPipe) assignmentId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManageRefereeAssignment(this.authz, assignmentId, await this.userId(req));
    return this.assignments.deleteAssignment(assignmentId);
  }

  @BlockOnCompletedEvent()
  @Delete('events/:eventId/referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Clear the referees of an event: 409 when locked, or when all of it has started; a started bout keeps its referee',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async clearEventAssignments(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManageEvent(this.authz, eventId, await this.userId(req));
    return this.assignments.clearEventAssignments(eventId);
  }

  @BlockOnCompletedEvent()
  @Delete('pools/:poolId/referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Clear the referees of one pool, on the whole pool and bout by bout: 409 when locked, or when all of it has started; a started bout keeps its referee',
  })
  @ApiParam({ name: 'poolId', type: 'string', format: 'uuid' })
  async clearPoolAssignments(
    @Param('poolId', ParseUUIDPipe) poolId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManagePool(this.authz, poolId, await this.userId(req));
    return this.assignments.clearPoolAssignments(poolId);
  }

  @BlockOnCompletedEvent()
  @Delete('swiss-rounds/:roundId/referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Clear the referees of one Swiss round, across all its pistes: 409 when locked, or when all of it has started; a started bout keeps its referee',
  })
  @ApiParam({ name: 'roundId', type: 'string', format: 'uuid' })
  async clearSwissRoundAssignments(
    @Param('roundId', ParseUUIDPipe) roundId: string,
    @Req() req: FastifyRequest,
  ) {
    await assertCanManageSwissRound(this.authz, roundId, await this.userId(req));
    return this.assignments.clearSwissRoundAssignments(roundId);
  }
}
