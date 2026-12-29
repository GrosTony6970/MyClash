/**
 * The piste of one bout, from the bracket page's window and from the Pools page's list, through the
 * schedule board's own save: a busy piste is refused, a bout that has started keeps its place, and Undo on
 * the board can take it back. Set by hand, so Generate leaves it there (ruling 1852). `null` once it is
 * saved.
 *
 * That save takes the piste and the time together. The time is read here, not taken from the screen: the
 * board may have moved the bout since, and the old time would move it back.
 */
import { apiRequest, type ApiFailure } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

export async function saveBoutPiste(
  eventId: string,
  matchId: string,
  liceId: string | null,
): Promise<ApiFailure | null> {
  const bout = await apiRequest<{ scheduled_at: string | null }>(
    apiUrl,
    `/api/v1/matches/${matchId}`,
  );
  if (!bout.ok) return bout;
  const placement = { matchId, liceId, scheduledAt: bout.data.scheduled_at, pinned: true };
  const saved = await apiRequest(apiUrl, `/api/v1/events/${eventId}/schedule/placements`, {
    method: 'POST',
    body: { placements: [placement] },
  });
  return saved.ok ? null : saved;
}
