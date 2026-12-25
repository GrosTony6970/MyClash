import { apiRequest } from '@myclash/api-client';
import type { FinalRankingAnswer } from '@myclash/types';
import { requestLoginHeader } from '@/lib/login-cookie';
import { readFailed } from '@/lib/page-reads';
import type { ApiPoolStandings, OverallStandings } from './tournament-data';

/** What the Standings and Final ranking tabs show before the browser's own reads: null for a read that failed. */
export interface FirstStandings {
  overall: OverallStandings | null;
  byPool: ApiPoolStandings | null;
  finalRanking: FinalRankingAnswer | null;
}

/**
 * The standings, read with the page, so that they are in the copy the phone keeps of it (ruling 1760: frozen
 * standings are accepted there). The browser reads each of them again as soon as it can. `hasPools`: a
 * Tournament with none has no table by Pool.
 */
export async function fetchFirstStandings(
  tournamentId: string,
  apiUrl: string,
  { hasPools }: { hasPools: boolean },
): Promise<FirstStandings> {
  const headers = await requestLoginHeader();
  const read = async <T>(what: string): Promise<T | null> => {
    const path = `/api/v1/tournaments/${tournamentId}/${what}`;
    const result = await apiRequest<T>(apiUrl, path, { cache: 'no-store', headers });
    if (result.ok) return result.data;
    readFailed();
    return null;
  };
  const [overall, byPool, finalRanking] = await Promise.all([
    read<OverallStandings>('pool-standings?mode=overall'),
    hasPools ? read<ApiPoolStandings>('pool-standings?mode=by-pool') : null,
    read<FinalRankingAnswer>('final-ranking'),
  ]);
  return { overall, byPool, finalRanking };
}
