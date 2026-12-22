import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

/** A Lice of the Event, with the venue it stands in. */
export interface EventLice {
  id: string;
  name: string;
  sort_order: number | null;
  venue_id: string | null;
}

/** A programme block's phase. Anything but Pools and Swiss runs at the bracket's venue. */
export type PartPhase = 'pool' | 'swiss' | 'bracket' | 'finals';

export interface PartLices {
  /** Every Lice of the Event, in piste order. */
  all: readonly EventLice[];
  /** The Lices one part runs on, in piste order. `round` is the pool round; Swiss and bracket parts have one. */
  of(tournamentId: string, phase: PartPhase, round: number): EventLice[];
  /**
   * How many pistes a part is SIZED on: its Lices, and never fewer than one, so a part whose venue
   * has no piste still gets a bar of its length.
   */
  sizedOn(tournamentId: string, phase: PartPhase, round: number): number;
}

const EVENT_LICE_COLUMNS = 'id, name, sort_order, venue_id';
const PART_VENUE_COLUMNS = 'tournament_id, phase_kind, round, venue_id';

/** A `tournament_phase_venues` row. `round` is never null (0314): 1 for a Swiss or bracket venue. */
interface PartVenueRow {
  tournament_id: string;
  phase_kind: string;
  round: number;
  venue_id: string | null;
}

/**
 * The pistes each part of a Tournament runs on: the one owner for Generate, Suggest and the
 * warning at the draw, so a bar is sized on the pistes its bouts are laid on.
 *
 * A phase tied to a venue (`tournament_phase_venues`, one per pool round since 0314) runs on that
 * venue's Lices only. A phase with no venue runs on every Lice of the Event (ADR-021). Finals run
 * with the bracket, so they take the bracket's venue. A venue with no Lice of the Event gives no
 * piste: Generate then places nothing there and says so.
 *
 * Reads the Event's Lices, and the phase venues of the Tournaments named. A failed read throws.
 */
export async function readPartLices(
  db: SupabaseClient,
  eventId: string,
  tournamentIds: readonly string[],
): Promise<PartLices> {
  const { data: lices, error: licesError } = await db
    .from('lices')
    .select(EVENT_LICE_COLUMNS)
    .eq('event_id', eventId)
    .order('sort_order', { ascending: true });
  if (licesError) throw databaseFailed('the read of lices', licesError);
  if (tournamentIds.length === 0) return partLicesOf((lices ?? []) as EventLice[], []);
  const { data: venues, error: venuesError } = await db
    .from('tournament_phase_venues')
    .select(PART_VENUE_COLUMNS)
    .in('tournament_id', [...tournamentIds]);
  if (venuesError) throw databaseFailed('the read of tournament_phase_venues', venuesError);
  return partLicesOf((lices ?? []) as EventLice[], (venues ?? []) as PartVenueRow[]);
}

const keyOf = (tournamentId: string, kind: string, round: number) =>
  `${tournamentId}:${kind}:${round}`;

/** The pure half of `readPartLices`: the rows as they were read. */
function partLicesOf(lices: readonly EventLice[], venues: readonly PartVenueRow[]): PartLices {
  const venueByKey = new Map<string, string>();
  for (const row of venues) {
    if (row.venue_id)
      venueByKey.set(keyOf(row.tournament_id, row.phase_kind, row.round), row.venue_id);
  }
  const of = (tournamentId: string, phase: PartPhase, round: number): EventLice[] => {
    const kind = phase === 'pool' || phase === 'swiss' ? phase : 'bracket';
    const venueId = venueByKey.get(keyOf(tournamentId, kind, kind === 'pool' ? round : 1));
    return venueId ? lices.filter((l) => l.venue_id === venueId) : [...lices];
  };
  return {
    all: lices,
    of,
    sizedOn: (tournamentId, phase, round) => of(tournamentId, phase, round).length || 1,
  };
}
