import { authServerReason } from '../../common/log-reason';

/**
 * Which kind of "no" GoTrue just gave us when asked to validate a token.
 *
 * Two different things wear a 4xx here, and only one is about the token.
 * 401/403 are GoTrue JUDGING it — revoked, banned — and must beat a
 * locally-valid signature, which is the whole reason `getAuthUser` makes the
 * round-trip at all. 429 and 408 are GoTrue declining to ANSWER; they say
 * nothing about the token and belong with the 5xx, where the local-verify
 * fallback catches them.
 *
 * They shared the `invalid` bucket until 2026-08-20, so a burst of
 * authenticated traffic could turn a signed-in operator anonymous — and on a
 * draft event that surfaces as `Event "<slug>" not found`, because the public
 * resolver hides drafts from anonymous callers.
 *
 * This only changes WHEN we verify locally, never WHAT local verification
 * accepts: expiry and signature are still enforced by `verifyAccessTokenLocally`.
 */
export function classifyGoTrueFailure(status: number): 'invalid' | 'unavailable' {
  if (status >= 500) return 'unavailable';
  return status === 429 || status === 408 ? 'unavailable' : 'invalid';
}

/**
 * The statuses by which GoTrue's ADMIN API judges the request: no such account, or an address, a
 * password it refuses. Every other failure is ours, a fault: it is down or throttled (5xx, 408, 429,
 * 0 for no answer), or it refuses our own service key (401, 403), which says nothing about the
 * account. Read as a verdict, a refused key told a super admin her input was wrong, reported to nobody.
 */
const JUDGED = {
  read: [404],
  create: [400, 422],
  update: [400, 404, 422],
  delete: [404],
} as const;

export function judgesTheAccount(call: keyof typeof JUDGED, status: number): boolean {
  return (JUDGED[call] as readonly number[]).includes(status);
}

/** GoTrue's answer by its code and status, never its body: that can quote an address. */
export function accountServerReason(response: { status: number; detail: unknown }): string {
  const detail = response.detail && typeof response.detail === 'object' ? response.detail : {};
  return authServerReason({ ...detail, status: response.status });
}
