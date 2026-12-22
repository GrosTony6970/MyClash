import type { Logger } from '@nestjs/common';
import type { SupabaseService } from '../modules/supabase/supabase.service';

/** The readers take the newest copy only. The privacy policy says this number (§6, §7.2). */
export const DAYS_OF_COPIES_KEPT = 7;

/**
 * Deletes the copies of the HEMA Ratings list older than a week (operator ruling 1519). Called after a
 * good night only, so the last good copies outlive any run of bad ones. A failure is a log line: the
 * night's copy is stored, and the next good night deletes what is left.
 */
export async function deleteOldCopies(supabase: SupabaseService, logger: Logger): Promise<void> {
  const oldest = new Date(Date.now() - DAYS_OF_COPIES_KEPT * 86_400_000).toISOString();
  const { error } = await supabase.service
    .from('hema_ratings_snapshots')
    .delete()
    .lt('synced_at', oldest);
  if (error) logger.warn(`Old HEMA Ratings copies not deleted: ${error.message}`);
}
