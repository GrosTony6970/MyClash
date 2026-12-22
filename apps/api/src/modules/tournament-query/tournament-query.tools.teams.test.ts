import { OwnWordsError } from '../../common/log-reason';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import {
  awaitableChain,
  EVERY_TOOL_CALL,
  everyToolTables,
  M1,
  M2,
  M3,
  M4,
  M5,
  poolTables,
  TEAM_NANTES,
  TEAM_ROSTER_SELECT,
  teamRows,
  teamToolTables,
  teamTournament,
  tournament,
} from './tournament-query.tools.fixtures';
import { queryWords } from './tournament-query.words';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

// Ruling 1110: in a team Tournament the team is the entrant. The words are Claude's English.
const en = queryWords('en');

const summariesMock = vi.hoisted(() => vi.fn());
vi.mock('../matches/match-summaries', () => ({ matchSummaries: summariesMock }));

type Chain = Record<string, ReturnType<typeof vi.fn>>;
const reads: Array<{ table: string; chain: Chain }> = [];
const fromMock = vi.fn();
const poolStandings = { getPoolStandings: vi.fn() };
const service = new TournamentQueryToolsService(
  { service: { from: fromMock } } as never,
  poolStandings as never,
);

function world(tables: Record<string, unknown[]>) {
  fromMock.mockImplementation((table: string) => {
    const chain = awaitableChain({ data: tables[table] ?? [], error: null });
    reads.push({ table, chain: chain as unknown as Chain });
    return chain;
  });
}

const run = (name: string, args: Record<string, unknown>) =>
  service.execute(teamTournament, name, args, en);
const tablesRead = () => reads.map((read) => read.table);

beforeEach(() => {
  vi.clearAllMocks();
  reads.length = 0;
  summariesMock.mockResolvedValue(new Map());
  poolStandings.getPoolStandings.mockResolvedValue(poolTables());
  world(teamToolTables());
});

describe('find_fighters in a team Tournament', () => {
  it('lists each named member under her team, and a team with no member on its own', async () => {
    const result = await run('find_fighters', {});

    expect(result.title).toBe('Matching teams');
    expect(result.columns).toEqual(['Team', 'Member', 'Place']);
    expect(result.rows?.map((row) => [row['Team'], row['Member'], row['Place']])).toEqual([
      ['Lyon', 'Anna Petit', 'Seat 1 · Captain'],
      ['Lyon', 'Bea Roux', 'Seat 2'],
      ['Lyon', 'Chloé Blanc', 'Reserve'],
      ['Nantes', '', ''],
      ['Paris', 'Dora Noir', 'Seat 1 · Captain'],
      ['Paris', 'Anna Vidal', 'Seat 2'],
    ]);
    expect(tablesRead()).not.toContain('vw_tournament_query_fighters');
  });

  it('reads the rosters of this Tournament only, by the whole select, paged by id', async () => {
    await run('find_fighters', {});

    const pages = reads.filter((read) => read.table === 'teams').map((read) => read.chain);
    expect(pages).toHaveLength(2);
    for (const page of pages) {
      expect(page['select']!.mock.calls).toEqual([[TEAM_ROSTER_SELECT]]);
      expect(page['in']!.mock.calls).toEqual([['tournament_id', [tournament.tournamentId]]]);
      expect(page['order']!.mock.calls).toEqual([['id']]);
    }
    // The page after the last team read (Nantes) is empty: the read stops there.
    expect(pages[0]!['gt']).not.toHaveBeenCalled();
    expect(pages[1]!['gt']!.mock.calls).toEqual([['id', TEAM_NANTES]]);
  });

  it('answers a refused roster page in our words, never the database text', async () => {
    fromMock.mockImplementation(() => awaitableChain({ data: null, error: { message: 'boom' } }));

    await expect(run('find_fighters', {})).rejects.toThrow(
      new OwnWordsError('a paged read of the team rosters: no code'),
    );
  });

  it('matches a member by her name, showing her team, and a team by its name', async () => {
    const chloe = await run('find_fighters', { name_contains: 'chloé' });
    const paris = await run('find_fighters', { name_contains: 'Paris' });

    expect(chloe.rows).toEqual([{ Team: 'Lyon', Member: 'Chloé Blanc', Place: 'Reserve' }]);
    expect(paris.rows?.map((row) => row['Member'])).toEqual(['Dora Noir', 'Anna Vidal']);
  });

  // 20 teams of 4 are 80 rows: cut at 50 in silence, Claude said that 12 teams exist.
  it('says how many rows and teams there are in all when it shows fewer', async () => {
    const cut = await run('find_fighters', { limit: 2 });

    expect(cut.rows).toHaveLength(2);
    expect(cut.metadata).toMatchObject({ row_count: 2 });
    expect(cut.metadata.notes).toEqual([
      'The list is cut: 2 rows of 6. Matching teams in all: 3. Ask for more (200 at most), or for a more precise name.',
    ]);
    // The teams counted are those that match: here the two with an Anna.
    const annas = await run('find_fighters', { name_contains: 'anna', limit: 1 });
    expect(annas.metadata.notes?.[0]).toContain('1 rows of 2. Matching teams in all: 2.');
  });

  it('says nothing when it shows every row', async () => {
    expect((await run('find_fighters', {})).metadata.notes).toBeUndefined();
    expect((await run('find_fighters', { limit: 6 })).metadata.notes).toBeUndefined();
  });

  it.each([
    ['a club', { club_name: 'Alpha' }, 'In a team tournament a team has no club or country'],
    ['a country', { country: 'FR' }, 'In a team tournament a team has no club or country'],
  ])('answers %s empty, and says why', async (_what, args, why) => {
    const result = await run('find_fighters', args);

    expect(result.render_hint).toBe('empty');
    expect(result.metadata.notes?.[0]).toContain(why);
  });

  it('words a member nobody named as an unknown person, not a fighter', async () => {
    const [lyon, ...others] = teamRows();
    const nameless = { ...lyon!.team_slots[1]!, persons: { ...lyon!.team_slots[1]!.persons } };
    nameless.persons.given_name = '';
    nameless.persons.family_name = '';
    const slots = [lyon!.team_slots[0]!, nameless, lyon!.team_slots[2]!];
    world({ ...teamToolTables(), teams: [{ ...lyon!, team_slots: slots }, ...others] });

    const result = await run('find_fighters', { name_contains: 'Lyon' });

    expect(result.rows?.[1]).toEqual({ Team: 'Lyon', Member: 'Unknown person', Place: 'Seat 2' });
  });

  it('lists every team for the status active when no team is out', async () => {
    expect((await run('find_fighters', { status: 'active' })).rows).toHaveLength(6);
  });
});

// Call 96, rulings 1337, 1343: a team out of the Tournament stays listed, its team cell marked.
describe('find_fighters in a team Tournament with Lyon out', () => {
  const lyonOut = (outStatus: unknown) => {
    const [lyon, ...others] = teamRows();
    world({ ...teamToolTables(), teams: [{ ...lyon!, out_status: outStatus }, ...others] });
  };
  const teamsOf = (rows: Array<Record<string, unknown>> | undefined) =>
    rows?.map((row) => [row['Team'], row['Member']]);

  it("answers the status eliminated with Lyon's rows only, marked withdrawn", async () => {
    lyonOut('withdrawn');

    const result = await run('find_fighters', { status: 'eliminated' });

    expect(result.title).toBe('Matching teams');
    expect(teamsOf(result.rows)).toEqual([
      ['Lyon (withdrawn)', 'Anna Petit'],
      ['Lyon (withdrawn)', 'Bea Roux'],
      ['Lyon (withdrawn)', 'Chloé Blanc'],
    ]);
  });

  it('answers the status active with the teams still in', async () => {
    lyonOut('withdrawn');

    const result = await run('find_fighters', { status: 'active' });

    expect(teamsOf(result.rows)).toEqual([
      ['Nantes', ''],
      ['Paris', 'Dora Noir'],
      ['Paris', 'Anna Vidal'],
    ]);
  });

  it.each([{ status: 'any' }, {}])('answers %j with every team, Lyon marked', async (args) => {
    lyonOut('withdrawn');

    const result = await run('find_fighters', args);

    expect(teamsOf(result.rows)).toEqual([
      ['Lyon (withdrawn)', 'Anna Petit'],
      ['Lyon (withdrawn)', 'Bea Roux'],
      ['Lyon (withdrawn)', 'Chloé Blanc'],
      ['Nantes', ''],
      ['Paris', 'Dora Noir'],
      ['Paris', 'Anna Vidal'],
    ]);
  });

  it('names a disqualified team, and in French as a team (feminine)', async () => {
    lyonOut('disqualified');
    const english = await run('find_fighters', { status: 'eliminated' });
    const french = await service.execute(
      teamTournament,
      'find_fighters',
      { status: 'eliminated', name_contains: 'Bea' },
      queryWords('fr'),
    );
    lyonOut('withdrawn');
    const frenchWithdrawn = await service.execute(
      teamTournament,
      'find_fighters',
      { status: 'eliminated', name_contains: 'Bea' },
      queryWords('fr'),
    );

    expect(english.rows?.[0]?.['Team']).toBe('Lyon (disqualified)');
    expect(french.rows?.[0]?.['Équipe']).toBe('Lyon (disqualifiée)');
    expect(frenchWithdrawn.rows?.[0]?.['Équipe']).toBe('Lyon (retirée)');
  });

  it('reads a stored value that is neither word as in', async () => {
    lyonOut('gone');

    const result = await run('find_fighters', { status: 'eliminated' });

    expect(result.render_hint).toBe('empty');
    expect(result.metadata.notes?.[0]).toContain('No matching teams');
  });
});

describe('get_fighter_stats in a team Tournament', () => {
  it("counts Lyon's bouts by side key, the result by the stored winner", async () => {
    const result = await run('get_fighter_stats', { fighter: 'Lyon' });

    expect(result.title).toBe('Stats for Lyon');
    // M1 is Lyon's win on the stored winner though Paris scored more; M5 is a loss.
    expect(result.card).toEqual({
      Matches: 3,
      Wins: 2,
      Losses: 1,
      Doubles: 1,
      Afterblows: 0,
      'Win rate': '67%',
    });
  });

  it('counts a double loss at the ceiling as a loss for both teams', async () => {
    const result = await run('get_fighter_stats', { fighter: 'Nantes' });

    expect(result.card).toMatchObject({ Matches: 1, Wins: 0, Losses: 1 });
  });

  it("answers a member's name with no card: a note names her team", async () => {
    const result = await run('get_fighter_stats', { fighter: 'Anna Petit' });

    expect(result.render_hint).toBe('list');
    expect(result.card).toBeUndefined();
    expect(result.title).toBe('Team members matching "Anna Petit"');
    expect(result.items).toEqual([{ label: 'Anna Petit', value: 'Lyon' }]);
    expect(result.metadata.notes).toEqual([
      'Anna Petit fights for Lyon: a team match gives no personal stats. Ask about the team.',
    ]);
  });

  it('names several teams the text fits, to ask again', async () => {
    const result = await run('get_fighter_stats', { fighter: 'a' });

    expect(result.title).toBe('Several teams match "a"');
    expect(result.items?.map((item) => item.label).sort()).toEqual(['Nantes', 'Paris']);
  });
});

describe('find_matches in a team Tournament', () => {
  it("finds a team's Matches by its name, the sides headed Teams", async () => {
    summariesMock.mockResolvedValue(new Map([[M1, { roundCode: 'LSW-P1-M01' }]]));
    const result = await run('find_matches', { fighter: 'Paris' });

    expect(result.columns).toEqual(['Match', 'Pool', 'Lice', 'Teams', 'Status', 'Scheduled']);
    expect(result.rows?.map((row) => row['Teams'])).toEqual([
      'Lyon vs Paris',
      'Paris vs Lyon',
      'Paris vs Nantes',
      'Lyon vs Paris',
    ]);
    expect(summariesMock).toHaveBeenCalledWith(expect.anything(), [M1, M2, M4, M5], null);
    expect(result.metadata.notes).toBeUndefined();
  });

  it("finds a member's team's Matches, and a note says whose they are", async () => {
    const result = await run('find_matches', { fighter: 'Chloé' });

    expect(summariesMock).toHaveBeenCalledWith(expect.anything(), [M1, M2, M3, M5], null);
    expect(result.metadata.notes).toEqual([
      "Chloé Blanc fights for Lyon: these are the team's matches.",
    ]);
  });

  it('asks again when the name fits members of two teams', async () => {
    const result = await run('find_matches', { fighter: 'Anna' });

    expect(result.render_hint).toBe('list');
    expect(result.items).toEqual([
      { label: 'Anna Petit', value: 'Lyon' },
      { label: 'Anna Vidal', value: 'Paris' },
    ]);
    expect(result.metadata.notes).toEqual(['Ask again with a more precise name']);
  });
});

describe('the other tools in a team Tournament', () => {
  it('ranks the teams in their own table, with no club', async () => {
    const result = await run('rank_fighters', { metric: 'win_rate', min_matches: 0 });

    expect(result.title).toBe('Top teams by win rate');
    expect(result.columns).toEqual(['Rank', 'Team', 'Matches', 'Wins', 'Win rate']);
    expect(result.rows).toEqual([
      { Rank: 1, Team: 'Lyon', Matches: 3, Wins: 2, 'Win rate': '67%' },
      { Rank: 2, Team: 'Paris', Matches: 4, Wins: 1, 'Win rate': '25%' },
      { Rank: 3, Team: 'Nantes', Matches: 1, Wins: 0, 'Win rate': '0%' },
    ]);
  });

  it('keeps the default floor of 3 bouts to be ranked', async () => {
    const result = await run('rank_fighters', { metric: 'wins' });

    expect(result.rows?.map((row) => row['Team'])).toEqual(['Lyon', 'Paris']);
    expect(result.metadata.notes).toEqual(['Min 3 matches required for ranking eligibility']);
  });

  it('answers compare_clubs empty: a team has no club', async () => {
    const result = await run('compare_clubs', { club_names: ['Alpha', 'Beta'] });

    expect(result.render_hint).toBe('empty');
    expect(result.metadata.notes).toEqual([
      'In a team tournament a team has no club or country: ask about the teams.',
    ]);
    expect(reads).toEqual([]);
  });

  it('counts the teams in the summary', async () => {
    const result = await run('get_tournament_summary', {});

    expect(result.items).toEqual([
      { label: 'Teams', value: 3 },
      { label: 'Matches', value: 5 },
      { label: 'Completed matches', value: 4 },
      { label: 'Doubles', value: 1 },
    ]);
    expect(tablesRead()).not.toContain('vw_tournament_query_fighters');
  });

  it('heads the bracket Teams', async () => {
    const bracket = await run('get_bracket_status', { weapon: 'longsword' });

    expect(bracket.columns).toEqual(['Round', 'Match', 'Teams', 'Status', 'Winner']);
    expect(bracket.rows).toEqual([
      { Round: 1, Match: 0, Teams: 'Lyon vs Paris', Status: 'Completed', Winner: 'Paris' },
    ]);
  });

  // A team has no club (814ae92cd): the team standings, like the team ranking, have no Club column.
  it('heads the standings Team, with no Club column, a nameless side an unknown person', async () => {
    const standings = await run('get_pool_standings', {});

    expect(standings.columns).toEqual(['Rank', 'Pool', 'Team', 'Wins', 'Score']);
    expect(standings.rows).toEqual([
      { Rank: 1, Pool: 'Pool A', Team: 'Grace Hopper', Wins: 1, Score: 9 },
      { Rank: 2, Pool: 'Pool A', Team: 'Ada Lovelace', Wins: 2, Score: 5 },
      { Rank: 1, Pool: 'Pool B', Team: 'Unknown person', Wins: 0, Score: 0 },
    ]);
  });
});

describe('an individual Tournament is unchanged', () => {
  it.each(EVERY_TOOL_CALL)('%s reads no team', async (name, args) => {
    world(everyToolTables());

    await service.execute(tournament, name, args, en);

    expect(tablesRead()).not.toContain('teams');
  });

  it('heads its sides Fighters and counts its Fighters', async () => {
    world(everyToolTables());

    const matches = await service.execute(tournament, 'find_matches', {}, en);
    const summary = await service.execute(tournament, 'get_tournament_summary', {}, en);

    expect(matches.columns).toContain('Fighters');
    expect(summary.items?.[0]).toEqual({ label: 'Fighters', value: 3 });
  });
});
