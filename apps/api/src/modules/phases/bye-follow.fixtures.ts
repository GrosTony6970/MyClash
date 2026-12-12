import type { Mock } from 'vitest';
import type { SupabaseChain } from '../../common/testing/supabase-chain';

/**
 * What the bye follow's unit tests read off the double (slice 10 Call 1): the guard's words, the
 * bout read, and the order of the queries. Kept apart from `phases.bye-follow.fixtures.ts`, so a
 * unit test does not load the fill's world.
 */

/** The words the bye follow logs when it leaves a round-2 side whose bout has started. */
export const GUARD_WORDS = 'round 2 left: its bout has started';

/** The read of a slot's live bout (`loadSlotMatch`), by the guard and by the sync. */
export const MATCH_READ =
  'id, status, started_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id';

/**
 * Each query in call order: `write <table> <id>` for an update, `insert <table>`, `read matches
 * <slot>` for a bout read, `read <table>` for any other read. The order is what shows the guard
 * reading first.
 */
export function queriesOf(db: { from: Mock<(table: string) => SupabaseChain> }): string[] {
  return db.from.mock.calls.map(([table], index) => {
    const chain = db.from.mock.results[index]!.value as SupabaseChain;
    const eq = (column: string) => chain.eq.mock.calls.find(([name]) => name === column)?.[1];
    if (chain.update.mock.calls.length > 0) return `write ${table} ${String(eq('id'))}`;
    if (chain.insert.mock.calls.length > 0) return `insert ${table}`;
    return table === 'matches' ? `read matches ${String(eq('bracket_slot_id'))}` : `read ${table}`;
  });
}
