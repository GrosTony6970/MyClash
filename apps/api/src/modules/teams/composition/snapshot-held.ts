import type { HemaRatingsService } from '../../hema-ratings/hema-ratings.service';

/**
 * Whether HEMA Ratings has been synced on this stack: a snapshot row exists (Call 42). With none,
 * nobody can be rated, and a rating written then would say "unrated", which is false (Call 33's
 * reason): "Refresh ratings" is refused, and a roster save takes no rating and says
 * `ratingsNotRead`. The app only ever inserts snapshots, so the answer cannot race back to false.
 * The one exception is a test stack: an e2e seeder may set the snapshot rows aside there, for a
 * "no snapshot" step, and put them back after.
 * A failed read is `databaseFailed`'s answer: each door handles it as its failed snapshot read.
 */
export async function snapshotHeld(
  ratings: Pick<HemaRatingsService, 'getSyncHistory'>,
): Promise<boolean> {
  return (await ratings.getSyncHistory(1)).length > 0;
}
