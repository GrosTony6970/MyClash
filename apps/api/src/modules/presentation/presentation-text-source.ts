/**
 * Where the short text of a presented Fighter comes from (ruling 1825). One owner for the two that say
 * it: the organiser's list, which promises "the text the TV will show", and the TV's own read.
 *
 * The organiser's word comes first: hidden, or a text for this Event. Else it is the profile's text, and
 * only of a profile that the public can open: what no page of it may say, the big screen does not say.
 */
import type { PresentationTextRow } from '@myclash/types/presentation';
import { publiclyKnownProfileIds } from '../../common/auth/hidden-entrants';
import { isReachable, type ReachableRow } from '../fighters/directory-predicate';
import type { SupabaseService } from '../supabase/supabase.service';

/** A Fighter's profile, as both reads embed it. */
export type PresentedProfile = ReachableRow & { id: string; presentation_text: string | null };

/** The Event's Person with the text's columns, as both reads embed it. */
export interface TextHolder {
  presentation_text: string | null;
  presentation_text_hidden: boolean;
  global_persons: PresentedProfile | null;
}

/**
 * The ids of the profiles the public can open: live, and known to it (ruling 174). A failed read
 * throws: read as "none", it would hide a text in silence.
 */
export async function openProfileIds(
  supabase: SupabaseService,
  profiles: ReadonlyArray<PresentedProfile | null>,
): Promise<Set<string>> {
  const live = profiles.flatMap((profile) => (profile && isReachable(profile) ? [profile.id] : []));
  return publiclyKnownProfileIds({ supabase }, live);
}

/** `open` is `openProfileIds`' answer. `shownPresentationText` says which of the two texts is shown. */
export function textSourceOf(
  person: TextHolder,
  open: ReadonlySet<string>,
): Pick<PresentationTextRow, 'profileText' | 'eventText' | 'source'> {
  const profile = person.global_persons;
  return {
    profileText: profile && open.has(profile.id) ? profile.presentation_text : null,
    eventText: person.presentation_text,
    source: sourceOf(person),
  };
}

function sourceOf(person: TextHolder): PresentationTextRow['source'] {
  if (person.presentation_text_hidden) return 'hidden';
  return person.presentation_text === null ? 'profile' : 'event';
}
