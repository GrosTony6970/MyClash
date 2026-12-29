import { apiRequest, failureMessage, type ApiResult } from '@myclash/api-client';
import type { Translator } from '@myclash/next-i18n/client';
import type { ForfeitingSide } from '../../app/org/[slug]/events/[eventId]/matches/[matchId]/forfeiting-side';
import { getPublicApiUrl } from '@/lib/api-url';
import { correctionFailureMessage } from '@/lib/correction-refusal';

/** What to do when a Fighter does not come: fight later, lose this bout, or leave the Tournament. */
export type NotHereChoice = 'later' | 'forfeit' | 'out';

/** What the window needs of the bout's row (`GET matches/:id`). */
export interface NotHereBout {
  id: string;
  lice_id?: string | null;
  scheduled_at?: string | null;
}

interface Asked {
  choice: NotHereChoice;
  eventId: string;
  bout: NotHereBout;
  side: ForfeitingSide | null;
  next: { matchId: string; scheduledAt: string | null } | null;
  tournamentId?: string | null;
}

/** `recorded`: something was written, so the screen reads again even when a refusal is said. */
export interface NotHereAnswer {
  recorded: boolean;
  refusal: string | null;
}

const request = <T>(path: string, method: 'POST' | 'PATCH', body: object) =>
  apiRequest<T>(getPublicApiUrl(), path, { method, body });

export function recordNotHere(asked: Asked, t: Translator): Promise<NotHereAnswer> {
  return asked.choice === 'later' ? fightLater(asked, t) : forfeit(asked, t);
}

/** The two bouts change places, in one save: the server checks the piste for both together. */
async function fightLater({ eventId, bout, next }: Asked, t: Translator): Promise<NotHereAnswer> {
  const r = await request(`/api/v1/events/${eventId}/schedule/placements`, 'POST', {
    placements: [
      { matchId: bout.id, liceId: bout.lice_id, scheduledAt: next?.scheduledAt },
      { matchId: next?.matchId, liceId: bout.lice_id, scheduledAt: bout.scheduled_at },
    ],
  });
  if (r.ok) return { recorded: true, refusal: null };
  return { recorded: false, refusal: failureMessage(r, t, t('organizer.notHere.notMoved')) };
}

/**
 * This bout is forfeited, "Did not come". "Out" then takes them out of the Tournament when the
 * forfeit did not: the forfeit rules may say that they go on, and a bracket bout never asks.
 */
async function forfeit(asked: Asked, t: Translator): Promise<NotHereAnswer> {
  const { bout, side, choice, tournamentId } = asked;
  if (!side) return { recorded: false, refusal: t('admin.common.missingRegistrationId') };
  const recorded = await request<{ can_continue?: boolean | null }>(
    `/api/v1/matches/${bout.id}/forfeit`,
    'POST',
    {
      ...side.body,
      reason: 'no_show',
      // A team is asked nothing: it has no Fighter status (call 4).
      ...(side.kind === 'registration' ? { canContinue: choice === 'forfeit' } : {}),
    },
  );
  if (!recorded.ok) {
    const refusal = correctionFailureMessage(recorded, t, t('admin.common.forfeitFailed'));
    return { recorded: false, refusal };
  }
  const isOut = side.kind === 'registration' && recorded.data?.can_continue === false;
  if (choice === 'forfeit' || isOut) return { recorded: true, refusal: null };
  const left = await leaveTournament(side, tournamentId);
  if (left.ok) return { recorded: true, refusal: null };
  const why = failureMessage(left, t, '');
  const refusal = [t('organizer.notHere.stillIn'), why].filter(Boolean).join(' ');
  return { recorded: true, refusal };
}

function leaveTournament(
  side: ForfeitingSide,
  tournamentId?: string | null,
): Promise<ApiResult<unknown>> {
  if (side.kind === 'team') {
    const path = `/api/v1/tournaments/${tournamentId}/teams/${side.body.forfeitingTeamId}/out`;
    return request(path, 'PATCH', { outStatus: 'withdrawn', expected: null });
  }
  const path = `/api/v1/registrations/${side.body.forfeitingRegistrationId}/status`;
  return request(path, 'PATCH', { status: 'withdrawn' });
}
