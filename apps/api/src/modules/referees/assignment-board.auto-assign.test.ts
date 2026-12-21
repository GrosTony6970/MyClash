/**
 * What a run of auto-assign is about (ruling 1065): the units that still wait, and the automatic
 * duties on them. Only the board's row read is stubbed: the commitments, the engine and the checker
 * are the real ones.
 *
 * Pool A runs 10:00 to 10:20, Pool B is at 10:00 on another piste, the Swiss round at 14:00; the
 * bracket bout at 16:00 is over (`assignment-board.crew-writes.fixtures.ts`).
 */
import { describe, expect, it } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import {
  candidate,
  OTHERS,
  POOL_A,
  ROWS,
  staffing,
  SWISS,
  unit,
  world,
} from './assignment-board.crew-writes.fixtures';

type On = { match?: string; pool?: string };
const row = (personId: string, on: On, auto = true, id = `d-${on.match ?? on.pool}`) => ({
  id,
  person_id: personId,
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role: 'table',
  status: 'assigned',
  auto_assigned: auto,
  conflicts_jsonb: [],
});
const POOL_B = OTHERS[0]!;
type World = NonNullable<Parameters<typeof world>[0]>;
const run = (rows: World) =>
  world({
    candidates: [candidate('ref')],
    ruleSettings: {
      ...ROWS.ruleSettings,
      ratingBasedOrdering: true,
      workloadBalance: true,
    } as never,
    ...rows,
  });
const planOf = async (rows: World) => {
  const { assignments, missing } = await run(rows).service.preview('event-1');
  return {
    takes: assignments.map((a) => `${a.poolId}: ${a.personId}`),
    empty: missing.map((m) => `${m.poolId}: ${m.rejectionReasons.join(', ')}`),
  };
};

describe('a unit that has started is out of the plan', () => {
  it('gets no proposal and no empty place, a finished one neither', async () => {
    const pools = [POOL_A(['completed']), SWISS(['completed', 'completed']), ...OTHERS];
    await expect(planOf({ pools })).resolves.toEqual({ takes: ['pool-b: ref'], empty: [] });
  });

  it('a voided bout does not start one, and a round with voided bouts only has nobody to find', async () => {
    const pools = [POOL_A(['voided']), SWISS(['voided', 'voided'])];
    await expect(planOf({ pools })).resolves.toEqual({ takes: ['pool-a: ref'], empty: [] });
  });

  it('keeps its automatic referee, who is busy there', async () => {
    const rows = {
      pools: [POOL_A(['completed']), POOL_B],
      assignments: [row('ref', { pool: 'pool-a' })],
    };
    await expect(planOf(rows)).resolves.toEqual({
      takes: [],
      empty: ['pool-b: referees_overlap'],
    });
    const { service, db } = run(rows);
    await service.applyPreview('event-1');
    expect(writesTo(db, 'referee_assignments')).toEqual([]);
  });

  it('counts for the workload: the one who referees it comes last elsewhere', async () => {
    const rows = {
      pools: [POOL_A(['completed']), SWISS()],
      assignments: [row('amy', { pool: 'pool-a' })],
      candidates: ['amy', 'zed'].map(candidate),
    };
    expect((await planOf(rows)).takes).toEqual(['swiss-r1-l1: zed']);
  });
});

/**
 * The worker takes Paul off the first bout of Pool A, where he now fights, and puts Ref there (0312): an
 * automatic duty on one bout of a real Pool. The engine did not count it, and the write did not
 * replace it: Ref was proposed on Pool B at the same time.
 */
describe('a duty the worker put on one bout of a Pool', () => {
  const assignments = [row('ref', { match: 'm-1' })];

  it('books its referee once the Pool has started (hard rule 8)', async () => {
    const pools = [POOL_A(['running']), POOL_B];
    await expect(planOf({ pools, assignments })).resolves.toEqual({
      takes: [],
      empty: ['pool-b: referees_overlap'],
    });
  });

  it('is replaced as any automatic duty while the Pool waits: it goes, and he is free', async () => {
    const pools = [POOL_A(), POOL_B];
    const { service, db } = run({ pools, assignments });
    const { assignments: takes } = await service.applyPreview('event-1');
    expect(takes.map((a) => a.poolId)).toEqual(['pool-a']);
    const [gone] = writesTo(db, 'referee_assignments');
    expect(gone).toMatchObject({
      op: 'delete',
      filters: [
        { method: 'eq', args: ['event_id', 'event-1'] },
        { method: 'in', args: ['id', ['d-m-1']] },
      ],
    });
  });
});

describe('what an Apply writes over', () => {
  it('is the automatic duties of the units that wait, and nothing of the others', async () => {
    const { service, db } = run({
      pools: [POOL_A(), POOL_B, SWISS(['completed']), unit('pool-c', 'pool', [])],
      candidates: [candidate('ref'), candidate('lea')],
      slotConfigByTournament: staffing(['table']),
      assignments: [
        row('ref', { pool: 'pool-a' }),
        row('lea', { pool: 'pool-b' }, false),
        row('ref', { match: 's-1' }),
        row('lea', { pool: 'pool-c' }),
        row('ref', { pool: 'pool-of-another-day' }),
      ],
    });
    await service.applyPreview('event-1');
    const deleted = writesTo(db, 'referee_assignments').filter((write) => write.op === 'delete');
    expect(deleted.map(({ filters }) => filters.at(-1))).toEqual([
      { method: 'in', args: ['id', ['d-pool-a', 'd-pool-c']] },
    ]);
  });
});
