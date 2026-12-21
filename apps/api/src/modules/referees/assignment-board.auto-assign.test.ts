/**
 * What a run of auto-assign is about (ruling 1065): the units that still wait, and the automatic
 * duties on them. Only the board's row read is stubbed: the commitments, the engine and the checker
 * are the real ones.
 *
 * Pool A runs 10:00 to 10:20, Pool B is at 10:00 on another piste, the Swiss round at 14:00; the
 * bracket bout at 16:00 is over (`assignment-board.crew-writes.fixtures.ts`).
 */
import { describe, expect, it } from 'vitest';
import type { AutoAssignRow } from './auto-assign-changes';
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
    await expect(written(rows)).resolves.toEqual([]);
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
    const { service, sent } = run({ pools, assignments });
    const { assignments: takes } = await service.applyPreview('event-1');
    expect(takes.map((a) => a.poolId)).toEqual(['pool-a']);
    expect(sent()).toEqual([expect.objectContaining({ p_replaced_row_ids: ['d-m-1'] })]);
  });
});

/** By hand on some bouts of Pool A, in these roles. */
const byHand = (personId: string, role: string, ...matches: string[]) =>
  matches.map((match) => ({ ...row(personId, { match }, false, `h-${personId}-${match}`), role }));
const written = async (rows: World) => {
  const { service, sent } = run(rows);
  await service.applyPreview('event-1');
  return sent()
    .flatMap((args) => args!['p_rows'] as AutoAssignRow[])
    .map((r) => `${r.person_id} ${r.role}: ${r.pool_id ?? r.match_id}`);
};

describe('a place held bout by bout is a held place', () => {
  const pools = [POOL_A()];
  const TWO = staffing(['table'], ['table']);

  it('two people who share one place hold one place: the second is still to fill', async () => {
    const rows = {
      pools,
      slotConfigByTournament: TWO,
      assignments: [
        ...byHand('paul', 'table', 'm-1', 'm-2'),
        ...byHand('marc', 'table', 'm-3', 'm-4'),
      ],
    };
    // Bout by bout, as the first place is: a row on the whole Pool would show on no bout.
    await expect(written(rows)).resolves.toEqual([
      'ref table: m-1',
      'ref table: m-2',
      'ref table: m-3',
      'ref table: m-4',
    ]);
  });

  it('an incomplete place is filled on its empty bouts only, and nobody by hand goes', async () => {
    const assignments = byHand('marc', 'table', 'm-2', 'm-4');
    await expect(planOf({ pools, assignments })).resolves.toEqual({
      takes: ['pool-a: ref'],
      empty: [],
    });
    await expect(written({ pools, assignments })).resolves.toEqual([
      'ref table: m-1',
      'ref table: m-3',
    ]);
  });

  it('the empty bouts are judged one by one: busy between them is free', async () => {
    // Pool C runs at 10:05, while Marc has bout 2 of Pool A; Ref referees it by hand.
    const at = (time: string) =>
      ({
        ...unit('pool-c', 'pool', [{ ...POOL_B.matches[0]!, id: 'c-1' } as never]),
        scheduledStart: `2026-05-21T${time}:00.000Z`,
        matches: [{ ...POOL_B.matches[0]!, id: 'c-1', scheduledAt: `2026-05-21T${time}:00.000Z` }],
      }) as never;
    const rows = (time: string) => ({
      pools: [POOL_A(), at(time)],
      assignments: [
        ...byHand('marc', 'table', 'm-2', 'm-4'),
        row('ref', { pool: 'pool-c' }, false),
      ],
    });
    expect((await planOf(rows('10:05'))).takes).toEqual(['pool-a: ref']);
    expect(await planOf(rows('10:10'))).toEqual({
      takes: [],
      empty: ['pool-a: referees_overlap'],
    });
  });

  it('a place that is complete is not filled again, whoever shares it', async () => {
    const assignments = [
      ...byHand('paul', 'table', 'm-1'),
      ...byHand('marc', 'table', 'm-2', 'm-3', 'm-4'),
    ];
    await expect(planOf({ pools, assignments })).resolves.toEqual({ takes: [], empty: [] });
  });

  it('two proposals of one role on a Pool are written the same way', async () => {
    const rows = {
      pools,
      slotConfigByTournament: TWO,
      candidates: ['ref', 'zed'].map(candidate),
      assignments: byHand('marc', 'table', 'm-1', 'm-2', 'm-3'),
    };
    await expect(written(rows)).resolves.toEqual([
      'ref table: m-4',
      ...['m-1', 'm-2', 'm-3', 'm-4'].map((match) => `zed table: ${match}`),
    ]);
  });

  it('another role held bout by bout changes nothing: one row on the Pool', async () => {
    const rows = {
      pools,
      slotConfigByTournament: staffing(['director'], ['table']),
      assignments: byHand('marc', 'director', 'm-1', 'm-2', 'm-3', 'm-4'),
    };
    await expect(written(rows)).resolves.toEqual(['ref table: pool-a']);
  });

  it('a voided bout of a round gets no referee', async () => {
    await expect(written({ pools: [SWISS(['voided'])] })).resolves.toEqual(['ref table: s-2']);
  });

  it('whoever was written by hand on a bout that is voided now may take the rest of its round', async () => {
    const left = [row('ref', { match: 's-1' }, false)];
    await expect(written({ pools: [SWISS(['voided'])], assignments: left })).resolves.toEqual([
      'ref table: s-2',
    ]);
  });
});
