/**
 * The crews the Pools page shows (`pool-crews.ts`): one crew, role by role (ruling 1064), and two
 * people who hold one role are both there. `listPoolsWithMatches`' own tests are in
 * `phases.service.test.ts`.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { crewOfBout, crewOfWholePool, readPoolCrews } from './pool-crews';

beforeEach(quietFailedCalls);

const duty = (person: string, role: string, on: { pool?: string; match?: string }) => ({
  id: `${person}-${role}-${on.pool ?? on.match}`,
  event_id: 'event-1',
  scope_type: on.pool ? 'pool' : 'match',
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role,
  person_id: person,
  global_persons: { display_name: person, given_name: null, family_name: null },
});

function world(rows: Record<string, unknown>[]) {
  const supabase = mockSupabase({
    referee_assignments: { rows },
    referee_skills: { rows: [{ id: 'assessor', name: 'Assesseur', color: 'blue' }] },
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
      'assessor: Anna',
      'table: Léo',
      'director: Marc',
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
      { ...duty('Léo', 'assessor', { pool: 'p1' }), id: 'again' },
    ]);
    const crews = await readPoolCrews(db, 'event-1');
    expect(named(crewOfBout(crews, 'm1', 'p1'))).toEqual(['assessor: Anna', 'assessor: Léo']);
    expect(named(crewOfWholePool(crews, 'p1'))).toEqual(['assessor: Anna', 'assessor: Léo']);
    expect(crewOfWholePool(crews, 'p1')[0]).toEqual({
      role: 'assessor',
      refereeId: 'Anna',
      refereeName: 'Anna',
      roleLabel: 'Assesseur',
      roleColor: 'blue',
    });
  });

  it('reads the Pool and bout duties of its Event', async () => {
    const { db, supabase } = world([duty('Anna', 'assessor', { pool: 'p1' })]);
    await readPoolCrews(db, 'event-1');
    expect(selectsFor(supabase.from, 'referee_assignments')).toEqual([
      'scope_type, match_id, pool_id, role, person_id, global_persons(display_name, given_name, family_name)',
    ]);
    expect(filtersFor(supabase.from, 'referee_assignments', 'eq')).toEqual([
      ['event_id', 'event-1'],
    ]);
    expect(filtersFor(supabase.from, 'referee_assignments', 'in')).toEqual([
      ['scope_type', ['pool', 'match']],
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
