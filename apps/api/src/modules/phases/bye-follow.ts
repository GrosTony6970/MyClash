import type { EntrantKind } from '../events/tournament-kind';
import type { SupabaseService } from '../supabase/supabase.service';
import { hasStarted, loadSlotMatch } from './bracket-match-sync';
import {
  clearedSeat,
  seatColumns,
  sidesOfSlot,
  type SeatColumns,
  type SlotSides,
} from './seat-columns';

/**
 * Which sides a result writes downstream (slice 10 Call 1).
 *
 * - `'fill-empty'`: a bout's result fills a side only while it is empty, which is what makes
 *   advancement idempotent (`onMatchCompleted`).
 * - `'follow-seed'`: a fill's byes (`advanceByeSlots`). The round-2 side a bye feeds follows the
 *   seed holder the fill left on it: another entrant there is replaced, and a bye with no seed
 *   holder (`FedRefs`) empties that side. The same entrant is no change. Its guard: a side that
 *   holds someone is changed only while its bout has not started (`startedDownstream`, read
 *   first).
 */
export type FedMode = 'fill-empty' | 'follow-seed';

/**
 * The two refs a completed slot feeds, and the side key each one carries. No winner
 * (`'follow-seed'` only): a bye whose seed the fill left empty, or a round-1 slot with no seed
 * side at all (both sides `bye`, an older bracket with fewer Fighters than half its size).
 */
export interface FedRefs {
  winnerRef: string;
  loserRef: string;
  winner: string | null;
  loser: string | null;
}

/** A downstream slot as the rule reads it: its sides and the refs that feed them. */
type FedSlot = SlotSides & { source_a_ref: string; source_b_ref: string };

const refOf = (slot: FedSlot, seat: 'a' | 'b') =>
  seat === 'a' ? slot.source_a_ref : slot.source_b_ref;

/**
 * The entrant this result puts on one side of a downstream slot, or null: the side is fed by
 * another bout, the entrant is not known, or the side holds what the mode keeps — in
 * `'fill-empty'` anyone, of either kind; in `'follow-seed'` that same entrant.
 */
export function fedEntrant(
  slot: FedSlot,
  seat: 'a' | 'b',
  fed: FedRefs,
  mode: FedMode,
): string | null {
  const holder = sidesOfSlot(slot)[seat];
  if (mode === 'fill-empty' && holder !== null) return null;
  const ref = refOf(slot, seat);
  const entrant = ref === fed.winnerRef ? fed.winner : ref === fed.loserRef ? fed.loser : null;
  return entrant === holder ? null : entrant;
}

/**
 * The columns a result writes on one side of a downstream slot, or null for none: the fed entrant
 * (`fedEntrant`), or in `'follow-seed'` the side a bye with no seed feeds, cleared while it holds
 * someone (Context 19). That bye is one whose seed the fill left empty, or a round-1 slot with no
 * seed side at all (both sides `bye`): only a hand override can have put someone on the side it
 * feeds, and a fill replaces a hand placement (Named 4).
 */
export function fedColumns(
  kind: EntrantKind,
  slot: FedSlot,
  seat: 'a' | 'b',
  fed: FedRefs,
  mode: FedMode,
): SeatColumns<'a'> | SeatColumns<'b'> | null {
  const entrant = fedEntrant(slot, seat, fed, mode);
  if (entrant !== null) return seatColumns(kind, seat, entrant);
  const emptied =
    mode === 'follow-seed' &&
    fed.winner === null &&
    refOf(slot, seat) === fed.winnerRef &&
    sidesOfSlot(slot)[seat] !== null;
  return emptied ? clearedSeat(seat) : null;
}

/**
 * Whether the slot's live bout has started: its pairing is no longer the bracket's to change.
 * Read before a side that holds someone is written, as `overrideSlot` reads before its write.
 */
export async function startedDownstream(
  supabase: SupabaseService['service'],
  slotId: string,
): Promise<boolean> {
  const bout = await loadSlotMatch(supabase, slotId);
  return bout !== null && hasStarted(bout);
}
