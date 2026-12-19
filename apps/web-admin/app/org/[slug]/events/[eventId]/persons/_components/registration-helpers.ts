/**
 * Shared wrappers for the three admin POST sites that try to register
 * a person into a tournament. The backend
 * (`POST /api/v1/tournaments/:id/registrations`) returns 409 with
 * `details.reason: 'tournament_full'` when capacity is reached — see
 * apps/api/src/modules/registrations/registrations.service.ts:120-174.
 * Duplicate registrations come back as 400 on a different path, so the
 * 409 reliably means "full" and the FE can offer a waiting-list
 * affordance with one click.
 *
 * Pure functions — kept React-free for easy fetch-mocked unit tests.
 *
 * They carry the seam's `ApiFailure` rather than a plucked string. The two
 * hardcoded English fallbacks that used to live here ('Registration failed',
 * 'Could not add to the waiting list') broke hard rule 6 — and were also dead:
 * no caller ever read the `message` field, they only count failures and list
 * the tournaments or people involved. Handing the failure back leaves the
 * sentence to `failureMessage` at whatever call site decides to render one.
 */

import { apiRequest, failureCode, type ApiFailure } from '@myclash/api-client';
import { conflictReason } from '@/lib/named-refusal';

export type RegisterOutcome =
  | { status: 'ok'; data: unknown }
  | {
      status: 'full';
      registeredCount: number;
      maxParticipants: number;
    }
  /** The Event is completed: no entry after the end (`event_completed`, ruling 1051). */
  | { status: 'closed' }
  | { status: 'error'; failure: ApiFailure };

/** `details` is `Record<string, unknown>`; narrow one field at a time. */
function numberFrom(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

export async function tryRegisterInTournament(
  apiUrl: string,
  tournamentId: string,
  body: Record<string, unknown>,
): Promise<RegisterOutcome> {
  const r = await apiRequest<unknown>(apiUrl, `/api/v1/tournaments/${tournamentId}/registrations`, {
    method: 'POST',
    body,
  });
  if (r.ok) return { status: 'ok', data: r.data ?? null };

  // Read as a FIELD of the extension bag, not by matching English. `code` is
  // the filter's own 'CONFLICT' here, so branching on it would compile, pass,
  // and silently stop telling a full tournament from any other conflict.
  if (r.kind === 'http' && conflictReason(r) === 'tournament_full') {
    return {
      status: 'full',
      registeredCount: numberFrom(r.details?.['registeredCount']),
      maxParticipants: numberFrom(r.details?.['maxParticipants']),
    };
  }
  if (failureCode(r) === 'event_completed') return { status: 'closed' };
  return { status: 'error', failure: r };
}

/**
 * Take a person out of one tournament (`DELETE /api/v1/registrations/:id`). Two refusals are told
 * by their code (ruling 1051): a Fighter with bouts (`registration_has_bouts`: the screen says to
 * use "Unassign from", which deletes the unplayed bouts, or to withdraw them), and one a forfeit
 * names (`registration_in_forfeit`: "Unassign from" refuses her too, so the screen says Withdraw).
 */
export async function tryUnregister(
  apiUrl: string,
  registrationId: string,
): Promise<'ok' | 'has_bouts' | 'in_forfeit' | 'error'> {
  const r = await apiRequest(apiUrl, `/api/v1/registrations/${registrationId}`, {
    method: 'DELETE',
  });
  if (r.ok) return 'ok';
  const code = failureCode(r);
  if (code === 'registration_has_bouts') return 'has_bouts';
  return code === 'registration_in_forfeit' ? 'in_forfeit' : 'error';
}

export async function addToWaitingList(
  apiUrl: string,
  tournamentId: string,
  body: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; failure: ApiFailure }> {
  const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}/waitlist`, {
    method: 'POST',
    body,
  });
  return r.ok ? { ok: true } : { ok: false, failure: r };
}
