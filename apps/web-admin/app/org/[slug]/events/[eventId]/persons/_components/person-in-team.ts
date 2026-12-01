import type { ApiFailure } from '@myclash/api-client';
import { conflictReason } from '@/lib/named-refusal';

type Translate = (key: string, vars?: Record<string, string>) => string;

/** A team the refusal names, as the API sends it in `params.teams`. */
function teamOf(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const { team, tournament } = value as { team?: unknown; tournament?: unknown };
  if (typeof team !== 'string' || !team) return null;
  return typeof tournament === 'string' && tournament ? `${team} (${tournament})` : team;
}

/**
 * The refusal of a delete of a Person on a team (`person_in_team`, ruling 1107), in the reader's
 * language with the teams in it: "On a team: Lyon Blades (Team Open)." A force delete meets it
 * when a roster save named the Person again during the delete. A Person who left every team has
 * words of their own (`person_fought_for_team`, ruling 1195). Null for any other answer.
 */
export function personInTeamMessage(failure: ApiFailure, t: Translate): string | null {
  if (conflictReason(failure) === 'person_fought_for_team')
    return t('admin.orgPersons.personFoughtForTeam');
  if (conflictReason(failure) !== 'person_in_team' || failure.kind !== 'http') return null;
  const params = failure.details?.['params'] as { teams?: unknown } | undefined;
  const teams = (Array.isArray(params?.teams) ? params.teams : [])
    .map(teamOf)
    .filter((team): team is string => team !== null);
  return teams.length > 0
    ? t('admin.orgPersons.personInTeam', { teams: teams.join(', ') })
    : t('admin.orgPersons.personInTeamUnnamed');
}
