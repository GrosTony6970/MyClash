import { isLive } from '../../../common/live-status';
import { readEveryRowOfListOrFault } from '../../../common/read-every-row-in-chunks';
import type { DutyOfUnit } from '../../referees/duty-units';
import type { SupabaseService } from '../../supabase/supabase.service';

type Row = Record<string, unknown> | null;

/** A to-one embed, as PostgREST hands it: an object or a one-element array. */
const one = (value: unknown): Row =>
  (Array.isArray(value) ? (value[0] ?? null) : (value ?? null)) as Row;

/** The phase of a Pool's or a bout's duty, with its Tournament; a piste's has none. */
const phaseOf = (duty: Row): Row =>
  one(one(duty?.['pools'])?.['phases']) ?? one(one(duty?.['matches'])?.['phases']);

/**
 * The locked duties whose lock message goes out again (ruling 186): the send gate dropped it while
 * the duty was a draft's. For a Tournament going live: its duties. For an Event going live: its
 * piste duties and those of a Tournament that is live; one that is completed is over, so its
 * referees are told nothing (ruling 193). Read page by page; a failed read is a plain Error.
 */
export async function lockedDuties(
  supabase: SupabaseService,
  eventId: string,
  tournamentId: string | null,
): Promise<Array<DutyOfUnit & { matches?: unknown }>> {
  const rows = await readEveryRowOfListOrFault<DutyOfUnit & Record<string, unknown>>(
    'the read of the locked duties',
    [eventId],
    (events) =>
      supabase.service
        .from('referee_assignments')
        // One plain string: the schema conformance scan does not read a template.
        .select(
          'id, person_id, role, pool_id, match_id, pools(phases(tournament_id, tournaments(status))), matches(pool_id, swiss_round_id, lice_id, status, phases(tournament_id, tournaments(status)))',
        )
        .in('event_id', events)
        .eq('status', 'confirmed'),
  );
  return rows.filter((duty) => {
    const phase = phaseOf(duty);
    if (tournamentId !== null) return phase?.['tournament_id'] === tournamentId;
    return !phase || isLive(one(phase['tournaments'])?.['status']);
  });
}
