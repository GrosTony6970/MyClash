import { pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { REACHABLE_COLUMNS } from '../fighters/directory-predicate';
import { withFighterSlugs } from '../leagues/standings-fighter-slug';
import type { SupabaseService } from '../supabase/supabase.service';

/**
 * Which members of a team link to a public fighter page (slice 4 plan, A5; call 19): the team
 * page's members and the rows of who scored. The rule is `withFighterSlugs`' (a profile the public
 * may know of, not merged away, not erased): no other copy of it.
 */

/** Each member row (`team_slots.id`) whose person has a public fighter page, and its slug. */
export type FighterSlugs = ReadonlyMap<string, string>;

/** A member row, its Person, and her Global Person as `withFighterSlugs` reads one. */
const MEMBER_PROFILE_SELECT =
  'id, persons(global_person_id, global_persons(display_name, slug, clubs(name, city), ' +
  `${REACHABLE_COLUMNS.join(', ')}))`;

interface PersonEmbed {
  global_person_id: string | null;
  global_persons: Record<string, unknown> | null;
}

interface MemberProfileRow extends Record<string, unknown> {
  id: string;
  /** A to-one embed: PostgREST nests an object, the client's types say an array. */
  persons: PersonEmbed | PersonEmbed[] | null;
}

/**
 * The fighter pages of these member rows. A row whose person has no Global Person, or that was
 * force-deleted (no Person), has none and is never handed to the rule: it reads the profile
 * unguarded. A failed read is a fault, never a page with no link. The ids stay in the service.
 */
export async function fighterSlugsOf(
  supabase: SupabaseService,
  teamSlotIds: readonly string[],
): Promise<FighterSlugs> {
  const ids = [...new Set(teamSlotIds)];
  if (ids.length === 0) return new Map();
  const db = supabase.service;
  const rows = await pagedReadOrFault('the read of team_slots', () =>
    readEveryRowInChunks<string, MemberProfileRow>(ids, (piece, after) => {
      const query = db.from('team_slots').select(MEMBER_PROFILE_SELECT).in('id', piece).order('id');
      const page = (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      return page as unknown as PromiseLike<PageAnswer<MemberProfileRow>>;
    }),
  );
  const profiled = rows.flatMap((row) => {
    const person = Array.isArray(row.persons) ? (row.persons[0] ?? null) : row.persons;
    if (!person?.global_person_id || !person.global_persons) return [];
    return [{ id: row.id, ...person }];
  });
  if (profiled.length === 0) return new Map();
  const linked = await withFighterSlugs({ supabase }, profiled);
  return new Map(
    linked.flatMap((row) =>
      typeof row['fighterSlug'] === 'string' ? [[row['id'] as string, row['fighterSlug']]] : [],
    ),
  );
}
