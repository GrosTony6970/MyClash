import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { announcesOnPublish, asEventKind } from '@myclash/types';
import { isPublicTournamentEmbed } from '../../../common/auth/competition-visibility';
import { logReason } from '../../../common/log-reason';
import { NotificationSchedulerService } from '../../../workers/notification-scheduler.worker';
import { SupabaseService } from '../../supabase/supabase.service';
import { isWorkshopNews, WORKSHOP_NEWS_EMBED } from '../../workshops/workshop-visibility';
import { accountEmails } from '../account-emails';
import * as texts from '../notice-texts/notice-texts';
import { tellTournamentAdmins } from '../tournament-notice';
import { dutyMessage, type DutyMessage, groupDuties } from '../../referees/duty-units';
import { lockMessageOf } from './lock-message';
import { lockedDuties } from './locked-duties';
import { loadSwissRoundContext } from './swiss-round-context';
import { workshopSessionWords } from './workshop-session-words';
import { databaseFailed } from '../../../common/database-failed';

interface ContactRow {
  id: string;
  claimed_by_user_id: string | null;
  email: string | null;
}

/**
 * Cap on a single publish announcement, so one pathological organisation
 * cannot wedge the publish request that triggers it.
 */
export const MAX_PUBLISH_FANOUT = 5000;

@Injectable()
export class NotificationEventsService {
  private readonly logger = new Logger(NotificationEventsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly scheduler: NotificationSchedulerService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /**
   * Send again the lock messages of an Event's locked duties, or of one Tournament's, as a draft
   * goes to published or running (rulings 186, 190, 191): the send gate dropped each while it was a
   * draft's. An Event skips the duties of a Tournament that is not live (193). The gate still
   * decides each one. A duty told before an unpublish is told again. One message per duty: a crew
   * held bout by bout is one row per bout.
   */
  async lockedDutiesPublished(eventId: string, tournamentId: string | null): Promise<void> {
    const duties = groupDuties(await lockedDuties(this.supabase, eventId, tournamentId));
    const sent = await Promise.allSettled(
      duties.flatMap((duty) =>
        duty.live.length > 0
          ? [this.assignmentChanged(duty.lead.id, { resend: true, about: dutyMessage(duty) })]
          : [],
      ),
    );
    // One that fails stops no other; the publish stands whatever is sent.
    for (const one of sent) if (one.status === 'rejected') this.logger.warn(logReason(one.reason));
  }

  /**
   * The referee's lock message, about the duty of this row. `resend`: sent again on purpose, past the
   * job its first send left (ruling 186: one the send gate dropped still holds its job id for a day).
   * `about`: the duty and the live rows that hold it, this row alone when absent. A duty that changed
   * since its last message is told again, and one that did not is not (`lock-message.ts`).
   */
  async assignmentChanged(
    assignmentId: string,
    {
      resend = false,
      about = { duty: assignmentId, rowIds: [assignmentId] },
    }: { resend?: boolean; about?: DutyMessage } = {},
  ): Promise<void> {
    const message = await lockMessageOf(
      { supabase: this.supabase, logger: this.logger },
      assignmentId,
      about,
    );
    if (!message) return;
    await this.scheduler.sendImmediate(message, { replace: resend });
  }

  /**
   * Tell the people booked on a session that it will not run: a confirmed seat, and a place on the
   * waitlist, which is lost too. A read of the bookings that fails throws: read as "nobody
   * booked", a session removed after it (`deleteSession`) would take their bookings untold.
   */
  async workshopCancelled(sessionId: string): Promise<void> {
    // Not for a draft Workshop, nor in a draft or test Event (operator rulings, 2026-11-09):
    // a session of one was never announced. Asked before the people are read.
    const workshop = await this.supabase.service
      .from('workshop_sessions')
      .select(WORKSHOP_NEWS_EMBED)
      .eq('id', sessionId)
      .maybeSingle();
    if (workshop.error)
      throw new Error(`Session ${sessionId} unreadable: ${workshop.error.message}`);
    if (!isWorkshopNews((workshop.data as { workshops?: never } | null)?.workshops)) {
      return this.logger.log(`Dropped workshop_cancelled for ${sessionId}: not announced`);
    }
    const { title, when } = await workshopSessionWords(this.supabase, sessionId);
    const { data: enrollments, error } = await this.supabase.service
      .from('workshop_enrollments')
      .select('user_id')
      .eq('workshop_session_id', sessionId)
      .in('status', ['confirmed', 'waitlisted']);
    if (error) throw new Error(`Bookings of session ${sessionId} unreadable: ${error.message}`);

    const personIds = ((enrollments ?? []) as Array<{ user_id: string | null }>)
      .map((enrollment) => enrollment.user_id)
      .filter((id): id is string => Boolean(id));
    const contacts = await this.getContacts(personIds);

    await Promise.all(
      contacts.map((contact) => {
        if (!contact.claimed_by_user_id) return undefined;
        return this.scheduler.sendImmediate({
          kind: 'workshop_cancelled',
          entityId: sessionId,
          userId: contact.claimed_by_user_id,
          ...texts.workshopCancelled(title, when),
          url: '/notifications',
          email: contact.email,
        });
      }),
    );
  }

  async waitlistPromoted(sessionId: string, personId: string): Promise<void> {
    const [{ title, when }, contact] = await Promise.all([
      workshopSessionWords(this.supabase, sessionId),
      this.getContact(personId),
    ]);
    if (!contact?.claimed_by_user_id) return;

    await this.scheduler.sendImmediate({
      kind: 'waitlist_promoted',
      entityId: sessionId,
      userId: contact.claimed_by_user_id,
      ...texts.waitlistPromoted(title, when),
      url: '/notifications',
      email: contact.email,
    });
  }

  async resultsPublished(tournamentId: string): Promise<void> {
    const { data: tournament, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, status, events(status, event_kind)')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw new Error(`Results notice: Tournament read failed: ${error.message}`);
    // Not for a draft or test Event (rulings 196, 197). Asked before a job exists: see `CHECKS`.
    if (!isPublicTournamentEmbed(tournament))
      return this.logger.log(`Dropped results_published for ${tournamentId}: hidden or gone`);

    const text = texts.resultsPublished((tournament as { name: string }).name);
    const { data: registrations, error: registrationsError } = await this.supabase.service
      .from('registrations')
      .select('person_id')
      .eq('tournament_id', tournamentId);
    if (registrationsError) throw databaseFailed('the read of registrations', registrationsError);
    const personIds = ((registrations ?? []) as Array<{ person_id: string | null }>)
      .map((registration) => registration.person_id)
      .filter((id): id is string => Boolean(id));
    const contacts = await this.getContacts(personIds);

    await Promise.all(
      contacts.map((contact) => {
        if (!contact.claimed_by_user_id) return undefined;
        return this.scheduler.sendImmediate({
          kind: 'results_published',
          entityId: tournamentId,
          userId: contact.claimed_by_user_id,
          ...text,
          url: '/notifications',
          email: contact.email,
          preference: 'results_published',
        });
      }),
    );
  }

  /**
   * To the club's admins: the Tournament is over, and its final ranking waits for them (level Fighters).
   * Not waited for: a send retries for minutes when Redis is down, and a scoring pad may wait on this.
   * `waits` names who is level: another tie on the same day is another notice.
   */
  finalPlacesWait(tournamentId: string, waits: string): void {
    const deps = {
      supabase: this.supabase,
      notifications: this.scheduler,
      logger: this.logger,
      domain: this.config?.get<string>('DOMAIN') ?? 'myclash.localhost',
    };
    void tellTournamentAdmins(deps, tournamentId, {
      kind: 'final_places_wait',
      name: 'The final ranking notice',
      page: 'finalranking',
      subject: `${tournamentId}-${waits}`,
      text: texts.finalPlacesWait,
    });
  }

  /**
   * Tell a Swiss field that the next round is paired.
   *
   * Fired from the COMMIT path, which under decision 3 runs automatically when
   * the previous round's last bout completes — so this is the moment a fighter
   * learns their next opponent and piste, and there is no organiser action to
   * hang it off instead.
   *
   * Suppressed unless the Tournament and its Event are public (ruling 198): trying
   * the format out in a draft, or in a test Event, must not message the whole field.
   *
   * The bye holder IS notified. Sitting a round out is information they need as
   * much as a pairing, and they are the one person who would otherwise hear
   * nothing at all.
   */
  async swissRoundPublished(roundId: string): Promise<void> {
    const round = await loadSwissRoundContext(this.supabase, roundId);
    if (!round) return;

    const personByRegistration = await this.swissRecipients(round.phaseId, round.roundNumber);
    if (personByRegistration.size === 0) return;

    const contacts = await this.getContacts([...personByRegistration.values()]);
    const byPerson = new Map(contacts.map((contact) => [contact.id, contact]));

    const jobs = [...personByRegistration.entries()].flatMap(([registrationId, personId]) => {
      const contact = byPerson.get(personId);
      if (!contact?.claimed_by_user_id) return [];
      return [
        {
          kind: 'swiss_round_published' as const,
          entityId: roundId,
          userId: contact.claimed_by_user_id,
          ...texts.swissRound(round.tournamentName, round.roundNumber),
          body: round.opponentLine(registrationId),
          url: round.url,
          email: contact.email,
          preference: 'swiss_round_published' as const,
        },
      ];
    });
    if (jobs.length === 0) return;

    await this.scheduler.sendImmediateBulk(jobs);
    this.logger.log(`swiss_round_published round=${roundId} recipients=${jobs.length}`);
  }

  /**
   * Who is still in the round: registrationId → persons.id.
   *
   * A withdrawal takes no part from its round on, so telling them who they
   * "face" would be wrong as well as unwanted.
   */
  private async swissRecipients(
    phaseId: string,
    roundNumber: number,
  ): Promise<Map<string, string>> {
    const { data, error } = await this.supabase.service
      .from('swiss_entrants')
      .select('registration_id, withdrawn_at_round, registrations ( person_id )')
      .eq('phase_id', phaseId);
    if (error) throw databaseFailed('the read of swiss_entrants', error);

    const byRegistration = new Map<string, string>();
    for (const entrant of (data ?? []) as Array<{
      registration_id: string;
      withdrawn_at_round: number | null;
      registrations?: { person_id?: string | null } | null;
    }>) {
      if (entrant.withdrawn_at_round !== null && entrant.withdrawn_at_round <= roundNumber) {
        continue;
      }
      const personId = entrant.registrations?.person_id;
      if (personId) byRegistration.set(entrant.registration_id, personId);
    }
    return byRegistration;
  }

  /**
   * Tell an organiser's followers that they published a new event.
   *
   * Called ONLY after the compare-and-set in EventsService.writePublishedEvent
   * (publishEvent and updateEvent), which stamps events.first_published_at and
   * so guarantees this runs at most once per event. That guard lives in the DB rather than here
   * because BullMQ's jobId dedupe expires with removeOnComplete (24h), and an
   * unpublish/republish a week later would otherwise re-spam every follower.
   *
   * The follower read is inlined rather than delegated to
   * OrganizationFollowsService so NotificationsModule does not have to depend
   * on FollowsModule for one select.
   */
  async organizerPublishedEvent(eventId: string): Promise<void> {
    const { data: event, error: eventError } = await this.supabase.service
      .from('events')
      .select('id, name, slug, city, start_date, event_kind, organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (eventError) throw databaseFailed('the read of events', eventError);
    const row = event as {
      id: string;
      name: string;
      slug: string | null;
      city: string | null;
      start_date: string | null;
      event_kind: string | null;
      organization_id: string | null;
    } | null;
    if (!row || !row.organization_id) return;
    // Only standard events announce. Test events are invisible on every public
    // surface so they must not notify either; club events ARE public, but a
    // recurring club night announcing itself to every follower of the
    // organisation reads as spam.
    if (!announcesOnPublish(asEventKind(row.event_kind))) return;

    const { data: org, error: orgError } = await this.supabase.service
      .from('organizations')
      .select('name')
      .eq('id', row.organization_id)
      .maybeSingle();
    if (orgError) throw databaseFailed('the read of organizations', orgError);
    const orgName = (org as { name?: string | null } | null)?.name;

    const { data: follows, error: followsError } = await this.supabase.service
      .from('organization_follows')
      .select('follower_user_id')
      .eq('followed_organization_id', row.organization_id)
      .eq('notify_new_event', true)
      .limit(MAX_PUBLISH_FANOUT + 1);
    if (followsError) throw databaseFailed('the read of organization_follows', followsError);
    let followerIds = ((follows ?? []) as Array<{ follower_user_id: string }>).map(
      (f) => f.follower_user_id,
    );
    if (followerIds.length === 0) return;
    if (followerIds.length > MAX_PUBLISH_FANOUT) {
      this.logger.warn(
        `Organisation ${row.organization_id} has more than ${MAX_PUBLISH_FANOUT} followers; truncating the publish announcement.`,
      );
      followerIds = followerIds.slice(0, MAX_PUBLISH_FANOUT);
    }

    // Each follower's own account address, in one read (ruling 215). Not a roster row's: a
    // follower may be on no roster. An account with no address is told by push only, if it has one.
    const emailByUser = await accountEmails(
      { supabase: this.supabase, logger: this.logger },
      followerIds,
      `New-Event notice of ${eventId}`,
    );

    const detail = [row.start_date, row.city].filter(Boolean).join(' · ');
    const text = texts.newEvent(orgName, row.name, detail);
    const url = row.slug ? `/e/${row.slug}/home` : '/';

    await this.scheduler.sendImmediateBulk(
      followerIds.map((userId) => ({
        kind: 'organizer_published_event' as const,
        entityId: eventId,
        userId,
        ...text,
        url,
        email: emailByUser.get(userId) ?? null,
        preference: 'organizer_updates' as const,
      })),
    );
  }

  private async getContact(personId: string): Promise<ContactRow | null> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id, claimed_by_user_id, email')
      .eq('id', personId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of persons', error);
    return (data as ContactRow | null) ?? null;
  }

  private async getContacts(personIds: string[]): Promise<ContactRow[]> {
    if (personIds.length === 0) return [];
    // A read that failed is no empty list: every caller must fail rather than tell nobody (the
    // results notice by ruling 192, a removed session before its bookings go; Swiss catches it).
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id, claimed_by_user_id, email')
      .in('id', personIds);
    if (error)
      throw new Error(`Contacts of ${personIds.length} people unreadable: ${error.message}`);
    return (data ?? []) as ContactRow[];
  }
}
