/**
 * The duties of an Event and the lock over them, shared by its two test files. The board's answer is given;
 * the senders are doubles. Test-only: `apps/api/tsconfig.build.json` lists it by path.
 */
import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import type { RefereeConflictEntry } from './assignment-board.service';
import type { DutyMessage } from './duty-units';
import { RefereeLockService } from './referee-lock.service';
import type { DutyStanding } from './unit-places';

export const duty = (
  id: string,
  person: string,
  on: { pool?: string; match?: object },
  over = {},
) => ({
  id,
  event_id: 'event-1',
  person_id: person,
  role: 'table',
  scope_type: on.pool ? 'pool' : 'match',
  pool_id: on.pool ?? null,
  match_id: on.match ? `m-${id}` : null,
  matches: on.match ?? null,
  pools: on.pool ? { phases: { tournaments: SHOWN } } : null,
  status: 'assigned',
  ...over,
});
const SHOWN = { status: 'published', events: { status: 'published' } };
export const inPool = (pool: string, status = 'scheduled') => ({
  match: {
    pool_id: pool,
    swiss_round_id: null,
    lice_id: null,
    status,
    phases: { tournaments: SHOWN },
  },
});
export const conflict = (level: 'impossible' | 'discouraged', personId: string) =>
  ({
    assignmentId: `${personId}-row`,
    personId,
    unitId: 'pool-1',
    role: 'table',
    level,
    reasons: [{ code: 'fights_overlap', level, against: { id: 'm-9' } }],
  }) as RefereeConflictEntry;

export function makeService(
  rows: SupabaseRow[],
  conflicts: RefereeConflictEntry[] = [],
  standing: Record<string, DutyStanding> = {},
) {
  const supabase = mockSupabase({
    referee_assignments: { rows, maxRows: 1000 },
    // Léa has no account; whoever is not here has none that can be found.
    global_persons: {
      rows: ['paul', 'marc', 'zoe', 'lea'].map((id) => ({
        id,
        claimed_by_user_id: id === 'lea' ? null : `u-${id}`,
      })),
    },
  });
  const checkEvent = vi.fn().mockResolvedValue({
    conflicts,
    units: [],
    standing: new Map(Object.entries(standing)),
    emptyPlaces: 4,
  });
  const writeManual = vi.fn().mockResolvedValue(undefined);
  const getBoard = vi.fn().mockResolvedValue({ locked: true });
  // What each step did, in its order: the moved message, then the lock message and the alerts.
  const steps: string[] = [];
  const own = vi.fn(async (id: string) => void steps.push(`own ${id}`));
  const followers = vi.fn(async (id: string) => void steps.push(`followers ${id}`));
  const message = vi.fn(
    async (id: string, _what: { about: DutyMessage }) => void steps.push(`message ${id}`),
  );
  const moved = vi.fn(async (id: string) => void steps.push(`moved ${id}`));
  const service = new RefereeLockService(
    supabase as never,
    { scheduleRefereeAssignmentStarting: own, scheduleRefereeAssignmentMoved: moved } as never,
    { scheduleRefereeStarting: followers } as never,
    { assignmentChanged: message } as never,
    { checkEvent, writeManual, getBoard } as never,
  );
  const board = { checkEvent, writeManual, getBoard };
  return { service, supabase, own, followers, message, moved, steps, ...board };
}

export const OVER: DutyStanding = { progress: 'over', toCome: false };
/** Its last bout runs: nothing of it is still to come. */
export const LAST_BOUT: DutyStanding = { progress: 'started', toCome: false };
export const UNDER_WAY: DutyStanding = { progress: 'started', toCome: true };

export const ROWS = [
  duty('a', 'paul', { pool: 'pool-1' }),
  // Marc refereed Pool 2 bout by bout: one duty.
  duty('b', 'marc', inPool('pool-2')),
  duty('c', 'marc', inPool('pool-2')),
  duty('d', 'paul', inPool('pool-2'), { role: 'director' }),
  // On a voided bout: no duty.
  duty('e', 'lea', inPool('pool-2', 'voided')),
  duty('told', 'zoe', { pool: 'pool-3' }, { status: 'confirmed' }),
  duty('far', 'zoe', { pool: 'pool-9' }, { event_id: 'event-2' }),
];
