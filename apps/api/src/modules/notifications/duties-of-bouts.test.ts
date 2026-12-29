/**
 * The locked duties whose start a write of some bouts can move (operator rulings 220, 221).
 *
 * Pool A holds bout-a1 and bout-a2; the final is a bout of no Pool. Anna is locked on Pool A, Paul
 * on the final, Marc on bout-a2 alone. The decoys: a duty on Pool B, whose bouts are not named, a
 * duty still being planned on Pool A, and one on the final.
 */
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { lockedDutiesOfBouts, lockedDutiesOfPools } from './duties-of-bouts';

const bout = (id: string, poolId: string | null, round: string | null = null) => ({
  id,
  pool_id: poolId,
  swiss_round_id: round,
});
const onPool = (id: string, poolId: string, status = 'confirmed') => ({
  id,
  pool_id: poolId,
  match_id: null,
  status,
});
const onBout = (id: string, matchId: string, status = 'confirmed') => ({
  id,
  pool_id: null,
  match_id: matchId,
  status,
});

function tables(overrides: Record<string, TableSeed> = {}): Record<string, TableSeed> {
  return {
    matches: {
      rows: [
        bout('bout-a1', 'pool-a'),
        bout('bout-a2', 'pool-a'),
        bout('bout-b1', 'pool-b'),
        bout('final', null),
      ],
    },
    referee_assignments: {
      rows: [
        onPool('anna-pool-a', 'pool-a'),
        onPool('planned-pool-a', 'pool-a', 'assigned'),
        onPool('zoe-pool-b', 'pool-b'),
        onBout('marc-a2', 'bout-a2'),
        onBout('paul-final', 'final'),
        onBout('planned-final', 'final', 'assigned'),
      ],
    },
    ...overrides,
  };
}
const BOOM = { data: null, error: { message: 'boom' } };
const DUTY_COLUMNS =
  'id, person_id, event_id, pool_id, match_id, role, status, matches ( match_number_label, pool_id, swiss_round_id, lice_id, status, lices ( name ), phases(config_json,tournaments(weapon,name)),pools(sort_order),bracket_slots(round),swiss_rounds(round_number) )';

async function dutiesOf(matchIds: string[], overrides: Record<string, TableSeed> = {}) {
  const db = mockSupabase(tables(overrides));
  const duties = await lockedDutiesOfBouts(db as never, matchIds);
  return { db, duties: duties.map((duty) => duty.id).sort() };
}

describe('the locked duties of some bouts', () => {
  it('finds the duty on a bout that is named', async () => {
    expect((await dutiesOf(['final'])).duties).toEqual(['paul-final']);
  });

  it("finds the duty on the bout's Pool, and those on the other bouts of that Pool", async () => {
    // bout-a1 is named: Anna's Pool duty can move. Marc's rows on Pool A are one duty, which may start
    // at another of its bouts now.
    expect((await dutiesOf(['bout-a1'])).duties).toEqual(['anna-pool-a', 'marc-a2']);
  });

  it('finds the rows on the other bouts of a Swiss round, on every piste', async () => {
    const swiss = {
      matches: {
        rows: [bout('s-1', null, 'r-1'), bout('s-2', null, 'r-1'), bout('s-3', null, 'r-2')],
      },
      referee_assignments: {
        rows: [onBout('d-1', 's-1'), onBout('d-2', 's-2'), onBout('d-3', 's-3')],
      },
    };
    expect((await dutiesOf(['s-1'], swiss)).duties).toEqual(['d-1', 'd-2']);
  });

  it('finds both kinds at once, each duty once', async () => {
    const { duties } = await dutiesOf(['bout-a1', 'bout-a2', 'final']);

    expect(duties).toEqual(['anna-pool-a', 'marc-a2', 'paul-final']);
  });

  it('leaves out a duty that is not locked: it rings for nobody (ruling 220)', async () => {
    const { duties } = await dutiesOf(['bout-a1', 'final']);

    expect(duties).not.toContain('planned-pool-a');
    expect(duties).not.toContain('planned-final');
  });

  it('asks for columns the tables have, by the bouts and by their Pools', async () => {
    const { db } = await dutiesOf(['bout-a1', 'bout-a2', 'final']);

    // Each read twice: the second page is empty.
    const once = <T>(calls: T[]) => calls.filter((_call, n) => n % 2 === 0);
    expect(once(selectsFor(db.from, 'matches'))).toEqual(['id, pool_id, swiss_round_id', 'id']);
    // The columns both alert families read: one row serves the referee's and his followers'.
    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(new Set([DUTY_COLUMNS]));
    // Each Pool once, however many of its bouts were named.
    expect(once(filtersFor(db.from, 'matches', 'in'))).toEqual([
      ['id', ['bout-a1', 'bout-a2', 'final']],
      ['pool_id', ['pool-a']],
    ]);
    expect(new Set(filtersFor(db.from, 'referee_assignments', 'eq').map(String))).toEqual(
      new Set(['status,confirmed']),
    );
    expect(once(filtersFor(db.from, 'referee_assignments', 'in'))).toEqual([
      ['match_id', ['bout-a1', 'bout-a2', 'final']],
      ['pool_id', ['pool-a']],
    ]);
  });

  it('reads no Pool duty when no bout named sits in a Pool', async () => {
    const { db } = await dutiesOf(['final']);

    expect(new Set(filtersFor(db.from, 'referee_assignments', 'in').map(String))).toEqual(
      new Set(['match_id,final']),
    );
  });

  it('reads nothing when no bout is named', async () => {
    const { db, duties } = await dutiesOf([]);

    expect(duties).toEqual([]);
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('a failed read of the bouts is a plain Error, not "no duty"', async () => {
    const failure = await dutiesOf(['bout-a1'], { matches: BOOM }).catch((error: unknown) => error);

    expect((failure as Error).constructor).toBe(Error);
    expect((failure as Error).message).toBe('moved bouts read failed: boom');
  });

  it.each<[string, unknown[]]>([
    ['duties on the moved bouts', [BOOM]],
    // The bouts' rows, their empty last page, then the Pools'.
    [
      'duties on the Pools',
      [{ data: [{ id: 'marc-a2' }], error: null }, { data: [], error: null }, BOOM],
    ],
  ])('a failed read of the %s is a plain Error too', async (what, answers) => {
    const failure = await dutiesOf(['bout-a1', 'bout-a2'], {
      referee_assignments: answers as never,
    }).catch((error: unknown) => error);

    expect((failure as Error).constructor).toBe(Error);
    expect((failure as Error).message).toBe(`${what} read failed: boom`);
  });
});

/** The door for bouts that are gone: they cannot be named, their Pools can. */
describe('the locked duties of some Pools', () => {
  async function poolDutiesOf(poolIds: string[], overrides: Record<string, TableSeed> = {}) {
    const db = mockSupabase(tables(overrides));
    const duties = await lockedDutiesOfPools(db as never, poolIds);
    return { db, duties: duties.map((duty) => duty.id).sort() };
  }

  it('finds the locked duty on a Pool that is named, and the rows on the bouts that stay', async () => {
    // Marc refereed bout-a1, which went and took its row along (0179), and bout-a2: his duty starts there.
    expect((await poolDutiesOf(['pool-a'])).duties).toEqual(['anna-pool-a', 'marc-a2']);
  });

  it('asks for the columns both alert families read, by the Pools and by their bouts', async () => {
    const { db } = await poolDutiesOf(['pool-a', 'pool-b']);

    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(new Set([DUTY_COLUMNS]));
    expect(filtersFor(db.from, 'referee_assignments', 'in')).toContainEqual([
      'pool_id',
      ['pool-a', 'pool-b'],
    ]);
    expect(filtersFor(db.from, 'referee_assignments', 'in')).toContainEqual([
      'match_id',
      ['bout-a1', 'bout-a2', 'bout-b1'],
    ]);
  });

  it('reads nothing when no Pool is named', async () => {
    const { db, duties } = await poolDutiesOf([]);

    expect(duties).toEqual([]);
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('a failed read is a plain Error, not "no duty"', async () => {
    const failure = await poolDutiesOf(['pool-a'], { referee_assignments: BOOM }).catch(
      (error: unknown) => error,
    );

    expect((failure as Error).constructor).toBe(Error);
    expect((failure as Error).message).toBe('duties on the Pools read failed: boom');
  });
});
