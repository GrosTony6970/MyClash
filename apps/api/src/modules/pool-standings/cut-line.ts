import type { SupabaseClient } from '@supabase/supabase-js';
import type { StepField } from '@myclash/rules/results';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';
import type { StandingsCut, StandingsCutLine } from '@myclash/types/pool-standings';
import { storedKindOf } from '../phases/entrant-reads';
import { outSinceByEntrantOf } from '../phases/out-entrants';
import { formatOfTournament } from '../phases/pool-phases';
import { roundCut } from '../phases/pool-rounds/round-cut';
import type { RankingAfter } from './pool-rounds.service';

/**
 * The cut lines of a pool round's standings (S2 part 2, Task 17; part 3, Task 11; spec "The cut
 * line"): who goes where after the round, read as the draw reads it (`roundCut`), so the lines and
 * the draw cannot disagree; a tie sits at its place in the order (`wait: false`). One line per part
 * that leaves someone out, at a rank of the table the screen shows (`overallTable`: the round's
 * Fighters, Upper first, or one common table), under the part's last Fighter, when its Fighters are
 * the top of their level's block of that table; else no line there (plan call 11). A Fighter out
 * above a line moves it down one. Null with one round, for the last round, when everyone goes on,
 * and when no part leaves anyone out. `final` once the round is over.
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
  if (!cut || (cut.goOn === null && cut.tiers === null)) return null;
  // The out entrants of the Tournament's kind: its teams, or its Registrations (ruling 1427).
  const [after, out] = await Promise.all([
    deps.rankingAfter(tournamentId, round),
    storedKindOf(deps.db, tournamentId).then((kind) =>
      outSinceByEntrantOf(deps.db, tournamentId, kind),
    ),
  ]);
  const outIds = new Set(out.keys());
  const field = roundCut(after, format, (round + 1) as PoolRound, outIds, undefined, false);
  const lines = linesOf(after, format, round, field, outIds);
  return lines.length === 0 ? null : { round, final: after.roundOver, lines };
}

/** Each part's line in the table shown, or none for a part that leaves nobody out. */
function linesOf(
  after: RankingAfter,
  format: TournamentFormat,
  round: PoolRound,
  field: StepField,
  out: ReadonlySet<string>,
): StandingsCutLine[] {
  const common = format.cuts[round - 2]?.tiers?.back.way === 'common';
  const shown = (common ? after.commonRows : after.rows).filter((row) => row.lastRound === round);
  const tierOf = new Map(after.rows.map((row) => [row.entrantId, row.tier ?? null]));
  const nextHasTiers = format.cuts[round - 1]?.tiers != null;
  const taken = new Set<string>();
  const read = new Set<string>();
  const lines: StandingsCutLine[] = [];
  for (const part of field.parts) {
    const ids = new Set(part.goOn.provisional);
    const left = shown.filter((row) => !taken.has(row.entrantId));
    const block = left.filter(
      (row) => part.from === 'all' || tierOf.get(row.entrantId) === part.from,
    );
    const last = block.reduce((at, row, i) => (ids.has(row.entrantId) ? i : at), -1);
    const top = block
      .slice(0, last + 1)
      .every((row) => ids.has(row.entrantId) || out.has(row.entrantId));
    const someoneLeft = left.some((row) => !ids.has(row.entrantId) && !out.has(row.entrantId));
    const wholePools =
      !read.has(part.from) && !read.has('all') && !(part.from === 'all' && read.size > 0);
    if (ids.size > 0 && someoneLeft) {
      lines.push({
        into: part.into === 'upper' && !nextHasTiers ? 'next' : part.into,
        from: part.from,
        lastRank: last >= 0 && top ? shown.indexOf(block[last]!) + 1 : null,
        poolPlaces: wholePools ? part.goOn.poolPlaces : null,
      });
    }
    for (const id of ids) taken.add(id);
    read.add(part.from);
  }
  return lines;
}
