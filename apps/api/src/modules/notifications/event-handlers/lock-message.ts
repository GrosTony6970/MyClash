import { createHash } from 'node:crypto';
import type { Logger } from '@nestjs/common';
import { unreadable } from '../../../common/log-reason';
import type { ScheduledNotificationJob } from '../../../workers/notification-scheduler.worker';
import { fetchRefereeSkillIndex } from '../../matches/referee-assignment-index';
import { ROUND_CODE_INPUTS, roundCodeOrNull } from '../../matches/round-code.helper';
import type { DutyMessage } from '../../referees/duty-units';
import type { SupabaseService } from '../../supabase/supabase.service';
import * as texts from '../notice-texts/notice-texts';

interface Deps {
  supabase: SupabaseService;
  logger: Pick<Logger, 'warn'>;
}

/** A short name the queue takes as a job id (a ':' it refuses). */
const digest = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 32);

/**
 * The lock message of the duty this row is of, or null when nobody is to be told: the row is gone, it
 * names nobody, or no account holds the profile. A read of either that fails throws: nobody was told.
 * An account that cannot be read is still told, on the phone. `rowIds`: the live rows that hold the
 * duty, this one among them; the message names the bout of a duty that is one row.
 *
 * The queue holds one message per duty, and it says which rows it told of, whatever the order they were
 * read in: a duty whose rows are those of its last message is not told again, any other is
 * (`sendImmediate`), one that grew and then went back to its first rows too.
 */
export async function lockMessageOf(
  d: Deps,
  assignmentId: string,
  { duty, rowIds }: DutyMessage,
): Promise<ScheduledNotificationJob | null> {
  const { data: assignment, error } = await d.supabase.service
    .from('referee_assignments')
    .select(`id, person_id, role, matches ( match_number_label, ${ROUND_CODE_INPUTS} )`)
    .eq('id', assignmentId)
    .maybeSingle();
  if (error) throw unreadable(`Lock message of ${assignmentId}: duty unreadable`, error);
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
    subject: digest(duty),
    told: digest([...rowIds].sort().join(' ')),
    userId: contact.userId,
    ...texts.lockMessage(
      skills.get(row.role ?? '')?.name,
      rowIds.length > 1 ? null : roundCodeOrNull(row.matches),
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
  if (error) throw unreadable(`Lock message of ${dutyId}: profile unreadable`, error);
  const userId = (data as { claimed_by_user_id: string | null } | null)?.claimed_by_user_id;
  if (!userId) return null;
  const { status, data: account } = await supabase.getAuthAdminUser(userId);
  if (!account) logger.warn(`Lock message of ${dutyId}: account unreadable: ${status}`);
  return { userId, email: account?.email ?? null };
}
