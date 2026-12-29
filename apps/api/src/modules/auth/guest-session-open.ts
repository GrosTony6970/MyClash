import type { SupabaseService } from '../supabase/supabase.service';

/**
 * Whether a guest session still speaks for its person. The one owner: a guest cookie's signature stays
 * valid until the Event ends + 7 days, so only the row can say that the session is over.
 *
 * Not any more once it was signed out (`revoked_at`), nor once an account holds the name (operator
 * ruling 265): a guest session takes no proof, so on such a name it would let anybody act as the
 * account's holder. A failed read throws: it is not a verdict, and read as "over" it would sign every
 * guest out on a database blip.
 */
export async function guestSessionIsOpen(
  supabase: SupabaseService,
  sessionId: string,
): Promise<boolean> {
  const { data, error } = await supabase.service
    .from('guest_sessions')
    .select('revoked_at, persons ( claimed_by_user_id )')
    .eq('id', sessionId)
    .maybeSingle();
  if (error) throw new Error(`Guest session ${sessionId} unreadable: ${error.message}`);
  const session = data as { revoked_at: string | null; persons?: unknown } | null;
  if (!session || session.revoked_at) return false;
  // PostgREST embeds a to-one parent as an object; the typed client says array.
  const person = (Array.isArray(session.persons) ? session.persons[0] : session.persons) as
    { claimed_by_user_id: string | null } | null | undefined;
  return person?.claimed_by_user_id === null;
}
