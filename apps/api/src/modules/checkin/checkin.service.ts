import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { SupabaseService } from '../supabase/supabase.service';
import { StaffService } from '../staff/staff.service';
import { tickFromDesk, untickFromDesk } from '../workshops/workshop-check-in';
import { zonedDay } from '@myclash/time';
import { inListChunks, READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { eventZone, unknownZoneWarning } from '../../common/event-clock';
import type { MarkArrivalDto } from './dto';
import { PassService } from './pass.service';
import { queryEventRoster, ROSTER_LIMIT, type RosterPage } from './roster-query';
import {
  mapRosterRow,
  type ArrivalRow,
  type DeskList,
  type DeskToday,
  type NextMatch,
  type RosterEntry,
  type RosterPersonRow,
} from './roster';

/** The desk's answer: the roster, and whether the ceiling cut it short. */
export type RosterList = DeskList<RosterEntry>;

/** Roles allowed to work the desk. See `SCORING_ROLES` in staff.service.ts. */
const DESK_ROLES = ['checkin'] as const;

/**
 * Everything the check-in desk reads and writes.
 *
 * Its own module rather than more of `staff.service.ts`, which is already past
 * 1500 lines and owns a different job (the scoring pad). It borrows exactly one
 * thing from there — `requireStaffWithRole` — so that what an mc_staff session
 * means has a single owner.
 *
 * EVENT-scoped throughout: every method resolves the session first and then
 * filters by that session's `event_id`. A desk account has no Lice assignment,
 * so there is no narrower scope available and none is wanted — a volunteer at
 * the door checks in anyone at the event.
 */
@Injectable()
export class CheckinService {
  private readonly logger = new Logger(CheckinService.name);

  constructor(
    private readonly supabase: SupabaseService,
    // Value imports, not `import type` — a type-only import erases the DI
    // metadata Nest needs to resolve these.
    private readonly staff: StaffService,
    // Resolving a pass token and deciding what to do with the answer are kept
    // apart on purpose: PassService has no opinion about arrival, which is what
    // lets the gear desk adopt scanning later without inheriting this write.
    private readonly pass: PassService,
  ) {}

  /**
   * The whole event roster, each row carrying its arrival state and next bout.
   *
   * Photo comes from `global_persons.photo_url` — local `persons` has none —
   * and the club logo through `persons.club_id`. Both are on the row because
   * the desk's job is confirming the human standing in front of the volunteer:
   * two fighters with similar names is the failure this prevents, and a name
   * alone does not prevent it.
   *
   * `next` is here rather than behind a second endpoint because the desk's
   * Not-arrived tab orders by it — the tab replaced a separate missing-at-risk
   * screen, and the browser cannot order by something it was not sent.
   */
  async listRoster(req: FastifyRequest, limit = ROSTER_LIMIT): Promise<RosterList> {
    const staff = await this.staff.requireStaffWithRole(req, DESK_ROLES);
    const { people, truncated } = await this.queryPeople(staff.event_id, limit);
    if (people.length === 0) return { entries: [], truncated };

    const personIds = people.map((person) => person.id);
    const [arrivals, nextMatches, today] = await Promise.all([
      this.arrivalsFor(staff.event_id, personIds),
      this.nextMatchByPerson(personIds),
      this.deskToday(staff.event_id),
    ]);
    return {
      entries: people.map((person) =>
        mapRosterRow(
          person,
          arrivals.get(person.id) ?? null,
          nextMatches.get(person.id) ?? null,
          today,
        ),
      ),
      truncated,
    };
  }

  /**
   * Mark someone present.
   *
   * An upsert on (event_id, person_id), which the UNIQUE index in 0174 makes
   * idempotent: two volunteers tapping the same name at the same moment produce
   * one row, not a race. It also re-arms a previously undone arrival, which is
   * the "marked by mistake, then they actually showed up" case.
   */
  async markArrived(req: FastifyRequest, personId: string, dto: MarkArrivalDto) {
    const staff = await this.staff.requireStaffWithRole(req, DESK_ROLES);
    await this.assertPersonInEvent(staff.event_id, personId);
    return this.upsertArrival(staff, personId, dto.via);
  }

  /**
   * The QR fast lane: resolve a scanned pass and mark that person present.
   *
   * Auto-marks, with no confirmation tap. That is safe here in a way it would
   * not be from the search box: a search hit can be the wrong Marie, a 256-bit
   * token cannot — which is the difference `event_arrivals.via` exists to
   * record. The scanner stays live and the confirmation stacks up behind it, so
   * a queue of ten is ten scans and a mis-scan is undone without stopping the
   * line.
   *
   * Returns the full desk row rather than the arrival: the overlay renders the
   * same PersonRow the search results use, so the volunteer still sees the face
   * and the club they just admitted.
   */
  async redeemPass(req: FastifyRequest, rawToken: string): Promise<RosterEntry> {
    const staff = await this.staff.requireStaffWithRole(req, DESK_ROLES);
    // Scoped to this session's event, so a pass from another event resolves to
    // nothing here rather than to a person the desk then fails to mark.
    const { personId } = await this.pass.resolve(rawToken, staff.event_id);
    const arrival = await this.upsertArrival(staff, personId, 'qr');

    const [person] = await this.queryPeopleByIds(staff.event_id, [personId]);
    // The token resolved against this event, so the roster row must exist —
    // unless the person was deleted between the two reads.
    if (!person) throw new NotFoundException('pass_not_recognized');
    return mapRosterRow(person, arrival, null, await this.deskToday(staff.event_id));
  }

  /**
   * The ONE writer for an arrival.
   *
   * An upsert on (event_id, person_id), which the UNIQUE index in 0174 makes
   * idempotent: two volunteers tapping the same name at the same moment produce
   * one row, not a race. It also re-arms a previously undone arrival, which is
   * the "marked by mistake, then they actually showed up" case.
   */
  private async upsertArrival(
    staff: { id: string; event_id: string },
    personId: string,
    via: 'search' | 'qr',
  ): Promise<ArrivalRow> {
    const now = new Date().toISOString();
    const { data, error } = await this.supabase.service
      .from('event_arrivals')
      .upsert(
        {
          event_id: staff.event_id,
          person_id: personId,
          state: 'present',
          via,
          marked_by_staff_account_id: staff.id,
          marked_at: now,
          updated_at: now,
        },
        { onConflict: 'event_id,person_id' },
      )
      .select('person_id,state,via,marked_at,reversed_at')
      .single();
    if (error) throw new BadRequestException(error.message);
    // The Workshops whose switch is on tick the person in that day's sessions (rulings 540,
    // 543-547). Awaited before the answer, so an Undo the scan overlay offers runs after it.
    await this.workshopTicks('written', staff.event_id, personId, (warn) =>
      tickFromDesk(this.supabase.service, staff.event_id, personId, now, warn),
    );
    return data as unknown as ArrivalRow;
  }

  /**
   * The Workshop ticks an arrival writes or an undo removes. The arrival is the desk's job: a
   * failed tick does not fail it. It is logged with the person and the Event, and the instructor
   * can tick by hand.
   */
  private async workshopTicks(
    what: 'written' | 'removed',
    eventId: string,
    personId: string,
    write: (warn: (message: string) => void) => Promise<void>,
  ): Promise<void> {
    try {
      await write((message) => this.logger.warn(message));
    } catch (error) {
      this.logger.error(
        `Event ${eventId}: the Workshop ticks of ${personId} were not ${what}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Undo an arrival — a state change, never a delete.
   *
   * Deleting would erase the fact that a mis-tap happened, and "who marked
   * Marie present and then unmarked her" is exactly the question asked when a
   * fighter insists they checked in. The reversal keeps its own actor.
   */
  async undoArrival(req: FastifyRequest, personId: string) {
    const staff = await this.staff.requireStaffWithRole(req, DESK_ROLES);

    const { data, error } = await this.supabase.service
      .from('event_arrivals')
      .update({
        state: 'absent',
        reversed_by_staff_account_id: staff.id,
        reversed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('event_id', staff.event_id)
      .eq('person_id', personId)
      .select('person_id,state,via,marked_at,reversed_at')
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    // The desk's Workshop ticks of the day the undo is pressed go with it (547); a tap stays.
    if (data) {
      const now = new Date().toISOString();
      await this.workshopTicks('removed', staff.event_id, personId, (warn) =>
        untickFromDesk(this.supabase.service, staff.event_id, personId, now, warn),
      );
    }
    // No row means nobody ever marked them, which is already the desired end
    // state. Reporting 404 for an undo that had nothing to undo would make a
    // double-tap look like a failure.
    return data ?? { person_id: personId, state: 'absent', via: null };
  }

  // ── queries ───────────────────────────────────────────────────────────────

  /**
   * Today on the Event's clock, for `arrivedToday` (547). An unknown zone is said. A clock that
   * cannot be read is null, and logged: the desk still lists and marks people, every arrival
   * counting as today's (no "Arrived today"). The scan has written its arrival by then; a failure
   * here must not bounce the pass.
   */
  private async deskToday(eventId: string): Promise<DeskToday | null> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('timezone')
      .eq('id', eventId)
      .maybeSingle();
    if (error) {
      this.logger.error(
        `Event ${eventId}: the clock was not read, no "Arrived today": ${error.message}`,
      );
      return null;
    }
    const timezone = (data as { timezone?: unknown } | null)?.timezone;
    const { zone, unknownZone } = eventZone(timezone);
    if (unknownZone) this.logger.warn(unknownZoneWarning(eventId, timezone));
    return { zone, day: zonedDay(new Date().toISOString(), zone) ?? '' };
  }

  private queryPeople(eventId: string, limit = ROSTER_LIMIT): Promise<RosterPage> {
    return queryEventRoster(this.supabase, eventId, limit);
  }

  /** The same desk projection, for people already identified — the QR lane. */
  private async queryPeopleByIds(eventId: string, personIds: string[]): Promise<RosterPersonRow[]> {
    const { people } = await queryEventRoster(this.supabase, eventId, personIds.length, personIds);
    return people;
  }

  private async arrivalsFor(
    eventId: string,
    personIds: string[],
  ): Promise<Map<string, ArrivalRow>> {
    if (personIds.length === 0) return new Map();
    // One row per Person (unique on event + person), so a piece of 200 cannot pass the cut of
    // 1000: chunked, not paged. The long list is what outgrows the request line (1138).
    const rows: ArrivalRow[] = [];
    for (const piece of inListChunks(personIds)) {
      const { data, error } = await this.supabase.service
        .from('event_arrivals')
        .select('person_id,state,via,marked_at,reversed_at')
        .eq('event_id', eventId)
        .in('person_id', piece);
      if (error) throw new BadRequestException(error.message);
      rows.push(...((data ?? []) as unknown as ArrivalRow[]));
    }
    return new Map(rows.map((row) => [row.person_id, row]));
  }

  /**
   * Each person's soonest scheduled bout.
   *
   * Two hops because `matches` has NO event_id: person → registrations (scoped
   * to this event's tournaments by the registration ids we already hold) →
   * matches on either side.
   */
  private async nextMatchByPerson(personIds: string[]) {
    // Paged by id, piece by piece (1138): PostgREST cuts a read at 1000 rows and says nothing.
    // A refused page is a 400 with the database's text, as every other desk read answers it.
    try {
      const regs = await readEveryRowInChunks<string, { id: string; person_id: string }>(
        personIds,
        (piece, after) => {
          const query = this.supabase.service
            .from('registrations')
            .select('id,person_id')
            .in('person_id', piece)
            .order('id', { ascending: true });
          return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
        },
      );
      const personByReg = new Map(regs.map((r) => [r.id, r.person_id]));
      if (personByReg.size === 0) return new Map<string, never>();

      const matches = await readEveryRowInChunks<string, Record<string, unknown>>(
        [...personByReg.keys()],
        (piece, after) => {
          const ids = piece.join(',');
          const query = this.supabase.service
            .from('matches')
            .select(
              'id,scheduled_at,red_registration_id,blue_registration_id,lices(name),pools(name),phases(tournaments(name))',
            )
            .eq('status', 'scheduled')
            .not('scheduled_at', 'is', null)
            .or(`red_registration_id.in.(${ids}),blue_registration_id.in.(${ids})`)
            .order('id', { ascending: true });
          return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
        },
      );
      return indexEarliestByPerson(matches, personByReg);
    } catch (err) {
      if (err instanceof PageReadFailed) throw new BadRequestException(err.message);
      throw err;
    }
  }

  private async assertPersonInEvent(eventId: string, personId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id')
      .eq('event_id', eventId)
      .eq('id', personId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    // A scan or a stale tab can name someone from another event. Refusing here
    // is what keeps a desk account's reach equal to its own event.
    if (!data) throw new BadRequestException('Person is not on this event roster');
  }
}

/**
 * The earliest match per person, by instant. The pages come by id (1138), not by time, so the
 * earliest is picked here: two bouts are compared by `Date.parse`, not as text (an offset can
 * spell the same moment differently). A tie keeps the first one seen.
 */
function indexEarliestByPerson(
  matches: Array<Record<string, unknown>>,
  personByReg: Map<string, string>,
) {
  const byPerson = new Map<string, NextMatch>();
  for (const match of matches) {
    const sides = [match['red_registration_id'], match['blue_registration_id']];
    for (const regId of sides) {
      const personId = typeof regId === 'string' ? personByReg.get(regId) : undefined;
      if (!personId) continue;
      const held = byPerson.get(personId);
      if (held && Date.parse(held.scheduledAt ?? '') <= Date.parse(String(match['scheduled_at'])))
        continue;
      byPerson.set(personId, {
        scheduledAt: (match['scheduled_at'] as string | null) ?? null,
        liceName: (match['lices'] as { name?: string } | null)?.name ?? null,
        poolName: (match['pools'] as { name?: string } | null)?.name ?? null,
        tournamentName:
          (match['phases'] as { tournaments?: { name?: string } } | null)?.tournaments?.name ??
          null,
      });
    }
  }
  return byPerson;
}
