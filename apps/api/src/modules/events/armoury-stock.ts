import { BadRequestException } from '@nestjs/common';
import {
  armouryOf,
  armouryRefusal,
  type ArmouryRefusalCode,
  type ArmouryWeapon,
} from '@myclash/types/armoury';
import { seatWeaponsOf } from '@myclash/types/seat-weapons';
import { catalogWeaponNames, type CatalogWeaponClient } from '../fighters/weapon-catalog.util';

/**
 * The Armoury a save of a team Tournament writes (rulings 1406, 1421, 1422; armoury spec, calls 3,
 * 11, 12; migration 0324): the stock of weapons its Fighters roll for, an ordered list of
 * `{ name, count }`, null for no Armoury.
 *
 * - No `armoury` in the body: nothing is written, and the weapon list is not read.
 * - `null` switches the Armoury off (ruling 1422: the Match weapons a call gave stay stored).
 * - A list: inner spaces are collapsed first (the catalog compares trimmed lower case only, so
 *   "Long  sword" would miss "Long sword"), then `armouryRefusal` judges it: the DTO already
 *   refuses an empty list, a 21st type, a bad name or count, so only a name twice (case and spaces
 *   ignored) reaches it here, 400 `armoury_duplicate` with its index. Then ONE `catalogWeaponNames`
 *   read: a name of the shared weapon list is stored in its spelling, any other as typed (call 11).
 *   No second duplicate check after the respelling: the catalog matches on trim and lower case,
 *   so two names it maps to one spelling share an `armouryKey` and were refused before the read.
 *
 * The kind is judged before (`assertFitsKind`): an Armoury on an individual Tournament is refused
 * there. A failed read throws `databaseFailed`'s answer.
 */
export async function armouryColumnOf(
  db: CatalogWeaponClient,
  body: { armoury?: readonly ArmouryWeapon[] | null },
): Promise<Record<string, unknown>> {
  if (body.armoury === undefined) return {};
  if (body.armoury === null) return { armoury: null };
  const list = body.armoury.map(({ name, count }) => ({
    name: name.trim().replace(/\s+/g, ' '),
    count,
  }));
  const refusal = armouryRefusal(list);
  if (refusal) throw armouryRefused(refusal.code, refusal.index);
  const names = await catalogWeaponNames(
    db,
    list.map(({ name }) => name),
  );
  return { armoury: list.map(({ name, count }, i) => ({ name: names[i] ?? name, count })) };
}

/**
 * Refuses 400 `armoury_with_seat_weapons` when the Tournament would hold an Armoury and a weapon
 * per seat (call 3). The value in force of each is the body's when the body sends it, else the
 * stored one. `tournaments_one_weapon_source` holds the same rule against two saves at once
 * (`armouryWriteRefusal`).
 */
export function assertOneWeaponSource(
  stored: Record<string, unknown>,
  body: { armoury?: readonly ArmouryWeapon[] | null; seatWeapons?: readonly (string | null)[] },
): void {
  const armoury = body.armoury !== undefined ? body.armoury : armouryOf(stored['armoury']);
  const seats = seatWeaponsOf(
    body.seatWeapons !== undefined ? body.seatWeapons : stored['seat_weapons'],
  );
  if (armoury !== null && armoury.length > 0 && seats.length > 0) throw withSeatWeapons();
}

/**
 * The 400 of a write `tournaments_one_weapon_source` refused (0324): two saves passed
 * `assertOneWeaponSource` on the same old row, one with an Armoury and one with a weapon per seat.
 * Postgres names the check in its message; null for any other error.
 */
export function armouryWriteRefusal(
  error: { code?: string | null; message?: string | null } | null | undefined,
): BadRequestException | null {
  return error?.code === '23514' && error.message?.includes('"tournaments_one_weapon_source"')
    ? withSeatWeapons()
    : null;
}

const withSeatWeapons = () =>
  new BadRequestException({
    code: 'armoury_with_seat_weapons',
    message: 'A Tournament has an Armoury or a weapon per seat, not both.',
  });

const MESSAGES: Record<ArmouryRefusalCode, string> = {
  armoury_empty: 'An Armoury needs at least one weapon.',
  armoury_too_many_types: 'An Armoury holds 20 weapon types at most.',
  armoury_name: 'A weapon name has 1 to 60 characters.',
  armoury_count: 'A weapon count is a whole number from 1 to 99.',
  armoury_duplicate: 'This weapon is in the Armoury twice.',
};

const armouryRefused = (code: ArmouryRefusalCode, index: number) =>
  new BadRequestException({ code, index, message: MESSAGES[code] });
