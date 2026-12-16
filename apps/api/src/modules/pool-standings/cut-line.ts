import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound } from '@myclash/types/tournament-format';
import type { StandingsCut } from '@myclash/types/pool-standings';
import { outSinceByEntrantOf } from '../phases/out-entrants';
import { formatOfTournament } from '../phases/pool-phases';
import { roundCut } from '../phases/pool-rounds/round-cut';
import type { RankingAfter } from './pool-rounds.service';

/**
 * The cut line of a pool round's standings (S2 part 2, Task 17; spec "The cut line"): who goes on
 * to the next round, read as the draw reads it (`roundCut`, the format's cut after `round`, the
 * ranking card's order, those out kept at their rank and skipped), so the line and the draw cannot
 * disagree. A Fighter out above the line moves it down one. Null with one round, for the last
 * round, and when everyone goes on. `final` once the round is over; before, the line is the one
 * of now.
 */
export async function cutLine(
  deps: {
    db: SupabaseClient;
    rankingAfter: (tournamentId: string, round: PoolRound) => Promise<RankingAfter>;
  },
  tournamentId: string,
  round: PoolRound,
): Promise<StandingsCut | null> {
  const format = await formatOfTournament(deps.db, tournamentId);
  const cut = format.cuts[round - 1];
  if (!cut || cut.goOn === null) return null;
  const [after, out] = await Promise.all([
    deps.rankingAfter(tournamentId, round),
    outSinceByEntrantOf(deps.db, tournamentId, 'individual'),
  ]);
  // The first part's line (Task 11 draws one line per part).
  const goOn = roundCut(after, format, (round + 1) as PoolRound, new Set(out.keys())).parts[0]
    ?.goOn;
  if (!goOn) return null;
  return { round, lastRank: goOn.lastRank, poolPlaces: goOn.poolPlaces, final: after.roundOver };
}
