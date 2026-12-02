/**
 * Who is on the piste for a team, in words (`@myclash/ui/on-piste`; slice 2b, call 9). The one
 * owner of those words: the pad's on-piste line, the TV and the public live page ask here.
 *
 * A subpath for the apps, which import it here. The TV (`TVScoreboard`, in the root barrel) imports
 * it too, so this small function ships with the root barrel to every page of every app (CJS, no
 * tree-shaking).
 */
import type { OnPiste } from '@myclash/types/lineups';
import type { Translator } from '../types/translator';

/**
 * The Fighter's name; "Fighter 3" for a number with no named member; "Seat 2 (removed)" for a
 * member whose row lost its Person (ruling 1181); "—" before the team's first line-up. Never an id.
 */
export function onPisteLabel(onPiste: OnPiste | null, t: Translator): string {
  if (onPiste === null) return '—';
  if (onPiste.removed) return t('scoring.onPiste.removedSeat', { position: onPiste.position });
  return onPiste.name ?? t('scoring.onPiste.emptySeat', { position: onPiste.position });
}
