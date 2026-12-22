import { failureCode, responseFailure } from '@myclash/api-client';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';

export type HemaNumberProblem = 'notDigits' | 'taken';

/** What the API takes: up to 10 digits, or '' which clears the number. */
const ACCEPTED = /^\d{0,10}$/;

/** The number in the box, or undefined when it still is the saved one. */
export function changedHemaNumber(typed: string, saved: string): string | undefined {
  const number = typed.trim();
  return number === saved.trim() ? undefined : number;
}

/**
 * The number a save sends, or undefined to leave it out. The API refuses a number that is not digits,
 * and an old profile may hold one: a save that did not touch it leaves it out, so it never blocks the
 * rest of the page. When what the server holds is not known, an untouched one it takes is sent too.
 */
export function hemaNumberToSend(
  typed: string,
  saved: string,
  serverUnknown: boolean,
): string | undefined {
  const changed = changedHemaNumber(typed, saved);
  if (changed !== undefined || !serverUnknown) return changed;
  return ACCEPTED.test(typed.trim()) ? typed.trim() : undefined;
}

/** What is wrong with the number to send; `taken` is the one the last save was refused for. */
export function hemaNumberProblem(
  toSend: string | undefined,
  taken: string | null,
): HemaNumberProblem | null {
  if (toSend === undefined) return null;
  if (!ACCEPTED.test(toSend)) return 'notDigits';
  return toSend === taken ? 'taken' : null;
}

/** Is this refused save the one of a number that another profile holds? */
export async function refusedForTakenNumber(response: Response): Promise<boolean> {
  const failure = responseFailure(response.status, await response.json().catch(() => undefined));
  return failureCode(failure) === HEMA_RATINGS_ID_TAKEN_CODE;
}
