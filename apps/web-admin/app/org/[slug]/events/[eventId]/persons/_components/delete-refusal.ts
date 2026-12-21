import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { REFEREE_LIST_REFUSALS } from '@/lib/referee-reasons';
import { personInTeamMessage } from './person-in-team';

/**
 * Why the server refused a deletion, through `failureMessage`: the server's
 * own reason for a 4xx, and the archived-Event refusal in the reader's
 * language. The page greys its delete buttons from a status read when it
 * opened, and an Event archives itself, so this modal can meet that refusal.
 *
 * Two codes have words of this window's own. `registration_has_started_bouts`: a bout they fight or
 * referee started after the window opened, and the delete's first check met it, before it deleted
 * anything (`assignments.service.ts`); the API's own sentence names the person by an id. The
 * answer does not tell a bout of their own from a running bout of their team, so the whole Event's
 * words say both.
 * `registration_has_bouts`: both force deletes take the unplayed bouts with them, so they answer it
 * only in a race, a bout made or started after their checks (`keyRefusal`, the API's
 * `registration-forfeits.ts`). The shared words send the organiser to "Unassign from", which is what
 * they just did, and which refuses a started bout. The whole-Event delete has emptied the team seats
 * by then, and leaves every Registration of the Person.
 * A referee who has refereed, or who holds a duty of a locked board, is refused before anything goes,
 * in the referee screens' own words (ruling 1066, ADR-019).
 */
export function deleteRefusal(
  failure: ApiFailure,
  scope: 'tournament' | 'event',
  t: (key: string, vars?: Record<string, string>) => string,
): string {
  const code = failureCode(failure);
  if (code === 'registration_has_started_bouts') {
    return scope === 'tournament'
      ? t('admin.orgPersons.deleteStartedBout')
      : t('admin.orgPersons.deleteStartedBoutEvent');
  }
  if (code === 'registration_has_bouts') {
    return scope === 'tournament'
      ? t('admin.orgPersons.deleteMetBout')
      : t('admin.orgPersons.deleteMetBoutEvent');
  }
  const ofReferees = REFEREE_LIST_REFUSALS.get(code);
  if (ofReferees) return t(ofReferees);
  // The empty string for an aborted request, which has no message: the caller
  // falls back to its own localized sentence when the message is blank.
  return (
    personInTeamMessage(failure, t) ??
    failureMessage(failure, t, t('admin.common.serverRejectedDeletion')) ??
    ''
  );
}
