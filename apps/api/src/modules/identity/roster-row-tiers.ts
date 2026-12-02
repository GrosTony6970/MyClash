/**
 * roster-row-tiers.ts: the two tiers of the profile resolver that read ROSTER rows, not profiles.
 *
 * A profile does not always carry what would find it again: a HEMA Ratings id typed on a roster
 * row stays there (ruling 35) until an erasure reaches it (ruling 1260; a linked, unclaimed row with
 * another address or none is not reached, 1269), and a profile minted for a row whose address belongs to
 * somebody else is minted without the address (ruling 211). The roster rows keep both, and say which
 * profile they sit on. Leaves of `GlobalPersonResolverService`, split out at the 400-line cap.
 */
import type { Logger } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';
import { personEmailMatchesUser } from '../auth/person-email-match';
import { applyReachable } from '../fighters/directory-predicate';
import type { SupabaseService } from '../supabase/supabase.service';
import { sameName, type NameParts } from './same-name';

export interface RosterTierDeps {
  supabase: SupabaseService;
  logger: Logger;
}

/**
 * Before minting (operator ruling 211a): the live profile that roster rows carrying EXACTLY
 * this address and this SAME name already sit on, or null.
 *
 * Ruling 211 mints a profile WITHOUT an address that belongs to a profile of another name. No
 * tier could find that profile again: Léa typed as "Léa Roux-Martin", with no club and no HEMA
 * Ratings id, got a new profile at EVERY Event, and so did her brother at the family address.
 * Their roster rows still carry the address and the name, and say which profile they are on.
 *
 * The name is the ROW's, not the profile's: after an admin merge the rows point at the survivor,
 * whatever it is called, and the next row typed that way follows them there. A row not yet linked
 * is not read: the import and the registration door resolve a row that is already saved.
 *
 * Which profile (rulings 211b, 211c). It must be live, and have NO address of its own or THIS
 * one. "This row is linked to X" proves nothing by itself: an organiser may link a row to any
 * profile, so Bob could type Léa's name and address on a row of his own Event, link it to his
 * profile, and her next row in any club's Event would follow it there. The price: a row typed with
 * an address its fighter has since changed is not put on her profile, and gets a second one.
 * When the rows sit on several such profiles, the OLDEST is taken, and the log says so: giving up
 * minted one more at every Event.
 *
 * Best effort: a failed read is logged and links nothing, so the caller mints.
 */
export async function profileOfRosterAddress(
  deps: RosterTierDeps,
  email: string,
  name: NameParts,
): Promise<string | null> {
  const { data, error } = await deps.supabase.service
    .from('persons')
    .select('global_person_id, email, given_name, family_name')
    .ilike('email', email)
    .not('global_person_id', 'is', null);
  if (error) {
    deps.logger.warn(`roster address link: row read failed: ${error.message}`);
    return null;
  }
  const rows = (data ?? []) as Array<{
    global_person_id: string;
    email: string | null;
    given_name: string | null;
    family_name: string | null;
  }>;
  const linked = new Set(
    rows
      .filter((row) => personEmailMatchesUser(row.email, email))
      .filter((row) => sameName({ givenName: row.given_name, familyName: row.family_name }, name))
      .map((row) => row.global_person_id),
  );
  if (linked.size === 0) return null;

  const profiles = await applyReachable(
    deps.supabase.service
      .from('global_persons')
      .select('id, email, created_at')
      .in('id', [...linked]),
  ).order('created_at', { ascending: true });
  if (profiles.error) {
    deps.logger.warn(`roster address link: profile read failed: ${profiles.error.message}`);
    return null;
  }
  const usable = ((profiles.data ?? []) as Array<{ id: string; email: string | null }>).filter(
    (profile) => !profile.email || personEmailMatchesUser(profile.email, email),
  );
  const oldest = usable[0];
  if (!oldest) return null;
  const among = usable.length > 1 ? ` (the oldest of ${usable.length})` : '';
  deps.logger.log(`roster rows of the same address and name matched: ${oldest.id}${among}`);
  return oldest.id;
}

/**
 * After the email tier (operator rulings 43 and 44, 2026-09-22): the profile of
 * the SAME NAME that the linked roster rows typed with this HEMA Ratings id point
 * at. Since ruling 35 a typed id stays on the roster row, so a fighter first seen
 * without one would otherwise never be found by it again; nor would one minted
 * without it, because a profile of another name holds it (ruling 1270).
 *
 * The name is the PROFILE's, unlike `profileOfRosterAddress`: an organiser may link
 * a row to any profile, and a number proves nothing about it. Profiles of another
 * name are passed over, and the log says so; two of this name link nothing. The
 * profile must be live — an erasure blanks the id on the rows it reaches (ruling
 * 1260), but a linked, unclaimed row with another address or none keeps it (1269),
 * and a row may be typed since — and hold no HEMA Ratings id of its own: the rows'
 * number is then not hers.
 *
 * A failed read throws: read as "no row", it would mint a second profile.
 */
export async function profileOfRosterHemaId(
  deps: RosterTierDeps,
  hemaRatingsId: string,
  name: NameParts,
): Promise<string | null> {
  const { data: rows, error } = await deps.supabase.service
    .from('persons')
    .select('global_person_id')
    .eq('hema_ratings_id', hemaRatingsId)
    .not('global_person_id', 'is', null);
  if (error) throw databaseFailed('the read of persons', error);
  const linked = new Set(
    ((rows ?? []) as Array<{ global_person_id: string }>).map((row) => row.global_person_id),
  );
  if (linked.size === 0) return null;

  const profiles = await applyReachable(
    deps.supabase.service
      .from('global_persons')
      .select('id, given_name, family_name')
      .in('id', [...linked]),
  ).is('hema_ratings_id', null);
  if (profiles.error) throw databaseFailed('the read of global_persons', profiles.error);
  const named = ((profiles.data ?? []) as Array<RosterProfile>).filter((profile) => {
    if (sameName({ givenName: profile.given_name, familyName: profile.family_name }, name)) {
      return true;
    }
    deps.logger.log(
      `HEMA Ratings link refused: global_persons ${profile.id} is on rows of the number under another name`,
    );
    return false;
  });
  if (named.length !== 1) return null;
  deps.logger.log(`HEMA Ratings id matched through roster rows: ${named[0]!.id}`);
  return named[0]!.id;
}

interface RosterProfile {
  id: string;
  given_name: string | null;
  family_name: string | null;
}
