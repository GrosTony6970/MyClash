/**
 * The terms and the privacy policy an account has accepted: what is outstanding, and the one write
 * that records an acceptance. Two places on screen accept (the banner and Settings), so whoever
 * writes tells the others through `onLegalAccepted`.
 */

import { fetchMe, type MeSession } from './me';
import { apiRequest } from './request';

type LegalKind = NonNullable<MeSession['pendingLegal']>[number];
type Listener = (pending: LegalKind[]) => void;
const listeners = new Set<Listener>();

/** Hears what is still outstanding after each recorded acceptance. Returns the way to stop. */
export function onLegalAccepted(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The changed documents this account has not accepted. A failed read asks for nothing. */
export async function readPendingLegal(baseUrl: string, signal: AbortSignal): Promise<LegalKind[]> {
  const me = await fetchMe(baseUrl, { cache: 'no-store', signal });
  return me.ok ? (me.data.pendingLegal ?? []) : [];
}

/**
 * Accept the published documents, by the versions this page was built with. `stale`: a newer text is
 * published than the one this page links to, so nothing was recorded and only a reload helps.
 */
export async function acceptLegal(
  baseUrl: string,
  versions: { acceptedTerms: string; acceptedPrivacy: string },
): Promise<'saved' | 'stale' | 'failed'> {
  const r = await apiRequest<{ pending?: LegalKind[] }>(baseUrl, '/api/v1/me/legal', {
    method: 'POST',
    body: versions,
  });
  if (!r.ok) return r.kind === 'http' && r.code === 'legal_version_stale' ? 'stale' : 'failed';
  for (const listener of listeners) listener(r.data.pending ?? []);
  return 'saved';
}
