/**
 * An individual Tournament of more Registrations than one answer of PostgREST holds (1000): every
 * Fighter is read, page after page. Here one answer holds two.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { tournament, uuid } from './tournament-query.tools.fixtures';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { queryWords } from './tournament-query.words';

beforeEach(quietFailedCalls);

const VIEW = 'vw_tournament_query_fighters';
const registration = (n: number, name: string, tournamentId = tournament.tournamentId) => ({
  tournament_id: tournamentId,
  registration_id: uuid(n),
  person_id: uuid(500 + n),
  display_name: name,
  club_name: 'Alpha',
  status: 'registered',
});
// The last registered is the first by name; two are named Bea.
const ROWS = [
  registration(1, 'Dora'),
  registration(2, 'Bea'),
  registration(3, 'Elsa'),
  registration(4, 'Bea'),
  registration(5, 'Anna'),
  registration(6, 'Zoé', uuid(999)),
];

function asking(seed: Parameters<typeof mockSupabase>[0][string]) {
  const db = mockSupabase({ [VIEW]: seed });
  const service = new TournamentQueryToolsService({ service: db.service } as never, {} as never);
  const find = (args: Record<string, unknown>) =>
    service.execute(tournament, 'find_fighters', args, queryWords('en'));
  return { db, find };
}

describe('more Fighters than one answer holds', () => {
  it('lists every one, by name, and none of another Tournament', async () => {
    const { find } = asking({ rows: ROWS, maxRows: 2 });
    const { items } = await find({});
    expect(items?.map((item) => item.label)).toEqual(['Anna', 'Bea', 'Bea', 'Dora', 'Elsa']);
  });

  it('counts them all in the note of a cut list', async () => {
    const { find } = asking({ rows: ROWS, maxRows: 2 });
    expect((await find({ limit: 1 })).metadata.notes?.[0]).toBe(
      'The list is cut: 1 of 5 fighters.',
    );
  });

  it('asks each page for all columns of this Tournament, in the order of its key', async () => {
    const { db, find } = asking({ rows: ROWS, maxRows: 2 });
    await find({});
    // Three pages of rows, then the empty one that ends the read.
    expect(selectsFor(db.from, VIEW)).toEqual(Array(4).fill('*'));
    expect(filtersFor(db.from, VIEW, 'eq')).toEqual(
      Array(4).fill(['tournament_id', tournament.tournamentId]),
    );
    expect(filtersFor(db.from, VIEW, 'order')).toEqual(Array(4).fill(['registration_id']));
    expect(filtersFor(db.from, VIEW, 'limit')).toEqual(Array(4).fill([1000]));
    expect(filtersFor(db.from, VIEW, 'gt')).toEqual(
      [2, 4, 5].map((n) => ['registration_id', uuid(n)]),
    );
  });

  it('a page refused is a fault in our words, never fewer Fighters', async () => {
    const error = { code: '57014', message: 'secret' } as never;
    const { find } = asking({ data: null, error });
    await expect(find({})).rejects.toThrow(OwnWordsError);
  });
});
