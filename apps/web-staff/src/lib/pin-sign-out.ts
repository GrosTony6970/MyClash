import { apiRequest, isSignOutHeard, oweSignOut, settleSignOut } from '@myclash/api-client';

/** The tablet goes to the sign-in screen all the same: a wifi that hangs must not keep it on this one. */
const WAIT_MS = 5_000;

/**
 * Ends the PIN session of this tablet ("Log out" of `EventBanner`).
 *
 * Anna tapped it with no network: the sign-in screen came, and her session stayed, because only the server's
 * answer takes it out of the browser. Ben opened the app later, and was Anna. So the sign-out is noted first, in
 * case the tablet is closed before an answer, and the next door of the app ends what the server did not hear
 * (`finish-sign-out.ts`). The request is ended when its time is up, and the worker
 * leaves it to the page (`sw.js`): heard later, it would end Ben's session.
 *
 * Hits that were not sent stay on the tablet until somebody signs in again, as after any sign-out; the sign-in
 * screen says how many (`UnsentHitsNotice`).
 */
export async function signPinOut(apiUrl: string): Promise<void> {
  oweSignOut(apiUrl, { login: 'staff', at: Date.now() });
  const answer = await apiRequest<unknown>(apiUrl, '/api/v1/staff-auth/logout', {
    method: 'POST',
    // A browser too old for the limit asks without one: the page waits for the answer, as it always did there.
    ...('timeout' in AbortSignal && { signal: AbortSignal.timeout(WAIT_MS) }),
  });
  if (isSignOutHeard(answer)) settleSignOut('staff');
}
