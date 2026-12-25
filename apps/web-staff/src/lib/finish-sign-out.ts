import { finishSignOut, type SignOutEnd } from '@myclash/api-client';
import { getApiUrl } from './api-url';

/**
 * The staff app's part in a sign-out made with no network (`FinishSignOut` of `@myclash/ui`).
 *
 * Anna, an organiser, logged out of her app while the wifi was down. Her login serves the staff app too:
 * whoever opened it next chose a piste, and scored, as Anna. Its doors (the start page, the list of pistes, the
 * desks, the sign-in) now end that login first. A PIN session has its own cookie, and stays.
 *
 * The pad comes first:
 *   - A piste's page and a bout's are never held, never loaded again, and never ask.
 *   - A door opens when nobody answers in time, and when the server is in trouble; it asks again behind the page.
 *     So a tablet with a PIN never waits on a fault of `/me`, which it does not use.
 *   - A request is ended when its time is up. One that went on would end the login later, with nobody there to
 *     hear it, and a renewal of that login by the page could land after it.
 */

/** On `staff.` and under `admin.…/staff/`: a piste, a bout, and the worker's own "offline" page. */
const AT_THE_PISTE = /\/(?:lices|matches)\/[^/]+|\/offline$/;

export const isAtThePiste = (path: string): boolean => AT_THE_PISTE.test(path);

/** The start page and the list of pistes: the two that open for an account, and show what is its own. */
const DRAWN_FOR_AN_ACCOUNT = /^(?:\/staff)?\/?(?:lices\/?)?$/;

/** For each of the two requests, `/me` then the sign-out. */
const DOOR_WAIT_MS = 5_000;

let asking: Promise<SignOutEnd> | null = null;

export async function finishAtTheDoor(): Promise<SignOutEnd> {
  // One at a time: the start page leads to the pistes while it asks, and that door asks too.
  asking ??= finishSignOut(getApiUrl(), { waitMs: DOOR_WAIT_MS }).finally(() => {
    asking = null;
  });
  const end = await asking;
  if (end === 'failed') return 'no-network';
  // `ended` loads the page again. Only a page drawn for the account needs it: a desk in use, a PIN being typed
  // and a bout opened meanwhile stay as they are.
  return end === 'ended' && !DRAWN_FOR_AN_ACCOUNT.test(window.location.pathname) ? 'not-owed' : end;
}
