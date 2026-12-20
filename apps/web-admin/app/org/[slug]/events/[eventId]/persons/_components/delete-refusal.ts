import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { personInTeamMessage } from './person-in-team';

/**
 * Why the server refused a deletion, through `failureMessage`: the server's
 * own reason for a 4xx, and the archived-Event refusal in the reader's
 * language. The page greys its delete buttons from a status read when it
 * opened, and an Event archives itself, so this modal can meet that refusal.
 *
 * One code has words of this window's own. Both force deletes take the unplayed bouts with them, so
 * they answer `registration_has_bouts` only in a race: a bout was made or started after their checks
 * (`keyRefusal`, the API's `registration-forfeits.ts`). The shared words send the organiser to
 * "Unassign from", which is what they just did, and which refuses a started bout. The whole-Event
 * delete has emptied the team seats by then, and leaves every Registration of the Person.
 */
export function deleteRefusal(
  failure: ApiFailure,
  scope: 'tournament' | 'event',
  t: (key: string, vars?: Record<string, string>) => string,
): string {
  if (failureCode(failure) === 'registration_has_bouts') {
    return scope === 'tournament'
      ? t('admin.orgPersons.deleteMetBout')
      : t('admin.orgPersons.deleteMetBoutEvent');
  }
  // The empty string for an aborted request, which has no message: the caller
  // falls back to its own localized sentence when the message is blank.
  return (
    personInTeamMessage(failure, t) ??
    failureMessage(failure, t, t('admin.common.serverRejectedDeletion')) ??
    ''
  );
}
