import { apiRequest, failureDetail } from '@myclash/api-client';
import type { PublicTeam } from '@myclash/types/public-team';
import { requestLoginHeader } from '@/lib/login-cookie';
import { readFailed } from '@/lib/page-reads';

/**
 * The teams list of a team Tournament (slice 4 plan, A7): the Teams tab and every team link of
 * the page come from it. It sends the login, as the page's standings read does: a member of the
 * club previewing a draft Team Open reaches its teams (ruling 127a). A failed read is logged and
 * answers null: the page then draws no team link and no Teams tab, and the rest of it stands.
 */
export async function fetchTournamentTeams(
  eventSlug: string,
  tournamentSlug: string,
  apiUrl: string,
): Promise<PublicTeam[] | null> {
  const result = await apiRequest<PublicTeam[]>(
    apiUrl,
    `/api/v1/events/${eventSlug}/tournaments/${tournamentSlug}/teams`,
    { cache: 'no-store', headers: await requestLoginHeader() },
  );
  if (result.ok) return result.data;
  readFailed();
  console.error('[tournament-page] the teams list read failed', {
    eventSlug,
    tournamentSlug,
    why: failureDetail(result) ?? result.kind,
  });
  return null;
}
