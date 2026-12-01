import { sideKey } from '@myclash/types/side-key';
import { deriveMatchOutcome } from '../fighters/recent-matches';
import { idOf } from '../matches/bout-sides';
import { sideName } from '../matches/bout-side-labels';
import { sideLabel, type TeamEmbed } from '../matches/side-label';

/**
 * A person's own bouts, side by side key (slice 1c-2b, calls 9 and 10). A side is a Registration
 * or a team (ADR-022). Her own bout is one where a side is one of her Registrations, or her team in
 * that bout, as a Slot holder or a Reserve: she fights the whole team Match (ruling 1106), so her
 * side, score and result are her team's. Which team is hers in a bout: `ownSidesOf`
 * (teams/fought-bouts.ts).
 */

/**
 * The `.or()` filter of her bouts: red or blue by her Registrations, red or blue by her teams, and
 * the bouts she fought, by id. A list adds its clauses only when it holds an id (`in.()` names
 * nothing). Null when all are empty: she has no bout to read.
 */
export function ownBoutsFilter(
  registrationIds: readonly string[],
  teamIds: readonly string[],
  foughtIds: readonly string[] = [],
): string | null {
  const clauses: string[] = [];
  if (registrationIds.length > 0) {
    const list = `(${registrationIds.join(',')})`;
    clauses.push(`red_registration_id.in.${list}`, `blue_registration_id.in.${list}`);
  }
  if (teamIds.length > 0) {
    const list = `(${teamIds.join(',')})`;
    clauses.push(`red_team_id.in.${list}`, `blue_team_id.in.${list}`);
  }
  if (foughtIds.length > 0) clauses.push(`id.in.(${foughtIds.join(',')})`);
  return clauses.length > 0 ? clauses.join(',') : null;
}

/** Her side of one of her bouts. */
export interface OwnBoutSide {
  isRed: boolean;
  /** The other side's Registration, named by a second read; null for a team or an empty side. */
  opponentRegistrationId: string | null;
  /** The other side's team, by name; null for a Registration or an empty side. */
  opponentTeamName: string | null;
  /** Her team, when her side is one; null when she fights for herself. */
  teamName: string | null;
  /** Her result, from the stored winner (`deriveMatchOutcome`); null until the bout is completed. */
  outcome: 'win' | 'loss' | 'draw' | null;
}

/**
 * Her side of a bout row read with its side columns, `winner_team_id` and `TEAM_SIDE_EMBEDS`.
 * `own` holds her side keys in THIS bout (`ownSidesOf`). Two empty sides are never equal: an empty
 * side stays null (`sideKey`).
 */
export function ownBoutSide(row: Record<string, unknown>, own: ReadonlySet<string>): OwnBoutSide {
  const redSideId = sideKey(idOf(row['red_registration_id']), idOf(row['red_team_id']));
  const blueSideId = sideKey(idOf(row['blue_registration_id']), idOf(row['blue_team_id']));
  const winnerSideId = sideKey(idOf(row['winner_registration_id']), idOf(row['winner_team_id']));
  const isRed = redSideId !== null && own.has(redSideId);
  const ownTeam = (isRed ? row['red_team'] : row['blue_team']) as TeamEmbed | null | undefined;
  const otherTeam = (isRed ? row['blue_team'] : row['red_team']) as TeamEmbed | null | undefined;
  return {
    isRed,
    opponentRegistrationId: idOf(isRed ? row['blue_registration_id'] : row['red_registration_id']),
    opponentTeamName: otherTeam ? sideName(sideLabel(null, otherTeam)) : null,
    teamName: ownTeam ? sideName(sideLabel(null, ownTeam)) : null,
    outcome:
      row['status'] === 'completed'
        ? deriveMatchOutcome(
            {
              winnerSideId,
              redSideId,
              blueSideId,
              endReason: (row['end_reason'] as string | null | undefined) ?? null,
            },
            isRed ? 'red' : 'blue',
          )
        : null,
  };
}
