/**
 * Who holds a place of a board unit, as the server sends it (`unit-places.ts` in the API): one person
 * on the whole unit, or several who share its bouts (rulings 1064 and 1068).
 *
 * Pure: no React, no I/O.
 */

export interface PlaceHolder {
  personId: string;
  /** Blank when no name is known: the page words it. */
  displayName: string;
  /** How many of the unit's bouts they referee in this place. */
  bouts: number;
}

/** What a place says about its holders. A proposal has none. */
export interface Place {
  holders: PlaceHolder[];
  /** How many of the unit's bouts somebody holds. */
  boutsHeld: number;
}

/** Somebody holds the place, and not on every bout of the unit. */
export const isIncomplete = (place: Place, boutCount: number | undefined): boolean =>
  place.holders.length > 0 && place.boutsHeld < (boutCount ?? 0);

/** The place needs nobody more: somebody is on each bout, or is proposed for it. */
export const isFilled = (
  place: Place & { assignment: unknown },
  boutCount: number | undefined,
): boolean => Boolean(place.assignment) && !isIncomplete(place, boutCount);

/** A unit of the board, as its places are counted. */
export interface CountedUnit<P extends Place & { assignment: unknown }> {
  boutCount: number;
  /** Every bout has started: nobody can be put on it from its card (ruling 1068). */
  everyBoutStarted?: true;
  roleSlots: readonly P[];
}

/** The places that still need somebody. Once every bout has started, none does: it is too late. */
export const openPlaces = <P extends Place & { assignment: unknown }>(unit: CountedUnit<P>): P[] =>
  unit.everyBoutStarted ? [] : unit.roleSlots.filter((place) => !isFilled(place, unit.boutCount));

/** How many places are filled, of how many that are filled or still need somebody. */
export function countPlaces<P extends Place & { assignment: unknown }>(
  unit: CountedUnit<P>,
): { filled: number; total: number } {
  const filled = unit.roleSlots.filter((place) => isFilled(place, unit.boutCount)).length;
  return { filled, total: filled + openPlaces(unit).length };
}

/**
 * Whom an Assign in `role` on this place replaces, for its body. Undefined: every holder of the role.
 * When another place of the unit takes the same role (two assessors), the people of this place only,
 * and an empty list when it is empty: the other assessor stays. The people of the place too when it
 * accepts several roles (a director or an assessor): they may hold it in another one.
 */
export function replacesOf(
  unit: { roleSlots: readonly { allowedSkillIds: readonly string[] }[] },
  place: Place & { allowedSkillIds: readonly string[] },
  role: string,
): string[] | undefined {
  const places = unit.roleSlots.filter((slot) => slot.allowedSkillIds.includes(role));
  return places.length > 1 || place.allowedSkillIds.length > 1
    ? place.holders.map((holder) => holder.personId)
    : undefined;
}

/**
 * The role a candidate takes on a place: the first of its roles they have, the one the server judged
 * them in (`pickerGroups`). A place that accepts a director or an assessor takes an assessor.
 */
export const roleFor = (
  place: { role: string; allowedSkillIds: readonly string[] },
  candidate: { qualifications: readonly { role: string }[] },
): string =>
  place.allowedSkillIds.find((id) => candidate.qualifications.some((q) => q.role === id)) ??
  place.role;
