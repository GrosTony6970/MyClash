/**
 * erasure-workshop-lines.ts — what an erasure does to the person's lines on Workshops. The one owner:
 * an account deletion and a super admin's anonymisation both go through it.
 */

import type { SupabaseService } from '../supabase/supabase.service';
import { deleteInstructorPhotoFolder } from '../workshops/workshop-instructor-photo';
import { nulls, WORKSHOP_INSTRUCTOR_NULLED } from './erasure-redaction';

/**
 * What a Workshop says about the person, over their profile (rulings 556, 560): a bio, a club
 * line and a photo written for one Workshop, the photo's files included. Found by the profile
 * ids (a retry finds the same lines: they stay), so `redactSubject` runs
 * it before the profile update clears the column those ids come from: a failure stays
 * retryable. `rename` (an anonymisation's pseudonym) replaces the name the lines show on the
 * public Workshop pages, in the same write (578); an account's deletion keeps the name.
 */
export async function redactWorkshopLines(
  db: SupabaseService['service'],
  globalPersonIds: string[],
  rename?: string,
): Promise<number> {
  if (globalPersonIds.length === 0) return 0;
  // The columns first, then the files: a photo uploaded between the two may set its link again,
  // but its file goes with the folder, so no photo of the person survives. A storage failure
  // throws; the lines stay, found again by a retry.
  const { data, error } = await db
    .from('workshop_instructors')
    .update({
      ...nulls(WORKSHOP_INSTRUCTOR_NULLED),
      ...(rename ? { display_name: rename } : {}),
    })
    .in('global_person_id', globalPersonIds)
    .select('id');
  if (error) throw new Error(`redact workshop_instructors: ${error.message}`);
  const lines = (data ?? []) as { id: string }[];
  for (const { id } of lines) {
    await deleteInstructorPhotoFolder(db.storage, id);
  }
  return lines.length;
}
