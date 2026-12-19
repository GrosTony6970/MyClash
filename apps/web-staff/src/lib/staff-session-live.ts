/**
 * Is this tablet's staff session live? Asked before the pad reads a 404 as "this bout is gone"
 * (ruling 1051, `readBout`).
 *
 * The bout read is public, and to a stranger it hides a draft Event's bout as if it did not
 * exist. A tablet whose PIN was reset is a stranger, but one that sent nothing since was never
 * refused, so it does not know. `GET /staff-auth/me` answers 200 only to a live staff session
 * (the cookie, the PIN it was signed in with, an account not disabled): the pad asks it.
 *
 * Live only on a 200 whose body is a staff session: a hall's sign-in page also answers 200. A 401
 * or a 403 is the server refusing this caller: noted (`noteCallerRefused`), so later reads ask no
 * more until the server takes a send. No network (the service worker's 503), a fault of the
 * server, or a body that cannot be read: not live, and nothing noted.
 */
import { noteCallerRefused } from '../offline/caller-refusal';

export async function staffSessionLive(
  apiUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchFn(`${apiUrl}/api/v1/staff-auth/me`, { credentials: 'include' });
    if (res.status === 401 || res.status === 403) noteCallerRefused();
    if (!res.ok) return false;
    const body = (await res.json()) as { type?: unknown } | null;
    return body?.type === 'staff';
  } catch {
    return false;
  }
}
