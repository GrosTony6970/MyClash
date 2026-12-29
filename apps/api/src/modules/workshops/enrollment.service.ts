/**
 * enrollment.service.ts — T-802
 *
 * Enroll/cancel with waitlist auto-promotion.
 *
 * Identity: `workshop_enrollments.user_id` holds an event-scoped
 * `persons.id` (the value `resolvePersonId` returns for both claimed
 * users and guests) — NOT an auth user id. Capacity lives on
 * `workshops.capacity` (nullable ⇒ unlimited); sessions have no own
 * capacity column. The waitlist order column is `position`.
 *
 * AC:
 *   - Enrolling at capacity → status 'waitlisted' with position
 *   - Confirmed cancellation triggers promotion; waitlist top moves to confirmed
 *   - Race-condition safe: relies on the confirmed-count check
 *   - An instructor cannot take a participant seat in a workshop they teach
 *   - One person, one session per Workshop (rulings 520-523, `workshop-one-booking.ts`)
 *   - Each change of a booking brings its own "starting soon" alert in line (ruling 210):
 *     the alert follows the booking as saved, so it is asked for AFTER the write. It is best
 *     effort (`bookingAlert`): the booking is saved, and the steps after it must still run.
 */

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { WORKSHOP_SESSION_FULL_CODE } from '@myclash/types';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { SupabaseService } from '../supabase/supabase.service';
import { isSessionCancelled, sessionCancelledRefusal } from './session-cancelled';
import { assertNoOtherBooking, assertNoOtherBookingFor } from './workshop-one-booking';
import { assertPersonOnEvent } from './workshop-person-on-event';
import { tickOnBooking } from './workshop-check-in';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { IN_LIST_MAX } from '../../common/postgrest-in-list';

export interface EnrollmentResult {
  id: string;
  personId: string;
  sessionId: string;
  status: 'confirmed' | 'waitlisted';
  waitlistPosition: number | null;
}

@Injectable()
export class EnrollmentService {
  private readonly logger = new Logger(EnrollmentService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly alerts: NotificationSchedulerService,
  ) {}

  // ── Enroll ────────────────────────────────────────────────────────────────────

  /**
   * Book a seat, then ask for the booking's alert: set for a confirmed seat, none for the
   * waitlist. A booking that already exists asks again, which is how a second tap repairs.
   * `again` is the person's own "Register again" on a refusal (ruling 236).
   *
   * The organiser's door: the person is named by the caller, so they must be one of this Event's
   * people (ruling 535). The person's own booking reads their person on this Event already.
   */
  async enroll(sessionId: string, personId: string, again = false): Promise<EnrollmentResult> {
    const session = await this.bookableSession(sessionId);
    await assertPersonOnEvent(this.supabase.service, workshopOf(session)?.event_id, personId);
    return this.enrollIn(session, sessionId, personId, again);
  }

  /**
   * The person's own booking. On top of `enroll`'s bar, the Workshop must be open: published or
   * running. A draft is the organiser's alone and a completed one is over, so a page or a direct
   * call cannot take a seat in either. The organiser's "add an attendee" goes through `enroll`,
   * so a list can be prepared before the Workshop is published.
   */
  async enrollOwn(sessionId: string, personId: string, again = false): Promise<EnrollmentResult> {
    const session = await this.bookableSession(sessionId);
    if (!OPEN_TO_OWN_BOOKINGS.includes(workshopOf(session)?.status ?? '')) {
      throw new ConflictException({
        error: 'WorkshopNotBookable',
        message: 'This workshop is not open for booking.',
      });
    }
    return this.enrollIn(session, sessionId, personId, again);
  }

  private async enrollIn(
    session: unknown,
    sessionId: string,
    personId: string,
    again: boolean,
  ): Promise<EnrollmentResult> {
    // One session per Workshop, whoever books (rulings 520-523). Before any write: a refused
    // "Register again" keeps its refusal.
    const workshopId = (session as { workshop_id?: string | null }).workshop_id;
    if (workshopId) {
      await assertNoOtherBooking(this.supabase.service, workshopId, sessionId, personId);
    }
    // A refused "Register again" on a full session with no waiting list would lose its refusal
    // and get nothing: asked here, before the refusal goes. `book` asks again for everyone else.
    if (again) {
      refuseWhenNoRoom(session, await this.isFull(session, sessionId));
      await this.removeRefusal(sessionId, personId);
    }
    const { created, ...booking } = await this.book(session, sessionId, personId);
    await this.bookingAlert(sessionId, personId);
    // A NEW booking of someone the desk marked arrived that day is ticked (546). A second "Book"
    // tap on an existing one ticks nobody: the switch may have gone on after the arrival.
    if (created) await this.deskTickOnBooking(session, sessionId, personId);
    return booking;
  }

  /** Best effort, as the alert: the booking is saved; a failed tick is logged, ticked by hand. */
  private async deskTickOnBooking(session: unknown, sessionId: string, personId: string) {
    const workshop = workshopOf(session);
    if (workshop?.auto_check_in !== true || !workshop.event_id) return;
    const startsAt = (session as { starts_at?: string | null }).starts_at ?? null;
    try {
      await tickOnBooking(
        this.supabase.service,
        workshop.event_id,
        sessionId,
        personId,
        startsAt,
        (message) => this.logger.warn(message),
      );
    } catch (error) {
      this.logger.error(
        `Session ${sessionId}: the desk tick of ${personId} was not written: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * The session a booking is for: it exists, and it was not cancelled. Asked before any write,
   * so "Register again" removes no refusal for a booking that is then refused.
   *
   * The row carries both the parent workshop (for the instructor guard and its status) and the
   * effective capacity (sessions have no own column).
   */
  private async bookableSession(sessionId: string): Promise<unknown> {
    const { data: session, error } = await this.supabase.service
      .from('workshop_sessions')
      .select(
        'status, workshop_id, starts_at, workshops ( capacity, status, event_id, auto_check_in, waitlist_enabled )',
      )
      .eq('id', sessionId)
      .maybeSingle();

    // A read that failed is an error, never "no such session": the organiser was told the
    // session no longer exists during a database blip.
    if (error) throw new Error(`Session ${sessionId} was not read: ${error.message}`);
    if (!session) throw new NotFoundException(`Session ${sessionId} not found`);
    // A page opened before the organiser cancelled the session still offers it. Named, so
    // the page says it in the reader's language.
    if ((session as { status?: string }).status === 'cancelled') throw sessionCancelledRefusal();
    return session;
  }

  /** Every seat of the session is taken. Capacity comes from the parent workshop; null = unlimited. */
  private async isFull(session: unknown, sessionId: string): Promise<boolean> {
    const capacity = workshopCapacity(session);
    return capacity !== null && (await this.seatsTaken(sessionId)) >= capacity;
  }

  private async seatsTaken(sessionId: string): Promise<number> {
    // A count that failed is an error: read as 0 booked, a full Workshop took one more.
    const { count: confirmedCount, error } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('workshop_session_id', sessionId)
      .eq('status', 'confirmed');
    if (error)
      throw new Error(`The seats of session ${sessionId} were not counted: ${error.message}`);
    return confirmedCount ?? 0;
  }

  /** `created` is set when this call inserted the booking; an existing one comes back without. */
  private async book(
    session: unknown,
    sessionId: string,
    personId: string,
  ): Promise<EnrollmentResult & { created?: true }> {
    // An instructor takes no participant seat in a workshop they teach.
    // Checked BEFORE the idempotency read below, so a row that predates this
    // rule can't short-circuit into a success.
    const workshopId = (session as { workshop_id?: string | null }).workshop_id ?? null;
    if (workshopId !== null && (await this.teachesWorkshop(workshopId, personId))) {
      throw new ForbiddenException({
        error: 'InstructorSelfEnrollment',
        message: 'You cannot register for a workshop you teach.',
      });
    }

    // Idempotent: already enrolled? Return the current row.
    const { data: existing, error: existingError } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id, status, position')
      .eq('workshop_session_id', sessionId)
      .eq('user_id', personId)
      .maybeSingle();
    if (existingError) throw databaseFailed('the read of workshop_enrollments', existingError);

    if (existing) {
      const e = existing as { id: string; status: string; position: number | null };
      // While the refusal is there, the person cannot book again (he may cancel it: ruling 219).
      // Named, so a page says it in the reader's language (ruling 261).
      if (e.status === 'refused') {
        throw new ForbiddenException({
          error: 'WorkshopBookingRefused',
          message: 'You were removed from this workshop by the instructor.',
        });
      }
      await this.markGlobalWorkshopParticipant(personId);
      return {
        id: e.id,
        personId,
        sessionId,
        status: e.status as 'confirmed' | 'waitlisted',
        waitlistPosition: e.position,
      };
    }

    const isFull = await this.isFull(session, sessionId);
    refuseWhenNoRoom(session, isFull);

    if (isFull) {
      const waitlist = await this.supabase.service
        .from('workshop_enrollments')
        .select('id', { count: 'exact', head: true })
        .eq('workshop_session_id', sessionId)
        .eq('status', 'waitlisted');
      if (waitlist.error) {
        throw new Error(
          `The waitlist of session ${sessionId} was not counted: ${waitlist.error.message}`,
        );
      }
      const waitlistCount = waitlist.count;

      const position = (waitlistCount ?? 0) + 1;

      const { data, error } = await this.supabase.service
        .from('workshop_enrollments')
        .insert({
          workshop_session_id: sessionId,
          user_id: personId,
          status: 'waitlisted',
          position,
          enrolled_at: new Date().toISOString(),
        })
        .select('id')
        .single();

      if (error) throw databaseFailed('the write of workshop_enrollments', error);

      await this.markGlobalWorkshopParticipant(personId);

      return {
        id: (data as { id: string }).id,
        personId,
        sessionId,
        status: 'waitlisted',
        waitlistPosition: position,
        created: true,
      };
    }

    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .insert({
        workshop_session_id: sessionId,
        user_id: personId,
        status: 'confirmed',
        position: null,
        enrolled_at: new Date().toISOString(),
      })
      .select('id')
      .single();

    if (error) throw databaseFailed('the write of workshop_enrollments', error);

    await this.markGlobalWorkshopParticipant(personId);

    return {
      id: (data as { id: string }).id,
      personId,
      sessionId,
      status: 'confirmed',
      waitlistPosition: null,
      created: true,
    };
  }

  /**
   * The first half of the person's own "Register again" (ruling 236): remove the refusal, and
   * ONLY a refusal. The booking that follows is anybody's.
   *
   * The race it handles: the refusal is taken back (`accept`) while the person's page still
   * shows it. The delete names the status, so it cannot remove the seat just given back; a
   * plain cancel would, and would hand that seat to the waitlist.
   */
  private async removeRefusal(sessionId: string, personId: string): Promise<void> {
    const { error } = await this.supabase.service
      .from('workshop_enrollments')
      .delete()
      .eq('workshop_session_id', sessionId)
      .eq('user_id', personId)
      .eq('status', 'refused');
    if (error) {
      throw new Error(
        `Refusal of ${personId} in session ${sessionId} not removed: ${error.message}`,
      );
    }
  }

  // ── Instructor self-enrollment guard ───────────────────────────────────────────

  /**
   * True when `personId` teaches `workshopId`.
   *
   * Namespace bridge: enrollments are keyed on an event-scoped `persons.id`,
   * instructors on a global `global_persons.id`. Both are UUIDs, so comparing
   * them directly type-checks and then silently never matches — always hop
   * through `persons.global_person_id`. A person with no global link (guest,
   * unclaimed roster row) can't be a linked instructor, so the answer is false;
   * likewise for text-only instructor rows, whose `global_person_id` is null.
   */
  private async teachesWorkshop(workshopId: string, personId: string): Promise<boolean> {
    const globalPersonId = await this.resolveGlobalPersonId(personId);
    if (!globalPersonId) return false;

    const { data, error } = await this.supabase.service
      .from('workshop_instructors')
      .select('id')
      .eq('workshop_id', workshopId)
      .eq('global_person_id', globalPersonId)
      .maybeSingle(); // UNIQUE(workshop_id, global_person_id) — migration 0103
    if (error) throw databaseFailed('the read of workshop_instructors', error);

    return Boolean(data);
  }

  /** `persons.id` → `global_persons.id`; null when unlinked. A failed read throws: it is not "unlinked". */
  private async resolveGlobalPersonId(personId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('global_person_id')
      .eq('id', personId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of persons', error);
    return (data as { global_person_id: string | null } | null)?.global_person_id ?? null;
  }

  // ── Global role flag ───────────────────────────────────────────────────────────

  /**
   * Best-effort: tick the person's global `is_workshop_participant` flag.
   *
   * `personId` is an event-scoped `persons.id`; the global flag lives on
   * `global_persons`, reachable via `persons.global_person_id`. Guests whose
   * `persons` row has no global link are skipped (nothing to flag). Tick-only:
   * the flag is never cleared on cancel. Failures are logged and swallowed — a
   * profile-flag write must never fail an otherwise-successful enrollment.
   */
  private async markGlobalWorkshopParticipant(personId: string): Promise<void> {
    try {
      const globalPersonId = await this.resolveGlobalPersonId(personId);
      if (!globalPersonId) return;

      const { error: updateErr } = await this.supabase.service
        .from('global_persons')
        .update({ is_workshop_participant: true, updated_at: new Date().toISOString() })
        .eq('id', globalPersonId)
        .eq('is_workshop_participant', false);

      if (updateErr) {
        this.logger.warn(
          `workshop-participant flag: update failed for global person ${globalPersonId}: ${updateErr.message}`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `workshop-participant flag: unexpected error for ${personId}: ${(err as Error).message}`,
      );
    }
  }

  // ── Cancel ────────────────────────────────────────────────────────────────────

  /**
   * Delete one person's booking of a session, whatever its state. Two doors: the person's own
   * cancel, and the organiser's "Remove" (ruling 214), after which the person may book again.
   * The person's own cancel deletes a refusal too, and he may then book again (ruling 219).
   *
   * A delete that fails is a failure, never "removed": answered as done, the seat would be given
   * to the next person while it is still taken.
   *
   * ONE statement deletes the booking and hands back the row it removed. What follows goes by
   * that row, not by an earlier read: of two cancels at the same moment (the organiser's "Remove"
   * and the person's own) only the one that removed the row gives the seat away, and a refusal or
   * a promotion that landed just before is seen as it was saved.
   */
  async cancel(sessionId: string, personId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .delete()
      .eq('workshop_session_id', sessionId)
      .eq('user_id', personId)
      .select('id, status');
    if (error) {
      throw new Error(
        `Booking of ${personId} in session ${sessionId} not deleted: ${error.message}`,
      );
    }
    // Asked for also when no booking was left: a cancel whose alert could not be removed left no
    // booking behind, and a second cancel removes it.
    await this.bookingAlert(sessionId, personId);

    // At most one: a person has one booking per session (UNIQUE in 0001).
    const [removed] = (data ?? []) as Array<{ status: string }>;
    // Freeing a confirmed seat promotes the top of the waitlist.
    if (removed?.status === 'confirmed') {
      await this.giveFreedSeat(sessionId);
    }
    // A place left on the waitlist closes up, or the next booking takes a number already held.
    if (removed?.status === 'waitlisted') {
      await this.recompactWaitlist(sessionId);
    }
  }

  // ── Promote specific person (organizer action) ────────────────────────────────

  /**
   * The organiser gives a waiting person a seat. When every seat is taken it is refused with the two
   * numbers, and the page asks: "12 of 12, add a seat?" (ruling 1864). `overCapacity` is the yes.
   */
  async promote(sessionId: string, personId: string, overCapacity = false): Promise<void> {
    const session = await this.bookableSession(sessionId);
    const { data: enrollment, error: unread } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id, status')
      .eq('workshop_session_id', sessionId)
      .eq('user_id', personId)
      .maybeSingle();
    if (unread) throw databaseFailed('the read of workshop_enrollments', unread);

    if (!enrollment) throw new NotFoundException('Enrollment not found');

    const e = enrollment as { id: string; status: string };
    if (e.status !== 'waitlisted') {
      throw new BadRequestException('Person is not on the waitlist');
    }
    const capacity = workshopCapacity(session);
    if (!overCapacity && capacity !== null) {
      const taken = await this.seatsTaken(sessionId);
      if (taken >= capacity) throw sessionFull(taken, capacity);
    }

    if (!(await this.seat([e.id])).has(e.id)) {
      throw new BadRequestException('Person is not on the waitlist');
    }
    await this.recompactWaitlist(sessionId);
    await this.tellSeated(sessionId, personId);
  }

  // ── Instructor moderation: accept / refuse ─────────────────────────────────────

  /**
   * Accept an enrollee into the workshop — promotes a waitlisted person or
   * reinstates a refused one to 'confirmed'. Idempotent for already-confirmed.
   * Notifies + recompacts only when promoting from the waitlist.
   */
  async accept(sessionId: string, personId: string): Promise<void> {
    // A roster opened before the cancel still offers Accept: nobody takes a seat in a session
    // that will not run, from the waitlist or from a refusal (ruling 526).
    if (await isSessionCancelled(this.supabase.service, sessionId)) {
      throw sessionCancelledRefusal();
    }
    const { data: enrollment, error: enrollmentError } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id, status')
      .eq('workshop_session_id', sessionId)
      .eq('user_id', personId)
      .maybeSingle();
    if (enrollmentError) throw databaseFailed('the read of workshop_enrollments', enrollmentError);

    if (!enrollment) throw new NotFoundException('Enrollment not found');
    const e = enrollment as { id: string; status: string };
    if (e.status === 'confirmed') return;
    const wasWaitlisted = e.status === 'waitlisted';
    // A place on the waitlist already holds the Workshop; a refusal taken back gives a new one
    // (rulings 520-523).
    if (!wasWaitlisted) await assertNoOtherBookingFor(this.supabase.service, sessionId, personId);

    const { error } = await this.supabase.service
      .from('workshop_enrollments')
      .update({ status: 'confirmed', position: null })
      .eq('id', e.id);
    if (error) throw new Error(`Booking ${e.id} not accepted: ${error.message}`);

    if (!wasWaitlisted) return this.bookingAlert(sessionId, personId);
    await this.recompactWaitlist(sessionId);
    // Never a refusal of a seat that is given: a second tap would answer "done" and tell nobody.
    await this.tellSeated(sessionId, personId);
  }

  /**
   * Refuse an enrollee. Sets status 'refused' and keeps the row: while it is there, a plain
   * enroll() answers "removed by the instructor". It is a removal, not a ban (operator ruling
   * 219): the person's own cancel deletes the row, or his "Register again" does (ruling 236),
   * and he may then book again; the instructor refuses him again if needed. A freed confirmed seat promotes the top of the waitlist. No-ops if not
   * enrolled or already refused.
   */
  async refuse(sessionId: string, personId: string): Promise<void> {
    const { data: enrollment, error: enrollmentError } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id, status')
      .eq('workshop_session_id', sessionId)
      .eq('user_id', personId)
      .maybeSingle();
    if (enrollmentError) throw databaseFailed('the read of workshop_enrollments', enrollmentError);

    if (!enrollment) return;
    const e = enrollment as { id: string; status: string };
    if (e.status === 'refused') return;
    const wasConfirmed = e.status === 'confirmed';

    const { error } = await this.supabase.service
      .from('workshop_enrollments')
      .update({ status: 'refused', position: null })
      .eq('id', e.id);
    if (error) throw databaseFailed('the write of workshop_enrollments', error);
    await this.bookingAlert(sessionId, personId);

    if (wasConfirmed) {
      await this.giveFreedSeat(sessionId);
    }
  }

  // ── Private: the booking's own alert ─────────────────────────────────────────

  /**
   * Brings one booking's "starting soon" alert in line with the booking as saved (ruling 210).
   *
   * Best effort, on purpose. The booking write has landed, and what follows it must still run: a
   * freed seat promotes the next person, a promotion tells her. An alert step that throws (the
   * queue is down, or the job is being sent and cannot be removed) would skip those steps, with
   * no call left to repair them. So a failure is logged: the alert then stays as it was until the
   * booking or its session is saved again. One left for a seat that is no longer confirmed does
   * not ring: the seat is read again when it fires (`alert-still-wanted.ts`, ruling 213).
   */
  private async bookingAlert(sessionId: string, personId: string): Promise<void> {
    try {
      await this.alerts.scheduleWorkshopSessionStarting(sessionId, personId);
    } catch (err) {
      this.logger.warn(
        `Workshop alert of booking ${personId} in session ${sessionId} not brought in line: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // ── Private: promote top waitlisted ──────────────────────────────────────────

  /**
   * The capacity of a Workshop went up: its new seats go to the waiting list, in its order, session by
   * session, and each person is told (ruling 1864).
   *
   * The race, accepted: somebody who books between the save of the capacity and this read takes one of
   * the new seats before the first who waits. And two bookings at one instant can both see the last seat
   * free, here as in `book`: nothing locks the session.
   */
  async giveNewSeats(workshopId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('workshop_sessions')
      .select(SEATS_OF_SESSION)
      .eq('workshop_id', workshopId);
    if (error) throw databaseFailed('the read of workshop_sessions', error);
    for (const session of (data ?? []) as SessionSeats[]) await this.fill(session);
  }

  /** A seat was given up: the first who waits takes it, when there is room under the capacity. */
  private async giveFreedSeat(sessionId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('workshop_sessions')
      .select(SEATS_OF_SESSION)
      .eq('id', sessionId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of workshop_sessions', error);
    if (data) await this.fill({ ...(data as SessionSeats), id: sessionId });
  }

  /**
   * The free seats of a session go to the people who wait. None when it is cancelled (526) or over, nor
   * while it holds more people than its capacity: the organiser lowered it, and it comes down as people
   * leave (ruling 1865).
   */
  private async fill(session: SessionSeats): Promise<void> {
    if (session.status === 'cancelled') return;
    if (session.ends_at && Date.parse(session.ends_at) < Date.now()) return;
    const capacity = workshopCapacity(session);
    const free = capacity === null ? Infinity : capacity - (await this.seatsTaken(session.id));
    if (free > 0) await this.promoteFirst(session.id, free);
  }

  /**
   * The first `seats` people of the waiting list. Every seat is written before anybody is told: a notice
   * takes time, and somebody could book the next seat meanwhile. Who left since the list was read takes
   * no seat, and it goes to the next.
   */
  private async promoteFirst(sessionId: string, seats: number): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id, user_id')
      .eq('workshop_session_id', sessionId)
      .eq('status', 'waitlisted')
      .order('position', { ascending: true });
    if (error) throw databaseFailed('the read of workshop_enrollments', error);
    const waiting = (data ?? []) as WaitingBooking[];
    const seated: WaitingBooking[] = [];
    for (let next = 0; next < waiting.length && seated.length < seats;) {
      const asked = waiting.slice(next, next + Math.min(seats - seated.length, IN_LIST_MAX));
      next += asked.length;
      const given = await this.seat(asked.map((booking) => booking.id));
      seated.push(...asked.filter((booking) => given.has(booking.id)));
    }
    if (seated.length === 0) return;
    await this.recompactWaitlist(sessionId);
    for (const { user_id } of seated) if (user_id) await this.tellSeated(sessionId, user_id);
  }

  /**
   * These bookings take a seat, those that still wait: a person refused, cancelled or promoted since the
   * list was read is not given one. Answers the ids that were seated.
   */
  private async seat(ids: readonly string[]): Promise<Set<string>> {
    const { data, error } = await this.supabase.service
      .from('workshop_enrollments')
      .update({ status: 'confirmed', position: null })
      .in('id', ids)
      .eq('status', 'waitlisted')
      .select('id');
    if (error) throw databaseFailed('the write of workshop_enrollments', error);
    return new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id));
  }

  /** Best effort, as `bookingAlert`: the seat is given, and the next person must still be told. */
  private async tellSeated(sessionId: string, personId: string): Promise<void> {
    await this.bookingAlert(sessionId, personId);
    try {
      await this.notificationEvents.waitlistPromoted(sessionId, personId);
    } catch (err) {
      this.logger.warn(
        `Booking ${personId} in session ${sessionId} not told of its seat: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Re-numbers the waitlist 1, 2, 3… The booking write has landed, and the promoted person is told
   * after this: a failure is reported and the order stays, with a gap in its numbers.
   */
  private async recompactWaitlist(sessionId: string): Promise<void> {
    const door = 'workshops/waitlist-order';
    const { data: waitlisted, error: waitlistedError } = await this.supabase.service
      .from('workshop_enrollments')
      .select('id')
      .eq('workshop_session_id', sessionId)
      .eq('status', 'waitlisted')
      .order('position', { ascending: true });
    if (waitlistedError)
      reportDatabaseFault('the read of workshop_enrollments', waitlistedError, door);

    if (!waitlisted || waitlisted.length === 0) return;

    const moves = await Promise.all(
      (waitlisted as Array<{ id: string }>).map((e, i) =>
        this.supabase.service
          .from('workshop_enrollments')
          .update({ position: i + 1 })
          .eq('id', e.id)
          .eq('status', 'waitlisted'),
      ),
    );
    const failed = moves.find((move) => move.error)?.error;
    if (failed) reportDatabaseFault('the write of workshop_enrollments', failed, door);
  }
}

/** The Workshop statuses a person may book on their own (`enrollOwn`). */
const OPEN_TO_OWN_BOOKINGS = ['published', 'running'];

/** The Workshop embed of a session row (Supabase joins as object or array). */
interface SessionWorkshop {
  capacity?: number | null;
  status?: string | null;
  event_id?: string | null;
  auto_check_in?: boolean;
  waitlist_enabled?: boolean;
}

function workshopOf(session: unknown): SessionWorkshop | null {
  const w = (session as { workshops?: unknown }).workshops;
  return ((Array.isArray(w) ? w[0] : w) ?? null) as SessionWorkshop | null;
}

/**
 * A Workshop with no waiting list (0280) takes no booking once full, whoever books: the organiser
 * raises the capacity instead. People already queued keep their place. Named, so a page that
 * still offered the seat says it in the reader's language.
 */
function refuseWhenNoRoom(session: unknown, isFull: boolean): void {
  if (isFull && workshopOf(session)?.waitlist_enabled === false) {
    throw new ConflictException({
      error: 'WorkshopFull',
      message: 'This workshop is full and keeps no waiting list.',
    });
  }
}

/** What says whether a session has seats to give, and how many. */
const SEATS_OF_SESSION = 'id, status, ends_at, workshops ( capacity )';
interface SessionSeats {
  id: string;
  status?: string | null;
  ends_at?: string | null;
}

interface WaitingBooking {
  id: string;
  user_id?: string | null;
}

/** Every seat is taken: the numbers, for the question the page asks. */
const sessionFull = (taken: number, capacity: number) =>
  new ConflictException({
    code: WORKSHOP_SESSION_FULL_CODE,
    message: 'Every seat of this session is taken.',
    taken,
    capacity,
  });

/** Read `workshops.capacity` off a nested session row. */
function workshopCapacity(session: unknown): number | null {
  return workshopOf(session)?.capacity ?? null;
}
