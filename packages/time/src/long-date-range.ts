import { localeToBcp47, type AppLocale } from './locale';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const LONG_DAY = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } as const;

/**
 * Two calendar days (`YYYY-MM-DD`) in full, each shared part said once: "12–13 December 2026",
 * "30 January – 1 February 2027". For a line that is read slowly; `formatDateRange` is the short
 * one. A day has no hour, so no zone moves it. With one day known, or the end before the start,
 * it says one day; with none, ''.
 */
export function formatLongDateRange(
  startDay: string | null | undefined,
  endDay: string | null | undefined,
  locale: AppLocale,
): string {
  const [start, end] = [startDay, endDay]
    .map((day) => Date.parse(YMD.test(day ?? '') ? `${day}T00:00:00Z` : ''))
    .filter((day) => !Number.isNaN(day));
  if (start === undefined) return '';
  const format = new Intl.DateTimeFormat(localeToBcp47(locale), LONG_DAY);
  if (end === undefined || end <= start) return format.format(start);
  // English sets thin spaces around the dash of "12 – 13 December", French none: one form for both.
  return format
    .formatRange(start, end)
    .replace(/\s/g, ' ')
    .replace(/^(\d+) – /, '$1–');
}
