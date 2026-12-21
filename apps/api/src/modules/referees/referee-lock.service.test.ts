/**
 * What a lock and an unlock would do, asked before either (ADR-019): how many duties and referees, as the
 * board counts them, and the Impossible duties a lock refuses over. The lock itself, behind its route, is
 * `auto-assign.controller.test.ts`'s.
 */
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import type { RefereeConflictEntry } from './assignment-board.service';
import { RefereeLockService } from './referee-lock.service';

const duty = (id: string, person: string, on: { pool?: string; match?: string }, over = {}) => ({
  id,
  event_id: 'event-1',
  person_id: person,
  role: 'table',
  scope_type: on.pool ? 'pool' : 'match',
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  status: 'assigned',
  ...over,
});
const bout = (id: string, pool: string) => ({
  id,
  pool_id: pool,
  swiss_round_id: null,
  lice_id: null,
  status: 'scheduled',
});
const conflict = (level: 'impossible' | 'discouraged', personId: string) =>
  ({
    personId,
    unitId: 'pool-1',
    role: 'table',
    level,
    reasons: [{ code: 'fights_overlap', level, against: { id: 'm-9' } }],
  }) as RefereeConflictEntry;

function makeService(rows: ReturnType<typeof duty>[], conflicts: RefereeConflictEntry[] = []) {
  const supabase = mockSupabase({
    referee_assignments: { rows },
    matches: { rows: [bout('m-1', 'pool-2'), bout('m-2', 'pool-2')] },
  });
  const checkEvent = vi.fn().mockResolvedValue({ conflicts, units: [] });
  const service = new RefereeLockService(
    supabase as never,
    {} as never,
    {} as never,
    {} as never,
    { checkEvent } as never,
  );
  return { service, supabase };
}

const ROWS = [
  duty('a', 'paul', { pool: 'pool-1' }),
  // Marc refereed Pool 2 bout by bout: one duty.
  duty('b', 'marc', { match: 'm-1' }),
  duty('c', 'marc', { match: 'm-2' }),
  duty('d', 'paul', { match: 'm-1' }, { role: 'director' }),
  duty('told', 'zoe', { pool: 'pool-3' }, { status: 'confirmed' }),
  duty('far', 'zoe', { pool: 'pool-9' }, { event_id: 'event-2' }),
];

describe('what a lock would do', () => {
  it('counts the assigned duties and their referees, and lists the Impossible ones by key', async () => {
    const { service, supabase } = makeService(ROWS, [
      conflict('impossible', 'marc'),
      conflict('discouraged', 'paul'),
    ]);
    await expect(service.checkLock('event-1')).resolves.toEqual({
      duties: 3,
      referees: 2,
      impossible: [
        { ...conflict('impossible', 'marc'), key: 'pool-1|marc|table|fights_overlap:m-9' },
      ],
    });
    expect(supabase.writes).toEqual([]);
    expect(new Set(selectsFor(supabase.from, 'referee_assignments'))).toEqual(
      new Set(['id, person_id, role, pool_id, match_id']),
    );
    expect(filtersFor(supabase.from, 'referee_assignments', 'eq').slice(0, 2)).toEqual([
      ['event_id', 'event-1'],
      ['status', 'assigned'],
    ]);
  });
});

it('an unlock would reopen the confirmed duties, and asks the checker nothing', async () => {
  const { service, supabase } = makeService(ROWS);
  await expect(service.checkUnlock('event-1')).resolves.toEqual({ duties: 1, referees: 1 });
  expect(supabase.writes).toEqual([]);
});
