/**
 * The ONE way a login ends in a browser: web-admin and web-public both leave through `leaveLogin`, and
 * their root layouts, and web-staff's, finish what it could not (`finishSignOut`, drawn by `FinishSignOut` of `@myclash/ui`).
 */
import { fetchMe } from './me';
import {
  owedSignOut,
  oweSignOut,
  settleSignOut,
  whileEnding,
  type LoginKind,
  type OwedSignOut,
} from './owed-note';
import { apiRequest, type ApiResult } from './request';

/** How long a sign-out waits for the server: the page changes all the same. */
const SIGN_OUT_WAIT_MS = 5_000;
/** How long `finishSignOut` waits for each request, unless the app says: cut sooner, a server that is only slow would never be heard. */
const FINISH_WAIT_MS = 30_000;

/** The request that ends each kind of login. */
const ENDS: Record<LoginKind, { method: string; path: string }> = {
  account: { method: 'POST', path: '/api/v1/auth/logout' },
  guest: { method: 'DELETE', path: '/api/v1/guest-sessions/me' },
  staff: { method: 'POST', path: '/api/v1/staff-auth/logout' },
};

/** The server ended the login, or knows of none to end. */
export const isSignOutHeard = (answer: ApiResult<unknown>) =>
  answer.ok || (answer.kind === 'unauthenticated' && answer.status === 401);

const nothingKept = () => undefined;

/**
 * Ends a login, then leaves the page. The answer is what takes the login out of this browser: after 5
 * seconds the page changes all the same, and the request goes on behind the next one. When it has not come,
 * the browser notes that the sign-out is owed (`finishSignOut`). `forget` removes what the app keeps of
 * that person on the device. Nothing here throws, so the page always changes.
 */
export async function leaveLogin(
  apiUrl: string,
  login: LoginKind,
  to: string,
  forget: () => void = nothingKept,
): Promise<void> {
  const { method, path } = ENDS[login];
  const mine: OwedSignOut = { login, at: Date.now() };
  let ended = false;
  const over = apiRequest<unknown>(apiUrl, path, { method, keepalive: true }).then((result) => {
    if (!isSignOutHeard(result)) return;
    ended = true;
    settleSignOut(login);
  });
  await Promise.race([over, new Promise((done) => setTimeout(done, SIGN_OUT_WAIT_MS))]);
  forget();
  if (!ended) oweSignOut(apiUrl, mine);
  // Until the next page comes this one lives on, and asks for her things again: a login that has not
  // ended yet would bring them back.
  // Called with nothing: `forget` may take a store, and would take the event for one.
  window.addEventListener('pagehide', () => forget(), { once: true });
  window.location.assign(to);
}

/**
 * `ended`: the login is over, and the page on screen may have been drawn with it. `not-owed`: nothing to end.
 * `no-network`: no answer can come. `failed`: the server is there, slow or in trouble, and the login lives.
 */
export type SignOutEnd = 'ended' | 'not-owed' | 'no-network' | 'failed';

/**
 * Ends the login a sign-out left open (`owedSignOut`), unless another one took its place: Ben, or the same
 * person, may have signed in since, in any of our apps. That login is younger than the sign-out: the server says
 * how old it is, the browser how long ago she left, so neither needs the other's clock. "Nobody" is no proof that
 * hers is over: `/me` says it too when the login could not be renewed just then.
 *
 * The race: somebody signs in while this asks `/me`. The sign-in removes the note, so it is read again before
 * the login is ended. Not covered: a sign-in whose answer crosses that last request is ended with it.
 */
export async function finishSignOut(
  apiUrl: string,
  asked: { forget?: () => void; waitMs?: number; logins?: readonly LoginKind[] } = {},
): Promise<SignOutEnd> {
  const owed = owedSignOut(asked.logins);
  const { forget = nothingKept, waitMs = FINISH_WAIT_MS } = asked;
  return owed === null ? 'not-owed' : whileEnding(() => endOwed(apiUrl, owed, forget, waitMs));
}

async function endOwed(
  apiUrl: string,
  owed: OwedSignOut,
  forget: () => void,
  waitMs: number,
): Promise<SignOutEnd> {
  const wait = () => AbortSignal.timeout(waitMs);
  const { login: left } = owed;
  // `/me` knows no PIN. The staff app lets no PIN sign-in run beside this (`whileSigningIn`).
  const other = left === 'staff' ? null : await whoIsThere(apiUrl, owed, wait());
  if (other !== null) return other;
  const { method, path } = ENDS[left];
  const answer = await apiRequest<unknown>(apiUrl, path, { method, signal: wait() });
  if (!isSignOutHeard(answer)) return 'failed';
  settleSignOut(left);
  // What this page has brought back since goes too.
  forget();
  return 'ended';
}

/** Null when it is still the person who left; else why there is nothing to end now. */
async function whoIsThere(
  apiUrl: string,
  { login: left, at }: OwedSignOut,
  signal: AbortSignal,
): Promise<SignOutEnd | null> {
  const leftAgo = (Date.now() - at) / 1000;
  const me = await fetchMe(apiUrl, { signal });
  if (owedSignOut([left])?.at !== at) return 'not-owed';
  if (!me.ok) return me.kind === 'network' ? 'no-network' : 'failed';
  const { type, login_age_s: age = Infinity } = me.data;
  // The age is in whole seconds, one off at most: a login made just before she left is hers.
  const isYounger = age + 1 < leftAgo;
  // An account on a guest's phone took her place, whatever its age: `/me` ends the guest's cookie then.
  const isAnother =
    left === 'guest'
      ? type === 'claimed' || (type === 'guest' && isYounger)
      : type === 'claimed' && isYounger;
  if (!isAnother) return null;
  settleSignOut(left);
  return 'not-owed';
}
