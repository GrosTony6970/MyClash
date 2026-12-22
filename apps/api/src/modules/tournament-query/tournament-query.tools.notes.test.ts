/**
 * The notes under an answer say something true, and once: a person reads them on the panel. Several
 * members of one name get one note for all; an average says what it is made of only when there is one;
 * a ranking that asks for no bout says nothing of a least number.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitableChain,
  poolBout,
  REG_ADA,
  REG_GRACE_H,
  teamToolTables,
  teamTournament,
  tournament,
  everyToolTables,
  teamRows,
  uuid,
} from './tournament-query.tools.fixtures';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { queryWords } from './tournament-query.words';

vi.mock('../matches/match-summaries', () => ({ matchSummaries: async () => new Map() }));

const fromMock = vi.fn();
const service = new TournamentQueryToolsService(
  { service: { from: fromMock } } as never,
  {} as never,
);
let tables: Record<string, unknown[]>;
beforeEach(() => {
  tables = everyToolTables();
  fromMock.mockImplementation((table: string) =>
    awaitableChain({ data: tables[table] ?? [], error: null }),
  );
});

const ask = (
  of: typeof tournament,
  tool: string,
  args: Record<string, unknown>,
  locale: 'en' | 'fr' = 'en',
) => service.execute(of, tool, args, queryWords(locale));

describe('a name several members answer to', () => {
  // Anna Petit is on Lyon, Anna Vidal on Paris.
  it('stats: one note for all, and each person with her team', async () => {
    tables = teamToolTables();
    const args = { fighter: 'Anna' };
    const { items, metadata } = await ask(teamTournament, 'get_fighter_stats', args);
    expect(items).toEqual([
      { label: 'Anna Petit', value: 'Lyon' },
      { label: 'Anna Vidal', value: 'Paris' },
    ]);
    expect(metadata.notes).toEqual([
      'These people fight for a team: a team match gives no personal stats. Ask about one team.',
    ]);
    const french = await ask(teamTournament, 'get_fighter_stats', args, 'fr');
    expect(french.metadata.notes).toEqual([
      "Ces personnes combattent en équipe : un combat par équipe ne donne pas de statistiques personnelles. Demandez celles d'une équipe.",
    ]);
  });

  it('Matches: two of one team, one note that names the team', async () => {
    const [lyon, ...others] = teamRows();
    // Bea Roux and Chloé Blanc: "b" is in both names, and in no team's.
    lyon!.team_slots = lyon!.team_slots.slice(1);
    tables = { ...teamToolTables(), teams: [lyon, ...others.slice(1)] };
    const { rows, metadata } = await ask(teamTournament, 'find_matches', { fighter: 'b' });
    expect(rows).toHaveLength(4);
    expect(metadata.notes).toEqual([
      "Several members of Lyon match this name: these are the team's matches.",
    ]);
  });
});

describe('the average duration of the schedule', () => {
  const ended = (n: number, minutes: number) =>
    poolBout(uuid(1000 + n), REG_ADA, REG_GRACE_H, {
      ended_at: new Date(Date.UTC(2026, 10, 26, 9, n)).toISOString(),
      duration_active_ms: minutes * 60_000,
    });
  const card = async () => {
    const { card, metadata } = await ask(tournament, 'get_schedule_status', {});
    return { average: card?.['Average match duration'], notes: metadata.notes };
  };

  it('is of the 30 that ended last, whatever the order they are read in', async () => {
    // Thirty of two minutes, and ten of nine minutes that ended before them.
    const late = Array.from({ length: 30 }, (_, n) => ended(20 + n, 2));
    const early = Array.from({ length: 10 }, (_, n) => ended(n, 9));
    tables = { ...tables, vw_tournament_query_matches: [...late, ...early] };
    expect(await card()).toEqual({
      average: '2m 0s',
      notes: ['Average match duration over the last completed matches, at most 30'],
    });
  });

  it('says nothing of an average when no Match has a duration', async () => {
    expect(await card()).toEqual({ average: 'n/a', notes: undefined });
  });
});

describe('the least number of Matches of a ranking', () => {
  it.each([
    ['fighters', tournament, everyToolTables],
    ['teams', teamTournament, teamToolTables],
  ])('%s: said when there is one, not for 0', async (_, of, given) => {
    tables = given();
    const notes = async (min_matches: number) =>
      (await ask(of, 'rank_fighters', { metric: 'wins', min_matches })).metadata.notes;
    expect(await notes(1)).toEqual(['Matches required to be ranked: 1 at least']);
    expect(await notes(0)).toBeUndefined();
  });
});
