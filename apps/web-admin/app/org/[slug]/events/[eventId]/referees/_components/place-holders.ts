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

/**
 * Whom an Assign on this place replaces, for its body. Undefined: every holder of the role. When
 * another place of the unit takes the same role (two assessors), the people of this place only, and
 * an empty list when it is empty: the other assessor stays.
 */
export function replacesOf(
  unit: { roleSlots: readonly { allowedSkillIds: readonly string[] }[] },
  place: Place & { role: string },
): string[] | undefined {
  const places = unit.roleSlots.filter((slot) => slot.allowedSkillIds.includes(place.role));
  return places.length > 1 ? place.holders.map((holder) => holder.personId) : undefined;
}
