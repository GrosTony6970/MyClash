import Link from 'next/link';
import type { PublicTeam } from '@myclash/types/public-team';
import { TeamChip, type Translator } from '@myclash/ui';
import { TeamOutBadge } from '../../_components/TeamOutBadge';
import { TeamRoster } from '../../_components/TeamRoster';
import { teamPagePath } from '../../_components/team-link';

/**
 * The Teams tab of a team Tournament (slice 4 plan, A7; ruling 1246): each team with its colour,
 * its name leading to its page (an out team marked, ruling 1343), and its roster, the captain
 * marked. It lists the teams before any Pool exists. Drawn on the server from the teams list.
 */
export function TeamsPanel({
  teams,
  eventSlug,
  tournamentSlug,
  t,
}: {
  teams: readonly PublicTeam[];
  eventSlug: string;
  tournamentSlug: string;
  t: Translator;
}) {
  return (
    <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {teams.map((team) => (
        <li key={team.slug} className="rounded-xl border border-border bg-surface p-4 shadow-sm">
          <h3 className="mb-2 font-display text-lg font-semibold text-foreground sm:text-xl">
            <TeamChip colour={team.colour} />
            <Link
              href={teamPagePath(eventSlug, tournamentSlug, team.slug)}
              className="hover:underline"
            >
              {team.name}
            </Link>{' '}
            <TeamOutBadge outStatus={team.outStatus} t={t} />
          </h3>
          <TeamRoster size={team.size} members={team.members} t={t} />
        </li>
      ))}
    </ul>
  );
}
