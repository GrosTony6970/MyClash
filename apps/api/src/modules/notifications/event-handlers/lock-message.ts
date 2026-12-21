import type { Logger } from '@nestjs/common';
import type { ScheduledNotificationJob } from '../../../workers/notification-scheduler.worker';
import { fetchRefereeSkillIndex } from '../../matches/referee-assignment-index';
import { ROUND_CODE_INPUTS, roundCodeOrNull } from '../../matches/round-code.helper';
import type { SupabaseService } from '../../supabase/supabase.service';
import * as texts from '../notice-texts/notice-texts';

interface Deps {
  supabase: SupabaseService;
  logger: Pick<Logger, 'warn'>;
}

/**
 * The lock message of the duty this row is of, or null when nobody is to be told: the row is gone, it
 * names nobody, or no account holds the profile. `bouts`: how many rows hold the duty; the message
 * names the bout of a duty that is one bout.
 */
export async function lockMessageOf(
  d: Deps,
  assignmentId: string,
  bouts: number,
): Promise<ScheduledNotificationJob | null> {
  const { data: assignment } = await d.supabase.service
    .from('referee_assignments')
    .select(`id, person_id, role, matches ( match_number_label, ${ROUND_CODE_INPUTS} )`)
    .eq('id', assignmentId)
    .maybeSingle();
  const row = assignment as {
    id: string;
    person_id: string | null;
    role: string | null;
    matches?: { match_number_label?: string | null } | null;
  } | null;
  if (!row?.person_id) return null;

  const contact = await refereeAccount(d, row.id, row.person_id);
  if (!contact) return null;

  const skills = await fetchRefereeSkillIndex(d.supabase.service, [row.role ?? '']);
  return {
    kind: 'assignment_changed',
    entityId: row.id,
    userId: contact.userId,
    ...texts.lockMessage(
      skills.get(row.role ?? '')?.name,
      bouts > 1 ? null : roundCodeOrNull(row.matches),
    ),
    url: '/notifications',
    email: contact.email,
    preference: 'schedule_changes',
  };
}

/**
 * The account behind a duty's referee: the one that holds his profile, with that account's own
 * address (rulings 201, 201a). Not his roster row in the Event: a referee from the directory has
 * none. Not the profile's address: an organiser may have typed it, and nothing keeps it current.
 */
async function refereeAccount(
  { supabase, logger }: Deps,
  dutyId: string,
  globalPersonId: string,
): Promise<{ userId: string; email: string | null } | null> {
  const { data, error } = await supabase.service
    .from('global_persons')
    .select('claimed_by_user_id')
    .eq('id', globalPersonId)
    .maybeSingle();
  if (error) logger.warn(`Lock message of ${dutyId}: profile unreadable: ${error.message}`);
  const userId = (data as { claimed_by_user_id: string | null } | null)?.claimed_by_user_id;
  if (!userId) return null;
  const { status, data: account } = await supabase.getAuthAdminUser(userId);
  if (!account) logger.warn(`Lock message of ${dutyId}: account unreadable: ${status}`);
  return { userId, email: account?.email ?? null };
}
