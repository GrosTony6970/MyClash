import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { validateToolCall } from './tournament-query.tools';
import {
  awaitableChain,
  EVERY_TOOL_CALL,
  everyToolTables,
  namedBouts,
  poolTables,
  refereeRows,
  fighterRows,
  teamRows,
  teamToolTables,
  teamTournament,
  tournament,
} from './tournament-query.tools.fixtures';
import type { ToolResult } from './tournament-query.types';
import { queryWords, type QueryWords } from './tournament-query.words';

const summariesMock = vi.hoisted(() => vi.fn());
vi.mock('../matches/match-summaries', () => ({ matchSummaries: summariesMock }));

/**
 * The panel answers in the screen's language (rulings 1138, 1140). A translator that answers each
 * key with a marker shows any word the tools still write themselves: every title, column, label,
 * cell and note must be a marker or data the Tournament holds.
 */
const marked: QueryWords = Object.assign((key: string) => `«${key}»`, { locale: 'en' as const });
const MARKER = /^«[\w.]+»$/;

/**
 * The pool tables, headed by a custom ruleset's own label for a stat no word list knows: the
 * one header an answer shows as the ruleset wrote it.
 */
const CUSTOM_LABEL = 'Bouts won (house rule)';
const standings = () => ({
  ...poolTables(),
  columns: [
    { key: 'wins', label: CUSTOM_LABEL, type: 'number' },
    { key: 'score', label: 'Score', type: 'number' },
  ],
});

/**
 * The names the fixture holds: people, clubs, pools, lices, the weapon and the custom label.
 * Never a stored state ("completed"): a state shown raw must go red.
 */
function dataTexts(): Set<string> {
  const tables = everyToolTables();
  const rows = Object.values(tables).flat() as Array<Record<string, unknown>>;
  const fields = ['display_name', 'club_name', 'pool_name', 'lice_name', 'red_name', 'blue_name'];
  const names = rows.flatMap((row) => [...fields, 'judge_name'].map((field) => row[field]));
  const pools = standings().pools;
  return new Set(
    [
      tournament.weapon,
      CUSTOM_LABEL,
      ...names,
      ...pools.map((pool) => pool.poolName),
      ...pools.flatMap((pool) =>
        pool.rows.flatMap((row) => [row.displayName, row.club?.abbreviation]),
      ),
    ].filter((text): text is string => typeof text === 'string' && text !== ''),
  );
}

/** A number the answer formats itself: a clock time (T19's). A percentage is a word: "42 %". */
const FORMATTED = /^\d{1,2}:\d{2}( [AP]M)?$/;

function wordsOf(result: ToolResult): string[] {
  const cells = (record: Record<string, string | number>) => [
    ...Object.keys(record),
    ...Object.values(record).filter((value): value is string => typeof value === 'string'),
  ];
  return [
    result.title,
    ...(result.columns ?? []),
    ...(result.rows ?? []).flatMap(cells),
    ...cells(result.card ?? {}),
    ...(result.items ?? []).flatMap((item) => cells({ [item.label]: item.value })),
    ...(result.comparison?.entities ?? []),
    ...cells(
      Object.fromEntries(
        Object.entries(result.comparison?.metrics ?? {}).map(([name, values]) => [
          name,
          values.filter((value) => typeof value === 'string').join(', '),
        ]),
      ),
    ),
    ...(result.metadata.notes ?? []),
  ];
}

/** The texts of the answer that are neither a marker, nor fixture data, nor a formatted number. */
function strayWords(result: ToolResult, data: Set<string>): string[] {
  const isData = (text: string) =>
    text
      .split(/, | · /)
      .every((part) => data.has(part) || MARKER.test(part) || FORMATTED.test(part));
  return wordsOf(result).filter((text) => text !== '' && !MARKER.test(text) && !isData(text));
}

const fromMock = vi.fn();
const poolStandings = { getPoolStandings: vi.fn() };
const service = new TournamentQueryToolsService(
  { service: { from: fromMock } } as never,
  poolStandings as never,
);

function world(tables: Record<string, unknown[]>, standings: unknown) {
  poolStandings.getPoolStandings.mockResolvedValue(standings);
  fromMock.mockImplementation((tableName: string) =>
    awaitableChain({ data: tables[tableName] ?? [], error: null }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  summariesMock.mockResolvedValue(new Map());
});

describe('every word of an answer comes through its translator', () => {
  const data = dataTexts();

  it.each(EVERY_TOOL_CALL)('%s, with rows', async (name, args) => {
    world(everyToolTables(), standings());

    const result = await service.execute(tournament, name, args, marked);

    expect(result.render_hint, name).not.toBe('empty');
    expect(strayWords(result, data)).toEqual([]);
  });

  it.each(EVERY_TOOL_CALL)('%s, with nothing to show', async (name, args) => {
    world({}, { columns: [], rows: [] });

    const result = await service.execute(tournament, name, args, marked);

    // The summary counts zeros; every other tool says why it has nothing.
    expect(result.render_hint, name).toBe(
      name === 'get_tournament_summary' ? 'summary_stats' : 'empty',
    );
    expect(strayWords(result, new Set())).toEqual([]);
  });

  it.each([
    ['get_fighter_stats', { fighter: 'Grace' }],
    ['find_matches', { fighter: 'Grace' }],
    ['get_judge_stats', { judge: 'a' }],
  ])('%s, when the text fits several people', async (name, args) => {
    world(everyToolTables(), standings());

    const result = await service.execute(tournament, name, args, marked);

    expect(result.render_hint).toBe('list');
    expect(result.items!.length).toBeGreaterThan(1);
    expect(strayWords(result, data)).toEqual([]);
  });

  it.each([
    ['an unknown tool', 'drop_tables', {}],
    ['an unknown pool', 'find_matches', { pool: 'Pool Z' }],
    ['a ranking with no metric', 'rank_fighters', {}],
    ['stats with no fighter', 'get_fighter_stats', {}],
    ['stats with no judge', 'get_judge_stats', {}],
    ['standings with no pool or weapon', 'get_pool_standings', {}],
    ['a bracket with no weapon', 'get_bracket_status', {}],
  ])('the refusal of %s', (_what, name, args) => {
    const context = {
      weapons: ['longsword'],
      poolNames: ['Pool A'],
      liceNumbers: [1],
      divisions: [],
    };

    const refused = validateToolCall({ name, arguments: args }, context, marked);

    expect(refused).toEqual({ ok: false, message: expect.stringMatching(MARKER) });
  });
});

/** The team Tournament's names: its teams and their members, beside the other names. */
function teamDataTexts(): Set<string> {
  const teams = teamRows();
  const members = teams.flatMap((team) =>
    team.team_slots.map((slot) => `${slot.persons.given_name} ${slot.persons.family_name}`),
  );
  return new Set([...dataTexts(), ...teams.map((team) => team.name!), ...members]);
}

// Ruling 1110: the team words (Team, Member, Seat, the notes) come through the translator too.
describe('every word of a team answer comes through its translator', () => {
  const data = teamDataTexts();
  const calls: Array<[string, Record<string, unknown>]> = [
    ...EVERY_TOOL_CALL.map(([name, args]): [string, Record<string, unknown>] =>
      name === 'get_fighter_stats' ? [name, { fighter: 'Lyon' }] : [name, args],
    ),
    ['get_fighter_stats', { fighter: 'Anna Petit' }],
    ['get_fighter_stats', { fighter: 'a' }],
    ['find_matches', { fighter: 'Chloé' }],
    ['find_matches', { fighter: 'Anna' }],
    ['find_fighters', { club_name: 'Alpha' }],
    ['find_fighters', { status: 'eliminated' }],
    ['find_fighters', { name_contains: 'nobody' }],
    ['rank_fighters', { metric: 'win_rate', min_matches: 99 }],
  ];

  it.each(calls)('%s %j', async (name, args) => {
    world(teamToolTables(), standings());

    const result = await service.execute(teamTournament, name, args, marked);

    expect(strayWords(result, data)).toEqual([]);
  });
});

describe('a French screen', () => {
  it('reads find_matches in French: title, columns, states and sides', async () => {
    world(
      { vw_tournament_query_matches: namedBouts(), vw_tournament_query_fighters: fighterRows },
      null,
    );

    const result = await service.execute(tournament, 'find_matches', {}, queryWords('fr'));

    expect(result.title).toBe('Combats trouvés');
    expect(result.columns).toEqual(['Combat', 'Poule', 'Lice', 'Combattants', 'Statut', 'Prévu à']);
    expect(result.rows?.map((row) => [row['Combattants'], row['Statut']])).toEqual([
      ['Ada Lovelace vs Grace Hopper', 'Terminé'],
      ['Grace Hopper vs Ada Lovelace', 'Terminé'],
      ['Ada Lovelace vs Grace Hopper', 'Prévu'],
    ]);
  });

  it('writes a percentage the French way, a space before the sign; English keeps none', async () => {
    world(everyToolTables(), standings());
    const args = { metric: 'win_rate', min_matches: 0 };

    const fr = await service.execute(tournament, 'rank_fighters', args, queryWords('fr'));
    const en = await service.execute(tournament, 'rank_fighters', args, queryWords('en'));

    const rates = (rows: ToolResult['rows']) =>
      (rows ?? []).flatMap((row) => Object.values(row).filter((v) => String(v).includes('%')));
    expect(rates(fr.rows).length).toBeGreaterThan(0);
    expect(rates(fr.rows).every((rate) => /^\d+ %$/.test(String(rate)))).toBe(true);
    expect(rates(en.rows).every((rate) => /^\d+%$/.test(String(rate)))).toBe(true);
  });

  it('reads a team Tournament in French: the teams, the members and their places', async () => {
    world(teamToolTables(), null);

    const result = await service.execute(teamTournament, 'find_fighters', {}, queryWords('fr'));

    expect(result.title).toBe('Équipes trouvées');
    expect(result.columns).toEqual(['Équipe', 'Membre', 'Poste']);
    expect(result.rows?.slice(0, 3).map((row) => row['Poste'])).toEqual([
      'Place 1 · Capitaine',
      'Place 2',
      'Remplaçant',
    ]);
  });

  it('names a nameless referee in French', async () => {
    world(
      {
        ...everyToolTables(),
        vw_tournament_query_referees: [{ ...refereeRows[0]!, judge_name: null }],
      },
      null,
    );

    const result = await service.execute(
      tournament,
      'find_lagging_pools',
      { threshold_minutes: 0 },
      queryWords('fr'),
    );

    expect(result.rows?.find((row) => row['Poule'] === 'Pool A')?.['Arbitres']).toBe(
      'Arbitre inconnu',
    );
  });
});
