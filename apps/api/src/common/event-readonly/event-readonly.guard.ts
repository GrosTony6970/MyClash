import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { SupabaseService } from '../../modules/supabase/supabase.service';
import { ALLOW_ON_ARCHIVED_EVENT_KEY } from './allow-on-archived.decorator';
import { BLOCK_ON_COMPLETED_EVENT_KEY } from './block-on-completed.decorator';
import { resolveEventId, rowsOf } from './resolve-event-id';

const READ_VERBS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** What an archived Event answers to a write it refuses. */
const ARCHIVED_EVENT_MESSAGE = 'This event is archived and read-only.';

/**
 * The refusal itself, also thrown by the archive restore. The object form: every page of an archived Event can send
 * a write, so `failureMessage` of `@myclash/api-client` maps this `code` to the
 * reader's language (ruling 234). A bare string put the English sentence in
 * front of a French organiser.
 */
export function archivedEventRefusal(): ForbiddenException {
  return new ForbiddenException({ message: ARCHIVED_EVENT_MESSAGE, code: 'event_archived' });
}

/**
 * What a completed Event answers to a change of its plan that it refuses. Coded, as the archived refusal:
 * `failureMessage` says it in the reader's language on every admin screen that meets it (ruling 289).
 */
export function completedEventRefusal(): ForbiddenException {
  return new ForbiddenException({
    message: 'This event is completed. Re-open it before regenerating or deleting its plan.',
    code: 'event_completed',
  });
}

@Injectable()
export class EventReadOnlyGuard implements CanActivate {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    // (1) Skip read-only verbs
    if (READ_VERBS.has(request.method.toUpperCase())) return true;

    // (2) Skip if the handler/controller opts out
    const isAllowed = this.reflector.getAllAndOverride<boolean>(ALLOW_ON_ARCHIVED_EVENT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isAllowed) return true;

    // (2b) Does this route also refuse on a COMPLETED event? Read before the
    // resolve, because it changes what an unresolvable event means below.
    const blockOnCompleted =
      this.reflector.getAllAndOverride<boolean>(BLOCK_ON_COMPLETED_EVENT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true;

    // (3) Resolve event id from the request
    const eventId = await resolveEventId(this.supabase, request);

    // (4) No event-scoped route — pass through.
    //
    // Right for the archived sweep, which runs on every route in the API and
    // must not refuse the ones that have nothing to do with an event. WRONG for
    // a route somebody deliberately marked as needing protection: a param
    // rename, a new sibling route, or a resolver branch that quietly stops
    // matching would turn the marker into decoration with nothing failing —
    // which is exactly how this file's other two holes lived for months. So a
    // marked route fails CLOSED. The blast radius is only the marked routes,
    // and the failure mode flips from "silently unprotected forever" to
    // "loudly broken on the first request", which is the one that gets fixed.
    if (!eventId) {
      if (blockOnCompleted) {
        throw new ForbiddenException(
          'This route is protected on completed events, but its event could not be resolved. ' +
            'Refusing rather than guessing.',
        );
      }
      return true;
    }

    // (5) Fetch the event status
    // A failed read answers 500: the lock lets nothing through that it could not check.
    const event = rowsOf(
      await this.supabase.service.from('events').select('status').eq('id', eventId).maybeSingle(),
      'an Event',
    );

    // (6) Event not found — let the downstream handler return its own 404
    if (!event) return true;

    const status = (event as { status: string }).status;

    // (7) Block archived events
    if (status === 'archived') {
      throw archivedEventRefusal();
    }

    // (7b) Block destructive plan changes once the event is completed. Re-timing
    // a finished event to tidy the record stays allowed; regenerating or
    // deleting its structure does not.
    if (blockOnCompleted && status === 'completed') throw completedEventRefusal();

    // (8) Allow
    return true;
  }
}
