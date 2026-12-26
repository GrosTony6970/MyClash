import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed, pagedReadOrFault } from '../../../common/database-failed';
import { READ_PAGE } from '../../../common/postgrest-in-list';
import { readEveryRowById } from '../../../common/read-every-row-by-id';
import type { Plan, PlanRow } from './plan-change';

/** The columns of a bar that `apply_schedule_change` writes back (0357), and its id. */
export const BAR_COLUMNS =
  'id, day_index, sort_order, block_type, label, name_kind, competition_id, competition_phase, ' +
  'competition_round, workshop_id, lice_count, start_time, end_time, color_hex, generated_at';

/** The same of a bout, through the Tournament that puts it in the Event. */
export const BOUT_COLUMNS =
  'id, lice_id, scheduled_at, planned_duration_override_minutes, pinned, ' +
  'phases!inner(tournaments!inner(event_id))';

type Db = Pick<SupabaseClient, 'from'>;

async function readBars(db: Db, eventId: string): Promise<PlanRow[]> {
  const { data, error } = await db
    .from('event_programme_blocks')
    .select(BAR_COLUMNS)
    .eq('event_id', eventId);
  if (error) throw databaseFailed('the read of event_programme_blocks', error);
  return (data ?? []) as unknown as PlanRow[];
}

async function readBouts(db: Db, eventId: string): Promise<PlanRow[]> {
  const { rows } = await pagedReadOrFault('the read of matches', () =>
    readEveryRowById<PlanRow>((after) => {
      const page = db
        .from('matches')
        .select(BOUT_COLUMNS)
        .eq('phases.tournaments.event_id', eventId)
        .order('id')
        .limit(READ_PAGE);
      return (after === undefined ? page : page.gt('id', after)) as never;
    }),
  );
  // Without the embed, which only says which Event the bout is in.
  return rows.map((bout) => ({
    id: bout.id,
    lice_id: bout['lice_id'],
    scheduled_at: bout['scheduled_at'],
    planned_duration_override_minutes: bout['planned_duration_override_minutes'],
    pinned: bout['pinned'],
  }));
}

/** The bars and the places of the bouts of an Event, as they are now. */
export async function readPlan(db: Db, eventId: string): Promise<Plan> {
  const [bars, bouts] = await Promise.all([readBars(db, eventId), readBouts(db, eventId)]);
  return { bars, bouts };
}
