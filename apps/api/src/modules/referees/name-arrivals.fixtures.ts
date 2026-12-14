/**
 * The worker's check of new names over seeded tables, for its tests (`name-arrivals.service.test.ts`,
 * `name-arrivals.after.test.ts`). The board and the reminders are doubles the tests answer for; what
 * is said to whom is mocked by each test file, and has its own (`referee-change-notice.test.ts`).
 */
import { vi } from 'vitest';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import type { Arrival } from './clashing-duties';
import { NameArrivalsService } from './name-arrivals.service';
import type { ClashPlan } from './next-clash';

export const NOW = new Date('2026-12-13T10:00:00.000Z');
export const PAST = '2026-12-13T09:59:00.000Z';

export const note = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  event_id: 'e1',
  match_id: 'semi-1',
  registration_id: 'reg-paul',
  team_id: null,
  person_id: null,
  attempts: 0,
  next_try_at: PAST,
  ...over,
});

export const bout = (id: string, red: string): SupabaseRow => ({
  id,
  status: 'scheduled',
  red_registration_id: red,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
});

export const plan = (
  row: string,
  taking: ClashPlan['taking'] = { personId: 'maya', dutyRowIds: [] },
) =>
  ({
    rowIds: [row],
    unitName: 'Sabre · Semi-final 1',
    cause: 'fights-in-it',
    leaving: { personId: 'paul', role: 'arbitre_table' },
    taking,
  }) satisfies ClashPlan;

export type NextClash = (
  eventId: string,
  arrivals: readonly Arrival[],
  handled: ReadonlySet<string>,
) => Promise<ClashPlan | null>;

export const nextClash = vi.fn<NextClash>();
export const refresh =
  vi.fn<(names: ReadonlyArray<{ matchId: string; registrationId: string }>) => Promise<void>>();
/** What the database function answers, in order; `done` once it is empty. */
export const answers: string[] = [];

/** Before each test: the clock at `NOW`, the doubles with no answer left. */
export function startClean(): void {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  nextClash.mockReset();
  refresh.mockReset();
  refresh.mockResolvedValue(undefined);
  answers.length = 0;
}

export function build(notes: SupabaseRow[], over: Record<string, SupabaseRow[]> = {}) {
  const db = mockSupabase(
    {
      bout_name_arrivals: { rows: notes },
      matches: {
        rows: over['matches'] ?? [bout('semi-1', 'reg-paul'), bout('semi-2', 'reg-lena')],
      },
      registrations: {
        rows: [
          { id: 'reg-paul', persons: { global_person_id: 'paul' } },
          { id: 'reg-lena', persons: { global_person_id: 'lena' } },
        ],
      },
      teams: { rows: [] },
      referee_assignments: {
        rows: over['referee_assignments'] ?? [
          { id: 'r1', event_id: 'e1', person_id: 'paul' },
          { id: 'r9', event_id: 'e2', person_id: 'lena' },
        ],
      },
      referee_duty_changes: { rows: over['referee_duty_changes'] ?? [] },
    },
    { replace_referee_duty: () => ({ data: answers.shift() ?? 'done', error: null }) },
  );
  const service = new NameArrivalsService(
    db as never,
    { nextClash } as never,
    { the: 'notifications' } as never,
    { the: 'followNotifications' } as never,
    { the: 'notificationEvents' } as never,
    { refreshNames: refresh } as never,
    { get: (name: string) => (name === 'DOMAIN' ? 'myclash.test' : undefined) } as never,
  );
  return { db, service };
}

type Db = ReturnType<typeof build>['db'];
export const swaps = (db: Db) => db.rpc.mock.calls.map(([, args]) => args);
export const upsertsOf = (db: Db) =>
  writesTo(db, 'referee_duty_changes').filter((write) => write.op === 'upsert');
export const forgotten = (db: Db) =>
  writesTo(db, 'bout_name_arrivals')
    .filter((write) => write.op === 'delete')
    .flatMap((write) => write.filters.find((f) => f.method === 'in')?.args[1] as string[]);
