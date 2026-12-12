import { sideKey } from '@myclash/types/side-key';
import type { EntrantKind } from '../events/tournament-kind';
import type { SideColumns } from '../matches/winner-columns';

/**
 * The two columns of each side a bracket writer names (0282): a slot's sides `a` and `b`, a bout's
 * `red` and `blue`. A side holds a Registration or a team, never both (`*_one_kind`).
 */
const SEATS = {
  a: { registration: 'registration_a_id', team: 'team_a_id' },
  b: { registration: 'registration_b_id', team: 'team_b_id' },
  red: { registration: 'red_registration_id', team: 'red_team_id' },
  blue: { registration: 'blue_registration_id', team: 'blue_team_id' },
} as const;

export type Seat = keyof typeof SEATS;

/** Both columns of one side, by name. */
export type SeatColumns<S extends Seat> = Record<
  (typeof SEATS)[S]['registration'] | (typeof SEATS)[S]['team'],
  string | null
>;

/**
 * One side of a slot or a bout, as the columns a write names: the entrant goes into the column of
 * the Tournament's kind (`storedKind`), the other column is cleared. Every write names both, so a
 * rewrite never leaves the other kind behind. A null id clears the side.
 */
export function seatColumns<S extends Seat>(
  kind: EntrantKind,
  seat: S,
  id: string | null,
): SeatColumns<S> {
  const { registration, team } = SEATS[seat];
  return {
    [registration]: kind === 'team' ? null : id,
    [team]: kind === 'team' ? id : null,
  } as SeatColumns<S>;
}

/** One side cleared: both its columns null, whatever the kind. */
export function clearedSeat<S extends Seat>(seat: S): SeatColumns<S> {
  const { registration, team } = SEATS[seat];
  return { [registration]: null, [team]: null } as SeatColumns<S>;
}

/**
 * The sides a fill names on a slot's bout: red from the slot's side `a`, blue from `b`. One rule:
 * a side the fill seats is written, and a seed side it leaves empty is cleared; a side fed by a
 * bout (`winner of …`) or a bye is never named. Naming the emptied side too covers a bout whose
 * colours were swapped (0294, only where both sides are seeds): both colours are written, so the
 * bout takes its slot's order again, the entrant who left holds neither and nobody holds both. A
 * bout that keeps its two entrants is not written at all (`writeSides`, ruling 1398).
 */
export function fillBoutSides(
  kind: EntrantKind,
  update: { entrantAId: string | null; entrantBId: string | null },
  seeds: { seedA: number | null; seedB: number | null },
): Partial<SideColumns> {
  const side = <S extends 'red' | 'blue'>(seat: S, id: string | null, seed: number | null) => {
    if (id) return seatColumns(kind, seat, id);
    return seed !== null ? clearedSeat(seat) : {};
  };
  return {
    ...side('red', update.entrantAId, seeds.seedA),
    ...side('blue', update.entrantBId, seeds.seedB),
  };
}

/** Whether a slot or a bout already holds what a write names: that write changes nothing. */
export const holdsSeats = <Row extends SlotSides | SideColumns>(
  row: Row,
  seats: Partial<Row>,
): boolean =>
  (Object.keys(seats) as (keyof Row)[]).every((column) => (row[column] ?? null) === seats[column]);

/**
 * The same of a bout, whose colours an organiser may have swapped since (0294 swaps the bout's
 * columns, not its slot's): a write that only puts the slot's order back changes no entrant.
 */
export const holdsEntrants = (bout: SideColumns, seats: Partial<SideColumns>): boolean =>
  holdsSeats(bout, seats) ||
  holdsSeats(
    {
      red_registration_id: bout.blue_registration_id,
      red_team_id: bout.blue_team_id,
      blue_registration_id: bout.red_registration_id,
      blue_team_id: bout.red_team_id,
    },
    seats,
  );

/** A slot's sides as the slot row holds them. */
export interface SlotSides {
  registration_a_id: string | null;
  registration_b_id: string | null;
  team_a_id: string | null;
  team_b_id: string | null;
}

/** A slot's two sides, each its one key (`sideKey`), or null while it is not known. */
export function sidesOfSlot(slot: SlotSides): { a: string | null; b: string | null } {
  return {
    a: sideKey(slot.registration_a_id, slot.team_a_id),
    b: sideKey(slot.registration_b_id, slot.team_b_id),
  };
}

/** The sides of a slot as generation writes it: no entrant of either kind yet. */
export const EMPTY_SLOT_SIDES: SlotSides = {
  registration_a_id: null,
  registration_b_id: null,
  team_a_id: null,
  team_b_id: null,
};

/**
 * A slot's sides as its bout's columns: side `a` is red, side `b` is blue. The slot was written
 * with `seatColumns`, so each of its sides already names one kind; the bout copies both columns,
 * and the other kind is cleared as it is there.
 */
export function boutSidesOfSlot(slot: SlotSides): SideColumns {
  return {
    red_registration_id: slot.registration_a_id,
    red_team_id: slot.team_a_id,
    blue_registration_id: slot.registration_b_id,
    blue_team_id: slot.team_b_id,
  };
}
