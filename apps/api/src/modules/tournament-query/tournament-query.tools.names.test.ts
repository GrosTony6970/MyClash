import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import {
  awaitableChain,
  EVERY_TOOL_CALL,
  everyToolTables,
  fighterRows,
  M1,
  M2,
  namedBouts,
  poolBout,
  poolTables,
  REG_ADA,
  REG_GRACE_H,
  REG_GRACE_M,
  refereeRows,
  tournament,
  uuid,
} from './tournament-query.tools.fixtures';
import { queryWords } from './tournament-query.words';

/** The words Claude gets: the English the tests pin. */
const en = queryWords('en');

const summariesMock = vi.hoisted(() => vi.fn());
vi.mock('../matches/match-summaries', () => ({ matchSummaries: summariesMock }));

const fromMock = vi.fn();
const mockSupabase = { service: { from: fromMock } };
const poolStandings = { getPoolStandings: vi.fn() };

describe('TournamentQueryToolsService · a fighter, a pool and a judge by name', () => {
  let service: TournamentQueryToolsService;
  // The last has no stored label and no code: the Match cell must not fall back to the match id.
  const matchRows = namedBouts();

  beforeEach(() => {
    vi.clearAllMocks();
    summariesMock.mockResolvedValue(new Map());
    service = new TournamentQueryToolsService(mockSupabase as never, poolStandings as never);
    fromMock.mockImplementation((tableName: string) => {
      const data: Record<string, unknown[]> = {
        vw_tournament_query_fighters: fighterRows,
        vw_tournament_query_matches: matchRows,
        vw_tournament_query_referees: refereeRows,
      };
      return awaitableChain({ data: data[tableName] ?? [], error: null });
    });
  });

  it('find_fighters says how many fighters match in all when it shows fewer', async () => {
    const asked = (args: Record<string, unknown>) =>
      service.execute(tournament, 'find_fighters', args, en);

    const cut = await asked({ limit: 2 });
    expect(cut.items).toHaveLength(2);
    expect(cut.metadata).toMatchObject({
      row_count: 2,
      notes: [
        'The list is cut: 2 fighters of 3. Ask for more (200 at most), or for a more precise name.',
      ],
    });
    // Counted after the filters: two fighters are named Grace.
    const graces = await asked({ name_contains: 'grace', limit: 1 });
    expect(graces.metadata.notes?.[0]).toContain('1 fighters of 2.');
    expect((await asked({})).metadata.notes).toBeUndefined();
  });

  it('get_fighter_stats finds one fighter by a piece of the name', async () => {
    const result = await service.execute(
      tournament,
      'get_fighter_stats',
      { fighter: 'lovelace' },
      en,
    );

    expect(result.render_hint).toBe('card');
    expect(result.title).toBe('Stats for Ada Lovelace');
    expect(result.card).toMatchObject({ Matches: 2, Wins: 1, Losses: 1 });
    expectNoRawIds(result);
  });

  it('get_fighter_stats names the fighters when the text fits two, and gives no stats', async () => {
    const result = await service.execute(tournament, 'get_fighter_stats', { fighter: 'Grace' }, en);

    expect(result.render_hint).toBe('list');
    expect(result.title).toBe('Several fighters match "Grace"');
    expect(result.items).toEqual([
      { label: 'Grace Hopper', value: 'Beta' },
      // No club: her Registration's state, in its word.
      { label: 'Grace Murray', value: 'Registered' },
    ]);
    expect(result.card).toBeUndefined();
    expectNoRawIds(result);
  });

  it('get_fighter_stats says so when no fighter has that name', async () => {
    const result = await service.execute(tournament, 'get_fighter_stats', { fighter: 'Zoe' }, en);

    expect(result.render_hint).toBe('empty');
    expect(result.metadata.notes).toContain('No matches found for this fighter');
  });

  it('get_fighter_stats does not take an id for a name', async () => {
    const result = await service.execute(tournament, 'get_fighter_stats', { fighter: REG_ADA }, en);

    expect(result.render_hint).toBe('empty');
  });

  it('find_matches filters by the fighter name', async () => {
    const result = await service.execute(tournament, 'find_matches', { fighter: 'Ada' }, en);

    expect(result.rows).toHaveLength(3);
    const none = await service.execute(tournament, 'find_matches', { fighter: 'Zoe' }, en);
    expect(none.render_hint).toBe('empty');
    const several = await service.execute(tournament, 'find_matches', { fighter: 'Grace' }, en);
    expect(several.render_hint).toBe('list');
    expect(several.title).toBe('Several fighters match "Grace"');
  });

  it('find_matches filters by the pool name, and shows no id for a bout with no code', async () => {
    const result = await service.execute(tournament, 'find_matches', { pool: 'Pool B' }, en);

    expect(result.rows).toHaveLength(1);
    expect(result.rows?.[0]).toMatchObject({ Pool: 'Pool B', Match: '' });
    expectNoRawIds(result);
  });

  it('estimate_pool_completion filters by the pool name', async () => {
    const result = await service.execute(
      tournament,
      'estimate_pool_completion',
      {
        pool: 'Pool A',
      },
      en,
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows?.[0]).toMatchObject({ Pool: 'Pool A', Completed: 1, Remaining: 1 });
    expectNoRawIds(result);
  });

  it('shows no raw id in any tool answer', async () => {
    poolStandings.getPoolStandings.mockResolvedValue(poolTables());
    const data = everyToolTables();
    fromMock.mockImplementation((tableName: string) =>
      awaitableChain({ data: data[tableName] ?? [], error: null }),
    );

    for (const [name, args] of EVERY_TOOL_CALL) {
      const result = await service.execute(tournament, name, args, en);
      expect(result.render_hint, name).not.toBe('empty');
      expectNoRawIds(result);
    }
    const bracket = await service.execute(tournament, 'get_bracket_status', {}, en);
    expect(bracket.rows?.[0]?.['Match']).toBe('');
  });
});

describe('TournamentQueryToolsService · the fighter lookup', () => {
  let service: TournamentQueryToolsService;
  let fighterChains: Array<ReturnType<typeof awaitableChain>>;
  let fighters: Array<Record<string, unknown>>;
  let matches: Array<Record<string, unknown>>;

  beforeEach(() => {
    vi.clearAllMocks();
    summariesMock.mockResolvedValue(new Map());
    fighterChains = [];
    fighters = fighterRows;
    matches = [];
    service = new TournamentQueryToolsService(mockSupabase as never, poolStandings as never);
    fromMock.mockImplementation((tableName: string) => {
      if (tableName === 'vw_tournament_query_fighters') {
        const chain = awaitableChain({ data: fighters, error: null });
        fighterChains.push(chain);
        return chain;
      }
      return awaitableChain({
        data: tableName === 'vw_tournament_query_matches' ? matches : [],
        error: null,
      });
    });
  });

  it('reads the fighters of this tournament, all columns', async () => {
    await service.execute(tournament, 'get_fighter_stats', { fighter: 'Ada' }, en);
    await service.execute(tournament, 'find_matches', { fighter: 'Ada' }, en);

    expect(fighterChains).toHaveLength(2);
    for (const chain of fighterChains) {
      const spies = chain as unknown as Record<string, ReturnType<typeof vi.fn>>;
      expect(spies['select']).toHaveBeenCalledWith('*');
      expect(spies['eq']).toHaveBeenCalledWith('tournament_id', tournament.tournamentId);
    }
  });

  it('names a fighter with no bouts by the name found, with zeros, never "Unknown fighter"', async () => {
    const before = await service.execute(
      tournament,
      'get_fighter_stats',
      { fighter: 'Lovelace' },
      en,
    );
    matches = [poolBout(M1, REG_GRACE_H, REG_GRACE_M, { phase_type: 'pool' })];
    const elsewhere = await service.execute(
      tournament,
      'get_fighter_stats',
      {
        fighter: 'Lovelace',
        phase: 'elimination',
      },
      en,
    );

    for (const result of [before, elsewhere]) {
      expect(result.title).toBe('Stats for Ada Lovelace');
      expect(result.card).toMatchObject({ Matches: 0, Wins: 0, Losses: 0 });
    }
  });

  it('find_matches keeps only the bouts of that fighter', async () => {
    matches = [
      poolBout(M1, REG_ADA, REG_GRACE_H),
      poolBout(M2, REG_GRACE_H, REG_GRACE_M, {
        red_name: 'Grace Hopper',
        blue_name: 'Grace Murray',
      }),
    ];

    const result = await service.execute(tournament, 'find_matches', { fighter: 'Ada' }, en);

    expect(result.rows?.map((row) => row['Fighters'])).toEqual(['Ada Lovelace vs Grace Hopper']);
  });

  it('an exact full name wins over longer names that contain it', async () => {
    fighters = [
      ...fighterRows,
      {
        registration_id: uuid(15),
        person_id: uuid(44),
        display_name: 'Grace Hopperton',
        club_name: null,
        status: 'registered',
      },
    ];

    const exact = await service.execute(
      tournament,
      'get_fighter_stats',
      {
        fighter: ' grace hopper ',
      },
      en,
    );
    const loose = await service.execute(tournament, 'get_fighter_stats', { fighter: 'Hopper' }, en);

    expect(exact.title).toBe('Stats for Grace Hopper');
    expect(loose.render_hint).toBe('list');
    expect(loose.items?.map((item) => item.label)).toEqual(['Grace Hopper', 'Grace Hopperton']);
  });

  it('two fighters with the same exact name stay a list', async () => {
    fighters = [
      ...fighterRows,
      {
        registration_id: uuid(16),
        person_id: uuid(45),
        display_name: 'Grace Hopper',
        club_name: 'Gamma',
        status: 'registered',
      },
    ];

    const result = await service.execute(
      tournament,
      'get_fighter_stats',
      {
        fighter: 'Grace Hopper',
      },
      en,
    );

    expect(result.render_hint).toBe('list');
    expect(result.items).toEqual([
      { label: 'Grace Hopper', value: 'Beta' },
      { label: 'Grace Hopper', value: 'Gamma' },
    ]);
    expectNoRawIds(result);
  });
});
