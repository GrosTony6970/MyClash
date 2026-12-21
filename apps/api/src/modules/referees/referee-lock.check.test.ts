/**
 * What a lock and an unlock would do, asked before either (ADR-019): how many duties and referees, as the
 * board counts them, the Impossible duties a lock refuses over, whom it would tell and whom not. The lock
 * itself is `referee-lock.service.test.ts`'s.
 */
import { describe, expect, it } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { filtersFor, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import {
  conflict,
  duty,
  inPool,
  LAST_BOUT,
  makeService,
  OVER,
  ROWS,
} from './referee-lock.fixtures';
import type { DutyStanding } from './unit-places';

describe('what a lock would do', () => {
  it('counts the assigned duties, their referees and the empty places, and lists what it refuses over', async () => {
    const { service, supabase } = makeService(
      ROWS,
      [
        conflict('impossible', 'marc'),
        conflict('discouraged', 'paul'),
        // Its last bout is over: a lock does not refuse over it.
        conflict('impossible', 'lea'),
      ],
      { 'lea-row': OVER },
    );
    await expect(service.checkLock('event-1')).resolves.toEqual({
      duties: 3,
      referees: 2,
      impossible: [
        {
          ...conflict('impossible', 'marc'),
          key: 'pool-1|marc|table|fights_overlap:m-9',
          progress: 'waiting',
          toCome: true,
        },
      ],
      people: [
        { personId: 'paul', told: true },
        { personId: 'marc', told: true },
      ],
      dutiesNotPublic: 0,
      emptyPlaces: 4,
      dutiesKey: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(supabase.writes).toEqual([]);
    // Every page asks the same.
    const asked = (method: 'eq' | 'in') =>
      new Set(
        filtersFor(supabase.from, 'referee_assignments', method).map((f) => JSON.stringify(f)),
      );
    expect(new Set(selectsFor(supabase.from, 'referee_assignments'))).toEqual(
      new Set([
        'id, person_id, role, pool_id, match_id, events(status), pools(phases(tournaments(status, events(status)))), matches(pool_id, swiss_round_id, lice_id, status, phases(tournaments(status, events(status))))',
      ]),
    );
    expect(asked('eq')).toEqual(new Set(['["event_id","event-1"]']));
    expect(asked('in')).toEqual(new Set(['["status",["assigned"]]']));
    expect(selectsFor(supabase.from, 'global_persons')[0]).toBe('id, claimed_by_user_id');
    expect(filtersFor(supabase.from, 'global_persons', 'in')[0]).toEqual(['id', ['paul', 'marc']]);
  });

  const hidden = (status: string, event = 'published') => ({
    pools: { phases: { tournaments: { status, events: { status: event } } } },
  });
  it.each<[string, SupabaseRow[], Record<string, DutyStanding>, object]>([
    [
      'no account',
      [duty('l', 'lea', { pool: 'pool-1' }), duty('g', 'gone', { pool: 'pool-1' })],
      {},
      {
        people: [
          { personId: 'gone', told: 'no_account' },
          { personId: 'lea', told: 'no_account' },
        ],
        dutiesNotPublic: 0,
      },
    ],
    [
      'a Tournament that is a draft, or of a draft Event',
      [
        duty('m', 'marc', { pool: 'pool-1' }, hidden('draft')),
        duty('p', 'paul', { pool: 'pool-1' }, hidden('published', 'draft')),
      ],
      {},
      {
        people: [
          { personId: 'marc', told: 'not_public' },
          { personId: 'paul', told: 'not_public' },
        ],
        dutiesNotPublic: 2,
      },
    ],
    [
      'nothing still to come',
      [duty('m', 'marc', { pool: 'pool-1' }, hidden('draft'))],
      { m: LAST_BOUT },
      { people: [{ personId: 'marc', told: 'nothing_to_come' }], dutiesNotPublic: 0 },
    ],
    [
      'one duty over, and one of a draft',
      [
        duty('a', 'marc', { pool: 'pool-1' }),
        duty('b', 'marc', { pool: 'pool-2' }, hidden('draft')),
      ],
      { a: OVER },
      { people: [{ personId: 'marc', told: 'not_public' }], dutiesNotPublic: 1 },
    ],
    [
      'told of one, and not of another of a draft',
      [
        duty('a', 'marc', { pool: 'pool-1' }, hidden('draft')),
        duty('b', 'marc', { pool: 'pool-2' }),
      ],
      {},
      { people: [{ personId: 'marc', told: true }], dutiesNotPublic: 1 },
    ],
    [
      'a duty of a piste, in a public Event',
      [duty('a', 'marc', {}, { events: { status: 'published' } })],
      {},
      { people: [{ personId: 'marc', told: true }], dutiesNotPublic: 0 },
    ],
  ])('says who is told, and why not: %s', async (_what, rows, standing, said) => {
    const { service } = makeService(rows, [], standing);
    await expect(service.checkLock('event-1')).resolves.toMatchObject(said);
  });

  it('names the duties it counts: as many others make another key', async () => {
    const keyOf = async (rows: SupabaseRow[]) =>
      (await makeService(rows).service.checkLock('event-1')).dutiesKey;
    const key = await keyOf(ROWS);
    expect(await keyOf([...ROWS])).toBe(key);
    // Marc's second bout went to another row: as many duties, and not the same.
    const moved = ROWS.map((row) => (row.id === 'c' ? { ...row, id: 'c2' } : row));
    expect(await keyOf(moved)).not.toBe(key);
  });

  it('a failed read of the accounts is a fault: nobody is said to have none', async () => {
    const { service, supabase } = makeService(ROWS);
    failCall(supabase.from, { table: 'global_persons', verb: 'select' });
    await expect(service.checkLock('event-1')).rejects.toThrow('the read of global_persons');
  });
});

it('an unlock would reopen the confirmed duties, and asks the checker nothing', async () => {
  const { service, supabase } = makeService(ROWS);
  await expect(service.checkUnlock('event-1')).resolves.toEqual({
    duties: 1,
    referees: 1,
    isLocked: true,
  });
  expect(supabase.writes).toEqual([]);
  const open = makeService(ROWS.filter((row) => row.status === 'assigned')).service;
  await expect(open.checkUnlock('event-1')).resolves.toMatchObject({ isLocked: false });
  // A bout voided since the lock: no duty is left on it, and the board is still locked.
  const voided = duty('v', 'zoe', inPool('pool-2', 'voided'), { status: 'confirmed' });
  await expect(makeService([voided]).service.checkUnlock('event-1')).resolves.toEqual({
    duties: 0,
    referees: 0,
    isLocked: true,
  });
});
