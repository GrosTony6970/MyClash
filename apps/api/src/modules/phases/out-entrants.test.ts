/**
 * The seeding's rule for an out entrant, its pure parts and its read (slice 8, D5; rulings 1349,
 * 1354, 1364; Call 90). The overall standings 1 Anna, 2 Ben, 3 Chloé, 3 Dan, 5 Eve.
 */
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  outRegistrationIdsOf,
  seatCountOf,
  seatedSidesOf,
  seatRanking,
  skipAppliesTo,
} from './out-entrants';

const ROWS = [
  { rank: 1, entrantId: 'anna' },
  { rank: 2, entrantId: 'ben' },
  { rank: 3, entrantId: 'chloe' },
  { rank: 3, entrantId: 'dan' },
  { rank: 5, entrantId: 'eve' },
];

describe('seatRanking', () => {
  it('four seats, Ben movable: Ben replaced, the ranks closed up, the tie kept', () => {
    expect(seatRanking(ROWS, new Set(['ben']), 4)).toEqual([
      { rank: 1, entrantId: 'anna' },
      { rank: 2, entrantId: 'chloe' },
      { rank: 2, entrantId: 'dan' },
      { rank: 4, entrantId: 'eve' },
    ]);
  });

  it('five seats: nobody can take Ben’s seat, the rows as they were', () => {
    expect(seatRanking(ROWS, new Set(['ben']), 5)).toBe(ROWS);
  });

  it('nothing movable: the same array', () => {
    expect(seatRanking(ROWS, new Set(), 2)).toBe(ROWS);
    expect(seatRanking(ROWS, new Set(['lena']), 2)).toBe(ROWS);
  });

  it('Anna and Ben movable, one seat for them: Anna (the better rank) keeps hers', () => {
    const rows = [...ROWS.slice(0, 3), { rank: 4, entrantId: 'dan' }, ROWS[4]!];
    expect(seatRanking(rows, new Set(['anna', 'ben']), 4)).toEqual([
      { rank: 1, entrantId: 'anna' },
      { rank: 2, entrantId: 'chloe' },
      { rank: 3, entrantId: 'dan' },
      { rank: 4, entrantId: 'eve' },
    ]);
  });
});

describe('seatCountOf and seatedSidesOf', () => {
  const SLOTS = [
    { seedA: 1, seedB: 4, entrantAId: 'anna', entrantBId: 'dan' },
    // A play-in feeder: side B is not a seat, and who holds it is not seated by the fill.
    { seedA: 2, seedB: null, entrantAId: 'ben', entrantBId: 'winner' },
    { seedA: 3, seedB: null, entrantAId: null, entrantBId: null },
  ];

  it('counts the seeded sides', () => {
    expect(seatCountOf(SLOTS)).toBe(4);
  });

  it('names who holds a seeded side', () => {
    expect([...seatedSidesOf(SLOTS)]).toEqual(['anna', 'dan', 'ben']);
  });
});

describe('skipAppliesTo (ruling 1354)', () => {
  it.each([
    ['single_elim', true],
    ['double_elim', false],
    ['pool', false],
  ])('%s → %s', (type, applies) => {
    expect(skipAppliesTo(type)).toBe(applies);
  });
});

describe('outRegistrationIdsOf', () => {
  it('reads the Withdrawn and Disqualified Registrations of the Tournament, by id', async () => {
    const db = mockSupabase({
      registrations: {
        rows: [
          { id: 'anna', tournament_id: 't-1', status: 'withdrawn' },
          { id: 'ben', tournament_id: 't-1', status: 'disqualified' },
          { id: 'chloe', tournament_id: 't-1', status: 'registered' },
          { id: 'dan', tournament_id: 't-1', status: 'checked_in' },
          { id: 'eve', tournament_id: 't-2', status: 'withdrawn' },
        ],
      },
    });

    expect([...(await outRegistrationIdsOf(db.service as never, 't-1'))]).toEqual(['anna', 'ben']);
    // Paged by id: a second page asked after the last id, empty.
    expect(queriedTables(db.from)).toEqual(['registrations', 'registrations']);
    expect(selectsFor(db.from, 'registrations')).toEqual(['id', 'id']);
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual([
      ['tournament_id', 't-1'],
      ['tournament_id', 't-1'],
    ]);
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual([
      ['status', ['withdrawn', 'disqualified']],
      ['status', ['withdrawn', 'disqualified']],
    ]);
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([['id', 'ben']]);
    expect(filtersFor(db.from, 'registrations', 'order')).toEqual([
      ['id', { ascending: true }],
      ['id', { ascending: true }],
    ]);
    expect(filtersFor(db.from, 'registrations', 'limit')).toEqual([[READ_PAGE], [READ_PAGE]]);
  });

  it('a refused page is a database fault, not "nobody out"', async () => {
    quietFailedCalls();
    const db = mockSupabase({
      registrations: { data: null, error: { code: '57014', message: 'statement timeout' } },
    });
    await expect(outRegistrationIdsOf(db.service as never, 't-1')).rejects.toThrow(
      new OwnWordsError('a paged read of the entrants: query_canceled (57014)'),
    );
  });
});
