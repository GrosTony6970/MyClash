/**
 * Minutes since midnight for a stored wall-clock time: `HH:MM`, or the `HH:MM:SS` Postgres
 * answers. A bar that runs to the day's end reads `24:00`, so 1440 is an answer.
 *
 * The one reader of a time already checked. It checks nothing: a word answers NaN, and an empty
 * text answers 0, as midnight does. A time somebody types is checked first (the Workshop form's
 * `parseHhmm`, `normalizeTime24`).
 */
export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}
