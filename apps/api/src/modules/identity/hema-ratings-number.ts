/**
 * hema-ratings-number.ts: one live profile holds a HEMA Ratings number (operator ruling 1270). The
 * index decides (0299); this says how a profile's number is written, and what the refusal answers.
 */
import { ConflictException } from '@nestjs/common';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';
import { isUniqueViolation } from '../../common/database-failed';

/** One live profile per HEMA Ratings number (0299). */
export const GLOBAL_PERSON_HEMA_KEY = 'global_persons_hema_ratings_id_live_idx';

/**
 * A number as a profile stores it: trimmed, a blank one as none, and with no zero in front, or the
 * index would take "01234" and "1234" for two numbers. A text that is not digits stays as it is. Every
 * read that looks a typed number up on the profiles asks for this form.
 */
export function storedHemaRatingsId(typed: string | null | undefined): string | null {
  const text = typed?.trim();
  if (!text) return null;
  // Two steps, each read once: one pattern for both would try every zero again on a long text.
  return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text;
}

/**
 * The refusal of a profile's save whose number a live profile holds, else null. Race: two owners type
 * one number at once; the index refuses the second. A super admin reads words of their own (web-admin).
 */
export function hemaRatingsIdTaken(error: {
  code?: string | null;
  message?: string;
}): ConflictException | null {
  if (!isUniqueViolation(error, GLOBAL_PERSON_HEMA_KEY)) return null;
  return new ConflictException({
    code: HEMA_RATINGS_ID_TAKEN_CODE,
    message: 'This HEMA Ratings number is already on another profile. Write to a super admin.',
  });
}
