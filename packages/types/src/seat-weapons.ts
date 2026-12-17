/**
 * A team Tournament's weapon per number (slice 7c; rulings 1225, 1317, 1334; Calls 61, 63): entry N
 * of `tournaments.seat_weapons` (migration 0307) is the label of Slot number N, null for none. A
 * LABEL only: scoring and the rating rules use the Tournament's one weapon. Each Fighter shows the
 * label of the number she fights as (a Reserve takes that number's label, rulings 1180, 1282).
 *
 * The one reader of the list: the API (save, bout summary, TV payload), the settings screens, the
 * pad and the TV lines read it here. A subpath, not the root barrel; it imports nothing.
 */

/** At most 10 numbers: seats and Reserves are at most 10 (ruling 1115). 0307's check holds it. */
export const SEAT_WEAPONS_MAX = 10;

/** A list by number: index = number - 1, null = no label. */
export type SeatWeapons = (string | null)[];

/**
 * The list a stored or sent value holds, never throwing: not an array is no label; an entry that
 * is no non-empty string (after a trim) is null, every other entry is trimmed; at most
 * `SEAT_WEAPONS_MAX` entries are read; the trailing nulls are dropped, so "no label" has one
 * shape, `[]`.
 */
export function seatWeaponsOf(raw: unknown): SeatWeapons {
  if (!Array.isArray(raw)) return [];
  const list: SeatWeapons = raw.slice(0, SEAT_WEAPONS_MAX).map((entry: unknown) => {
    const name = typeof entry === 'string' ? entry.trim() : '';
    return name === '' ? null : name;
  });
  while (list.length > 0 && list[list.length - 1] === null) list.pop();
  return list;
}

/**
 * The label of one number: null for none, for a number below 1, and for an absent list. Total over
 * any first argument: it reads the list through `seatWeaponsOf`, so a raw stored value (a string,
 * a list of objects) gives no label, never one character of a string nor an object.
 */
export function seatWeaponOf(list: unknown, number: number): string | null {
  if (number < 1) return null;
  return seatWeaponsOf(list)[number - 1] ?? null;
}

/**
 * The wire's field: `{ seatWeapons }` when the list holds a label, else nothing, so a payload of a
 * Tournament with no label is as it was before 7c. With the trailing nulls dropped, a list holds a
 * label exactly when it is not empty.
 */
export function seatWeaponsField(raw: unknown): { seatWeapons?: SeatWeapons } {
  const list = seatWeaponsOf(raw);
  return list.length > 0 ? { seatWeapons: list } : {};
}

/**
 * The Match weapons of one bout (the Armoury, rulings 1405, 1418): each side's list by Slot number,
 * as `seatWeaponsOf` shapes it. They take the place of the weapon per number for that bout only.
 */
export interface MatchWeapons {
  red: SeatWeapons;
  blue: SeatWeapons;
}

/**
 * Total reader of a bout's Match weapons: null unless an object whose `red` or `blue` holds a
 * label. `'unknown'` (a failed read, the Orders' convention) and a damaged value are null, so a
 * reader falls back to the seat list and never shows a wrong label.
 */
export function matchWeaponsOf(raw: unknown): MatchWeapons | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { red, blue } = raw as { red?: unknown; blue?: unknown };
  const weapons = { red: seatWeaponsOf(red), blue: seatWeaponsOf(blue) };
  return weapons.red.length > 0 || weapons.blue.length > 0 ? weapons : null;
}

/** The wire's field: `{ matchWeapons }` when the bout holds one, else nothing (as before). */
export function matchWeaponsField(weapons: MatchWeapons | null): { matchWeapons?: MatchWeapons } {
  return weapons ? { matchWeapons: weapons } : {};
}

/**
 * THE list a side's labels are read from: the bout's own Match weapons when it holds any (that
 * side's list, even an empty one: a bout with Match weapons never falls back per side), else the
 * Tournament's weapon per number.
 */
export function sideWeaponsOf(
  source: { matchWeapons?: unknown; seatWeapons?: unknown },
  color: 'red' | 'blue',
): SeatWeapons {
  const bout = matchWeaponsOf(source.matchWeapons);
  return bout ? bout[color] : seatWeaponsOf(source.seatWeapons);
}
