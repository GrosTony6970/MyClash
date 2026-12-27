/**
 * Who refereed which bouts, in which role (ruling 1069): the one source of every number about referees.
 * Pool 1 has four bouts. Paul directs the whole Pool; Marc took bout 2 from him, and Lea is at the table
 * of bout 3. A duty of the Pool counts its bouts, a bout given to somebody else counts for that one only.
 */
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  type PlacedBout,
  type RefereedBout,
  refereesByBout,
  refereesOfBouts,
  type StoredDuty,
} from './referees-of-bouts';

const DUTY = 'id, person_id, scope_type, role, pool_id, lice_id, match_id';
const NOWHERE = { match_id: null, pool_id: null, lice_id: null };
const duty = (
  id: string,
  person: string,
  role: string | null,
  on: Record<string, string>,
): StoredDuty => ({
  id,
  person_id: person,
  role,
  event_id: 'event-1',
  ...NOWHERE,
  ...on,
  scope_type: Object.keys(on)[0]!.replace('_id', ''),
});
const bout = (id: string, over: Partial<PlacedBout> = {}): PlacedBout => ({
  id,
  pool_id: 'pool-1',
  lice_id: 'lice-1',
  status: 'completed',
  ...over,
});
const POOL = ['m1', 'm2', 'm3', 'm4'].map((id) => bout(id));
const CREW = [
  duty('d1', 'paul', 'director', { pool_id: 'pool-1' }),
  duty('d2', 'marc', 'director', { match_id: 'm2' }),
  duty('d3', 'lea', 'table', { match_id: 'm3' }),
];
const said = (refereed: readonly RefereedBout<PlacedBout>[]) =>
  refereed.map((one) => `${one.bout.id} ${one.personId} ${one.role}`);

describe('who refereed each bout', () => {
  it('a duty on a Pool counts its bouts, but not the one somebody else took in that role', () => {
    expect(said(refereesByBout(CREW, POOL))).toEqual([
      'm1 paul director',
      'm2 marc director',
      'm3 lea table',
      'm3 paul director',
      'm4 paul director',
    ]);
  });

  it('nobody counts twice on one bout in one role, however many rows say it', () => {
    const paul = [
      duty('a', 'paul', 'director', { match_id: 'm1' }),
      duty('b', 'paul', 'director', { match_id: 'm1' }),
      duty('c', 'paul', 'director', { pool_id: 'pool-1' }),
      duty('d', 'paul', 'director', { lice_id: 'lice-1' }),
      duty('e', 'paul', 'table', { match_id: 'm1' }),
    ];
    expect(said(refereesByBout(paul, [bout('m1')]))).toEqual(['m1 paul director', 'm1 paul table']);
  });

  it('two assessors are two people; a duty with no role is one of its own', () => {
    const crew = [
      duty('a', 'ann', 'assessor', { pool_id: 'pool-1' }),
      duty('b', 'bob', 'assessor', { pool_id: 'pool-1' }),
      duty('c', 'bob', null, { match_id: 'm1' }),
    ];
    expect(said(refereesByBout(crew, [bout('m1')]))).toEqual([
      'm1 bob null',
      'm1 ann assessor',
      'm1 bob assessor',
    ]);
  });

  it('a duty on a piste counts the bouts of the piste that nobody nearer holds', () => {
    const crew = [...CREW, duty('d4', 'zoe', 'director', { lice_id: 'lice-1' })];
    const final = bout('final', { pool_id: null });
    const elsewhere = bout('other', { pool_id: null, lice_id: null });
    expect(said(refereesByBout(crew, [bout('m1'), final, elsewhere]))).toEqual([
      'm1 paul director',
      'final zoe director',
    ]);
  });
});

describe('the reads', () => {
  const world = (duties: object[], bouts: object[]) =>
    mockSupabase({
      referee_assignments: { rows: duties as never, maxRows: 2 },
      matches: { rows: bouts as never, maxRows: 2 },
    });
  type World = ReturnType<typeof world>;
  const ask = (db: World, of: Parameters<typeof refereesOfBouts>[1]) =>
    refereesOfBouts(db.service as never, of, (column, ids) =>
      db.service
        .from('matches')
        .select('id, pool_id, lice_id')
        .in(column, ids)
        .eq('status', 'completed'),
    );

  it('of an Event: every page of its duties and of the bouts that count, each bout once', async () => {
    const db = world(
      [...CREW, { ...duty('far', 'zoe', 'director', { match_id: 'm1' }), event_id: 'event-2' }],
      [...POOL, bout('m5', { status: 'running' })],
    );
    expect(said(await ask(db, { column: 'event_id', ids: ['event-1'] })).sort()).toEqual([
      'm1 paul director',
      'm2 marc director',
      'm3 lea table',
      'm3 paul director',
      'm4 paul director',
    ]);
    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(new Set([DUTY]));
    // The Event's duties only: nothing is asked by bout.
    expect(filtersFor(db.from, 'referee_assignments', 'in').map(([column]) => column)).toEqual(
      expect.not.arrayContaining(['match_id', 'pool_id']),
    );
    const asked = filtersFor(db.from, 'matches', 'in').map((filter) => JSON.stringify(filter));
    expect(new Set(asked)).toEqual(new Set(['["id",["m2","m3"]]', '["pool_id",["pool-1"]]']));
  });

  it('of a person: everybody on those bouts, so that a bout given away is not theirs', async () => {
    const other = duty('d9', 'marc', 'director', { match_id: 'm9' });
    const db = world([...CREW, other], [...POOL, bout('m9', { pool_id: null, lice_id: null })]);
    const refereed = said(await ask(db, { column: 'person_id', ids: ['paul'] }));
    expect(refereed.sort()).toEqual([
      'm1 paul director',
      'm2 marc director',
      'm3 lea table',
      'm3 paul director',
      'm4 paul director',
    ]);
    const asked = filtersFor(db.from, 'referee_assignments', 'in').map((f) => JSON.stringify(f));
    expect([...new Set(asked)]).toEqual([
      '["person_id",["paul"]]',
      '["match_id",["m1","m2","m3","m4"]]',
      '["pool_id",["pool-1"]]',
      '["lice_id",["lice-1"]]',
    ]);
  });

  it('of a person at some Events: the duties of another Event are not read, nor their bouts', async () => {
    const elsewhere = {
      ...duty('d8', 'paul', 'director', { match_id: 'm8' }),
      event_id: 'event-2',
    };
    const db = world([...CREW, elsewhere], [...POOL, bout('m8', { pool_id: null, lice_id: null })]);
    // More Events than one list holds: the one Paul worked at is in the second piece.
    const eventIds = [...Array.from({ length: 200 }, (_, n) => `night-${n}`), 'event-1'];
    const refereed = await ask(db, { column: 'person_id', ids: ['paul'], eventIds });
    expect(said(refereed).sort()).toEqual([
      'm1 paul director',
      'm2 marc director',
      'm3 lea table',
      'm3 paul director',
      'm4 paul director',
    ]);
    const events = filtersFor(db.from, 'referee_assignments', 'in').flatMap(([column, ids]) =>
      column === 'event_id' ? [(ids as string[]).length] : [],
    );
    expect(new Set(events)).toEqual(new Set([200, 1]));
    expect(JSON.stringify(filtersFor(db.from, 'matches', 'in'))).not.toContain('m8');
  });

  it('nobody asked, or nobody with a duty: nothing more is read', async () => {
    const db = world(CREW, POOL);
    expect(await ask(db, { column: 'person_id', ids: [] })).toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
    expect(await ask(db, { column: 'person_id', ids: ['nobody'] })).toEqual([]);
    expect(selectsFor(db.from, 'matches')).toEqual([]);
  });

  it.each([
    ['the duties', { table: 'referee_assignments', verb: 'select', nth: 1 }],
    ['the bouts', { table: 'matches', verb: 'select' }],
    // One duty is one page and the empty one after it.
    ['the duties of these bouts', { table: 'referee_assignments', verb: 'select', nth: 3 }],
  ] as const)('a failed read of %s is a fault, never fewer bouts', async (_, call) => {
    quietFailedCalls();
    const db = world(CREW, POOL);
    const made = failCall(db.from, call);
    await expect(ask(db, { column: 'person_id', ids: ['paul'] })).rejects.toEqual(
      new OwnWordsError(lostOf(`the read of ${call.table}`)),
    );
    expect(made()).toBe(true);
  });
});
