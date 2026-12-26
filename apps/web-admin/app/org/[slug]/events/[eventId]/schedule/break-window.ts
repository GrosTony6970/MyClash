import { hhmmToMinutes } from '@myclash/time';

const CLOCK = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;
/** A bar can end at midnight: dragged to the bottom of the board, it does. */
const MIDNIGHT = '24:00';

export type BreakWindow =
  | { kind: 'ok'; startHHMM: string; endHHMM: string }
  | { kind: 'unreadable' }
  | { kind: 'ends-too-early' };

/** The text as typed is judged, never the padded one: ":30" is an hour not typed yet, not half past
 *  midnight. */
function clockOf(text: string): string | null {
  const typed = text.trim();
  return CLOCK.test(typed) ? typed.padStart(5, '0') : null;
}

/**
 * What the two time fields of a bar say, as the server takes them ("9:30" goes as "09:30", and an end
 * at "00:00" is the midnight the day ends on). Judged before anything is sent: a new start goes first
 * and moves the rest of the day with it, so an end refused after it left the whole day moved. Pure.
 */
export function readBreakWindow(start: string, end: string): BreakWindow {
  const startHHMM = clockOf(start);
  const typedEnd = end.trim() === MIDNIGHT ? MIDNIGHT : clockOf(end);
  if (!startHHMM || !typedEnd) return { kind: 'unreadable' };
  const endHHMM = typedEnd === '00:00' ? MIDNIGHT : typedEnd;
  if (hhmmToMinutes(endHHMM) <= hhmmToMinutes(startHHMM)) return { kind: 'ends-too-early' };
  return { kind: 'ok', startHHMM, endHHMM };
}
