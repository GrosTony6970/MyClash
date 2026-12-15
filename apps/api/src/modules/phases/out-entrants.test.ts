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
import { seedLayoutOf } from '@myclash/rules/results';
import { singleElimBracket } from '@myclash/rules/scheduling';
import {
  NONE_MOVABLE,
  seatByPoolPlace,
  outSinceByEntrantOf,
  outTiersOf,
  seatCountOf,
  seatedSidesOf,
  seedLayoutOfRows,
  seatRanking,
  seatRankingInTiers,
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

describe('ruling 1365: out before the bracket was made gives its seat first', () => {
  const MADE_AT = '2026-11-01T12:00:00.000Z';
  // Anna out at 09:00, before the bracket; Ben out at 14:00, since; Chloé out but seated.
  const OUT = new Map<string, string | null>([
    ['anna', '2026-11-01T09:00:00.000Z'],
    ['ben', '2026-11-01T14:00:00.000Z'],
    ['chloe', '2026-11-01T14:00:00.000Z'],
  ]);
  const tiers = outTiersOf(OUT, new Set(['chloe']), MADE_AT);

  it('splits the movable ones by the bracket time; the seated one is in neither', () => {
    expect(tiers).toEqual({ madeWith: new Set(['ben']), outBefore: new Set(['anna']) });
  });

  it.each([[undefined], [''], ['not a time']])(
    'a bracket time that is no time (%j): a fault, not every one "before"',
    (madeAt) => {
      expect(() => outTiersOf(OUT, 'drop-all', madeAt as never)).toThrow(
        new OwnWordsError('the bracket phase came without its creation time'),
      );
      // Nobody to split: it decides nothing, so nothing to refuse.
      expect(outTiersOf(new Map(), 'drop-all', madeAt as never)).toEqual(NONE_MOVABLE);
      expect(outTiersOf(OUT, new Set(OUT.keys()), madeAt as never)).toEqual(NONE_MOVABLE);
    },
  );

  it('a time equal to the bracket’s is before it', () => {
    const atTheTime = new Map([['ben', MADE_AT]]);
    expect(outTiersOf(atTheTime, 'drop-all', MADE_AT).outBefore).toEqual(new Set(['ben']));
  });

  it('four seats for Anna (out before), Ben (out since) and three still in: Ben keeps one, Anna none', () => {
    const rows = [...ROWS.slice(0, 3), { rank: 4, entrantId: 'dan' }, ROWS[4]!];
    // Rank alone would keep Anna (`seatRanking`, above).
    expect(seatRankingInTiers(rows, tiers, 4)).toEqual([
      { rank: 1, entrantId: 'ben' },
      { rank: 2, entrantId: 'chloe' },
      { rank: 3, entrantId: 'dan' },
      { rank: 4, entrantId: 'eve' },
    ]);
  });

  it('five seats: both kept, the rows as they were; three: both replaced', () => {
    const rows = [...ROWS.slice(0, 3), { rank: 4, entrantId: 'dan' }, ROWS[4]!];
    expect(seatRankingInTiers(rows, tiers, 5)).toBe(rows);
    expect(seatRankingInTiers(rows, tiers, 3)).toEqual([
      { rank: 1, entrantId: 'chloe' },
      { rank: 2, entrantId: 'dan' },
      { rank: 3, entrantId: 'eve' },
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

describe('seedLayoutOfRows: the fill’s and the drift’s one reading of the slots', () => {
  it('a play-in of 10 as stored: the layout of its slots, seeds 1 and 2 in opposite halves', () => {
    const slots = singleElimBracket(10).slots.filter((s) => s.round <= 1);
    const layout = seedLayoutOfRows(
      slots.map((s) => ({
        round: s.round,
        position: s.position,
        source_a_ref: s.homeSource,
        source_b_ref: s.awaySource,
      })),
    );
    expect(layout).toEqual(
      seedLayoutOf(
        slots.map((s) => ({
          round: s.round,
          position: s.position,
          sourceARef: s.homeSource,
          sourceBRef: s.awaySource,
        })),
      ),
    );
    expect([layout.halfOf.get(1), layout.halfOf.get(2)]).toEqual(['top', 'bottom']);
  });
});

describe('seatByPoolPlace: the placement’s search, and its trace', () => {
  // Pools of 1, 2 and 3 in a bracket of 6: only the exact search keeps every Pool second out of
  // her winner's half (`bracket-r1-placement.test.ts`).
  const pools = [['a1'], ['b1', 'b2'], ['c1', 'c2', 'c3']].map((ids, k) => ({
    poolId: `p${k + 1}`,
    rows: ids.map((entrantId, i) => ({ rank: i + 1, entrantId })),
  }));
  const layout = seedLayoutOf(
    singleElimBracket(6).slots.map((s) => ({
      round: s.round,
      position: s.position,
      sourceARef: s.homeSource,
      sourceBRef: s.awaySource,
    })),
  );
  const ids = (seating: { rankings: { entrantId: string }[] }) =>
    seating.rankings.map((row) => row.entrantId);

  it('searched to its end: the best order, and says so', () => {
    const seating = seatByPoolPlace(pools, NONE_MOVABLE, 6, layout);
    expect(ids(seating)).toEqual(['a1', 'c1', 'b1', 'c2', 'b2', 'c3']);
    expect(seating.placementExhaustive).toBe(true);
  });

  it('out of budget: the best found, and the trace the fill’s audit line carries', () => {
    const seating = seatByPoolPlace(pools, NONE_MOVABLE, 6, layout, { budget: 1 });
    expect(ids(seating)).toEqual(['c1', 'b1', 'a1', 'c2', 'b2', 'c3']);
    expect(seating.placementExhaustive).toBe(false);
  });
});

describe('seatByPoolPlace: the last seats go to the best of that place (decision 49)', () => {
  // Four Pools of four in 14 seats: three of each, then two of the four fourths. The ranking puts
  // b4 and a4 first; by Pool order (every even place reversed) d4 and c4 would take them.
  const pools = ['a', 'b', 'c', 'd'].map((p) => ({
    poolId: p,
    rows: [1, 2, 3, 4].map((place) => ({ rank: place, entrantId: `${p}${place}` })),
  }));
  const ranking = [
    ...[1, 2, 3].flatMap((place) => ['a', 'b', 'c', 'd'].map((p) => `${p}${place}`)),
    ...['b4', 'a4', 'd4', 'c4'],
  ];
  const overallRank = new Map(ranking.map((id, i) => [id, i + 1]));
  const layout = seedLayoutOf(
    singleElimBracket(14).slots.map((s) => ({
      round: s.round,
      position: s.position,
      sourceARef: s.homeSource,
      sourceBRef: s.awaySource,
    })),
  );
  const fourths = (seating: { rankings: { entrantId: string }[] }) =>
    seating.rankings
      .map((row) => row.entrantId)
      .filter((id) => id.endsWith('4'))
      .sort();

  it('14 seats from 4 Pools: the two best fourths', () => {
    const seating = seatByPoolPlace(pools, NONE_MOVABLE, 14, layout, { overallRank });
    expect(seating.rankings).toHaveLength(14);
    expect(fourths(seating)).toEqual(['a4', 'b4']);
  });

  it('with no ranking, the place keeps the Pools’ order, as the Swiss draw reads it', () => {
    expect(fourths(seatByPoolPlace(pools, NONE_MOVABLE, 14, layout))).toEqual(['c4', 'd4']);
  });

  it('12 seats from 4 Pools: whole places, the same seats either way', () => {
    const layout12 = seedLayoutOf(
      singleElimBracket(12).slots.map((s) => ({
        round: s.round,
        position: s.position,
        sourceARef: s.homeSource,
        sourceBRef: s.awaySource,
      })),
    );
    expect(seatByPoolPlace(pools, NONE_MOVABLE, 12, layout12, { overallRank })).toEqual(
      seatByPoolPlace(pools, NONE_MOVABLE, 12, layout12),
    );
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

describe('outSinceByEntrantOf, an individual Tournament', () => {
  it('reads the Withdrawn and Disqualified Registrations of the Tournament, by id, with their time', async () => {
    const outSince = (time: string) => ({ out_since: `2026-11-01T${time}:00.000Z` });
    const db = mockSupabase({
      registrations: {
        rows: [
          { id: 'anna', tournament_id: 't-1', status: 'withdrawn', ...outSince('09:00') },
          { id: 'ben', tournament_id: 't-1', status: 'disqualified', ...outSince('14:00') },
          { id: 'chloe', tournament_id: 't-1', status: 'registered', out_since: null },
          { id: 'dan', tournament_id: 't-1', status: 'checked_in', out_since: null },
          { id: 'eve', tournament_id: 't-2', status: 'withdrawn', ...outSince('10:00') },
        ],
      },
    });

    // When each went out (ruling 1365).
    expect([...(await outSinceByEntrantOf(db.service as never, 't-1', 'individual'))]).toEqual([
      ['anna', '2026-11-01T09:00:00.000Z'],
      ['ben', '2026-11-01T14:00:00.000Z'],
    ]);
    // Paged by id: a second page asked after the last id, empty.
    expect(queriedTables(db.from)).toEqual(['registrations', 'registrations']);
    expect(selectsFor(db.from, 'registrations')).toEqual(['id, out_since', 'id, out_since']);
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
    await expect(outSinceByEntrantOf(db.service as never, 't-1', 'individual')).rejects.toThrow(
      new OwnWordsError('a paged read of the entrants: query_canceled (57014)'),
    );
  });
});

describe('outSinceByEntrantOf, a team Tournament', () => {
  it('reads the teams with an out status, by id, with when each went out', async () => {
    const db = mockSupabase({
      teams: {
        rows: [
          {
            id: 'lyon',
            tournament_id: 't-1',
            out_status: 'withdrawn',
            out_since: '2026-11-01T09:00Z',
          },
          {
            id: 'nice',
            tournament_id: 't-1',
            out_status: 'disqualified',
            out_since: '2026-11-01T14:00Z',
          },
          { id: 'paris', tournament_id: 't-1', out_status: null, out_since: null },
          {
            id: 'metz',
            tournament_id: 't-2',
            out_status: 'withdrawn',
            out_since: '2026-11-01T09:00Z',
          },
        ],
      },
    });

    expect([...(await outSinceByEntrantOf(db.service as never, 't-1', 'team'))]).toEqual([
      ['lyon', '2026-11-01T09:00Z'],
      ['nice', '2026-11-01T14:00Z'],
    ]);
    expect(queriedTables(db.from)).toEqual(['teams', 'teams']);
    expect(selectsFor(db.from, 'teams')).toEqual(['id, out_since', 'id, out_since']);
    expect(filtersFor(db.from, 'teams', 'eq')).toEqual([
      ['tournament_id', 't-1'],
      ['tournament_id', 't-1'],
    ]);
    expect(filtersFor(db.from, 'teams', 'not')).toEqual([
      ['out_status', 'is', null],
      ['out_status', 'is', null],
    ]);
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([]);
    expect(filtersFor(db.from, 'teams', 'gt')).toEqual([['id', 'nice']]);
    expect(filtersFor(db.from, 'teams', 'order')).toEqual([
      ['id', { ascending: true }],
      ['id', { ascending: true }],
    ]);
    expect(filtersFor(db.from, 'teams', 'limit')).toEqual([[READ_PAGE], [READ_PAGE]]);
  });
});
