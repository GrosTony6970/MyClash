import type { PoolRound } from '@myclash/types/tournament-format';

/**
 * The venue each phase of a Tournament runs at (0108, 0164; one per pool round since 0314): the
 * ONE shape of it, for the venue doors and the Tournament list's "Venue(s)" column. Finals run
 * with the bracket, so they have no key of their own; Swiss has one.
 */
export type PhaseVenue = { id: string; name: string } | null;

export interface TournamentPhaseVenues {
  /** Each pool round that has a venue, by round. */
  pools: Array<{ round: PoolRound; venue: PhaseVenue }>;
  swiss: PhaseVenue;
  bracket: PhaseVenue;
}

/** No venue for any phase: an unknown Tournament's answer, and so a hidden one's. */
export const noPhaseVenues = (): TournamentPhaseVenues => ({
  pools: [],
  swiss: null,
  bracket: null,
});

/** A `tournament_phase_venues` row, with its venue embedded. */
export interface PhaseVenueRow {
  phase_kind: string;
  round: number | null;
  venues: { id: string; name: string } | null;
}

/** The columns `phaseVenuesOf` reads. */
export const PHASE_VENUE_COLUMNS = 'phase_kind, round, venues(id, name)';

/** The rows of one Tournament as its phase venues; a kind not known here is left out. */
export function phaseVenuesOf(rows: readonly PhaseVenueRow[]): TournamentPhaseVenues {
  const out = noPhaseVenues();
  for (const row of rows) {
    const venue = row.venues ? { id: String(row.venues.id), name: String(row.venues.name) } : null;
    if (row.phase_kind === 'pool') out.pools.push({ round: (row.round ?? 1) as PoolRound, venue });
    else if (row.phase_kind === 'swiss') out.swiss = venue;
    else if (row.phase_kind === 'bracket') out.bracket = venue;
  }
  out.pools.sort((a, b) => a.round - b.round);
  return out;
}
