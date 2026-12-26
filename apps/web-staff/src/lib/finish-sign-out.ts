import { finishSignOut, owedSignOut, type SignOutEnd } from '@myclash/api-client';
import { getApiUrl } from './api-url';

/**
 * The staff app's part in a sign-out made with no network (`FinishSignOut` of `@myclash/ui`), of the two logins
 * it opens for: a PIN session, left on this tablet, and an organiser's account, left in any of our apps (one
 * login serves them all). Whoever opened the app next worked, and scored, as the person who left. The doors (the
 * start page, the list of pistes, the desks, the sign-in) now end what was left first, and nothing else: a PIN
 * session stays when it is the account that was left, and the other way round.
 *
 * The pad comes first:
 *   - A piste's page and a bout's are never held, never loaded again, and never ask.
 *   - A door opens when nobody answers in time, and when the server is in trouble; it asks again behind the page.
 *     So a tablet with a PIN never waits on a fault of `/me`, which it does not use.
 *   - A request is ended when its time is up. One that went on would end the login later, with nobody there to
 *     hear it, and a renewal of that login by the page could land after it.
 */
const LOGINS = ['staff', 'account'] as const;

export const isOwedHere = (): boolean => owedSignOut(LOGINS) !== null;

/** On `staff.` and under `admin.…/staff/`: a piste, a bout, and the worker's own "offline" page. */
const AT_THE_PISTE = /\/(?:lices|matches)\/[^/]+|\/offline$/;

export const isAtThePiste = (path: string): boolean => AT_THE_PISTE.test(path);

/** The start page and the list of pistes: the two that open for an account, and show what is its own. */
const DRAWN_FOR_AN_ACCOUNT = /^(?:\/staff)?\/?(?:lices\/?)?$/;

/** Every door but the sign-in is drawn for a PIN session. */
const isDrawnForAPin = (path: string) => !isAtThePiste(path) && !path.endsWith('/login');

/** For each request: the PIN's sign-out, then `/me` and the account's. */
const DOOR_WAIT_MS = 5_000;

type Ended = (typeof LOGINS)[number][];

/** The logins it ended. It stops at one it could not end, so a wifi that hangs is waited for once. */
async function endWhatIsOwed(): Promise<Ended> {
  const ended: Ended = [];
  for (const login of LOGINS) {
    const end = await finishSignOut(getApiUrl(), { logins: [login], waitMs: DOOR_WAIT_MS });
    if (end === 'ended') ended.push(login);
    else if (end !== 'not-owed') break;
  }
  return ended;
}

let asking: Promise<Ended> | null = null;
let signingIn = false;

/**
 * Runs a PIN sign-in with no sign-out beside it: it waits for one that is on its way, and none starts before its
 * answer. Ben typed his PIN while the door still asked for Anna's sign-out: her sign-out was heard after his
 * sign-in, and took his session out of the tablet. Not covered: a door that asks in another tab.
 */
export async function whileSigningIn<T>(signIn: () => Promise<T>): Promise<T> {
  signingIn = true;
  try {
    await asking?.catch(() => undefined);
    return await signIn();
  } finally {
    signingIn = false;
  }
}

export async function finishAtTheDoor(): Promise<SignOutEnd> {
  if (signingIn) return 'not-owed';
  // One at a time: the start page leads to the pistes while it asks, and that door asks too.
  asking ??= endWhatIsOwed().finally(() => {
    asking = null;
  });
  const ended = await asking;
  // `ended` loads the page again. Only a page drawn for who left needs it: a desk in use by somebody else, a PIN
  // being typed and a bout opened meanwhile stay as they are.
  const path = window.location.pathname;
  const isTheirs =
    (ended.includes('staff') && isDrawnForAPin(path)) ||
    (ended.includes('account') && DRAWN_FOR_AN_ACCOUNT.test(path));
  // Else the page shows; what is still owed is asked for again behind it (`isOwed`, in `FinishSignOut`).
  return isTheirs ? 'ended' : 'not-owed';
}
