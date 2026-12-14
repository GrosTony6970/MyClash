/**
 * One notice to the people who run an Event: the members of its club who may act on it, admins and
 * owners. Each is told apart, so one send that fails does not stop the rest. The log names the notice
 * (`what`), never a person.
 */
import type { Logger } from '@nestjs/common';
import { logReason, unreadable } from '../../common/log-reason';
import type {
  NotificationSchedulerService,
  ScheduledNotificationJob,
} from '../../workers/notification-scheduler.worker';
import { rolesAtLeast } from '../organizations/organizations.service';
import type { SupabaseService } from '../supabase/supabase.service';
import { accountEmails } from './account-emails';

export interface ClubAdminsDeps {
  supabase: SupabaseService;
  notifications: Pick<NotificationSchedulerService, 'sendImmediate'>;
  logger: Pick<Logger, 'warn' | 'error'>;
}

/** Throws when the admins cannot be read; a send that fails is logged. */
export async function tellClubAdmins(
  d: ClubAdminsDeps,
  organizationId: string,
  what: string,
  notice: Omit<ScheduledNotificationJob, 'userId' | 'email'>,
): Promise<void> {
  const { data, error } = await d.supabase.service
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', organizationId)
    .in('role', rolesAtLeast('admin'));
  if (error) throw unreadable('the read of organization_members', error);
  const userIds = ((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id);
  if (userIds.length === 0) {
    d.logger.warn(`${what} has no recipient`);
    return;
  }
  const emails = await accountEmails(d, userIds, what);
  const failures: unknown[] = [];
  for (const userId of userIds) {
    try {
      await d.notifications.sendImmediate({
        ...notice,
        userId,
        email: emails.get(userId) ?? null,
      });
    } catch (cause) {
      failures.push(cause);
    }
  }
  if (failures.length > 0) {
    d.logger.error(
      `${what} was not sent to ${failures.length} of ${userIds.length} organisers: ${logReason(failures[0])}`,
    );
  }
}
