/**
 * Renew the login once on a 401, then send the request once more (rulings 131, 153).
 *
 * The login cookie lasts an hour; the refresh cookie lasts thirty days. Only `GET /api/v1/me`
 * turns the one into the other (the API's `AuthService.getMe`, the one route that takes a reply
 * to set cookies on). Paul taps Follow after lunch: his hour is up, the tap answers 401, and
 * until this he had to reload the page. Now the client asks `/me` once and, when it answers
 * `claimed` (or a server error, or nobody answers: see `renewLogin`), sends the same request again — once. A second
 * 401 is the answer.
 *
 * `apiRequest` (web-admin, web-public) and `createApiClient` (web-staff) both fetch through
 * `fetchRenewingLogin`, so the three apps renew the same way. The pad's queue sends its hits and
 * cards through it too (`SyncEngine.postExchange`): an organiser who scores for more than an hour.
 *
 * It does nothing:
 *   - on a server: web-public's server pages forward the login cookie by hand and have no jar a
 *     renewed cookie could land in;
 *   - for `/me` itself, which never answers 401 (signed out is a 200 `anonymous`);
 *   - for the identity doors (`/api/v1/auth/*`, `/api/v1/staff-auth/*`): they make or read an
 *     identity themselves, and their 401 is their answer — a wrong password or PIN, no PIN
 *     session. Sent twice, a wrong PIN would spend two tries of its throttle (10 an hour);
 *   - for a body that can be read only once (a stream);
 *   - for a 403, or anything but a 401;
 *   - while the page ends a login that was left (`finishSignOut`): what it asked for before it was held is
 *     refused, and a renewal that answered after the sign-out would bring that login back.
 * A PIN session (web-staff's `mc_staff`) is not renewable: `/me` answers for the personal login,
 * so a refused PIN request is retried at most once and answers its own 401.
 *
 * The race it handles: several requests refused at the same moment (a page loading its reads).
 * They share one `/me` call rather than spend the refresh token once each; every one of them
 * retries when that call answers. A 401 that lands just after that call settled asks `/me` once
 * more — cheap, the login is fresh by then. The shared call is not keyed by base URL: each app
 * has one API origin in the browser. It ignores a caller's abort signal; a caller that aborted
 * meanwhile gets `aborted` from its retry.
 *
 * Not covered: a raw `fetch`. The ones left ask an identity door, or a public address without the login
 * (`no-raw-api-fetch` counts them, and refuses one that sends the login). The organiser routes answer an expired login 401 too: many controllers turn a
 * missing identity into `'anonymous'`, and `assertOrgRole` asks it to sign in (ruling 154).
 */

import type { MeSession } from './me';
import { isEndingLogin } from './owed-note';

export const ME_PATH = '/api/v1/me';

const IDENTITY_DOORS = ['/api/v1/auth/', '/api/v1/staff-auth/'];

let renewing: Promise<boolean> | null = null;

/**
 * Ask `/me` to renew the login; true when the refused request is worth sending again.
 *
 * That is when `/me` answers that the login is back, and also when it answers a server
 * error (ruling 302): it renews the login first and reads the role and the clubs after it, so a
 * fault of those reads (a server error since ruling 295) still carries the renewed cookies. Read
 * as "login not back", it showed a false refusal. A login that did not come back answers 401 again.
 *
 * And when nobody answers at all: nobody said that the login is over. The network went as the pad renewed it, and
 * the first 401 told the crew "signed out" and closed the bout; sent again, the hit meets the same dead network
 * and the pad says "offline".
 *
 * Exported for a request `fetch` cannot make: web-public's photo upload goes through
 * `XMLHttpRequest` for its progress, and renews through here (`send-queue.ts` `photoSender`).
 */
export function renewLogin(baseUrl: string): Promise<boolean> {
  if (isEndingLogin()) return Promise.resolve(false);
  renewing ??= fetch(`${baseUrl}${ME_PATH}`, { credentials: 'include', cache: 'no-store' })
    .then(
      async (res) =>
        res.status >= 500 || (res.ok && ((await res.json()) as MeSession).type === 'claimed'),
      () => true,
    )
    .catch(() => false)
    .finally(() => {
      renewing = null;
    });
  return renewing;
}

const sendsOnce = (body: RequestInit['body']) =>
  typeof ReadableStream !== 'undefined' && body instanceof ReadableStream;

/** `fetch(baseUrl + path, init)`, renewing the login once on a 401 and retrying once. */
export async function fetchRenewingLogin(
  baseUrl: string,
  path: string,
  init: RequestInit,
): Promise<Response> {
  const url = `${baseUrl}${path}`;
  const res = await fetch(url, init);
  if (res.status !== 401 || typeof window === 'undefined') return res;
  if (path === ME_PATH || sendsOnce(init.body)) return res;
  if (IDENTITY_DOORS.some((door) => path.startsWith(door))) return res;
  return (await renewLogin(baseUrl)) ? fetch(url, init) : res;
}
