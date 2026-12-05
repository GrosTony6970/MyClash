'use client';

import { TeamChip } from '@myclash/ui';
import { onPisteLabel } from '@myclash/ui/on-piste';
import { useI18n } from '@myclash/next-i18n/client';
import { orderOf, type DeclaredOrders, type DeclaredPlace } from '@myclash/types/lineups';
import type { MatchRow, MatchSummary } from './match-row';

/**
 * The declared pair on the public bout page (slice 5; ruling 1252, Call 18): each team's Order
 * under its own side, red's first as above, from the reveal until the bout ends (the on-piste
 * line's hours). Each team is found by its id: the pair lists its teams by team id, never by
 * colour. Nothing on a bout of Fighters, without a pair, or with a pair that does not hold both
 * sides' teams (a re-fill since).
 */
export function OrdersReveal({
  orders,
  match,
  summary,
}: {
  orders: DeclaredOrders | null;
  match: MatchRow;
  summary: MatchSummary;
}) {
  const { t } = useI18n();
  const ended = match.status === 'completed' || match.status === 'voided';
  // `orderOf` answers the pair's own team, whose places carry the names.
  const placesOf = (teamId: string | null) =>
    teamId && !ended ? (orderOf(orders, teamId)?.places as DeclaredPlace[] | undefined) : undefined;
  const red = placesOf(match.redTeamId);
  const blue = placesOf(match.blueTeamId);
  if (!red || !blue) return null;
  const sides = [
    { side: 'red', name: summary.redName, colour: summary.redColour, places: red },
    { side: 'blue', name: summary.blueName, colour: summary.blueColour, places: blue },
  ];

  return (
    <section className="mt-4 rounded-xl border border-border bg-surface p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">
        {t('tv.orders')}
      </h2>
      <div className="grid grid-cols-2 gap-4">
        {sides.map(({ side, name, colour, places }) => (
          <div key={side} data-testid={`orders-${side}`} className="min-w-0">
            <p className="mb-1 text-sm font-semibold break-words text-foreground">
              <TeamChip colour={colour} />
              {name}
            </p>
            {/* No place numerals: "2. Fighter 3" would mix the place and the number (T12-T14
                review M-3). The order of the lines is the sequence; `role` keeps the list a list
                for screen readers that drop it with its markers. */}
            {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the role of a list with no markers */}
            <ol role="list" className="list-none text-sm break-words text-foreground">
              {places.map((place) => (
                <li key={place.position}>{onPisteLabel(place, t)}</li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}
