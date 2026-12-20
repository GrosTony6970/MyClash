/**
 * club-by-name.ts — the one owner of "which Club does this text name?" where a person named it: the
 * add dialog's "+ Create new club X" row, and the people Claude adds (slice S6, ruling 1061.4). The
 * roster CSV import, where nobody chose, keeps its own fuzzy match (`resolveOrCreateClub`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

/** A Club as the look finds it. */
interface ClubFound {
  id: string;
  name: string;
  confidence: string;
}

/** The Club a text names, or none; `closest`: the known Club nearest to it, by name. */
export interface ClubLook {
  same: ClubFound | null;
  closest: ClubFound | null;
}

/**
 * The Club a list writes for a person, or none. A text with no letter and no digit names none: a
 * sheet writes "-" for "no club".
 */
export function clubOrNone(written: string | undefined): string | undefined {
  const club = written?.trim();
  return club && /[\p{L}\p{N}]/u.test(club) ? club : undefined;
}

/**
 * The Club of that SAME name (ruling 1329). The same name is the name trimmed, its inner white
 * space one space, without case or accents (`clubNameKey`, rulings 1329, 1330); a look-alike is
 * another Club, so "Lille AMHE" is never "Lyon AMHE". A Club whose abbreviation is exactly the
 * typed text (no case) is that Club too, as before 1329: "LAMHE" is Lyon AMHE's (ruling 1331); the
 * same name wins over it.
 *
 * The look is the `find_club_by_name` RPC (unaccent + trigram, threshold 0.4), read whole (its
 * five best): a Club of the same name scores 1 and is among them, whatever the look-alikes
 * beside it; an abbreviation match scores 1 too and comes back as `confidence: 'exact_abv'`. A
 * failed look is thrown: read as "no such Club", it made a second one.
 */
export async function lookUpClub(db: SupabaseClient, name: string): Promise<ClubLook> {
  const trimmed = name.trim();
  const { data, error } = await db
    .rpc('find_club_by_name', { search_name: trimmed, threshold: 0.4 })
    .limit(5);
  if (error) throw databaseFailed('the call of find_club_by_name', error);

  const key = clubNameKey(trimmed);
  const clubs = (data as ClubFound[] | null) ?? [];
  const same =
    clubs.find((club) => clubNameKey(club.name) === key) ??
    clubs.find((club) => club.confidence === 'exact_abv') ??
    null;
  return { same, closest: clubs[0] ?? null };
}

/**
 * The Club a person named: the one `lookUpClub` finds, else a new unverified one, `created` (ruling
 * 1329). A failed insert is thrown: read as "no Club", the add saved the person with none. Null
 * only for a name of blanks.
 */
export async function resolveOrCreateClubByName(
  db: SupabaseClient,
  name: string,
): Promise<{ id: string; created: boolean } | null> {
  const trimmed = name.trim();
  if (!trimmed) return null;

  const { same } = await lookUpClub(db, trimmed);
  if (same) return { id: same.id, created: false };

  const slug = trimmed
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);

  const uniqueSlug = `${slug}-${Date.now().toString(36)}`;

  const { data: newClub, error } = await db
    .from('clubs')
    .insert({
      name: trimmed,
      slug: uniqueSlug,
      abbreviation: null,
      city: null,
      unverified: 'true',
    })
    .select('id')
    .single();

  if (error) throw databaseFailed('the insert of clubs', error);

  return { id: (newClub as { id: string }).id, created: true };
}

/**
 * A Club's name as one key: trimmed, each run of white space inside it one space (a tab, a
 * no-break space, every Unicode space), lower case, accents dropped, as `find_club_by_name` folds
 * them (rulings 1329, 1330). " lyon amhe ", "Lyon  AMHE" and "Lyon AMHE" are one name; "Lille
 * AMHE" is another, and so is "Lyon-AMHE". A ligature is not unfolded: "Cœur" and "Coeur" are two
 * names.
 */
export function clubNameKey(name: string): string {
  return name
    .trim()
    .replace(/\s+/gu, ' ')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}
