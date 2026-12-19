import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { isKnownStatus, statusLabelKey } from '@myclash/types/word-keys';

type Translate = (key: string, values?: Record<string, string>) => string;

/** One sentence per button, whole literal keys (the i18n sweep reads them as text). */
const SWITCH_KEYS = new Map<unknown, string>([
  ['published', 'organizer.events.statusChanged.publish'],
  ['draft', 'organizer.events.statusChanged.unpublish'],
]);

/**
 * The Event's Publish or Unpublish refused because its status is not the one the button moves it
 * from (`event_status_changed`, the API's `event-status-switch.ts`): the page was opened while the
 * Event was a draft, and it has started since. Said with the status now, in the reader's language.
 * Null for any other answer, and for a status or a button this client does not know: the API's own
 * sentence then stays.
 */
export function eventStatusRefusal(failure: ApiFailure, t: Translate): string | null {
  if (failure.kind !== 'http' || failureCode(failure) !== 'event_status_changed') return null;
  const status = failure.details?.['status'];
  const key = SWITCH_KEYS.get(failure.details?.['to']);
  if (!key || typeof status !== 'string' || !isKnownStatus('event', status)) return null;
  return t(key, { status: t(statusLabelKey('event', status)) });
}

/** What the Event pages say when Publish or Unpublish fails. */
export function visibilityFailureMessage(
  failure: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  return eventStatusRefusal(failure, t) ?? failureMessage(failure, t, fallback);
}
