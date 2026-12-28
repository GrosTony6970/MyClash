import {
  computeVenueGroups,
  venueColor,
  LICE_HEADER_HEIGHT_PX,
  VENUE_HEADER_HEIGHT_PX,
} from '@myclash/schedule-core';
import type { TournamentScheduleData } from '../_lib/schedule-grid-data';

/** The names of the venues and of the pistes. They stay in view while the day scrolls (UX U41). */
export function TimetableHeaders({ lices }: Pick<TournamentScheduleData, 'lices'>) {
  const venueGroups = computeVenueGroups(lices);
  const hasAnyVenue = lices.some((l) => Boolean(l.venues));
  // Where the piste names stop: below the venues, or at the top when there is no venue to name.
  const top = hasAnyVenue ? VENUE_HEADER_HEIGHT_PX : 0;
  const pisteRow = { gridRow: 2, top, height: LICE_HEADER_HEIGHT_PX };
  return (
    <>
      {/* Row 1: corner + venue band */}
      <div
        className="sticky left-0 top-0 z-30 bg-surface"
        style={{ gridColumn: 1, gridRow: 1, height: VENUE_HEADER_HEIGHT_PX }}
      />
      {hasAnyVenue
        ? venueGroups.map((g, i) => {
            const tint = venueColor(g.venueId);
            return (
              <div
                key={`venue-${i}`}
                className="sticky top-0 z-20 flex items-center justify-center truncate border-b border-border bg-surface px-2 text-sm font-semibold text-foreground-secondary"
                style={{
                  gridColumn: `${g.startIndex + 2} / span ${g.span}`,
                  gridRow: 1,
                  height: VENUE_HEADER_HEIGHT_PX,
                  ...(tint ?? {}),
                }}
              >
                {g.venueName ?? ''}
              </div>
            );
          })
        : null}

      {/* Row 2: time-label corner + per-lice header */}
      <div className="sticky left-0 z-30 bg-surface" style={{ gridColumn: 1, ...pisteRow }} />
      {lices.map((lice, idx) => (
        <div
          key={`head-${lice.id}`}
          className="sticky z-20 flex flex-col items-center justify-center border-b border-l border-border bg-surface px-1"
          style={{ gridColumn: idx + 2, ...pisteRow }}
        >
          <span className="truncate text-xs font-bold uppercase tracking-wider text-foreground-secondary">
            {lice.name}
          </span>
        </div>
      ))}
    </>
  );
}
