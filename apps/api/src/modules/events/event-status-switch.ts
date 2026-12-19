/**
 * The Publish and Unpublish buttons write only from the status the switch allows (slice S3, review
 * B1). Marie opens the Event page while the Lyon Open is a draft; it starts at midnight; she
 * presses Publish in the morning. The button used to write `published` over `running`, and the
 * Event went back to "published" on its first day. Now each button asks the switch's own rule
 * (`eventStatusToggle`) of the status it read, then writes only while the row still holds that
 * status (`.eq('status', from)`). A status changed since, or between the read and the write, is a
 * 409 `event_status_changed` that names the status now. The Event pages word it, and Claude's
 * `apply_draft` passes its words.
 *
 * The edit form's status (the PATCH) is not this switch: it reopens a completed Event, and is
 * left as it is.
 */
import { eventStatusToggle } from '@myclash/types';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

export const EVENT_STATUS_CHANGED = 'event_status_changed';

/** A switch the rule allowed: the status it moves the Event from, and the one it writes. */
export interface StatusSwitch {
  from: string;
  to: 'published' | 'draft';
}

/** The refusal, with the status now and the switch asked (`details.status`, `details.to`). */
function eventStatusChanged(status: string, to: StatusSwitch['to']): ConflictException {
  const verb = to === 'published' ? 'published' : 'set back to draft';
  return new ConflictException({
    code: EVENT_STATUS_CHANGED,
    message: `This Event is ${status} now: it cannot be ${verb} from here.`,
    status,
    to,
  });
}

/** The switch to `to` from the status read, or the refusal when the rule does not allow it. */
export function statusSwitch(status: unknown, to: StatusSwitch['to']): StatusSwitch {
  if (eventStatusToggle(status) !== to) throw eventStatusChanged(String(status), to);
  return { from: String(status), to };
}

/**
 * The refusal of a switch whose write matched no row: the Event left `from` between the read and
 * the write. The status is read again, so the words name the status now.
 */
export async function statusChangedRefusal(
  db: SupabaseClient,
  eventId: string,
  to: StatusSwitch['to'],
): Promise<Error> {
  const { data, error } = await db.from('events').select('status').eq('id', eventId).maybeSingle();
  if (error) return databaseFailed('the read of events', error);
  if (!data) return new NotFoundException('This Event is gone.');
  return eventStatusChanged(String((data as { status: unknown }).status), to);
}
