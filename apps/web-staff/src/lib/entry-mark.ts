/**
 * What an entry of a picker's list shows after its name (slice 7c; ruling 1334; Call 64): the
 * number it goes on as (`numberFor`, the one owner) and that number's weapon label. The label is
 * read from the number, never from the leaving Fighter's number nor the duel's; it decides nothing.
 */
import { seatWeaponOf } from '@myclash/types/seat-weapons';
import { numberFor, type PickerEntry, type SideQuestion } from './fighter-picker';

/** What `WeaponMark` draws for a number of a side. */
export interface WeaponMarkOf {
  /** That number's label; null for none. */
  weapon: string | null;
  /** The side's list holds a label: a number with none still draws the empty column. */
  column: boolean;
}

export interface EntryMark extends WeaponMarkOf {
  number: number;
}

/** A side's list (`weaponsOf`: present only when it holds a label) at one number. */
export const weaponMarkOf = (
  weapons: readonly (string | null)[] | undefined,
  number: number,
): WeaponMarkOf => ({ weapon: seatWeaponOf(weapons, number), column: weapons !== undefined });

export function entryMarkOf(side: SideQuestion, entry: PickerEntry): EntryMark {
  const number = numberFor(side, entry);
  return { number, ...weaponMarkOf(side.weapons, number) };
}
