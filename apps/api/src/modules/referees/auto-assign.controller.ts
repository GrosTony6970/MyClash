/**
 * auto-assign.controller.ts — T-905
 *
 * POST /events/:eventId/lock-referee-assignments
 * POST /events/:eventId/unlock-referee-assignments
 *
 * (The former `auto-assign-referees` shim was retired — it duplicated
 * `referee-assignment-board/preview` + `referee-assignment-preview/apply`,
 * which are what the referees page actually calls.)
 */

import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { FastifyRequest } from 'fastify';
import { assertCanManageEvent } from '../../common/auth/event-authz';
import { resolveRequestUserId } from '../../common/auth/request-user';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { RefereeLockService } from './referee-lock.service';

/**
 * `confirmedDuties` sends the board over the Impossible duties the organiser SAW ("send
 * anyway", ADR-019, ruling 138): the keys the refusal listed. An empty body is `{}`: the
 * lock was always called with none (`21-referee-assign.spec.ts`), and a Zod DTO cannot be
 * optional, so the body is parsed here.
 */
const lockBodySchema = z.object({ confirmedDuties: z.array(z.string()).optional() }).strict();

@ApiTags('referees')
@Controller()
export class AutoAssignController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly lock: RefereeLockService,
  ) {}

  /**
   * Both routes flip every assignment's status for a whole event; the lock fans out
   * notifications, the unlock sends none. Unauthorized until 2026-08-15.
   */
  private async assertWriter(eventId: string, req: FastifyRequest): Promise<void> {
    const userId = await resolveRequestUserId(req, this.supabase);
    await assertCanManageEvent(
      { supabase: this.supabase, orgs: this.organizations },
      eventId,
      userId,
    );
  }

  // ── Lock assignments ──────────────────────────────────────────────────────────

  /**
   * Locking tells every referee their duty. A duty that breaks an Impossible rule (the one
   * checker, ADR-016) refuses the lock with 409 `referee_lock_impossible` and the list, each
   * duty with its `key`, unless the organiser sends anyway over exactly those duties
   * (`confirmedDuties`, ruling 138): one they did not see refuses again, with the whole
   * list. Discouraged duties never refuse it: each was confirmed when it was made.
   *
   * Each locked duty gets its referee's "starting soon" and his followers', by ruling 221
   * (`duty-alert-rings.ts`): none for a duty that has started, and none again for one whose
   * alert already rang for this start, so a second lock at midday is quiet for the morning.
   */
  @Post('events/:eventId/lock-referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Lock referee assignments (transition to confirmed): 409 while an assignment is Impossible, unless each is confirmed',
  })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async lockAssignments(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Body() body: unknown,
    @Req() req: FastifyRequest,
  ) {
    await this.assertWriter(eventId, req);
    const parsed = lockBodySchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException('The lock takes { confirmedDuties?: string[] }');
    }
    return this.lock.lock(eventId, parsed.data.confirmedDuties ?? []);
  }

  // ── Unlock assignments ────────────────────────────────────────────────────────

  /**
   * Slice 7a of the referees overhaul: reverse the lock-status transition
   * so an operator can re-open a confirmed board without manual SQL.
   * Mirrors `lockAssignments` above — same scope, same row filter, opposite
   * status flip.
   *
   * An unlocked duty rings for nobody (operator ruling 220). Nothing is sent here and no alert
   * is removed: each "starting soon" waits in the queue and is dropped at its minute while its
   * duty is unlocked (`alert-still-wanted.ts`). The next lock sets the alerts again.
   */
  @Post('events/:eventId/unlock-referee-assignments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unlock referee assignments (transition back to assigned)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async unlockAssignments(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    await this.assertWriter(eventId, req);
    return this.lock.unlock(eventId);
  }
}
