/**
 * The Publish and Unpublish buttons write only from the status the switch allows, an Event's
 * (slice S3, review B1) and a Tournament's (slice S5, ruling 1059.7) alike. Marie opens the Event
 * page while the Lyon Open is a draft; it starts at midnight; she presses Publish in the morning.
 * The button used to write `published` over `running`, and the Event went back to "published" on
 * its first day. A published Tournament completes on its own (`TournamentCompletionService`), and
 * an Unpublish applied late wrote `draft` over `completed`: its results left the public pages. Now
 * each button asks the switch's one rule (`statusToggle`) of the status it read, then
 * writes only while the row still holds that status (`.eq('status', from)`). A status changed
 * since, or between the read and the write, is a 409 that names the status now:
 * `event_status_changed` or `tournament_status_changed`. The Event pages word it, and Claude's
 * `apply_draft` passes its words.
 *
 * The edit forms' status (the PATCH of an Event or of a Tournament) is not this switch: it reopens
 * a completed one, and is left as it is.
 */
import { statusToggle } from '@myclash/types';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

/** The tables a switch moves: the noun its words name, and its refusal's code. */
const SWITCHED = {
  events: { noun: 'Event', code: 'event_status_changed' },
  tournaments: { noun: 'Tournament', code: 'tournament_status_changed' },
} as const;

export type SwitchedTable = keyof typeof SWITCHED;

/** A switch the rule allowed: its table, the status it moves the row from, and the one it writes. */
export interface StatusSwitch {
  table: SwitchedTable;
  from: string;
  to: 'published' | 'draft';
}

/**
 * The refusal's body, with the status now and the switch asked (`details.status`, `details.to`):
 * the owners' 409, and the conflict of Claude's status draft whose row moved since (no id).
 */
export function statusChangedBody(table: SwitchedTable, status: string, to: StatusSwitch['to']) {
  const { noun, code } = SWITCHED[table];
  const verb = to === 'published' ? 'published' : 'set back to draft';
  return {
    code,
    message: `This ${noun} is ${status} now: it cannot be ${verb} from here.`,
    status,
    to,
  };
}

/** The switch to `to` from the status read, or the refusal when the rule does not allow it. */
export function statusSwitch(
  table: SwitchedTable,
  status: unknown,
  to: StatusSwitch['to'],
): StatusSwitch {
  if (statusToggle(status) !== to) {
    throw new ConflictException(statusChangedBody(table, String(status), to));
  }
  return { table, from: String(status), to };
}

/**
 * The refusal of a switch whose write matched no row: the row left `from` between the read and
 * the write. The status is read again, so the words name the status now.
 */
export async function statusChangedRefusal(
  db: SupabaseClient,
  move: StatusSwitch,
  id: string,
): Promise<Error> {
  const { data, error } = await db.from(move.table).select('status').eq('id', id).maybeSingle();
  if (error) return databaseFailed(`the read of ${move.table}`, error);
  if (!data) return new NotFoundException(`This ${SWITCHED[move.table].noun} is gone.`);
  const status = String((data as { status: unknown }).status);
  return new ConflictException(statusChangedBody(move.table, status, move.to));
}

/**
 * The switch's write: `updates` only while the row still holds the status it moves from, else the
 * refusal with the status now. Answers the row as written.
 */
export async function writeStatusSwitch(
  db: SupabaseClient,
  move: StatusSwitch,
  id: string,
  updates: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { data, error } = await db
    .from(move.table)
    .update(updates)
    .eq('id', id)
    .eq('status', move.from)
    .select('*')
    .maybeSingle();
  if (error) throw databaseFailed(`the write of ${move.table}`, error);
  if (!data) throw await statusChangedRefusal(db, move, id);
  return data as Record<string, unknown>;
}
