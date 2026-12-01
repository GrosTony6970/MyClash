import { roleAtLeast } from '@myclash/types';
import type { SupabaseService } from '../../modules/supabase/supabase.service';
import type { OrgRole } from './event-authz';
import { isPlatformStaff } from './platform-role';

/**
 * May a member of an Event's club read the contact fields of its people: email, birth date, gender
 * category, notes (rulings 1259, 1267)? An editor, an admin and an owner may; every other role reads
 * names and Clubs. Platform staff may whatever their role in the club, as in the global person picker;
 * their tier is read only when the role does not answer, and a tier that cannot be read gives nothing.
 * The one owner: a read that can carry one of those fields asks here, with the role the caller's check
 * answered, before it names the field.
 */
export async function mayReadContactFields(
  supabase: SupabaseService,
  role: OrgRole,
  userId: string,
): Promise<boolean> {
  return roleAtLeast(role, 'editor') || isPlatformStaff(supabase, userId);
}
