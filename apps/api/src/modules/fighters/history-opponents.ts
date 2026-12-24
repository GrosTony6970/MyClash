import { databaseFailed } from '../../common/database-failed';
import { withFighterSlugs } from '../leagues/standings-fighter-slug';
import type { SupabaseService } from '../supabase/supabase.service';
import { REACHABLE_COLUMNS } from './directory-predicate';

/** Who a fighter met, as a line of her public history names him. */
export interface HistoryOpponent {
  name: string;
  /** His public page; null when that page does not answer: hidden, merged, erased, or no profile. */
  slug: string | null;
}

/** An entry, its Person's profile, as `withFighterSlugs` reads one. */
const OPPONENT_SELECT = `id, persons(global_person_id, global_persons(display_name, slug, ${REACHABLE_COLUMNS.join(', ')}))`;

interface OpponentRow {
  id: string;
  persons: {
    global_person_id: string | null;
    global_persons: Record<string, unknown> | null;
  } | null;
}

/**
 * The opponents of one page of a history, by entry id. An entry with no profile is not in the map.
 * The rule of a public page is `withFighterSlugs`', asked once for the whole page. A failed read is a
 * fault, never a list of bouts against nobody. No `.in()` cut: a page holds 100 bouts at most.
 */
export async function historyOpponents(
  supabase: SupabaseService,
  registrationIds: readonly string[],
): Promise<Map<string, HistoryOpponent>> {
  if (registrationIds.length === 0) return new Map();
  const { data, error } = await supabase.service
    .from('registrations')
    .select(OPPONENT_SELECT)
    .in('id', [...registrationIds]);
  if (error) throw databaseFailed('the read of registrations', error);
  const profiled = ((data ?? []) as unknown as OpponentRow[]).flatMap(({ id, persons }) =>
    persons?.global_person_id && persons.global_persons ? [{ id, ...persons }] : [],
  );
  if (profiled.length === 0) return new Map();
  const linked = await withFighterSlugs({ supabase }, profiled);
  return new Map(
    linked.map((row) => {
      const profile = row['global_persons'] as { display_name?: string | null };
      const slug = (row['fighterSlug'] as string | null | undefined) ?? null;
      return [String(row['id']), { name: profile.display_name ?? '', slug }];
    }),
  );
}
