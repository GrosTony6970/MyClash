/**
 * The crews the Pools page shows (`pool-crews.ts`): one crew, role by role (ruling 1064), and two
 * people who hold one role are both there. `listPoolsWithMatches`' own tests are in
 * `phases.service.test.ts`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { crewOfBout, crewOfPool, readPoolCrews } from './pool-crews';

beforeEach(quietFailedCalls);

let next = 0;
const duty = (person: string, role: string, on: { pool?: string; match?: string }) => ({
  id: `d-${String(next++).padStart(5, '0')}`,
  event_id: 'event-1',
  scope_type: on.pool ? 'pool' : 'match',
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role,
  person_id: person,
  global_persons: { display_name: person, given_name: null, family_name: null },
});

function world(rows: Record<string, unknown>[], cut = {}) {
  const supabase = mockSupabase({
    referee_assignments: { rows, ...cut },
    referee_skills: {
      rows: [
        { id: 'director', name: 'Déclarant', color: 'orange', sort_order: 1 },
        { id: 'assessor', name: 'Assesseur', color: 'blue', sort_order: 2 },
        { id: 'table', name: 'Table', color: 'purple', sort_order: 3 },
      ],
    },
  });
  return { supabase, db: supabase.service as unknown as SupabaseClient };
}

const named = (crew: { role: string; refereeName: string }[]) =>
  crew.map((member) => `${member.role}: ${member.refereeName}`);

describe('the crews of the Pools page', () => {
  it('a director chosen for one bout leaves the assessor and the table of the Pool on it', async () => {
    const { db } = world([
      duty('Paul', 'director', { pool: 'p1' }),
      duty('Anna', 'assessor', { pool: 'p1' }),
      duty('Léo', 'table', { pool: 'p1' }),
      duty('Marc', 'director', { match: 'm1' }),
    ]);
    const crews = await readPoolCrews(db, 'event-1');
    expect(named(crewOfBout(crews, 'm1', 'p1'))).toEqual([
      'director: Marc',
      'assessor: Anna',
      'table: Léo',
    ]);
    expect(named(crewOfBout(crews, 'm2', 'p1'))).toEqual([
      'director: Paul',
      'assessor: Anna',
      'table: Léo',
    ]);
  });

  it('two assessors both show, on the bout and on the Pool; one person twice shows once', async () => {
    const { db } = world([
      duty('Anna', 'assessor', { pool: 'p1' }),
      duty('Léo', 'assessor', { pool: 'p1' }),
      duty('Léo', 'assessor', { pool: 'p1' }),
    ]);
    const crews = await readPoolCrews(db, 'event-1');
    expect(named(crewOfBout(crews, 'm1', 'p1'))).toEqual(['assessor: Anna', 'assessor: Léo']);
    expect(named(crewOfPool(crews, 'p1', ['m1']))).toEqual(['assessor: Anna', 'assessor: Léo']);
    expect(crewOfPool(crews, 'p1', ['m1'])[0]).toEqual({
      role: 'assessor',
      refereeId: 'Anna',
      refereeName: 'Anna',
      roleLabel: 'Assesseur',
      roleColor: 'blue',
    });
  });

  it('the header names everybody on one of the bouts, in role order, whoever came in for one', async () => {
    // Paul had the whole Pool: one bout was given to Marc, so he holds the others bout by bout.
    const { db } = world([
      duty('Marc', 'director', { match: 'm1' }),
      duty('Anna', 'assessor', { pool: 'p1' }),
      ...['m2', 'm3'].map((match) => duty('Paul', 'director', { match })),
      duty('Zoé', 'director', { match: 'm-voided' }),
      duty('Luc', 'director', { match: 'elsewhere' }),
    ]);
    const crews = await readPoolCrews(db, 'event-1');
    expect(named(crewOfPool(crews, 'p1', ['m1', 'm2', 'm3']))).toEqual([
      'director: Marc',
      'director: Paul',
      'assessor: Anna',
    ]);
    expect(named(crewOfPool(crews, 'p1', []))).toEqual(['assessor: Anna']);
  });

  it('lists the roles in the order of the Event, whatever order the rows came in', async () => {
    const { db } = world([
      duty('Léo', 'table', { pool: 'p1' }),
      duty('Anna', 'assessor', { match: 'm1' }),
      duty('Paul', 'director', { pool: 'p1' }),
    ]);
    const crews = await readPoolCrews(db, 'event-1');
    expect(named(crewOfBout(crews, 'm1', 'p1'))).toEqual([
      'director: Paul',
      'assessor: Anna',
      'table: Léo',
    ]);
  });

  it("reads past PostgREST's cut of 1000 rows", async () => {
    const others = Array.from({ length: READ_PAGE }, () => duty('X', 'table', { pool: 'p9' }));
    const { db } = world([...others, duty('Anna', 'assessor', { pool: 'p1' })], {
      maxRows: READ_PAGE,
    });
    const crews = await readPoolCrews(db, 'event-1');
    expect(named(crewOfBout(crews, 'm1', 'p1'))).toEqual(['assessor: Anna']);
  });

  it('reads the Pool and bout duties of its Event', async () => {
    const { db, supabase } = world([duty('Anna', 'assessor', { pool: 'p1' })]);
    await readPoolCrews(db, 'event-1');
    // Two reads: the page, and the empty page that ends it.
    expect(selectsFor(supabase.from, 'referee_assignments')).toEqual(
      Array(2).fill(
        'id, scope_type, match_id, pool_id, role, person_id, global_persons(display_name, given_name, family_name)',
      ),
    );
    expect(filtersFor(supabase.from, 'referee_assignments', 'eq')[0]).toEqual([
      'event_id',
      'event-1',
    ]);
    expect(filtersFor(supabase.from, 'referee_assignments', 'in')[0]).toEqual([
      'scope_type',
      ['pool', 'match'],
    ]);
  });

  it('a failed read is a fault, never "no crew"', async () => {
    const supabase = mockSupabase({
      referee_assignments: { data: null, error: { message: 'boom', code: '57014' } },
    });
    await expect(
      readPoolCrews(supabase.service as unknown as SupabaseClient, 'event-1'),
    ).rejects.toThrow(OwnWordsError);
  });
});
