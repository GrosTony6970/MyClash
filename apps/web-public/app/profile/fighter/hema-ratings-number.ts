import { failureCode, responseFailure } from '@myclash/api-client';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';

export type HemaNumberProblem = 'notDigits' | 'taken';

/**
 * The number a save sends, or undefined when the box still holds the saved one. The API refuses a
 * number that is not digits, and an old profile may hold one: a save that did not touch it leaves it
 * out, so it never blocks the rest of the page.
 */
export function changedHemaNumber(typed: string, saved: string): string | undefined {
  const number = typed.trim();
  return number === saved.trim() ? undefined : number;
}

/** What is wrong with a changed number; `taken` is the one the last save was refused for. */
export function hemaNumberProblem(
  changed: string | undefined,
  taken: string | null,
): HemaNumberProblem | null {
  if (changed === undefined) return null;
  if (!/^\d{0,10}$/.test(changed)) return 'notDigits';
  return changed === taken ? 'taken' : null;
}

/** Is this refused save the one of a number that another profile holds? */
export async function refusedForTakenNumber(response: Response): Promise<boolean> {
  const failure = responseFailure(response.status, await response.json().catch(() => undefined));
  return failureCode(failure) === HEMA_RATINGS_ID_TAKEN_CODE;
}
