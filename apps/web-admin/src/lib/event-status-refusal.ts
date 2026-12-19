import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { isKnownStatus, statusLabelKey } from '@myclash/types/word-keys';

type Translate = (key: string, values?: Record<string, string>) => string;

/**
 * Per refused switch, the kind of status it names and one sentence per button, whole literal keys
 * (the i18n sweep reads them as text).
 */
const SWITCHES = new Map<unknown, { of: 'event' | 'tournament'; keys: Map<unknown, string> }>([
  [
    'event_status_changed',
    {
      of: 'event',
      keys: new Map([
        ['published', 'organizer.events.statusChanged.publish'],
        ['draft', 'organizer.events.statusChanged.unpublish'],
      ]),
    },
  ],
  [
    'tournament_status_changed',
    {
      of: 'tournament',
      keys: new Map([
        ['published', 'organizer.eventHub.dashboard.tournamentStatusChanged.publish'],
        ['draft', 'organizer.eventHub.dashboard.tournamentStatusChanged.unpublish'],
      ]),
    },
  ],
]);

/**
 * An Event's or a Tournament's Publish or Unpublish refused because its status is not the one the
 * button moves it from (`event_status_changed`, `tournament_status_changed`, the API's
 * `event-status-switch.ts`): the page was opened while it was a draft, and it has started since.
 * Said with the status now, in the reader's language. Null for any other answer, and for a status
 * or a button this client does not know: the API's own sentence then stays.
 */
export function statusRefusal(failure: ApiFailure, t: Translate): string | null {
  if (failure.kind !== 'http') return null;
  const refused = SWITCHES.get(failureCode(failure));
  const status = failure.details?.['status'];
  const key = refused?.keys.get(failure.details?.['to']);
  if (!refused || !key || typeof status !== 'string' || !isKnownStatus(refused.of, status)) {
    return null;
  }
  return t(key, { status: t(statusLabelKey(refused.of, status)) });
}

/** What the Event pages say when an Event's or a Tournament's Publish or Unpublish fails. */
export function visibilityFailureMessage(
  failure: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  return statusRefusal(failure, t) ?? failureMessage(failure, t, fallback);
}
