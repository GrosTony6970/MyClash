import Link from 'next/link';
import type { ReactNode } from 'react';
import type { PublicTeam } from '@myclash/types/public-team';

/**
 * The team links of a Tournament's page (slice 4 plan, A7; calls 6, 18): each team's page by its
 * side key (`sideId`), the key the standings, the Pools and the podium already carry. No wire
 * gains a slug. Only a team of the Tournament's teams list has a page: a Fighter, and every side
 * of an individual Tournament, has no entry, so its name stays text.
 */
export type TeamHrefs = Readonly<Record<string, string>>;

/**
 * The address of a team's page. It encodes the two slugs it is given from the data, so a caller
 * passes them raw; the Event's slug comes from the route, as on every `/e/...` link.
 */
export const teamPagePath = (eventSlug: string, tournamentSlug: string, teamSlug: string) =>
  `/e/${eventSlug}/t/${encodeURIComponent(tournamentSlug)}/team/${encodeURIComponent(teamSlug)}`;

/** Each team's page, by its side key. */
export function teamHrefsOf(
  teams: readonly PublicTeam[],
  eventSlug: string,
  tournamentSlug: string,
): TeamHrefs {
  return Object.fromEntries(
    teams.map((team) => [team.sideId, teamPagePath(eventSlug, tournamentSlug, team.slug)]),
  );
}

/** A side's name: a link to its page where it has one, else the text alone. */
export function sideName(name: string, href: string | undefined): ReactNode {
  return href ? (
    <Link href={href} className="hover:underline">
      {name}
    </Link>
  ) : (
    name
  );
}
