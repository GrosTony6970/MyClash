import type { Translator } from '@myclash/next-i18n/client';
import {
  incompleteLine,
  lineEndingTooEarly,
  type ExistingSession,
  type IncompleteLine,
  type SessionLine,
} from './session-edits';

const MISSING_KEYS: Record<IncompleteLine['missing'], string> = {
  day: 'organizer.workshopsPage.sessionIncomplete.day',
  start: 'organizer.workshopsPage.sessionIncomplete.start',
  dayAndStart: 'organizer.workshopsPage.sessionIncomplete.dayAndStart',
  end: 'organizer.workshopsPage.sessionIncomplete.end',
};

/** Why the form's sessions cannot be saved, asked before anything is sent; null when they can. */
export function sessionLinesRefusal(
  lines: readonly SessionLine[],
  existing: readonly ExistingSession[],
  tz: string,
  durationMinutes: number | null,
  t: Translator,
): string | null {
  const gone = lines.findIndex((line) => line.gone);
  if (gone >= 0) return t('organizer.workshopsPage.sessionNoLongerExists', { number: gone + 1 });
  const incomplete = incompleteLine(lines, existing, tz, durationMinutes);
  if (incomplete) return t(MISSING_KEYS[incomplete.missing], { number: incomplete.number });
  const tooEarly = lineEndingTooEarly(lines, tz, durationMinutes);
  if (!tooEarly) return null;
  const { start, end } = tooEarly;
  return t('organizer.workshopsPage.sessionEndsTooEarly', { start, end });
}
