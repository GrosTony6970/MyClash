import { failureCode, type ApiFailure } from '@myclash/api-client';
import { WORKSHOP_SESSION_FULL_CODE } from '@myclash/types';
import type { ConfirmOptions } from '@myclash/ui';
import type { Translator } from '@myclash/next-i18n/client';

/** "12 of 12 seats are taken: add one?" (ruling 1864), or null for any other refusal of a Promote. */
export function overCapacityQuestion(
  failure: ApiFailure,
  name: string,
  t: Translator,
): ConfirmOptions | null {
  if (failure.kind !== 'http' || failureCode(failure) !== WORKSHOP_SESSION_FULL_CODE) return null;
  const { taken, capacity } = failure.details ?? {};
  return {
    title: t('organizer.workshopsPage.overCapacity.title', { name }),
    description: t('organizer.workshopsPage.overCapacity.body', {
      name,
      taken: String(taken),
      capacity: String(capacity),
    }),
    confirmLabel: t('organizer.workshopsPage.overCapacity.yes'),
    cancelLabel: t('common.cancel'),
  };
}

/** Asked before a capacity is saved under the seats already given, or null when it holds them all. */
export function tooFewSeatsQuestion(
  capacity: number,
  sessions: ReadonlyArray<{ confirmedCount: number; status?: string | null }>,
  t: Translator,
): ConfirmOptions | null {
  const live = sessions.filter((session) => session.status !== 'cancelled');
  const booked = Math.max(0, ...live.map((session) => session.confirmedCount));
  if (booked <= capacity) return null;
  return {
    title: t('organizer.workshopsPage.tooFewSeats.title'),
    description: t('organizer.workshopsPage.tooFewSeats.body', { booked, capacity }),
    confirmLabel: t('organizer.workshopsPage.tooFewSeats.yes'),
    cancelLabel: t('common.cancel'),
  };
}
