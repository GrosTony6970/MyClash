import { BadRequestException } from '@nestjs/common';
import { seatWeaponsOf } from '@myclash/types/seat-weapons';
import { catalogWeaponNames, type CatalogWeaponClient } from '../fighters/weapon-catalog.util';

/**
 * The `seat_weapons` a save of a Tournament writes (slice 7c, Call 61; migration 0307): a weapon
 * label per number, null for none. A LABEL only (ruling 1317): nothing judges or scores by it.
 *
 * - No `seatWeapons` in the body: nothing is written, and the weapon list is not read.
 * - Each label equal to the stored label of its number is kept as stored, even when its weapon has
 *   left the catalog since: the hatch of the Tournament's weapon (`updateTournament`), per number,
 *   so one deactivated weapon never refuses a later save of the tab.
 * - Every other label must be an active `weapon_catalog` name, and is stored in the catalog's
 *   spelling: ONE read for the whole list (`catalogWeaponNames`), none when no label is left to
 *   check. The first unknown name is refused 400 `seat_weapon_unknown` with its number and value.
 * - The trailing nulls are dropped (`seatWeaponsOf`): a list of nulls only is stored as `[]`.
 *
 * The kind is judged before (`assertFitsKind`): a label on an individual Tournament is refused
 * there, before any read. A failed read throws `databaseFailed`'s answer.
 */
export async function seatWeaponsColumnOf(
  db: CatalogWeaponClient,
  stored: unknown,
  body: { seatWeapons?: readonly (string | null)[] },
): Promise<Record<string, unknown>> {
  if (body.seatWeapons === undefined) return {};
  const kept = seatWeaponsOf(stored);
  const list = seatWeaponsOf(body.seatWeapons);
  const toCheck = list.flatMap((label, i) => (label !== null && label !== kept[i] ? [i] : []));
  if (toCheck.length === 0) return { seat_weapons: list };
  const names = await catalogWeaponNames(
    db,
    toCheck.map((i) => list[i] as string),
  );
  toCheck.forEach((i, k) => {
    const name = names[k];
    if (!name) throw unknownWeapon(i + 1, list[i] as string);
    list[i] = name;
  });
  return { seat_weapons: list };
}

const unknownWeapon = (seat: number, value: string) =>
  new BadRequestException({
    code: 'seat_weapon_unknown',
    seat,
    value,
    message: `Number ${seat}: the weapon "${value}" is not an active catalog entry.`,
  });
