import type { SupabaseClient } from '@supabase/supabase-js';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';

/**
 * The bouts of a bracket's slots (`matches.bracket_slot_id`), read with `columns` (they name `id`).
 * A bracket of 256 has 255 slots, past what one `.in()` list may hold (`IN_LIST_MAX`): the ids are
 * cut into pieces (`readEveryRowInChunks`), each read page after page by id. A refused page is a
 * fault (`databaseFailed`), never "no bout played": the bracket would show every slot unfought.
 */
export async function boutsOfSlots<T extends Record<string, unknown>>(
  db: SupabaseClient,
  columns: string,
  slotIds: readonly string[],
): Promise<T[]> {
  if (slotIds.length === 0) return [];
  return readEveryRowOfListOrFault<T>('the read of matches', slotIds, (piece) =>
    db.from('matches').select(columns).in('bracket_slot_id', piece),
  );
}
