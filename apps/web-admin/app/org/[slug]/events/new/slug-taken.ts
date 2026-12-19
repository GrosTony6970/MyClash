import { failureCode, type ApiFailure } from '@myclash/api-client';

type Translate = (key: string, values?: Record<string, string>) => string;

/**
 * The new-Event form's words for an address another Event uses (409 `event_slug_taken`, ruling
 * 1052), in the reader's language, with the free address the server suggests when it found one.
 * `null` for any other failure: the caller's `failureMessage` says it.
 */
export function slugTakenMessage(failure: ApiFailure, t: Translate): string | null {
  if (failureCode(failure) !== 'event_slug_taken') return null;
  const suggestion = failure.kind === 'http' ? failure.details?.['suggestion'] : null;
  return typeof suggestion === 'string'
    ? t('organizer.newEvent.validation.slugTakenTry', { suggestion })
    : t('organizer.newEvent.validation.slugTaken');
}
