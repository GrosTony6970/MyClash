import { apiRequest, failureMessage } from '@myclash/api-client';
import type { Translator } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';
import type { AssignAnswer } from '../referees/_components/assign-referee';
import { requestLock } from '../referees/_components/lock-assignments';

/** What the change came to, and what is left to say of the lock: null when it holds as before. */
export interface LockedChange {
  answer: AssignAnswer;
  lockNote: string | null;
}

/**
 * One change of a crew while the Event's referees are locked (UX U4): unlock, change, lock again. It
 * was six steps over two screens while a piste waited. The lock tells only the people whose duty
 * changed (`lock-message.ts`), so nobody else hears of it.
 *
 * It locks again whatever the change came to: a refused one leaves the board as it was. The two races,
 * named: another organiser may change a crew in the second the board is open, which they may do anyway;
 * and a page closed between the requests leaves it unlocked, as the Referees page then shows.
 */
export async function changeWhileLocked(
  eventId: string,
  change: () => Promise<AssignAnswer>,
  t: Translator,
): Promise<LockedChange> {
  const opened = await apiRequest(
    getPublicApiUrl(),
    `/api/v1/events/${eventId}/unlock-referee-assignments`,
    { method: 'POST' },
  );
  if (!opened.ok) {
    const refusal = failureMessage(opened, t, t('organizer.refereesPage.assignmentUnlockFailed'));
    return { answer: { assigned: false, refusal }, lockNote: null };
  }
  const answer = await change();
  // Nothing is confirmed in the organiser's name: a duty that breaks a hard rule is for them to see.
  const locked = await requestLock(eventId, []);
  if (!locked.ok) return { answer, lockNote: t('organizer.changeReferee.stillUnlocked') };
  const { notTold } = locked.data;
  return {
    answer,
    lockNote: notTold > 0 ? t('organizer.changeReferee.notTold', { count: notTold }) : null,
  };
}
