import { ConflictException } from '@nestjs/common';
import { computeRankingsFromContributions } from '@myclash/rules/results';
import { describe, expect, it, vi } from 'vitest';
import { LeaguesService } from './leagues.service';

/**
 * The table a Fighter's points stand in follows the group's name of today. The story: the League
 * renames "Men" to "Men Open" in the middle of the season. The next Event stored its results under
 * the new name, the earlier ones kept the old, and Marc had half of his points in each of two tables.
 */
const CONFIG = { rankingDimensions: 'group', tieBreakers: ['total_points'] };
const result = (tournament: string, table: string, points: number) => ({
  tournament_id: tournament,
  event_id: `ev-${tournament}`,
  global_person_id: 'gp-marc',
  ranking_group_key: table,
  final_rank: 1,
  league_points: points,
  global_persons: { display_name: 'Marc Roy' },
});

type WriteError = { code: string; message: string };

/** The rows by table; a write answers `writeError` when there is one. */
function tablesOf(finalized: boolean, selects: string[], writeError?: WriteError) {
  const answers: Record<string, unknown> = {
    league_groups: { league_id: 'L1', name: 'Men Open' },
    leagues: { id: 'L1', scoring_config: {}, finalized_at: finalized ? '2027-01-01' : null },
    league_tournament_results: [result('t1', 'men', 10), result('t2', 'men-open', 8)],
    league_tournament_links: ['t1', 't2'].map((id) => ({
      tournament_id: id,
      league_id: 'L1',
      status: 'approved',
      tournaments: { id, weapon: 'Longsword' },
      league_groups: { name: 'Men Open' },
    })),
  };
  return (table: string) => {
    let writing = false;
    const answer = () =>
      writing && writeError
        ? { data: null, error: writeError }
        : { data: answers[table] ?? [], error: null };
    const one = () => {
      const { data, error } = answer();
      return { data: Array.isArray(data) ? data[0] : data, error };
    };
    const chain: Record<string, unknown> = {
      select: (columns: string) => (selects.push(`${table}: ${columns}`), chain),
      update: () => ((writing = true), chain),
      insert: () => ((writing = true), chain),
      delete: () => chain,
      eq: () => chain,
      neq: () => chain,
      order: () => chain,
      maybeSingle: async () => one(),
      single: async () => one(),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
    };
    return chain;
  };
}

function world(over: { finalized?: boolean; writeError?: WriteError } = {}) {
  const selects: string[] = [];
  const from = tablesOf(over.finalized ?? false, selects, over.writeError);
  const rpc = vi.fn(async () => ({ data: null, error: null }));
  const service = new LeaguesService(
    { service: { from, rpc } } as never,
    {} as never,
    {
      resolveConfig: async () => CONFIG,
      computeRankingsFromContributions: (config: never, rows: never) =>
        computeRankingsFromContributions(config, rows),
    } as never,
    {} as never,
  );
  // Who may do it is another test's story.
  Object.assign(service, { assertCanManageLeague: async () => undefined });
  const tables = () =>
    rpc.mock.calls.flatMap((call) => {
      const [name, args] = call as unknown as [string, { p_rows: Array<Record<string, unknown>> }];
      return name === 'replace_league_rankings'
        ? args.p_rows.map((r) => [r['ranking_group_key'], r['total_points']])
        : [];
    });
  return { service, tables, selects, rpc };
}

describe('a group of a League gets a new name', () => {
  it('and the whole season is one table under it, at once', async () => {
    const w = world();
    await w.service.updateGroup('g1', { name: 'Men Open' }, 'admin');
    expect(w.tables()).toEqual([['men-open', 18]]);
    // The mock ignores the columns: the weapon and the group must be asked for.
    const links = w.selects.find((s) => s.startsWith('league_tournament_links'))!;
    expect(links).toContain('weapon');
    expect(links).toContain('league_groups(name)');
  });

  it('or goes, or takes in a Tournament: the results follow', async () => {
    const w = world();
    await w.service.deleteGroup('g1', 'admin');
    await w.service.reviewTournamentLink('link-1', { groupId: null }, 'admin');
    expect(w.tables()).toEqual([
      ['men-open', 18],
      ['men-open', 18],
    ]);
  });

  it('and a finalized season keeps its table', async () => {
    const w = world({ finalized: true });
    await w.service.updateGroup('g1', { name: 'Men Open' }, 'admin');
    expect(w.rpc).not.toHaveBeenCalled();
  });

  it('that another group has: the refusal names it', async () => {
    const w = world({ writeError: { code: '23505', message: 'duplicate key' } });
    const refused = w.service.updateGroup('g1', { name: 'Women' }, 'admin');
    await expect(refused).rejects.toBeInstanceOf(ConflictException);
    await expect(refused).rejects.toThrow('Women');
  });
});
