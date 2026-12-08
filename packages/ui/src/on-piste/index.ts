/**
 * Who is on the piste for a team, in words (`@myclash/ui/on-piste`; slice 2b, call 9). The one
 * owner of those words: the pad's on-piste line, the TV and the public live page ask here.
 *
 * A subpath for the apps, which import it here. The TV (`TVScoreboard`, in the root barrel) imports
 * it too, so this small function ships with the root barrel to every page of every app (CJS, no
 * tree-shaking).
 */
import type { OnPiste } from '@myclash/types/lineups';
import type { DuelSide } from '@myclash/types/public-team';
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

/**
 * Who fought one side of a closed duel (slice 6 plan, call 23), by the same words: the name,
 * "Fighter 2" on a seat with no name, "Seat 2 (removed)"; "—" for a side the reader does not know,
 * and for a side with no number (past its seats, the extra duel, call 17). The TV's duel strip and
 * the bout page's list of duels ask here.
 */
export function duelSideLabel(side: DuelSide | null, t: Translator): string {
  if (side === null || side.position === null) return '—';
  return onPisteLabel({ ...side, position: side.position, teamSlotId: null }, t);
}
