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
 * `status` region's change only once the region is already there. It has no margin (`m-0` beats a
 * parent's `space-y`), so an empty region puts no gap above the Teams table of a relay team
 * Tournament; the space below the warning is on its last line (B12 review, minor 4).
 */
export function DuelSeatsLines({
  teams,
  teamDuels,
  unread = false,
}: {
  teams: readonly { name: string; size: number }[];
  teamDuels: TeamDuels | null;
  /** The teams read failed: with duels on, a line says the seats were not checked. */
  unread?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div role="status" data-testid="duel-seats-warning" className="m-0">
      {unread && teamDuels !== null && (
        <p className="text-xs font-medium text-warning last:mb-4">
          {t('organizer.tournaments.settings.duels.seatsUnread')}
        </p>
      )}
      {seatsShort(teams, teamDuels).map((one, i) => (
        <p key={i} className="text-xs font-medium text-warning last:mb-4">
          {one.seats === 1
            ? t('organizer.tournaments.settings.duels.seatsShortOne', {
                team: one.team,
                duels: one.duels,
              })
            : t('organizer.tournaments.settings.duels.seatsShort', {
                team: one.team,
                seats: one.seats,
                duels: one.duels,
              })}
        </p>
      ))}
    </div>
  );
}

/**
 * The same lines on the settings tab, beside the duel fields (B11b mounts it): the Tournament's
 * teams by the Teams screen's read, against the counts as the form holds them. A failed read says
 * so (closing review 6b, 3 M7): no warning would read as "every team has its seats".
 */
export function DuelSeatsWarning({
  tournamentId,
  teamDuels,
}: {
  tournamentId: string;
  teamDuels: TeamDuels | null;
}) {
  const list = useTeamList(tournamentId);
  const unread = list.loadFailure !== null;
  return <DuelSeatsLines teams={list.teams} teamDuels={teamDuels} unread={unread} />;
}
