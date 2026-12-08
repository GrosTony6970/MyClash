'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { seatsShort, type TeamDuels } from '@/lib/duel-seats';
import { useTeamList } from '../../teams/useTeams';

/**
 * "Paris has 3 seats for 4 duels" (slice 6 plan, Q2): a line per team with fewer seats than the
 * most duels of a phase, in the warning ink. A warning only: no save waits for it. The Teams screen
 * gives its own list, read again after each of its writes, so the line follows a size changed there.
 *
 * The live region stays in the page, empty, while no team is short: a screen reader announces a
 * `status` region's change only once the region is already there.
 */
export function DuelSeatsLines({
  teams,
  teamDuels,
}: {
  teams: readonly { name: string; size: number }[];
  teamDuels: TeamDuels | null;
}) {
  const { t } = useI18n();
  return (
    <div role="status" data-testid="duel-seats-warning">
      {seatsShort(teams, teamDuels).map((short, i) => (
        <p key={i} className="text-xs font-medium text-warning">
          {short.seats === 1
            ? t('organizer.tournaments.settings.duels.seatShort', {
                team: short.team,
                duels: short.duels,
              })
            : t('organizer.tournaments.settings.duels.seatsShort', {
                team: short.team,
                seats: short.seats,
                duels: short.duels,
              })}
        </p>
      ))}
    </div>
  );
}

/**
 * The same lines on the settings tab, beside the duel fields (B11b mounts it): the Tournament's
 * teams by the Teams screen's read, against the counts as the form holds them.
 */
export function DuelSeatsWarning({
  tournamentId,
  teamDuels,
}: {
  tournamentId: string;
  teamDuels: TeamDuels | null;
}) {
  const list = useTeamList(tournamentId);
  return <DuelSeatsLines teams={list.teams} teamDuels={teamDuels} />;
}
