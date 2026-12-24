/**
 * The day of a referee, for the tests of "your duty is next" (ruling 1703): Paul referees Pool 4 on Piste 2,
 * bouts 4 and 5 from 11:00, after the three bouts of Pool 3. Marc follows him. Test-only.
 */
import type { SupabaseRow, TableSeed } from '../common/testing/supabase-chain';
import { boutRow, people, PUBLIC } from './alert-at-piste.fixtures';
import { pisteDay } from './next-on-piste.fixtures';

export const inPool = (pool: string, row: SupabaseRow): SupabaseRow => ({
  ...row,
  pool_id: pool,
  phase_id: 'phase-1',
  planned_duration_override_minutes: null,
});
export const BOUTS = () => [
  inPool('pool-3', boutRow('m1', '10:30')),
  inPool('pool-3', boutRow('m2', '10:40')),
  inPool('pool-3', boutRow('m3', '10:50')),
  inPool('pool-4', boutRow('m4', '11:00')),
  inPool('pool-4', boutRow('m5', '11:10')),
];
export const duty = (on: SupabaseRow = { pool_id: 'pool-4' }, id = 'paul-4'): SupabaseRow => ({
  id,
  person_id: 'gp-paul',
  event_id: 'event-1',
  role: 'table',
  status: 'confirmed',
  pool_id: null,
  match_id: null,
  events: { status: 'running' },
  pools: on['pool_id'] ? { phases: { tournaments: PUBLIC } } : null,
  matches: null,
  ...on,
});
/** A duty on one bout, with the bout as the duty's read embeds it. */
export const onBout = (bout: SupabaseRow, id: string) =>
  duty({ match_id: bout['id'], matches: bout }, id);

/** The day of the piste with these duties; Paul and Marc each have an account and a phone. */
export function refereeDay(
  bouts: SupabaseRow[] = BOUTS(),
  duties: SupabaseRow[] = [duty()],
  tables: Record<string, TableSeed> = {},
) {
  const fighters = people(bouts) as Record<string, { rows: SupabaseRow[] }>;
  const phones = fighters['push_subscriptions']!.rows;
  const phone = (name: string) => ({
    ...phones[0]!,
    id: `sub-${name}`,
    user_id: `u-${name}`,
    endpoint: `https://push.example/${name}`,
  });
  const day = pisteDay(bouts, {
    referee_assignments: { rows: duties },
    global_persons: {
      rows: [{ id: 'gp-paul', claimed_by_user_id: 'u-paul', display_name: 'Paul Petit' }],
    },
    referee_skills: { rows: [{ id: 'table', name: 'Table', color: 'purple' }] },
    persons: {
      rows: [
        ...fighters['persons']!.rows,
        { id: 'r-paul', global_person_id: 'gp-paul', event_id: 'event-1' },
      ],
    },
    follows: {
      rows: [
        { follower_user_id: 'u-marc', followed_person_id: 'r-paul', notify_referee_start: true },
      ],
    },
    directory_follows: { rows: [] },
    push_subscriptions: { rows: [...phones, phone('paul'), phone('marc')] },
    ...tables,
  });
  const ids = duties.map((row) => String(row['id']));
  /** The lock, as far as these alerts go. */
  const lock = async (time: string) => {
    await day.until(time);
    for (const row of duties) row['status'] = 'confirmed';
    for (const id of ids) {
      await day.own.scheduleRefereeAssignmentStarting(id);
      await day.followers.scheduleRefereeStarting(id);
    }
  };
  return { ...day, duties, lock };
}
