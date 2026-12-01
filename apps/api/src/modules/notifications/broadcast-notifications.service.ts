import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { insertAuditLog } from '../../common/audit-log';
import { inListChunks } from '../../common/postgrest-in-list';
import {
  profileRecipients,
  type BroadcastRecipient,
  type ProfileRecipientsDeps,
} from './broadcast-profile-recipients';
import { instructorRecipients, workshopAttendeeIds } from './broadcast-workshop-recipients';
import type { SendBroadcastNotificationDto } from './dto/notifications.dto';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { storedReason } from '../../common/log-reason';

export type BroadcastSeverity = 'info' | 'warning' | 'alert';
export type BroadcastTargetType =
  | 'all'
  | 'fighters'
  | 'referees'
  | 'fighters_and_referees'
  | 'specific_persons'
  | 'workshop_attendees'
  | 'instructors';

interface EventRow {
  id: string;
  organization_id: string;
  slug?: string | null;
  name?: string | null;
}

interface RecipientRow {
  id: string;
  person_id: string | null;
  user_id: string | null;
  email: string | null;
}

const TARGET_TYPES: BroadcastTargetType[] = [
  'all',
  'fighters',
  'referees',
  'fighters_and_referees',
  'specific_persons',
  'workshop_attendees',
  'instructors',
];
const SEVERITIES: BroadcastSeverity[] = ['info', 'warning', 'alert'];

@Injectable()
export class BroadcastNotificationsService {
  private readonly logger = new Logger(BroadcastNotificationsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly scheduler: NotificationSchedulerService,
  ) {}

  async sendBroadcast(
    eventId: string,
    actorUserId: string,
    dto: SendBroadcastNotificationDto,
  ): Promise<{ id: string; recipientCount: number }> {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');

    const title = dto.title?.trim() ?? '';
    const body = dto.body?.trim() ?? '';
    if (!TARGET_TYPES.includes(dto.targetType as BroadcastTargetType)) {
      throw new BadRequestException('Invalid notification target');
    }
    if (!SEVERITIES.includes(dto.severity as BroadcastSeverity)) {
      throw new BadRequestException('Invalid notification severity');
    }
    if (!title || !body) throw new BadRequestException('Title and body are required');

    const recipients = this.dedupeRecipients(await this.resolveRecipients(eventId, dto));
    if (recipients.length === 0) throw new BadRequestException('No recipients matched');

    return this.dispatchBroadcast(
      eventId,
      actorUserId,
      {
        severity: dto.severity as BroadcastSeverity,
        targetType: dto.targetType as BroadcastTargetType,
        title,
        body,
        tournamentId: dto.tournamentId ?? null,
      },
      recipients,
    );
  }

  /**
   * Send a message to an explicit set of event persons WITHOUT the org-admin gate.
   * The caller MUST have authorized the actor (e.g. a workshop instructor
   * messaging their own enrollees). Reuses the broadcast pipeline so the message
   * lands in delivery history + the recipients' notifications surface.
   */
  async sendToEventPersons(
    eventId: string,
    actorUserId: string,
    personIds: string[],
    title: string,
    body: string,
  ): Promise<{ id: string; recipientCount: number }> {
    const t = title.trim();
    const b = body.trim();
    if (!t || !b) throw new BadRequestException('Title and body are required');
    const ids = Array.from(new Set(personIds));
    if (ids.length === 0) throw new BadRequestException('At least one recipient is required');

    const recipients = this.dedupeRecipients(await this.getPersonsByIds(eventId, ids));
    if (recipients.length === 0) throw new BadRequestException('No recipients matched');

    return this.dispatchBroadcast(
      eventId,
      actorUserId,
      { severity: 'info', targetType: 'specific_persons', title: t, body: b, tournamentId: null },
      recipients,
    );
  }

  /** Persist the broadcast + recipients, audit, and fan out immediate deliveries. */
  private async dispatchBroadcast(
    eventId: string,
    actorUserId: string,
    params: {
      severity: BroadcastSeverity;
      targetType: BroadcastTargetType;
      title: string;
      body: string;
      tournamentId: string | null;
    },
    recipients: BroadcastRecipient[],
  ): Promise<{ id: string; recipientCount: number }> {
    const { severity, targetType, title, body, tournamentId } = params;

    const { data: broadcast, error: broadcastError } = await this.supabase.service
      .from('event_broadcast_notifications')
      .insert({
        event_id: eventId,
        actor_user_id: actorUserId,
        severity,
        target_type: targetType,
        title,
        body,
        recipient_count: recipients.length,
      })
      .select('id, recipient_count')
      .single();
    if (broadcastError || !broadcast) {
      throw databaseFailed('the write of event_broadcast_notifications', broadcastError ?? {});
    }

    const broadcastId = (broadcast as { id: string }).id;
    const { data: insertedRecipients, error: recipientsError } = await this.supabase.service
      .from('event_broadcast_recipients')
      .insert(
        recipients.map((recipient) => ({
          broadcast_id: broadcastId,
          person_id: recipient.personId,
          user_id: recipient.userId,
          // Only a roster row's address is saved. A referee with no roster row here gave this
          // Event no address, and every member of its organisation may read these rows: his
          // account's own address rides on his job alone (ruling 216).
          email: recipient.personId ? recipient.email : null,
          delivery_status: 'queued',
        })),
      )
      .select('id, person_id, user_id, email');
    if (recipientsError)
      throw databaseFailed('the write of event_broadcast_recipients', recipientsError);

    await this.audit(actorUserId, eventId, {
      broadcastId,
      severity,
      targetType,
      tournamentId,
      recipientCount: recipients.length,
    });

    await this.queueDeliveries(
      broadcastId,
      { severity, title, body },
      (insertedRecipients ?? []) as RecipientRow[],
      recipients,
    );

    return { id: broadcastId, recipientCount: recipients.length };
  }

  /**
   * One immediate job per saved recipient. The broadcast is already persisted at this point. A
   * queue failure is a DELIVERY failure, not a write failure — record it on the recipient row
   * and keep going, rather than 500-ing a request whose durable effect succeeded.
   */
  private async queueDeliveries(
    broadcastId: string,
    { severity, title, body }: { severity: BroadcastSeverity; title: string; body: string },
    saved: RecipientRow[],
    recipients: BroadcastRecipient[],
  ): Promise<void> {
    // The addresses that were not saved with their recipient, by account.
    const ownAddress = new Map(
      recipients
        .filter((recipient) => !recipient.personId)
        .map((recipient) => [recipient.userId, recipient.email]),
    );
    await Promise.all(
      saved.map(async (recipient) => {
        try {
          await this.scheduler.sendImmediate({
            kind: 'organizer_broadcast',
            entityId: broadcastId,
            recipientId: recipient.id,
            userId: recipient.user_id ?? recipient.id,
            forceEmail: !recipient.user_id,
            title,
            body,
            url: '/notifications',
            email: recipient.person_id ? recipient.email : ownAddress.get(recipient.user_id),
            emailSubject: title,
            severity,
          });
        } catch (err) {
          // Never the queue's own sentence: it can name the job id, which holds an account id, and
          // the Platform log shows the stored one.
          const message = storedReason(err);
          this.logger.error(
            `broadcast ${broadcastId}: failed to queue delivery for recipient ${recipient.id}: ${message}`,
          );
          const { error } = await this.supabase.service
            .from('event_broadcast_recipients')
            .update({ delivery_status: 'failed', error: message })
            .eq('id', recipient.id);
          if (error) {
            reportDatabaseFault(
              'the write of event_broadcast_recipients',
              error,
              'notifications/broadcasts',
            );
          }
        }
      }),
    );
  }

  async listEventBroadcasts(eventId: string, actorUserId: string) {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');

    const { data, error } = await this.supabase.service
      .from('event_broadcast_notifications')
      .select('id, severity, target_type, title, body, recipient_count, created_at')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw databaseFailed('the read of event_broadcast_notifications', error);
    return (data ?? []).map((row) => this.mapBroadcast(row as Record<string, unknown>));
  }

  async listUserBroadcasts(userId: string) {
    const { data, error } = await this.supabase.service
      .from('event_broadcast_recipients')
      .select(
        'id, delivery_status, delivered_at, event_broadcast_notifications ( id, event_id, severity, target_type, title, body, created_at, events ( slug, name, timezone ) )',
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw databaseFailed('the read of event_broadcast_recipients', error);

    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
      const broadcast = row['event_broadcast_notifications'] as Record<string, unknown> | null;
      const event = broadcast?.['events'] as Record<string, unknown> | null;
      return {
        id: row['id'],
        broadcastId: broadcast?.['id'],
        eventId: broadcast?.['event_id'],
        eventSlug: event?.['slug'] ?? null,
        eventName: event?.['name'] ?? null,
        // The inbox shows a message's time on its Event's clock (quick-win M5). `events.timezone`
        // is NOT NULL (migration 0102): no fallback.
        eventTimezone: event?.['timezone'],
        severity: broadcast?.['severity'],
        targetType: broadcast?.['target_type'],
        title: broadcast?.['title'],
        body: broadcast?.['body'],
        createdAt: broadcast?.['created_at'],
        deliveryStatus: row['delivery_status'],
        deliveredAt: row['delivered_at'],
      };
    });
  }

  private async getEvent(eventId: string): Promise<EventRow> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, organization_id, slug, name')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException(`Event ${eventId} not found`);
    return data as EventRow;
  }

  private async resolveRecipients(
    eventId: string,
    dto: SendBroadcastNotificationDto,
  ): Promise<BroadcastRecipient[]> {
    if (dto.targetType === 'all') return this.getPersonsForEvent(eventId);
    if (dto.targetType === 'specific_persons') {
      const personIds = Array.from(new Set(dto.personIds ?? []));
      if (personIds.length === 0) throw new BadRequestException('At least one person is required');
      const persons = await this.getPersonsByIds(eventId, personIds);
      if (persons.length !== personIds.length) {
        throw new BadRequestException('All selected persons must belong to this event');
      }
      return persons;
    }
    if (dto.targetType === 'fighters') return this.getFighterRecipients(eventId, dto.tournamentId);
    if (dto.targetType === 'referees') return this.getRefereeRecipients(eventId, dto.tournamentId);
    // The two Workshop audiences (rulings 533, 534) ignore a Tournament, as "all" does.
    if (dto.targetType === 'workshop_attendees') {
      return this.getPersonsByIds(
        eventId,
        await workshopAttendeeIds(this.recipientDeps(), eventId),
      );
    }
    if (dto.targetType === 'instructors')
      return instructorRecipients(this.recipientDeps(), eventId);
    const [fighters, referees] = await Promise.all([
      this.getFighterRecipients(eventId, dto.tournamentId),
      this.getRefereeRecipients(eventId, dto.tournamentId),
    ]);
    return [...fighters, ...referees];
  }

  private async getPersonsForEvent(eventId: string): Promise<BroadcastRecipient[]> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id, claimed_by_user_id, email')
      .eq('event_id', eventId)
      .order('family_name', { ascending: true });
    if (error) throw databaseFailed('the read of persons', error);
    return this.mapPersons(data ?? []);
  }

  private async getPersonsByIds(
    eventId: string,
    personIds: string[],
  ): Promise<BroadcastRecipient[]> {
    // An Event's Workshop attendees or fighters can be hundreds: a list that long outgrows the
    // request line, so it is read in pieces (`IN_LIST_MAX`, fewer rows than a read's cut).
    const recipients: BroadcastRecipient[] = [];
    for (const piece of inListChunks(personIds)) {
      const { data, error } = await this.supabase.service
        .from('persons')
        .select('id, claimed_by_user_id, email')
        .eq('event_id', eventId)
        .in('id', piece);
      if (error) throw databaseFailed('the read of persons', error);
      recipients.push(...this.mapPersons(data ?? []));
    }
    return recipients;
  }

  private async getTournamentIds(eventId: string, tournamentId?: string): Promise<string[]> {
    if (tournamentId) {
      const { data, error } = await this.supabase.service
        .from('tournaments')
        .select('id')
        .eq('event_id', eventId)
        .eq('id', tournamentId);
      if (error) throw databaseFailed('the read of tournaments', error);
      if (!data || (data as Array<unknown>).length === 0) {
        throw new BadRequestException('Tournament must belong to this event');
      }
      return [tournamentId];
    }

    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of tournaments', error);
    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  }

  private async getFighterRecipients(
    eventId: string,
    tournamentId?: string,
  ): Promise<BroadcastRecipient[]> {
    const tournamentIds = await this.getTournamentIds(eventId, tournamentId);
    if (tournamentIds.length === 0) return [];

    const { data: registrations, error: registrationError } = await this.supabase.service
      .from('registrations')
      .select('person_id')
      .in('tournament_id', tournamentIds)
      .in('status', ['registered', 'checked_in', 'done']);
    if (registrationError) throw databaseFailed('the read of registrations', registrationError);

    const personIds = Array.from(
      new Set(
        ((registrations ?? []) as Array<{ person_id: string | null }>)
          .map((row) => row.person_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (personIds.length === 0) return [];
    return this.getPersonsByIds(eventId, personIds);
  }

  private async getRefereeRecipients(
    eventId: string,
    tournamentId?: string,
  ): Promise<BroadcastRecipient[]> {
    // Post-0063: referee_* tables key on person_id (= global_persons.id).
    // A referee's recipient is his roster row in the Event when he has one
    // (it carries the email + userId), and his account when he has none:
    // `broadcast-profile-recipients.ts`.
    if (tournamentId) {
      await this.getTournamentIds(eventId, tournamentId);
      const { data: phases, error: phasesError } = await this.supabase.service
        .from('phases')
        .select('id')
        .eq('tournament_id', tournamentId);
      if (phasesError) throw databaseFailed('the read of phases', phasesError);
      const phaseIds = ((phases ?? []) as Array<{ id: string }>).map((row) => row.id);
      if (phaseIds.length === 0) return [];

      const [{ data: pools, error: poolsError }, { data: matches, error: matchesError }] =
        await Promise.all([
          this.supabase.service.from('pools').select('id').in('phase_id', phaseIds),
          this.supabase.service.from('matches').select('id').in('phase_id', phaseIds),
        ]);
      if (poolsError) throw databaseFailed('the read of pools', poolsError);
      if (matchesError) throw databaseFailed('the read of matches', matchesError);
      const poolIds = new Set(((pools ?? []) as Array<{ id: string }>).map((row) => row.id));
      const matchIds = new Set(((matches ?? []) as Array<{ id: string }>).map((row) => row.id));

      const { data: assignments, error } = await this.supabase.service
        .from('referee_assignments')
        .select('person_id, pool_id, match_id')
        .eq('event_id', eventId);
      if (error) throw databaseFailed('the read of referee_assignments', error);
      const personIds = Array.from(
        new Set(
          (
            (assignments ?? []) as Array<{
              person_id: string | null;
              pool_id: string | null;
              match_id: string | null;
            }>
          )
            .filter(
              (row) =>
                (row.pool_id && poolIds.has(row.pool_id)) ||
                (row.match_id && matchIds.has(row.match_id)),
            )
            .map((row) => row.person_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      if (personIds.length === 0) return [];
      return this.resolveRefereeRecipients(eventId, personIds);
    }

    const [{ data: qualifications, error: qualificationError }, { data: assignments, error }] =
      await Promise.all([
        this.supabase.service
          .from('referee_qualifications')
          .select('person_id')
          .eq('event_id', eventId)
          .eq('active', true),
        this.supabase.service
          .from('referee_assignments')
          .select('person_id')
          .eq('event_id', eventId),
      ]);
    if (qualificationError) {
      throw databaseFailed('the read of referee_qualifications', qualificationError);
    }
    if (error) throw databaseFailed('the read of referee_assignments', error);

    const personIds = Array.from(
      new Set(
        [
          ...((qualifications ?? []) as Array<{ person_id: string | null }>),
          ...((assignments ?? []) as Array<{ person_id: string | null }>),
        ]
          .map((row) => row.person_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (personIds.length === 0) return [];
    return this.resolveRefereeRecipients(eventId, personIds);
  }

  /** The referees behind a list of profile ids: see `broadcast-profile-recipients.ts`. */
  private resolveRefereeRecipients(
    eventId: string,
    profileIds: string[],
  ): Promise<BroadcastRecipient[]> {
    return profileRecipients(this.recipientDeps(), eventId, profileIds, 'referee');
  }

  private recipientDeps(): ProfileRecipientsDeps {
    return { supabase: this.supabase, logger: this.logger };
  }

  private mapPersons(rows: unknown[]): BroadcastRecipient[] {
    return (rows as Array<Record<string, unknown>>).map((row) => ({
      personId: String(row['id']),
      userId: typeof row['claimed_by_user_id'] === 'string' ? row['claimed_by_user_id'] : null,
      email: typeof row['email'] === 'string' ? row['email'] : null,
    }));
  }

  private dedupeRecipients(recipients: BroadcastRecipient[]): BroadcastRecipient[] {
    const seen = new Set<string>();
    const deduped: BroadcastRecipient[] = [];
    for (const recipient of recipients) {
      const key = recipient.userId
        ? `user:${recipient.userId}`
        : recipient.email
          ? `email:${recipient.email.toLowerCase()}`
          : `person:${recipient.personId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(recipient);
    }
    return deduped;
  }

  private async audit(actorUserId: string, eventId: string, payload: Record<string, unknown>) {
    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: 'event.broadcast_notification_sent',
      entityType: 'event',
      entityId: eventId,
      payload,
    });
  }

  private mapBroadcast(row: Record<string, unknown>) {
    return {
      id: row['id'],
      severity: row['severity'],
      targetType: row['target_type'],
      title: row['title'],
      body: row['body'],
      recipientCount: row['recipient_count'],
      createdAt: row['created_at'],
    };
  }
}
