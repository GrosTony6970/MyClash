import type { ApiFailure } from '@myclash/api-client';
import {
  ARMOURY_COUNT_MAX,
  ARMOURY_NAME_MAX,
  ARMOURY_TYPES_MAX,
  armouryRefusal,
  type ArmouryRefusalCode,
  type ArmouryWeapon,
} from '@myclash/types/armoury';

/**
 * The "Armoury" block of the Team rules tab (rulings 1406, 1421, 1422; armoury spec, calls 3, 11,
 * 12): the stock of weapons a team Tournament's Fighters roll for, saved by the tab's one Save.
 * Pure: the block's rows as typed, the list a Save sends, its counts and its refusals in words.
 */

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** One row as typed: a blank count is no number yet. */
export interface ArmouryRow {
  name: string;
  count: string;
}

/** The block as shown: its rows, or null while the Armoury is off. */
export type ArmouryForm = ArmouryRow[] | null;

/** The rows a stored stock opens with; null stays off. */
export const armouryFormOf = (stored: readonly ArmouryWeapon[] | null): ArmouryForm =>
  stored === null ? null : stored.map(({ name, count }) => ({ name, count: String(count) }));

/** A new row: no name, no count. */
export const blankArmouryRow = (): ArmouryRow => ({ name: '', count: '' });

const isBlank = (row: ArmouryRow) => row.name.trim() === '' && row.count.trim() === '';

/**
 * The list a Save sends: null when off; the empty list when every row is blank (no name, no
 * count), so an Armoury switched on and left empty is `armoury_empty`; else EVERY row, its name
 * trimmed and its count as a number, so a refusal's index is the row the organiser sees (a blank
 * row among others is refused by its own number).
 */
export function armouryOfForm(form: ArmouryForm): ArmouryWeapon[] | null {
  if (form === null) return null;
  if (form.every(isBlank)) return [];
  return form.map((row) => ({
    name: row.name.trim(),
    count: row.count.trim() === '' ? Number.NaN : Number(row.count),
  }));
}

/** The line under the rows, "3 types, 9 weapons": the rows that hold a name and a whole count. */
export function armouryCountWords(form: ArmouryForm, t: Translate): string {
  const kept = (armouryOfForm(form) ?? []).filter(
    ({ name, count }) => name !== '' && Number.isInteger(count) && count > 0,
  );
  const weapons = kept.reduce((sum, { count }) => sum + count, 0);
  return t('organizer.armoury.stock.counts', {
    types:
      kept.length === 1
        ? t('organizer.armoury.stock.typesOne')
        : t('organizer.armoury.stock.types', { n: kept.length }),
    weapons:
      weapons === 1
        ? t('organizer.armoury.stock.weaponsOne')
        : t('organizer.armoury.stock.weapons', { n: weapons }),
  });
}

const REFUSAL: Record<ArmouryRefusalCode, string> = {
  armoury_empty: 'organizer.armoury.stock.refusal.empty',
  armoury_too_many_types: 'organizer.armoury.stock.refusal.tooManyTypes',
  armoury_name: 'organizer.armoury.stock.refusal.name',
  armoury_count: 'organizer.armoury.stock.refusal.count',
  armoury_duplicate: 'organizer.armoury.stock.refusal.duplicate',
};

/** A refusal in words: its row by number (from 1), and the limits from their one owner. */
const refusalWords = (code: ArmouryRefusalCode, index: number, t: Translate) =>
  t(REFUSAL[code], {
    row: index + 1,
    types: ARMOURY_TYPES_MAX,
    name: ARMOURY_NAME_MAX,
    count: ARMOURY_COUNT_MAX,
  });

/** What is wrong with a list a Save is about to send, in words; null when it fits. */
export function armouryIssueOf(list: readonly ArmouryWeapon[], t: Translate): string | null {
  const refusal = armouryRefusal(list);
  return refusal ? refusalWords(refusal.code, refusal.index, t) : null;
}

/**
 * The server's refusals of an Armoury, in words: a name twice (by its row) and an Armoury beside a
 * weapon per seat (two tabs saved at once). Null for any other answer.
 */
export function armouryServerRefusal(r: ApiFailure, t: Translate): string | null {
  if (r.kind !== 'http' || r.status !== 400) return null;
  if (r.code === 'armoury_with_seat_weapons') {
    return t('organizer.armoury.stock.refusal.withSeatWeapons');
  }
  const index = r.details?.['index'];
  return r.code === 'armoury_duplicate' && Number.isInteger(index)
    ? refusalWords('armoury_duplicate', index as number, t)
    : null;
}
