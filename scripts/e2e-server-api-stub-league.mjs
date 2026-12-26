/** The league `lyon-cup` of `scripts/e2e-server-api-stub.mjs`: its row and its standings. */

const ok = (json) => ({ status: 200, json });

const LEAGUE = { id: 'lg-1', name: 'Coupe de Lyon', season_year: 2026 };

/** A row of the league's standings. `fighterSlug` is null for a page the public may not open. */
function ranked(rank, name, fighterSlug) {
  return {
    id: `rank-${rank}`,
    ranking_group_key: 'longsword',
    rank,
    total_points: 100 - rank,
    participation_count: 1,
    medal_count: 0,
    double_hit_average: '0',
    per_tournament: [],
    global_persons: { display_name: name, clubs: { name: 'Cercle de Lyon', city: 'Lyon' } },
    fighterSlug,
  };
}

/** The league's two reads: its row by its slug, its standings by its id. */
export function leagueAnswer(rest) {
  if (rest.length === 1 && rest[0] === 'lyon-cup') return ok(LEAGUE);
  if (rest.length !== 2 || rest[0] !== LEAGUE.id || rest[1] !== 'standings') return null;
  return ok({
    league: LEAGUE,
    columns: [],
    rows: [ranked(1, 'Léa Martin', 'lea-martin'), ranked(2, 'Paul Hidden', null)],
    pendingTournaments: [],
  });
}
