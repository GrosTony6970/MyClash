/**
 * A League table keeps the ranker's order of tied Fighters (ruling 1376).
 *
 * Two Fighters level on every tie-breaker share a rank. The ranker still lists them in one order
 * and stores it as `position` (migration 0309). The standings read sorts each table by it, so a
 * re-read shows the tied Fighters in the order the ranker gave, not in the order the database
 * happens to return them. The double sorts its seeded rows on every `.order()` key and keeps the
 * seed order for a tie, as Postgres promises nothing more: the seed below lists the tied pair in
 * the wrong order on purpose.
 */
import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as HiddenEntrants from '../../common/auth/hidden-entrants';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { LeagueScoringService } from './league-scoring.service';
import { LeaguesController } from './leagues.controller';
import { LeaguesService } from './leagues.service';

const known = vi.hoisted(() => vi.fn());
vi.mock('../../common/auth/hidden-entrants', async (original) => ({
  ...(await original<typeof HiddenEntrants>()),
  publiclyKnownProfileIds: known,
}));

const LEAGUE = '11111111-1111-4111-8111-111111111111';

const ranked = (group: string, rank: number, position: number, name: string) => ({
  id: `rank-${group}-${position}`,
  league_id: LEAGUE,
  ranking_group_key: group,
  rank,
  position,
  total_points: rank === 1 ? 16 : 10,
  participation_count: 1,
  medal_count: 0,
  double_hit_average: '0',
  per_tournament: [],
  global_person_id: `gp-${name}`,
  global_persons: {
    display_name: name,
    slug: name.toLowerCase(),
    deleted_at: null,
    merged_into_id: null,
    account_deleted_at: null,
    clubs: { name: 'Club A', city: 'Lyon' },
  },
});

// Seed order: sabre first, and each tied pair stored the wrong way round.
const RANKINGS = [
  ranked('sabre', 1, 2, 'Zoé'),
  ranked('sabre', 1, 1, 'Ana'),
  ranked('longsword', 2, 3, 'Zoé'),
  ranked('longsword', 1, 1, 'Marc'),
  ranked('longsword', 2, 2, 'Adèle'),
];

function build(scoring: Pick<LeagueScoringService, 'resolveConfig'> = new LeagueScoringService()) {
  const db = mockSupabase({
    leagues: {
      rows: [
        {
          id: LEAGUE,
          slug: 'cup',
          status: 'published',
          public_visibility: true,
          season_year: 2026,
          scoring_config: {},
        },
      ],
    },
    league_tournament_links: { rows: [] },
    league_tournament_results: { rows: [] },
    league_rankings: { rows: RANKINGS },
  });
  const supabase = { service: db.service };
  const service = new LeaguesService(supabase as never, {} as never, scoring as never);
  return { db, controller: new LeaguesController(service, supabase as never) };
}

beforeEach(() => {
  known.mockReset();
  known.mockResolvedValue(new Set(RANKINGS.map((row) => row.global_person_id)));
});

describe('the standings list each table in the stored order', () => {
  it('lists the tied Fighters by position, table by table', async () => {
    const { rows } = (await build().controller.standings(LEAGUE, {})) as {
      rows: Array<Record<string, unknown>>;
    };

    expect(rows.map((row) => [row['ranking_group_key'], row['rank'], row['position']])).toEqual([
      ['longsword', 1, 1],
      ['longsword', 2, 2],
      ['longsword', 2, 3],
      ['sabre', 1, 1],
      ['sabre', 1, 2],
    ]);
  });

  it('explains a place by the order of the scoring system that ranked it, not by the stored one', async () => {
    const scoring = {
      resolveConfig: vi.fn(async (config) => ({ ...config, tieBreakers: ['medal_count'] })),
    } as unknown as LeagueScoringService;
    const { rows } = (await build(scoring).controller.standings(LEAGUE, {})) as {
      rows: Array<Record<string, unknown>>;
    };
    // Adèle has fewer points than Marc, and as many medals: the League's own order counts points first.
    expect(rows[1]).toMatchObject({ rank: 2, position: 2, decidingTiebreak: null });
    const own = (await build().controller.standings(LEAGUE, {})) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(own.rows[1]!['decidingTiebreak']).toMatchObject({ key: 'total_points' });
  });

  it('asks for the table, then the position, and nothing else', async () => {
    const { db, controller } = build();
    await controller.standings(LEAGUE, {});

    expect(filtersFor(db.from, 'league_rankings', 'order')).toEqual([
      ['ranking_group_key', { ascending: true }],
      ['position', { ascending: true }],
    ]);
    // The double ignores projections: the select stays the one the standings always read.
    expect(selectsFor(db.from, 'league_rankings')).toEqual([
      '*, global_persons(display_name, slug, deleted_at, merged_into_id, account_deleted_at, clubs(name, city))',
    ]);
  });
});
