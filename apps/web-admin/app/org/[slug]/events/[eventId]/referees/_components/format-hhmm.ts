import { formatTime, type AppLocale } from '@myclash/time';

/**
 * A wall-clock time of the referee board, or an em-dash. On the Event's clock (`timeZone`), as the
 * timeline beside it: a card read on the viewer's clock gave another hour for the same Pool.
 */
export function formatHHMM(iso: string | null, locale: AppLocale, timeZone: string): string {
  return formatTime(iso, locale, undefined, timeZone) || '—';
}
