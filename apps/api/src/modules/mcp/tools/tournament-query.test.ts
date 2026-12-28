import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { M1, TEAM_ROSTER_SELECT } from '../../tournament-query/tournament-query.tools.fixtures';
import { QUERY_TOOL_SPECS } from '../../tournament-query/tournament-query.tools';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import {
  assertOrgRole,
  call,
  chains,
  EVENT_ID,
  ORG_ID,
  readOf,
  resetHarness,
  textOf,
  TOURNAMENT_ID,
  tools,
  world,
  writes,
} from './tournament-query.test-helper';

const summariesMock = vi.hoisted(() => vi.fn());
vi.mock('../../matches/match-summaries', () => ({ matchSummaries: summariesMock }));

const ARGS: Record<string, Record<string, unknown>> = {
  find_fighters: {},
  get_fighter_stats: { fighter: 'Ada Lovelace' },
  find_matches: { pool: 'Pool A' },
  get_ring_status: {},
  rank_fighters: { metric: 'wins', min_matches: 0 },
  get_judge_stats: { judge: 'Jean' },
  compare_clubs: { club_names: ['Alpha', 'Beta'] },
  get_bracket_status: { weapon: 'longsword' },
  get_tournament_summary: {},
  estimate_pool_completion: {},
  get_schedule_status: {},
  find_lagging_pools: { threshold_minutes: 0 },
};

beforeEach(() => {
  resetHarness();
  summariesMock.mockReset().mockResolvedValue(new Map([[M1, { roundCode: 'LSW-P1-M01' }]]));
});

describe('the query panel tools in Claude', () => {
  it('registers every panel tool but get_pool_standings, read-only, from the one table', () => {
    const registered = tools();
    expect([...registered.keys()].sort()).toEqual(Object.keys(ARGS).sort());
    for (const spec of QUERY_TOOL_SPECS.filter((s) => s.name !== 'get_pool_standings')) {
      const tool = registered.get(spec.name)!;
      expect(Object.keys(tool.config.inputSchema)).toEqual([
        'event',
        'tournament',
        ...Object.keys(spec.args),
      ]);
      expect(tool.config.annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
    }
  });

  // The table's bounds reach the schema: the SDK refuses these before the tool runs.
  it.each([
    ['a number past its max', 'find_fighters', { limit: 201 }],
    ['a club list of one club', 'compare_clubs', { club_names: ['Alpha'] }],
    ['an enum value outside it', 'find_fighters', { status: 'retired' }],
    ['a string over 200', 'find_fighters', { club_name: 'x'.repeat(201) }],
    ['a lice that is not a whole number', 'get_ring_status', { ring_number: 1.5 }],
  ])('refuses %s in the input schema', (_what, name, args) => {
    const schema = z.object(tools().get(name)!.config.inputSchema);
    const base = { event: 'fal-2026', tournament: 'longsword' };
    expect(schema.safeParse(base).success).toBe(true);
    expect(schema.safeParse({ ...base, ...args }).success).toBe(false);
  });

  it.each(Object.entries(ARGS))(
    '%s answers an organiser, with no raw id, and writes nothing',
    async (name, args) => {
      const result = await call(name, args);

      expect(result.isError, textOf(result)).toBeUndefined();
      const answer = JSON.parse(textOf(result)) as {
        render_hint: string;
        metadata: { tool_name: string };
      };
      expect(answer.metadata.tool_name).toBe(name);
      // A real answer, not "no results": the fixture has rows for every tool to show.
      expect(answer.render_hint, textOf(result)).not.toBe('empty');
      expectNoRawIds(result);
      expect(assertOrgRole).toHaveBeenCalledWith(ORG_ID, 'user-1', 'admin');
      expect(writes).not.toHaveBeenCalled();
    },
  );

  it('finds the Tournament by its slug at the Event, reading only its id', async () => {
    await call('get_tournament_summary', {});

    const read = readOf('tournaments', 'id');
    expect(read['eq']!.mock.calls).toEqual([
      ['event_id', EVENT_ID],
      ['slug', 'longsword'],
    ]);
    expect(read['maybeSingle']).toHaveBeenCalled();
  });

  it('refuses an unknown Event in the Event refusal', async () => {
    world.event = false;

    const result = await call('find_fighters', {});

    expect(textOf(result)).toBe('No Event "fal-2026" that you can see.');
    expect(assertOrgRole).not.toHaveBeenCalled();
  });

  it('refuses an unknown Tournament in the Tournament refusal', async () => {
    world.tournament = false;

    const result = await call('find_fighters', {});

    expect(textOf(result)).toBe('No Tournament "longsword" at FAL 2026 that you can see.');
    expect(assertOrgRole).not.toHaveBeenCalled();
  });

  it('marks the required arguments as required in the input schema', () => {
    const base = { event: 'fal-2026', tournament: 'longsword' };
    const required = {
      get_fighter_stats: 'fighter',
      get_judge_stats: 'judge',
      rank_fighters: 'metric',
      get_bracket_status: 'weapon',
    };
    for (const [name, arg] of Object.entries(required)) {
      const schema = z.object(tools().get(name)!.config.inputSchema);
      const missing = schema.safeParse(base);
      expect(missing.success, name).toBe(false);
      expect(JSON.stringify(missing.error?.issues), name).toContain(arg);
      expect(schema.safeParse({ ...base, ...ARGS[name] }).success, name).toBe(true);
    }
  });

  // Ruling 1141: a bout's state reads its word, as on every screen, in English for Claude.
  it('words each bout state in English, not by its stored code', async () => {
    const result = await call('find_matches', { pool: 'Pool A' });

    const answer = JSON.parse(textOf(result)) as {
      title: string;
      columns: string[];
      rows: Record<string, string>[];
    };
    expect(answer.title).toBe('Matching matches');
    expect(answer.columns).toEqual(['Match', 'Pool', 'Piste', 'Fighters', 'Status', 'Scheduled']);
    expect(answer.rows.map((row) => row['Status'])).toEqual(['Scheduled', 'Completed']);
  });

  // Ruling 1142: a bout's time reads on the Event's wall clock, in English for Claude.
  it('prints a bout time on the Event clock: 10:00Z is 06:00 in New York', async () => {
    world.zone = 'America/New_York';
    const result = await call('find_matches', { pool: 'Pool A' });

    const answer = JSON.parse(textOf(result)) as { rows: Record<string, string>[] };
    expect(answer.rows.map((row) => row['Scheduled'])).toEqual(['06:00', '']);
  });

  it('names the team Tournament in the descriptions of the tools whose entrant changes', () => {
    const registered = tools();
    for (const name of ['find_fighters', 'get_fighter_stats', 'find_matches', 'rank_fighters']) {
      expect(registered.get(name)!.config.description, name).toContain('In a team tournament');
    }
    expect(registered.get('compare_clubs')!.config.description).toContain('team tournament');
  });

  it('refuses an unknown pool in the panel check words, naming the known pools', async () => {
    const result = await call('find_matches', { pool: 'pool 9' });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Unknown pool: "pool 9". Known pools: Pool A.');
    expect(chains.some((c) => c.table === 'vw_tournament_query_matches')).toBe(false);
    expect(chains.some((c) => c.table === 'vw_tournament_query_fighters')).toBe(false);
  });
});

// Ruling 1110: in a team Tournament the team is the entrant, in Claude's English.
describe('the query panel tools in Claude, in a team Tournament', () => {
  beforeEach(() => {
    world.entrantKind = 'team';
  });

  const parsed = async (name: string, args: Record<string, unknown>) => {
    const result = await call(name, args);
    expect(result.isError, textOf(result)).toBeUndefined();
    expectNoRawIds(result);
    return JSON.parse(textOf(result)) as {
      render_hint: string;
      title: string;
      columns?: string[];
      rows?: Record<string, string | number>[];
      items?: Array<{ label: string; value: string | number }>;
      card?: Record<string, string | number>;
      metadata: { notes?: string[] };
    };
  };

  it.each(Object.entries({ ...ARGS, get_fighter_stats: { fighter: 'Lyon' } }))(
    '%s answers with no raw id, and writes nothing',
    async (name, args) => {
      const answer = await parsed(name, args);

      // compare_clubs alone has nothing to show: a team has no club.
      expect(answer.render_hint === 'empty', name).toBe(name === 'compare_clubs');
      expect(writes).not.toHaveBeenCalled();
    },
  );

  it('lists the teams and their members, reading the rosters of this Tournament only', async () => {
    const answer = await parsed('find_fighters', {});

    expect(answer.columns).toEqual(['Team', 'Member', 'Place']);
    expect(answer.rows?.slice(0, 3)).toEqual([
      { Team: 'Lyon', Member: 'Anna Petit', Place: 'Seat 1 · Captain' },
      { Team: 'Lyon', Member: 'Bea Roux', Place: 'Seat 2' },
      { Team: 'Lyon', Member: 'Chloé Blanc', Place: 'Reserve' },
    ]);
    expect(readOf('teams', TEAM_ROSTER_SELECT)['in']!.mock.calls).toEqual([
      ['tournament_id', [TOURNAMENT_ID]],
    ]);
  });

  it("answers a member's stats with no card and a note naming her team", async () => {
    const answer = await parsed('get_fighter_stats', { fighter: 'Chloé Blanc' });

    expect(answer.card).toBeUndefined();
    expect(answer.metadata.notes).toEqual([
      'Chloé Blanc fights for Lyon: a team match gives no personal stats. Ask about the team.',
    ]);
  });

  it('ranks the teams and counts them in the summary', async () => {
    const ranking = await parsed('rank_fighters', { metric: 'wins', min_matches: 0 });
    const summary = await parsed('get_tournament_summary', {});

    expect(ranking.title).toBe('Top teams by wins');
    expect(ranking.rows?.map((row) => [row['Team'], row['Wins']])).toEqual([
      ['Lyon', 2],
      ['Paris', 1],
      ['Nantes', 0],
    ]);
    expect(summary.items?.[0]).toEqual({ label: 'Teams', value: 3 });
  });
});
