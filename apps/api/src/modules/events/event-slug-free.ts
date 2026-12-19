import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { eventSlugWithSuffix } from '@myclash/types';
import { databaseFailed, isUniqueViolation } from '../../common/database-failed';

/**
 * An Event's web address is unique across MyClash, not only inside one club (ruling 1052): every
 * read by address (the public pages, the staff sign-in, Claude) looks across all clubs. One owner
 * of "is this address free": the Event's create and edit and the archive restore ask here, and the
 * unique index of migration 0330 refuses the race the asking cannot see.
 */

/** The unique index on `events(slug)`, as Postgres names it in a 23505 (migration 0330). */
export const EVENT_SLUG_KEY = 'events_slug_key';

/** The 409's code, which the new-Event form words in the reader's language. */
export const EVENT_SLUG_TAKEN = 'event_slug_taken';

/** Numbered suggestions after the club's: `-2` to `-9`. */
const NUMBERED = [2, 3, 4, 5, 6, 7, 8, 9];

/** Whether an Event of any club, other than `exceptEventId`, holds `slug`. */
export async function eventSlugTaken(
  db: SupabaseClient,
  slug: string,
  exceptEventId?: string,
): Promise<boolean> {
  const query = db.from('events').select('id').eq('slug', slug);
  const { data, error } = await (exceptEventId ? query.neq('id', exceptEventId) : query).limit(1);
  if (error) throw databaseFailed('the read of events', error);
  return (data ?? []).length > 0;
}

/**
 * The one rule of a suggestion, in order: the address with the club's own address, then with a
 * number from 2 to 9. Each stays within the cap (`eventSlugWithSuffix`).
 */
export function eventSlugCandidates(slug: string, clubSlug: string | null): string[] {
  const suffixes = [...(clubSlug ? [clubSlug] : []), ...NUMBERED.map(String)];
  return [...new Set(suffixes.map((suffix) => eventSlugWithSuffix(slug, suffix)))];
}

/** The first of `candidates` no Event holds, read in one query; `null` when all are taken. */
export async function freeEventSlug(
  db: SupabaseClient,
  candidates: readonly string[],
): Promise<string | null> {
  const { data, error } = await db
    .from('events')
    .select('slug')
    .in('slug', [...candidates]);
  if (error) throw databaseFailed('the read of events', error);
  const taken = new Set(((data ?? []) as Array<{ slug: string }>).map((row) => row.slug));
  return candidates.find((candidate) => !taken.has(candidate)) ?? null;
}

/**
 * The 409 for a taken address, with a free suggestion (`details.suggestion`, `null` when none of
 * the candidates is free). It names no other Event and no other club.
 */
export async function eventSlugTakenRefusal(
  db: SupabaseClient,
  slug: string,
  organizationId: string,
): Promise<ConflictException> {
  const { data: club, error } = await db
    .from('organizations')
    .select('slug')
    .eq('id', organizationId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of organizations', error);
  const clubSlug = (club as { slug?: string } | null)?.slug ?? null;
  const suggestion = await freeEventSlug(db, eventSlugCandidates(slug, clubSlug));
  return new ConflictException({
    code: EVENT_SLUG_TAKEN,
    message: suggestion
      ? `Another Event already uses the web address "${slug}". Try "${suggestion}".`
      : `Another Event already uses the web address "${slug}".`,
    suggestion,
  });
}

/**
 * What a refused write of an Event answers: the unique index on its address (a second save that
 * took the address between the check and the write) is the same 409 as the check's; anything else
 * is `databaseFailed`'s answer. `slug` is the address the write sent, if it sent one.
 */
export async function eventWriteRefusal(
  db: SupabaseClient,
  error: { code?: string | null; message?: string },
  slug: string | undefined,
  organizationId: string,
): Promise<Error> {
  if (slug !== undefined && isUniqueViolation(error, EVENT_SLUG_KEY)) {
    return eventSlugTakenRefusal(db, slug, organizationId);
  }
  return databaseFailed('the write of events', error);
}
