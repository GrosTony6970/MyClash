/**
 * `find_fighters` and `find_matches` show fewer rows than they found, and say so: how many there are in
 * all, the team the cut falls inside, and how to see the rest. In silence, Claude took 50 rows for the
 * whole Tournament.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitableChain,
  fighterRows,
  poolBout,
  REG_ADA,
  REG_GRACE_H,
  teamBouts,
  teamRows,
  teamTournament,
  tournament,
  uuid,
} from './tournament-query.tools.fixtures';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { queryWords } from './tournament-query.words';

const fromMock = vi.fn();
const service = new TournamentQueryToolsService(
  { service: { from: fromMock } } as never,
  {} as never,
);
let fighters: unknown[];
let bouts: unknown[];

beforeEach(() => {
  fighters = fighterRows;
  bouts = [];
  fromMock.mockImplementation((table: string) => {
    const data: Record<string, unknown[]> = {
      teams: teamRows(),
      vw_tournament_query_fighters: fighters,
      vw_tournament_query_matches: bouts,
    };
    return awaitableChain({ data: data[table] ?? [], error: null });
  });
});

const notesOf = async (
  of: typeof tournament,
  args: Record<string, unknown>,
  locale: 'en' | 'fr' = 'en',
  tool = 'find_fighters',
) => (await service.execute(of, tool, args, queryWords(locale))).metadata.notes;

const ASK_MORE = 'Ask for more (200 at most), or with a more precise name.';

describe('fighters', () => {
  const asked = (args: Record<string, unknown>, locale?: 'fr') => notesOf(tournament, args, locale);

  it('says how many match in all, counted after the filters', async () => {
    expect(await asked({ limit: 2 })).toEqual(['The list is cut: 2 of 3 fighters.', ASK_MORE]);
    // Two fighters are named Grace.
    expect(await asked({ name_contains: 'grace', limit: 1 })).toEqual([
      'The list is cut: 1 of 2 fighters.',
      ASK_MORE,
    ]);
    expect(await asked({ limit: 1 }, 'fr')).toEqual([
      'La liste est coupée. Combattants affichés : 1 sur 3.',
      'Demandez-en plus (200 au maximum), ou reposez la question avec un nom plus précis.',
    ]);
  });

  it('a call that asked for the most is told a more precise name only', async () => {
    fighters = Array.from({ length: 201 }, (_, n) => ({
      ...fighterRows[0]!,
      registration_id: uuid(1000 + n),
    }));
    expect(await asked({ limit: 200 })).toEqual([
      'The list is cut: 200 of 201 fighters.',
      'Ask again with a more precise name.',
    ]);
    expect(await asked({ limit: 199 })).toEqual([
      'The list is cut: 199 of 201 fighters.',
      ASK_MORE,
    ]);
  });

  it('says nothing when it shows every fighter', async () => {
    expect(await asked({})).toBeUndefined();
  });
});

// Lyon has three members, Nantes none (a row of its own), Paris two: six rows, three teams.
describe('teams', () => {
  const asked = (args: Record<string, unknown>, locale?: 'fr') =>
    notesOf(teamTournament, args, locale);

  it('says how many rows and teams there are, and which team the cut falls inside', async () => {
    expect(await asked({ limit: 2 })).toEqual([
      'The list is cut: 2 of 6 rows. Matching teams in all: 3.',
      'Lyon is not complete in this list.',
      ASK_MORE,
    ]);
    expect(await asked({ limit: 5 }, 'fr')).toEqual([
      'La liste est coupée. Lignes affichées : 5 sur 6. Équipes trouvées en tout : 3.',
      'Liste incomplète pour Paris.',
      'Demandez-en plus (200 au maximum), ou reposez la question avec un nom plus précis.',
    ]);
  });

  it('names no team when the cut falls between two', async () => {
    expect(await asked({ limit: 3 })).toEqual([
      'The list is cut: 3 of 6 rows. Matching teams in all: 3.',
      ASK_MORE,
    ]);
    // The rows and teams counted are those that match: an Anna on Lyon, another on Paris.
    expect(await asked({ name_contains: 'anna', limit: 1 })).toEqual([
      'The list is cut: 1 of 2 rows. Matching teams in all: 2.',
      ASK_MORE,
    ]);
  });

  it('says nothing when it shows every row', async () => {
    expect(await asked({})).toBeUndefined();
    expect(await asked({ limit: 6 })).toBeUndefined();
  });
});

describe('Matches', () => {
  const asked = (args: Record<string, unknown>, locale?: 'fr') =>
    notesOf(tournament, args, locale, 'find_matches');
  const many = (n: number, from: number, extra = {}) =>
    Array.from({ length: n }, (_, at) => poolBout(uuid(from + at), REG_ADA, REG_GRACE_H, extra));

  it('says how many match in all, counted after the filters', async () => {
    bouts = [...many(80, 1000), ...many(3, 2000, { pool_name: 'Pool B' })];
    expect(await asked({ pool: 'Pool A' })).toEqual([
      'The list is cut: 50 of 80 matches.',
      'Ask for more (200 at most), or for one pool, piste, status or name.',
    ]);
    expect(await asked({ pool: 'Pool B', limit: 2 }, 'fr')).toEqual([
      'La liste est coupée. Combats affichés : 2 sur 3.',
      'Demandez-en plus (200 au maximum), ou précisez une poule, une lice, un statut ou un nom.',
    ]);
  });

  it('a call that asked for the most is told a closer question only', async () => {
    bouts = many(201, 1000);
    expect(await asked({ limit: 200 })).toEqual([
      'The list is cut: 200 of 201 matches.',
      'Ask again for one pool, piste, status or name.',
    ]);
  });

  it('keeps the note that says whose matches a member leads to', async () => {
    bouts = teamBouts();
    const notes = await notesOf(teamTournament, { fighter: 'Bea', limit: 1 }, 'en', 'find_matches');
    expect(notes).toEqual([
      "Bea Roux fights for Lyon: these are the team's matches.",
      'The list is cut: 1 of 4 matches.',
      'Ask for more (200 at most), or for one pool, piste, status or name.',
    ]);
  });

  it('says nothing when it shows every Match', async () => {
    bouts = many(50, 1000);
    expect(await asked({})).toBeUndefined();
  });
});
