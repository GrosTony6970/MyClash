/**
 * Who referees each Pool on the public pages (ruling 1064): a crew held bout by bout shows as one
 * held on the whole Pool. The two readers of it are `EventsService`'s: the public Pools page and
 * the referee count of the Event home.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { publishedPoolCrews } from './published-pool-crews';

beforeEach(quietFailedCalls);

let next = 0;
const duty = (person: string, role: string, on: { pool?: string; match?: string }, over = {}) => ({
  id: `d-${String(next++).padStart(5, '0')}`,
  event_id: 'event-1',
  scope_type: on.pool ? 'pool' : 'match',
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role,
  status: 'assigned',
  person_id: person,
  ...over,
});
const bout = (id: string, pool: string, status = 'scheduled') => ({ id, pool_id: pool, status });

function world(duties: Record<string, unknown>[], bouts: Record<string, unknown>[], maxRows = {}) {
  const supabase = mockSupabase({
    referee_assignments: { rows: duties, ...maxRows },
    matches: { rows: bouts },
  });
  return { supabase, db: supabase.service as unknown as SupabaseClient };
}

const shown = async (db: SupabaseClient, pools: string[]) =>
  Object.fromEntries(
    [...(await publishedPoolCrews(db, 'event-1', pools))].map(([pool, crew]) => [
      pool,
      crew.map((member) => `${member.role}: ${member.person_id}`),
    ]),
  );

describe('the crews of the public Pools page', () => {
  it('shows a crew held bout by bout, beside the roles held on the whole Pool', async () => {
    const { db } = world(
      [
        duty('Anna', 'assessor', { pool: 'p1' }),
        duty('Paul', 'director', { match: 'm1' }),
        duty('Marc', 'director', { match: 'm2' }),
        duty('Marc', 'director', { match: 'm3' }),
        duty('Zoé', 'director', { match: 'elsewhere' }),
      ],
      [bout('m1', 'p1', 'completed'), bout('m2', 'p1'), bout('m3', 'p1')],
    );
    expect(await shown(db, ['p1', 'p2'])).toEqual({
      p1: ['assessor: Anna', 'director: Paul', 'director: Marc'],
    });
  });

  it('two assessors of one Pool both show', async () => {
    const { db } = world(
      [duty('Anna', 'assessor', { pool: 'p1' }), duty('Léo', 'assessor', { pool: 'p1' })],
      [bout('m1', 'p1')],
    );
    expect(await shown(db, ['p1'])).toEqual({ p1: ['assessor: Anna', 'assessor: Léo'] });
  });

  it('a Pool with no bout yet shows the crew put on it, and a voided bout shows nobody', async () => {
    const { db } = world(
      [duty('Anna', 'assessor', { pool: 'p1' }), duty('Luc', 'director', { match: 'm9' })],
      [bout('m9', 'p2', 'voided')],
    );
    expect(await shown(db, ['p1', 'p2'])).toEqual({ p1: ['assessor: Anna'] });
  });

  it('counts the active duties of its Event only', async () => {
    const { db } = world(
      [
        duty('Anna', 'assessor', { pool: 'p1' }, { status: 'declined' }),
        duty('Luc', 'director', { pool: 'p1' }, { event_id: 'event-2' }),
        duty('Marc', 'director', { pool: 'p1' }, { status: 'confirmed' }),
      ],
      [bout('m1', 'p1')],
    );
    expect(await shown(db, ['p1'])).toEqual({ p1: ['director: Marc'] });
  });

  it('asks for the columns and the rows it needs', async () => {
    const { db, supabase } = world([duty('Anna', 'assessor', { pool: 'p1' })], [bout('m1', 'p1')]);
    await publishedPoolCrews(db, 'event-1', ['p1']);
    // Two reads each: the page, and the empty page that ends it.
    expect(selectsFor(supabase.from, 'referee_assignments')).toEqual(
      Array(2).fill('id, scope_type, match_id, pool_id, role, status, person_id'),
    );
    expect(filtersFor(supabase.from, 'referee_assignments', 'in').slice(0, 2)).toEqual([
      ['scope_type', ['pool', 'match']],
      ['status', ['assigned', 'confirmed', 'pending']],
    ]);
    expect(selectsFor(supabase.from, 'matches')).toEqual(Array(2).fill('id, pool_id'));
    expect(filtersFor(supabase.from, 'matches', 'in')[0]).toEqual(['pool_id', ['p1']]);
    expect(filtersFor(supabase.from, 'matches', 'neq')[0]).toEqual(['status', 'voided']);
  });

  it("reads past PostgREST's cut of 1000 rows", async () => {
    const others = Array.from({ length: READ_PAGE }, () => duty('X', 'table', { pool: 'p9' }));
    const { db } = world(
      [...others, duty('Anna', 'assessor', { pool: 'p1' })],
      [bout('m1', 'p1')],
      { maxRows: READ_PAGE },
    );
    expect(await shown(db, ['p1'])).toEqual({ p1: ['assessor: Anna'] });
  });

  it('a failed read is a fault, never an empty crew', async () => {
    const supabase = mockSupabase({
      referee_assignments: { data: null, error: { message: 'boom', code: '57014' } },
    });
    await expect(
      publishedPoolCrews(supabase.service as unknown as SupabaseClient, 'event-1', ['p1']),
    ).rejects.toThrow(OwnWordsError);
  });
});
