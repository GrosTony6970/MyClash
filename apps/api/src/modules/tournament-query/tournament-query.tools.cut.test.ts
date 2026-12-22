/**
 * `find_fighters` shows fewer rows than it found, and says so: how many there are in all, the team the
 * cut falls inside, and how to see the rest. In silence, Claude took 50 rows for the whole Tournament.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitableChain,
  fighterRows,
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

beforeEach(() => {
  fighters = fighterRows;
  fromMock.mockImplementation((table: string) =>
    awaitableChain({ data: table === 'teams' ? teamRows() : fighters, error: null }),
  );
});

const notesOf = async (
  of: typeof tournament,
  args: Record<string, unknown>,
  locale: 'en' | 'fr' = 'en',
) => (await service.execute(of, 'find_fighters', args, queryWords(locale))).metadata.notes;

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
      'Demandez-en plus (200 au maximum), ou un nom plus précis.',
    ]);
  });

  it('a call that asked for the most is told a more precise name only', async () => {
    fighters = Array.from({ length: 201 }, (_, n) => ({
      ...fighterRows[0]!,
      registration_id: uuid(1000 + n),
    }));
    expect(await asked({ limit: 200 })).toEqual([
      'The list is cut: 200 of 201 fighters.',
      'Ask again with a more precise name',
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
      "L'équipe Paris n'est pas complète dans cette liste.",
      'Demandez-en plus (200 au maximum), ou un nom plus précis.',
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
