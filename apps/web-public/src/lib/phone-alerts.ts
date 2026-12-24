/**
 * This browser's phone alert address, and the account it rings for (operator ruling 238).
 *
 * A browser holds ONE push address, whoever is signed in. Anna turned alerts on at the club's
 * laptop and signed out; Ben signed in. The browser kept Anna's address and the server kept it
 * under her account, so her alerts showed while Ben used the laptop, and Ben's settings page said
 * "Enabled" because it asked the browser alone.
 *
 * So the server is asked whose the address is; a sign-out, and a deleted account, take the
 * address out of the browser; and a personal space checks it at each visit. A pure module: this
 * package's vitest does not compile TSX, so what can be tested is kept out of the components.
 */
import { apiRequest } from '@myclash/api-client';
import { forgetSchedules } from '../components/me/schedule-copy';

/**
 * The address this browser holds, or null. Null is also the answer of a browser with no push, or
 * with no worker yet: a browser that refuses workers never has one, so
 * `serviceWorker.ready` would wait for ever here.
 */
export async function browserAddress(): Promise<PushSubscription | null> {
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    return (await registration?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

/** How long the alert settings wait for the worker the root layout registers (`WorkerRegistration`). */
const WORKER_WAIT_MS = 10_000;

/** The worker's registration, or null when none came: a browser that refuses workers never says so. */
export async function workerReady(): Promise<ServiceWorkerRegistration | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const none = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), WORKER_WAIT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, none]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long a sign-out waits for each of its two requests: her things leave the phone all the same. */
const SIGN_OUT_WAIT_MS = 5_000;

/** Takes the address out of the browser. False when the browser refused. */
async function forget(address: PushSubscription): Promise<boolean> {
  try {
    return await address.unsubscribe();
  } catch {
    return false;
  }
}

/** `unknown`: nobody could say (offline, a failed read). `signed-out`: the login is over. */
export type Saved = 'yes' | 'no' | 'signed-out' | 'unknown';

/**
 * Is that address saved for the signed-in account? Only the server's own "no" is a `no`: on
 * `no` the browser drops the address.
 */
export async function savedForMe(apiUrl: string, endpoint: string): Promise<Saved> {
  const result = await apiRequest<{ subscribed: boolean }>(
    apiUrl,
    '/api/v1/notifications/me/subscribed',
    { method: 'POST', body: { endpoint } },
  );
  if (result.ok) return result.data.subscribed ? 'yes' : 'no';
  return result.kind === 'unauthenticated' ? 'signed-out' : 'unknown';
}

async function check(apiUrl: string): Promise<void> {
  const held = await browserAddress();
  if (!held || (await savedForMe(apiUrl, held.endpoint)) !== 'no') return;
  // The answer is about the address that was asked. Another tab may have turned alerts on again
  // meanwhile, under a new address: that one stays.
  const now = await browserAddress();
  if (now?.endpoint === held.endpoint) await forget(now);
}

let checking: Promise<void> | null = null;

/**
 * An address in this browser that is not the signed-in account's goes out of the browser. Only
 * the check in flight is shared, never its answer: a sign-in does not reload the page, and the
 * next account must be asked again. "Turn on" waits for it, because an answer that lands after a
 * fresh save would drop the address just saved.
 */
export function dropForeignAddress(apiUrl: string): Promise<void> {
  checking ??= check(apiUrl).finally(() => {
    checking = null;
  });
  return checking;
}

/**
 * Turns phone alerts off in this browser. The browser first: an address it gave up is dead, and
 * a dead address is removed at the next alert even when the request below is lost. False when
 * the browser kept its address.
 */
export async function turnOffPhoneAlerts(apiUrl: string): Promise<boolean> {
  const held = await browserAddress();
  if (!held) return true;
  const gone = await forget(held);
  await apiRequest<unknown>(apiUrl, '/api/v1/notifications/me/unsubscribe', {
    method: 'POST',
    body: { endpoint: held.endpoint },
    signal: AbortSignal.timeout(SIGN_OUT_WAIT_MS),
  });
  return gone;
}

/**
 * Leaves the page of an account that was just deleted. Its saved addresses went with it; the
 * browser's own copy goes here, with the schedules this phone kept, before the page changes.
 */
export async function leaveDeletedAccount(to: string): Promise<void> {
  const held = await browserAddress();
  if (held) await forget(held);
  forgetSchedules();
  window.location.replace(to);
}

/**
 * The ONE sign-out of this app. The alerts go first, while the login can still say whose address
 * it is; then the login; then the schedules this phone kept, which are that person's; then the
 * page. Nothing here throws, so the page always changes.
 */
export async function signOut(apiUrl: string, to: string): Promise<void> {
  await turnOffPhoneAlerts(apiUrl);
  await leaveOnce(apiUrl, 'POST', '/api/v1/auth/logout', to);
}

/** "This is not me", on the guest schedule: her guest session ends, and her things leave the phone. */
export function endGuestSession(apiUrl: string, to: string): Promise<void> {
  return leaveOnce(apiUrl, 'DELETE', '/api/v1/guest-sessions/me', to);
}

/**
 * Ends a login, then leaves the page. The answer is what takes the login out of this browser: after 5
 * seconds the page changes all the same, and the request goes on behind the next one.
 */
async function leaveOnce(apiUrl: string, method: string, path: string, to: string): Promise<void> {
  const over = apiRequest<unknown>(apiUrl, path, { method, keepalive: true });
  await Promise.race([over, new Promise((done) => setTimeout(done, SIGN_OUT_WAIT_MS))]);
  forgetSchedules();
  // Until the next page comes this one lives on, and asks for her things again: a login that has not
  // ended yet would bring them back.
  window.addEventListener('pagehide', () => forgetSchedules(), { once: true });
  window.location.assign(to);
}
