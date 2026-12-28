import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { SupabaseService } from '../supabase/supabase.service';
import { GuestJwtService, type GuestJwtPayload } from './guest-jwt.service';
import { guestSessionIsOpen } from './guest-session-open';

/**
 * "Which `persons` row is the caller, at this event?"
 *
 * The one owner of that question for participant-facing routes. It has two
 * answers because participants reach MyClash two ways: a claimed account
 * (`sb-access-token`, a real Supabase user) or a guest session (`mc_guest`, a
 * device that picked itself off the roster and has no account at all). At a real
 * HEMA event the guest path is the mainstream one, so any surface that serves
 * only the first is invisible to most of the people standing in front of it.
 *
 * Extracted from `my-schedule.controller.ts`, which had it as a private method
 * and was the only caller until the event pass needed the same answer. Copying
 * it would have meant two definitions of who a participant is, drifting apart —
 * and the copy would have inherited the bug below.
 *
 * NOTE the event check on the guest branch. The original returned the JWT's
 * `person_id` without comparing its `event_id` to the event being asked about,
 * so a device holding Saturday's guest session and browsing Sunday's event
 * resolved to Saturday's person. `my-schedule` then filtered by event and came
 * back empty, which hid it; a pass would have been ISSUED against the mismatched
 * pair. The guest JWT names its event — trust that, and refuse when it disagrees.
 */
@Injectable()
export class ParticipantIdentityService {
  constructor(
    // Value imports, not `import type` — a type-only import erases the metadata
    // Nest needs to resolve these.
    private readonly supabase: SupabaseService,
    private readonly guestJwt: GuestJwtService,
  ) {}

  /**
   * The caller's `persons.id` at `eventId`, or 401.
   *
   * The account alone when there is one: Ben signs in on the phone where Anna picked
   * her name. At an Event with no row of his he is nobody, never Anna, whose pass he
   * would be given. The guest session counts for a caller with no login, as in
   * `AuthGuard`, `/me` and the follows.
   */
  async requirePersonId(req: FastifyRequest, eventId: string): Promise<string> {
    const personId = await this.resolvePersonId(req, eventId);
    if (!personId) throw new UnauthorizedException('Authentication required');
    return personId;
  }

  /** As `requirePersonId`, but `null` instead of throwing. */
  async resolvePersonId(req: FastifyRequest, eventId: string): Promise<string | null> {
    const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies;
    const accessToken = cookies?.['sb-access-token'];
    const user = accessToken ? await this.supabase.getAuthUser(accessToken) : null;
    return user
      ? this.rosterRowOf(user.id, eventId)
      : this.fromGuestSession(cookies?.['mc_guest'], eventId);
  }

  /**
   * A claimed account's row.
   *
   * The person lookup is scoped to THIS event on purpose: `persons` is
   * event-scoped, so a user claimed at six events has six rows and an unscoped
   * query resolves to an arbitrary one.
   *
   * Neither read may answer "nobody" when it failed. The login goes through
   * `getAuthUser` (above), which checks the token itself when GoTrue cannot be asked;
   * the raw GoTrue read that stood here answered a blip as "signed out". A roster
   * read that fails throws: read as "no row", the caller got a 401 and a page
   * drew "Register" on a seat she holds.
   */
  private async rosterRowOf(userId: string, eventId: string): Promise<string | null> {
    const { data: person, error } = await this.supabase.service
      .from('persons')
      .select('id')
      .eq('claimed_by_user_id', userId)
      .eq('event_id', eventId)
      .maybeSingle();
    if (error) {
      throw new Error(`Roster row of ${userId} at ${eventId} unreadable: ${error.message}`);
    }
    return (person as { id: string } | null)?.id ?? null;
  }

  /**
   * A guest session.
   *
   * The JWT carries `{ person_id, event_id }`, so the event is checkable and is
   * checked — see the class note. A cookie for another event is treated as no
   * identity here rather than as an error: a stale guest cookie is a normal
   * thing for a shared tablet to be carrying.
   *
   * A session that is over is no identity either (`guestSessionIsOpen`): signed out, or on a name an
   * account holds. No new one is opened on such a name (`guest-sessions.controller.ts`); this ends the
   * ones opened before the claim.
   */
  private async fromGuestSession(
    guestToken: string | undefined,
    eventId: string,
  ): Promise<string | null> {
    if (!guestToken) return null;
    let payload: GuestJwtPayload;
    try {
      payload = this.guestJwt.verify(guestToken);
    } catch {
      // Expired or forged. Indistinguishable from absent, and treated the same.
      return null;
    }
    if (payload.event_id !== eventId) return null;
    return (await guestSessionIsOpen(this.supabase, payload.sub)) ? payload.person_id : null;
  }
}
