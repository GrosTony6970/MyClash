import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseService } from '../supabase/supabase.service';
import type { SubscribeDto, UpdateNotificationPreferencesDto } from './dto/notifications.dto';
import { databaseFailed } from '../../common/database-failed';

export interface SubscriptionResponse {
  id: string;
  endpoint: string;
}

export interface NotificationPreferencesResponse {
  matchStartingMinutesBefore: number;
  workshopStartingMinutesBefore: number;
  refereeStartingMinutesBefore: number;
  scheduleChanges: boolean;
  resultsPublished: boolean;
  organizerUpdates: boolean;
  swissRoundPublished: boolean;
  fightbook: boolean;
  recapReady: boolean;
  enabled: boolean;
}

const DEFAULT_PREFERENCES: NotificationPreferencesResponse = {
  matchStartingMinutesBefore: 10,
  workshopStartingMinutesBefore: 15,
  refereeStartingMinutesBefore: 10,
  scheduleChanges: true,
  resultsPublished: true,
  // Following an organiser is already an explicit opt-in, so the follow
  // itself is the consent; this toggle exists to turn it back off.
  organizerUpdates: true,
  // A Swiss round pairs itself the moment the previous one ends, so this is
  // how a fighter learns their next opponent. On by default for the same
  // reason results_published is: entering the tournament is the consent.
  swissRoundPublished: true,
  // FightBook is opt-in already (its own switch, off by default): switching it on is the consent.
  fightbook: true,
  // One message for each Event, and only when there is something to open (ruling 1914).
  recapReady: true,
  enabled: true,
};

@Injectable()
export class NotificationsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly config: ConfigService,
  ) {}

  getVapidPublicKey(): { publicKey: string } {
    const publicKey = this.config.get<string>('VAPID_PUBLIC_KEY')?.trim();
    if (!publicKey) {
      throw new BadRequestException('VAPID_PUBLIC_KEY is not configured');
    }
    return { publicKey };
  }

  /**
   * One address, one account (operator ruling 238). An address is a browser's: the account that
   * turns phone alerts on in that browser takes it, and the account that held it stops ringing
   * there. One write on the address itself (unique since 0219), so two accounts never hold it.
   */
  async subscribe(
    userId: string,
    dto: SubscribeDto,
    userAgent: string | undefined,
  ): Promise<SubscriptionResponse> {
    const { data, error } = await this.supabase.service
      .from('push_subscriptions')
      .upsert(
        {
          user_id: userId,
          endpoint: dto.endpoint,
          p256dh_key: dto.keys.p256dh,
          auth_key: dto.keys.auth,
          user_agent: userAgent ?? null,
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: 'endpoint' },
      )
      .select('id, endpoint')
      .single();

    if (error) throw databaseFailed('the write of push_subscriptions', error);

    return data as SubscriptionResponse;
  }

  /** By the address: the browser always knows it, where a row id was lost at the first reload. */
  async unsubscribe(userId: string, endpoint: string): Promise<{ deleted: true }> {
    const { error } = await this.supabase.service
      .from('push_subscriptions')
      .delete()
      .eq('user_id', userId)
      .eq('endpoint', endpoint);

    if (error) throw databaseFailed('the write of push_subscriptions', error);

    return { deleted: true };
  }

  /**
   * Is this browser's address saved for the caller? A failed read is an error, never "no": on
   * "no" the browser drops the address.
   */
  async isSubscribed(userId: string, endpoint: string): Promise<{ subscribed: boolean }> {
    const { data, error } = await this.supabase.service
      .from('push_subscriptions')
      .select('id')
      .eq('user_id', userId)
      .eq('endpoint', endpoint)
      .maybeSingle();

    if (error) throw new Error(`Push subscription read failed: ${error.message}`);
    return { subscribed: data !== null };
  }

  async getPreferences(userId: string): Promise<NotificationPreferencesResponse> {
    const { data, error } = await this.supabase.service
      .from('notification_preferences')
      .select(
        'match_starting_minutes_before, workshop_starting_minutes_before, ' +
          'referee_starting_minutes_before, schedule_changes, results_published, ' +
          'organizer_updates, swiss_round_published, fightbook, recap_ready, enabled',
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of notification_preferences', error);
    return this.mapPreferences(data as Record<string, unknown> | null);
  }

  async updatePreferences(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferencesResponse> {
    const patch: Record<string, unknown> = {
      user_id: userId,
    };

    if (dto.matchStartingMinutesBefore !== undefined) {
      patch['match_starting_minutes_before'] = String(dto.matchStartingMinutesBefore);
    }
    if (dto.workshopStartingMinutesBefore !== undefined) {
      patch['workshop_starting_minutes_before'] = String(dto.workshopStartingMinutesBefore);
    }
    if (dto.refereeStartingMinutesBefore !== undefined) {
      patch['referee_starting_minutes_before'] = String(dto.refereeStartingMinutesBefore);
    }
    if (dto.scheduleChanges !== undefined) patch['schedule_changes'] = dto.scheduleChanges;
    if (dto.resultsPublished !== undefined) patch['results_published'] = dto.resultsPublished;
    if (dto.organizerUpdates !== undefined) patch['organizer_updates'] = dto.organizerUpdates;
    if (dto.swissRoundPublished !== undefined) {
      patch['swiss_round_published'] = dto.swissRoundPublished;
    }
    if (dto.fightbook !== undefined) patch['fightbook'] = dto.fightbook;
    if (dto.recapReady !== undefined) patch['recap_ready'] = dto.recapReady;
    if (dto.enabled !== undefined) patch['enabled'] = dto.enabled;

    const { data, error } = await this.supabase.service
      .from('notification_preferences')
      .upsert(patch, { onConflict: 'user_id' })
      .select(
        'match_starting_minutes_before, workshop_starting_minutes_before, ' +
          'referee_starting_minutes_before, schedule_changes, results_published, ' +
          'organizer_updates, swiss_round_published, fightbook, recap_ready, enabled',
      )
      .single();

    if (error) throw databaseFailed('the write of notification_preferences', error);
    // Double cast: a concatenated select string defeats Supabase's literal type
    // inference, which then resolves the row type to GenericStringError.
    return this.mapPreferences(data as unknown as Record<string, unknown> | null);
  }

  private mapPreferences(row: Record<string, unknown> | null): NotificationPreferencesResponse {
    if (!row) return DEFAULT_PREFERENCES;

    return {
      matchStartingMinutesBefore: this.toMinutes(
        row['match_starting_minutes_before'],
        DEFAULT_PREFERENCES.matchStartingMinutesBefore,
      ),
      workshopStartingMinutesBefore: this.toMinutes(
        row['workshop_starting_minutes_before'],
        DEFAULT_PREFERENCES.workshopStartingMinutesBefore,
      ),
      refereeStartingMinutesBefore: this.toMinutes(
        row['referee_starting_minutes_before'],
        DEFAULT_PREFERENCES.refereeStartingMinutesBefore,
      ),
      scheduleChanges:
        typeof row['schedule_changes'] === 'boolean'
          ? row['schedule_changes']
          : DEFAULT_PREFERENCES.scheduleChanges,
      resultsPublished:
        typeof row['results_published'] === 'boolean'
          ? row['results_published']
          : DEFAULT_PREFERENCES.resultsPublished,
      organizerUpdates:
        typeof row['organizer_updates'] === 'boolean'
          ? row['organizer_updates']
          : DEFAULT_PREFERENCES.organizerUpdates,
      swissRoundPublished:
        typeof row['swiss_round_published'] === 'boolean'
          ? row['swiss_round_published']
          : DEFAULT_PREFERENCES.swissRoundPublished,
      fightbook:
        typeof row['fightbook'] === 'boolean' ? row['fightbook'] : DEFAULT_PREFERENCES.fightbook,
      recapReady:
        typeof row['recap_ready'] === 'boolean'
          ? row['recap_ready']
          : DEFAULT_PREFERENCES.recapReady,
      enabled: typeof row['enabled'] === 'boolean' ? row['enabled'] : DEFAULT_PREFERENCES.enabled,
    };
  }

  private toMinutes(value: unknown, fallback: number): number {
    const parsed =
      typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  }
}
